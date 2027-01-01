import { useEffect, useRef, useState } from 'react';
import type { FC, ReactNode } from 'react';
import { ArrowLeft, RotateCcw, ShieldCheck, Trophy } from 'lucide-react';
import { getFreePlayKind } from '../lib/free-play-catalog';
import type { FreePlayKind } from '../lib/free-play-catalog';

type Props = {
  gameName: string;
  practicePoints: number;
  onAwardPoints: (points: number) => void;
  onResetPoints: () => void;
  onBack: () => void;
};

const randInt = (max: number) => Math.floor(Math.random() * max);
const pick = <T,>(items: readonly T[]): T => items[randInt(items.length)];
const shuffle = <T,>(items: T[]): T[] => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = randInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};
const pickUnique = (range: number, count: number) => shuffle(Array.from({ length: range }, (_, i) => i)).slice(0, count);

const panelClass = 'rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4';
const primaryClass = 'rounded-xl bg-emerald-400 px-4 py-2.5 text-xs font-black text-zinc-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40';
const secondaryClass = 'rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs font-bold text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40';
const selectedClass = 'border-emerald-400 bg-emerald-400/15 text-emerald-100';

function ActionButton({ children, onClick, disabled = false, className = '' }: { children: ReactNode; onClick: () => void; disabled?: boolean; className?: string }) {
  return <button type="button" onClick={onClick} disabled={disabled} className={`${primaryClass} ${className}`}>{children}</button>;
}

function ChoiceButton({ children, onClick, selected = false, disabled = false }: { children: ReactNode; onClick: () => void; selected?: boolean; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} className={`${secondaryClass} ${selected ? selectedClass : ''}`}>{children}</button>;
}

function Instructions({ children }: { children: ReactNode }) {
  return <p className="text-[11px] leading-relaxed text-zinc-400">{children}</p>;
}

export const FreePlayGame: FC<Props> = ({ gameName, practicePoints, onAwardPoints, onResetPoints, onBack }) => {
  const kind = getFreePlayKind(gameName);
  return (
    <section className="mx-auto w-full max-w-md space-y-3 px-4 py-4 pb-6">
      <header className="rounded-3xl border border-emerald-500/20 bg-gradient-to-br from-zinc-900 via-zinc-950 to-emerald-950/30 p-4 shadow-xl shadow-black/20">
        <button type="button" onClick={onBack} className="mb-4 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[10px] font-bold text-zinc-400 hover:bg-white/5 hover:text-white">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to games
        </button>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="mb-1 flex items-center gap-1.5 text-[9px] font-black uppercase tracking-[0.16em] text-emerald-300"><ShieldCheck className="h-3 w-3" /> Free Play · demo only</div>
            <h1 className="text-xl font-black tracking-tight text-white">{gameName}</h1>
          </div>
          <div className="rounded-2xl border border-amber-400/20 bg-amber-400/[0.07] px-3 py-2 text-right">
            <div className="flex items-center justify-end gap-1 text-[8px] font-bold uppercase tracking-wider text-amber-200/70"><Trophy className="h-3 w-3" /> Practice</div>
            <div className="mt-0.5 text-lg font-black tabular-nums text-amber-200">{practicePoints}</div>
            <div className="text-[8px] text-zinc-500">points</div>
          </div>
        </div>
        <p className="mt-3 text-[10px] leading-relaxed text-zinc-400">A local mini-game for practice. Points have no cash value and cannot be transferred, redeemed, or sent to your wallet. Real Money mode is locked.</p>
        <button type="button" onClick={onResetPoints} className="mt-2 inline-flex items-center gap-1 text-[9px] font-bold text-zinc-500 hover:text-zinc-300"><RotateCcw className="h-3 w-3" /> Reset practice points</button>
      </header>
      {kind ? <GameRenderer kind={kind} gameName={gameName} onAwardPoints={onAwardPoints} /> : <div className={panelClass}><p className="text-xs text-zinc-300">This title is not in the local free-play catalog.</p></div>}
    </section>
  );
};

function GameRenderer({ kind, gameName, onAwardPoints }: { kind: FreePlayKind; gameName: string; onAwardPoints: (points: number) => void }) {
  switch (kind) {
    case 'ludo': return <LudoGame onAwardPoints={onAwardPoints} />;
    case 'wheel': return <WheelGame gameName={gameName} onAwardPoints={onAwardPoints} />;
    case 'quiz': return <QuizGame onAwardPoints={onAwardPoints} />;
    case 'crash': return <CrashGame onAwardPoints={onAwardPoints} />;
    case 'chicken': return <PathChoiceGame gameName={gameName} onAwardPoints={onAwardPoints} />;
    case 'mines': return <GridPickGame gameName={gameName} onAwardPoints={onAwardPoints} />;
    case 'plinko': return <PlinkoGame onAwardPoints={onAwardPoints} />;
    case 'dice': return <DiceGame onAwardPoints={onAwardPoints} />;
    case 'tower': return <PathChoiceGame gameName={gameName} onAwardPoints={onAwardPoints} />;
    case 'thimbles': return <ThimblesGame onAwardPoints={onAwardPoints} />;
    case 'crystal': return <GridPickGame gameName={gameName} onAwardPoints={onAwardPoints} />;
    case 'roulette': return <RouletteGame onAwardPoints={onAwardPoints} />;
    case 'memory': return <MemoryGame onAwardPoints={onAwardPoints} />;
    case 'slots': return <SlotsGame gameName={gameName} onAwardPoints={onAwardPoints} />;
    case 'blackjack': return <BlackjackGame onAwardPoints={onAwardPoints} />;
    case 'baccarat': return <BaccaratGame onAwardPoints={onAwardPoints} />;
    case 'dragon-tiger': return <DragonTigerGame onAwardPoints={onAwardPoints} />;
    case 'andar-bahar': return <AndarBaharGame onAwardPoints={onAwardPoints} />;
    case 'hilo': return <HiLoGame onAwardPoints={onAwardPoints} />;
    case 'keno': return <KenoGame onAwardPoints={onAwardPoints} />;
    case 'fishing': return <FishingGame onAwardPoints={onAwardPoints} />;
    case 'penalty': return <PenaltyGame gameName={gameName} onAwardPoints={onAwardPoints} />;
    case 'knockout': return <KnockoutGame onAwardPoints={onAwardPoints} />;
    case 'football': return <FootballGame gameName={gameName} onAwardPoints={onAwardPoints} />;
    case 'cricket': return <CricketGame gameName={gameName} onAwardPoints={onAwardPoints} />;
    case 'basketball': return <BasketballGame onAwardPoints={onAwardPoints} />;
    case 'race': return <RaceGame gameName={gameName} onAwardPoints={onAwardPoints} />;
    default: return <div className={panelClass}><p className="text-xs text-zinc-300">This mini-game is not available.</p></div>;
  }
}

function LudoGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const finishLine = 24;
  const [player, setPlayer] = useState(0);
  const [cpu, setCpu] = useState(0);
  const [lastRoll, setLastRoll] = useState<number | null>(null);
  const [status, setStatus] = useState('Roll the die. Race the computer token to the finish.');
  const [finished, setFinished] = useState(false);
  const roll = () => {
    if (finished) return;
    const die = randInt(6) + 1;
    const nextPlayer = player + die;
    setLastRoll(die);
    if (nextPlayer >= finishLine) {
      setPlayer(finishLine);
      setStatus('You reached home first! +25 practice points.');
      onAwardPoints(25);
      setFinished(true);
      return;
    }
    const cpuRoll = randInt(6) + 1;
    const nextCpu = cpu + cpuRoll;
    setPlayer(nextPlayer);
    if (nextCpu >= finishLine) {
      setCpu(finishLine);
      setStatus(`You rolled ${die}; the computer rolled ${cpuRoll} and finished first. Try another race.`);
      setFinished(true);
      return;
    }
    setCpu(nextCpu);
    setStatus(`You rolled ${die}; the computer rolled ${cpuRoll}. Your turn again.`);
  };
  const reset = () => { setPlayer(0); setCpu(0); setLastRoll(null); setFinished(false); setStatus('Roll the die. Race the computer token to the finish.'); };
  return <div className={panelClass}>
    <Instructions>Roll a six-sided die and race one token against the computer. First token to the finish wins this quick local Ludo race.</Instructions>
    <div className="my-4 space-y-3">
      <ProgressRow label="You" value={player} max={finishLine} marker="🔴" />
      <ProgressRow label="Computer" value={cpu} max={finishLine} marker="🔵" />
    </div>
    <div className="mb-3 rounded-xl bg-zinc-950 p-3 text-center"><div className="text-[9px] uppercase tracking-wider text-zinc-500">Last die</div><div className="mt-1 text-3xl font-black text-white">{lastRoll ?? '—'}</div></div>
    <p className="mb-3 text-center text-[10px] text-zinc-300">{status}</p>
    <div className="flex justify-center gap-2"><ActionButton onClick={roll} disabled={finished}>Roll die</ActionButton><button type="button" onClick={reset} className={secondaryClass}>New race</button></div>
  </div>;
}

