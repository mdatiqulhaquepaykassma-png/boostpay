import { useEffect, useRef, useState } from 'react';
import type { FC, ReactNode } from 'react';
import { ArrowLeft, LoaderCircle, LockKeyhole, RotateCcw, ShieldCheck, Trophy } from 'lucide-react';
import { BoostPayStore } from '../services/store';
import type { FreePlayAction, PublicFreePlaySession } from '../lib/free-play-types';

const panel = 'rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4';
const primary = 'rounded-xl bg-emerald-400 px-4 py-2.5 text-xs font-black text-zinc-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40';
const secondary = 'rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs font-bold text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40';
const choiceSelected = 'border-emerald-400 bg-emerald-400/15 text-emerald-100';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || 'Game service request failed.');
  return body as T;
}
function actionKey() {
  const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  return `act_${id}`;
}
function Btn({ children, onClick, disabled = false, className = '' }: { children: ReactNode; onClick: () => void; disabled?: boolean; className?: string }) {
  return <button type="button" onClick={onClick} disabled={disabled} className={`${primary} ${className}`}>{children}</button>;
}
function Choice({ children, onClick, selected = false, disabled = false }: { children: ReactNode; onClick: () => void; selected?: boolean; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} className={`${secondary} ${selected ? choiceSelected : ''}`}>{children}</button>;
}
function Instruction({ children }: { children: ReactNode }) { return <p className="text-[11px] leading-relaxed text-zinc-400">{children}</p>; }
function BigResult({ children }: { children: ReactNode }) { return <div className="my-4 rounded-2xl border border-zinc-800 bg-zinc-950 p-4 text-center text-2xl font-black text-white">{children}</div>; }
function Progress({ label, value, max, icon }: { label: string; value: number; max: number; icon: string }) {
  const percent = Math.min(100, Math.round((value / max) * 100));
  return <div><div className="mb-1 flex justify-between text-[9px] text-zinc-400"><span>{label}</span><span>{value}/{max}</span></div><div className="relative h-3 overflow-hidden rounded-full bg-zinc-800"><div className="h-full rounded-full bg-emerald-400/60 transition-all" style={{ width: `${percent}%` }} /><span className="absolute -top-1 text-sm" style={{ left: `calc(${Math.min(94, percent * .94)}% - 4px)` }}>{icon}</span></div></div>;
}

