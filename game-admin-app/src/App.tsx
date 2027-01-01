import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, BadgeCheck, BarChart3, Brain,
  ChevronRight, Clock3, Dice5, FileClock, Gamepad2, Gauge,
  KeyRound, LockKeyhole, LogOut, RefreshCw, Save,
  Settings2, ShieldAlert, ShieldCheck, Sparkles, Users, Wallet, X,
} from 'lucide-react';

type GameId = 'LUDO' | 'SPIN' | 'QUIZ';
type GameRuleDraft = {
  entryFeeAmount: number | null;
  currencyCode: string;
  payoutFormula: string;
  oddsOrWeights: string;
  maxPrizePerRound: number | null;
  maxPrizeExposurePerDay: number | null;
  entriesPerUserPerDay: number | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  roundDurationSeconds: number | null;
  minimumAge: number | null;
  approvedCountries: string[];
  refundPolicy: string;
};
type Config = {
  schemaVersion: 1;
  globalPrizePoolCapPercent: number;
  games: Record<GameId, GameRuleDraft>;
  updatedAt: number;
  updatedBy: string;
};
type Session = { token: string; email: string; role: 'SUPERADMIN' | 'SUPPORT' };
type Capability = { gameRuntimeConnected: boolean; livePlayEnabled: boolean; walletDebitsEnabled: boolean; prizeSettlementEnabled: boolean; roundOperationsEnabled: boolean; playerGameControlsEnabled: boolean };
type PaidLaunchRequest = { status: 'NONE' | 'PENDING' | 'CANCELLED'; requestedAt: number | null; requestedBy: string; requestedDraftUpdatedAt: number | null; cancelledAt: number | null; cancelledBy: string };
type LaunchRequests = Record<GameId, PaidLaunchRequest>;
type LaunchAction = 'REQUEST_PAID_LIVE' | 'CANCEL_REQUEST';
type LaunchBlockers = Record<GameId, string[]>;
type MfaIntent = { kind: 'SAVE_DRAFT' } | { kind: 'LAUNCH_REQUEST'; gameId: GameId; action: LaunchAction } | null;
type AuditRow = { id?: string; action?: string; adminEmail?: string; details?: string; timestamp?: number };
type Toast = { kind: 'ok' | 'error'; message: string };
type Page = 'OVERVIEW' | 'RULES' | 'OPERATIONS' | 'AUDIT';

const GAME_INFO: Record<GameId, { label: string; subtitle: string; description: string; Icon: typeof Dice5 }> = {
  LUDO: { label: 'Ludo', subtitle: 'BOARD MATCH', description: 'Match size, turn limits, fee and prize policy draft.', Icon: Dice5 },
  SPIN: { label: 'Spin', subtitle: 'PRIZE WHEEL', description: 'Published odds/weights and prize exposure draft.', Icon: Sparkles },
  QUIZ: { label: 'Quiz', subtitle: 'TRIVIA', description: 'Entry, timing, eligibility and tie-break payout draft.', Icon: Brain },
};
const GAME_IDS: GameId[] = ['LUDO', 'SPIN', 'QUIZ'];
const blankRule = (): GameRuleDraft => ({
  entryFeeAmount: null, currencyCode: '', payoutFormula: '', oddsOrWeights: '', maxPrizePerRound: null,
  maxPrizeExposurePerDay: null, entriesPerUserPerDay: null, minPlayers: null, maxPlayers: null,
  roundDurationSeconds: null, minimumAge: null, approvedCountries: [], refundPolicy: '',
});
const emptyConfig = (): Config => ({
  schemaVersion: 1, globalPrizePoolCapPercent: 80,
  games: { LUDO: blankRule(), SPIN: blankRule(), QUIZ: blankRule() }, updatedAt: 0, updatedBy: '',
});
const emptyCapabilities: Capability = {
  gameRuntimeConnected: false, livePlayEnabled: false, walletDebitsEnabled: false,
  prizeSettlementEnabled: false, roundOperationsEnabled: false, playerGameControlsEnabled: false,
};
const emptyLaunchRequest = (): PaidLaunchRequest => ({ status: 'NONE', requestedAt: null, requestedBy: '', requestedDraftUpdatedAt: null, cancelledAt: null, cancelledBy: '' });
const emptyLaunchRequests = (): LaunchRequests => ({ LUDO: emptyLaunchRequest(), SPIN: emptyLaunchRequest(), QUIZ: emptyLaunchRequest() });
const defaultLaunchBlockers = (): LaunchBlockers => ({
  LUDO: ['Runtime activation, wallet debits, prize settlement, and legal/rules approval are not available.'],
  SPIN: ['Runtime activation, wallet debits, prize settlement, and legal/rules approval are not available.'],
  QUIZ: ['Runtime activation, wallet debits, prize settlement, and legal/rules approval are not available.'],
});
function safeLaunchRequests(value: any): LaunchRequests {
  const result = emptyLaunchRequests();
  for (const id of GAME_IDS) {
    const item = value?.[id];
    if (!item || typeof item !== 'object') continue;
    if (item.status === 'PENDING' && Number.isSafeInteger(item.requestedAt) && item.requestedAt > 0 && typeof item.requestedBy === 'string' && Number.isSafeInteger(item.requestedDraftUpdatedAt) && item.requestedDraftUpdatedAt >= 0) {
      result[id] = { ...emptyLaunchRequest(), status: 'PENDING', requestedAt: item.requestedAt, requestedBy: item.requestedBy.slice(0, 160), requestedDraftUpdatedAt: item.requestedDraftUpdatedAt };
    } else if (item.status === 'CANCELLED' && Number.isSafeInteger(item.requestedAt) && item.requestedAt > 0 && typeof item.requestedBy === 'string' && Number.isSafeInteger(item.cancelledAt) && item.cancelledAt > 0) {
      result[id] = { status: 'CANCELLED', requestedAt: item.requestedAt, requestedBy: item.requestedBy.slice(0, 160), requestedDraftUpdatedAt: Number.isSafeInteger(item.requestedDraftUpdatedAt) && item.requestedDraftUpdatedAt >= 0 ? item.requestedDraftUpdatedAt : null, cancelledAt: item.cancelledAt, cancelledBy: typeof item.cancelledBy === 'string' ? item.cancelledBy.slice(0, 160) : '' };
    }
  }
  return result;
}
function safeLaunchBlockers(value: any): LaunchBlockers {
  const fallback = defaultLaunchBlockers();
  for (const id of GAME_IDS) {
    if (Array.isArray(value?.[id])) fallback[id] = value[id].filter((item: unknown): item is string => typeof item === 'string').slice(0, 20);
  }
  return fallback;
}