function ProgressRow({ label, value, max, marker }: { label: string; value: number; max: number; marker: string }) {
  return <div><div className="mb-1 flex justify-between text-[9px] text-zinc-400"><span>{label}</span><span>{value}/{max}</span></div><div className="relative h-3 overflow-hidden rounded-full bg-zinc-800"><div className="h-full rounded-full bg-emerald-400/60 transition-all" style={{ width: `${Math.min(100, (value / max) * 100)}%` }} /><span className="absolute -top-1 text-sm transition-all" style={{ left: `calc(${Math.min(94, (value / max) * 94)}% - 4px)` }}>{marker}</span></div></div>;
}

function WheelGame({ gameName, onAwardPoints }: { gameName: string; onAwardPoints: (points: number) => void }) {
  const [result, setResult] = useState<string | null>(null);
  const [spins, setSpins] = useState(0);
  const wheel = gameName === 'Money Wheel'
    ? [{ label: '+2', points: 2 }, { label: '+5', points: 5 }, { label: '+10', points: 10 }, { label: 'Try again', points: 0 }, { label: '+15', points: 15 }, { label: '+1', points: 1 }]
    : [{ label: '+1', points: 1 }, { label: '+3', points: 3 }, { label: '+5', points: 5 }, { label: 'Again', points: 0 }, { label: '+8', points: 8 }, { label: '+2', points: 2 }];
  const spin = () => { const slot = pick(wheel); setResult(slot.label); setSpins((n) => n + 1); if (slot.points) onAwardPoints(slot.points); };
  return <div className={panelClass}>
    <Instructions>Tap Spin to pick a wheel segment. The displayed result only adds practice points; there is no stake or prize.</Instructions>
    <div className="my-5 flex flex-wrap justify-center gap-2">{wheel.map((slot, i) => <span key={`${slot.label}-${i}`} className="rounded-xl border border-amber-500/20 bg-amber-500/[0.07] px-3 py-2 text-[10px] font-black text-amber-100">{slot.label}</span>)}</div>
    <div className="mb-4 min-h-10 text-center text-sm font-black text-white">{result ? `Result: ${result}` : 'Ready when you are'}</div>
    <div className="flex items-center justify-center gap-3"><ActionButton onClick={spin}>Spin</ActionButton><span className="text-[10px] text-zinc-500">Spins: {spins}</span></div>
  </div>;
}

const QUIZ_QUESTIONS = [
  { q: 'Which planet is known as the Red Planet?', options: ['Venus', 'Mars', 'Jupiter', 'Mercury'], answer: 'Mars' },
  { q: 'How many sides does a hexagon have?', options: ['Five', 'Six', 'Seven', 'Eight'], answer: 'Six' },
  { q: 'What is the capital of Bangladesh?', options: ['Chattogram', 'Dhaka', 'Khulna', 'Sylhet'], answer: 'Dhaka' },
  { q: 'Which is the largest ocean on Earth?', options: ['Atlantic', 'Indian', 'Pacific', 'Arctic'], answer: 'Pacific' },
  { q: 'What is 9 × 7?', options: ['56', '63', '72', '79'], answer: '63' },
  { q: 'Which gas do plants absorb from the air?', options: ['Oxygen', 'Nitrogen', 'Carbon dioxide', 'Helium'], answer: 'Carbon dioxide' },
  { q: 'How many minutes are in one hour?', options: ['50', '60', '70', '100'], answer: '60' },
  { q: 'Which instrument has black and white keys?', options: ['Flute', 'Piano', 'Drum', 'Violin'], answer: 'Piano' },
];

function QuizGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [index, setIndex] = useState(0);
  const [answered, setAnswered] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(15);
  const [message, setMessage] = useState('Choose an answer.');
  const [correct, setCorrect] = useState(0);
  const question = QUIZ_QUESTIONS[index];
  useEffect(() => {
    if (answered) return undefined;
    setSecondsLeft(15);
    const deadline = Date.now() + 15_000;
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left === 0) {
        window.clearInterval(timer);
        setAnswered(true);
        setMessage(`Time is up. The answer is ${question.answer}.`);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [answered, question.answer]);
  const answer = (option: string) => {
    if (answered) return;
    const right = option === question.answer;
    setAnswered(true);
    setMessage(right ? 'Correct! +10 practice points.' : `Not quite. The answer is ${question.answer}.`);
    if (right) { setCorrect((n) => n + 1); onAwardPoints(10); }
  };
  const next = () => { setIndex((n) => (n + 1) % QUIZ_QUESTIONS.length); setAnswered(false); setMessage('Choose an answer.'); };
  return <div className={panelClass}>
    <Instructions>Answer the trivia question to score practice points. No timer and no wallet activity.</Instructions>
    <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-950 p-3"><div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-sky-300"><span>Question {index + 1} of {QUIZ_QUESTIONS.length} · Correct: {correct}</span><span>{answered ? 'Done' : `${secondsLeft}s`}</span></div><h2 className="mt-2 text-sm font-bold text-white">{question.q}</h2></div>
    <div className="mt-3 grid grid-cols-2 gap-2">{question.options.map((option) => <ChoiceButton key={option} onClick={() => answer(option)} disabled={answered}>{option}</ChoiceButton>)}</div>
    <div className="mt-3 flex items-center justify-between gap-2"><p className="text-[10px] text-zinc-300">{message}</p>{answered && <button type="button" onClick={next} className={secondaryClass}>Next</button>}</div>
  </div>;
}

function CrashGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [running, setRunning] = useState(false);
  const [crashPoint, setCrashPoint] = useState(1.4);
  const [multiplier, setMultiplier] = useState(1);
  const [message, setMessage] = useState('Start a round and tap Cash Out before the crash.');
  const startedAt = useRef(0);
  useEffect(() => {
    if (!running) return undefined;
    const timer = window.setInterval(() => {
      const next = Math.exp(((Date.now() - startedAt.current) / 1000) * 0.45);
      if (next >= crashPoint) {
        setMultiplier(crashPoint);
        setRunning(false);
        setMessage(`Crashed at ${crashPoint.toFixed(2)}×. Start another demo round.`);
      } else setMultiplier(next);
    }, 80);
    return () => window.clearInterval(timer);
  }, [running, crashPoint]);
  const start = () => {
    const nextCrash = 1.15 + Math.random() * 4.5;
    setCrashPoint(nextCrash);
    startedAt.current = Date.now();
    setMultiplier(1);
    setMessage('Multiplier rising… cash out whenever you like.');
    setRunning(true);
  };
  const cashOut = () => {
    if (!running) return;
    const points = Math.max(1, Math.round((multiplier - 1) * 12 + 3));
    setRunning(false);
    onAwardPoints(points);
    setMessage(`Demo cash out at ${multiplier.toFixed(2)}× · +${points} practice points.`);
  };
  return <div className={`${panelClass} text-center`}>
    <Instructions>Watch the multiplier rise and cash out before the randomly simulated crash. This local demo uses no stake or payout.</Instructions>
    <div className={`my-5 rounded-2xl border p-6 transition-colors ${running ? 'border-emerald-500/30 bg-emerald-500/[0.05]' : 'border-zinc-800 bg-zinc-950'}`}>
      <div className={`text-5xl font-black tabular-nums ${running ? 'text-emerald-300' : 'text-zinc-300'}`}>{multiplier.toFixed(2)}×</div>
      <div className="mt-2 text-[9px] uppercase tracking-[0.16em] text-zinc-500">{running ? 'Round in progress' : 'Demo multiplier'}</div>
    </div>
    <p className="mb-3 text-[10px] text-zinc-300">{message}</p>
    <div className="flex justify-center gap-2">{running ? <ActionButton onClick={cashOut}>Cash Out</ActionButton> : <ActionButton onClick={start}>Start round</ActionButton>}</div>
  </div>;
}

function DiceGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [guess, setGuess] = useState<'low' | 'high'>('high');
  const [roll, setRoll] = useState<number | null>(null);
  const [message, setMessage] = useState('Choose a range, then roll.');
  const play = () => {
    const n = randInt(6) + 1;
    setRoll(n);
    const won = guess === 'low' ? n <= 3 : n >= 4;
    if (won) onAwardPoints(5);
    setMessage(won ? 'Nice guess! +5 practice points.' : 'Missed this roll. Try again.');
  };
  return <div className={panelClass}>
    <Instructions>Guess whether the die will be low (1–3) or high (4–6), then roll.</Instructions>
    <div className="my-5 flex justify-center gap-2"><ChoiceButton selected={guess === 'low'} onClick={() => setGuess('low')}>Low · 1–3</ChoiceButton><ChoiceButton selected={guess === 'high'} onClick={() => setGuess('high')}>High · 4–6</ChoiceButton></div>
    <div className="mb-3 text-center text-5xl">{roll === null ? '🎲' : ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'][roll - 1]}</div>
    <div className="text-center text-[10px] text-zinc-300">{message}</div>
    <div className="mt-3 text-center"><ActionButton onClick={play}>Roll die</ActionButton></div>
  </div>;
}

function PathChoiceGame({ gameName, onAwardPoints }: { gameName: string; onAwardPoints: (points: number) => void }) {
  const isChicken = gameName === 'Chicken';
  const [step, setStep] = useState(0);
  const [safeChoice, setSafeChoice] = useState(() => randInt(3));
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState(isChicken ? 'Pick a lane to cross the next row.' : 'Choose a door to climb the tower.');
  const labels = isChicken ? ['Left lane', 'Middle lane', 'Right lane'] : ['Door A', 'Door B', 'Door C'];
  const icons = isChicken ? ['⬅️', '🐔', '➡️'] : ['🍎', '🍇', '🍊'];
  const maxSteps = 8;
  const choose = (i: number) => {
    if (done) return;
    if (i !== safeChoice) {
      setDone(true);
      setMessage(isChicken ? `A fox blocked that lane at row ${step + 1}. Reset to try again.` : `That door was a dead end on floor ${step + 1}. Reset to try again.`);
      return;
    }
    const next = step + 1;
    setStep(next);
    if (next >= maxSteps) {
      setDone(true);
      setMessage(`You cleared all ${maxSteps} rows! +25 practice points.`);
      onAwardPoints(25);
    } else {
      setSafeChoice(randInt(3));
      setMessage(isChicken ? `Safe! Row ${next} cleared. Keep going or bank the run.` : `Good pick! Floor ${next} cleared. Keep climbing or bank the run.`);
    }
  };
  const bank = () => {
    if (done || step === 0) return;
    const points = step * 3;
    onAwardPoints(points);
    setDone(true);
    setMessage(`You banked ${step} safe steps for +${points} practice points.`);
  };
  const reset = () => { setStep(0); setSafeChoice(randInt(3)); setDone(false); setMessage(isChicken ? 'Pick a lane to cross the next row.' : 'Choose a door to climb the tower.'); };
  return <div className={panelClass}>
    <Instructions>{isChicken ? 'Guide the chicken across eight rows. One lane is unsafe on each row.' : 'Climb an eight-floor fruit tower. One door is a dead end on each floor.'} This is a local challenge with no stake.</Instructions>
    <div className="my-3 flex items-center justify-between rounded-xl bg-zinc-950 px-3 py-2"><span className="text-[10px] text-zinc-400">{isChicken ? 'Rows crossed' : 'Floors climbed'}</span><b className="text-sm text-emerald-200">{step}/{maxSteps}</b></div>
    <div className="grid grid-cols-3 gap-2">{labels.map((label, i) => <ChoiceButton key={label} disabled={done} onClick={() => choose(i)}><span className="block text-lg">{icons[i]}</span><span className="block text-[9px]">{label}</span></ChoiceButton>)}</div>
    <p className="my-3 min-h-8 text-center text-[10px] text-zinc-300">{message}</p>
    <div className="flex justify-center gap-2"><button type="button" onClick={bank} disabled={done || step === 0} className={secondaryClass}>Bank run</button><button type="button" onClick={reset} className={secondaryClass}>Reset</button></div>
  </div>;
}

function GridPickGame({ gameName, onAwardPoints }: { gameName: string; onAwardPoints: (points: number) => void }) {
  const size = gameName === 'Crystal' ? 4 : 5;
  const mineCount = gameName === 'Crystal' ? 3 : 5;
  const total = size * size;
  const [mines, setMines] = useState<number[]>(() => pickUnique(total, mineCount));
  const [revealed, setRevealed] = useState<number[]>([]);
  const [safeCount, setSafeCount] = useState(0);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState(`Find safe ${gameName === 'Crystal' ? 'crystals' : 'tiles'}, then bank your score.`);
  const pickCell = (cell: number) => {
    if (done || revealed.includes(cell)) return;
    const nextRevealed = [...revealed, cell];
    setRevealed(nextRevealed);
    if (mines.includes(cell)) {
      setDone(true);
      setMessage(`You found a hidden hazard after ${safeCount} safe picks. Reset for another board.`);
      return;
    }
    const nextSafe = safeCount + 1;
    setSafeCount(nextSafe);
    if (nextSafe === total - mineCount) {
      const points = nextSafe * 2;
      onAwardPoints(points);
      setDone(true);
      setMessage(`Board cleared! +${points} practice points.`);
    } else setMessage(`${gameName === 'Crystal' ? 'Crystal' : 'Safe tile'} found. ${nextSafe} safe picks so far.`);
  };
  const bank = () => {
    if (done || safeCount === 0) return;
    const points = safeCount * 2;
    onAwardPoints(points);
    setDone(true);
    setMessage(`You banked ${safeCount} safe picks for +${points} practice points.`);
  };
  const reset = () => { setMines(pickUnique(total, mineCount)); setRevealed([]); setSafeCount(0); setDone(false); setMessage(`Find safe ${gameName === 'Crystal' ? 'crystals' : 'tiles'}, then bank your score.`); };
  return <div className={panelClass}>
    <Instructions>{gameName === 'Crystal' ? 'Reveal the crystals while avoiding three hidden hazards.' : 'Reveal safe cells while avoiding five hidden mines.'} Bank your practice score any time after a safe pick.</Instructions>
    <div className="my-3 flex items-center justify-between rounded-xl bg-zinc-950 px-3 py-2"><span className="text-[10px] text-zinc-400">Safe picks</span><b className="text-sm text-emerald-200">{safeCount}</b></div>
    <div className="mx-auto grid max-w-[280px] gap-1.5" style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}>{Array.from({ length: total }, (_, i) => {
      const isRevealed = revealed.includes(i);
      const isMine = mines.includes(i);
      return <button key={i} type="button" aria-label={`Tile ${i + 1}${isRevealed ? isMine ? ', hazard' : ', safe' : ', hidden'}`} disabled={done || isRevealed} onClick={() => pickCell(i)} className={`aspect-square rounded-lg border text-lg transition disabled:cursor-not-allowed ${isRevealed ? isMine ? 'border-red-500/30 bg-red-500/20' : 'border-emerald-500/30 bg-emerald-500/15' : 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700'}`}>{isRevealed ? isMine ? '💥' : gameName === 'Crystal' ? '💎' : '✅' : '·'}</button>;
    })}</div>
    <p className="my-3 min-h-8 text-center text-[10px] text-zinc-300">{message}</p>
    <div className="flex justify-center gap-2"><button type="button" onClick={bank} disabled={done || safeCount === 0} className={secondaryClass}>Bank points</button><button type="button" onClick={reset} className={secondaryClass}>New board</button></div>
  </div>;
}

function PlinkoGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [path, setPath] = useState<number[] | null>(null);
  const [bucket, setBucket] = useState<number | null>(null);
  const [message, setMessage] = useState('Drop the ball through the pegs.');
  const values = [4, 6, 9, 13, 18, 13, 9, 6, 4];
  const drop = () => {
    const nextPath = Array.from({ length: 8 }, () => randInt(2));
    const slot = nextPath.reduce((sum, step) => sum + step, 0);
    setPath(nextPath);
    setBucket(slot);
    const points = values[slot] ?? 4;
    onAwardPoints(points);
    setMessage(`The ball landed in slot ${slot + 1}: +${points} practice points.`);
  };
  return <div className={panelClass}>
    <Instructions>Drop a ball through eight rows of pegs. A fresh random path is generated for this local demo.</Instructions>
    <div className="my-4 space-y-1 text-center">{Array.from({ length: 8 }, (_, row) => <div key={row} className="flex justify-center gap-2 text-[10px] text-amber-200">{Array.from({ length: row + 1 }, (_, i) => <span key={i}>◆</span>)}</div>)}</div>
    <div className="mb-3 grid grid-cols-9 gap-1">{values.map((points, i) => <div key={i} className={`rounded-md px-0.5 py-1 text-center text-[8px] font-black ${bucket === i ? 'bg-emerald-400 text-zinc-950' : 'bg-zinc-800 text-zinc-400'}`}>{points}</div>)}</div>
    {path && <div className="mb-3 rounded-xl bg-zinc-950 p-2 text-center text-xs tracking-[0.3em] text-amber-200">{path.map((step, i) => <span key={i}>{step ? '↘' : '↙'}</span>)}</div>}
    <p className="mb-3 text-center text-[10px] text-zinc-300">{message}</p><div className="text-center"><ActionButton onClick={drop}>Drop ball</ActionButton></div>
  </div>;
}

function ThimblesGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [ball, setBall] = useState(() => randInt(3));
  const [chosen, setChosen] = useState<number | null>(null);
  const [message, setMessage] = useState('Pick the cup hiding the ball.');
  const pickCup = (i: number) => {
    if (chosen !== null) return;
    setChosen(i);
    if (i === ball) { onAwardPoints(10); setMessage('You found it! +10 practice points.'); }
    else setMessage('Not this cup. The ball was under the highlighted cup.');
  };
  const reset = () => { setBall(randInt(3)); setChosen(null); setMessage('Pick the cup hiding the ball.'); };
  return <div className={panelClass}>
    <Instructions>Choose one of three cups. The hidden ball is reshuffled every round.</Instructions>
    <div className="my-5 grid grid-cols-3 gap-2">{['A', 'B', 'C'].map((cup, i) => <button key={cup} type="button" disabled={chosen !== null} onClick={() => pickCup(i)} className={`rounded-2xl border py-5 text-center text-2xl transition disabled:cursor-not-allowed ${chosen === i ? i === ball ? 'border-emerald-400 bg-emerald-400/15' : 'border-red-500/30 bg-red-500/10' : chosen !== null && i === ball ? 'border-emerald-400/50 bg-emerald-400/10' : 'border-zinc-700 bg-zinc-950 hover:bg-zinc-800'}`}>{chosen !== null && i === ball ? '⚽' : '🥤'}<span className="mt-1 block text-[9px] font-bold text-zinc-400">Cup {cup}</span></button>)}</div>
    <p className="mb-3 text-center text-[10px] text-zinc-300">{message}</p><div className="text-center"><button type="button" onClick={reset} className={secondaryClass}>Shuffle cups</button></div>
  </div>;
}

function RouletteGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [guess, setGuess] = useState<'red' | 'black' | 'green'>('red');
  const [number, setNumber] = useState<number | null>(null);
  const [message, setMessage] = useState('Pick a color, then spin.');
  const reds = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
  const colorOf = (n: number) => n === 0 ? 'green' : reds.has(n) ? 'red' : 'black';
  const spin = () => {
    const n = randInt(37);
    const color = colorOf(n);
    setNumber(n);
    if (color === guess) { onAwardPoints(10); setMessage(`You called ${color} correctly. +10 practice points.`); }
    else setMessage(`It landed ${color}. Try another demo spin.`);
  };
  return <div className={panelClass}>
    <Instructions>Choose red, black, or green and spin the demo wheel. This does not place a wager.</Instructions>
    <div className="my-4 flex justify-center gap-2">{(['red', 'black', 'green'] as const).map((color) => <ChoiceButton key={color} selected={guess === color} onClick={() => setGuess(color)}>{color[0].toUpperCase() + color.slice(1)}</ChoiceButton>)}</div>
    <div className={`mx-auto mb-3 flex h-20 w-20 items-center justify-center rounded-full border-4 text-3xl font-black ${number === null ? 'border-amber-400/40 bg-zinc-950 text-white' : colorOf(number) === 'red' ? 'border-red-300 bg-red-600 text-white' : colorOf(number) === 'black' ? 'border-zinc-500 bg-black text-white' : 'border-emerald-200 bg-emerald-600 text-white'}`}>{number ?? '🎡'}</div>
    <p className="mb-3 text-center text-[10px] text-zinc-300">{message}</p><div className="text-center"><ActionButton onClick={spin}>Spin wheel</ActionButton></div>
  </div>;
}

function MemoryGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const symbols = ['💎', '🍀', '🌟', '🍒', '🔔', '🪙'];
  const newBoard = () => shuffle([...symbols, ...symbols]);
  const [board, setBoard] = useState<string[]>(newBoard);
  const [flipped, setFlipped] = useState<number[]>([]);
  const [matched, setMatched] = useState<number[]>([]);
  const [mismatch, setMismatch] = useState<number[] | null>(null);
  const [moves, setMoves] = useState(0);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!mismatch) return undefined;
    const timer = window.setTimeout(() => { setFlipped([]); setMismatch(null); }, 700);
    return () => window.clearTimeout(timer);
  }, [mismatch]);
  const flip = (i: number) => {
    if (done || mismatch || flipped.includes(i) || matched.includes(i)) return;
    const next = [...flipped, i];
    setFlipped(next);
    if (next.length === 2) {
      setMoves((n) => n + 1);
      if (board[next[0]] === board[next[1]]) {
        const newMatched = [...matched, ...next];
        setMatched(newMatched);
        setFlipped([]);
        if (newMatched.length === board.length) { setDone(true); onAwardPoints(25); }
      } else setMismatch(next);
    }
  };
  const reset = () => { setBoard(newBoard()); setFlipped([]); setMatched([]); setMismatch(null); setMoves(0); setDone(false); };
  return <div className={panelClass}>
    <Instructions>Flip two tiles at a time and find all six matching gem pairs. Finish the board for 25 practice points.</Instructions>
    <div className="my-3 flex items-center justify-between text-[10px] text-zinc-400"><span>Moves: {moves}</span><span>Pairs: {matched.length / 2}/6</span></div>
    <div className="grid grid-cols-4 gap-2">{board.map((symbol, i) => { const open = flipped.includes(i) || matched.includes(i); return <button key={i} type="button" onClick={() => flip(i)} disabled={done || mismatch !== null || matched.includes(i)} className={`aspect-square rounded-xl border text-2xl disabled:cursor-default ${open ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-zinc-700 bg-zinc-950 hover:bg-zinc-800'}`}>{open ? symbol : '❔'}</button>; })}</div>
    <p className="my-3 min-h-5 text-center text-[10px] text-zinc-300">{done ? 'All pairs found! +25 practice points.' : 'Find matching gems.'}</p><div className="text-center"><button type="button" onClick={reset} className={secondaryClass}>New puzzle</button></div>
  </div>;
}