export const FreePlayGame: FC<{ gameName: string; onBack: () => void }> = ({ gameName, onBack }) => {
  const [session, setSession] = useState<PublicFreePlaySession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const sessionIdRef = useRef<string | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    let active = true;
    setSession(null); setError(''); sessionIdRef.current = null;
    requestJson<{ session: PublicFreePlaySession }>('/api/freeplay/sessions', {
      method: 'POST',
      headers: BoostPayStore.authHeaders(),
      body: JSON.stringify({ gameName }),
    }).then((result) => {
      if (!active) {
        void fetch(`/api/freeplay/sessions/${encodeURIComponent(result.session.id)}`, { method: 'DELETE', headers: BoostPayStore.authHeaders(), keepalive: true }).catch(() => {});
        return;
      }
      sessionIdRef.current = result.session.id;
      setSession(result.session);
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Could not start Free Play.');
    });
    return () => {
      active = false;
      const id = sessionIdRef.current;
      sessionIdRef.current = null;
      if (id) void fetch(`/api/freeplay/sessions/${encodeURIComponent(id)}`, { method: 'DELETE', headers: BoostPayStore.authHeaders(), keepalive: true }).catch(() => {});
    };
  }, [gameName, retry]);

  const dispatch = async (action: FreePlayAction) => {
    if (!session || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      const result = await requestJson<{ session: PublicFreePlaySession }>(`/api/freeplay/sessions/${encodeURIComponent(session.id)}/actions`, {
        method: 'POST',
        headers: BoostPayStore.authHeaders(),
        body: JSON.stringify({ ...action, actionId: actionKey() }),
      });
      if (sessionIdRef.current === session.id) setSession(result.session);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Game action failed.');
    } finally { busyRef.current = false; setBusy(false); }
  };
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  const state = (session?.state ?? {}) as Record<string, any>;
  const shouldPoll = !!session && ((session.kind === 'crash' && !!state.running) || (session.kind === 'quiz' && !state.answered));
  useEffect(() => {
    if (!session || !shouldPoll) return undefined;
    const id = session.id;
    const timer = window.setInterval(async () => {
      if (busyRef.current) return;
      try {
        const result = await requestJson<{ session: PublicFreePlaySession }>(`/api/freeplay/sessions/${encodeURIComponent(id)}`, { headers: BoostPayStore.authHeaders() });
        if (sessionIdRef.current === id) setSession(result.session);
      } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not refresh game state.'); }
    }, session.kind === 'crash' ? 750 : 900);
    return () => window.clearInterval(timer);
  }, [session?.id, session?.kind, shouldPoll]);

  useEffect(() => {
    if (!session || session.kind !== 'memory' || !state.mismatchPending) return undefined;
    const id = session.id;
    const timer = window.setTimeout(() => { void dispatchRef.current({ type: 'hide' }); }, 750);
    return () => { window.clearTimeout(timer); void id; };
  }, [session?.id, session?.kind, state.mismatchPending]);

  const send = (type: string, extra: Record<string, unknown> = {}) => dispatch({ type, ...extra });
  const gameFinished = session?.status === 'finished';

  return (
    <section className="mx-auto w-full max-w-md space-y-3 px-4 py-4 pb-6">
      <header className="rounded-3xl border border-emerald-500/20 bg-gradient-to-br from-zinc-900 via-zinc-950 to-emerald-950/30 p-4 shadow-xl shadow-black/20">
        <button type="button" onClick={onBack} className="mb-4 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[10px] font-bold text-zinc-400 hover:bg-white/5 hover:text-white"><ArrowLeft className="h-3.5 w-3.5" /> Back to games</button>
        <div className="flex items-start justify-between gap-3">
          <div><div className="mb-1 flex items-center gap-1.5 text-[9px] font-black uppercase tracking-[0.16em] text-emerald-300"><ShieldCheck className="h-3 w-3" /> Server Free Play</div><h1 className="text-xl font-black tracking-tight text-white">{gameName}</h1></div>
          <div className="rounded-2xl border border-amber-400/20 bg-amber-400/[0.07] px-3 py-2 text-right"><div className="flex items-center justify-end gap-1 text-[8px] font-bold uppercase tracking-wider text-amber-200/70"><Trophy className="h-3 w-3" /> Practice</div><div className="mt-0.5 text-lg font-black tabular-nums text-amber-200">{session?.score ?? '—'}</div><div className="text-[8px] text-zinc-500">points</div></div>
        </div>
        <p className="mt-3 text-[10px] leading-relaxed text-zinc-400">Server-run game logic. Practice points have no cash value and cannot be transferred, redeemed, or sent to your wallet. Real Money mode is locked.</p>
      </header>

      {!session && !error && <div className={`${panel} flex items-center justify-center gap-2 py-8 text-xs text-zinc-400`}><LoaderCircle className="h-4 w-4 animate-spin" /> Starting game engine…</div>}
      {error && <div role="alert" className="rounded-2xl border border-red-500/25 bg-red-500/[0.06] p-3 text-[11px] text-red-200"><p>{error}</p><button type="button" onClick={() => setRetry((n) => n + 1)} className="mt-2 rounded-lg bg-zinc-800 px-3 py-1.5 font-bold text-white">Try again</button></div>}
      {session && <EngineScreen session={session} state={state} busy={busy} onAction={dispatch} />}
      {gameFinished && session && <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] p-3 text-center"><p className="mb-2 text-[10px] text-emerald-100">Round complete · practice score {session.score}</p><button type="button" onClick={() => { void send('reset'); }} disabled={busy} className={secondary}><RotateCcw className="mr-1 inline h-3 w-3" />New round</button></div>}
      {error && session && <p className="text-center text-[10px] text-red-300">{error}</p>}
      <div className="flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/15 bg-amber-500/[0.04] px-3 py-2 text-[9px] font-bold text-amber-200"><LockKeyhole className="h-3 w-3" /> Real Money · Locked</div>
    </section>
  );
};

