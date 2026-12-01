import { FC, useCallback, useEffect, useMemo, useState } from 'react';
import { Store, X, CheckCircle2, AlertTriangle, ChevronDown, Search, UserRound, MessageSquare, KeyRound, Copy, Clock, Undo2 } from 'lucide-react';
import { AgentMessageSheet } from './AgentMessageSheet';
import { BoostPayStore } from '../services/store';
import { User } from '../types';
import { useCurrency } from '../lib/currency';

interface AgentOption {
  id: string; name: string; online?: boolean; lastSeenAt?: number;
  contacts?: { telegram: string; whatsapp: string; imo: string };
  sourceCapEnabled?: boolean; sourceAvailableUsd?: number | null;
  sourceProfitGrowthUsd?: number; sourceLifetimeCapUsd?: number; sourceUnlimited?: boolean;
}
const hasAgentSourceCap = (agent: AgentOption | null | undefined, globalEnabled: boolean) => globalEnabled || !!agent?.sourceCapEnabled;
interface AgentListResponse {
  success: boolean; enabled: boolean; feePercent: number; agentCapsEnabled?: boolean;
  minUserSend: number; maxUserSend: number; agents: AgentOption[];
  preferredCashAgentId?: string;
  fixedCashAgentId?: string;
  cashAgentWithdrawalVisible?: boolean;
  /** Owner rule: only boosted dollars can leave the wallet through an agent. */
  maxWithdraw?: number;
  balance?: number;
}

/**
 * Copy helper that also works on iOS Safari / non-secure contexts where
 * navigator.clipboard is missing or rejects the promise.
 */