async function request<T>(path: string, session: Session, init: RequestInit = {}, mfaToken?: string): Promise<T> {
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${session.token}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (mfaToken) headers.set('X-MFA-Token', mfaToken);
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error: any = new Error(data?.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data as T;
}

const fmtDate = (timestamp?: number) => timestamp ? new Date(timestamp).toLocaleString() : 'Not saved yet';
const relativeInitial = (email: string) => (email.trim()[0] || 'A').toUpperCase();

export function App() {
  const [session, setSession] = useState<Session | null>(() => {
    try {
      const saved = sessionStorage.getItem('boostpay-game-control-session');
      return saved ? JSON.parse(saved) as Session : null;
    } catch { return null; }
  });
  const [config, setConfig] = useState<Config>(emptyConfig);
  const [originalConfig, setOriginalConfig] = useState<Config>(emptyConfig);
  const [capabilities, setCapabilities] = useState<Capability>(emptyCapabilities);
  const [launchRequests, setLaunchRequests] = useState<LaunchRequests>(emptyLaunchRequests);
  const [launchBlockers, setLaunchBlockers] = useState<LaunchBlockers>(defaultLaunchBlockers);
  const [launchBusy, setLaunchBusy] = useState<GameId | null>(null);
  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);
  const [page, setPage] = useState<Page>('OVERVIEW');
  const [selectedGame, setSelectedGame] = useState<GameId>('LUDO');
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [mfaIntent, setMfaIntent] = useState<MfaIntent>(null);
  const [mfaOpen, setMfaOpen] = useState(false);
  const [mfaSetupOpen, setMfaSetupOpen] = useState(false);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaError, setMfaError] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaToken, setMfaToken] = useState('');
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauth: string; qrSvg: string } | null>(null);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');

  const isSuperAdmin = session?.role === 'SUPERADMIN';
  const hasUnsavedChanges = useMemo(() => JSON.stringify(config) !== JSON.stringify(originalConfig), [config, originalConfig]);

  const showToast = useCallback((kind: Toast['kind'], message: string) => {
    setToast({ kind, message });
    window.setTimeout(() => setToast(null), 4200);
  }, []);

  const logout = useCallback(() => {
    sessionStorage.removeItem('boostpay-game-control-session');
    setSession(null);
    setConfig(emptyConfig());
    setOriginalConfig(emptyConfig());
    setLaunchRequests(emptyLaunchRequests());
    setLaunchBlockers(defaultLaunchBlockers());
    setLaunchBusy(null);
    setAuditRows([]);
    setHasLoaded(false);
    setMfaIntent(null);
    setMfaToken('');
    setMfaSetup(null);
  }, []);

  const loadAudit = useCallback(async (activeSession: Session) => {
    setAuditLoading(true);
    try {
      const result = await request<{ logs?: AuditRow[] }>('/api/admin/audit-logs?search=GAME_&limit=100&offset=0', activeSession);
      setAuditRows(Array.isArray(result.logs) ? result.logs : []);
    } catch (error: any) {
      if (error?.status === 401) logout();
      else setAuditRows([]);
    } finally { setAuditLoading(false); }
  }, [logout]);

  const loadAll = useCallback(async (activeSession: Session) => {
    setLoading(true);
    try {
      const result = await request<{ config: Config; capabilities: Capability; launchRequests?: LaunchRequests; launchBlockers?: LaunchBlockers }>('/api/admin/games/management-config', activeSession);
      setConfig(result.config);
      setOriginalConfig(result.config);
      setCapabilities(result.capabilities || emptyCapabilities);
      setLaunchRequests(safeLaunchRequests(result.launchRequests));
      setLaunchBlockers(safeLaunchBlockers(result.launchBlockers));
      await loadAudit(activeSession);
    } catch (error: any) {
      if (error?.status === 401) logout();
      else showToast('error', error?.message || 'Could not load game settings.');
    } finally { setLoading(false); setHasLoaded(true); }
  }, [loadAudit, logout, showToast]);

  useEffect(() => {
    if (session) void loadAll(session);
  }, [session?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    setLoginBusy(true);
    setLoginError('');
    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail.trim().toLowerCase(), password: loginPassword }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.token) throw new Error(data?.error || 'Could not sign in.');
      const next: Session = {
        token: String(data.token), email: String(data.email || loginEmail).toLowerCase(),
        role: data.role === 'SUPERADMIN' ? 'SUPERADMIN' : 'SUPPORT',
      };
      sessionStorage.setItem('boostpay-game-control-session', JSON.stringify(next));
      setLoginPassword('');
      setSession(next);
    } catch (error: any) { setLoginError(error?.message || 'Sign in failed.'); }
    finally { setLoginBusy(false); }
  };

  const changeRule = (gameId: GameId, key: keyof GameRuleDraft, value: any) => {
    setConfig((current) => ({ ...current, games: { ...current.games, [gameId]: { ...current.games[gameId], [key]: value } } }));
  };

  const saveDraft = async (token = mfaToken) => {
    if (!session || !isSuperAdmin || saving) return;
    setSaving(true);
    try {
      const result = await request<{ config: Config; launchRequests?: LaunchRequests; launchBlockers?: LaunchBlockers }>('/api/admin/games/management-config', session, {
        method: 'PUT',
        body: JSON.stringify({ expectedUpdatedAt: originalConfig.updatedAt, config }),
      }, token);
      setConfig(result.config);
      setOriginalConfig(result.config);
      setLaunchRequests(safeLaunchRequests(result.launchRequests));
      setLaunchBlockers(safeLaunchBlockers(result.launchBlockers));
      setMfaOpen(false);
      setMfaIntent(null);
      setMfaError('');
      setMfaCode('');
      showToast('ok', 'Draft settings saved. Live play and all wallet actions remain locked.');
      await loadAudit(session);
    } catch (error: any) {
      if (error?.status === 401 || error?.status === 428) {
        setMfaIntent({ kind: 'SAVE_DRAFT' });
        setMfaError(error?.message || 'Authenticator verification is required.');
        setMfaOpen(true);
      } else if (error?.status === 409) {
        showToast('error', 'A newer draft exists. Refresh before saving your changes.');
      } else if (error?.status === 403) {
        showToast('error', 'Only a SUPERADMIN can save game-management drafts.');
      } else {
        showToast('error', error?.message || 'Draft was not saved.');
      }
    } finally { setSaving(false); }
  };

  const recordLaunchRequest = async (gameId: GameId, action: LaunchAction, token = mfaToken) => {
    if (!session || !isSuperAdmin || launchBusy) return;
    if (action === 'REQUEST_PAID_LIVE' && hasUnsavedChanges) {
      showToast('error', 'Save or discard the rule draft changes before requesting review.');
      return;
    }
    setLaunchBusy(gameId);
    try {
      const result = await request<{
        request: PaidLaunchRequest;
        launchRequests: LaunchRequests;
        liveState: 'OFF';
        activationAllowed: false;
        launchBlockers: string[];
      }>('/api/admin/games/launch-request', session, {
        method: 'POST',
        body: JSON.stringify({ gameId, action, expectedUpdatedAt: originalConfig.updatedAt }),
      }, token);
      setLaunchRequests(safeLaunchRequests(result.launchRequests));
      setLaunchBlockers((current) => ({ ...current, [gameId]: Array.isArray(result.launchBlockers) ? result.launchBlockers.filter((item) => typeof item === 'string').slice(0, 20) : current[gameId] }));
      setMfaOpen(false);
      setMfaIntent(null);
      setMfaError('');
      setMfaCode('');
      showToast('ok', action === 'REQUEST_PAID_LIVE'
        ? `${GAME_INFO[gameId].label}: paid-live review request recorded. Actual live state remains OFF.`
        : `${GAME_INFO[gameId].label} remains OFF. Any pending request was cancelled.`);
      await loadAudit(session);
    } catch (error: any) {
      if (error?.status === 401 || error?.status === 428) {
        setMfaIntent({ kind: 'LAUNCH_REQUEST', gameId, action });
        setMfaError(error?.message || 'Authenticator verification is required.');
        setMfaOpen(true);
      } else if (error?.status === 409) {
        showToast('error', 'The saved rules changed. Refreshing the panel before you retry.');
        await loadAll(session);
      } else if (error?.status === 403) {
        showToast('error', 'Only a SUPERADMIN with MFA can submit or cancel a paid-live request.');
      } else {
        showToast('error', error?.message || 'The request was not recorded. The game remains OFF.');
      }
    } finally { setLaunchBusy(null); }
  };

  const verifyMfa = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return;
    setMfaBusy(true);
    setMfaError('');
    try {
      const result = await request<{ mfaToken: string; validFor: number }>('/api/admin/mfa/verify', session, {
        method: 'POST', body: JSON.stringify({ code: mfaCode.trim() }),
      });
      setMfaToken(result.mfaToken);
      setMfaOpen(false);
      setMfaCode('');
      const intent = mfaIntent;
      if (intent?.kind === 'LAUNCH_REQUEST') await recordLaunchRequest(intent.gameId, intent.action, result.mfaToken);
      else await saveDraft(result.mfaToken);
    } catch (error: any) {
      if (error?.status === 404) {
        setMfaError('Authenticator is not set up for this admin yet. Set it up below, then confirm the code.');
      } else setMfaError(error?.message || 'Authenticator code was not accepted.');
    } finally { setMfaBusy(false); }
  };

  const startMfaSetup = async () => {
    if (!session) return;
    setMfaBusy(true);
    setMfaError('');
    try {
      const result = await request<{ secret: string; otpauth: string; qrSvg: string }>('/api/admin/mfa/setup', session, { method: 'POST', body: JSON.stringify({}) });
      setMfaSetup(result);
      setMfaSetupOpen(true);
      setMfaOpen(false);
    } catch (error: any) { setMfaError(error?.message || 'Could not start authenticator setup.'); }
    finally { setMfaBusy(false); }
  };

  const verifySetup = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return;
    setMfaBusy(true);
    setMfaError('');
    try {
      const result = await request<{ mfaToken: string }>('/api/admin/mfa/verify', session, {
        method: 'POST', body: JSON.stringify({ code: mfaCode.trim() }),
      });
      setMfaToken(result.mfaToken);
      setMfaSetupOpen(false);
      setMfaSetup(null);
      setMfaCode('');
      const intent = mfaIntent;
      if (intent?.kind === 'LAUNCH_REQUEST') await recordLaunchRequest(intent.gameId, intent.action, result.mfaToken);
      else await saveDraft(result.mfaToken);
    } catch (error: any) { setMfaError(error?.message || 'The authenticator code did not verify.'); }
    finally { setMfaBusy(false); }
  };

  if (!session) {
    return (
      <div className="login-wrap">
        <form className="login-card login-form" onSubmit={signIn}>
          <div className="login-logo"><Gamepad2 size={25} /></div>
          <div>
            <div className="eyebrow">BoostPay · Restricted area</div>
            <h1>Game Control</h1>
            <p>Sign in with an existing BoostPay admin account. Game controls are draft-only; wallet activity is disabled.</p>
          </div>
          <div className="field"><label htmlFor="admin-email">Admin email</label><input id="admin-email" className="input" type="email" autoComplete="username" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} required /></div>
          <div className="field"><label htmlFor="admin-password">Password</label><input id="admin-password" className="input" type="password" autoComplete="current-password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} required /></div>
          {loginError && <div className="login-error" role="alert">{loginError}</div>}
          <button className="button primary" type="submit" disabled={loginBusy}>{loginBusy ? 'Signing in…' : 'Sign in securely'} <ChevronRight size={14} /></button>
          <p className="muted">Admin credentials are sent only to the same-origin BoostPay API. The password is not stored in this app.</p>
        </form>
      </div>
    );
  }

  if (loading && !hasLoaded) return <div className="loading">Loading secure game settings…</div>;

  const configuredCount = GAME_IDS.reduce((sum, id) => {
    const game = config.games[id];
    const count = [game.entryFeeAmount !== null, !!game.currencyCode, !!game.payoutFormula, !!game.oddsOrWeights,
      game.maxPrizePerRound !== null, game.maxPrizeExposurePerDay !== null, game.minimumAge !== null, game.approvedCountries.length > 0].filter(Boolean).length;
    return sum + (count === 8 ? 1 : 0);
  }, 0);
  const selectedRule = config.games[selectedGame];
  const gameIsComplete = (game: GameRuleDraft) => [game.entryFeeAmount !== null, !!game.currencyCode, !!game.payoutFormula,
    !!game.oddsOrWeights, game.maxPrizePerRound !== null, game.maxPrizeExposurePerDay !== null, game.minimumAge !== null,
    game.approvedCountries.length > 0].filter(Boolean).length;

  const navItems: Array<{ id: Page; label: string; Icon: typeof Activity }> = [
    { id: 'OVERVIEW', label: 'Overview', Icon: Activity },
    { id: 'RULES', label: 'Rules & limits', Icon: Settings2 },
    { id: 'OPERATIONS', label: 'Operations', Icon: Gauge },
    { id: 'AUDIT', label: 'Audit trail', Icon: FileClock },
  ];

  const goToRules = (gameId?: GameId) => {
    if (gameId) setSelectedGame(gameId);
    setPage('RULES');
  };
  const mfaIsLaunchRequest = mfaIntent?.kind === 'LAUNCH_REQUEST';

  return (
    <>
      {toast && <div className={`toast ${toast.kind}`} role="status">{toast.message}</div>}
      <div className="app-shell">
        <aside className="sidebar">
          <div className="brand"><div className="brand-mark"><Gamepad2 size={20} /></div><div><div className="brand-title">BoostPay Game</div><div className="brand-sub">Control console</div></div></div>
          <div className="nav-label">Management</div>
          <nav className="nav-list" aria-label="Game management sections">
            {navItems.map(({ id, label, Icon }) => <button key={id} className={`nav-item ${page === id ? 'active' : ''}`} onClick={() => setPage(id)}><Icon size={16} />{label}</button>)}
          </nav>
          <div className="sidebar-bottom"><div className="api-note"><div className="api-note-title"><ShieldCheck size={14} /> Safety lock active</div><p>Game runtime is not connected. Entry-fee debits and prize settlements cannot be enabled from this console.</p></div></div>
        </aside>

        <div className="main-area">
          <header className="topbar">
            <div className="topbar-left"><span className="crumb">Game management</span><ChevronRight size={13} color="#50625b" /><strong className="crumb">{navItems.find((item) => item.id === page)?.label}</strong></div>
            <div className="topbar-right"><span className="domain-pill">managegame.boostpay.online</span><span className="role-pill">{session.role}</span><div className="user-chip"><div className="user-avatar">{relativeInitial(session.email)}</div><span className="user-email">{session.email}</span></div><button className="icon-button" title="Sign out" aria-label="Sign out" onClick={logout}><LogOut size={15} /></button></div>
          </header>

          <main className="content">
            {page === 'OVERVIEW' && <>
              <div className="page-heading"><div><div className="eyebrow">Control plane · pre-launch</div><h1 className="page-title">Game operations overview</h1><p className="page-description">Manage Ludo, Spin, and Quiz draft rules from one place. This console is connected to the admin API, but the game runtime and money-settlement paths are intentionally not connected.</p></div><span className="status-pill"><span className="status-dot" /> Paid play locked</span></div>
              <SafetyBanner />
              <div className="grid stats">
                <StatCard Icon={Gamepad2} label="Games configured" value="3" hint="Ludo · Spin · Quiz" />
                <StatCard Icon={BadgeCheck} label="Rules complete" value={`${configuredCount}/3`} hint="Draft fields only" />
                <StatCard Icon={Wallet} label="Wallet collection" value="OFF" hint="Server-enforced lock" />
                <StatCard Icon={ShieldAlert} label="Prize settlement" value="OFF" hint="No payout endpoint" />
              </div>
              <div className="section-title"><h2>Game configuration</h2><span>Tap a game to edit its draft rules</span></div>
              <div className="grid game-cards">
                {GAME_IDS.map((id) => {
                  const game = GAME_INFO[id]; const Icon = game.Icon; const complete = gameIsComplete(config.games[id]);
                  return <article key={id} className="card game-card" onClick={() => goToRules(id)} onKeyDown={(event) => { if (event.key === 'Enter') goToRules(id); }} role="button" tabIndex={0}>
                    <div className="game-head"><div className="game-symbol"><Icon size={19} /></div><span className="game-state">COMING SOON</span></div>
                    <div className="game-title">{game.label}</div><div className="game-copy">{game.description}</div>
                    <div className="game-meta"><span>{complete}/8 key rules filled</span><span className="inline-link">Edit draft <ChevronRight size={12} /></span></div>
                  </article>;
                })}
              </div>
              <div className="two-col" style={{ marginTop: 15 }}>
                <section className="card"><div className="section-title"><h2>Launch checklist</h2><span>Required before paid play review</span></div><div className="check-list">
                  <CheckItem title="Game engine and server-authoritative outcomes" text="Not connected; no round, winner, or outcome controls are live." />
                  <CheckItem title="Fees, odds, prize limits, and refund rules" text="Enter proposed values in Rules & limits. They remain drafts only." />
                  <CheckItem title="Approved countries and minimum age" text="No allowlist or age threshold has been specified yet." />
                  <CheckItem title="Wallet ledger and settlement review" text="Entry-fee and prize endpoints are not implemented for games." />
                </div></section>
                <section className="card"><div className="section-title"><h2>Last configuration save</h2><span>Audited</span></div><div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '16px 0' }}><div className="game-symbol"><Clock3 size={17} /></div><div><div style={{ color: '#e3ece7', fontSize: 11, fontWeight: 850 }}>{fmtDate(config.updatedAt)}</div><div className="muted">{config.updatedBy || 'No saved draft yet'}</div></div></div><div className="notice"><strong>Profit note:</strong> the 80% cap is only a prize-pool ceiling before operating costs. It cannot guarantee that the company will never lose money.</div></section>
              </div>
            </>}

            {page === 'RULES' && <>
              <div className="page-heading"><div><div className="eyebrow">Draft configuration</div><h1 className="page-title">Rules & limits</h1><p className="page-description">Set proposed values for each game. Saving records an audited draft only; it will not turn on a game, debit BoostPay balance, or pay prizes.</p></div><span className="status-pill"><span className="status-dot" /> Draft only</span></div>
              <SafetyBanner compact />
              <div className="form-layout">
                <div className="game-picker" role="tablist" aria-label="Choose game">
                  {GAME_IDS.map((id) => { const Info = GAME_INFO[id]; const Icon = Info.Icon; return <button key={id} role="tab" aria-selected={selectedGame === id} className={selectedGame === id ? 'selected' : ''} onClick={() => setSelectedGame(id)}><span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Icon size={14} />{Info.label}</span><small>{gameIsComplete(config.games[id])}/8</small></button>; })}
                </div>
                <section className="card form-card">
                  <div className="form-title"><div><h2>{GAME_INFO[selectedGame].label} rule draft</h2><p>{GAME_INFO[selectedGame].description} · Values are stored as configuration notes, not applied to a running game.</p></div><span className="draft-label">Live: disabled</span></div>
                  <div className="field-grid">
                    <Field label="Entry fee amount" help="Leave blank until the fee and display currency are approved."><NumericInput value={selectedRule.entryFeeAmount} min={0} max={1000000000} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'entryFeeAmount', value)} placeholder="Not set" /></Field>
                    <Field label="Currency code" help="Three-letter code; no fee is collected by this draft."><TextInput value={selectedRule.currencyCode} maxLength={3} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'currencyCode', value.toUpperCase())} placeholder="e.g. BDT" /></Field>
                    <Field label="Payout formula" help="Describe exact settlement math. No free-form code is executed."><TextArea value={selectedRule.payoutFormula} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'payoutFormula', value)} placeholder="Not set — document the formula" /></Field>
                    <Field label="Odds / prize weights" help="For Spin, document every outcome and weight. For other games, explain scoring/tie-breaks."><TextArea value={selectedRule.oddsOrWeights} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'oddsOrWeights', value)} placeholder="Not set — publish transparent odds or scoring rules" /></Field>
                    <Field label="Maximum prize per round" help="Draft ceiling in the selected currency; blank means not configured."><NumericInput value={selectedRule.maxPrizePerRound} min={0} max={1000000000} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'maxPrizePerRound', value)} placeholder="Not set" /></Field>
                    <Field label="Maximum prize exposure per day" help="Aggregate daily exposure limit; blank means not configured."><NumericInput value={selectedRule.maxPrizeExposurePerDay} min={0} max={10000000000} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'maxPrizeExposurePerDay', value)} placeholder="Not set" /></Field>
                    <Field label="Entries per user per day" help="Hard server-side limit required before launch."><NumericInput value={selectedRule.entriesPerUserPerDay} min={1} max={1000000} step={1} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'entriesPerUserPerDay', value)} placeholder="Not set" /></Field>
                    <Field label="Minimum / maximum players" help="Applies where the game has players in a round."><div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}><NumericInput value={selectedRule.minPlayers} min={1} max={1000} step={1} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'minPlayers', value)} placeholder="Min" /><NumericInput value={selectedRule.maxPlayers} min={1} max={1000} step={1} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'maxPlayers', value)} placeholder="Max" /></div></Field>
                    <Field label="Round duration (seconds)" help="Leave blank if not applicable or not yet decided."><NumericInput value={selectedRule.roundDurationSeconds} min={1} max={86400} step={1} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'roundDurationSeconds', value)} placeholder="Not set" /></Field>
                    <Field label="Minimum age" help="No age threshold has been approved; blank blocks launch review."><NumericInput value={selectedRule.minimumAge} min={0} max={120} step={1} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'minimumAge', value)} placeholder="Not set" /></Field>
                    <Field label="Approved countries (ISO-2)" help="Comma-separated two-letter codes. Empty means no region is approved."><TextInput value={selectedRule.approvedCountries.join(', ')} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'approvedCountries', value.split(/[\s,;]+/).filter(Boolean).map((code) => code.toUpperCase()))} placeholder="Empty — none approved" /></Field>
                    <Field label="Cancellation / refund rule" help="Describe the documented policy; no refunds are issued from this console."><TextArea value={selectedRule.refundPolicy} disabled={!isSuperAdmin} onChange={(value) => changeRule(selectedGame, 'refundPolicy', value)} placeholder="Not set — define cancellation and refund handling" /></Field>
                    <Field label="Global prize-pool cap" help="A ceiling on the proposed prize share, not a company profit guarantee."><NumericInput value={config.globalPrizePoolCapPercent} min={0} max={80} step={0.1} disabled={!isSuperAdmin} onChange={(value) => setConfig((current) => ({ ...current, globalPrizePoolCapPercent: value ?? 80 }))} suffix="%" /></Field>
                  </div>
                  {config.globalPrizePoolCapPercent > 80 && <div className="login-error" style={{ marginTop: 12 }}>The draft cap cannot exceed 80%.</div>}
                  <div className="form-actions"><span className="muted">{isSuperAdmin ? (hasUnsavedChanges ? 'Unsaved changes · save requires SUPERADMIN + MFA.' : 'Current draft matches the saved server version.') : 'Support admin: read-only access. Ask a SUPERADMIN to change settings.'}</span><button className="button primary" disabled={!isSuperAdmin || !hasUnsavedChanges || saving || config.globalPrizePoolCapPercent > 80} onClick={() => void saveDraft()}><Save size={13} />{saving ? 'Saving…' : 'Save draft'}</button></div>
                </section>
              </div>
            </>}

            {page === 'OPERATIONS' && <>
              <div className="page-heading"><div><div className="eyebrow">Runtime controls</div><h1 className="page-title">Game operations</h1><p className="page-description">This page shows which control surfaces are wired to the live server. Unavailable actions stay locked instead of pretending to control a game.</p></div><span className="status-pill"><span className="status-dot" /> Runtime disconnected</span></div>
              <SafetyBanner />
              <section className="card launch-control-section" aria-labelledby="launch-control-title">
                <div className="section-title launch-section-title"><div><h2 id="launch-control-title">Independent live controls · Ludo, Spin, Quiz</h2><p>Actual runtime state is hard-locked OFF for every game.</p></div><span className="runtime-state"><span className="runtime-dot" />ALL GAMES OFF</span></div>
                <div className="launch-safety-note"><strong>Request ON records a review request only.</strong> It does not activate a game. Paid play, wallet debits, prizes, rounds, and player controls remain unavailable until rules, approvals, and server-authoritative safeguards are implemented.</div>
                <div className="launch-grid">
                  {GAME_IDS.map((id) => {
                    const Info = GAME_INFO[id];
                    const Icon = Info.Icon;
                    const requestState = launchRequests[id] || emptyLaunchRequest();
                    const pending = requestState.status === 'PENDING';
                    const stale = pending && requestState.requestedDraftUpdatedAt !== originalConfig.updatedAt;
                    const requestStatus = pending ? (stale ? 'PENDING · OLDER DRAFT' : 'REQUEST PENDING') : requestState.status === 'CANCELLED' ? 'REQUEST CANCELLED' : 'NO REQUEST';
                    return <article className="launch-card" key={id} aria-labelledby={`launch-${id}-title`}>
                      <div className="launch-card-head"><div className="game-symbol"><Icon size={18} /></div><div className="launch-game-name"><h3 id={`launch-${id}-title`}>{Info.label}</h3><span>{Info.subtitle}</span></div><span className="runtime-state"><span className="runtime-dot" />LIVE OFF</span></div>
                      <div className={`request-status ${pending ? 'pending' : requestState.status === 'CANCELLED' ? 'cancelled' : 'none'}`}>{requestStatus}</div>
                      {pending ? <p className="request-meta">Submitted {fmtDate(requestState.requestedAt ?? undefined)} by {requestState.requestedBy || 'admin'} · saved draft version {requestState.requestedDraftUpdatedAt ?? '—'}</p> : requestState.status === 'CANCELLED' ? <p className="request-meta">Cancelled {fmtDate(requestState.cancelledAt ?? undefined)} by {requestState.cancelledBy || 'admin'}</p> : <p className="request-meta">No paid-live review request is pending.</p>}
                      {stale && <p className="request-stale">The saved rules changed after this request. Submit again to create a request for the latest saved draft.</p>}
                      <div className="launch-actions">
                        <button className="button primary" type="button" onClick={() => void recordLaunchRequest(id, 'REQUEST_PAID_LIVE')} disabled={!isSuperAdmin || launchBusy !== null || saving || hasUnsavedChanges || (pending && !stale)} title={hasUnsavedChanges ? 'Save or discard the draft changes first' : 'Record an audited request only; this will not turn the game on'}>
                          {launchBusy === id ? 'Submitting…' : pending && !stale ? 'Request pending' : stale ? 'Request latest draft' : 'Request ON'}
                        </button>
                        <button className="button danger" type="button" onClick={() => void recordLaunchRequest(id, 'CANCEL_REQUEST')} disabled={!isSuperAdmin || launchBusy !== null || saving} title="Keep actual live state OFF and cancel any pending request">
                          OFF · cancel request
                        </button>
                      </div>
                      {!isSuperAdmin && <p className="request-readonly">SUPERADMIN + MFA required to submit or cancel requests.</p>}
                      {hasUnsavedChanges && isSuperAdmin && <p className="request-readonly">Save or discard the current draft before requesting review.</p>}
                      <details className="launch-blockers"><summary>Why activation is still blocked ({launchBlockers[id].length})</summary><ul>{launchBlockers[id].map((blocker, index) => <li key={`${id}-blocker-${index}`}>{blocker}</li>)}</ul></details>
                    </article>;
                  })}
                </div>
              </section>
              <section className="card"><div className="section-title"><h2>Controls available from this deployment</h2><span>Server capability response</span></div><div className="operations-grid">
                <LockedOperation Icon={Wallet} title="Entry-fee collection" text="No game debit endpoint exists. BoostPay balances cannot be charged for game entries." />
                <LockedOperation Icon={BadgeCheck} title="Prize settlement" text="No game prize ledger or idempotent settlement endpoint is connected." />
                <LockedOperation Icon={Users} title="Player and round controls" text="No live sessions, match queues, user game bans, or round records are exposed." />
                <LockedOperation Icon={RefreshCw} title="Cancel / refund" text="No game-specific cancel/refund workflow is wired, so this console cannot move money." />
                <LockedOperation Icon={BarChart3} title="Game performance reports" text="There are no real game entries or outcomes to report yet." />
                <LockedOperation Icon={ShieldAlert} title="Outcome review / disputes" text="Fairness, RNG, replay evidence, and dispute workflows must be built server-side first." />
              </div></section>
              <div className="notice" style={{ marginTop: 14 }}><strong>Important:</strong> database draft values are not consumed by a game engine. Do not launch paid play until a server-authoritative engine, wallet ledger integration, idempotent refunds/settlement, audit trail, approved-country checks, and age verification have been reviewed.</div>
            </>}

            {page === 'AUDIT' && <>
              <div className="page-heading"><div><div className="eyebrow">Traceability</div><h1 className="page-title">Game configuration audit</h1><p className="page-description">Every saved draft is recorded in the BoostPay admin audit log with the actor and timestamp.</p></div><button className="button" onClick={() => session && void loadAudit(session)} disabled={auditLoading}><RefreshCw size={13} />Refresh</button></div>
              <section className="card"><div className="section-title"><h2>Recent game-management events</h2><span>{auditRows.length} rows · max 100 shown</span></div>
                {auditLoading ? <div className="empty-state">Loading audit events…</div> : auditRows.length === 0 ? <div className="empty-state">No game configuration changes have been recorded yet.</div> : <div className="table-wrap"><table className="audit-table"><thead><tr><th>Action</th><th>Admin</th><th>Time</th><th>Details</th></tr></thead><tbody>{auditRows.map((row, index) => <tr key={row.id || index}><td>{row.action || 'GAME_EVENT'}</td><td>{row.adminEmail || '—'}</td><td className="audit-meta">{fmtDate(row.timestamp)}</td><td>{row.details || '—'}</td></tr>)}</tbody></table></div>}
              </section>
            </>}
          </main>
        </div>
      </div>

      {mfaOpen && <div className="modal-backdrop" role="presentation"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="mfa-title"><div className="section-title"><h2 id="mfa-title">{mfaIsLaunchRequest ? 'Confirm paid-live request' : 'Confirm with authenticator'}</h2><button className="icon-button" aria-label="Close" onClick={() => { setMfaOpen(false); setMfaCode(''); setMfaIntent(null); }}><X size={14} /></button></div><p>{mfaIsLaunchRequest ? 'This submits an audited review request only. The selected game remains actually OFF; play, wallet debits, and prizes stay disabled.' : 'Saving a game-settings draft is a sensitive admin change. Enter your current 6-digit TOTP code; it is sent only to the BoostPay API and is not stored by this console.'}</p>{mfaError && <div className="login-error" style={{ marginBottom: 10 }}>{mfaError}</div>}<form onSubmit={verifyMfa} className="login-form"><div className="field"><label htmlFor="mfa-code">6-digit code</label><input id="mfa-code" className="input" inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={mfaCode} onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="123456" autoFocus /></div><button className="button primary" type="submit" disabled={mfaBusy || mfaCode.length !== 6}>{mfaBusy ? 'Verifying…' : mfaIsLaunchRequest ? 'Verify & submit request' : 'Verify & save draft'} <KeyRound size={13} /></button></form>{isSuperAdmin && <button className="inline-link" style={{ marginTop: 12 }} type="button" onClick={() => void startMfaSetup()} disabled={mfaBusy}><KeyRound size={12} />Set up / replace authenticator</button>}</section></div>}

      {mfaSetupOpen && mfaSetup && <div className="modal-backdrop" role="presentation"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="mfa-setup-title"><div className="section-title"><h2 id="mfa-setup-title">Set up authenticator</h2><button className="icon-button" aria-label="Close" onClick={() => { setMfaSetupOpen(false); setMfaSetup(null); setMfaCode(''); }}><X size={14} /></button></div><p>Scan the QR with your authenticator app, or enter the manual key. The secret is shown only for this setup response—store it securely in your authenticator. After verification, the waiting admin action will continue.</p><div className="mfa-secret">{mfaSetup.secret}</div>{mfaSetup.qrSvg && <div className="mfa-qr" style={{ display: 'grid', placeItems: 'center', padding: 12, margin: '10px auto', width: 160, height: 160, background: '#fff', borderRadius: 12 }}><img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(mfaSetup.qrSvg)}`} alt="Authenticator setup QR code" /></div>}<form onSubmit={verifySetup} className="login-form"><div className="field"><label htmlFor="mfa-setup-code">Enter the current 6-digit code to verify</label><input id="mfa-setup-code" className="input" inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={mfaCode} onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="123456" /></div><button className="button primary" type="submit" disabled={mfaBusy || mfaCode.length !== 6}>{mfaBusy ? 'Verifying…' : mfaIsLaunchRequest ? 'Verify authenticator & submit request' : 'Verify authenticator & save draft'} <KeyRound size={13} /></button></form>{mfaError && <div className="login-error" style={{ marginTop: 10 }}>{mfaError}</div>}</section></div>}
    </>
  );
}

function SafetyBanner({ compact = false }: { compact?: boolean }) {
  return <div className="safety-banner"><div className="safety-icon"><LockKeyhole size={17} /></div><div><strong>{compact ? 'Money controls are locked at the API' : 'Launch lock is active · wallet debits and prizes are off'}</strong><p>Only draft rules are editable. The server reports live play, BoostPay balance debits, prize settlement, round operations, and player game controls as disabled. The 80% prize-pool cap is not a company-wide profit guarantee.</p></div></div>;
}
function StatCard({ Icon, label, value, hint }: { Icon: typeof Activity; label: string; value: string; hint: string }) {
  return <div className="card stat-card"><div className="stat-label"><Icon size={13} />{label}</div><div className="stat-value">{value}</div><div className="stat-hint">{hint}</div></div>;
}
function CheckItem({ title, text }: { title: string; text: string }) {
  return <div className="check-row"><AlertTriangle size={14} /><div><strong>{title}</strong>{text}</div></div>;
}
function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return <div className="field"><label>{label}</label>{children}{help && <span className="field-help">{help}</span>}</div>;
}
function NumericInput({ value, onChange, min, max, step = 0.01, disabled, placeholder, suffix }: { value: number | null; onChange: (value: number | null) => void; min: number; max: number; step?: number; disabled?: boolean; placeholder?: string; suffix?: string }) {
  return <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input className="input" type="number" min={min} max={max} step={step} disabled={disabled} value={value ?? ''} placeholder={placeholder} onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))} />{suffix && <span className="muted">{suffix}</span>}</div>;
}
function TextInput({ value, onChange, maxLength, disabled, placeholder }: { value: string; onChange: (value: string) => void; maxLength?: number; disabled?: boolean; placeholder?: string }) {
  return <input className="input" type="text" value={value} maxLength={maxLength} disabled={disabled} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />;
}
function TextArea({ value, onChange, disabled, placeholder }: { value: string; onChange: (value: string) => void; disabled?: boolean; placeholder?: string }) {
  return <textarea className="textarea" value={value} disabled={disabled} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />;
}
function LockedOperation({ Icon, title, text }: { Icon: typeof Wallet; title: string; text: string }) {
  return <div className="locked-op"><div className="locked-icon"><Icon size={15} /></div><div><strong>{title}</strong><p>{text}</p></div><span className="locked-tag">NOT CONNECTED</span></div>;
}