function EngineScreen({ session, state, busy, onAction }: { session: PublicFreePlaySession; state: Record<string, any>; busy: boolean; onAction: (action: FreePlayAction) => Promise<void> }) {
  const act = (type: string, extra: Record<string, unknown> = {}) => { void onAction({ type, ...extra }); };
  const gameFinished = session.status === 'finished';
  const locked = busy || gameFinished;
  const actions = (buttons: ReactNode) => <div className="mt-3 flex flex-wrap justify-center gap-2">{buttons}</div>;
  switch (session.kind) {
    case 'ludo': return <div className={panel}><Instruction>Roll a die, bring four tokens around the board, and get them home before the computer. Captures send an opponent token back to base.</Instruction><div className="my-4 space-y-3">{(state.player ?? []).map((n: number, i: number) => <Progress key={`p-${i}`} label={`Your token ${i + 1}`} value={Math.max(0, n)} max={56} icon="🔴" />)}{(state.cpu ?? []).map((n: number, i: number) => <Progress key={`c-${i}`} label={`Computer ${i + 1}`} value={Math.max(0, n)} max={56} icon="🔵" />)}</div><BigResult>{state.lastRoll ? `🎲 ${state.lastRoll}` : '🎲'}</BigResult><p className="text-center text-[10px] text-zinc-300">{session.message}</p>{state.awaitingToken ? actions((state.availableTokens ?? []).map((i: number) => <Choice key={i} onClick={() => act('choose-token', { index: i })} disabled={busy}>Move token {i + 1}</Choice>)) : actions(<Btn onClick={() => act('roll')} disabled={locked}>Roll die</Btn>)}</div>;
    case 'wheel': return <div className={panel}><Instruction>{session.gameName === 'Money Wheel' ? 'Spin the weighted 54-style practice wheel.' : 'Spin the wheel for a server-selected practice result.'} No stake or prize is involved.</Instruction><div className="my-5 flex flex-wrap justify-center gap-2">{['0', '+1', '+2', '+5', '+10', '+25'].map((x) => <span key={x} className="rounded-xl border border-amber-500/20 bg-amber-500/[0.07] px-3 py-2 text-[10px] font-black text-amber-100">{x}</span>)}</div><BigResult>{state.lastResult ?? 'Ready'}</BigResult><p className="text-center text-[10px] text-zinc-400">Spins: {state.spins ?? 0} · {session.message}</p>{actions(<Btn onClick={() => act('spin')} disabled={locked}>Spin</Btn>)}</div>;
    case 'quiz': return <div className={panel}><Instruction>Answer within 15 seconds. Each question and the timer are checked by the server.</Instruction><div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-950 p-3"><div className="flex justify-between text-[9px] font-bold uppercase text-sky-300"><span>Question {(state.index ?? 0) + 1}/{state.total ?? 8} · Correct {state.correct ?? 0}</span><span>{state.answered ? 'Done' : `${state.secondsLeft ?? 15}s`}</span></div><h2 className="mt-2 text-sm font-bold text-white">{state.question ?? 'Loading question…'}</h2></div>{!state.answered ? <div className="mt-3 grid grid-cols-2 gap-2">{(state.options ?? []).map((option: string) => <Choice key={option} onClick={() => act('answer', { answer: option })} disabled={busy}>{option}</Choice>)}</div> : <div className="mt-3 text-center text-[10px] text-zinc-300">{session.message}{actions(<Btn onClick={() => act('next')} disabled={busy}>Next question</Btn>)}</div>}</div>;
    case 'crash': return <div className={`${panel} text-center`}><Instruction>Multiplier rises on the server. Cash out before the hidden crash point; no real stake is involved.</Instruction><div className="my-5 rounded-2xl border border-emerald-500/25 bg-zinc-950 p-6"><div className="text-5xl font-black tabular-nums text-emerald-300">{Number(state.multiplier ?? 1).toFixed(2)}×</div><div className="mt-2 text-[9px] uppercase text-zinc-500">{state.running ? 'Round live' : 'Free-play crash'}</div></div><p className="mb-3 text-[10px] text-zinc-300">{session.message}</p>{actions(state.running ? <Btn onClick={() => act('cashout')} disabled={busy}>Cash out</Btn> : <Btn onClick={() => act('start')} disabled={locked}>Start round</Btn>)}</div>;
    case 'chicken':
    case 'tower': { const chicken = session.kind === 'chicken'; const count = state.choices ?? 5; return <div className={panel}><Instruction>{chicken ? 'Cross up to ten rows. Each row is checked for a hidden hazard.' : 'Climb ten floors; three of five fruits are safe on each floor.'}</Instruction><div className="my-3 rounded-xl bg-zinc-950 px-3 py-2 text-center text-[10px] text-zinc-400">{chicken ? 'Rows' : 'Floors'} <b className="ml-1 text-emerald-200">{state.step ?? 0}/{state.maxSteps ?? 10}</b></div><div className={`grid ${chicken ? 'grid-cols-5' : 'grid-cols-5'} gap-1.5`}>{Array.from({ length: count }, (_, i) => <Choice key={i} onClick={() => act('choose', { index: i })} disabled={locked}>{chicken ? `Lane ${i + 1}` : ['🍎', '🍇', '🍊', '🍋', '🍒'][i]}</Choice>)}</div><p className="my-3 min-h-5 text-center text-[10px] text-zinc-300">{session.message}</p>{actions(<Btn onClick={() => act('bank')} disabled={busy || gameFinished || state.done || (state.step ?? 0) < 1}>Bank points</Btn>)}</div>; }
    case 'mines': return <div className={panel}><Instruction>Reveal safe cells on the 5×5 board. The server hides mine locations until the round ends.</Instruction><p className="my-3 text-center text-[10px] text-zinc-400">Safe picks: {state.safeCount ?? 0}</p><div className="mx-auto grid max-w-[280px] grid-cols-5 gap-1.5">{Array.from({ length: (state.size ?? 5) ** 2 }, (_, i) => { const r = (state.revealed ?? []).find((x: any) => x.index === i); const hazard = !!state.hazards?.includes(i) || !!(r && !r.safe); const shown = !!r || (gameFinished && hazard); return <button key={i} type="button" aria-label={`Tile ${i + 1}`} disabled={locked || shown} onClick={() => act('pick', { index: i })} className={`aspect-square rounded-lg border text-lg ${shown ? hazard ? 'border-red-500/30 bg-red-500/20' : 'border-emerald-500/30 bg-emerald-500/15' : 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700'}`}>{shown ? hazard ? '💥' : '💎' : '·'}</button>; })}</div><p className="my-3 text-center text-[10px] text-zinc-300">{session.message}</p>{actions(<Btn onClick={() => act('bank')} disabled={busy || gameFinished || state.done || (state.safeCount ?? 0) < 1}>Bank points</Btn>)}</div>;
    case 'crystal': { const last = state.last; const grid = last?.grid as number[][] | undefined; const colors = ['🔴', '🔵', '🟢', '🟣', '🟡', '💎', '🪙']; return <div className={panel}><Instruction>Spin the server-generated 7×7 crystal board. Connected groups of five or more clear and cascade.</Instruction>{grid ? <div className="mx-auto my-4 grid max-w-[280px] grid-cols-7 gap-0.5">{grid.flat().map((x, i) => <span key={i} className="flex aspect-square items-center justify-center rounded bg-zinc-950 text-[13px]">{colors[x] ?? '·'}</span>)}</div> : <BigResult>7 × 7 💎</BigResult>}<p className="text-center text-[10px] text-zinc-300">Spins: {state.spins ?? 0} · Clusters: {last?.steps?.length ?? 0} · {session.message}</p>{actions(<Btn onClick={() => act('spin')} disabled={locked}>Spin crystals</Btn>)}</div>; }
    case 'plinko': return <div className={panel}><Instruction>Drop a ball through twelve rows of pegs. The server determines the path and bucket.</Instruction><div className="my-4 space-y-1 text-center">{Array.from({ length: 12 }, (_, row) => <div key={row} className="flex justify-center gap-1 text-[8px] text-amber-200">{Array.from({ length: row + 1 }, (_, i) => <span key={i}>◆</span>)}</div>)}</div>{state.lastPath && <p className="mb-2 text-center text-xs tracking-[0.2em] text-amber-200">{state.lastPath.map((x: number) => x ? '↘' : '↙').join('')}</p>}<p className="mb-3 text-center text-[10px] text-zinc-300">{state.bucket === null ? session.message : `Bucket ${state.bucket + 1} · ${session.message}`}</p>{actions(<Btn onClick={() => act('drop')} disabled={locked}>Drop ball</Btn>)}</div>;
    case 'dice': return <div className={panel}><Instruction>Choose Under 7, 7, or Over 7. The server rolls two dice and checks the result.</Instruction><div className="my-3 flex justify-center gap-2">{[['under', 'Under 7'], ['seven', '7'], ['over', 'Over 7']].map(([value, label]) => <Choice key={value} selected={state.guess === value} onClick={() => act('guess', { value })} disabled={busy}>{label}</Choice>)}</div><BigResult>{state.dice ? `${state.dice[0]} + ${state.dice[1]} = ${state.total}` : '🎲 🎲'}</BigResult><p className="text-center text-[10px] text-zinc-300">{session.message}</p>{actions(<Btn onClick={() => act('roll')} disabled={locked}>Roll dice</Btn>)}</div>;
    case 'thimbles': return <div className={panel}><Instruction>Pick one of three cups. The ball position is hidden on the server until your choice.</Instruction><div className="my-5 grid grid-cols-3 gap-2">{['A', 'B', 'C'].map((label, i) => <Choice key={label} onClick={() => act('choose', { index: i })} disabled={locked}><span className="text-2xl">{state.chosen === i && state.found === i ? '⚽' : '🥤'}</span><span className="mt-1 block text-[9px]">Cup {label}</span></Choice>)}</div><p className="mb-3 text-center text-[10px] text-zinc-300">{session.message}</p>{actions(<Btn onClick={() => act('shuffle')} disabled={busy}>Shuffle cups</Btn>)}</div>;
    case 'roulette': return <div className={panel}><Instruction>Choose a color and spin the server-run European roulette wheel (0–36).</Instruction><div className="my-3 flex justify-center gap-2">{['red', 'black', 'green'].map((color) => <Choice key={color} selected={state.guess === color} onClick={() => act('guess', { value: color })} disabled={busy}>{color[0]!.toUpperCase() + color.slice(1)}</Choice>)}</div><BigResult>{state.number === null ? '🎡' : `${state.number} · ${state.color}`}</BigResult><p className="text-center text-[10px] text-zinc-300">{session.message}</p>{actions(<Btn onClick={() => act('spin')} disabled={locked}>Spin wheel</Btn>)}</div>;
    case 'memory': return <div className={panel}><Instruction>Match six pairs. The server stores the board and only reveals tiles after you flip them.</Instruction><div className="my-3 flex justify-between text-[10px] text-zinc-400"><span>Moves {state.moves ?? 0}</span><span>Pairs {(state.matched?.length ?? 0) / 2}/6</span></div><div className="grid grid-cols-4 gap-2">{(state.board ?? Array(12).fill(null)).map((symbol: string | null, i: number) => <button key={i} type="button" disabled={locked || !!symbol || !!state.mismatchPending} onClick={() => act('flip', { index: i })} className={`aspect-square rounded-xl border text-2xl ${symbol ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-zinc-700 bg-zinc-950'}`}>{symbol ?? '❔'}</button>)}</div><p className="my-3 text-center text-[10px] text-zinc-300">{session.message}</p></div>;
    case 'slots':
    case 'knockout': { const grid = state.grid as string[][] | null; return <div className={panel}><Instruction>{session.gameName} server-run reels. Winning lines, cascades, and bonus triggers are determined by the game engine.</Instruction>{grid ? <div className="my-4 space-y-1">{grid.map((row, i) => <div key={i} className="flex justify-center gap-1">{row.map((symbol, j) => <span key={j} className="flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-950 text-sm font-black text-amber-100">{symbol}</span>)}</div>)}</div> : <BigResult>🎰</BigResult>}<p className="text-center text-[10px] text-zinc-300">{state.wins?.length ?? 0} winning lines · {state.cascades ?? 0} cascades · {session.message}</p>{actions(<Btn onClick={() => act('spin')} disabled={locked}>Spin reels</Btn>)}</div>; }
    case 'blackjack': return <div className={panel}><Instruction>Six-deck Blackjack. Dealer stands on 17. Hit, stand, or double on your first two cards.</Instruction><div className="mt-4 grid grid-cols-2 gap-2"><CardBox label="Dealer" cards={state.dealer ?? []} total={state.dealerTotal} /><CardBox label="You" cards={state.player ?? []} total={state.playerTotal} /></div><p className="my-3 text-center text-[10px] text-zinc-300">{session.message}</p>{actions(session.status === 'playing' ? <><Btn onClick={() => act('hit')} disabled={busy}>Hit</Btn><Choice onClick={() => act('stand')} disabled={busy}>Stand</Choice><Choice onClick={() => act('double')} disabled={busy || (state.player?.length ?? 0) !== 2}>Double</Choice></> : <Btn onClick={() => act('deal')} disabled={locked}>Deal hand</Btn>)}</div>;
    case 'baccarat': return <div className={panel}><Instruction>Predict Player, Banker, or Tie. The server applies standard baccarat third-card rules.</Instruction><div className="my-3 flex justify-center gap-2">{['Player', 'Banker', 'Tie'].map((x) => <Choice key={x} selected={state.prediction === x} onClick={() => act('pick', { value: x })} disabled={busy}>{x}</Choice>)}</div><div className="grid grid-cols-2 gap-2"><CardBox label="Player" cards={state.player ?? []} total={state.playerTotal} /><CardBox label="Banker" cards={state.banker ?? []} total={state.bankerTotal} /></div><p className="my-3 text-center text-[10px] text-zinc-300">{session.message}</p>{actions(<Btn onClick={() => act('deal')} disabled={locked}>Deal hand</Btn>)}</div>;
    case 'dragon-tiger': return <div className={panel}><Instruction>Choose Dragon, Tiger, or Tie. Two cards are drawn from an eight-deck shoe.</Instruction><div className="my-3 flex justify-center gap-2">{['Dragon', 'Tiger', 'Tie'].map((x) => <Choice key={x} selected={state.prediction === x} onClick={() => act('pick', { value: x })} disabled={busy}>{x}</Choice>)}</div><div className="my-4 grid grid-cols-2 gap-3 text-center"><CardBox label="Dragon" cards={state.dragon ? [state.dragon] : []} /><CardBox label="Tiger" cards={state.tiger ? [state.tiger] : []} /></div><p className="text-center text-[10px] text-zinc-300">{session.message}</p>{actions(<Btn onClick={() => act('draw')} disabled={locked}>Draw cards</Btn>)}</div>;
    case 'andar-bahar': return <div className={panel}><Instruction>Pick Andar or Bahar. A shuffled deck is dealt until the joker's rank appears.</Instruction><div className="my-3 flex justify-center gap-2">{['Andar', 'Bahar'].map((x) => <Choice key={x} selected={state.prediction === x} onClick={() => act('pick', { value: x })} disabled={busy}>{x}</Choice>)}</div><BigResult>Joker {state.joker ?? '—'}</BigResult><p className="text-center text-[10px] text-zinc-400">Cards dealt: {state.count ?? 0} · {state.shown?.join(' ')}</p><p className="my-2 text-center text-[10px] text-zinc-300">{session.message}</p>{actions(<Btn onClick={() => act('deal')} disabled={locked}>Deal round</Btn>)}</div>;
    case 'hilo': return <div className={panel}><Instruction>Predict higher or lower. The server draws the next card and tracks your streak.</Instruction><BigResult>{rankLabel(state.rank)}</BigResult><p className="mb-3 text-center text-[10px] text-zinc-400">Streak {state.streak ?? 0}</p>{actions(state.done || gameFinished ? <Choice onClick={() => act('reset')} disabled={busy}>New streak</Choice> : <><Btn onClick={() => act('guess', { value: 'higher' })} disabled={busy}>Higher</Btn><Btn onClick={() => act('guess', { value: 'lower' })} disabled={busy}>Lower</Btn><Choice onClick={() => act('bank')} disabled={busy || !state.streak}>Bank streak</Choice></>)}</div>;
    case 'keno': return <div className={panel}><Instruction>Select 1–10 numbers from 1–40. The server draws ten unique numbers.</Instruction><p className="my-2 text-center text-[10px] text-zinc-400">Selected {state.picks?.length ?? 0}/10 · Hits {state.hits ?? 0}</p><div className="grid grid-cols-5 gap-1.5">{Array.from({ length: 40 }, (_, i) => i + 1).map((n) => { const chosen = state.picks?.includes(n); const drawn = state.drawn?.includes(n); return <button key={n} type="button" disabled={busy} onClick={() => act('toggle', { number: n })} className={`aspect-square rounded-lg border text-[10px] font-bold ${chosen ? 'border-amber-300 bg-amber-400 text-zinc-950' : drawn ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-100' : 'border-zinc-700 bg-zinc-950 text-zinc-400'}`}>{n}</button>; })}</div><p className="my-3 text-center text-[10px] text-zinc-300">{session.message}</p>{actions(<Btn onClick={() => act('draw')} disabled={busy || !(state.picks?.length)}>Draw numbers</Btn>)}</div>;
    case 'fishing': return <div className={panel}><Instruction>Cast up to thirty times. The server decides the fish, catch value, or crocodile hazard. Bank practice points at any time.</Instruction><BigResult>{state.lastCatch ? state.lastCatch.hazard ? '🐊' : `🐟 ${state.lastCatch.name}` : '🌊'}</BigResult><p className="text-center text-[10px] text-zinc-400">Casts {state.casts ?? 0}/30 · Catches {state.fish?.length ?? 0}</p><p className="my-2 text-center text-[10px] text-zinc-300">{session.message}</p>{actions(!state.done && !gameFinished ? <><Btn onClick={() => act('cast')} disabled={busy}>Cast line</Btn><Choice onClick={() => act('bank')} disabled={busy || !(state.fish?.length)}>Bank points</Choice></> : <Choice onClick={() => act('reset')} disabled={busy}>New fishing run</Choice>)}</div>;
    case 'penalty': return <div className={panel}><Instruction>Take ten penalty kicks. Pick one of five zones; the server chooses the keeper's zone.</Instruction><p className="my-3 rounded-xl bg-zinc-950 p-3 text-center text-[10px] text-zinc-300">Kick {Math.min((state.shots ?? 0) + 1, 10)}/10 · Goals {state.goals ?? 0}</p><div className="grid grid-cols-5 gap-1">{Array.from({ length: state.zones ?? 5 }, (_, i) => <Btn key={i} onClick={() => act('kick', { zone: i })} disabled={locked} className="px-1">Zone {i + 1}</Btn>)}</div><p className="my-3 text-center text-[10px] text-zinc-300">{session.message}</p></div>;
    case 'football': return <div className={panel}><Instruction>Predict the result of a server-simulated {session.gameName.match(/\d+ min/)?.[0] ?? 'virtual'} match. No sportsbook or live odds feed is connected.</Instruction><div className="my-3 flex justify-center gap-2">{['Home', 'Draw', 'Away'].map((x) => <Choice key={x} selected={state.prediction === x} onClick={() => act('pick', { value: x })} disabled={busy}>{x}</Choice>)}</div><BigResult>{state.scoreline ? `${state.scoreline[0]} — ${state.scoreline[1]}` : 'Home — Away'}</BigResult><p className="text-center text-[10px] text-zinc-300">{session.message}</p>{actions(<Btn onClick={() => act('simulate')} disabled={locked}>Simulate match</Btn>)}</div>;
    case 'cricket': return <div className={panel}><Instruction>Play a server-simulated batting innings. Choose each ball's shot; overs and wickets follow the selected format.</Instruction><BigResult>{state.runs ?? 0}/{state.wickets ?? 0}</BigResult><p className="mb-3 text-center text-[10px] text-zinc-400">Over {Math.floor((state.balls ?? 0) / 6)}.{(state.balls ?? 0) % 6} / {state.overs ?? 3}</p>{actions(state.done || gameFinished ? <Choice onClick={() => act('reset')} disabled={busy}>New innings</Choice> : <><Btn onClick={() => act('shot', { value: 'defend' })} disabled={busy}>Defend</Btn><Btn onClick={() => act('shot', { value: 'drive' })} disabled={busy}>Drive</Btn><Btn onClick={() => act('shot', { value: 'big-hit' })} disabled={busy}>Big hit</Btn></>)}<p className="mt-3 text-center text-[10px] text-zinc-300">{session.message}</p></div>;
    case 'basketball': return <div className={panel}><Instruction>Ten server-simulated shots. Choose a safer two-pointer or risk a three-pointer.</Instruction><BigResult>Score {state.score ?? 0}</BigResult><p className="mb-3 text-center text-[10px] text-zinc-400">Shots {state.shots ?? 0}/10</p>{actions(state.done || gameFinished ? <Choice onClick={() => act('reset')} disabled={busy}>New game</Choice> : <><Btn onClick={() => act('shoot', { value: '2pt' })} disabled={busy}>Shoot 2PT</Btn><Btn onClick={() => act('shoot', { value: '3pt' })} disabled={busy}>Shoot 3PT</Btn></>)}<p className="mt-3 text-center text-[10px] text-zinc-300">{session.message}</p></div>;
    case 'race': return <div className={panel}><Instruction>Choose a racer, then run a server-simulated {session.gameName} event.</Instruction><div className="my-3 space-y-1.5">{(state.racers ?? []).map((name: string, i: number) => <Choice key={name} selected={state.selected === i} onClick={() => act('select', { index: i })} disabled={busy}><span className="flex w-full justify-between gap-2"><span>{name}</span><span className="text-[9px]">{state.times?.[i] ? `${state.times[i]}s` : ''}</span></span></Choice>)}</div><p className="mb-3 text-center text-[10px] text-zinc-300">{session.message}</p>{actions(<Btn onClick={() => act('run')} disabled={locked}>Run race</Btn>)}</div>;
    default: return <div className={panel}><Instruction>This game engine is not available.</Instruction></div>;
  }
}

function CardBox({ label, cards, total }: { label: string; cards: Array<string | null>; total?: number | null }) {
  return <div className="rounded-xl bg-zinc-950 p-3"><div className="mb-2 flex justify-between text-[9px] font-bold uppercase text-zinc-500"><span>{label}</span><span>{total ?? ''}</span></div><div className="flex flex-wrap gap-1">{cards.map((card, i) => <span key={`${card ?? 'hidden'}-${i}`} className={`flex h-11 min-w-8 items-center justify-center rounded-md border px-1 text-[11px] font-black ${card === null ? 'border-indigo-400/30 bg-indigo-950 text-indigo-200' : String(card).includes('♥') || String(card).includes('♦') ? 'border-zinc-500 bg-zinc-100 text-red-600' : 'border-zinc-500 bg-zinc-100 text-zinc-950'}`}>{card ?? '✦'}</span>)}</div></div>;
}
function rankLabel(rank: number) { return rank === 1 ? 'A' : rank === 11 ? 'J' : rank === 12 ? 'Q' : rank === 13 ? 'K' : rank || '—'; }