function SlotsGame({ gameName, onAwardPoints }: { gameName: string; onAwardPoints: (points: number) => void }) {
  const symbols = gameName.includes('Fruit') ? ['🍒', '🍋', '🍊', '🍇', '7️⃣'] : gameName.includes('Temple') ? ['🪷', '🐘', '🔔', '💎', '👑'] : ['♠️', '♥️', '♦️', '♣️', '⭐'];
  const [reels, setReels] = useState<string[]>(['❔', '❔', '❔']);
  const [message, setMessage] = useState('Tap Spin to turn the three demo reels.');
  const [spins, setSpins] = useState(0);
  const spin = () => {
    const next = [pick(symbols), pick(symbols), pick(symbols)];
    setReels(next);
    setSpins((n) => n + 1);
    if (next[0] === next[1] && next[1] === next[2]) { onAwardPoints(20); setMessage('Triple match! +20 practice points.'); }
    else if (next[0] === next[1] || next[1] === next[2] || next[0] === next[2]) { onAwardPoints(5); setMessage('Pair match! +5 practice points.'); }
    else setMessage('No match this time. Spin again.');
  };
  return <div className={panelClass}>
    <Instructions>{gameName} free-play reels. Match two symbols for 5 points or three for 20. No stake, prize, or wallet connection.</Instructions>
    <div className="my-5 flex justify-center gap-2">{reels.map((symbol, i) => <div key={i} className="flex h-20 w-20 items-center justify-center rounded-2xl border border-amber-500/20 bg-zinc-950 text-4xl">{symbol}</div>)}</div>
    <p className="mb-3 text-center text-[10px] text-zinc-300">{message} <span className="text-zinc-600">· Spins {spins}</span></p><div className="text-center"><ActionButton onClick={spin}>Spin reels</ActionButton></div>
  </div>;
}

type Card = { rank: number; suit: string };
const SUITS = ['♠', '♥', '♦', '♣'];
function makeDeck(): Card[] { return shuffle(SUITS.flatMap((suit) => Array.from({ length: 13 }, (_, i) => ({ rank: i + 1, suit })))); }
function cardText(card: Card) { const names: Record<number, string> = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' }; return `${names[card.rank] ?? card.rank}${card.suit}`; }
function blackjackValue(cards: Card[]) {
  let total = cards.reduce((sum, card) => sum + (card.rank === 1 ? 11 : card.rank >= 10 ? 10 : card.rank), 0);
  let aces = cards.filter((card) => card.rank === 1).length;
  while (total > 21 && aces > 0) { total -= 10; aces -= 1; }
  return total;
}
function baccaratCardValue(rank: number) { return rank === 1 ? 1 : rank >= 10 ? 0 : rank; }
function baccaratTotal(cards: Card[]) { return cards.reduce((sum, card) => sum + baccaratCardValue(card.rank), 0) % 10; }

function PlayingCard({ card, hidden = false }: { card: Card; hidden?: boolean }) {
  if (hidden) return <div className="flex h-12 w-9 items-center justify-center rounded-md border border-indigo-400/30 bg-indigo-950 text-lg text-indigo-200">✦</div>;
  return <div className={`flex h-12 w-9 items-center justify-center rounded-md border border-zinc-600 bg-zinc-100 text-sm font-black ${card.suit === '♥' || card.suit === '♦' ? 'text-red-600' : 'text-zinc-950'}`}>{cardText(card)}</div>;
}

function BlackjackGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const deck = useRef<Card[]>([]);
  const [player, setPlayer] = useState<Card[]>([]);
  const [dealer, setDealer] = useState<Card[]>([]);
  const [status, setStatus] = useState<'ready' | 'playing' | 'finished'>('ready');
  const [message, setMessage] = useState('Deal to start a local Blackjack hand.');
  const playerValue = blackjackValue(player);
  const dealerValue = blackjackValue(dealer);
  const resolve = (p: Card[], d: Card[]) => {
    const pv = blackjackValue(p); const dv = blackjackValue(d);
    if (pv > 21) setMessage('Bust — dealer wins this hand.');
    else if (dv > 21 || pv > dv) { setMessage('You win! +15 practice points.'); onAwardPoints(15); }
    else if (pv === dv) { setMessage('Push — it is a tie.'); onAwardPoints(3); }
    else setMessage('Dealer wins this hand.');
    setStatus('finished');
  };
  const deal = () => {
    deck.current = makeDeck();
    const p = [deck.current.pop()!, deck.current.pop()!];
    const d = [deck.current.pop()!, deck.current.pop()!];
    setPlayer(p); setDealer(d); setStatus('playing'); setMessage('Hit for another card or stand to let the dealer play.');
    if (blackjackValue(p) === 21) resolve(p, d);
  };
  const hit = () => {
    if (status !== 'playing') return;
    const next = [...player, deck.current.pop()!];
    setPlayer(next);
    if (blackjackValue(next) > 21) resolve(next, dealer);
  };
  const stand = () => {
    if (status !== 'playing') return;
    const nextDealer = [...dealer];
    while (blackjackValue(nextDealer) < 17 && deck.current.length) nextDealer.push(deck.current.pop()!);
    setDealer(nextDealer);
    resolve(player, nextDealer);
  };
  return <div className={panelClass}>
    <Instructions>Play a standard hit-or-stand demo hand. Dealer draws to 17. Points are practice-only.</Instructions>
    <div className="mt-4 space-y-3">
      <div className="rounded-xl bg-zinc-950 p-3"><div className="mb-2 flex justify-between text-[9px] uppercase tracking-wider text-zinc-500"><span>Dealer</span><span>{status === 'playing' ? 'Showing one card' : dealer.length ? `Total ${dealerValue}` : ''}</span></div><div className="flex gap-1.5">{dealer.map((card, i) => <PlayingCard key={`${card.rank}-${card.suit}`} card={card} hidden={status === 'playing' && i === 1} />)}</div></div>
      <div className="rounded-xl bg-zinc-950 p-3"><div className="mb-2 flex justify-between text-[9px] uppercase tracking-wider text-zinc-500"><span>You</span><span>{player.length ? `Total ${playerValue}` : ''}</span></div><div className="flex gap-1.5">{player.map((card) => <PlayingCard key={`${card.rank}-${card.suit}`} card={card} />)}</div></div>
    </div>
    <p className="my-3 min-h-5 text-center text-[10px] text-zinc-300">{message}</p>
    <div className="flex justify-center gap-2">{status === 'ready' || status === 'finished' ? <ActionButton onClick={deal}>Deal hand</ActionButton> : <><ActionButton onClick={hit}>Hit</ActionButton><button type="button" onClick={stand} className={secondaryClass}>Stand</button></>}</div>
  </div>;
}

function BaccaratGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [prediction, setPrediction] = useState<'Player' | 'Banker' | 'Tie'>('Player');
  const [player, setPlayer] = useState<Card[]>([]);
  const [banker, setBanker] = useState<Card[]>([]);
  const [message, setMessage] = useState('Choose which hand you think will win, then deal.');
  const deal = () => {
    const p = [{ rank: randInt(13) + 1, suit: pick(SUITS) }, { rank: randInt(13) + 1, suit: pick(SUITS) }];
    const b = [{ rank: randInt(13) + 1, suit: pick(SUITS) }, { rank: randInt(13) + 1, suit: pick(SUITS) }];
    setPlayer(p); setBanker(b);
    const pScore = baccaratTotal(p); const bScore = baccaratTotal(b);
    const winner = pScore === bScore ? 'Tie' : pScore > bScore ? 'Player' : 'Banker';
    if (winner === prediction) { onAwardPoints(12); setMessage(`${winner} wins with ${pScore}–${bScore}. +12 practice points.`); }
    else setMessage(`${winner} wins with ${pScore}–${bScore}. Try another demo hand.`);
  };
  return <div className={panelClass}>
    <Instructions>Pick Player, Banker, or Tie; deal two demo hands and compare baccarat totals (0–9).</Instructions>
    <div className="my-3 flex justify-center gap-2">{(['Player', 'Banker', 'Tie'] as const).map((side) => <ChoiceButton key={side} selected={prediction === side} onClick={() => setPrediction(side)}>{side}</ChoiceButton>)}</div>
    <div className="grid grid-cols-2 gap-2"><CardHand label="Player" cards={player} /><CardHand label="Banker" cards={banker} /></div>
    <p className="my-3 min-h-8 text-center text-[10px] text-zinc-300">{message}</p><div className="text-center"><ActionButton onClick={deal}>Deal hands</ActionButton></div>
  </div>;
}

