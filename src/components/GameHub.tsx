import { FC } from 'react';
import { Brain, Dice5, Gamepad2, LockKeyhole, ShieldCheck, Sparkles } from 'lucide-react';

const GAMES = [
  {
    name: 'Ludo',
    label: 'MATCH GAME',
    description: 'Play a turn-based dice and board match with friends.',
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
    description: 'Answer timed questions and compare scores on the leaderboard.',
    icon: Brain,
    color: 'text-sky-300',
    border: 'border-sky-500/20',
    glow: 'bg-sky-500/10',
  },
];

/**
 * Game landing page. Paid play stays unavailable until the operator configures
 * fees, payout pools, age and jurisdiction rules on the server.
 */
export const GameHub: FC = () => (
  <section className="mx-auto w-full max-w-md space-y-4 px-4 py-4 pb-6">
    <header className="rounded-3xl border border-zinc-800 bg-gradient-to-br from-zinc-900 via-zinc-950 to-amber-950/30 p-5 shadow-xl shadow-black/20">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-amber-400/20 bg-amber-400/10 text-amber-300">
          <Gamepad2 className="h-5 w-5" />
        </div>
        <span className="rounded-full border border-zinc-700 bg-zinc-950/70 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.15em] text-zinc-400">
          3 games
        </span>
      </div>
      <h1 className="text-xl font-black tracking-tight text-white">Game Hub</h1>
      <p className="mt-1 text-xs leading-relaxed text-zinc-400">Choose a game. Paid play will unlock only after its rules and safety limits are configured.</p>
    </header>

    <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] p-4">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-300">
          <ShieldCheck className="h-4 w-4" />
        </div>
        <div>
          <h2 className="text-xs font-bold text-emerald-200">Proposed payout cap: 80% of net collections</h2>
          <p className="mt-1.5 text-[10px] leading-relaxed text-zinc-400">
            When paid play is configured, total prizes must stay within 80% of the net game collections after payment costs, taxes and refunds. The remaining 20% is a contribution margin before operating costs—not a guarantee that the whole company cannot lose money.
          </p>
        </div>
      </div>
    </div>

    <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/20 bg-amber-500/[0.06] px-3.5 py-3">
      <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
      <p className="text-[10px] leading-relaxed text-zinc-300">
        Wallet entry fees and cashable prizes are currently <b className="text-amber-200">disabled</b>. No balance will be deducted until game prices, payout rules, daily limits, minimum-age rules and approved regions are set.
      </p>
    </div>

    <div className="space-y-3">
      {GAMES.map((game) => {
        const Icon = game.icon;
        return (
          <article key={game.name} className={`rounded-2xl border ${game.border} bg-zinc-900/80 p-4`}>
            <div className="flex items-center gap-3">
              <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${game.glow} ${game.color}`}>
                <Icon className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-white">{game.name}</h2>
                  <span className={`text-[8px] font-black tracking-[0.13em] ${game.color}`}>{game.label}</span>
                </div>
                <p className="mt-1 text-[10px] leading-relaxed text-zinc-500">{game.description}</p>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-zinc-800 pt-3">
              <span className="text-[10px] text-zinc-500">Rules and paid-play setup required</span>
              <button type="button" disabled className="rounded-xl border border-zinc-700 bg-zinc-800/70 px-3 py-1.5 text-[10px] font-bold text-zinc-500 cursor-not-allowed">
                Coming soon
              </button>
            </div>
          </article>
        );
      })}
    </div>

    <p className="px-1 text-center text-[9px] leading-relaxed text-zinc-600">
      Game outcomes must be settled server-side. Entry fees, odds and prize limits will be shown before any paid game is enabled.
    </p>
  </section>
);
