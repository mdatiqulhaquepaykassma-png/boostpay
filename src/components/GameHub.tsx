import { FC } from 'react';
import { Brain, Dice5, Gamepad2, LockKeyhole, ShieldCheck, Sparkles } from 'lucide-react';

const BOOSTPAY_GAMES = [
  {
    name: 'Ludo',
    label: 'MATCH GAME',
    description: 'Turn-based dice and board matches.',
    icon: Dice5,
    color: 'text-violet-300',
    border: 'border-violet-500/20',
    glow: 'bg-violet-500/10',
  },
  {
    name: 'Spin',
    label: 'PRIZE WHEEL',
    description: 'A wheel game with published outcomes and transparent odds.',
    icon: Sparkles,
    color: 'text-amber-300',
    border: 'border-amber-500/20',
    glow: 'bg-amber-500/10',
  },
  {
    name: 'Quiz',
    label: 'TRIVIA',
    description: 'Timed questions and leaderboard scoring.',
    icon: Brain,
    color: 'text-sky-300',
    border: 'border-sky-500/20',
    glow: 'bg-sky-500/10',
  },
];

// Fixed game IDs and virtual-sports formats found under /opt/kheloobet/app/core/
// games.py, games2.py, crash.py, and virtual.py. These are catalog entries only:
// no Kheloobet code, wallet API, or runtime is loaded by BoostPay.
const VPS_GAMES = [
  { name: 'Crash', category: 'CRASH' },
  { name: 'Chicken', category: 'INSTANT' },
  { name: 'Mines', category: 'INSTANT' },
  { name: 'Plinko', category: 'INSTANT' },
  { name: 'Dice', category: 'INSTANT' },
  { name: 'Fruit Tower', category: 'INSTANT' },
  { name: 'Thimbles', category: 'INSTANT' },
  { name: 'Crystal', category: 'INSTANT' },
  { name: 'Roulette', category: 'TABLE' },
  { name: 'Lucky Gems', category: 'INSTANT' },
  { name: 'Ace Cascade', category: 'SLOTS' },
  { name: 'Golden Temple', category: 'SLOTS' },
  { name: 'Fruit 777', category: 'SLOTS' },
  { name: 'Money Wheel', category: 'TABLE' },
  { name: 'Blackjack', category: 'TABLE' },
  { name: 'Baccarat', category: 'TABLE' },
  { name: 'Dragon Tiger', category: 'TABLE' },
  { name: 'Andar Bahar', category: 'TABLE' },
  { name: 'Hi-Lo', category: 'INSTANT' },
  { name: 'Keno', category: 'INSTANT' },
  { name: 'Fishing', category: 'INSTANT' },
  { name: 'Penalty', category: 'INSTANT' },
  { name: 'Ace Cascade Gold', category: 'SLOTS' },
  { name: 'Knockout', category: 'INSTANT' },
  { name: 'Football 4 min', category: 'LEGACY' },
  { name: 'Football 5 min', category: 'LEGACY' },
  { name: 'Football 10 min', category: 'VIRTUAL' },
  { name: 'Football 30 min', category: 'VIRTUAL' },
  { name: 'Cricket 3 overs', category: 'LEGACY' },
  { name: 'Cricket 5 overs', category: 'VIRTUAL' },
  { name: 'Cricket 10 overs', category: 'VIRTUAL' },
  { name: 'Basketball 5 min', category: 'VIRTUAL' },
  { name: 'Horse Racing 1200 m', category: 'VIRTUAL' },
  { name: 'Greyhounds 480 m', category: 'VIRTUAL' },
  { name: 'Speedway 5 laps', category: 'VIRTUAL' },
  { name: 'Penalty Shootout', category: 'VIRTUAL' },
] as const;

// The VPS also has dynamic integrations, rather than a finite local list of
// titles. They are shown as separate locked categories, not as live games.
const VPS_MODULES = [
  { name: 'Live Provider Games', description: 'Dynamic external-provider lobby; titles require a licensed provider integration.' },
  { name: 'Sportsbook / Odds Feed', description: 'External sports and odds module; not connected to BoostPay.' },
];