function CardHand({ label, cards }: { label: string; cards: Card[] }) {
  return <div className="rounded-xl bg-zinc-950 p-2"><div className="mb-1 text-[9px] font-bold text-zinc-500">{label}{cards.length ? ` · ${baccaratTotal(cards)}` : ''}</div><div className="flex gap-1">{cards.map((card, i) => <PlayingCard key={`${i}-${card.rank}-${card.suit}`} card={card} />)}</div></div>;
}

function DragonTigerGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [pickSide, setPickSide] = useState<'Dragon' | 'Tiger'>('Dragon');
  const [cards, setCards] = useState<[Card, Card] | null>(null);
  const [message, setMessage] = useState('Choose Dragon or Tiger, then draw.');
  const draw = () => {
    const d = { rank: randInt(13) + 1, suit: pick(SUITS) };
    const t = { rank: randInt(13) + 1, suit: pick(SUITS) };
    setCards([d, t]);
    if (d.rank === t.rank) setMessage(`Tie on rank ${d.rank}. Draw again.`);
    else {
      const winner = d.rank > t.rank ? 'Dragon' : 'Tiger';
      if (winner === pickSide) { onAwardPoints(10); setMessage(`${winner} wins. +10 practice points.`); }
      else setMessage(`${winner} wins this draw. Try again.`);
    }
  };
  return <div className={panelClass}>
    <Instructions>Predict whether the Dragon or Tiger card will rank higher. A tied rank scores no points.</Instructions>
    <div className="my-3 flex justify-center gap-2">{(['Dragon', 'Tiger'] as const).map((side) => <ChoiceButton key={side} selected={pickSide === side} onClick={() => setPickSide(side)}>{side}</ChoiceButton>)}</div>
    <div className="my-4 grid grid-cols-2 gap-3 text-center"><div className="rounded-xl bg-zinc-950 p-3"><div className="mb-2 text-[9px] text-zinc-500">DRAGON</div>{cards ? <PlayingCard card={cards[0]} /> : <span className="text-3xl">🐉</span>}</div><div className="rounded-xl bg-zinc-950 p-3"><div className="mb-2 text-[9px] text-zinc-500">TIGER</div>{cards ? <PlayingCard card={cards[1]} /> : <span className="text-3xl">🐅</span>}</div></div>
    <p className="mb-3 text-center text-[10px] text-zinc-300">{message}</p><div className="text-center"><ActionButton onClick={draw}>Draw cards</ActionButton></div>
  </div>;
}

function AndarBaharGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [side, setSide] = useState<'Andar' | 'Bahar'>('Andar');
  const [round, setRound] = useState<{ rank: number; drawCount: number; winner: 'Andar' | 'Bahar' } | null>(null);
  const [message, setMessage] = useState('Pick a side and deal a demo round.');
  const deal = () => {
    const rank = randInt(13) + 1;
    const drawCount = randInt(25) + 1;
    const winner = drawCount % 2 === 1 ? 'Andar' : 'Bahar';
    setRound({ rank, drawCount, winner });
    if (winner === side) { onAwardPoints(12); setMessage(`${winner} matched the center rank after ${drawCount} cards. +12 practice points.`); }
    else setMessage(`${winner} matched the center rank after ${drawCount} cards. Try another round.`);
  };
  return <div className={panelClass}>
    <Instructions>Choose Andar or Bahar. A local demo deals to a matching center rank; the first side position alternates.</Instructions>
    <div className="my-3 flex justify-center gap-2">{(['Andar', 'Bahar'] as const).map((value) => <ChoiceButton key={value} selected={side === value} onClick={() => setSide(value)}>{value}</ChoiceButton>)}</div>
    <div className="my-4 rounded-xl bg-zinc-950 p-4 text-center"><div className="text-[9px] uppercase text-zinc-500">Center rank</div><div className="mt-1 text-3xl font-black text-amber-200">{round ? round.rank === 1 ? 'A' : round.rank : '—'}</div><div className="mt-2 text-[9px] text-zinc-500">{round ? `${round.drawCount} cards dealt` : 'Ready'}</div></div>
    <p className="mb-3 text-center text-[10px] text-zinc-300">{message}</p><div className="text-center"><ActionButton onClick={deal}>Deal round</ActionButton></div>
  </div>;
}

function HiLoGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [rank, setRank] = useState(() => randInt(13) + 1);
  const [streak, setStreak] = useState(0);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState('Guess whether the next card is higher or lower.');
  const labelRank = (n: number) => n === 1 ? 'A' : n === 11 ? 'J' : n === 12 ? 'Q' : n === 13 ? 'K' : String(n);
  const guess = (direction: 'higher' | 'lower') => {
    if (done) return;
    const next = randInt(13) + 1;
    if (next === rank) { setRank(next); setMessage(`Another ${labelRank(next)} — tie, streak stays at ${streak}.`); return; }
    if ((direction === 'higher' && next > rank) || (direction === 'lower' && next < rank)) {
      const nextStreak = streak + 1;
      setRank(next); setStreak(nextStreak);
      if (nextStreak >= 5) { onAwardPoints(25); setDone(true); setMessage('Five correct guesses! +25 practice points.'); }
      else setMessage(`Correct: ${labelRank(next)}. Streak ${nextStreak}; keep going or bank it.`);
    } else { setRank(next); setDone(true); setMessage(`It was ${labelRank(next)}. Streak ended at ${streak}; start a new run.`); }
  };
  const bank = () => { if (!streak || done) return; const points = streak * 3; onAwardPoints(points); setDone(true); setMessage(`Banked ${streak} correct guesses for +${points} practice points.`); };
  const reset = () => { setRank(randInt(13) + 1); setStreak(0); setDone(false); setMessage('Guess whether the next card is higher or lower.'); };
  return <div className={panelClass}>
    <Instructions>Build a correct-guess streak by predicting the next card. Ties do not change the streak; bank whenever you like.</Instructions>
    <div className="my-4 flex justify-center"><div className="flex h-24 w-16 items-center justify-center rounded-xl border border-zinc-500 bg-zinc-100 text-3xl font-black text-zinc-950">{labelRank(rank)}</div></div>
    <div className="mb-3 text-center text-[10px] text-zinc-400">Streak: <b className="text-emerald-200">{streak}</b></div>
    <div className="flex justify-center gap-2"><ActionButton onClick={() => guess('higher')} disabled={done}>Higher</ActionButton><ActionButton onClick={() => guess('lower')} disabled={done}>Lower</ActionButton></div>
    <p className="my-3 min-h-8 text-center text-[10px] text-zinc-300">{message}</p><div className="flex justify-center gap-2"><button type="button" onClick={bank} disabled={!streak || done} className={secondaryClass}>Bank streak</button><button type="button" onClick={reset} className={secondaryClass}>New run</button></div>
  </div>;
}

function KenoGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [selected, setSelected] = useState<number[]>([]);
  const [drawn, setDrawn] = useState<number[]>([]);
  const [message, setMessage] = useState('Choose exactly five numbers, then draw ten.');
  const toggle = (n: number) => {
    setDrawn([]);
    if (selected.includes(n)) setSelected(selected.filter((x) => x !== n));
    else if (selected.length < 5) setSelected([...selected, n]);
    setMessage('Choose exactly five numbers, then draw ten.');
  };
  const draw = () => {
    if (selected.length !== 5) { setMessage('Select five numbers first.'); return; }
    const numbers = pickUnique(25, 10).map((n) => n + 1);
    const hits = selected.filter((n) => numbers.includes(n)).length;
    setDrawn(numbers);
    if (hits) onAwardPoints(hits * 3);
    setMessage(`${hits} hit${hits === 1 ? '' : 's'} out of five. ${hits ? `+${hits * 3} practice points.` : 'Try another draw.'}`);
  };
  const reset = () => { setSelected([]); setDrawn([]); setMessage('Choose exactly five numbers, then draw ten.'); };
  return <div className={panelClass}>
    <Instructions>Pick five numbers from 1–25. The demo draws ten unique numbers and awards three practice points per hit.</Instructions>
    <div className="my-3 grid grid-cols-5 gap-1.5">{Array.from({ length: 25 }, (_, i) => i + 1).map((n) => { const isSelected = selected.includes(n); const isDrawn = drawn.includes(n); return <button key={n} type="button" onClick={() => toggle(n)} className={`aspect-square rounded-lg border text-[10px] font-bold ${isSelected ? 'border-amber-300 bg-amber-400 text-zinc-950' : isDrawn ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-100' : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:bg-zinc-800'}`}>{n}</button>; })}</div>
    <p className="mb-3 min-h-5 text-center text-[10px] text-zinc-300">{message}</p><div className="flex justify-center gap-2"><ActionButton onClick={draw}>Draw numbers</ActionButton><button type="button" onClick={reset} className={secondaryClass}>Clear</button></div>
  </div>;
}

const FISH = [{ name: 'Carp', points: 3, emoji: '🐟' }, { name: 'Golden koi', points: 8, emoji: '🐠' }, { name: 'Tuna', points: 5, emoji: '🐡' }, { name: 'Rare ray', points: 12, emoji: '🦈' }];
function FishingGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const [catchResult, setCatchResult] = useState<typeof FISH[number] | null>(null);
  const [message, setMessage] = useState('Cast your line and see what bites.');
  const [casts, setCasts] = useState(0);
  const cast = () => {
    setCasts((n) => n + 1);
    if (Math.random() < 0.2) { setCatchResult(null); setMessage('Nothing bit this time. Cast again.'); return; }
    const fish = pick(FISH);
    setCatchResult(fish); onAwardPoints(fish.points); setMessage(`${fish.name} caught! +${fish.points} practice points.`);
  };
  return <div className={`${panelClass} text-center`}>
    <Instructions>Cast a line. Sometimes the fish get away; a catch earns local practice points only.</Instructions>
    <div className="my-5 flex h-28 items-center justify-center rounded-2xl border border-sky-500/15 bg-gradient-to-b from-sky-950/40 to-zinc-950 text-6xl">{catchResult?.emoji ?? '🌊'}</div>
    <p className="mb-2 min-h-5 text-[10px] text-zinc-300">{message}</p><p className="mb-3 text-[9px] text-zinc-600">Casts: {casts}</p><ActionButton onClick={cast}>Cast line</ActionButton>
  </div>;
}

function PenaltyGame({ gameName, onAwardPoints }: { gameName: string; onAwardPoints: (points: number) => void }) {
  const shotsTotal = 5;
  const [shots, setShots] = useState(0);
  const [goals, setGoals] = useState(0);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState('Pick a corner and take five shots.');
  const shoot = (direction: string) => {
    if (done) return;
    const goalie = pick(['Left', 'Center', 'Right']);
    const goal = direction !== goalie;
    const nextGoals = goals + (goal ? 1 : 0);
    const nextShots = shots + 1;
    setGoals(nextGoals); setShots(nextShots);
    if (nextShots >= shotsTotal) {
      setDone(true);
      onAwardPoints(nextGoals * 4);
      setMessage(`${goal ? 'Goal!' : 'Saved!'} Shootout finished: ${nextGoals}/${shotsTotal} goals · +${nextGoals * 4} practice points.`);
    } else setMessage(`${goal ? 'Goal!' : `Saved by the ${goalie.toLowerCase()} keeper.`} ${shotsTotal - nextShots} shots left.`);
  };
  const reset = () => { setShots(0); setGoals(0); setDone(false); setMessage('Pick a corner and take five shots.'); };
  return <div className={panelClass}>
    <Instructions>{gameName === 'Penalty Shootout' ? 'Take five shots against a computer goalkeeper in a quick shootout.' : 'Choose where to place each penalty. The keeper guesses a direction.'}</Instructions>
    <div className="my-3 flex justify-between rounded-xl bg-zinc-950 p-3 text-[10px] text-zinc-400"><span>Shot {Math.min(shots + 1, shotsTotal)}/{shotsTotal}</span><b className="text-emerald-200">Goals {goals}</b></div>
    <div className="grid grid-cols-3 gap-2">{['Left', 'Center', 'Right'].map((direction) => <ActionButton key={direction} onClick={() => shoot(direction)} disabled={done} className="px-2">Shoot {direction}</ActionButton>)}</div>
    <p className="my-3 min-h-8 text-center text-[10px] text-zinc-300">{message}</p><div className="text-center"><button type="button" onClick={reset} className={secondaryClass}>New shootout</button></div>
  </div>;
}

function KnockoutGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const directions = ['Left', 'Center', 'Right'];
  const [shots, setShots] = useState(0);
  const [baskets, setBaskets] = useState(0);
  const [points, setPoints] = useState(0);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState('Choose an open lane and make ten shots.');
  const shoot = (direction: string) => {
    if (done) return;
    const defender = pick(directions);
    const scored = direction !== defender;
    const nextBaskets = baskets + (scored ? 1 : 0);
    const nextPoints = points + (scored ? 2 : 0);
    const nextShots = shots + 1;
    setBaskets(nextBaskets); setPoints(nextPoints); setShots(nextShots);
    if (nextShots === 10) { setDone(true); onAwardPoints(nextPoints); setMessage(`${scored ? 'Bucket!' : 'Blocked.'} Final: ${nextBaskets}/10 made · +${nextPoints} practice points.`); }
    else setMessage(`${scored ? 'Bucket!' : `Blocked by the ${defender.toLowerCase()} defender.`} ${10 - nextShots} shots left.`);
  };
  const reset = () => { setShots(0); setBaskets(0); setPoints(0); setDone(false); setMessage('Choose an open lane and make ten shots.'); };
  return <div className={panelClass}>
    <Instructions>Play a ten-shot arcade round. Choose a lane different from the defender's guess to score two points.</Instructions>
    <div className="my-3 flex justify-between rounded-xl bg-zinc-950 p-3 text-[10px] text-zinc-400"><span>Shots {shots}/10</span><b className="text-amber-200">Baskets {baskets} · {points} pts</b></div>
    <div className="grid grid-cols-3 gap-2">{directions.map((direction) => <ActionButton key={direction} onClick={() => shoot(direction)} disabled={done} className="px-2">Shoot {direction}</ActionButton>)}</div>
    <p className="my-3 min-h-8 text-center text-[10px] text-zinc-300">{message}</p><div className="text-center"><button type="button" onClick={reset} className={secondaryClass}>New round</button></div>
  </div>;
}

function FootballGame({ gameName, onAwardPoints }: { gameName: string; onAwardPoints: (points: number) => void }) {
  const [guess, setGuess] = useState<'Home' | 'Draw' | 'Away'>('Home');
  const [score, setScore] = useState<[number, number] | null>(null);
  const [message, setMessage] = useState('Pick a result, then simulate a short match.');
  const duration = gameName.match(/(\d+) min/)?.[1] ?? '?';
  const play = () => {
    const next: [number, number] = [randInt(5), randInt(5)];
    setScore(next);
    const result = next[0] === next[1] ? 'Draw' : next[0] > next[1] ? 'Home' : 'Away';
    if (result === guess) { onAwardPoints(10); setMessage(`${result} result predicted correctly! +10 practice points.`); }
    else setMessage(`${result} won this simulated ${duration}-minute match. Try again.`);
  };
  return <div className={panelClass}>
    <Instructions>Predict Home, Draw, or Away, then generate a fictional {duration}-minute football score. This is not a live feed or sportsbook.</Instructions>
    <div className="my-3 flex justify-center gap-2">{(['Home', 'Draw', 'Away'] as const).map((value) => <ChoiceButton key={value} selected={guess === value} onClick={() => setGuess(value)}>{value}</ChoiceButton>)}</div>
    <div className="my-4 rounded-xl bg-zinc-950 p-4 text-center"><div className="text-[9px] uppercase tracking-wider text-zinc-500">Local match simulation</div><div className="mt-2 text-3xl font-black text-white">{score ? `${score[0]} — ${score[1]}` : 'Home — Away'}</div></div>
    <p className="mb-3 min-h-8 text-center text-[10px] text-zinc-300">{message}</p><div className="text-center"><ActionButton onClick={play}>Simulate match</ActionButton></div>
  </div>;
}