const copyText = async (text: string): Promise<boolean> => {
  const value = String(text || '');
  if (!value) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch { /* fall through to the legacy path */ }
  try {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch { return false; }
};

const agentStatus = (agent: AgentOption, now: number) => {
  if (agent.online) return 'Active now';
  const last = Number(agent.lastSeenAt) || 0;
  if (!last) return 'Last seen unavailable';
  const minutes = Math.max(1, Math.floor((now - last) / 60_000));
  if (minutes < 60) return `Last seen ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Last seen ${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `Last seen ${days}d ago`;
  return `Last seen ${new Date(last).toLocaleDateString()}`;
};

const ContactActions: FC<{ agent: AgentOption; onMessage: () => void; unread?: number }> = ({ agent, onMessage, unread = 0 }) => {
  const c = agent.contacts;
  const telegram = c?.telegram && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(c.telegram) ? `https://t.me/${c.telegram}` : '';
  const whatsapp = c?.whatsapp && /^[1-9]\d{7,14}$/.test(c.whatsapp) ? `https://wa.me/${c.whatsapp}` : '';
  let imo = '';
  try {
    const u = new URL(c?.imo || ''); const host = u.hostname.toLowerCase();
    if (u.protocol === 'https:' && !u.username && !u.password && !u.port && (host === 'imo.im' || host.endsWith('.imo.im') || host === 'imoim.net' || host.endsWith('.imoim.net'))) imo = u.href;
  } catch { /* not configured */ }
  // Android WebView handles external navigation through its native ACTION_VIEW intent.
  const native = !!(window as any).Capacitor?.isNativePlatform?.();
  const common = 'flex min-h-10 items-center justify-center rounded-xl border px-1 py-2 text-[10px] font-bold';
  return <div className="space-y-1.5">
    <div className="grid grid-cols-4 gap-1.5">
      <button type="button" onClick={onMessage} className={`${common} border-emerald-500/40 bg-emerald-500/10 text-emerald-300`}>Message{unread > 0 ? <span className="ml-1 rounded-full bg-emerald-500 px-1 text-[9px] text-zinc-950">{unread}</span> : null}</button>
      {([['Telegram', telegram], ['WhatsApp', whatsapp], ['imo', imo]] as const).map(([name, href]) => href
        ? <a key={name} href={href} target={native ? "_self" : "_blank"} rel="noopener noreferrer" className={`${common} border-zinc-700 bg-zinc-950 text-zinc-200`} aria-label={`Message agent on ${name}`}>{name}</a>
        : <span key={name} title={`${name} not set by agent`} aria-disabled="true" className={`${common} border-zinc-800 bg-zinc-950 text-zinc-600`}>{name}</span>)}
    </div>
    <p className="text-[9px] text-zinc-500">Grey buttons are not provided by this agent. External apps may share your contact details.</p>
  </div>;
};

const claimClock = (msLeft: number) => {
  const t = Math.max(0, Math.floor(msLeft / 1000));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

interface Props {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User;
  onSuccess: (updatedUser: User) => void;
  /** 'CHAT' opens straight into the agent conversation list. */
  initialView?: 'PAY' | 'CHAT' | 'DEPOSIT';
}

/**
 * "Withdraw" (formerly "Pay an Agent") — the user withdraws from the wallet through
 * an agent, who hands over the cash. Amounts are typed in the display currency and
 * converted to USD by the server.
 * The fee is charged to the user on top of the amount (owner decision):
 *   user balance -= amount + fee,  agent receives the full amount.
 */
export const AgentPayModal: FC<Props> = ({ isOpen, onClose, currentUser, onSuccess, initialView = 'PAY' }) => {
  const { price, currency } = useCurrency();
  const sourceCapLabel = (agent: AgentOption | null | undefined, globalEnabled: boolean) => {
    if (!hasAgentSourceCap(agent, globalEnabled)) return '';
    if (agent?.sourceUnlimited) return ' · unlimited source cap';
    const growth = Number(agent?.sourceProfitGrowthUsd) || 0;
    return ` · ${price(Number(agent?.sourceAvailableUsd) || 0)} source left${growth > 0 ? ` · ${price(growth)} boost growth` : ''}`;
  };
  // The amount is typed in the display currency; the server converts it to USD
  // before touching balances, exactly like a P2P send.
  const entryCode = currency && currency.code !== 'USD' ? currency.code : 'USD';
  const entryRate = currency && currency.rate > 0 ? currency.rate : 1;
  const [view, setView] = useState<'PAY' | 'CHAT' | 'DEPOSIT'>(initialView);
  const [threads, setThreads] = useState<Array<{ agentId: string; lastText: string; lastAt: number; unread: number; lastSender?: string; isActive?: boolean }>>([]);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [data, setData] = useState<AgentListResponse | null>(null);
  const [agentId, setAgentId] = useState('');
  const [agentSearch, setAgentSearch] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Shown ONLY after the user taps Pay and an admin agent-payment hold blocks it
  // (owner request: no standing notice anywhere else in the app).
  const [lockNotice, setLockNotice] = useState('');
  const [receipt, setReceipt] = useState<{ amount: number; fee: number; total: number; agentId: string; txId: string; claimCode: string; payoutId: string; expiresAt: number; cancelled?: boolean } | null>(null);
  const [pending, setPending] = useState<Array<{ id: string; agentId: string; amount: number; fee: number; total: number; claimCode: string; expiresAt: number }>>([]);
  const [nowTs, setNowTs] = useState(Date.now());
  const [notice, setNotice] = useState('');
  const [cancellingId, setCancellingId] = useState('');
  const [copiedCode, setCopiedCode] = useState('');

  const [unreadByAgent, setUnreadByAgent] = useState<Record<string, number>>({});

  const loadInbox = useCallback(async () => {
    setThreadsLoading(true);
    try {
      const res = await fetch('/api/user/agent-inbox', { headers: BoostPayStore.authHeaders() });
      if (!res.ok) return;
      const json = await res.json();
      const map: Record<string, number> = {};
      for (const t of json.threads || []) if (t.unread > 0) map[t.agentId] = t.unread;
      setUnreadByAgent(map);
      setThreads(Array.isArray(json.threads) ? json.threads : []);
    } catch { /* ignore */ }
    finally { setThreadsLoading(false); }
  }, []);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) { setLoading(true); setError(''); }
    try {
      const res = await fetch('/api/agents', { headers: BoostPayStore.authHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not load agents.');
      setData(json);
      const allAgents: AgentOption[] = Array.isArray(json.agents) ? json.agents : [];
      const fixedAgentId = String(json.fixedCashAgentId || '');
      const preferredAgentId = String(json.preferredCashAgentId || '');
      const assignedAgents = fixedAgentId ? allAgents.filter((a) => a.id === fixedAgentId) : allAgents;
      const eligible = assignedAgents.filter((a) =>
        !hasAgentSourceCap(a, !!json.agentCapsEnabled) || a.sourceUnlimited || (Number(a.sourceAvailableUsd) || 0) > 0);
      if (fixedAgentId) { setAgentId(fixedAgentId); setPickerOpen(false); }
      else if (!quiet && preferredAgentId && eligible.some((a) => a.id === preferredAgentId)) setAgentId(preferredAgentId);
      else if (!quiet && eligible.length === 1) setAgentId(eligible[0].id);
    } catch (err: any) {
      if (!quiet) setError(err?.message || 'Could not load agents.');
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const iv = window.setInterval(() => setNowTs(Date.now()), 1000);
    return () => window.clearInterval(iv);
  }, [isOpen]);

  const loadPending = useCallback(async () => {
    try {
      const res = await fetch('/api/user/agent-payouts', { headers: BoostPayStore.authHeaders() });
      if (!res.ok) return;
      const json = await res.json();
      setPending(Array.isArray(json.payouts) ? json.payouts : []);
    } catch { /* ignore */ }
  }, []);

  const cancelPayout = useCallback(async (id: string) => {
    setCancellingId(id); setNotice('');
    try {
      const res = await fetch(`/api/user/agent-payouts/${encodeURIComponent(id)}/cancel`, {
        method: 'POST', headers: BoostPayStore.authHeaders(), body: '{}'
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || 'Could not cancel.');
      const updated: User = { ...currentUser, balance: Number(json.balance ?? currentUser.balance) };
      BoostPayStore.setCurrentUser(updated);
      onSuccess(updated);
      void load();
      setNotice(`Cancelled — ${price(Number(json.refunded || 0))} refunded to your wallet.`);
      setReceipt((r) => (r && r.payoutId === id ? { ...r, cancelled: true } : r));
      await loadPending();
    } catch (err: any) {
      setNotice(err?.message || 'Could not cancel.');
    } finally { setCancellingId(''); }
  }, [currentUser, onSuccess, loadPending, load]);

  useEffect(() => {
    if (!isOpen) return;
    setView(initialView);
    setAmount(''); setNote(''); setError(''); setReceipt(null); setAgentId(''); setNotice(''); setCopiedCode('');
    setAgentSearch(''); setPickerOpen(false); setChatOpen(false);
    void load();
    void loadInbox();
    void loadPending();
  }, [isOpen, initialView, load, loadInbox, loadPending]);

  // Keep status/order fresh while the picker is open, without replacing the form
  // with a loading screen or resetting the selected agent.
  useEffect(() => {
    if (!isOpen) return;
    const iv = window.setInterval(() => { if (document.visibilityState === 'visible') void load(true); }, 20_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void load(true); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', onVisible); };
  }, [isOpen, load]);

  // live wake-up: previews/unread refresh the moment an agent writes
  useEffect(() => {
    if (!isOpen) return;
    const onLive = () => { void loadInbox(); };
    window.addEventListener('boostpay:agent-chat', onLive as EventListener);
    return () => window.removeEventListener('boostpay:agent-chat', onLive as EventListener);
  }, [isOpen, loadInbox]);

  const feePercent = Number(data?.feePercent || 0);
  // "Available Boosted Withdraw" — the server-calculated cap (never trust the client).
  const maxWithdraw = Number(data?.maxWithdraw ?? currentUser.balance ?? 0);
  // Admin temporary holds. `agentLock` is the agent-payment hold (its `sendable`
  // already accounts for a general "sent money" hold too); `cause` says which one
  // produced the cap so the wording matches what the server will answer.
  const agentLock = ((currentUser as any)?.agentLock || null) as
    | { full?: boolean; amount?: number; sendable?: number; cause?: 'none' | 'send' | 'agent' }
    | null;
  const agentHeld = Number(agentLock?.amount || 0);
  const agentFull = !!agentLock?.full;
  const agentCause = agentLock?.cause || 'none';
  const agentCap = typeof agentLock?.sendable === 'number' ? agentLock.sendable : null;
  const selectedAgent = data?.agents.find((a) => a.id === agentId) || null;
  const selectedSourceCapEnabled = hasAgentSourceCap(selectedAgent, !!data?.agentCapsEnabled);
  const selectedSourceCap = selectedSourceCapEnabled && selectedAgent && !selectedAgent.sourceUnlimited
    ? Math.max(0, Number(selectedAgent.sourceAvailableUsd) || 0) : null;
  // The most that can be typed in right now (boost profit, source agent cap and admin hold).
  const effectiveMax = Math.min(
    maxWithdraw,
    agentCap === null ? Number.POSITIVE_INFINITY : agentCap,
    selectedSourceCap === null ? Number.POSITIVE_INFINITY : selectedSourceCap,
  );
  const numEntry = Number(amount || 0);                       // typed, display currency
  // every balance / limit / fee below is USD, so convert what was typed first
  const numAmount = entryCode === 'USD'
    ? numEntry
    : Math.round((numEntry / entryRate) * 1e8) / 1e8;
  const fee = useMemo(() => Math.round(numAmount * feePercent) / 100, [numAmount, feePercent]);
  const total = useMemo(() => Math.round((numAmount + fee) * 100) / 100, [numAmount, fee]);
  const payoutAgents = useMemo(() => {
    let list = data?.agents || [];
    if (data?.fixedCashAgentId) list = list.filter((a) => a.id === data.fixedCashAgentId);
    return list.filter((a) =>
      !hasAgentSourceCap(a, !!data?.agentCapsEnabled) || a.sourceUnlimited || (Number(a.sourceAvailableUsd) || 0) > 0);
  }, [data]);
  const query = agentSearch.trim().toLowerCase();
  const filteredAgents = useMemo(() => {
    const list = view === 'PAY' ? payoutAgents : (data?.agents || []);
    if (!query) return list;
    return list.filter((a) => `${a.id} ${a.name || ''}`.toLowerCase().includes(query));
  }, [data, payoutAgents, query, view]);

  // Typing a new amount / picking another agent clears the previous lock notice.
  useEffect(() => { setLockNotice(''); }, [amount, agentId, isOpen]);

  if (!isOpen) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!agentId) { setError('Choose an agent.'); return; }
    if (data?.cashAgentWithdrawalVisible === false) { setError('Cash-agent withdrawals are unavailable for your account.'); return; }
    if (data?.fixedCashAgentId && agentId !== data.fixedCashAgentId) { setError(`Your withdrawals must use cash agent ${data.fixedCashAgentId}.`); return; }
    const dec = entryCode === 'USD' ? 2 : 4;
    const shape = new RegExp(`^\\d+(\\.\\d{1,${dec}})?$`);
    if (!shape.test(amount.trim())) { setError(`Enter an amount with at most ${dec} decimals.`); return; }
    if (data && numAmount < data.minUserSend) { setError(`Minimum withdrawal is ${price(data.minUserSend)}.`); return; }
    if (data && numAmount > data.maxUserSend) { setError(`Maximum withdrawal is ${price(data.maxUserSend)}.`); return; }
    setLockNotice('');
    if (agentFull) {
      setLockNotice(agentCause === 'agent'
        ? 'Payments to an agent are temporarily locked on your account by support. Please contact support.'
        : 'Sending money is temporarily locked on your account by support. Please contact support.');
      return;
    }
    if (agentCap !== null && total > agentCap) {
      setLockNotice(agentCause === 'agent'
        ? `${price(agentHeld)} of your balance is temporarily held for agent payments. You can still pay an agent up to ${price(agentCap)}.`
        : `Only ${price(agentCap)} of your balance can go to an agent right now — the rest is temporarily held by support.`);
      return;
    }
    if (selectedSourceCapEnabled && selectedAgent && !selectedAgent.sourceUnlimited
      && numAmount > (Number(selectedAgent.sourceAvailableUsd) || 0) + 1e-8) {
      setError(`Deposits through ${selectedAgent.name || selectedAgent.id} allow a remaining cash withdrawal of ${price(Number(selectedAgent.sourceAvailableUsd) || 0)}.`);
      return;
    }
    if (numAmount > maxWithdraw) {
      setError(`Only boosted dollars can be withdrawn through an agent. Available boosted withdraw amount: ${price(maxWithdraw)}.`);
      return;
    }
    if (total > Number(currentUser.balance || 0)) { setError(`Insufficient balance. You need ${price(total)} (amount + fee).`); return; }
    setBusy(true);
    try {
      const res = await fetch('/api/user/send-to-agent', {
        method: 'POST',
        headers: BoostPayStore.authHeaders(),
        body: JSON.stringify({
          agentId,
          amount: amount.trim(),
          currency: entryCode,          // server converts to USD
          note: note.trim(),
          idempotencyKey: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        })
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || 'Payment failed.');
      const updated: User = { ...currentUser, balance: Number(json.balance ?? currentUser.balance) };
      BoostPayStore.setCurrentUser(updated);
      onSuccess(updated);
      setReceipt({
        amount: json.amount, fee: json.fee, total: json.total, agentId: json.agentId,
        txId: json.transaction?.id || '', claimCode: json.claimCode || '', payoutId: json.payoutId || '',
        expiresAt: Number(json.expiresAt || 0)
      });
      setNowTs(Date.now());
      void loadPending();
    } catch (err: any) {
      setError(err?.message || 'Payment failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    <AgentMessageSheet
      isOpen={chatOpen}
      agentId={chatOpen ? (receipt?.agentId || agentId) : ''}
      agentName={selectedAgent?.name}
      onClose={() => { setChatOpen(false); void loadInbox(); }}
    />
    <div className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-zinc-800 bg-zinc-900 shadow-2xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center justify-between border-b border-zinc-800 bg-zinc-900/95 px-4 py-3 backdrop-blur">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15"><Store className="w-4 h-4 text-emerald-400" /></span>
            <div>
              <div className="text-sm font-black text-white">{view === 'CHAT' ? 'Agent Chats' : view === 'DEPOSIT' ? 'Deposit agents' : 'Withdraw'}</div>
              <div className="text-[9px] font-medium text-zinc-500">{view === 'CHAT' ? 'Your conversations with BoostPay agents' : view === 'DEPOSIT' ? 'Choose an agent to discuss your deposit' : 'Cash out with a BoostPay agent'}</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <a
              href="https://agent.boostpay.online/signup"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[9.5px] font-bold text-amber-300 cursor-pointer"
            >Become an Agent</a>
            <button
              type="button"
              onClick={() => setView((v) => (v === 'CHAT' ? (initialView === 'DEPOSIT' ? 'DEPOSIT' : 'PAY') : 'CHAT'))}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-[9.5px] font-bold text-emerald-300 cursor-pointer"
            >{view === 'CHAT' ? (initialView === 'DEPOSIT' ? 'Agents' : 'Pay') : 'Chats'}</button>
            <button onClick={onClose} className="rounded-xl border border-zinc-800 bg-zinc-950 p-2 text-zinc-400 hover:text-white cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
        </div>

        {view === 'CHAT' ? (
          <div className="p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Conversations</span>
              <span className="text-[9px] text-zinc-600">{threads.length} agent{threads.length === 1 ? '' : 's'}</span>
            </div>
            {threadsLoading && threads.length === 0 ? (
              <p className="py-8 text-center text-[11px] text-zinc-500">Loading conversations…</p>
            ) : threads.length === 0 ? (
              <div className="rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-8 text-center">
                <MessageSquare className="mx-auto h-5 w-5 text-zinc-600" />
                <p className="mt-2 text-[11px] font-semibold text-zinc-300">No agent conversations yet</p>
                <p className="mt-1 text-[10px] leading-relaxed text-zinc-500">Pick an agent in the Pay tab and tap “Message” to start a chat. Agent replies show up here.</p>
                <button type="button" onClick={() => setView(initialView === 'DEPOSIT' ? 'DEPOSIT' : 'PAY')} className="mt-3 rounded-2xl bg-emerald-500 px-4 py-2 text-[11px] font-black text-zinc-950 cursor-pointer">Find an agent</button>
              </div>
            ) : (
              <div className="divide-y divide-zinc-800/70">
                {threads.map((t) => (
                  <button
                    key={t.agentId}
                    type="button"
                    onClick={() => { setAgentId(t.agentId); setChatOpen(true); }}
                    className="flex w-full items-center gap-2.5 py-2.5 text-left cursor-pointer"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-300"><Store className="h-4 w-4" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11.5px] font-bold text-white">Agent {t.agentId}</span>
                      <span className="block truncate text-[9.5px] text-zinc-500">{t.lastSender === 'USER' ? 'You: ' : ''}{t.lastText || 'No messages'}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[8.5px] text-zinc-600">{t.lastAt ? new Date(t.lastAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</span>
                      {t.unread > 0 ? <span className="mt-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-black text-zinc-950">{t.unread > 9 ? '9+' : t.unread}</span> : null}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <p className="mt-3 px-1 text-center text-[9px] leading-relaxed text-zinc-600">Only your User ID is shared with the agent. No names or emails.</p>
          </div>
        ) : view === 'DEPOSIT' ? (
          <div className="space-y-3 p-4">
            <div className="flex items-center justify-between"><span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">All available agents</span><span className="text-[10px] text-zinc-500">{data?.agents.length || 0} agents</span></div>
            <input value={agentSearch} onChange={e => setAgentSearch(e.target.value)} placeholder="Search agent ID or name" className="w-full rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-xs text-white outline-none focus:border-emerald-500/60" />
            {loading ? <p className="py-5 text-center text-xs text-zinc-500">Loading agents…</p>
              : error && !data ? <div role="alert" className="text-xs text-red-300">{error} <button type="button" onClick={() => void load()} className="underline">Retry</button></div>
              : !data?.enabled ? <p className="text-xs text-amber-300">Agent payments are currently disabled by the administrator.</p>
              : filteredAgents.length === 0 ? <p className="py-5 text-center text-xs text-zinc-500">No agents found.</p>
              : <div className="space-y-2">{filteredAgents.map(a => <div key={a.id} className={`rounded-2xl border p-3 ${agentId === a.id ? 'border-emerald-500/50 bg-emerald-500/5' : 'border-zinc-800 bg-zinc-950'}`}>
                  <button type="button" onClick={() => setAgentId(a.id)} className="flex w-full items-center gap-3 text-left">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-800 text-xs font-bold text-white">{(a.name || a.id).slice(0, 1).toUpperCase()}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold text-white">{a.name || a.id}</span><span className="block text-[10px] text-zinc-500">{a.id} · <span className={a.online ? 'text-emerald-400' : ''}>{agentStatus(a, nowTs)}</span></span></span>
                    {agentId === a.id ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <ChevronDown className="h-4 w-4 text-zinc-500" />}
                  </button>
                  {agentId === a.id ? <div className="mt-3"><ContactActions agent={a} unread={unreadByAgent[a.id]} onMessage={() => setChatOpen(true)} /></div> : null}
                </div>)}</div>}
            <p className="text-[10px] leading-relaxed text-zinc-500">Contact an agent to arrange your deposit. No money moves until a separate transfer is completed.</p>
          </div>
        ) : receipt ? (
          <div className="p-5">
            {receipt.cancelled ? (
              <div className="text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/15"><Undo2 className="w-7 h-7 text-amber-400" /></div>
                <div className="mt-3 text-base font-black text-white">Payment cancelled</div>
                <p className="mt-1 text-[11px] text-zinc-400">The held amount + fee went back to your wallet.</p>
                <div className="mt-4 rounded-2xl bg-zinc-950/70 p-3 text-left text-[11px]">
                  <div className="flex justify-between"><span className="text-zinc-500">Refunded</span><span className="font-black text-emerald-300">{price(receipt.total)}</span></div>
                  <div className="flex justify-between"><span className="text-zinc-500">Balance</span><span className="font-bold text-white">{price(Number(currentUser.balance || 0))}</span></div>
                </div>
                <button onClick={onClose} className="mt-4 h-11 w-full rounded-2xl bg-amber-500 text-xs font-black text-zinc-950 cursor-pointer">Done</button>
              </div>
            ) : (
              <>
                <div className="text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15"><CheckCircle2 className="w-7 h-7 text-emerald-400" /></div>
                  <div className="mt-3 text-base font-black text-white">Show this code to the agent</div>
                  <div className="mt-1 text-[11px] text-zinc-400">Agent {receipt.agentId} enters it to receive {price(receipt.amount)}</div>
                </div>

                <div className="mt-4 rounded-3xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-4 text-center">
                  <div className="flex items-center justify-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.2em] text-emerald-300/80"><KeyRound className="h-3 w-3" /> Claim code</div>
                  <div className="mt-1.5 select-all font-mono text-[30px] font-black leading-none tracking-[0.22em] text-white [text-indent:0.22em]">
                    {receipt.claimCode || '----'}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyText(receipt.claimCode);
                      setCopiedCode(ok ? receipt.claimCode : '');
                      setNotice(ok ? '' : `Copy failed — bolo agent ke code ta: ${receipt.claimCode}`);
                      if (ok) window.setTimeout(() => setCopiedCode(''), 2000);
                    }}
                    className={`mt-2.5 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border px-3 text-[10.5px] font-bold transition cursor-pointer ${
                      copiedCode === receipt.claimCode
                        ? 'border-emerald-400 bg-emerald-400/20 text-emerald-100'
                        : 'border-emerald-500/40 bg-zinc-950/40 text-emerald-300 active:scale-[0.98]'
                    }`}
                    aria-label="Copy claim code"
                  >
                    {copiedCode === receipt.claimCode ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedCode === receipt.claimCode ? 'Copied!' : 'Copy code'}
                  </button>
                  {receipt.expiresAt ? (
                    <div className="mt-2 flex items-center justify-center gap-1.5 text-[11px] font-bold text-amber-300">
                      <Clock className="h-3.5 w-3.5" />
                      Expires in <span className="font-mono">{claimClock(receipt.expiresAt - nowTs)}</span>
                    </div>
                  ) : null}
                  <p className="mt-1 text-[9.5px] leading-relaxed text-zinc-400">
                    The money is on hold. If the agent never enters this code before it expires, the full amount is refunded to your wallet automatically.
                  </p>
                </div>

                <div className="mt-3 space-y-1.5 rounded-2xl bg-zinc-950/70 p-3 text-[11px]">
                  <div className="flex justify-between"><span className="text-zinc-500">Amount</span><span className="font-semibold text-white">{price(receipt.amount)}</span></div>
                  <div className="flex justify-between"><span className="text-zinc-500">Fee ({feePercent}%)</span><span className="font-semibold text-amber-300">{price(receipt.fee)}</span></div>
                  <div className="flex justify-between border-t border-zinc-800 pt-1.5"><span className="text-zinc-400">Total debited</span><span className="font-black text-white">{price(receipt.total)}</span></div>
                  <div className="flex justify-between"><span className="text-zinc-500">Reference</span><span className="font-mono text-zinc-300">{receipt.txId}</span></div>
                  <div className="flex justify-between"><span className="text-zinc-500">Balance</span><span className="font-bold text-white">{price(Number(currentUser.balance || 0))}</span></div>
                </div>

                {notice ? <div className="mt-3 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] font-semibold text-emerald-200">{notice}</div> : null}

                {receipt.payoutId && receipt.expiresAt && receipt.expiresAt > nowTs ? (
                  <button
                    type="button"
                    onClick={() => void cancelPayout(receipt.payoutId)}
                    disabled={cancellingId === receipt.payoutId}
                    className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-red-500/40 bg-red-500/10 text-[11px] font-bold text-red-200 disabled:opacity-60 cursor-pointer"
                  >
                    <Undo2 className="h-3.5 w-3.5" /> {cancellingId === receipt.payoutId ? 'Cancelling…' : 'Cancel & get a full refund'}
                  </button>
                ) : null}

                <button onClick={onClose} className="mt-2 h-11 w-full rounded-2xl bg-amber-500 text-xs font-black text-zinc-950 cursor-pointer">Done</button>
                <button
                  onClick={() => setChatOpen(true)}
                  className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-zinc-800 bg-zinc-950 text-[11px] font-bold text-zinc-300 transition hover:border-emerald-500/40 hover:text-emerald-300 cursor-pointer"
                >
                  <MessageSquare className="h-3.5 w-3.5" /> Message agent {receipt.agentId}
                </button>
              </>
            )}
          </div>
        ) : (
          <form onSubmit={submit} className="p-4 space-y-3">
            {pending.length > 0 ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-3">
                <div className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                  <Clock className="h-3 w-3" /> Waiting for an agent ({pending.length})
                </div>
                <div className="space-y-2">
                  {pending.map((p) => (
                    <div key={p.id} className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="select-all font-mono text-base font-black tracking-[0.16em] text-white">{p.claimCode}</span>
                            <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 font-mono text-[8.5px] font-bold text-amber-300">{claimClock(p.expiresAt - nowTs)}</span>
                            <button
                              type="button"
                              onClick={async () => {
                                const ok = await copyText(p.claimCode);
                                setCopiedCode(ok ? p.claimCode : '');
                                if (ok) window.setTimeout(() => setCopiedCode(''), 2000);
                              }}
                              className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 p-1 text-zinc-300 cursor-pointer"
                              aria-label="Copy claim code"
                            >{copiedCode === p.claimCode ? <CheckCircle2 className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}</button>
                          </div>
                          <div className="mt-0.5 truncate text-[9.5px] text-zinc-500">Agent {p.agentId} · {price(Number(p.amount))} · total {price(Number(p.total))}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void cancelPayout(p.id)}
                          disabled={cancellingId === p.id}
                          className="shrink-0 rounded-xl border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[9.5px] font-bold text-red-200 disabled:opacity-60 cursor-pointer"
                        >{cancellingId === p.id ? '…' : 'Cancel'}</button>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-1.5 text-[9px] leading-relaxed text-zinc-500">Nothing is credited to the agent until the code is entered. Expired payments refund automatically.</p>
              </div>
            ) : null}
            {notice ? <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] font-semibold text-emerald-200">{notice}</div> : null}
            {loading ? (
              <p className="py-6 text-center text-[11px] text-zinc-500">Loading agents…</p>
            ) : !data?.enabled ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-[11px] font-semibold text-amber-200">
                Agent payments are currently disabled by the administrator.
              </div>
            ) : view === 'PAY' && data.cashAgentWithdrawalVisible === false ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-[11px] leading-relaxed text-amber-100">
                Cash-agent withdrawals are disabled for your account. You can still use the agent chat or deposit features.
              </div>
            ) : data.agents.length === 0 ? (
              <div className="rounded-2xl border border-zinc-800 bg-zinc-950 px-3 py-3 text-[11px] text-zinc-400">
                No agents are available right now. Please try again later.
              </div>
            ) : view === 'PAY' && data.fixedCashAgentId && payoutAgents.length === 0 ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-[11px] leading-relaxed text-amber-100">
                Your administrator assigned cash agent {data.fixedCashAgentId}, but it is not currently available for withdrawal. The existing Cash Agent deposit-source allowance still applies; please contact support.
              </div>
            ) : view === 'PAY' && (data?.agentCapsEnabled || data?.agents?.some((a) => a.sourceCapEnabled)) && payoutAgents.length === 0 ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-[11px] leading-relaxed text-amber-100">
                Cash-agent withdrawals are limited to an agent you have deposited through. No eligible cash-agent source is available on your account yet.
              </div>
            ) : (
              <>
                <div className="relative">
                  <span className="mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    <span>{data.fixedCashAgentId ? 'Required cash agent' : 'Choose agent'}</span>
                    <span className="font-mono text-[9px] normal-case text-zinc-600">{payoutAgents.length} eligible</span>
                  </span>
                  {view === 'PAY' && data.preferredCashAgentId && !data.fixedCashAgentId ? (
                    <p className="mb-1.5 text-[9px] text-amber-200/80">Your administrator suggested {data.preferredCashAgentId}; you may choose another eligible agent.</p>
                  ) : null}

                  {/* dropdown trigger — shows the chosen agent */}
                  <button
                    type="button"
                    disabled={view === 'PAY' && !!data.fixedCashAgentId}
                    onClick={() => setPickerOpen((v) => !v)}
                    className={`flex w-full items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left transition ${view === 'PAY' && data.fixedCashAgentId ? 'cursor-default' : 'cursor-pointer'} ${pickerOpen ? 'border-emerald-500/60 bg-emerald-500/10' : agentId ? 'border-zinc-700 bg-zinc-950' : 'border-zinc-800 bg-zinc-950 hover:border-zinc-700'}`}
                  >
                    <span className={`flex h-8 w-8 items-center justify-center rounded-xl ${agentId ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-800 text-zinc-400'}`}>
                      {selectedAgent ? (
                        <span className="text-[11px] font-black">{(selectedAgent.name || selectedAgent.id).slice(0, 1).toUpperCase()}</span>
                      ) : (
                        <UserRound className="h-4 w-4" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-[12px] font-bold ${selectedAgent ? 'text-white' : 'text-zinc-500'}`}>
                        {selectedAgent ? selectedAgent.name || selectedAgent.id : 'Select an agent'}
                      </span>
                      <span className="block truncate font-mono text-[9px] text-zinc-500">
                        {selectedAgent ? `${selectedAgent.id}${data.fixedCashAgentId ? ' · fixed by admin' : ''}${sourceCapLabel(selectedAgent, !!data.agentCapsEnabled)}` : 'Search by agent ID or name'}
                      </span>
                      {selectedAgent ? <span className={`block text-[9px] font-semibold ${selectedAgent.online ? 'text-emerald-400' : 'text-zinc-500'}`}>{agentStatus(selectedAgent, nowTs)}</span> : null}
                    </span>
                    {view === 'PAY' && data.fixedCashAgentId
                      ? <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[8px] font-bold text-amber-200">FIXED</span>
                      : <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform ${pickerOpen ? 'rotate-180' : ''}`} />}
                  </button>

                  {/* dropdown panel — search + filtered list */}
                  {pickerOpen ? (
                    <div className="absolute inset-x-0 z-20 mt-1.5 overflow-hidden rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl shadow-black/60">
                      <div className="flex items-center gap-2 border-b border-zinc-800 px-3 py-2">
                        <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        <input
                          autoFocus
                          value={agentSearch}
                          onChange={(e) => setAgentSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setPickerOpen(false);
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (filteredAgents[0]) {
                                setAgentId(filteredAgents[0].id);
                                setPickerOpen(false);
                                setAgentSearch('');
                              }
                            }
                          }}
                          placeholder="Search agent ID or name…"
                          className="w-full bg-transparent text-[12px] text-white placeholder-zinc-600 outline-none"
                        />
                        {agentSearch ? (
                          <button type="button" onClick={() => setAgentSearch('')} className="rounded-lg p-1 text-zinc-500 hover:text-white cursor-pointer" aria-label="Clear search">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                      <div className="max-h-52 overflow-y-auto overscroll-contain">
                        {filteredAgents.length === 0 ? (
                          <p className="px-3 py-5 text-center text-[11px] text-zinc-500">No agent matches “{agentSearch.trim()}”.</p>
                        ) : (
                          filteredAgents.map((a) => (
                            <button
                              type="button"
                              key={a.id}
                              onClick={() => { setAgentId(a.id); setPickerOpen(false); setAgentSearch(''); }}
                              className={`flex w-full items-center gap-2.5 border-b border-zinc-800/60 px-3 py-2.5 text-left transition last:border-0 cursor-pointer ${agentId === a.id ? 'bg-emerald-500/10' : 'hover:bg-zinc-800/60'}`}
                            >
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-zinc-800 font-mono text-[10px] font-bold text-zinc-300">{(a.name || a.id).slice(0, 1).toUpperCase()}</span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12px] font-bold text-white">{a.name || a.id}</span>
                                <span className="block font-mono text-[9px] text-zinc-500">
                                  {a.id}{sourceCapLabel(a, !!data?.agentCapsEnabled)}
                                </span>
                                <span className={`flex items-center gap-1 text-[10px] font-semibold ${a.online ? 'text-emerald-400' : 'text-zinc-500'}`}>
                                  <span className={`h-1.5 w-1.5 rounded-full ${a.online ? 'bg-emerald-400' : 'bg-zinc-600'}`} />{agentStatus(a, nowTs)}
                                </span>
                              </span>
                              {unreadByAgent[a.id] ? (
                                <span className="shrink-0 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[9px] font-black text-zinc-950">{unreadByAgent[a.id]}</span>
                              ) : null}
                              {agentId === a.id ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" /> : null}
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>

                {selectedAgent ? <ContactActions agent={selectedAgent} unread={unreadByAgent[selectedAgent.id]} onMessage={() => setChatOpen(true)} /> : null}

                {/* Available Boosted Withdraw — only boost-earned dollars can go out via an agent */}
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 px-3 py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[9px] font-bold uppercase tracking-[0.16em] text-emerald-300/80">
                        Available Boosted Withdraw
                      </div>
                      <div className="mt-0.5 font-mono text-[20px] font-black leading-none text-white">
                        {price(maxWithdraw)}
                      </div>
                      <div className="mt-1 text-[9px] leading-relaxed text-zinc-500">
                        Only the profit earned from boosting can be withdrawn through an agent.
                        Wallet balance {price(Number(currentUser.balance || 0))}.
                      </div>
                      {selectedSourceCapEnabled && selectedAgent ? (
                        <div className="mt-1 text-[9px] text-emerald-200/70">
                          {selectedAgent.sourceUnlimited ? 'Single-agent exception: no source cap for this agent.' : `Remaining deposit-source allowance: ${price(Number(selectedAgent.sourceAvailableUsd) || 0)}.${Number(selectedAgent.sourceProfitGrowthUsd) > 0 ? ` Boost-profit growth added: ${price(Number(selectedAgent.sourceProfitGrowthUsd) || 0)}.` : ''}`}
                        </div>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => setAmount(effectiveMax > 0 ? (entryCode === 'USD' ? effectiveMax.toFixed(2) : (effectiveMax * entryRate).toFixed(2)) : '')}
                      disabled={effectiveMax <= 0}
                      className="shrink-0 rounded-xl border border-emerald-500/40 bg-zinc-950/40 px-2.5 py-1.5 text-[10px] font-bold text-emerald-300 disabled:opacity-40 cursor-pointer"
                    >
                      Max
                    </button>
                  </div>
                  {maxWithdraw <= 0 ? (
                    <div className="mt-1.5 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[9.5px] font-semibold text-amber-200">
                      Nothing withdrawable yet — start a boosting cycle to earn boosted dollars first.
                    </div>
                  ) : null}
                </div>

                <label className="block">
                  <span className="mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-zinc-400">Amount ({entryCode})</span>
                  <input
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm text-white placeholder-zinc-600 outline-none focus:border-amber-500/60"
                  />
                </label>

                <label className="block">
                  <span className="mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-zinc-400">Note (optional)</span>
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Cash deposit, cash out…"
                    className="w-full rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm text-white placeholder-zinc-600 outline-none focus:border-amber-500/60"
                  />
                </label>

                <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-3 text-[11px]">
                  <div className="flex justify-between py-0.5"><span className="text-zinc-500">Amount</span><span className="font-semibold text-white">{price(numAmount)}</span></div>
                  <div className="flex justify-between py-0.5"><span className="text-zinc-500">Agent fee ({feePercent}%)</span><span className="font-semibold text-amber-300">+{price(fee)}</span></div>
                  <div className="mt-1 flex justify-between border-t border-zinc-800 pt-1.5"><span className="text-zinc-400">Total you pay</span><span className="font-black text-white">{price(total)}</span></div>
                  <div className="flex justify-between"><span className="text-zinc-500">Balance after</span><span className="font-semibold text-zinc-300">{price(Number(currentUser.balance || 0) - total)}</span></div>
                </div>

                {selectedAgent ? (
                  <div className="flex items-start gap-2 rounded-2xl border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-[10px] text-zinc-400">
                    <AlertTriangle className="mt-0.5 w-3.5 h-3.5 shrink-0 text-amber-400" />
                    <span>Agent receives the full {price(numAmount)}. The {price(fee)} fee is charged to you. Ask the agent for the cash handover before confirming.</span>
                  </div>
                ) : null}

                {lockNotice ? (
                  <div className="flex items-start gap-2 rounded-2xl border border-orange-500/40 bg-orange-500/10 px-3 py-2.5 text-[11px] font-semibold text-orange-200">
                    <span className="mt-[1px] text-[13px] leading-none">🔒</span>
                    <span className="min-w-0 break-words">{lockNotice}</span>
                  </div>
                ) : null}

                {error ? <div className="rounded-2xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] font-semibold text-red-200">{error}</div> : null}

                <button
                  type="submit"
                  disabled={busy || !agentId || !amount}
                  className="h-12 w-full rounded-2xl bg-amber-500 text-xs font-black text-zinc-950 transition hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                >
                  {busy ? 'Processing…' : `Withdraw ${price(total)}`}
                </button>
              </>
            )}
          </form>
        )}
      </div>
    </div>
    </>
  );
};