/** Game landing page. Every title remains unavailable until its own review and integration. */
export const GameHub: FC = () => (
  <section className="mx-auto w-full max-w-md space-y-4 px-4 py-4 pb-6">
    <header className="rounded-3xl border border-zinc-800 bg-gradient-to-br from-zinc-900 via-zinc-950 to-amber-950/30 p-5 shadow-xl shadow-black/20">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-amber-400/20 bg-amber-400/10 text-amber-300">
          <Gamepad2 className="h-5 w-5" />
        </div>
        <span className="rounded-full border border-zinc-700 bg-zinc-950/70 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.15em] text-zinc-400">
          {BOOSTPAY_GAMES.length + VPS_GAMES.length} named titles
        </span>
      </div>
      <h1 className="text-xl font-black tracking-tight text-white">Game Hub</h1>
      <p className="mt-1 text-xs leading-relaxed text-zinc-400">
        {BOOSTPAY_GAMES.length} BoostPay titles and {VPS_GAMES.length} named VPS game entries. All are listed for discovery only; none is currently playable here.
      </p>
    </header>

    <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] p-4">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-300">
          <ShieldCheck className="h-4 w-4" />
        </div>
        <div>
          <h2 className="text-xs font-bold text-emerald-200">Draft payout ceiling only</h2>
          <p className="mt-1.5 text-[10px] leading-relaxed text-zinc-400">
            The existing 80% proposal is not an active rule for these titles and is not a profit guarantee. Each game needs its own approved rules and server-side review before any launch.
          </p>
        </div>
      </div>
    </div>

    <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/20 bg-amber-500/[0.06] px-3.5 py-3">
      <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
      <p className="text-[10px] leading-relaxed text-zinc-300">
        <b className="text-emerald-200">Free Play</b> is listed but not playable until the game engine is integrated. <b className="text-amber-200">Real Money is locked</b>; paid play, wallet debits, and prizes remain disabled. The VPS entries do not connect to the separate Kheloobet runtime or wallet.
      </p>
    </div>

    <section className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-xs font-black uppercase tracking-[0.12em] text-zinc-300">BoostPay games</h2>
        <span className="text-[9px] text-zinc-600">OFF · coming soon</span>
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
            <ModeOptions />
          </article>
        );
      })}
    </section>

    <section className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-xs font-black uppercase tracking-[0.12em] text-zinc-300">Named VPS games</h2>
        <span className="text-[9px] text-zinc-600">{VPS_GAMES.length} entries · OFF</span>
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        {VPS_GAMES.map((game) => (
          <article key={game.name} className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/15 bg-amber-500/[0.07] text-amber-300">
                <Gamepad2 className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h3 className="truncate text-[11px] font-bold text-zinc-100">{game.name}</h3>
                <span className="text-[8px] font-bold uppercase tracking-[0.12em] text-zinc-600">{game.category}</span>
              </div>
            </div>
            <ModeOptions compact />
          </article>
        ))}
      </div>
    </section>

    <section className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-xs font-black uppercase tracking-[0.12em] text-zinc-300">Other VPS game modules</h2>
        <span className="text-[9px] text-zinc-600">Integration pending</span>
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
            <ModeOptions compact />
          </article>
        ))}
      </div>
    </section>

    <p className="px-1 text-center text-[9px] leading-relaxed text-zinc-600">
      These are catalog placeholders, not playable game integrations. No Kheloobet wallet, payout, bet, or session API has been connected to BoostPay.
    </p>
  </section>
);

function ModeOptions({ compact = false }: { compact?: boolean }) {
  const size = compact ? 'p-2 text-[8px]' : 'p-2.5 text-[10px]';
  return (
    <div className={`mt-3 grid grid-cols-2 ${compact ? 'gap-1.5' : 'gap-2'}`} role="group" aria-label="Game modes">
      <button
        type="button"
        disabled
        title="Free Play is not playable until this game's runtime is integrated into BoostPay."
        className={`flex min-w-0 flex-col items-start gap-1 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] text-left font-bold text-emerald-200 disabled:cursor-not-allowed ${size}`}
      >
        <span>Free Play</span>
        <span className="font-medium text-emerald-200/60">Not playable yet</span>
      </button>
      <button
        type="button"
        disabled
        title="Real Money is locked until rules, legal approval, and server-authoritative wallet and game safeguards are in place."
        className={`flex min-w-0 flex-col items-start gap-1 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] text-left font-bold text-amber-200 disabled:cursor-not-allowed ${size}`}
      >
        <span className="flex items-center gap-1"><LockKeyhole className="h-3 w-3 shrink-0" />Real Money</span>
        <span className="font-medium text-amber-200/60">Locked</span>
      </button>
    </div>
  );
}
