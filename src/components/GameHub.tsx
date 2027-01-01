import { useState } from 'react';
import type { FC } from 'react';
import { Brain, Dice5, Gamepad2, LockKeyhole, ShieldCheck, Sparkles } from 'lucide-react';
import { FreePlayGame } from './FreePlayGame';
import { BOOSTPAY_GAME_NAMES, VPS_GAMES } from '../lib/free-play-catalog';

const BOOSTPAY_GAMES = [
  {
    name: BOOSTPAY_GAME_NAMES[0],
    label: 'MATCH GAME',
    description: 'Turn-based dice and board matches.',
    icon: Dice5,
    color: 'text-violet-300',
    border: 'border-violet-500/20',
    glow: 'bg-violet-500/10',
  },
  {
    name: BOOSTPAY_GAME_NAMES[1],
    label: 'PRIZE WHEEL',
    description: 'A local practice wheel with demo-only point results.',
    icon: Sparkles,
    color: 'text-amber-300',
    border: 'border-amber-500/20',
    glow: 'bg-amber-500/10',
  },
  {
    name: BOOSTPAY_GAME_NAMES[2],
    label: 'TRIVIA',
    description: 'Timed questions and leaderboard-style practice scoring.',
    icon: Brain,
    color: 'text-sky-300',
    border: 'border-sky-500/20',
    glow: 'bg-sky-500/10',
  },
] as const;

const VPS_MODULES = [
  { name: 'Live Provider Games', description: 'This is a dynamic external-provider lobby, not one named game. A licensed provider connection and its title inventory are required.' },
  { name: 'Sportsbook / Odds Feed', description: 'This is a live external odds module rather than a local game. No feed or sportsbook connection is configured.' },
];

