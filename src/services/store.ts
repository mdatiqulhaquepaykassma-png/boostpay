import { User, Transaction, Conversation, Message, SystemConfig, InboxNotification, AuditLog, SessionDevice, TransferIntent } from '../types';
import { copyToClipboard as clipboardHelper } from '../utils/clipboard';
import { formatGlobalMoney } from '../lib/currency';
import { formatTransferAmount, getTransferIntent } from '../utils/transferIntent';
import { getNextSequentialUserId as allocateSequentialUserId } from '../lib/user-id-integrity';
import { findUniqueUserByEmail, isAllowedGmailSignupEmail, normalizeEmailIdentity, requiresSignupEmailVerification } from '../lib/gmail-alias';

const STORAGE_USERS = 'boostpay_users_v4';
const STORAGE_LEGACY_USERS = 'boostpay_users';
const STORAGE_CURRENT_USER = 'boostpay_current_user_v4';
const STORAGE_CURRENT_USER_ID = 'boostpay_current_user_id_v4';
const STORAGE_AUTH_TOKEN = 'boostpay_auth_token_v1';
const STORAGE_TRANSACTIONS = 'boostpay_transactions_v4';
const STORAGE_CONVERSATIONS = 'boostpay_conversations_v4';
const STORAGE_MESSAGES = 'boostpay_messages_v4';
const STORAGE_NOTIFICATIONS = 'boostpay_notifications_v4';
const STORAGE_UNREAD = 'boostpay_unread_v1';
const STORAGE_CONFIG = 'boostpay_config_v4';

export interface ToastData {
  id: string;
  type: 'TRANSFER_RECEIVED' | 'TRANSFER_SENT' | 'YIELD_REWARD' | 'SYSTEM_ALERT' | 'CHAT_MESSAGE';
  title: string;
  amount?: number;
  transferIntent?: TransferIntent;
  senderId?: string;
  referenceId?: string;
  conversationId?: string;
  timestamp: number;
  message: string;
}

// Legacy keys for seamless migration and zero-logout upgrade
const LEGACY_USER_KEYS = [
  'boostpay_current_user_v4',
  'boostpay_current_user',
  'boostpay_auth_user',
  'boostpay_user',
  'boostpay_current_user_v3'
];

const LEGACY_USER_ID_KEYS = [
  'boostpay_current_user_id_v4',
  'boostpay_current_user_id',
  'boostpay_user_id'
];


export const MNEMONIC_WORDS = [
  'alpha', 'beacon', 'crypto', 'dynamic', 'ember', 'falcon',
  'galaxy', 'harbor', 'impact', 'jupiter', 'kinetic', 'legacy',
  'matrix', 'nebula', 'orbit', 'plasma', 'quantum', 'ripple',
  'stellar', 'titan', 'uranus', 'vertex', 'zenith', 'vector'
];

export function generateMnemonic(): string {
  const words: string[] = [];
  for (let i = 0; i < 12; i++) {
    const idx = Math.floor(Math.random() * MNEMONIC_WORDS.length);
    words.push(MNEMONIC_WORDS[idx]);
  }
  return words.join(' ');
}

export const LEGACY_USER_MAP: Record<string, string> = {
  '849201': '1',
  '223344': '2'
};

export function getNextSequentialUserId(existingUsers?: User[]): string {
  const users = existingUsers || BoostPayStore.getUsers();
  return allocateSequentialUserId(users);
}

export function generateNumericId(existingUsers?: User[]): string {
  return getNextSequentialUserId(existingUsers);
}

/**
 * Foolproof clipboard copy function supporting modern browsers,
 * iframes, mobile WebViews, and desktop.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  return clipboardHelper(text);
}

export function getDefaultConfig(): SystemConfig {
  return {
    minuteRatePercent: 0.001605, // 0.001605% per minute
    hourlyRatePercent: 0.09634, // ~0.0963% equivalent per hour
    minBoostMs: 60 * 1000, // 1 minute
    maxBoostMs: 24 * 60 * 60 * 1000, // 24 hours
    dokploy: {
      host: 'boostpay-eoqehk',
      port: 5432,
      database: 'boostpaydb',
      user: 'boostpaydbuser',
      externalIp: '72.60.42.18',
      dockerHostname: 'boostpay-eoqehk',
      isConnected: true,
      lastPingMs: 42
    }
  };
}

/**
 * A stored transaction can CHANGE after it was first saved: a withdrawal goes
 * PENDING → COMPLETED and later carries the wallet's TrxID. Merging only new ids
 * left every device showing the old text ("pending review") for ever.
 */
const txChanged = (a: any, b: any): boolean =>
  String(a?.notes || '') !== String(b?.notes || '')
  || String(a?.status || '') !== String(b?.status || '')
  || Number(a?.amount || 0) !== Number(b?.amount || 0)
  || JSON.stringify(a?.transferIntent || {}) !== JSON.stringify(b?.transferIntent || {})
  || JSON.stringify(a?.metadata || {}) !== JSON.stringify(b?.metadata || {});

export class BoostPayStore {
  private static isSyncing = false;
  // ---- BOOST STATE ORDERING (fixes "click Boost -> UI shows stopped while the server keeps running") ----
  // The phone polls the server (/api/db, /api/users/:id) and receives SSE user_update events. A
  // response that was produced BEFORE the user tapped Start can land AFTER the start response (mobile
  // RTT 0.5-3 s) and used to overwrite the fresh RUNNING state with the old IDLE one, so the card showed
  // "Start Boosting" (timer frozen) while the server happily kept compounding. Reload re-read the truth,
  // which is why it always looked fine afterwards. These two stamps let us reject such out-of-order payloads.
  private static boostConfirmedAtClient = 0;   // client clock, ms
  private static boostConfirmedAtServer = 0;   // server clock, ms (from the action response)
  private static boostPendingAtClient = 0;     // set while a start/resume request is in flight
  private static boostReverifyTimer: any = null;
  private static toastListeners: ((toast: ToastData) => void)[] = [];
  private static seenNotificationIds = new Set<string>();
  private static hasSeededInitialHistory = false;

  /**
   * Initialize and smart-merge with server database
   * Never overwrites or logs out the local user!
   */
  // Startup loaded twice (App.tsx calls initSync in two effects) → two full /api/db
  // downloads on every open. One shared promise fixes that.
  private static initSyncInFlight: Promise<void> | null = null;
  /** Users we already tried to re-create after a redeploy (one attempt per id). */
  private static selfHealTried = new Set<string>();

  static async initSync(): Promise<void> {
    if (this.initSyncInFlight) return this.initSyncInFlight;
    this.initSyncInFlight = this.runInitSync().finally(() => { this.initSyncInFlight = null; });
    return this.initSyncInFlight;
  }