function CricketGame({ gameName, onAwardPoints }: { gameName: string; onAwardPoints: (points: number) => void }) {
  const overs = Number(gameName.match(/(\d+) overs/)?.[1] ?? 3);
  const totalBalls = overs * 6;
  const [balls, setBalls] = useState(0);
  const [runs, setRuns] = useState(0);
  const [wickets, setWickets] = useState(0);
  const [done, setDone] = useState(false);
  const [last, setLast] = useState('Choose a batting shot to start.');
  const playBall = (style: 'Defend' | 'Drive' | 'Big hit') => {
    if (done) return;
    const r = Math.random();
    let outcome: number | 'W';
    if (style === 'Defend') outcome = r < 0.06 ? 'W' : [0, 0, 1, 1, 2][randInt(5)];
    else if (style === 'Drive') outcome = r < 0.1 ? 'W' : [1, 2, 3, 4, 4, 6][randInt(6)];
    else outcome = r < 0.18 ? 'W' : [0, 1, 2, 4, 6, 6][randInt(6)];
    const nextBalls = balls + 1;
    const nextWickets = wickets + (outcome === 'W' ? 1 : 0);
    const nextRuns = runs + (typeof outcome === 'number' ? outcome : 0);
    setBalls(nextBalls); setWickets(nextWickets); setRuns(nextRuns);
    const label = outcome === 'W' ? 'Wicket!' : `${outcome} run${outcome === 1 ? '' : 's'}.`;
    if (nextBalls >= totalBalls || nextWickets >= 10) {
      setDone(true); onAwardPoints(Math.max(1, Math.floor(nextRuns / 2)));
      setLast(`${label} Innings complete: ${nextRuns}/${nextWickets} · +${Math.max(1, Math.floor(nextRuns / 2))} practice points.`);
    } else setLast(label);
  };
  const reset = () => { setBalls(0); setRuns(0); setWickets(0); setDone(false); setLast('Choose a batting shot to start.'); };
  return <div className={panelClass}>
    <Instructions>Play a short batting innings. Safer shots reduce wicket risk; big hits can score more. One ball per tap.</Instructions>
    <div className="my-3 rounded-xl bg-zinc-950 p-3 text-center"><div className="text-[9px] text-zinc-500">{gameName}</div><div className="mt-1 text-xl font-black text-white">{runs}/{wickets}</div><div className="text-[9px] text-zinc-500">Over {Math.floor(balls / 6)}.{balls % 6} of {overs}</div></div>
    <div className="grid grid-cols-3 gap-2"><ActionButton onClick={() => playBall('Defend')} disabled={done} className="px-2">Defend</ActionButton><ActionButton onClick={() => playBall('Drive')} disabled={done} className="px-2">Drive</ActionButton><ActionButton onClick={() => playBall('Big hit')} disabled={done} className="px-2">Big hit</ActionButton></div>
    <p className="my-3 min-h-8 text-center text-[10px] text-zinc-300">{last}</p><div className="text-center"><button type="button" onClick={reset} className={secondaryClass}>New innings</button></div>
  </div>;
}

function BasketballGame({ onAwardPoints }: { onAwardPoints: (points: number) => void }) {
  const totalShots = 10;
  const [shots, setShots] = useState(0);
  const [score, setScore] = useState(0);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState('Choose a two-point or three-point shot.');
  const shoot = (kind: '2PT' | '3PT') => {
    if (done) return;
    const success = Math.random() < (kind === '2PT' ? 0.65 : 0.38);
    const nextScore = score + (success ? kind === '2PT' ? 2 : 3 : 0);
    const nextShots = shots + 1;
    setScore(nextScore); setShots(nextShots);
    if (nextShots >= totalShots) { setDone(true); onAwardPoints(nextScore); setMessage(`${success ? 'Swish!' : 'Missed.'} Final score ${nextScore}. +${nextScore} practice points.`); }
    else setMessage(success ? `Swish! ${kind} made.` : `${kind} missed.`);
  };
  const reset = () => { setShots(0); setScore(0); setDone(false); setMessage('Choose a two-point or three-point shot.'); };
  return <div className={panelClass}>
    <Instructions>Take ten shots in a quick local basketball challenge. Two-pointers are easier than three-pointers.</Instructions>
    <div className="my-3 flex justify-between rounded-xl bg-zinc-950 p-3 text-[10px] text-zinc-400"><span>Shot {shots}/{totalShots}</span><b className="text-amber-200">Score {score}</b></div>
    <div className="flex justify-center gap-2"><ActionButton onClick={() => shoot('2PT')} disabled={done}>Shoot 2PT</ActionButton><ActionButton onClick={() => shoot('3PT')} disabled={done}>Shoot 3PT</ActionButton></div>
    <p className="my-3 min-h-8 text-center text-[10px] text-zinc-300">{message}</p><div className="text-center"><button type="button" onClick={reset} className={secondaryClass}>New game</button></div>
  </div>;
}

function RaceGame({ gameName, onAwardPoints }: { gameName: string; onAwardPoints: (points: number) => void }) {
  const racers = gameName.startsWith('Horse') ? ['Comet', 'Thunder', 'Blaze', 'Willow'] : gameName.startsWith('Grey') ? ['Dash', 'Rocket', 'Shadow', 'Flash'] : ['Rider A', 'Rider B', 'Rider C', 'Rider D'];
  const [chosen, setChosen] = useState(0);
  const [result, setResult] = useState<number[] | null>(null);
  const [message, setMessage] = useState('Choose a racer, then run the demo race.');
  const run = () => {
    const times = racers.map(() => 7 + Math.random() * 5);
    const winner = times.indexOf(Math.min(...times));
    setResult(times);
    if (winner === chosen) { onAwardPoints(15); setMessage(`${racers[winner]} won! +15 practice points.`); }
    else setMessage(`${racers[winner]} won this simulated race. Pick again for another run.`);
  };
  const reset = () => { setResult(null); setMessage('Choose a racer, then run the demo race.'); };
  return <div className={panelClass}>
    <Instructions>{gameName} local race simulation. Pick one racer before the start, then see the generated finish order.</Instructions>
    <div className="my-3 space-y-1.5">{racers.map((racer, i) => <ChoiceButton key={racer} selected={chosen === i} onClick={() => { setChosen(i); setResult(null); }}><span className="flex w-full items-center justify-between gap-2"><span>{racer}</span>{result && <span className="text-[9px]">{result[i].toFixed(2)}s</span>}</span></ChoiceButton>)}</div>
    {result && <div className="mb-3 space-y-1">{racers.map((racer, i) => <div key={racer} className="flex items-center gap-2 text-[9px] text-zinc-400"><span className="w-14 truncate">{racer}</span><div className="h-2 flex-1 overflow-hidden rounded-full bg-zinc-800"><div className="h-full rounded-full bg-amber-400" style={{ width: `${Math.max(10, 100 - ((result[i] - Math.min(...result)) / 5) * 90)}%` }} /></div></div>)}</div>}
    <p className="mb-3 min-h-8 text-center text-[10px] text-zinc-300">{message}</p><div className="text-center"><ActionButton onClick={run}>Run race</ActionButton>{result && <button type="button" onClick={reset} className={`${secondaryClass} ml-2`}>Reset</button>}</div>
  </div>;
}