/** All named catalog titles open local Free Play mini-games. Real Money stays locked. */
export const GameHub: FC = () => {
  const [selectedGame, setSelectedGame] = useState<string | null>(null);
  const [practicePoints, setPracticePoints] = useState(0);
  const onAwardPoints = (points: number) => setPracticePoints((current) => current + Math.max(0, Math.floor(points)));

  if (selectedGame) {
    return <FreePlayGame
      key={selectedGame}
      gameName={selectedGame}
      practicePoints={practicePoints}
      onAwardPoints={onAwardPoints}
      onResetPoints={() => setPracticePoints(0)}
      onBack={() => setSelectedGame(null)}
    />;
  }

  return (
    <section className="mx-auto w-full max-w-md space-y-4 px-4 py-4 pb-6">
      <header className="rounded-3xl border border-zinc-800 bg-gradient-to-br from-zinc-900 via-zinc-950 to-emerald-950/20 p-5 shadow-xl shadow-black/20">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-400/20 bg-emerald-400/10 text-emerald-300">
            <Gamepad2 className="h-5 w-5" />
          </div>
          <span className="rounded-full border border-zinc-700 bg-zinc-950/70 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.15em] text-zinc-400">
            {BOOSTPAY_GAMES.length + VPS_GAMES.length} playable demos
          </span>
        </div>
        <h1 className="text-xl font-black tracking-tight text-white">Game Hub</h1>
        <p className="mt-1 text-xs leading-relaxed text-zinc-400">
          Open any of the {BOOSTPAY_GAMES.length} BoostPay titles or {VPS_GAMES.length} named VPS titles in Free Play. These are local mini-game versions, not the original Kheloobet production runtime.
        </p>
      </header>

      <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] px-3.5 py-3">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
        <p className="text-[10px] leading-relaxed text-zinc-300">
          Free Play uses local <b className="text-emerald-200">practice points only</b>—no stake, cash value, prizes, transfers, or connection to your BoostPay wallet. <b className="text-amber-200">Real Money remains locked.</b>
        </p>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-black uppercase tracking-[0.12em] text-zinc-300">BoostPay games</h2>
          <span className="text-[9px] text-emerald-300/70">{BOOSTPAY_GAMES.length} · FREE PLAY</span>
        </div>
        {BOOSTPAY_GAMES.map((game) => {
          const Icon = game.icon;
          return (
            <article key={game.name} className={`rounded-2xl border ${game.border} bg-zinc-900/80 p-4`}>
              <div className="flex items-center gap-3">
                <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${game.glow} ${game.color}`}>
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-white">{game.name}</h3>
                    <span className={`text-[8px] font-black tracking-[0.13em] ${game.color}`}>{game.label}</span>
                  </div>
                  <p className="mt-1 text-[10px] leading-relaxed text-zinc-500">{game.description}</p>
                </div>
              </div>
              <ModeOptions onFreePlay={() => setSelectedGame(game.name)} />
            </article>
          );
        })}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-black uppercase tracking-[0.12em] text-zinc-300">Named VPS games</h2>
          <span className="text-[9px] text-emerald-300/70">{VPS_GAMES.length} · FREE PLAY</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {VPS_GAMES.map((game) => (
            <article key={game.name} className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/15 bg-emerald-500/[0.07] text-emerald-300">
                  <Gamepad2 className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="truncate text-[11px] font-bold text-zinc-100">{game.name}</h3>
                  <span className="text-[8px] font-bold uppercase tracking-[0.12em] text-zinc-600">{game.category}</span>
                </div>
              </div>
              <ModeOptions compact onFreePlay={() => setSelectedGame(game.name)} />
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-black uppercase tracking-[0.12em] text-zinc-300">External modules</h2>
          <span className="text-[9px] text-zinc-600">Integration required</span>
        </div>
        <div className="space-y-2.5">
          {VPS_MODULES.map((module) => (
            <article key={module.name} className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3.5">
              <div className="flex items-start gap-2.5">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-zinc-800 text-zinc-400">
                  <Gamepad2 className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-[11px] font-bold text-zinc-100">{module.name}</h3>
                  <p className="mt-1 text-[9px] leading-relaxed text-zinc-500">{module.description}</p>
                </div>
                <span className="shrink-0 rounded-full border border-zinc-700 px-1.5 py-0.5 text-[7px] font-black uppercase tracking-[0.1em] text-zinc-500">OFF</span>
              </div>
            </article>
          ))}
        </div>
      </section>

      <p className="px-1 text-center text-[9px] leading-relaxed text-zinc-600">
        Demo outcomes run in the browser and are not suitable for real-money play. No Kheloobet wallet, provider, sportsbook, payout, bet, or session API is connected.
      </p>
    </section>
  );
};

function ModeOptions({ compact = false, onFreePlay }: { compact?: boolean; onFreePlay: () => void }) {
  const size = compact ? 'p-2 text-[8px]' : 'p-2.5 text-[10px]';
  return (
    <div className={`mt-3 grid grid-cols-2 ${compact ? 'gap-1.5' : 'gap-2'}`} role="group" aria-label="Game modes">
      <button
        type="button"
        onClick={onFreePlay}
        title="Open this title's local Free Play mini-game."
        className={`flex min-w-0 flex-col items-start gap-1 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.08] text-left font-bold text-emerald-200 transition hover:border-emerald-400/60 hover:bg-emerald-500/[0.15] ${size}`}
      >
        <span>Free Play</span>
        <span className="font-medium text-emerald-200/70">Play now →</span>
      </button>
      <button
        type="button"
        disabled
        title="Real Money is locked. This local demo has no wallet, payout, or paid-play connection."
        className={`flex min-w-0 flex-col items-start gap-1 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] text-left font-bold text-amber-200 disabled:cursor-not-allowed ${size}`}
      >
        <span className="flex items-center gap-1"><LockKeyhole className="h-3 w-3 shrink-0" />Real Money</span>
        <span className="font-medium text-amber-200/60">Locked</span>
      </button>
    </div>
  );
}