  /**
   * SLIM BOOTSTRAP (2026-11-02): ask the server for the newest window only
   * (`?slim=1`, then `?slim=1&since=<cursor>` for later opens) instead of the whole
   * history, and merge it into what the phone already has. Nothing is ever deleted.
   */
  private static async runInitSync(): Promise<void> {
    try {
      const lastCursor = (() => {
        try { return Number(localStorage.getItem('boostpay_sync_cursor_v1') || 0) || 0; } catch { return 0; }
      })();
      // First open of the session: window + directory. Later opens: only what is new.
      const url = '/api/db?slim=1' + (lastCursor > 0 ? '&since=' + lastCursor + '&only=stream' : '');
      const res = await fetch(url, { headers: this.authHeaders() });
      if (res.ok) {
        const data = await res.json();
        
        // Smart non-destructive merge users.
        // A stream-only poll (data.directory === false) carries no user list — merging
        // from it would look like every account vanished and fire a register() per
        // user (that is exactly what the bootstrap test caught).
        const hasDirectory = data.directory !== false && Array.isArray(data.users) && data.users.length > 0;
        if (hasDirectory) {
          const localUsers = this.getUsers();
          const mergedMap = new Map<string, User>();

          // 1. Populate with server users
          for (const serverU of data.users) {
            mergedMap.set(serverU.id, serverU);
          }

          // 2. Merge local users — server is authoritative for balances (no Math.max inflation), never persist secrets
          let needsPushToServer = false;
          for (const localU of localUsers) {
            if (mergedMap.has(localU.id)) {
              const serverU = mergedMap.get(localU.id)!;
              const { password: _lp, phrase: _lph, passwordPlain: _lpp, passwordHash: _lph2, resetToken: _rt, resetExpires: _re, emailVerificationCode: _evc, emailVerificationExpires: _eve, ...cleanServer } = serverU as any;
              const mergedUser: User = {
                ...(cleanServer as any),
                balance: Number(serverU.balance) || 0,
                lifetimeProfit: Number(serverU.lifetimeProfit) || 0,
                // Server is authoritative (an old rule kept a stale LOCAL running cycle forever,
                // which showed progress the server never had). Only a payload that predates the
                // user's own Start tap is ignored.
                boostState: (this.boostPayloadIsOlder(serverU) || this.isStaleIdlePayload(serverU, localU))
                  ? localU.boostState
                  : (serverU.boostState || localU.boostState)
              };
              mergedMap.set(localU.id, mergedUser);
            } else if (!this.selfHealTried.has(String(localU.id))) {
              // Local user missing on server (e.g. after container redeploy): self-heal
              // without secrets — once per id per session.
              this.selfHealTried.add(String(localU.id));
              const { password: _lp2, phrase: _lph2, passwordPlain: _lpp2, ...cleanLocal } = localU as any;
              mergedMap.set(localU.id, cleanLocal as any);
              needsPushToServer = true;
              fetch('/api/users/register', {
                method: 'POST',
                headers: this.authHeaders(),
                body: JSON.stringify({
                  id: cleanLocal.id,
                  balance: cleanLocal.balance,
                  lifetimeProfit: cleanLocal.lifetimeProfit,
                  boostState: cleanLocal.boostState,
                  createdAt: cleanLocal.createdAt
                })
              }).catch(() => {});
            } else {
              // Already attempted this session — keep the local copy, no more requests.
              mergedMap.set(localU.id, localU as any);
            }
          }

          const mergedUsers = Array.from(mergedMap.values());
          this.persistUsersCache(mergedUsers);

          if (needsPushToServer) {
            setTimeout(() => this.pushToServer(), 300);
          }
        }

        // Smart merge transactions — union by id (a slim window must never delete history)
        if (data.transactions && Array.isArray(data.transactions)) {
          const localTxs = this.getTransactions();
          const byId = new Map(localTxs.map((t: any) => [String(t.id), t]));
          let touched = false;
          for (const t of data.transactions as any[]) {
            if (!t) continue;
            const old: any = byId.get(String(t.id));
            if (!old) { localTxs.unshift(t); touched = true; continue; }
            if (txChanged(old, t)) { Object.assign(old, t); touched = true; }
          }
          const fresh = touched ? localTxs : [];
          let addedTxs = false;
          if (fresh.length) {
            const mergedTxs = [...fresh].sort((a: any, b: any) => (b.timestamp || 0) - (a.timestamp || 0));
            localStorage.setItem(STORAGE_TRANSACTIONS, JSON.stringify(mergedTxs));
            this.txCached = null; // direct write — drop the memo
            addedTxs = true;
          }
          if (addedTxs) {
            setTimeout(() => this.pushToServer(), 500);
          }
        }

        if (data.conversations && Array.isArray(data.conversations)) {
          localStorage.setItem(STORAGE_CONVERSATIONS, JSON.stringify(data.conversations));
        }

        if (data.messages && Array.isArray(data.messages)) {
          // Merge by id: a slim window carries only the newest messages, the rest of
          // the chat history stays in local storage.
          const localMsgs: any[] = (() => {
            try { const raw = localStorage.getItem(STORAGE_MESSAGES); const list = raw ? JSON.parse(raw) : []; return Array.isArray(list) ? list : []; } catch { return []; }
          })();
          const seenMsg = new Set(localMsgs.map((m: any) => String(m && m.id)));
          const freshMsgs = (data.messages as any[]).filter((m: any) => m && m.id && !seenMsg.has(String(m.id)));
          if (freshMsgs.length) {
            const mergedMsgs = [...localMsgs, ...freshMsgs].sort((a: any, b: any) => (a.timestamp || 0) - (b.timestamp || 0));
            localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(mergedMsgs));
          }
        }

        if (data.notifications && Array.isArray(data.notifications)) {
          const localNotifs = this.getNotifications();
          const mergedNotifs = [...data.notifications];
          for (const ln of localNotifs) {
            if (!mergedNotifs.some(n => n.id === ln.id)) {
              mergedNotifs.push(ln);
            }
          }
          localStorage.setItem(STORAGE_NOTIFICATIONS, JSON.stringify(mergedNotifs));

          // Seed seen notifications on initial load
          if (!this.hasSeededInitialHistory) {
            for (const n of mergedNotifs) {
              this.seenNotificationIds.add(n.id);
            }
            if (data.transactions) {
              for (const t of data.transactions) {
                this.seenNotificationIds.add(t.id);
              }
            }
            this.hasSeededInitialHistory = true;
          }
        }

        if (data.config) {
          localStorage.setItem(STORAGE_CONFIG, JSON.stringify(data.config));
        }
        if (data.me && data.me.id) {
          // Stream polls skip the directory, so my own record rides along.
          const users = this.getUsers();
          const idx = users.findIndex(u => String(u.id) === String(data.me.id));
          if (idx >= 0) {
            users[idx] = { ...users[idx], ...data.me };
            this.persistUsersCache(users);
            this.setCurrentUser({ ...(this.getCurrentUser() || ({} as any)), ...data.me } as any);
          }
        }

        // Remember how far we have synced so the next open only asks for the delta.
        if (data.slim && data.cursors) {
          const cursor = Math.max(
            Number(data.cursors.transactions) || 0,
            Number(data.cursors.notifications) || 0,
            Number(data.cursors.messages) || 0
          );
          try { if (cursor > 0) localStorage.setItem('boostpay_sync_cursor_v1', String(cursor)); } catch { /* ignore */ }
        }

        // Refresh current user session from merged data without resetting
        const curUser = this.getCurrentUser();
        if (curUser) {
          const fresh = this.getUsers().find(u => u.id === curUser.id);
          if (fresh) {
            const preserved: User = {
              ...fresh,
              phrase: curUser.phrase || fresh.phrase,
              password: curUser.password || fresh.password
            };
            this.setCurrentUser(preserved);
          }
        }
      }
    } catch {
      // Offline fallback: keep existing local cache
    }
  }

  /**
   * Push local state to persistent server database
   */
  // ── Server sync scheduling (PERF 2026-11-02) ────────────────────────────────
  // Before: every saveUsers() / saveTransactions() / addNotification() fired its own
  // POST /api/sync carrying the WHOLE local history (measured 3-6 uploads of ~1.5 MB
  // after a single transfer at 6k transactions) — on mobile data the app felt stuck
  // right after "Send". Now writes only mark the state dirty and ONE sync runs,
  // debounced, with a bounded payload (the server merge is a union by id, so sending
  // only the newest rows can never delete anything).
  private static syncTimer: any = null;
  private static syncQueuedAt = 0;
  private static syncDirty = false;

  /** Ask for a server sync soon; repeated calls coalesce into one request. */
  static scheduleSync(delayMs = 1200): void {
    this.syncDirty = true;
    const now = Date.now();
    if (!this.syncQueuedAt) this.syncQueuedAt = now;
    // Never postpone for ever while screens keep writing: hard cap at 4 s.
    const waited = now - this.syncQueuedAt;
    const wait = Math.max(150, Math.min(delayMs - waited, 4000));
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      this.syncQueuedAt = 0;
      void this.pushToServer();
    }, wait);
  }

  /** Force the pending sync to go out now (e.g. before logging out). */
  static flushSync(): void {
    if (!this.syncDirty) return;
    if (this.syncTimer) { clearTimeout(this.syncTimer); this.syncTimer = null; this.syncQueuedAt = 0; }
    void this.pushToServer();
  }

  static async pushToServer(): Promise<void> {
    if (this.isSyncing) { this.syncDirty = true; return; }
    this.isSyncing = true;
    this.syncDirty = false;
    try {
      // Newest rows first for transactions/notifications (stored newest-first) and the
      // latest slice of messages — enough for the union merge, ~50x smaller upload.
      const transactions = this.getTransactions().slice(0, 300);
      const notifications = this.getNotifications().slice(0, 200);
      const messages = (() => {
        const all = this.getMessages();
        if (all.length <= 300) return all;
        return [...all].sort((a: any, b: any) => (a.timestamp || 0) - (b.timestamp || 0)).slice(-300);
      })();
      const conversations = this.getConversations().slice(0, 100);
      await fetch('/api/sync', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({
          users: [this.getCurrentUser()].filter(Boolean),
          transactions,
          conversations,
          messages,
          notifications,
          config: this.getConfig()
        })
      });
    } catch {
      // Background retry on next tick
    } finally {
      this.isSyncing = false;
      // Writes that arrived while this request was in flight still need one more run.
      if (this.syncDirty) this.scheduleSync(500);
    }
  }

  /**
   * Fetch all users from server and update local storage
   */
  static async syncAllUsers(): Promise<User[]> {
    try {
      // Only the user directory is needed here — ask for the slim window so a
      // background directory refresh does not drag the whole history along.
      const res = await fetch('/api/db?slim=1&only=users', { headers: this.authHeaders() });
      if (res.ok) {
        const data = await res.json();
        if (data.users && Array.isArray(data.users)) {
          // Preserve local secrets (password/phrase) that the server strips
          const locals = this.getUsers();
          const merged = data.users.map((u: User) => {
            const local = locals.find((l: User) => l.id === u.id);
            return this.mergeServerUser(u, local || null);
          });
          this.persistUsersCache(merged);
          return merged;
        }
      }
    } catch (err) {
      console.warn('syncAllUsers network error:', err);
    }
    return this.getUsers();
  }

  private static chatEventSource: EventSource | null = null;
  private static activeStreamUserId: string | null = null;

  /**
   * Generates a stable canonical conversation ID regardless of which user started the chat:
   * e.g. User 1 and User 2 -> CONV-1-2
   * e.g. User 2 and Admin Support -> CONV-2-ADMIN_SUPPORT
   */
  static getCanonicalConversationId(userA: string, userB: string): string {
    const cleanA = String(userA || '').trim();
    const cleanB = String(userB || '').trim();
    if (cleanA === 'ADMIN_SUPPORT' || cleanB === 'ADMIN_SUPPORT') {
      const peer = cleanA === 'ADMIN_SUPPORT' ? cleanB : cleanA;
      return `CONV-${peer}-ADMIN_SUPPORT`;
    }
    const sorted = [cleanA, cleanB].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );
    return `CONV-${sorted[0]}-${sorted[1]}`;
  }

  /**
   * Initializes real-time Server-Sent Events (SSE) chat connection for a user or admin
   */
  // ---- Typing indicator listeners ----
  private static typingListeners: Array<(ev: { conversationId: string; userId: string; timestamp: number }) => void> = [];

  static onTyping(cb: (ev: { conversationId: string; userId: string; timestamp: number }) => void): () => void {
    this.typingListeners.push(cb);
    return () => {
      this.typingListeners = this.typingListeners.filter((fn) => fn !== cb);
    };
  }

  /** Apply realtime chat mutations pushed from the server (edit/delete/pin/read/group). */
  private static handleChatEvent(data: any): void {
    const ev = String(data.event || '');
    const msgs = this.getMessages();
    const convs = this.getConversations();
    let msgsChanged = false;
    let convsChanged = false;

    if (ev === 'message_edited') {
      const idx = msgs.findIndex((m) => m.id === data.messageId);
      if (idx >= 0) {
        msgs[idx] = { ...msgs[idx], text: data.text, editedAt: data.editedAt };
        msgsChanged = true;
      }
    } else if (ev === 'message_deleted') {
      const idx = msgs.findIndex((m) => m.id === data.messageId);
      if (idx >= 0) {
        msgs[idx] = { ...msgs[idx], deleted: true, text: '🚫 Message deleted', kind: 'text' } as any;
        delete (msgs[idx] as any).voiceData;
        delete (msgs[idx] as any).photoData;
        msgsChanged = true;
      }
    } else if (ev === 'message_pinned') {
      const idx = msgs.findIndex((m) => m.id === data.messageId);
      if (idx >= 0) {
        msgs[idx] = { ...msgs[idx], pinned: data.pinned };
        msgsChanged = true;
      }
    } else if (ev === 'read_update') {
      const idx = convs.findIndex((c) => c.id === data.conversationId);
      if (idx >= 0) {
        convs[idx] = { ...convs[idx], lastRead: { ...(convs[idx].lastRead || {}), [data.userId]: data.at } } as any;
        convsChanged = true;
      }
    } else if (ev === 'poll_updated') {
      const idx = msgs.findIndex((m) => m.id === data.messageId);
      if (idx >= 0) {
        msgs[idx] = { ...msgs[idx], poll: data.poll } as any;
        msgsChanged = true;
      }
    } else if (ev === 'group_call') {
      for (const cb of this.groupCallListeners) {
        try { cb(data); } catch { /* listener error */ }
      }
    } else if (ev === 'conversation_updated' && data.conversation) {
      const idx = convs.findIndex((c) => c.id === data.conversation.id);
      if (idx >= 0) {
        convs[idx] = { ...convs[idx], ...data.conversation };
        convsChanged = true;
      } else {
        convs.unshift(data.conversation);
        convsChanged = true;
      }
    }

    if (msgsChanged) localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(msgs));
    if (convsChanged) localStorage.setItem(STORAGE_CONVERSATIONS, JSON.stringify(convs));
    if (msgsChanged || convsChanged) this.triggerChatUpdate(convs, msgs);
  }

  static async editMessage(messageId: string, text: string): Promise<boolean> {
    try {
      const res = await fetch('/api/chat/message/edit', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ messageId, text })
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  static async deleteMessage(messageId: string): Promise<boolean> {
    try {
      const res = await fetch('/api/chat/message/delete', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ messageId })
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  static async togglePin(messageId: string, pinned: boolean): Promise<boolean> {
    try {
      const res = await fetch('/api/chat/pin', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ messageId, pinned })
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Mark a conversation as read. Records the checkpoint locally as well so the
   * badge disappears instantly (the server response carries the authoritative
   * unread map for all other conversations).
   */
  static async markConversationRead(conversationId: string, upTo?: number): Promise<void> {
    const me = this.getCurrentUser()?.id || '';
    const at = upTo && isFinite(upTo) ? Math.min(Number(upTo), Date.now()) : Date.now();
    if (me) {
      const convs = this.getConversations();
      const idx = convs.findIndex(c => c.id === conversationId);
      if (idx >= 0) {
        convs[idx] = { ...(convs[idx] as any), lastRead: { ...((convs[idx] as any).lastRead || {}), [me]: at } } as any;
        localStorage.setItem(STORAGE_CONVERSATIONS, JSON.stringify(convs));
        this.triggerChatUpdate(convs, this.getMessages());
      }
    }
    try {
      const res = await fetch('/api/chat/read', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId, upTo: at })
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.unread) this.applyUnreadSummary(data.unread);
      }
    } catch { /* offline */ }
  }

  /** Telegram-style "Mark as unread": rewind my checkpoint, badge returns. */
  static async markConversationUnread(conversationId: string): Promise<void> {
    const me = this.getCurrentUser()?.id || '';
    if (me) {
      const msgs = this.getMessages()
        .filter(m => m.conversationId === conversationId && m.senderId !== me && !(m as any).deleted)
        .sort((a, b) => b.timestamp - a.timestamp);
      const newest = msgs[0];
      const at = newest ? Math.max(0, newest.timestamp - 1) : 0;
      const convs = this.getConversations();
      const idx = convs.findIndex(c => c.id === conversationId);
      if (idx >= 0) {
        convs[idx] = { ...(convs[idx] as any), lastRead: { ...((convs[idx] as any).lastRead || {}), [me]: at } } as any;
        localStorage.setItem(STORAGE_CONVERSATIONS, JSON.stringify(convs));
        this.triggerChatUpdate(convs, this.getMessages());
      }
    }
    try {
      const res = await fetch('/api/chat/read', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId, unread: true })
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.unread) this.applyUnreadSummary(data.unread);
      }
    } catch { /* offline */ }
  }

  /** Cache the authoritative unread map and notify the UI. */
  static applyUnreadSummary(summary: { total?: number; conversations?: Record<string, number>; agent?: number } | null): void {
    if (!summary) return;
    try {
      localStorage.setItem(STORAGE_UNREAD, JSON.stringify({
        total: Number(summary.total || 0),
        conversations: summary.conversations || {},
        agent: Number(summary.agent || 0),
        at: Date.now()
      }));
    } catch { /* ignore */ }
    this.triggerChatUpdate(this.getConversations(), this.getMessages());
  }

  /** Server-authoritative unread counts (per conversation + total). */
  static async fetchUnreadSummary(): Promise<{ total: number; conversations: Record<string, number>; agent?: number }> {
    let out: { total: number; conversations: Record<string, number>; agent?: number } = { total: 0, conversations: {} };
    try {
      const res = await fetch('/api/chat/unread', { headers: this.authHeaders() });
      if (res.ok) {
        const data = await res.json();
        out = { total: Number(data.total || 0), conversations: data.conversations || {} };
      }
    } catch { /* offline */ }
    // Agent threads now live inside the chat list, so their unread messages are
    // part of the Chat tab badge too.
    try {
      const ar = await fetch('/api/user/agent-inbox', { headers: this.authHeaders() });
      if (ar.ok) {
        const aj = await ar.json();
        const agentTotal = Number(aj?.unread || 0);
        out.agent = agentTotal;
        out.total = Number(out.total || 0) + agentTotal;
      }
    } catch { /* offline */ }
    this.applyUnreadSummary(out);
    return out;
  }

  static getCachedUnread(): { total: number; conversations: Record<string, number>; agent?: number } {
    try {
      const raw = localStorage.getItem(STORAGE_UNREAD);
      if (!raw) return { total: 0, conversations: {} };
      const j = JSON.parse(raw);
      return { total: Number(j.total || 0), conversations: j.conversations || {}, agent: Number(j.agent || 0) };
    } catch { return { total: 0, conversations: {} }; }
  }

  /**
   * Local unread counts computed from cached conversations + messages.
   * Used for instant rendering; the server value in STORAGE_UNREAD wins.
   */
  static getUnreadCounts(userId: string): Record<string, number> {
    const uid = String(userId || '');
    const out: Record<string, number> = {};
    if (!uid) return out;
    // A recent server snapshot wins over the local estimate: a stale localStorage
    // cache (from before the unread feature shipped) has no lastRead checkpoints
    // and would otherwise resurrect the whole message history as "unread".
    let cachedAt = 0;
    let cachedConvs: Record<string, number> = {};
    try {
      const raw = localStorage.getItem(STORAGE_UNREAD);
      const j = raw ? JSON.parse(raw) : null;
      if (j) { cachedAt = Number(j.at || 0); cachedConvs = j.conversations || {}; }
    } catch { /* ignore */ }
    const hasServer = cachedAt > 0 && (Date.now() - cachedAt) < 5 * 60 * 1000;
    const convs = this.getConversations();
    const msgs = this.getMessages();
    for (const c of convs) {
      if (!Array.isArray(c.participants) || !c.participants.map(String).includes(uid)) continue;
      let n = 0;
      if (hasServer) {
        // Server count covers everything up to `cachedAt`; only messages that
        // arrived after that snapshot are added locally (instant badge).
        n = Number(cachedConvs[c.id] || 0);
        for (const m of msgs) {
          if (m.conversationId !== c.id) continue;
          if (String(m.senderId) === uid) continue;
          if ((m as any).deleted) continue;
          if (Number(m.timestamp || 0) > cachedAt) n++;
        }
      } else {
        const since = Number(((c as any).lastRead || {})[uid] || 0);
        for (const m of msgs) {
          if (m.conversationId !== c.id) continue;
          if (String(m.senderId) === uid) continue;
          if ((m as any).deleted) continue;
          if (Number(m.timestamp || 0) > since) n++;
        }
      }
      if (n > 0) out[c.id] = n;
    }
    return out;
  }

  static getTotalUnread(userId: string): number {
    return Object.values(this.getUnreadCounts(userId)).reduce((a, b) => a + b, 0);
  }

  static async sendTyping(conversationId: string): Promise<void> {
    try {
      await fetch('/api/chat/typing', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId })
      });
    } catch { /* offline */ }
  }

  static async setConversationMute(conversationId: string, muted: boolean): Promise<boolean> {
    try {
      const res = await fetch('/api/chat/mute', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId, muted })
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  static async updateConversation(conversationId: string, changes: { name?: string; addMembers?: string[]; removeMembers?: string[] }): Promise<boolean> {
    try {
      const res = await fetch('/api/chat/conversation/update', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId, ...changes })
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  static async leaveConversation(conversationId: string): Promise<boolean> {
    try {
      const res = await fetch('/api/chat/conversation/leave', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId })
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  static async getPresence(): Promise<string[]> {
    try {
      const res = await fetch('/api/chat/presence', { headers: this.authHeaders() });
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data.online) ? data.online : [];
      }
    } catch { /* offline */ }
    return [];
  }

  static initChatStream(userId: string): () => void {
    if (!userId) return () => {};

    // Don't recreate if already streaming for this exact user
    if (this.chatEventSource && this.activeStreamUserId === userId) {
      return () => {};
    }

    if (this.chatEventSource) {
      this.chatEventSource.close();
      this.chatEventSource = null;
    }

    this.activeStreamUserId = userId;
    let isTerminated = false;

    const connect = () => {
      if (isTerminated) return;
      try {
        const streamToken = this.getAuthToken();
        const es = new EventSource(`/api/chat/stream?userId=${encodeURIComponent(userId)}${streamToken ? `&token=${encodeURIComponent(streamToken)}` : ''}`);
        this.chatEventSource = es;

        es.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data.type === 'chat_message' && data.message && data.conversation) {
              const incomingMsg: Message = data.message;
              const incomingConv: Conversation = data.conversation;

              // 1. Update local messages non-destructively
              const msgs = this.getMessages();
              if (!msgs.some(m => m.id === incomingMsg.id)) {
                msgs.push(incomingMsg);
                localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(msgs));
              }

              // 2. Update local conversations
              const convs = this.getConversations();
              const cIdx = convs.findIndex(c => c.id === incomingConv.id);
              if (cIdx >= 0) {
                convs[cIdx] = { ...convs[cIdx], ...incomingConv };
              } else {
                convs.unshift(incomingConv);
              }
              localStorage.setItem(STORAGE_CONVERSATIONS, JSON.stringify(convs));

              // 3. Notify chat listeners immediately (unread badge on tab bar)
              this.triggerChatUpdate(convs, msgs);
            } else if (data.type === 'reaction_update' && data.messageId) {
              const msgs = this.getMessages();
              const idx = msgs.findIndex(m => m.id === data.messageId);
              if (idx >= 0) {
                msgs[idx] = { ...msgs[idx], reactions: data.reactions };
                localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(msgs));
                this.triggerChatUpdate(this.getConversations(), msgs);
              }
            } else if (data.type === 'user_update' && data.user) {
              // Authoritative realtime profile/balance/boost update
              // (with the event's server timestamp, so a buffered/stale event cannot stop the card)
              this.mergeRealtimeUser(data.user, Number(data.timestamp) || 0);
            } else if (data.type === 'notification' && data.notification) {
              const notif = data.notification;
              const notifs = this.getNotifications();
              const existingIndex = notifs.findIndex(n => n.id === notif.id);
              if (existingIndex < 0) {
                notifs.unshift(notif);
                localStorage.setItem(STORAGE_NOTIFICATIONS, JSON.stringify(notifs));
              } else if (!notifs[existingIndex].metadata?.transferIntent && notif.metadata?.transferIntent) {
                const existing = notifs[existingIndex];
                notifs[existingIndex] = { ...existing, ...notif, isRead: existing.isRead || notif.isRead };
                localStorage.setItem(STORAGE_NOTIFICATIONS, JSON.stringify(notifs));
              }
              // Toast exactly once per notification id (SSE + poll both deliver)
              if (!this.seenNotificationIds.has(notif.id)) {
                this.seenNotificationIds.add(notif.id);
                const toastType = notif.type === 'TRANSFER_RECEIVED' || notif.type === 'TRANSFER_SENT'
                  ? notif.type
                  : 'SYSTEM_ALERT';
                this.triggerToast({
                  id: notif.id,
                  type: toastType,
                  title: notif.title || 'BoostPay Alert',
                  amount: Number.isFinite(Number(notif.amount)) ? Number(notif.amount) : undefined,
                  transferIntent: getTransferIntent(notif) || undefined,
                  senderId: notif.metadata?.senderId,
                  referenceId: notif.referenceId,
                  timestamp: Number(notif.timestamp) || Date.now(),
                  message: notif.message || ''
                });
              }
            } else if (data.type === 'banner') {
              this.triggerBanner(data.banner || null);
            } else if (data.type === 'boost_cycle_complete') {
              this.triggerToast({
                id: 'toast-cyc-' + Date.now(),
                type: 'SUCCESS',
                title: 'Boosting Cycle Complete',
                message: `Yield reward of ${formatGlobalMoney(Number(data.reward || 0), 8)} was credited to your wallet.`
              } as any);
            } else if (data.type === 'typing' && data.conversationId) {
              for (const cb of this.typingListeners) {
                try { cb({ conversationId: data.conversationId, userId: data.userId, timestamp: data.timestamp }); } catch { /* ignore */ }
              }
            } else if (data.type === 'session_revoked') {
              // Single-device login: the server revoked this session because the
              // account signed in somewhere else. Drop the session right away
              // instead of waiting for the next API call to return 401.
              isTerminated = true;
              try { es.close(); } catch { /* ignore */ }
              this.chatEventSource = null;
              this.activeStreamUserId = null;
              this.setCurrentUser(null);
              try {
                window.dispatchEvent(new CustomEvent('boostpay:session-revoked', {
                  detail: { reason: String(data.reason || 'Signed in on another device.') }
                }));
              } catch { /* ignore */ }
            } else if (data.type === 'chat_event' && data.event) {
              this.handleChatEvent(data);
            } else if (data.type === 'agent_chat_message') {
              // An agent replied / wrote in the user↔agent thread: let the chat
              // sheets and the Pay-an-Agent badge refresh immediately.
              try {
                window.dispatchEvent(new CustomEvent('boostpay:agent-chat', {
                  detail: { agentId: String(data.agentId || ''), at: Number(data.at || Date.now()) }
                }));
              } catch { /* ignore */ }
            } else if (data.type === 'call_signal' && data.signal) {
              for (const cb of this.callSignalListeners) {
                try { cb({ from: String(data.from || ''), signal: data.signal }); } catch { /* listener error */ }
              }
            }
          } catch (e) {
            console.warn('Error parsing SSE event data:', e);
          }
        };

        es.onerror = () => {
          if (!isTerminated) {
            es.close();
            this.chatEventSource = null;
            // Auto reconnect after 2.5s
            setTimeout(() => {
              if (!isTerminated) connect();
            }, 2500);
          }
        };
      } catch (err) {
        console.warn('SSE stream error:', err);
      }
    };

    connect();

    return () => {
      isTerminated = true;
      if (this.chatEventSource) {
        this.chatEventSource.close();
        this.chatEventSource = null;
      }
      this.activeStreamUserId = null;
    };
  }

  /**
   * Toggle emoji reaction on a message
   */
  static async toggleMessageReaction(
    messageId: string,
    emoji: string,
    userId: string
  ): Promise<{ success: boolean; reactions?: Record<string, string[]> }> {
    const msgs = this.getMessages();
    const idx = msgs.findIndex(m => m.id === messageId);
    let updatedReactions: Record<string, string[]> = {};

    if (idx >= 0) {
      const msg = msgs[idx];
      const reactions = { ...(msg.reactions || {}) };
      const currentList: string[] = Array.isArray(reactions[emoji]) ? [...reactions[emoji]] : [];
      if (currentList.includes(userId)) {
        reactions[emoji] = currentList.filter(id => id !== userId);
        if (reactions[emoji].length === 0) delete reactions[emoji];
      } else {
        reactions[emoji] = [...currentList, userId];
      }
      msgs[idx] = { ...msg, reactions };
      localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(msgs));
      this.triggerChatUpdate(this.getConversations(), msgs);
      updatedReactions = reactions;
    }

    try {
      const res = await fetch('/api/chat/react', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ messageId, userId, emoji })
      });
      if (res.ok) {
        const data = await res.json();
        return { success: true, reactions: data.reactions };
      }
    } catch {
      // Keep optimistic
    }
    return { success: true, reactions: updatedReactions };
  }

  /**
   * Atomic message sender invoking authoritative /api/chat/send
   */
  static async sendChatMessage(
    recipientId: string,
    text: string,
    senderRole?: 'USER' | 'ADMIN',
    callInfo?: Message['callInfo'],
    voice?: { data: string; durationMs: number },
    extra?: {
      replyTo?: { id: string; text: string; senderId: string } | null;
      photoData?: string;
      forwardedFrom?: string;
      fileData?: string;
      fileName?: string;
      fileSize?: number;
      contactId?: string;
      poll?: { question: string; options: { text: string; votes: string[] }[] };
      stickerEmoji?: string;
    }
  ): Promise<{ success: boolean; message?: Message; conversation?: Conversation; error?: string }> {
    const cur = this.getCurrentUser();
    const senderId = senderRole === 'ADMIN' ? 'ADMIN_SUPPORT' : (cur?.id || '1');
    const role = senderRole || (senderId === 'ADMIN_SUPPORT' ? 'ADMIN' : 'USER');

    const cleanText = text.trim();
    if (!cleanText) return { success: false, error: 'Message cannot be empty' };

    const convId = this.getCanonicalConversationId(senderId, recipientId);
    const now = Date.now();

    // Optimistic message
    const optimisticMsg: Message = {
      id: `MSG-OPT-${now}-${Math.random().toString(36).substring(2, 6)}`,
      conversationId: convId,
      senderId,
      senderRole: role,
      text: cleanText,
      timestamp: now,
      ...(callInfo ? { kind: 'call' as const, callInfo } : {}),
      ...(voice ? { kind: 'voice' as const, voiceData: voice.data, voiceDurationMs: voice.durationMs, text: '🎤 Voice message' } : {}),
      ...(extra?.photoData ? { kind: 'photo' as const, photoData: extra.photoData, text: text || '📷 Photo' } : {}),
      ...(extra?.fileData ? { kind: 'file' as const, fileData: extra.fileData, fileName: extra.fileName, fileSize: extra.fileSize, text: text || `📎 ${extra.fileName || 'file'}` } : {}),
      ...(extra?.contactId ? { kind: 'contact' as const, contactId: extra.contactId, text: text || '👤 Contact card' } : {}),
      ...(extra?.poll ? { kind: 'poll' as const, poll: extra.poll, text: text || `📊 Poll: ${extra.poll.question}` } : {}),
      ...(extra?.stickerEmoji ? { kind: 'sticker' as const, stickerEmoji: extra.stickerEmoji, text: extra.stickerEmoji } : {}),
      ...(extra?.replyTo ? { replyTo: extra.replyTo } : {}),
      ...(extra?.forwardedFrom ? { forwardedFrom: extra.forwardedFrom } : {})
    };

    // Save optimistically locally
    const localMsgs = this.getMessages();
    localMsgs.push(optimisticMsg);
    localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(localMsgs));

    const localConvs = this.getConversations();
    const cIdx = localConvs.findIndex(c => c.id === convId);
    let updatedConv: Conversation;
    if (cIdx >= 0) {
      localConvs[cIdx].lastMessage = cleanText;
      localConvs[cIdx].lastMessageAt = now;
      updatedConv = localConvs[cIdx];
    } else {
      updatedConv = {
        id: convId,
        participants: senderId === 'ADMIN_SUPPORT'
          ? [recipientId, 'ADMIN_SUPPORT']
          : [senderId, recipientId].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
        lastMessage: cleanText,
        lastMessageAt: now
      };
      localConvs.unshift(updatedConv);
    }
    localStorage.setItem(STORAGE_CONVERSATIONS, JSON.stringify(localConvs));
    this.triggerChatUpdate(localConvs, localMsgs);

    try {
      const res = await fetch('/api/chat/send', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({
          senderId,
          senderRole: role,
          recipientId,
          text: cleanText,
          ...(callInfo ? { kind: 'call', callInfo } : {}),
          ...(voice ? { kind: 'voice', voiceData: voice.data, voiceDurationMs: voice.durationMs } : {}),
          ...(extra?.photoData ? { kind: 'photo', photoData: extra.photoData } : {}),
          ...(extra?.fileData ? { kind: 'file', fileData: extra.fileData, fileName: extra.fileName, fileSize: extra.fileSize } : {}),
          ...(extra?.contactId ? { kind: 'contact', contactId: extra.contactId } : {}),
          ...(extra?.poll ? { kind: 'poll', poll: extra.poll } : {}),
          ...(extra?.stickerEmoji ? { kind: 'sticker', stickerEmoji: extra.stickerEmoji } : {}),
          ...(extra?.replyTo ? { replyTo: extra.replyTo } : {}),
          ...(extra?.forwardedFrom ? { forwardedFrom: extra.forwardedFrom } : {})
        })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.message) {
          // Replace optimistic message with confirmed server message, and drop
          // any SSE-delivered copy so the same message never renders twice.
          const seenIds = new Set<string>();
          const refreshedMsgs = this.getMessages().map(m =>
            m.id === optimisticMsg.id ? data.message : m
          ).filter((m: any) => {
            if (!m || seenIds.has(m.id)) return false;
            seenIds.add(m.id);
            return true;
          });
          localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(refreshedMsgs));
          const refreshedConvs = this.getConversations().map(c =>
            c.id === convId ? { ...c, ...data.conversation } : c
          );
          localStorage.setItem(STORAGE_CONVERSATIONS, JSON.stringify(refreshedConvs));
          this.triggerChatUpdate(refreshedConvs, refreshedMsgs);
          return { success: true, message: data.message, conversation: data.conversation };
        }
      }
      // Server rejected the message (e.g. attachments are photo-only): drop the
      // optimistic bubble so it never looks delivered when it was not.
      let reason = 'Message could not be sent.';
      try { const err = await res.json(); if (err && err.error) reason = String(err.error); } catch { /* ignore */ }
      const rolledBack = this.getMessages().filter(m => m.id !== optimisticMsg.id);
      localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(rolledBack));
      this.triggerChatUpdate(this.getConversations(), rolledBack);
      return { success: false, error: reason };
    } catch {
      // Offline fallback: keep optimistic message
      return { success: true, message: optimisticMsg, conversation: updatedConv };
    }
  }

  /**
   * Fetch conversations and messages from server real-time without full database bloat
   */
  static async syncChatState(userId?: string): Promise<{ conversations: Conversation[], messages: Message[] }> {
    try {
      const query = userId ? `?userId=${encodeURIComponent(userId)}` : '';
      const res = await fetch(`/api/chat/messages${query}`, { headers: this.authHeaders() });
      if (res.ok) {
        const data = await res.json();
        const incomingConvs: Conversation[] = data.conversations || [];
        const incomingMsgs: Message[] = data.messages || [];

        // Merge incoming messages non-destructively
        const localMsgs = this.getMessages();
        const msgMap = new Map<string, Message>();
        for (const m of localMsgs) msgMap.set(m.id, m);
        for (const m of incomingMsgs) msgMap.set(m.id, m);
        const mergedMsgs = Array.from(msgMap.values()).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
        localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(mergedMsgs));

        // Merge incoming conversations non-destructively
        const localConvs = this.getConversations();
        const convMap = new Map<string, Conversation>();
        for (const c of localConvs) convMap.set(c.id, c);
        for (const c of incomingConvs) {
          if (!convMap.has(c.id)) {
            convMap.set(c.id, c);
          } else {
            const cur = convMap.get(c.id)!;
            if ((c.lastMessageAt || 0) >= (cur.lastMessageAt || 0)) {
              convMap.set(c.id, { ...cur, ...c });
            }
          }
        }
        const mergedConvs = Array.from(convMap.values()).sort((a, b) => (b.lastMessageAt || 0) - (a.lastMessageAt || 0));
        localStorage.setItem(STORAGE_CONVERSATIONS, JSON.stringify(mergedConvs));

        this.triggerChatUpdate(mergedConvs, mergedMsgs);
        return {
          conversations: mergedConvs,
          messages: mergedMsgs
        };
      }
    } catch (err) {
      console.warn('syncChatState network error:', err);
    }
    const conversations = this.getConversations();
    const messages = this.getMessages();
    this.triggerChatUpdate(conversations, messages);
    return {
      conversations,
      messages
    };
  }

  /**
   * Persist one copy of the user directory. The old `boostpay_users` key held a
   * second full copy of the same data, which could push localStorage over quota.
   * Remove that legacy copy before writing v4; migrate legacy-only installs safely.
   */
  private static persistUsersCache(users: User[]): void {
    const json = JSON.stringify(users);
    let legacyRaw: string | null = null;
    let hasPrimary = false;

    try {
      hasPrimary = localStorage.getItem(STORAGE_USERS) !== null;
      legacyRaw = localStorage.getItem(STORAGE_LEGACY_USERS);
      if (legacyRaw !== null) localStorage.removeItem(STORAGE_LEGACY_USERS);
    } catch {
      // The guarded write below will handle unavailable or restricted storage.
    }

    try {
      localStorage.setItem(STORAGE_USERS, json);
      try { localStorage.removeItem(STORAGE_LEGACY_USERS); } catch { /* best effort cleanup */ }
    } catch (error) {
      // If this was a legacy-only install and the migration failed, keep its old
      // copy rather than throwing away the only cached directory.
      if (!hasPrimary && legacyRaw !== null) {
        try {
          if (localStorage.getItem(STORAGE_USERS) === null) {
            localStorage.setItem(STORAGE_LEGACY_USERS, legacyRaw);
          }
        } catch { /* best effort recovery */ }
      }

      const storageError = error as { name?: string; code?: number } | null;
      const isQuotaExceeded = storageError?.name === 'QuotaExceededError'
        || storageError?.name === 'NS_ERROR_DOM_QUOTA_REACHED'
        || storageError?.code === 22
        || storageError?.code === 1014;
      if (isQuotaExceeded) {
        console.warn('Browser storage is full; the user directory remains available from the server.');
        return;
      }
      throw error;
    }
  }

  static getUsers(): User[] {
    const primaryRaw = localStorage.getItem(STORAGE_USERS);
    const legacyRaw = localStorage.getItem(STORAGE_LEGACY_USERS);
    let raw = primaryRaw || legacyRaw;
    let fromLegacy = !primaryRaw;

    if (!raw) {
      if (legacyRaw !== null) {
        try { localStorage.removeItem(STORAGE_LEGACY_USERS); } catch { /* best effort cleanup */ }
      }
      return [];
    }

    try {
      let parsed: User[];
      try {
        parsed = JSON.parse(raw);
      } catch {
        // If v4 was corrupted, the old copy may still be recoverable.
        if (!legacyRaw || fromLegacy) return [];
        parsed = JSON.parse(legacyRaw);
        fromLegacy = true;
      }
      if (!Array.isArray(parsed)) return [];
      let needsSave = false;
      const migrated = parsed.map(u => {
        if (LEGACY_USER_MAP[u.id]) {
          needsSave = true;
          return { ...u, id: LEGACY_USER_MAP[u.id] };
        }
        return u;
      });
      if (needsSave || fromLegacy) {
        this.persistUsersCache(migrated);
      } else if (legacyRaw !== null) {
        // v4 is authoritative; discard the duplicate legacy directory to reclaim quota.
        try { localStorage.removeItem(STORAGE_LEGACY_USERS); } catch { /* best effort cleanup */ }
      }
      return migrated;
    } catch {
      return [];
    }
  }

  static saveUsers(users: User[]): void {
    this.persistUsersCache(users);
    this.scheduleSync();
  }

  /**
   * Synchronous, instant session retriever - NEVER resets or logs out on reload!
   * Checks primary storage key, fallback legacy keys, and stored User ID.
   */
  static getCurrentUser(): User | null {
    // 1. Try primary storage key
    let raw = localStorage.getItem(STORAGE_CURRENT_USER);

    // 2. Fallback to legacy keys
    if (!raw) {
      for (const k of LEGACY_USER_KEYS) {
        const val = localStorage.getItem(k);
        if (val) {
          raw = val;
          localStorage.setItem(STORAGE_CURRENT_USER, val);
          break;
        }
      }
    }

    if (raw) {
      try {
        const parsed: User = JSON.parse(raw);
        if (parsed && parsed.id) {
          if (LEGACY_USER_MAP[parsed.id]) {
            parsed.id = LEGACY_USER_MAP[parsed.id];
            localStorage.setItem(STORAGE_CURRENT_USER, JSON.stringify(parsed));
            localStorage.setItem(STORAGE_CURRENT_USER_ID, parsed.id);
          }
          // Merge with freshest user from collection — strip secrets
          const users = this.getUsers();
          const fresh = users.find(u => u.id === parsed.id);
          if (fresh) {
            const { password: _p1, phrase: _ph1, passwordPlain: _pp1, ...cleanFresh } = fresh as any;
            const { password: _p2, phrase: _ph2, passwordPlain: _pp2, ...cleanParsed } = parsed as any;
            return { ...(cleanFresh as any), ...(cleanParsed as any) } as any;
          }
          const { password: _pp, phrase: _ph, passwordPlain: _ppp, ...cleanParsed2 } = parsed as any;
          return cleanParsed2 as any;
        }
      } catch {
        // Fall through to ID-based lookup
      }
    }

    // 3. Fallback: check stored user ID
    for (const idKey of LEGACY_USER_ID_KEYS) {
      let curId = localStorage.getItem(idKey);
      if (curId) {
        if (LEGACY_USER_MAP[curId]) {
          curId = LEGACY_USER_MAP[curId];
          localStorage.setItem(idKey, curId);
        }
        const users = this.getUsers();
        const user = users.find(u => u.id === curId);
        if (user) {
          localStorage.setItem(STORAGE_CURRENT_USER, JSON.stringify(user));
          localStorage.setItem(STORAGE_CURRENT_USER_ID, user.id);
          return user;
        }
      }
    }

    return null;
  }

  /**
   * Sets current user session both by object and by ID across multiple keys
   */
  static setCurrentUser(user: User | null): void {
    if (!user) {
      localStorage.removeItem(STORAGE_CURRENT_USER);
      localStorage.removeItem(STORAGE_CURRENT_USER_ID);
      for (const k of LEGACY_USER_KEYS) localStorage.removeItem(k);
      for (const k of LEGACY_USER_ID_KEYS) localStorage.removeItem(k);
      this.setAuthToken(null);
    } else {
      const { password: _sp, phrase: _sph, passwordPlain: _spp, passwordHash: _sph2, resetToken: _rt, resetExpires: _re, emailVerificationCode: _evc, emailVerificationExpires: _eve, ...cleanUser } = user as any;
      const serialized = JSON.stringify(cleanUser);
      localStorage.setItem(STORAGE_CURRENT_USER, serialized);
      localStorage.setItem(STORAGE_CURRENT_USER_ID, cleanUser.id);
      localStorage.setItem('boostpay_current_user', serialized);
      localStorage.setItem('boostpay_user_id', cleanUser.id);

      // Ensure user is also saved in users array — without secrets
      const users = this.getUsers();
      const idx = users.findIndex(u => u.id === cleanUser.id);
      if (idx >= 0) {
        const { password: _op, phrase: _oph, passwordPlain: _opp, ...restExisting } = users[idx] as any;
        users[idx] = { ...restExisting, ...cleanUser } as any;
      } else {
        users.push(cleanUser as any);
      }
      this.persistUsersCache(users);
    }
  }




  // --- Session tokens (sent as `Authorization: Bearer <token>` on API calls) ---

  static getAuthToken(): string | null {
    return localStorage.getItem(STORAGE_AUTH_TOKEN);
  }

  static setAuthToken(token: string | null | undefined): void {
    if (token) {
      localStorage.setItem(STORAGE_AUTH_TOKEN, token);
    } else {
      localStorage.removeItem(STORAGE_AUTH_TOKEN);
    }
  }

  // Admin helpers removed from user bundle — admin panel has separate store
  static getAuditLogs(): Promise<any[]> { return Promise.resolve([]); }
  /** Headers for endpoints that require a signed user token. */
  static getDeviceFingerprint(): string {
    try {
      const ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '') || '';
      const lang = (typeof navigator !== 'undefined' ? navigator.language : '') || '';
      const plat = (typeof navigator !== 'undefined' ? (navigator as any).platform || '' : '') || '';
      const tz = (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '') || '';
      const scr = (typeof window !== 'undefined' && window.screen) ? `${window.screen.width}x${window.screen.height}x${window.screen.colorDepth}` : '';
      const raw = `${ua}|${lang}|${plat}|${tz}|${scr}`;
      // simple hash — base64 trimmed
      let h = 0; for (let i=0;i<raw.length;i++) h = ((h<<5)-h)+raw.charCodeAt(i) |0;
      return `fp_${Math.abs(h).toString(36)}_${raw.length}`;
    } catch { return ''; }
  }
  static authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const fp = this.getDeviceFingerprint();
    if (fp) headers['X-Device-Fingerprint'] = fp;
    const tok = this.getAuthToken();
    if (tok) headers['Authorization'] = `Bearer ${tok}`;
    return headers;
  }


  /** The server strips credentials — never persist secrets in localStorage. */
  /** Remember that the server itself just confirmed the current boost state. */
  private static noteBoostConfirmed(serverTime?: number): void {
    this.boostConfirmedAtClient = Date.now();
    const st = Number(serverTime) || 0;
    if (st > 0) this.boostConfirmedAtServer = st;
    this.boostPendingAtClient = 0;
  }

  /**
   * True when an incoming payload was produced BEFORE the boost action the server already
   * confirmed — in either direction (an old "idle" answer must not stop a running card, and an
   * old "running" answer must not undo a pause). Compares the payload's own server clock
   * (`serverTime`, or the SSE event timestamp) with the clock stamp of the confirmed action,
   * so phone-clock skew and slow mobile round-trips cannot reorder state.
   */
  private static boostPayloadIsOlder(serverUser: any, ordering?: { clientIssuedAt?: number; serverAt?: number }): boolean {
    const srvAt = Number((ordering && ordering.serverAt) || (serverUser && serverUser.serverTime) || 0);
    if (this.boostConfirmedAtServer > 0 && srvAt > 0) return srvAt < this.boostConfirmedAtServer - 50;
    const clientRef = Math.max(this.boostConfirmedAtClient, this.boostPendingAtClient);
    if (!clientRef) return false;
    if (Date.now() - clientRef > 60000) return false;
    if (ordering && ordering.clientIssuedAt) return ordering.clientIssuedAt < clientRef;
    return false;
  }

  /**
   * Legacy guard for payloads that carry no timestamp at all: a live local cycle must not be
   * cleared by an "idle" answer for 60 s after the server confirmed the start.
   */
  private static isStaleIdlePayload(serverUser: any, localUser: any, ordering?: { clientIssuedAt?: number; serverAt?: number }): boolean {
    if (!serverUser || !localUser) return false;
    if (String(serverUser.id) !== String(localUser.id)) return false;
    const localBs = (localUser as any).boostState;
    const srvBs = (serverUser as any).boostState;
    if (!localBs || !srvBs) return false;
    if (!localBs.isActive || srvBs.isActive) return false;      // only a RUNNING local vs IDLE server
    const clientRef = Math.max(this.boostConfirmedAtClient, this.boostPendingAtClient);
    if (!clientRef || Date.now() - clientRef > 60000) return false;
    if (ordering && ordering.clientIssuedAt) return ordering.clientIssuedAt < clientRef;
    if (ordering && ordering.serverAt) {
      return this.boostConfirmedAtServer > 0 && ordering.serverAt < this.boostConfirmedAtServer;
    }
    return true;   // no ordering information: keep the confirmed cycle, then re-verify with the server
  }

  /** One short-delay authoritative re-read so a rejected payload can never hide a real stop. */
  private static scheduleBoostReverify(userId: string): void {
    if (this.boostReverifyTimer) return;
    this.boostReverifyTimer = setTimeout(() => {
      this.boostReverifyTimer = null;
      void this.syncUserFromServer(userId).catch(() => {});
    }, 1500);
  }

  private static mergeServerUser(serverUser: User, localUser?: User | null, ordering?: { clientIssuedAt?: number; serverAt?: number }): User {
    const { password, phrase, passwordPlain, passwordHash, resetToken, resetExpires, emailVerificationCode, emailVerificationExpires, ...clean } = serverUser as any;
    // Out-of-order safety: a poll/event produced before the user's Start tap must not flip the
    // running card back to "stopped" (the server keeps compounding, so the UI would lie until reload).
    const localBs = localUser && (localUser as any).boostState;
    if (localBs && (this.boostPayloadIsOlder(serverUser as any, ordering)
        || this.isStaleIdlePayload(serverUser as any, localUser as any, ordering))) {
      (clean as any).boostState = localBs;
    }
    return clean as User;
  }




  /**
   * Real-time server sync for a single user (keeps boost state and balance 100% accurate)
   */
  static async syncUserFromServer(userId: string): Promise<User | null> {
    const issuedAt = Date.now();   // payloads created before a Start tap are rejected (see isStaleIdlePayload)
    try {
      const res = await fetch(`/api/users/${userId}`, { headers: this.authHeaders() });
      if (res.ok) {
        const data = await res.json();
        if (data.user) {
          // Server responses omit credentials — preserve any local secrets
          const users = this.getUsers();
          const idx = users.findIndex(u => u.id === userId);
          const localCopy = idx >= 0 ? users[idx] : this.getCurrentUser();
          const stale = this.boostPayloadIsOlder(data.user, { clientIssuedAt: issuedAt })
            || this.isStaleIdlePayload(data.user, localCopy, { clientIssuedAt: issuedAt });
          const freshUser: User = this.mergeServerUser(data.user, localCopy, { clientIssuedAt: issuedAt });
          if (stale) this.scheduleBoostReverify(userId);
          // Update in local users array
          if (idx >= 0) {
            users[idx] = freshUser;
          } else {
            users.push(freshUser);
          }
          this.persistUsersCache(users);

          // If this is current user, update session
          const curId = localStorage.getItem(STORAGE_CURRENT_USER_ID);
          if (curId === userId) {
            this.setCurrentUser(freshUser);
          }

          // If notifications returned, update and check for real-time alerts
          if (data.notifications && Array.isArray(data.notifications)) {
            const allNotifs = this.getNotifications();
            let hasNewNotifs = false;

            for (const n of data.notifications) {
              const existingIndex = allNotifs.findIndex(existing => existing.id === n.id);
              if (existingIndex < 0) {
                allNotifs.unshift(n);
                hasNewNotifs = true;
              } else {
                const existing = allNotifs[existingIndex];
                // Upgrade a locally cached receipt with the server-locked P2P face amount/quote.
                if (!existing.metadata?.transferIntent && n.metadata?.transferIntent) {
                  allNotifs[existingIndex] = { ...existing, ...n, isRead: existing.isRead || n.isRead };
                  hasNewNotifs = true;
                }
              }

              // Real-time transfer toast alert check!
              if (this.hasSeededInitialHistory && !this.seenNotificationIds.has(n.id)) {
                this.seenNotificationIds.add(n.id);
                if (n.type === 'TRANSFER_RECEIVED' || n.type === 'TRANSFER_SENT') {
                  this.triggerToast({
                    id: n.id,
                    type: n.type,
                    title: n.type === 'TRANSFER_RECEIVED' ? 'Funds Received' : 'Transfer Sent',
                    amount: n.amount,
                    transferIntent: getTransferIntent(n) || undefined,
                    senderId: n.metadata?.senderId,
                    referenceId: n.referenceId,
                    timestamp: n.timestamp,
                    message: n.message
                  });
                }
              } else if (!this.hasSeededInitialHistory) {
                this.seenNotificationIds.add(n.id);
              }
            }

            if (hasNewNotifs) {
              localStorage.setItem(STORAGE_NOTIFICATIONS, JSON.stringify(allNotifs));
            }
          }

          // If transactions returned, update and check for newly received transfers
          if (data.transactions && Array.isArray(data.transactions)) {
            const allTxs = this.getTransactions();
            let hasNewTxs = false;

            for (const t of data.transactions) {
              const known = allTxs.find((x: any) => x.id === t.id);
              if (known) {
                if (txChanged(known, t)) { Object.assign(known, t); hasNewTxs = true; }
                this.seenNotificationIds.add(t.id);
                continue;
              }
              if (true) {
                allTxs.unshift(t);
                hasNewTxs = true;

                // If this is an incoming transfer and we already seeded history, trigger toast!
                if (this.hasSeededInitialHistory && t.type === 'TRANSFER_RECEIVED' && !this.seenNotificationIds.has(t.id)) {
                  this.seenNotificationIds.add(t.id);
                  const transferIntent = getTransferIntent(t);
                  this.triggerToast({
                    id: t.id,
                    type: 'TRANSFER_RECEIVED',
                    title: 'Funds Received',
                    amount: t.amount,
                    transferIntent: transferIntent || undefined,
                    senderId: t.senderId,
                    referenceId: t.id,
                    timestamp: t.timestamp,
                    message: `Received ${transferIntent ? formatTransferAmount(transferIntent) : formatGlobalMoney(Number(t.amount))} from #${t.senderId || 'Peer'}`
                  });
                }
              } else {
                this.seenNotificationIds.add(t.id);
              }
            }

            if (hasNewTxs) {
              localStorage.setItem(STORAGE_TRANSACTIONS, JSON.stringify(allTxs));
              this.txCached = null; // direct write — drop the memo
            }
          }

          if (!this.hasSeededInitialHistory) {
            this.hasSeededInitialHistory = true;
          }

          return freshUser;
        }
      }
    } catch {
      // Return local cache on network error
    }
    return this.getCurrentUser();
  }

  /**
   * Tell the user why a boost action did not take effect. The server owns boost
   * state, so the app must never pretend a cycle is running locally.
   */
  private static boostFailureToast(title: string, message: string): void {
    this.triggerToast({
      id: `T-BOOST-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type: 'SYSTEM_ALERT',
      title,
      message,
      timestamp: Date.now()
    });
  }

  /**
   * Start 24/7 background boost directly on the server
   */
  static async startServerBoost(userId: string): Promise<User | null> {
    // Any poll/event produced from now until the response lands is older than this action.
    this.boostPendingAtClient = Date.now();
    try {
      const res = await fetch('/api/boost/start', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ userId })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.user) {
        this.noteBoostConfirmed(data.serverTime);   // this answer is newer than anything in flight
        this.saveSingleUser(data.user);
        return data.user;
      }
      // No local fallback: a fake local cycle used to be pushed to /api/sync and showed a
      // running boost (with progress) that the server knew nothing about, so the balance
      // never grew. Report the server's answer instead.
      this.boostPendingAtClient = 0;
      this.boostFailureToast('Boost not started', (data && data.error) || 'Please try again.');
      return null;
    } catch (err) {
      console.warn('startServerBoost network error:', err);
      this.boostPendingAtClient = 0;
      this.boostFailureToast('Connection problem', 'Cannot reach the server right now. Check your connection and try again.');
      return null;
    }
  }

  /**
   * Pause boost on the server
   */
  static async pauseServerBoost(userId: string): Promise<User | null> {
    // Any poll/event produced from now until the response lands is older than this action.
    // pause is also a state change, tracked the same way\n      this.boostPendingAtClient = Date.now();
    try {
      const res = await fetch('/api/boost/pause', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ userId })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.user) {
        this.noteBoostConfirmed(data.serverTime);   // this answer is newer than anything in flight
        this.saveSingleUser(data.user);
        return data.user;
      }
      this.boostPendingAtClient = 0;
      this.boostFailureToast('Could not pause', (data && data.error) || 'Please try again.');
      return null;
    } catch (err) {
      console.warn('pauseServerBoost network error:', err);
      this.boostPendingAtClient = 0;
      this.boostFailureToast('Connection problem', 'Cannot reach the server right now. Check your connection and try again.');
      return null;
    }
  }

  /**
   * Resume boost on the server
   */
  static async resumeServerBoost(userId: string): Promise<User | null> {
    // Any poll/event produced from now until the response lands is older than this action.
    this.boostPendingAtClient = Date.now();
    try {
      const res = await fetch('/api/boost/resume', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ userId })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.user) {
        this.noteBoostConfirmed(data.serverTime);   // this answer is newer than anything in flight
        this.saveSingleUser(data.user);
        return data.user;
      }
      this.boostPendingAtClient = 0;
      this.boostFailureToast('Could not resume', (data && data.error) || 'Please try again.');
      return null;
    } catch (err) {
      console.warn('resumeServerBoost network error:', err);
      this.boostPendingAtClient = 0;
      this.boostFailureToast('Connection problem', 'Cannot reach the server right now. Check your connection and try again.');
      return null;
    }
  }

  private static saveSingleUser(user: User): void {
    const users = this.getUsers();
    const idx = users.findIndex(u => u.id === user.id);
    if (idx >= 0) {
      users[idx] = this.mergeServerUser(user, users[idx]);
    } else {
      users.push(user);
    }
    this.persistUsersCache(users);
    const curId = localStorage.getItem(STORAGE_CURRENT_USER_ID);
    if (curId === user.id) {
      this.setCurrentUser(user);
    }
  }

  static getConfig(): SystemConfig {
    const raw = localStorage.getItem(STORAGE_CONFIG);
    if (!raw) return getDefaultConfig();
    try {
      const parsed: SystemConfig = JSON.parse(raw);
      if (parsed && parsed.minuteRatePercent === undefined) {
        parsed.minuteRatePercent = 0.001605;
        parsed.hourlyRatePercent = 0.09634;
        localStorage.setItem(STORAGE_CONFIG, JSON.stringify(parsed));
      }
      return parsed;
    } catch {
      return getDefaultConfig();
    }
  }

  static saveConfig(config: SystemConfig): void {
    localStorage.setItem(STORAGE_CONFIG, JSON.stringify(config));
    this.pushToServer();
  }

  /** Parsed transactions cached in memory; invalidated by saveTransactions(). */
  private static txCached: Transaction[] | null = null;

  static getTransactions(): Transaction[] {
    if (this.txCached) return this.txCached;
    const raw = localStorage.getItem(STORAGE_TRANSACTIONS);
    if (!raw) { this.txCached = []; return this.txCached; }
    try {
      const list: Transaction[] = JSON.parse(raw);
      if (!Array.isArray(list)) return [];
      let changed = false;
      const migrated = list.map(t => {
        let tChanged = false;
        let uId = t.userId;
        let sId = t.senderId;
        let rId = t.recipientId;
        let notes = t.notes;
        if (LEGACY_USER_MAP[uId]) { uId = LEGACY_USER_MAP[uId]; tChanged = true; }
        if (sId && LEGACY_USER_MAP[sId]) { sId = LEGACY_USER_MAP[sId]; tChanged = true; }
        if (rId && LEGACY_USER_MAP[rId]) { rId = LEGACY_USER_MAP[rId]; tChanged = true; }
        if (notes && (notes.includes('#849201') || notes.includes('#223344'))) {
          notes = notes.replace('#849201', '#1').replace('#223344', '#2');
          tChanged = true;
        }
        if (tChanged) {
          changed = true;
          return { ...t, userId: uId, senderId: sId, recipientId: rId, notes };
        }
        return t;
      });
      if (changed) {
        localStorage.setItem(STORAGE_TRANSACTIONS, JSON.stringify(migrated));
      }
      this.txCached = migrated;
      return migrated;
    } catch {
      return [];
    }
  }

  static saveTransactions(txs: Transaction[]): void {
    localStorage.setItem(STORAGE_TRANSACTIONS, JSON.stringify(txs));
    this.txCached = txs;
    this.scheduleSync();
  }

  static getConversations(): Conversation[] {
    const raw = localStorage.getItem(STORAGE_CONVERSATIONS);
    if (!raw) return [];
    try {
      return JSON.parse(raw);
    } catch {
      return [];
    }
  }

  static saveConversations(convs: Conversation[]): void {
    localStorage.setItem(STORAGE_CONVERSATIONS, JSON.stringify(convs));
    this.pushToServer();
  }

  static getMessages(): Message[] {
    const raw = localStorage.getItem(STORAGE_MESSAGES);
    if (!raw) return [];
    try {
      return JSON.parse(raw);
    } catch {
      return [];
    }
  }

  static saveMessages(msgs: Message[]): void {
    localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(msgs));
    this.pushToServer();
  }

  /**
   * Calculates the dynamic duration in milliseconds based on relative balance rank:
   * "jar balance sobcheye besi tar 24 gonta , jar balance kom tar min 1 min"
   * Highest balance in the system receives 24 hours (86,400,000 ms).
   * Lowest balance receives 1 minute (60,000 ms).
   */
  static calculateDynamicDuration(userBalance: number, users: User[]): number {
    const config = this.getConfig();
    const minMs = config.minBoostMs || 60000; // 1 minute
    const maxMs = config.maxBoostMs || 86400000; // 24 hours

    const numBal = Number(userBalance) || 0;

    if (!users || users.length <= 1) {
      if (numBal <= 0) return minMs;
      if (numBal >= 1000) return maxMs;
      return Math.round(minMs + (numBal / 1000) * (maxMs - minMs));
    }

    const balances = users.map(u => Number(u.balance) || 0);
    const minBal = Math.min(...balances);
    const maxBal = Math.max(...balances);

    if (maxBal === minBal) {
      return numBal > 0 ? maxMs : minMs;
    }

    const clamped = Math.max(minBal, Math.min(maxBal, numBal));
    const ratio = (clamped - minBal) / (maxBal - minBal);
    return Math.round(minMs + ratio * (maxMs - minMs));
  }

  /** Start the mandatory inbox proof for a random-looking Gmail signup. */
  static async startSignupEmailVerification(email: string): Promise<{ maskedEmail?: string; expiresInSeconds?: number }> {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!isAllowedGmailSignupEmail(cleanEmail) || !requiresSignupEmailVerification(cleanEmail)) {
      throw new Error('This Gmail address does not need pre-signup verification.');
    }
    let response: Response;
    try {
      response = await fetch('/api/users/signup-email-verification/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail })
      });
    } catch {
      throw new Error('Could not reach the email verification service. Please reconnect and try again.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not send the verification code.');
    return { maskedEmail: data.maskedEmail, expiresInSeconds: data.expiresInSeconds };
  }

  /** Verify the OTP; the returned proof is short-lived and is not stored locally. */
  static async verifySignupEmail(email: string, code: string): Promise<{ proof: string }> {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanCode = String(code || '').trim();
    if (!isAllowedGmailSignupEmail(cleanEmail) || !requiresSignupEmailVerification(cleanEmail)) {
      throw new Error('This signup verification request is invalid.');
    }
    if (!/^\d{6}$/.test(cleanCode)) throw new Error('Enter the six-digit code from your email.');
    let response: Response;
    try {
      response = await fetch('/api/users/signup-email-verification/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, code: cleanCode })
      });
    } catch {
      throw new Error('Could not reach the email verification service. Please reconnect and try again.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not verify the code.');
    if (typeof data.proof !== 'string' || data.proof.length < 32) throw new Error('Verification did not return a valid proof. Please try again.');
    return { proof: data.proof };
  }

  /**
   * Create new user with email, sequential numeric ID & password
  /**
   * Register a new user with Email and Password
   * Server assigns next sequential numeric ID starting from 1 (1, 2, 3...)
   */
  static async registerUser(email: string, password?: string, referralCode?: string, signupEmailVerificationProof?: string): Promise<User> {
    const cleanEmail = email.trim().toLowerCase();
    const cleanPass = password?.trim() || '';
    if (!isAllowedGmailSignupEmail(cleanEmail)) {
      throw new Error('For signup, use your Gmail address without dots or a +tag (example: username@gmail.com).');
    }
    const verificationRequired = requiresSignupEmailVerification(cleanEmail);
    const cleanVerificationProof = String(signupEmailVerificationProof || '').trim();
    if (verificationRequired && !cleanVerificationProof) {
      throw new Error('Verify this Gmail inbox before creating the account.');
    }
    const emailIdentity = normalizeEmailIdentity(cleanEmail);

    // Fast local validation uses Gmail inbox identity, not the typed alias spelling.
    const localUsers = this.getUsers();
    const existingLocal = localUsers.find(u => u.email && normalizeEmailIdentity(u.email) === emailIdentity);
    if (existingLocal) {
      throw new Error('An account with this email address already exists. Please sign in.');
    }

    let serverResponded = false;
    try {
      const cleanRefer = (referralCode||'').trim().replace(/^#/,'').replace(/^REF-?/i,'');
      const dfp2 = this.getDeviceFingerprint();
      const res = await fetch('/api/users/register', {
        method: 'POST',
        headers: { ...this.authHeaders(), ...(dfp2 ? { 'X-Device-Fingerprint': dfp2 } : {}) },
        body: JSON.stringify({
          email: cleanEmail,
          password: cleanPass,
          referralCode: cleanRefer || undefined,
          deviceFingerprint: dfp2 || undefined,
          signupEmailVerificationProof: verificationRequired ? cleanVerificationProof : undefined
        })
      });
      serverResponded = true;

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data.error || 'Registration failed.');
      }

      if (data.user) {
        // Server strips credentials from responses — keep the typed password locally for offline use
        const newUser: User = { ...data.user, password: cleanPass };
        this.setAuthToken(data.token);
        const currentUsers = this.getUsers().filter(u => u.id !== newUser.id);
        currentUsers.push(newUser);
        this.saveUsers(currentUsers);
        this.setCurrentUser(newUser);
        return newUser;
      }
      throw new Error('Registration failed: the server did not return a created account.');
    } catch (err: any) {
      if (serverResponded) throw err;
      if (verificationRequired) {
        throw new Error('Online signup is required for this address. Reconnect and try again; no local account was created.');
      }
      console.warn('Backend offline fallback for registration:', err);
    }

    // Offline local fallback. Re-read after the network wait so two overlapping
    // same-tab registrations don't allocate from the same stale user-list snapshot.
    const fallbackUsers = this.getUsers();
    if (fallbackUsers.some(u => u.email && normalizeEmailIdentity(u.email) === emailIdentity)) {
      throw new Error('An account for this Gmail inbox already exists. Please sign in.');
    }
    const numericId = getNextSequentialUserId(fallbackUsers);
    const initialDuration = this.calculateDynamicDuration(0, fallbackUsers);

    const newUser: User = {
      id: numericId,
      email: cleanEmail,
      balance: 0,
      lifetimeProfit: 0,
      password: cleanPass,
      createdAt: Date.now(),
      boostState: {
        isActive: false,
        isPaused: false,
        startedAt: 0,
        pausedAt: 0,
        elapsedMs: 0,
        targetDurationMs: initialDuration,
        startingBalance: 0,
        accumulatedYield: 0
      }
    };

    fallbackUsers.push(newUser);
    this.saveUsers(fallbackUsers);
    this.setCurrentUser(newUser);
    return newUser;
  }

  /**
   * Login using only Email and Password
   */
  static async loginUser(email: string, password?: string): Promise<{ success: boolean; user?: User; error?: string }> {
    const cleanEmail = email.trim().toLowerCase();
    const cleanPass = password?.trim() || '';

    if (!cleanEmail) {
      return { success: false, error: 'Please enter your email address.' };
    }
    if (!cleanPass) {
      return { success: false, error: 'Please enter your password.' };
    }

    // 1. Authoritative Server-Side Login
    try {
      const dfp = this.getDeviceFingerprint();
      const res = await fetch('/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(dfp ? { 'X-Device-Fingerprint': dfp } : {}) },
        body: JSON.stringify({ email: cleanEmail, password: cleanPass, deviceFingerprint: dfp || undefined })
      });

      const data = await res.json().catch(() => ({}));

      if (res.ok && data.user) {
        // Server strips credentials from responses — keep the typed password locally for offline use
        const user: User = { ...data.user, password: cleanPass };
        this.setAuthToken(data.token);
        // Cache user locally
        const localUsers = this.getUsers().filter(u => u.id !== user.id);
        localUsers.push(user);
        this.saveUsers(localUsers);
        this.setCurrentUser(user);
        this.syncUserFromServer(user.id);
        return { success: true, user };
      }

      if (!res.ok && data.error) {
        return { success: false, error: data.error };
      }
    } catch {
      // Offline fallback
    }

    // 2. Offline Fallback from local store
    const users = this.getUsers();
    const user = findUniqueUserByEmail(users, cleanEmail);

    if (!user) {
      return { success: false, error: 'No account found with this email address. Please create an account.' };
    }

    // Verify password
    if (user.password && user.password !== cleanPass) {
      return { success: false, error: 'Incorrect password for this account. Please try again.' };
    }

    if (user.isBlocked) {
      return { success: false, error: 'This account has been suspended by system administrator.' };
    }

    if (user.isTempLocked) {
      return { success: false, error: 'Account is temporarily locked. Contact support.' };
    }

    this.setCurrentUser(user);
    this.syncUserFromServer(user.id);
    return { success: true, user };
  }

  /**
   * Add a transaction to history and update user balance
   */
  static addTransaction(tx: Omit<Transaction, 'id' | 'timestamp'>): Transaction {
    const transactions = this.getTransactions();
    const newTx: Transaction = {
      ...tx,
      id: 'TX-' + Math.floor(10000000 + Math.random() * 90000000),
      timestamp: Date.now()
    };
    transactions.unshift(newTx);
    this.saveTransactions(transactions);
    return newTx;
  }

  static addTransactionRecord(tx: Transaction): void {
    const transactions = this.getTransactions();
    if (!transactions.some(t => t.id === tx.id)) {
      transactions.unshift(tx);
      this.saveTransactions(transactions);
    }
  }

  // --- Notification & Real-Time Alert Engine ---

  private static chatListeners: ((conversations: Conversation[], messages: Message[]) => void)[] = [];
  private static userListeners: ((user: User) => void)[] = [];
  private static bannerListeners: ((banner: any | null) => void)[] = [];

  /** Merge a realtime server user into local caches and notify subscribers. */
  static mergeRealtimeUser(serverUser: User, serverAt?: number): void {
    if (!serverUser || !serverUser.id) return;
    const users = this.getUsers();
    const idx = users.findIndex(u => u.id === serverUser.id);
    const localCopy = idx >= 0 ? users[idx] : this.getCurrentUser();
    const ordering: { serverAt?: number } = serverAt ? { serverAt: Number(serverAt) } : {};
    const stale = this.boostPayloadIsOlder(serverUser, ordering)
      || this.isStaleIdlePayload(serverUser, localCopy, ordering);
    const merged = this.mergeServerUser(serverUser, localCopy, ordering);
    if (stale) this.scheduleBoostReverify(String(serverUser.id));
    if (idx >= 0) {
      users[idx] = merged;
    } else {
      users.push(merged);
    }
    this.persistUsersCache(users);
    const curId = localStorage.getItem(STORAGE_CURRENT_USER_ID);
    if (curId === String(serverUser.id)) {
      const cur = this.getCurrentUser();
      const next = this.mergeServerUser(serverUser, cur, ordering);
      localStorage.setItem(STORAGE_CURRENT_USER, JSON.stringify(next));
      for (const listener of this.userListeners) {
        try { listener(next); } catch (e) { console.warn('User listener error:', e); }
      }
    }
  }

  static onUserUpdate(listener: (user: User) => void): () => void {
    this.userListeners.push(listener);
    return () => {
      this.userListeners = this.userListeners.filter(l => l !== listener);
    };
  }

  static onBanner(listener: (banner: any | null) => void): () => void {
    this.bannerListeners.push(listener);
    return () => {
      this.bannerListeners = this.bannerListeners.filter(l => l !== listener);
    };
  }

  static triggerBanner(banner: any | null): void {
    for (const listener of this.bannerListeners) {
      try { listener(banner); } catch (e) { console.warn('Banner listener error:', e); }
    }
  }

  // --- Sessions / anti-phishing / QR / groups / leaderboard / banner APIs ---

  static async fetchLeaderboard(): Promise<{ users: any[]; me: any | null }> {
    try {
      const res = await fetch('/api/leaderboard', { headers: this.authHeaders() });
      if (res.ok) return await res.json();
    } catch (e) {
      console.warn('fetchLeaderboard error:', e);
    }
    return { users: [], me: null };
  }

  static async getSessions(): Promise<SessionDevice[]> {
    try {
      const res = await fetch('/api/users/me/sessions', { headers: this.authHeaders() });
      if (res.ok) {
        const data = await res.json();
        return data.sessions || [];
      }
    } catch (e) { console.warn('getSessions error:', e); }
    return [];
  }

  static async revokeSession(sessionId: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/users/me/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
        headers: this.authHeaders()
      });
      return res.ok;
    } catch { return false; }
  }

  static async revokeOtherSessions(): Promise<number> {
    try {
      const res = await fetch('/api/users/me/sessions/revoke-others', {
        method: 'POST',
        headers: this.authHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        return data.revoked || 0;
      }
    } catch { /* ignore */ }
    return 0;
  }

  static async revokeAllSessions(): Promise<number> {
    try {
      const res = await fetch('/api/users/me/sessions/revoke-all', {
        method: 'POST',
        headers: this.authHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        return data.revoked || 0;
      }
    } catch { /* ignore */ }
    return 0;
  }

  // --- WebRTC call signaling (ephemeral, rides the SSE stream) ---
  private static callSignalListeners: ((ev: { from: string; signal: any }) => void)[] = [];
  private static groupCallListeners: ((ev: any) => void)[] = [];

  /** Live group-call room events (started/joined/left/ended). */
  static onGroupCall(listener: (ev: any) => void): () => void {
    this.groupCallListeners.push(listener);
    return () => {
      this.groupCallListeners = this.groupCallListeners.filter((l) => l !== listener);
    };
  }

  // ── Telegram-style group features ──
  static async discoverGroups(): Promise<{ id: string; name: string; memberCount: number; joinApprovalRequired: boolean }[]> {
    try {
      const res = await fetch('/api/chat/groups/discover', { headers: this.authHeaders() });
      const data = await res.json().catch(() => ({}));
      return res.ok ? (data.groups || []) : [];
    } catch { return []; }
  }

  static async groupInvite(conversationId: string): Promise<{ token: string; url: string } | null> {
    try {
      const res = await fetch('/api/chat/group/invite', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId })
      });
      const data = await res.json().catch(() => ({}));
      return res.ok ? { token: data.token, url: data.url } : null;
    } catch { return null; }
  }

  static async groupJoin(opts: { token?: string; conversationId?: string }): Promise<{ ok: boolean; pending?: boolean; conversation?: any; error?: string }> {
    try {
      const res = await fetch('/api/chat/group/join', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify(opts)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: data.error || 'Failed to join group.' };
      return { ok: true, pending: !!data.pending, conversation: data.conversation };
    } catch { return { ok: false, error: 'Network error.' }; }
  }

  static async groupRequestResolve(conversationId: string, userId: string, approve: boolean): Promise<boolean> {
    try {
      const res = await fetch('/api/chat/group/requests', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId, userId, approve })
      });
      return res.ok;
    } catch { return false; }
  }

  static async groupPrivacy(conversationId: string, isPublic: boolean, joinApprovalRequired: boolean): Promise<boolean> {
    try {
      const res = await fetch('/api/chat/group/privacy', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId, isPublic, joinApprovalRequired })
      });
      return res.ok;
    } catch { return false; }
  }

  static async pollVote(messageId: string, optionIndex: number): Promise<any | null> {
    try {
      const res = await fetch('/api/chat/poll/vote', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ messageId, optionIndex })
      });
      const data = await res.json().catch(() => ({}));
      return res.ok ? (data.poll || null) : null;
    } catch { return null; }
  }

  // ── Block / Unblock ──
  static async getBlockedIds(): Promise<string[]> {
    try {
      const res = await fetch('/api/chat/blocks', { headers: this.authHeaders() });
      const data = await res.json().catch(() => ({}));
      return res.ok && Array.isArray(data.blockedIds) ? data.blockedIds : [];
    } catch { return []; }
  }

  static async blockUser(targetId: string, blocked: boolean): Promise<boolean> {
    try {
      const res = await fetch('/api/chat/block', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ targetId, blocked })
      });
      return res.ok;
    } catch { return false; }
  }

  // ── Referral system ──
  static async getReferMy(): Promise<any | null> {
    const res = await fetch('/api/refer/my', { headers: this.authHeaders() });
    if (res.ok) return await res.json();
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); if (j?.error) msg = j.error; else if (j?.detail) msg = j.error + ': ' + j.detail; } catch {}
    if (res.status === 401) msg = 'Session expired — please re-login';
    throw new Error(msg);
  }
  /** Whole team (every level under me): counts only — the tree is fetched lazily. */
  static async getTeamSummary(): Promise<any | null> {
    const res = await fetch('/api/user/team/summary', { headers: this.authHeaders() });
    if (res.ok) return await res.json();
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); if (j?.error) msg = j.error; } catch {}
    throw new Error(msg);
  }
  /** Direct members of one node in my team, so unlimited depth costs nothing until tapped. */
  static async getTeamChildren(parentId: string, opts?: { offset?: number; limit?: number }): Promise<any | null> {
    const q = new URLSearchParams({ parentId: String(parentId) });
    if (opts?.offset) q.set('offset', String(opts.offset));
    if (opts?.limit) q.set('limit', String(opts.limit));
    const res = await fetch(`/api/user/team/children?${q.toString()}`, { headers: this.authHeaders() });
    if (res.ok) return await res.json();
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); if (j?.error) msg = j.error; } catch {}
    throw new Error(msg);
  }
  /** The user's promotion bonus wallet: available/locked totals, permissions, expiry, history. */
  static async getBonusWallet(): Promise<any | null> {
    try {
      const res = await fetch('/api/user/bonus', { headers: this.authHeaders() });
      if (res.ok) return await res.json();
    } catch {}
    return null;
  }
  /** Move bonus money to the main balance — server refuses when the campaign says no. */
  static async withdrawBonus(amount: number): Promise<{ success: boolean; error?: string; wallet?: any }> {
    try {
      const res = await fetch('/api/user/bonus/convert', {
        method: 'POST', headers: this.authHeaders(), body: JSON.stringify({ amount }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok) return { success: true, wallet: j.wallet };
      return { success: false, error: j?.error || `HTTP ${res.status}` };
    } catch (e: any) { return { success: false, error: e?.message || 'Network error' }; }
  }

  /** Is this vanity refer code free? Public endpoint — used by the signup form too. */
  static async checkReferCode(code: string): Promise<{ code:string, formatOk:boolean, formatError:string|null, taken:boolean, yours:boolean, available:boolean, resolves:boolean, referrerId:string|null } | null> {
    try {
      const clean = (code || '').replace(/^#/, '').replace(/^REF-?/i, '').trim();
      if (!clean) return null;
      const res = await fetch(`/api/refer/check-code?code=${encodeURIComponent(clean)}`, { headers: this.authHeaders() });
      if (res.ok) return await res.json();
    } catch {}
    return null;
  }
  /** Claim a custom refer code (letters/numbers/_, 4-16 chars). Old codes keep working. */
  static async setCustomReferCode(code: string): Promise<{ success:boolean, error?:string, referCode?:string, referLink?:string, codes?:any[], codeClaimsLeft?:number }> {
    try {
      const res = await fetch('/api/refer/custom-code', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ code })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return { success: true, ...data };
      return { success: false, error: data?.error || `HTTP ${res.status}` };
    } catch (e:any) { return { success: false, error: e?.message || 'Network error' }; }
  }
  static async getReferCode(): Promise<{ referCode:string, referLink:string } | null> {
    try {
      const res = await fetch('/api/refer/code', { headers: this.authHeaders() });
      if (res.ok) return await res.json();
    } catch {}
    return null;
  }
  static async applyReferCode(code: string): Promise<{ success:boolean, error?:string }> {
    try {
      const res = await fetch('/api/refer/apply', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ code })
      });
      const data = await res.json().catch(()=>({}));
      if (res.ok) return { success:true };
      return { success:false, error: data.error||'Failed' };
    } catch (e:any){ return { success:false, error: e?.message||'Network error' }; }
  }
  static async getLeaderboardUserDetail(userId: string): Promise<any | null> {
    try {
      const res = await fetch(`/api/leaderboard/user/${encodeURIComponent(userId)}`, { headers: this.authHeaders() });
      if (res.ok) return await res.json();
    } catch {}
    return null;
  }
  static async getReferLeader(): Promise<any | null> {
    try {
      const res = await fetch('/api/refer/leader', { headers: this.authHeaders() });
      if (res.ok) return await res.json();
    } catch {}
    return null;
  }
  // admin refer/antifraud removed — admin panel only
  static async changeMyPassword(currentPassword: string, newPassword: string): Promise<{ success:boolean, error?:string }> {
    try {
      const res = await fetch('/api/users/me/password', { method:'POST', headers: this.authHeaders(), body: JSON.stringify({ currentPassword, newPassword }) });
      const j = await res.json().catch(()=>({}));
      if (res.ok) return { success:true };
      return { success:false, error: j.error || 'Failed' };
    } catch(e:any){ return { success:false, error: e.message } }
  }
  static async forgotPassword(email:string): Promise<{success:boolean, error?:string}> {
    try{
      const res=await fetch('/api/users/forgot-password',{method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({email})});
      const j=await res.json().catch(()=>({}));
      if(res.ok) return {success:true};
      return {success:false, error: j.error||'Failed'};
    }catch(e:any){ return {success:false, error:e.message} }
  }
  static async resetPassword(email:string, token:string, newPassword:string): Promise<{success:boolean, error?:string}> {
    try{
      const res=await fetch('/api/users/reset-password',{method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({email, token, newPassword})});
      const j=await res.json().catch(()=>({}));
      if(res.ok) return {success:true};
      return {success:false, error: j.error||'Failed'};
    }catch(e:any){ return {success:false, error:e.message} }
  }
  static async requestVerifyEmail(): Promise<{success:boolean, error?:string}> {
    try{
      const res=await fetch('/api/users/me/verify-email',{method:'POST', headers: this.authHeaders()});
      const j=await res.json().catch(()=>({}));
      if(res.ok) return {success:true};
      return {success:false, error: j.error};
    }catch(e:any){ return {success:false, error:e.message} }
  }
  static async confirmVerifyEmail(code:string): Promise<{success:boolean, error?:string}> {
    try{
      const res=await fetch('/api/users/me/verify-email/confirm',{method:'POST', headers: this.authHeaders(), body: JSON.stringify({code})});
      const j=await res.json().catch(()=>({}));
      if(res.ok) return {success:true};
      return {success:false, error: j.error};
    }catch(e:any){ return {success:false, error:e.message} }
  }
  static async getMyChatSettings(): Promise<{allowMessages:boolean, allowVoiceCall:boolean, lastSeen:number}> {
    try{
      const res=await fetch('/api/users/me/settings',{ headers: this.authHeaders() });
      const j=await res.json().catch(()=>({}));
      if(res.ok) return {allowMessages: j.allowMessages!==false, allowVoiceCall: j.allowVoiceCall!==false, lastSeen: j.lastSeen||0};
      return {allowMessages:true, allowVoiceCall:true, lastSeen:0};
    }catch{ return {allowMessages:true, allowVoiceCall:true, lastSeen:0}; }
  }
  static async updateMyChatSettings(patch:{allowMessages?:boolean, allowVoiceCall?:boolean}): Promise<{success:boolean, error?:string}> {
    try{
      const res=await fetch('/api/users/me/settings',{method:'POST', headers: this.authHeaders(), body: JSON.stringify(patch)});
      const j=await res.json().catch(()=>({}));
      if(res.ok) return {success:true};
      return {success:false, error: j.error||'Failed'};
    }catch(e:any){ return {success:false, error:e.message} }
  }
  static async getNearbyUsers(): Promise<any[]> {
    try{
      const res=await fetch('/api/users/nearby',{ headers: this.authHeaders() });
      const j=await res.json().catch(()=>({}));
      return j.nearby || [];
    }catch{ return []; }
  }
  static async getUserStatus(userId:string): Promise<{lastSeen:number, allowMessages:boolean, allowVoiceCall:boolean}> {
    try{
      const res=await fetch(`/api/users/${userId}/status`,{ headers: this.authHeaders() });
      const j=await res.json().catch(()=>({}));
      return {lastSeen: j.lastSeen||0, allowMessages: j.allowMessages!==false, allowVoiceCall: j.allowVoiceCall!==false};
    }catch{ return {lastSeen:0, allowMessages:true, allowVoiceCall:true}; }
  }
  static async getVerifyEmailStatus(): Promise<{emailVerified:boolean, email:string}> {
    try{
      const res=await fetch('/api/users/me/verify-email/status',{ headers: this.authHeaders() });
      const j=await res.json().catch(()=>({}));
      return {emailVerified: !!j.emailVerified, email: j.email||''};
    }catch{ return {emailVerified:false, email:''} }
  }
  // admin unfreeze removed — admin panel handles it

  // ── Group voice calls (mesh) ──
  static async gcStart(conversationId: string): Promise<any | null> {
    try {
      const res = await fetch('/api/chat/group-call/start', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId })
      });
      const data = await res.json().catch(() => ({}));
      return res.ok ? (data.call || null) : null;
    } catch { return null; }
  }

  static async gcJoin(conversationId: string, callId: string): Promise<any | null> {
    try {
      const res = await fetch('/api/chat/group-call/join', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId, callId })
      });
      const data = await res.json().catch(() => ({}));
      return res.ok ? (data.call || null) : null;
    } catch { return null; }
  }

  static async gcLeave(conversationId: string): Promise<void> {
    try {
      await fetch('/api/chat/group-call/leave', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ conversationId })
      });
    } catch { /* ignore */ }
  }

  static async gcState(conversationId: string): Promise<any | null> {
    try {
      const res = await fetch(`/api/chat/group-call/state?conversationId=${encodeURIComponent(conversationId)}`, { headers: this.authHeaders() });
      const data = await res.json().catch(() => ({}));
      return res.ok ? (data.call || null) : null;
    } catch { return null; }
  }

  static onCallSignal(listener: (ev: { from: string; signal: any }) => void): () => void {
    this.callSignalListeners.push(listener);
    return () => {
      this.callSignalListeners = this.callSignalListeners.filter((l) => l !== listener);
    };
  }

  static async sendCallSignal(targetId: string, signal: any): Promise<boolean> {
    try {
      const res = await fetch('/api/chat/call-signal', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ targetId, signal })
      });
      return res.ok;
    } catch { return false; }
  }

  static async setAntiPhishingCode(code: string): Promise<string> {
    const res = await fetch('/api/users/me/anti-phishing', {
      method: 'POST',
      headers: this.authHeaders(),
      body: JSON.stringify({ code })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to save anti-phishing code.');
    return data.antiPhishingCode || '';
  }

  static async getQRPayload(): Promise<{ payload: string; userId: string; name: string }> {
    const res = await fetch('/api/users/me/qr', { headers: this.authHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to load QR payload.');
    return data;
  }

  static async createGroup(name: string, memberIds: string[]): Promise<Conversation> {
    const res = await fetch('/api/chat/groups', {
      method: 'POST',
      headers: this.authHeaders(),
      body: JSON.stringify({ name, memberIds })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to create group.');
    const convs = this.getConversations();
    if (!convs.some(c => c.id === data.conversation.id)) {
      convs.unshift(data.conversation);
      localStorage.setItem(STORAGE_CONVERSATIONS, JSON.stringify(convs));
      this.triggerChatUpdate(convs, this.getMessages());
    }
    return data.conversation;
  }

  static async getGroupSuggestions(): Promise<{ id: string; email: string }[]> {
    try {
      const res = await fetch('/api/chat/groups/suggested', { headers: this.authHeaders() });
      if (res.ok) {
        const data = await res.json();
        return data.users || [];
      }
    } catch { /* ignore */ }
    return [];
  }


  static async getBanner(): Promise<any | null> {
    try {
      const res = await fetch('/api/banner', { headers: this.authHeaders() });
      if (res.ok) {
        const data = await res.json();
        const banner = data.banner || null;
        // Hide if user already dismissed this exact banner version
        if (banner) {
          try {
            const uid = this.getCurrentUser()?.id || 'anon';
            const key = `boostpay_dismissed_banner_${uid}`;
            const dismissed = localStorage.getItem(key);
            const curId = String(banner.createdAt || '') + '|' + String(banner.message || '');
            if (dismissed === curId) return null;
          } catch { /* ignore */ }
        }
        return banner;
      }
    } catch { /* ignore */ }
    return null;
  }

  static dismissBanner(banner: any): void {
    try {
      const uid = this.getCurrentUser()?.id || 'anon';
      const key = `boostpay_dismissed_banner_${uid}`;
      const curId = String(banner.createdAt || '') + '|' + String(banner.message || '');
      localStorage.setItem(key, curId);
    } catch { /* ignore */ }
  }



  static subscribeToChat(listener: (conversations: Conversation[], messages: Message[]) => void): () => void {
    this.chatListeners.push(listener);
    return () => {
      this.chatListeners = this.chatListeners.filter(l => l !== listener);
    };
  }

  static triggerChatUpdate(conversations: Conversation[], messages: Message[]): void {
    for (const listener of this.chatListeners) {
      try {
        listener(conversations, messages);
      } catch (e) {
        console.warn('Chat listener execution error:', e);
      }
    }
  }

  static onToastNotification(listener: (toast: ToastData) => void): () => void {
    this.toastListeners.push(listener);
    return () => {
      this.toastListeners = this.toastListeners.filter(l => l !== listener);
    };
  }

  static triggerToast(toast: ToastData | string): void {
    const data: ToastData = typeof toast === 'string'
      ? {
          id: `T-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: 'SYSTEM_ALERT',
          title: 'Notice',
          message: toast,
          timestamp: Date.now()
        }
      : toast;
    for (const listener of this.toastListeners) {
      try {
        listener(data);
      } catch (e) {
        console.warn('Toast listener execution note:', e);
      }
    }
  }

  static getNotifications(userId?: string): InboxNotification[] {
    const raw = localStorage.getItem(STORAGE_NOTIFICATIONS);
    if (!raw) return [];
    try {
      let list: InboxNotification[] = JSON.parse(raw);
      // Filter out locally-dismissed notification ids that persist across reloads
      try {
        const uid = userId || this.getCurrentUser()?.id || '';
        if (uid) {
          const delKey = `boostpay_deleted_notifs_${uid}`;
          const delRaw = localStorage.getItem(delKey);
          if (delRaw) {
            const delSet = new Set<string>(JSON.parse(delRaw));
            if (delSet.size) list = list.filter(n => !delSet.has(n.id));
          }
        }
      } catch { /* ignore */ }
      if (!Array.isArray(list)) return [];
      let changed = false;
      const targetUserId = userId ? (LEGACY_USER_MAP[userId] || userId) : undefined;
      const migrated = list.map(n => {
        let nChanged = false;
        let uId = n.userId;
        let msg = n.message;
        let meta = n.metadata;
        if (LEGACY_USER_MAP[uId]) { uId = LEGACY_USER_MAP[uId]; nChanged = true; }
        if (meta && meta.senderId && LEGACY_USER_MAP[meta.senderId]) {
          meta = { ...meta, senderId: LEGACY_USER_MAP[meta.senderId] };
          nChanged = true;
        }
        if (meta && meta.recipientId && LEGACY_USER_MAP[meta.recipientId]) {
          meta = { ...meta, recipientId: LEGACY_USER_MAP[meta.recipientId] };
          nChanged = true;
        }
        if (msg && (msg.includes('#849201') || msg.includes('#223344'))) {
          msg = msg.replace(/#849201/g, '#1').replace(/#223344/g, '#2');
          nChanged = true;
        }
        if (nChanged) {
          changed = true;
          return { ...n, userId: uId, message: msg, metadata: meta };
        }
        return n;
      });
      if (changed) {
        localStorage.setItem(STORAGE_NOTIFICATIONS, JSON.stringify(migrated));
      }
      if (targetUserId) {
        return migrated
          .filter(n => n.userId === targetUserId)
          .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      }
      return migrated.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    } catch {
      return [];
    }
  }

  static saveNotifications(notifications: InboxNotification[]): void {
    localStorage.setItem(STORAGE_NOTIFICATIONS, JSON.stringify(notifications));
    this.scheduleSync();
  }

  static addNotification(notif: InboxNotification): void {
    const all = this.getNotifications();
    if (!all.some(n => n.id === notif.id)) {
      all.unshift(notif);
      this.saveNotifications(all);
    }
  }

  static getUnreadNotificationCount(userId: string): number {
    const userNotifs = this.getNotifications(userId);
    return userNotifs.filter(n => !n.isRead).length;
  }

  static async markNotificationAsRead(userId: string, notifId?: string): Promise<void> {
    const all = this.getNotifications();
    for (const n of all) {
      if (n.userId === userId) {
        if (!notifId || notifId === 'ALL' || n.id === notifId) {
          n.isRead = true;
        }
      }
    }
    this.saveNotifications(all);

    try {
      await fetch('/api/notifications/mark-read', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ userId, notificationId: notifId || 'ALL' })
      });
    } catch {}
  }

  static async deleteNotification(userId: string, notifId: string): Promise<void> {
    // Persist deleted ids locally so reload never resurrects them even if server lags
    try {
      const delKey = `boostpay_deleted_notifs_${userId}`;
      let delIds: string[] = [];
      try { delIds = JSON.parse(localStorage.getItem(delKey) || '[]'); } catch { delIds = []; }
      if (notifId === 'ALL') {
        const toDel = this.getNotifications(userId).map(n => n.id);
        delIds = Array.from(new Set([...delIds, ...toDel]));
      } else {
        if (!delIds.includes(notifId)) delIds.push(notifId);
      }
      localStorage.setItem(delKey, JSON.stringify(delIds.slice(-500)));
    } catch { /* ignore */ }
    let all = this.getNotifications();
    if (notifId === 'ALL') {
      all = all.filter(n => n.userId !== userId);
    } else {
      all = all.filter(n => !(n.userId === userId && n.id === notifId));
    }
    // Direct write to avoid pushToServer resurrecting via union-merge before delete propagates
    localStorage.setItem(STORAGE_NOTIFICATIONS, JSON.stringify(all));

    try {
      await fetch('/api/notifications/delete', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ userId, notificationId: notifId })
      });
    } catch {}
  }

  // --- Database Storage Health, Export & Disaster Recovery ---



}
