import { createHmac, randomBytes } from 'node:crypto';
import { BOOSTPAY_GAME_NAMES, FREEPLAY_KIND_BY_GAME_NAME, VPS_GAMES, getFreePlayKind } from './free-play-catalog';
import type { FreePlayKind } from './free-play-catalog';
import type { FreePlayAction, PublicFreePlaySession, FreePlayStatus } from './free-play-types';

// Standalone server-side game logic for Free Play. Deliberately has no wallet,
// ledger, stake, deposit, withdrawal, or prize-settlement dependency.
const SESSION_TTL_MS = 60 * 60 * 1000;
export const FREE_PLAY_MAX_SESSIONS_PER_USER = 4;
export const FREE_PLAY_MAX_SESSIONS = 5000;
const MAX_ACTION_CACHE = 32;
const MAX_SCORE = 1_000_000;
const sessions = new Map<string, EngineSession>();

type Card = { rank: number; suit: string };
type EngineSession = {
  id: string;
  userId: string;
  gameName: string;
  kind: FreePlayKind;
  score: number;
  status: FreePlayStatus;
  message: string;
  data: Record<string, any>;
  seed: Buffer;
  nonce: number;
  createdAt: number;
  expiresAt: number;
  actionCache: Map<string, PublicFreePlaySession>;
};

export type PersistedFreePlaySession = Omit<EngineSession, 'seed' | 'actionCache'> & {
  seed: string;
  actionCache: Array<[string, PublicFreePlaySession]>;
};

export class FreePlayEngineError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'FreePlayEngineError';
    this.statusCode = statusCode;
  }
}

const QUIZ = [
  { q: 'Which planet is known as the Red Planet?', options: ['Venus', 'Mars', 'Jupiter', 'Mercury'], answer: 'Mars' },
  { q: 'How many sides does a hexagon have?', options: ['Five', 'Six', 'Seven', 'Eight'], answer: 'Six' },
  { q: 'What is the capital of Bangladesh?', options: ['Chattogram', 'Dhaka', 'Khulna', 'Sylhet'], answer: 'Dhaka' },
  { q: 'Which is the largest ocean on Earth?', options: ['Atlantic', 'Indian', 'Pacific', 'Arctic'], answer: 'Pacific' },
  { q: 'What is 9 × 7?', options: ['56', '63', '72', '79'], answer: '63' },
  { q: 'Which gas do plants absorb from the air?', options: ['Oxygen', 'Nitrogen', 'Carbon dioxide', 'Helium'], answer: 'Carbon dioxide' },
  { q: 'How many minutes are in one hour?', options: ['50', '60', '70', '100'], answer: '60' },
  { q: 'Which instrument has black and white keys?', options: ['Flute', 'Piano', 'Drum', 'Violin'], answer: 'Piano' },
] as const;

const SUITS = ['♠', '♥', '♦', '♣'];
const SAFE_ROULETTE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const SLOT_SYMBOLS: Record<string, string[]> = {
  'Ace Cascade': ['A', 'K', 'Q', 'J', '♠', '♥', '♦', 'W'],
  'Golden Temple': ['🪷', '🐘', '🔔', '💎', '👑', '☀️', 'W', 'S'],
  'Fruit 777': ['7️⃣', '🔔', '🍉', '🍇', '🍊', '🍒', '🍋', 'W', 'S'],
  'Ace Cascade Gold': ['A', 'K', 'Q', 'J', 'G', '💎', 'W', 'C'],
  Knockout: ['🏀', '🔔', 'K', 'Q', 'J', '10', 'W', 'S'],
};
const SLOT_WEIGHTS: Record<string, number[]> = {
  'Ace Cascade': [7, 9, 10, 11, 12, 12, 12, 3],
  'Golden Temple': [7, 9, 10, 11, 12, 12, 3, 4],
  'Fruit 777': [4, 7, 8, 10, 13, 14, 14, 4, 4],
  'Ace Cascade Gold': [7, 9, 10, 11, 12, 12, 3, 4],
  Knockout: [8, 5, 8, 10, 11, 11, 3, 4],
};
const SLOT_LINES = [
  [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2],
  [0, 1, 2, 1, 0], [2, 1, 0, 1, 2], [0, 0, 1, 2, 2],
  [2, 2, 1, 0, 0], [1, 0, 1, 2, 1], [1, 2, 1, 0, 1], [1, 0, 0, 0, 1],
];
const FISH = [
  { name: 'Piranha', multiplier: 0.5, weight: 28 }, { name: 'Boot', multiplier: 1, weight: 16 },
  { name: 'Sardine', multiplier: 1.2, weight: 20 }, { name: 'Perch', multiplier: 1.5, weight: 15 },
  { name: 'Puffer', multiplier: 2, weight: 10 }, { name: 'Tuna', multiplier: 2.5, weight: 6 },
  { name: 'Squid', multiplier: 3, weight: 3 }, { name: 'Marlin', multiplier: 4, weight: 1.4 },
  { name: 'Golden fish', multiplier: 5, weight: 0.6 },
];

function digest(session: EngineSession): Buffer {
  const out = createHmac('sha256', session.seed).update(String(session.nonce)).digest();
  session.nonce += 1;
  return out;
}
function randInt(session: EngineSession, maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive < 1) throw new Error('Invalid random range.');
  const range = 0x1_0000_0000;
  const limit = Math.floor(range / maxExclusive) * maxExclusive;
  let n = digest(session).readUInt32BE(0);
  while (n >= limit) n = digest(session).readUInt32BE(0);
  return n % maxExclusive;
}
function randFloat(session: EngineSession): number { return digest(session).readUInt32BE(0) / 0x1_0000_0000; }
function choice<T>(session: EngineSession, values: readonly T[]): T { return values[randInt(session, values.length)]!; }
function shuffle<T>(session: EngineSession, values: T[]): T[] {
  const out = [...values];
  for (let i = out.length - 1; i > 0; i -= 1) { const j = randInt(session, i + 1); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return out;
}
function sample(session: EngineSession, size: number, count: number): number[] {
  return shuffle(session, Array.from({ length: size }, (_, i) => i)).slice(0, count);
}
function weightedIndex(session: EngineSession, weights: number[]): number {
  const sum = weights.reduce((a, b) => a + b, 0);
  let value = randFloat(session) * sum;
  for (let i = 0; i < weights.length; i += 1) { value -= weights[i]!; if (value < 0) return i; }
  return weights.length - 1;
}
function card(session: EngineSession): Card { return { rank: randInt(session, 13) + 1, suit: choice(session, SUITS) }; }
function shuffledDeck(session: EngineSession, decks = 1): Card[] {
  return shuffle(session, Array.from({ length: 52 * decks }, (_, i) => ({ rank: i % 13 + 1, suit: SUITS[Math.floor(i / 13) % 4]! })));
}
function handValue(cards: Card[]): number {
  let sum = 0; let aces = 0;
  for (const c of cards) { if (c.rank === 1) { sum += 11; aces += 1; } else sum += Math.min(c.rank, 10); }
  while (sum > 21 && aces) { sum -= 10; aces -= 1; }
  return sum;
}
function baccaratCardValue(rank: number): number { return rank === 1 ? 1 : rank >= 10 ? 0 : rank; }
function baccaratTotal(cards: Card[]): number { return cards.reduce((n, c) => n + baccaratCardValue(c.rank), 0) % 10; }
function cardLabel(c: Card): string { return `${c.rank === 1 ? 'A' : c.rank === 11 ? 'J' : c.rank === 12 ? 'Q' : c.rank === 13 ? 'K' : c.rank}${c.suit}`; }
function pickActionIndex(action: FreePlayAction, field: string, max: number): number {
  const value = action[field];
  if (!Number.isInteger(value) || Number(value) < 0 || Number(value) >= max) throw new FreePlayEngineError(`Choose a valid ${field}.`);
  return Number(value);
}
function award(session: EngineSession, amount: number): number {
  const safe = Math.max(0, Math.min(MAX_SCORE, Math.floor(Number.isFinite(amount) ? amount : 0)));
  session.score = Math.min(MAX_SCORE, session.score + safe);
  return safe;
}
function fail(message: string): never { throw new FreePlayEngineError(message); }

function makeInitialData(session: EngineSession): Record<string, any> {
  switch (session.kind) {
    case 'ludo': return { player: [-1, -1, -1, -1], cpu: [-1, -1, -1, -1], turn: 'player', awaitingToken: false, availableTokens: [], pendingDie: null, lastRoll: null, cpuLastRoll: null };
    case 'wheel': return { spins: 0, lastResult: null, lastPoints: 0 };
    case 'quiz': return { index: 0, correct: 0, answered: false, deadline: Date.now() + 15_000, message: 'Choose an answer.' };
    case 'crash': return { running: false, multiplier: 1, crashAt: null, startedAt: null, message: 'Start a round and cash out before the simulated crash.' };
    case 'chicken': return { step: 0, maxSteps: 10, choices: 5, done: false, lastPick: null, outcome: null };
    case 'tower': return { step: 0, maxSteps: 10, choices: 5, safeSlots: sample(session, 5, 3), done: false, lastPick: null, outcome: null };
    case 'mines': return { size: 5, mineCount: 5, mines: sample(session, 25, 5), revealed: [], safeCount: 0, done: false };
    case 'crystal': return { spins: 0, last: null };
    case 'plinko': return { lastPath: null, bucket: null, lastPoints: 0, drops: 0 };
    case 'dice': return { guess: 'under', dice: null, total: null, lastPoints: 0 };
    case 'thimbles': return { ball: randInt(session, 3), chosen: null, done: false };
    case 'roulette': return { guess: 'red', number: null, color: null, lastPoints: 0 };
    case 'memory': return { board: shuffle(session, ['💎', '🍀', '🌟', '🍒', '🔔', '🪙', '💎', '🍀', '🌟', '🍒', '🔔', '🪙']), flipped: [], matched: [], moves: 0, mismatchAt: null, done: false };
    case 'slots': return { grid: null, wins: [], cascades: 0, bonus: 0, spins: 0, lastPoints: 0 };
    case 'blackjack': return { deck: [], player: [], dealer: [], status: 'ready', message: 'Deal to begin a hand.' };
    case 'baccarat': return { prediction: 'Player', player: [], banker: [], winner: null, playerTotal: null, bankerTotal: null };
    case 'dragon-tiger': return { prediction: 'Dragon', dragon: null, tiger: null, winner: null };
    case 'andar-bahar': return { prediction: 'Andar', joker: null, count: 0, shown: [], winner: null };
    case 'hilo': return { rank: randInt(session, 13) + 1, streak: 0, done: false, lastRank: null };
    case 'keno': return { picks: [], drawn: [], hits: 0, lastPoints: 0 };
    case 'fishing': return { casts: 0, fish: [], totalMultiplier: 1, done: false, lastCatch: null };
    case 'penalty': return { shots: 0, goals: 0, zones: 10, done: false, last: null };
    case 'knockout': return { grid: null, wins: [], cascades: 0, bonus: 0, spins: 0, lastPoints: 0 };
    case 'football': return { prediction: 'Home', scoreline: null, result: null, rounds: 0 };
    case 'cricket': return { overs: Number(session.gameName.match(/(\d+) overs/)?.[1] ?? 3), balls: 0, runs: 0, wickets: 0, done: false, last: null };
    case 'basketball': return { shots: 0, score: 0, done: false, last: null };
    case 'race': return { racers: racersFor(session.gameName), selected: 0, times: null, winner: null, races: 0 };
  }
}

function newSeed(session: EngineSession) { session.seed = randomBytes(32); session.nonce = 0; }
function resetRound(session: EngineSession) {
  newSeed(session);
  session.status = 'ready';
  session.data = makeInitialData(session);
  session.message = 'New free-play round ready.';
}

function racersFor(gameName: string): string[] {
  if (gameName.startsWith('Horse')) return ['Comet', 'Thunder', 'Blaze', 'Willow'];
  if (gameName.startsWith('Grey')) return ['Dash', 'Rocket', 'Shadow', 'Flash'];
  if (gameName.startsWith('Speedway')) return ['Rider A', 'Rider B', 'Rider C', 'Rider D'];
  return ['Falcon', 'Comet', 'Rocket', 'Blaze'];
}

function publicState(session: EngineSession): Record<string, unknown> {
  const d = session.data;
  switch (session.kind) {
    case 'ludo': return { player: [...d.player], cpu: [...d.cpu], turn: d.turn, awaitingToken: d.awaitingToken, availableTokens: [...d.availableTokens], pendingDie: d.pendingDie, lastRoll: d.lastRoll, cpuLastRoll: d.cpuLastRoll, finish: 56 };
    case 'wheel': return { spins: d.spins, lastResult: d.lastResult, lastPoints: d.lastPoints };
    case 'quiz': { const q = QUIZ[d.index]!; return { index: d.index, total: QUIZ.length, correct: d.correct, question: q.q, options: [...q.options], answered: d.answered, answer: d.answered ? q.answer : null, secondsLeft: Math.max(0, Math.ceil((d.deadline - Date.now()) / 1000)) }; }
    case 'crash': return { running: d.running, multiplier: d.multiplier, message: d.message };
    case 'chicken': return { step: d.step, maxSteps: d.maxSteps, choices: d.choices, done: d.done, outcome: d.outcome };
    case 'tower': return { step: d.step, maxSteps: d.maxSteps, choices: d.choices, done: d.done, outcome: d.outcome };
    case 'mines': return { size: d.size, mineCount: d.mineCount, safeCount: d.safeCount, done: d.done, revealed: d.revealed.map((i: number) => ({ index: i, safe: !d.mines.includes(i) })), hazards: d.done ? [...d.mines] : undefined };
    case 'crystal': return { spins: d.spins, last: d.last };
    case 'plinko': return { lastPath: d.lastPath, bucket: d.bucket, lastPoints: d.lastPoints, drops: d.drops };
    case 'dice': return { guess: d.guess, dice: d.dice, total: d.total, lastPoints: d.lastPoints };
    case 'thimbles': return { chosen: d.chosen, found: d.done ? d.ball : null, done: d.done };
    case 'roulette': return { guess: d.guess, number: d.number, color: d.color, lastPoints: d.lastPoints };
    case 'memory': { const visible = new Set([...d.flipped, ...d.matched]); return { board: d.board.map((s: string, i: number) => visible.has(i) ? s : null), flipped: [...d.flipped], matched: [...d.matched], moves: d.moves, mismatchPending: d.mismatchAt !== null, done: d.done }; }
    case 'slots': return { grid: d.grid, wins: d.wins, cascades: d.cascades, bonus: d.bonus, spins: d.spins, lastPoints: d.lastPoints };
    case 'blackjack': return { player: d.player.map(cardLabel), dealer: d.dealer.map((c: Card, i: number) => d.status === 'playing' && i === 1 ? null : cardLabel(c)), playerTotal: handValue(d.player), dealerTotal: d.status === 'playing' ? null : handValue(d.dealer), status: d.status };
    case 'baccarat': return { prediction: d.prediction, player: d.player.map(cardLabel), banker: d.banker.map(cardLabel), playerTotal: d.playerTotal, bankerTotal: d.bankerTotal, winner: d.winner };
    case 'dragon-tiger': return { prediction: d.prediction, dragon: d.dragon ? cardLabel(d.dragon) : null, tiger: d.tiger ? cardLabel(d.tiger) : null, winner: d.winner };
    case 'andar-bahar': return { prediction: d.prediction, joker: d.joker ? cardLabel(d.joker) : null, count: d.count, shown: [...d.shown], winner: d.winner };
    case 'hilo': return { rank: d.rank, streak: d.streak, done: d.done, lastRank: d.lastRank };
    case 'keno': return { picks: [...d.picks], drawn: [...d.drawn], hits: d.hits, lastPoints: d.lastPoints };
    case 'fishing': return { casts: d.casts, fish: [...d.fish], totalMultiplier: d.totalMultiplier, done: d.done, lastCatch: d.lastCatch };
    case 'penalty': return { shots: d.shots, goals: d.goals, zones: d.zones, done: d.done, last: d.last };
    case 'knockout': return { grid: d.grid, wins: d.wins, cascades: d.cascades, bonus: d.bonus, spins: d.spins, lastPoints: d.lastPoints };
    case 'football': return { prediction: d.prediction, scoreline: d.scoreline, result: d.result, rounds: d.rounds };
    case 'cricket': return { overs: d.overs, balls: d.balls, runs: d.runs, wickets: d.wickets, done: d.done, last: d.last };
    case 'basketball': return { shots: d.shots, score: d.score, done: d.done, last: d.last };
    case 'race': return { racers: [...d.racers], selected: d.selected, times: d.times, winner: d.winner, races: d.races };
  }
}

function advanceSession(session: EngineSession) {
  const d = session.data;
  if (session.kind === 'crash' && d.running) {
    const current = Math.exp(((Date.now() - d.startedAt) / 1000) * 0.42);
    if (current >= d.crashAt) {
      d.multiplier = d.crashAt;
      d.running = false;
      session.status = 'finished';
      session.message = `Crash at ${d.crashAt.toFixed(2)}×.`;
      d.message = session.message;
    } else d.multiplier = current;
  }
  if (session.kind === 'quiz' && !d.answered && Date.now() >= d.deadline) {
    d.answered = true;
    d.message = `Time is up. The answer is ${QUIZ[d.index]!.answer}.`;
    session.message = d.message;
  }
}

export function freePlayGameCatalog() {
  return [...BOOSTPAY_GAME_NAMES.map((name) => ({ name, kind: getFreePlayKind(name)! })), ...VPS_GAMES.map((game) => ({ name: game.name, kind: getFreePlayKind(game.name)! }))];
}

export function createFreePlaySession(userId: string, gameName: string, options: { enforceLocalLimits?: boolean } = {}): PublicFreePlaySession {
  if (!userId) throw new FreePlayEngineError('Sign in to play Free Play.', 401);
  const kind = getFreePlayKind(gameName);
  if (!kind) throw new FreePlayEngineError('This title is not in the Free Play catalog.', 404);
  purgeExpiredSessions();
  if (options.enforceLocalLimits !== false) {
    const userCount = [...sessions.values()].filter((s) => s.userId === userId).length;
    if (userCount >= FREE_PLAY_MAX_SESSIONS_PER_USER) throw new FreePlayEngineError('Close an open game before starting another.', 429);
    if (sessions.size >= FREE_PLAY_MAX_SESSIONS) throw new FreePlayEngineError('Free Play is busy. Try again shortly.', 503);
  }
  const now = Date.now();
  const session: EngineSession = {
    id: randomBytes(24).toString('base64url'), userId, gameName, kind, score: 0, status: 'ready',
    message: 'Free-play round ready.', data: {}, seed: randomBytes(32), nonce: 0,
    createdAt: now, expiresAt: now + SESSION_TTL_MS, actionCache: new Map(),
  };
  session.data = makeInitialData(session);
  sessions.set(session.id, session);
  return toPublicSession(session);
}

export function serializeFreePlaySession(id: string): PersistedFreePlaySession | null {
  const session = sessions.get(id);
  if (!session) return null;
  const copiedData = JSON.parse(JSON.stringify(session.data)) as Record<string, any>;
  const actionCache = [...session.actionCache.entries()].map(([key, value]) => [key, JSON.parse(JSON.stringify(value)) as PublicFreePlaySession] as [string, PublicFreePlaySession]);
  return {
    id: session.id, userId: session.userId, gameName: session.gameName, kind: session.kind,
    score: session.score, status: session.status, message: session.message, data: copiedData,
    seed: session.seed.toString('base64url'), nonce: session.nonce, createdAt: session.createdAt,
    expiresAt: session.expiresAt, actionCache,
  };
}

export function serializeAllFreePlaySessions(): PersistedFreePlaySession[] {
  return [...sessions.keys()].map((id) => serializeFreePlaySession(id)).filter((x): x is PersistedFreePlaySession => !!x);
}

export function restoreFreePlaySession(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const saved = value as Partial<PersistedFreePlaySession>;
  if (typeof saved.id !== 'string' || !/^[A-Za-z0-9_-]{20,80}$/.test(saved.id)) return false;
  if (typeof saved.userId !== 'string' || !saved.userId || typeof saved.gameName !== 'string') return false;
  const kind = getFreePlayKind(saved.gameName);
  if (!kind || saved.kind !== kind) return false;
  if (!['ready', 'playing', 'finished'].includes(String(saved.status))) return false;
  if (!Number.isFinite(saved.score) || Number(saved.score) < 0 || Number(saved.score) > MAX_SCORE) return false;
  if (typeof saved.message !== 'string' || !saved.data || typeof saved.data !== 'object' || Array.isArray(saved.data)) return false;
  if (typeof saved.seed !== 'string' || !Number.isSafeInteger(saved.nonce) || Number(saved.nonce) < 0) return false;
  if (!Number.isFinite(saved.createdAt) || !Number.isFinite(saved.expiresAt)) return false;
  const seed = Buffer.from(saved.seed, 'base64url');
  if (seed.length !== 32) return false;
  const actionCache = new Map<string, PublicFreePlaySession>();
  if (Array.isArray(saved.actionCache)) {
    for (const entry of saved.actionCache.slice(-MAX_ACTION_CACHE)) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[1] || typeof entry[1] !== 'object') continue;
      actionCache.set(entry[0], entry[1] as PublicFreePlaySession);
    }
  }
  sessions.set(saved.id, {
    id: saved.id, userId: saved.userId, gameName: saved.gameName, kind, score: Number(saved.score),
    status: saved.status as FreePlayStatus, message: saved.message, data: saved.data as Record<string, any>,
    seed, nonce: Number(saved.nonce), createdAt: Number(saved.createdAt), expiresAt: Number(saved.expiresAt), actionCache,
  });
  return true;
}

export function forgetFreePlaySession(id: string): void { sessions.delete(id); }
export function clearFreePlaySessions(): void { sessions.clear(); }

export function getFreePlaySession(userId: string, id: string): PublicFreePlaySession {
  const session = ownedSession(userId, id);
  advanceSession(session);
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  return toPublicSession(session);
}

export function actOnFreePlaySession(userId: string, id: string, action: FreePlayAction): PublicFreePlaySession {
  const session = ownedSession(userId, id);
  if (!action || typeof action !== 'object' || Array.isArray(action) || typeof action.type !== 'string') throw new FreePlayEngineError('Invalid game action.');
  const actionId = typeof action.actionId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(action.actionId) ? action.actionId : '';
  if (actionId && session.actionCache.has(actionId)) return session.actionCache.get(actionId)!;
  advanceSession(session);
  if (action.type === 'reset') {
    resetRound(session);
  } else {
    if (session.status === 'finished') throw new FreePlayEngineError('This round is finished. Start a new round.', 409);
    transition(session, action);
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  const result = toPublicSession(session);
  if (actionId) {
    session.actionCache.set(actionId, result);
    while (session.actionCache.size > MAX_ACTION_CACHE) session.actionCache.delete(session.actionCache.keys().next().value!);
  }
  return result;
}

export function closeFreePlaySession(userId: string, id: string): void {
  const session = ownedSession(userId, id);
  sessions.delete(session.id);
}

function ownedSession(userId: string, id: string): EngineSession {
  const session = sessions.get(id);
  if (!session || session.expiresAt < Date.now()) {
    if (session) sessions.delete(id);
    throw new FreePlayEngineError('This game session expired. Open the game again.', 404);
  }
  if (session.userId !== userId) throw new FreePlayEngineError('This game session belongs to a different account.', 403);
  return session;
}
function purgeExpiredSessions() {
  const now = Date.now();
  for (const [id, session] of sessions) if (session.expiresAt < now) sessions.delete(id);
}
function toPublicSession(session: EngineSession): PublicFreePlaySession {
  advanceSession(session);
  return {
    id: session.id,
    gameName: session.gameName,
    kind: session.kind,
    status: session.status,
    score: session.score,
    message: session.message || session.data.message || '',
    state: publicState(session),
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
  };
}

function transition(session: EngineSession, action: FreePlayAction) {
  const type = action.type;
  const d = session.data;
  switch (session.kind) {
    case 'ludo': return ludoAction(session, type, action);
    case 'wheel':
      if (type !== 'spin') return fail('Spin the wheel to play.');
      return wheelSpin(session);
    case 'quiz':
      if (type === 'answer') return quizAnswer(session, action);
      if (type === 'next') return quizNext(session);
      return fail('Choose an answer or move to the next question.');
    case 'crash':
      if (type === 'start') return crashStart(session);
      if (type === 'cashout') return crashCashout(session);
      if (type === 'poll') { advanceSession(session); return; }
      return fail('Start a round or cash out.');
    case 'chicken':
    case 'tower': return pathAction(session, type, action);
    case 'mines': return minesAction(session, type, action);
    case 'crystal':
      if (type !== 'spin') return fail('Spin the crystal board to play.');
      return crystalSpin(session);
    case 'plinko':
      if (type !== 'drop') return fail('Drop a ball to play Plinko.');
      return plinkoDrop(session);
    case 'dice': return diceAction(session, type, action);
    case 'thimbles': return thimblesAction(session, type, action);
    case 'roulette': return rouletteAction(session, type, action);
    case 'memory': return memoryAction(session, type, action);
    case 'slots':
      if (type !== 'spin') return fail('Spin the reels to play.');
      return slotSpin(session, session.gameName);
    case 'blackjack': return blackjackAction(session, type);
    case 'baccarat': return baccaratAction(session, type, action);
    case 'dragon-tiger': return dragonTigerAction(session, type, action);
    case 'andar-bahar': return andarBaharAction(session, type, action);
    case 'hilo': return hiloAction(session, type, action);
    case 'keno': return kenoAction(session, type, action);
    case 'fishing': return fishingAction(session, type);
    case 'penalty': return penaltyAction(session, type, action);
    case 'knockout':
      if (type !== 'spin') return fail('Spin the Knockout reels to play.');
      return slotSpin(session, 'Knockout');
    case 'football': return footballAction(session, type, action);
    case 'cricket': return cricketAction(session, type, action);
    case 'basketball': return basketballAction(session, type, action);
    case 'race': return raceAction(session, type, action);
    default: return fail('This game engine is not available.');
  }
}

function ludoMovable(tokens: number[], die: number): number[] {
  return tokens.map((progress, i) => ({ progress, i })).filter(({ progress }) => {
    if (progress === -1) return die === 6;
    return progress + die <= 56;
  }).map(({ i }) => i);
}
function ludoPosition(player: 'player' | 'cpu', progress: number): number | null {
  if (progress < 0 || progress >= 52) return null;
  return ((player === 'player' ? 0 : 26) + progress) % 52;
}
function moveLudo(session: EngineSession, who: 'player' | 'cpu', tokenIndex: number, die: number) {
  const d = session.data;
  const tokens: number[] = d[who];
  const progress = tokens[tokenIndex]!;
  tokens[tokenIndex] = progress === -1 ? 0 : progress + die;
  const position = ludoPosition(who, tokens[tokenIndex]!);
  if (position !== null && !SAFE_ROULETTE.has(position)) {
    const other: 'player' | 'cpu' = who === 'player' ? 'cpu' : 'player';
    for (let i = 0; i < d[other].length; i += 1) if (ludoPosition(other, d[other][i]) === position) d[other][i] = -1;
  }
}
function ludoWon(tokens: number[]): boolean { return tokens.every((p) => p === 56); }
function finishLudo(session: EngineSession, who: 'player' | 'cpu') {
  if (ludoWon(session.data[who])) {
    session.status = 'finished';
    if (who === 'player') { const earned = award(session, 25); session.message = `You brought all four tokens home. +${earned} practice points.`; }
    else session.message = 'The computer brought all four tokens home first. Start a new race.';
    return true;
  }
  return false;
}
function runCpuTurn(session: EngineSession) {
  const d = session.data;
  d.turn = 'cpu';
  for (let turn = 0; turn < 3; turn += 1) {
    const die = randInt(session, 6) + 1;
    d.cpuLastRoll = die;
    const moves = ludoMovable(d.cpu, die);
    if (moves.length) {
      const token = moves.sort((a, b) => d.cpu[b]! - d.cpu[a]!)[0]!;
      moveLudo(session, 'cpu', token, die);
      if (finishLudo(session, 'cpu')) return;
    }
    if (die !== 6) break;
  }
  d.turn = 'player';
}
function ludoAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'choose-token') {
    if (!d.awaitingToken || !d.availableTokens.length) return fail('Roll before choosing a token.');
    const index = pickActionIndex(action, 'index', 4);
    if (!d.availableTokens.includes(index)) return fail('That token cannot move on this roll.');
    const die = d.pendingDie as number;
    moveLudo(session, 'player', index, die);
    d.awaitingToken = false; d.availableTokens = []; d.pendingDie = null;
    if (finishLudo(session, 'player')) return;
    if (die !== 6) runCpuTurn(session);
    session.message = d.turn === 'player' ? `You rolled ${die}. Your turn again.` : `You rolled ${die}.`;
    return;
  }
  if (type !== 'roll') return fail('Roll the die to play Ludo.');
  if (d.awaitingToken) return fail('Choose one of your highlighted tokens first.');
  if (d.turn !== 'player') return fail('Wait for your turn.');
  const die = randInt(session, 6) + 1;
  d.lastRoll = die;
  const moves = ludoMovable(d.player, die);
  if (!moves.length) {
    session.message = `You rolled ${die}; no token can move.`;
    if (die !== 6) runCpuTurn(session);
    return;
  }
  if (moves.length > 1) {
    d.awaitingToken = true; d.availableTokens = moves; d.pendingDie = die;
    session.message = `You rolled ${die}. Choose a token to move.`;
    return;
  }
  moveLudo(session, 'player', moves[0]!, die);
  if (finishLudo(session, 'player')) return;
  if (die !== 6) runCpuTurn(session);
  session.message = `You rolled ${die}. ${d.turn === 'player' ? 'Your turn again.' : 'The computer took a turn.'}`;
}

function wheelSpin(session: EngineSession) {
  const d = session.data;
  const segments = session.gameName === 'Money Wheel'
    ? [{ label: '0', weight: 16, points: 0 }, { label: '+1', weight: 14, points: 1 }, { label: '+2', weight: 10, points: 2 }, { label: '+5', weight: 7, points: 5 }, { label: '+10', weight: 4, points: 10 }, { label: '+25', weight: 2, points: 25 }, { label: '+50', weight: 1, points: 50 }]
    : [{ label: '0', weight: 2, points: 0 }, { label: '+1', weight: 2, points: 1 }, { label: '+3', weight: 2, points: 3 }, { label: '+5', weight: 1, points: 5 }, { label: '+8', weight: 1, points: 8 }];
  const result = segments[weightedIndex(session, segments.map((x) => x.weight))]!;
  d.spins += 1; d.lastResult = result.label; d.lastPoints = result.points;
  if (result.points) award(session, result.points);
  session.message = result.points ? `${result.label} practice points.` : 'No points on this spin. Spin again.';
}

function quizAnswer(session: EngineSession, action: FreePlayAction) {
  const d = session.data;
  advanceSession(session);
  if (d.answered) return fail('That question is already finished.');
  const answer = String(action.answer ?? '');
  const question = QUIZ[d.index]!;
  if (!question.options.includes(answer as never)) return fail('Choose one of the listed answers.');
  d.answered = true;
  if (answer === question.answer) { d.correct += 1; const earned = award(session, 10); d.message = `Correct! +${earned} practice points.`; }
  else d.message = `Not quite. The answer is ${question.answer}.`;
  session.message = d.message;
}
function quizNext(session: EngineSession) {
  const d = session.data;
  if (!d.answered) return fail('Answer the current question first.');
  d.index = (d.index + 1) % QUIZ.length;
  d.answered = false; d.deadline = Date.now() + 15_000; d.message = 'Choose an answer.';
  session.status = 'playing'; session.message = d.message;
}
function crashStart(session: EngineSession) {
  const d = session.data;
  if (d.running) return fail('The round is already running.');
  d.crashAt = 1.10 + randFloat(session) * 4.5;
  d.startedAt = Date.now(); d.multiplier = 1; d.running = true;
  session.status = 'playing'; session.message = 'Multiplier rising. Cash out before the crash.';
  d.message = session.message;
}
function crashCashout(session: EngineSession) {
  advanceSession(session);
  const d = session.data;
  if (!d.running) return fail('The crash already ended this round.');
  const points = Math.max(1, Math.round((d.multiplier - 1) * 12 + 3));
  d.running = false; session.status = 'finished';
  const earned = award(session, points);
  session.message = `Cashed out at ${d.multiplier.toFixed(2)}× · +${earned} practice points.`;
  d.message = session.message;
}

function pathAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'bank') {
    if (d.done || d.step < 1) return fail('Clear at least one step before banking practice points.');
    const earned = award(session, d.step * 3);
    d.done = true; session.status = 'finished'; session.message = `Banked ${d.step} safe steps · +${earned} practice points.`;
    return;
  }
  if (type !== 'choose') return fail('Choose a lane or door.');
  if (d.done) return fail('This run is finished.');
  const index = pickActionIndex(action, 'index', d.choices);
  let safe = false;
  if (session.kind === 'chicken') safe = randInt(session, 25) >= 4;
  else safe = d.safeSlots.includes(index);
  d.lastPick = index; d.outcome = safe ? 'safe' : 'hazard';
  if (!safe) {
    d.done = true; session.status = 'finished';
    session.message = session.kind === 'chicken' ? `The chicken was caught at row ${d.step + 1}. Start a new run.` : `A bad fruit stopped the tower at floor ${d.step + 1}. Start a new run.`;
    return;
  }
  d.step += 1;
  if (d.step >= d.maxSteps) {
    d.done = true; session.status = 'finished';
    const earned = award(session, 25);
    session.message = `All ${d.maxSteps} steps cleared! +${earned} practice points.`;
    return;
  }
  if (session.kind === 'tower') d.safeSlots = sample(session, 5, 3);
  session.status = 'playing';
  session.message = session.kind === 'chicken' ? `Safe lane. Row ${d.step} cleared.` : `Safe fruit. Floor ${d.step} cleared.`;
}

function minesAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'bank') {
    if (d.done || d.safeCount < 1) return fail('Find a safe tile before banking.');
    const earned = award(session, d.safeCount * 2);
    d.done = true; session.status = 'finished'; session.message = `Banked ${d.safeCount} safe picks · +${earned} practice points.`;
    return;
  }
  if (type !== 'pick') return fail('Pick a tile.');
  if (d.done) return fail('This board is finished.');
  const index = pickActionIndex(action, 'index', d.size * d.size);
  if (d.revealed.includes(index)) return fail('That tile is already open.');
  d.revealed.push(index);
  if (d.mines.includes(index)) {
    d.done = true; session.status = 'finished'; session.message = `Hazard found after ${d.safeCount} safe tiles.`;
    return;
  }
  d.safeCount += 1;
  if (d.safeCount === d.size * d.size - d.mineCount) {
    d.done = true; session.status = 'finished';
    const earned = award(session, d.safeCount * 2); session.message = `Board cleared! +${earned} practice points.`;
  } else { session.status = 'playing'; session.message = 'Safe tile. Continue or bank your practice score.'; }
}

function plinkoDrop(session: EngineSession) {
  const d = session.data;
  const path = Array.from({ length: 12 }, () => randInt(session, 2));
  const bucket = path.reduce((a, b) => a + b, 0);
  const points = [1, 2, 3, 5, 8, 12, 20, 12, 8, 5, 3, 2, 1][bucket]!;
  d.lastPath = path; d.bucket = bucket; d.lastPoints = points; d.drops += 1;
  const earned = award(session, points);
  session.status = 'playing'; session.message = `Ball landed in bucket ${bucket + 1} · +${earned} practice points.`;
}
function diceAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'guess') {
    if (!['under', 'seven', 'over'].includes(String(action.value))) return fail('Choose Under 7, 7, or Over 7.');
    d.guess = String(action.value); return;
  }
  if (type !== 'roll') return fail('Roll two dice.');
  const dice = [randInt(session, 6) + 1, randInt(session, 6) + 1];
  const total = dice[0]! + dice[1]!;
  const won = (d.guess === 'under' && total < 7) || (d.guess === 'seven' && total === 7) || (d.guess === 'over' && total > 7);
  const points = won ? d.guess === 'seven' ? 12 : 5 : 0;
  d.dice = dice; d.total = total; d.lastPoints = points;
  if (points) award(session, points);
  session.status = 'playing'; session.message = won ? `Correct prediction · +${points} practice points.` : 'Not this roll. Choose again.';
}
function thimblesAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'shuffle') { d.ball = randInt(session, 3); d.chosen = null; d.done = false; session.status = 'ready'; session.message = 'The cups are shuffled.'; return; }
  if (type !== 'choose') return fail('Choose a cup.');
  if (d.done) return fail('Shuffle for a new round.');
  const index = pickActionIndex(action, 'index', 3); d.chosen = index; d.done = true; session.status = 'finished';
  if (index === d.ball) { const earned = award(session, 10); session.message = `Ball found! +${earned} practice points.`; }
  else session.message = 'The ball was under a different cup.';
}
function rouletteAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'guess') {
    if (!['red', 'black', 'green'].includes(String(action.value))) return fail('Choose red, black, or green.');
    d.guess = String(action.value); return;
  }
  if (type !== 'spin') return fail('Spin the roulette wheel.');
  const number = randInt(session, 37);
  const color = number === 0 ? 'green' : RED_NUMBERS.has(number) ? 'red' : 'black';
  const points = d.guess === color ? color === 'green' ? 25 : 10 : 0;
  d.number = number; d.color = color; d.lastPoints = points;
  if (points) award(session, points);
  session.status = 'playing'; session.message = points ? `${number} ${color} · +${points} practice points.` : `${number} ${color}. Try another spin.`;
}
function memoryAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'hide') {
    if (d.mismatchAt === null) return;
    if (Date.now() < d.mismatchAt + 650) return fail('Wait for the two tiles to turn back.');
    d.flipped = []; d.mismatchAt = null; return;
  }
  if (type !== 'flip') return fail('Flip a tile.');
  if (d.done) return fail('This puzzle is finished.');
  if (d.mismatchAt !== null) {
    if (Date.now() < d.mismatchAt + 650) return fail('Wait for the two tiles to turn back.');
    d.flipped = []; d.mismatchAt = null;
  }
  if (d.flipped.length >= 2) return fail('Wait for the previous pair to resolve.');
  const index = pickActionIndex(action, 'index', d.board.length);
  if (d.matched.includes(index) || d.flipped.includes(index)) return fail('Choose a hidden tile.');
  d.flipped.push(index);
  if (d.flipped.length === 2) {
    d.moves += 1;
    if (d.board[d.flipped[0]] === d.board[d.flipped[1]]) {
      d.matched.push(...d.flipped); d.flipped = [];
      if (d.matched.length === d.board.length) { d.done = true; session.status = 'finished'; const earned = award(session, 25); session.message = `All pairs matched in ${d.moves} moves · +${earned} practice points.`; }
      else session.message = 'Pair matched! Keep going.';
    } else { d.mismatchAt = Date.now(); session.message = 'Not a pair. Remember the tiles.'; }
  }
  session.status = d.done ? 'finished' : 'playing';
}

const CRYSTAL_PAY: Record<string, number[]> = {
  ruby: [.5, 1, 2, 5, 10], sapphire: [.3, .8, 1.5, 3, 8], emerald: [.5, .9, 1.8, 4, 10],
  amethyst: [.5, 1, 1.9, 5, 10], topaz: [.3, .9, 1.7, 4, 8], diamond: [.3, .8, 1.6, 3, 8],
};
const CRYSTAL_NAMES = ['ruby', 'sapphire', 'emerald', 'amethyst', 'topaz', 'diamond', 'wild'];
function crystalGrid(session: EngineSession): number[][] {
  return Array.from({ length: 7 }, () => Array.from({ length: 7 }, () => weightedIndex(session, [170, 170, 170, 170, 170, 170, 21])));
}
function runCrystalSpin(session: EngineSession) {
  const grid = crystalGrid(session);
  const steps: Array<{ grid: number[][]; clusters: Array<{ color: string; count: number; points: number }>; points: number }> = [];
  let total = 0;
  for (let cascade = 0; cascade < 20; cascade += 1) {
    const clusters: Array<{ color: number; cells: number[] }> = [];
    for (let color = 0; color < 6; color += 1) {
      const seen = new Set<number>();
      for (let start = 0; start < 49; start += 1) {
        const sr = Math.floor(start / 7); const sc = start % 7;
        if (seen.has(start) || grid[sr]![sc] !== color) continue;
        const stack = [start]; seen.add(start); const cells: number[] = [];
        while (stack.length) {
          const cell = stack.pop()!; cells.push(cell);
          const r = Math.floor(cell / 7); const c = cell % 7;
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nr = r + dr; const nc = c + dc; const ni = nr * 7 + nc;
            if (nr < 0 || nr >= 7 || nc < 0 || nc >= 7 || seen.has(ni)) continue;
            if (grid[nr]![nc] === color || grid[nr]![nc] === 6) { seen.add(ni); stack.push(ni); }
          }
        }
        if (cells.length >= 5) clusters.push({ color, cells });
      }
    }
    if (!clusters.length) break;
    const removed = new Set<number>(); let cascadePoints = 0;
    for (const cluster of clusters) {
      const idx = cluster.cells.length >= 9 ? 4 : cluster.cells.length - 5;
      const points = CRYSTAL_PAY[CRYSTAL_NAMES[cluster.color]!]![Math.min(4, idx)]!;
      cascadePoints += points; cluster.cells.forEach((cell) => removed.add(cell));
    }
    steps.push({
      grid: grid.map((row) => [...row]),
      clusters: clusters.map((cluster) => ({ color: CRYSTAL_NAMES[cluster.color]!, count: cluster.cells.length, points: CRYSTAL_PAY[CRYSTAL_NAMES[cluster.color]!]![Math.min(4, cluster.cells.length >= 9 ? 4 : cluster.cells.length - 5)]! })),
      points: Number(cascadePoints.toFixed(2)),
    });
    total += cascadePoints;
    for (let col = 0; col < 7; col += 1) {
      const survivors = Array.from({ length: 7 }, (_, row) => row).filter((row) => !removed.has(row * 7 + col)).map((row) => grid[row]![col]!);
      const filled = [...Array.from({ length: 7 - survivors.length }, () => weightedIndex(session, [170, 170, 170, 170, 170, 170, 21])), ...survivors];
      for (let row = 0; row < 7; row += 1) grid[row]![col] = filled[row]!;
    }
  }
  return { total: Number(total.toFixed(2)), grid, steps };
}
function crystalSpin(session: EngineSession) {
  const d = session.data; const result = runCrystalSpin(session);
  const points = Math.min(250, Math.round(result.total * 4));
  d.spins += 1; d.last = { ...result, practicePoints: points };
  if (points) award(session, points);
  session.status = 'playing'; session.message = points ? `Crystal cascades complete · +${points} practice points.` : 'No cluster this spin. Try again.';
}

function slotGrid(session: EngineSession, gameName: string): string[][] {
  const symbols = SLOT_SYMBOLS[gameName] ?? SLOT_SYMBOLS['Ace Cascade']!;
  const weights = SLOT_WEIGHTS[gameName] ?? SLOT_WEIGHTS['Ace Cascade']!;
  const rows = gameName === 'Knockout' ? 5 : gameName === 'Golden Temple' || gameName === 'Fruit 777' ? 3 : 4;
  return Array.from({ length: rows }, () => Array.from({ length: 5 }, () => symbols[weightedIndex(session, weights)]!));
}
function lineCoords(rows: number): number[][] {
  const mid = Math.floor((rows - 1) / 2); const bottom = rows - 1;
  return [
    [mid, mid, mid, mid, mid], [0, 0, 0, 0, 0], [bottom, bottom, bottom, bottom, bottom],
    [0, Math.min(1, bottom), bottom, Math.min(1, bottom), 0], [bottom, Math.min(1, bottom), 0, Math.min(1, bottom), bottom],
    [0, 0, mid, bottom, bottom], [bottom, bottom, mid, 0, 0], [mid, 0, mid, bottom, mid],
    [mid, bottom, mid, 0, mid], [0, mid, mid, mid, bottom],
  ];
}
function evaluateSlotGrid(grid: string[][]) {
  const rows = grid.length; const winningCells = new Set<string>(); const wins: Array<{ symbol: string; count: number; line: number; points: number }> = [];
  const wild = 'W'; const scatter = 'S';
  for (const [line, coords] of lineCoords(rows).entries()) {
    const values = coords.map((row, col) => grid[row]![col]!);
    const target = values.find((v) => v !== wild && v !== scatter) ?? wild;
    let count = 0;
    while (count < values.length && (values[count] === target || values[count] === wild)) count += 1;
    if (count < 3) continue;
    const points = count === 3 ? 3 : count === 4 ? 8 : 20;
    wins.push({ symbol: target, count, line, points });
    for (let col = 0; col < count; col += 1) winningCells.add(`${coords[col]}:${col}`);
  }
  const scatterCount = grid.flat().filter((s) => s === scatter || s === 'C').length;
  return { wins, winningCells: [...winningCells], points: wins.reduce((sum, win) => sum + win.points, 0), scatterCount };
}
function slotSpin(session: EngineSession, gameName: string) {
  const d = session.data; let grid = slotGrid(session, gameName); let totalPoints = 0; let totalWins: Array<{ symbol: string; count: number; line: number; points: number; cascade: number }> = [];
  let cascades = 0; let bonus = 0;
  const cascading = ['Ace Cascade', 'Ace Cascade Gold', 'Knockout'].includes(gameName);
  const maxCascades = cascading ? 5 : 1;
  for (let n = 0; n < maxCascades; n += 1) {
    const result = evaluateSlotGrid(grid);
    if (!result.wins.length) { bonus = result.scatterCount >= 3 ? 10 : 0; break; }
    cascades += 1;
    const cascadeMult = n + 1;
    totalPoints += result.points * cascadeMult;
    totalWins.push(...result.wins.map((win) => ({ ...win, points: win.points * cascadeMult, cascade: n + 1 })));
    if (result.scatterCount >= 3) bonus = gameName === 'Ace Cascade Gold' || gameName === 'Knockout' ? 10 : 8;
    const removed = new Set(result.winningCells);
    grid = grid.map((row, r) => {
      const survivors = row.filter((_, c) => !removed.has(`${r}:${c}`));
      const fillCount = row.length - survivors.length;
      const symbols = SLOT_SYMBOLS[gameName] ?? SLOT_SYMBOLS['Ace Cascade']!;
      const weights = SLOT_WEIGHTS[gameName] ?? SLOT_WEIGHTS['Ace Cascade']!;
      const fresh = Array.from({ length: fillCount }, () => symbols[weightedIndex(session, weights)]!);
      return [...fresh, ...survivors];
    });
    if (n === maxCascades - 1) bonus = evaluateSlotGrid(grid).scatterCount >= 3 ? 8 : bonus;
  }
  const points = Math.min(250, Math.round(totalPoints + (bonus ? bonus * 2 : 0)));
  d.grid = grid; d.wins = totalWins; d.cascades = cascades; d.bonus = bonus; d.spins += 1; d.lastPoints = points;
  if (points) award(session, points);
  session.status = 'playing'; session.message = points ? `Reels resolved with ${cascades} cascade${cascades === 1 ? '' : 's'}${bonus ? ' and a bonus-symbol feature' : ''} · +${points} practice points.` : 'No winning lines this spin. Spin again.';
}

function blackjackAction(session: EngineSession, type: string) {
  const d = session.data;
  if (type === 'deal') {
    d.deck = shuffledDeck(session, 6); d.player = [d.deck.pop()!, d.deck.pop()!]; d.dealer = [d.deck.pop()!, d.deck.pop()!]; d.doubled = false;
    d.status = 'playing'; session.status = 'playing'; d.message = 'Hit, stand, or double on the first two cards.';
    if (handValue(d.player) === 21) settleBlackjack(session);
    session.message = d.message; return;
  }
  if (d.status !== 'playing') return fail('Deal a hand first.');
  if (type === 'hit') {
    d.player.push(d.deck.pop()!);
    if (handValue(d.player) > 21) { d.status = 'finished'; session.status = 'finished'; d.message = 'Bust. Dealer wins this hand.'; }
    session.message = d.message || 'Card dealt.'; return;
  }
  if (type === 'double') {
    if (d.player.length !== 2) return fail('Double is available only on the first two cards.');
    d.player.push(d.deck.pop()!); d.doubled = true;
    if (handValue(d.player) > 21) { d.status = 'finished'; session.status = 'finished'; d.message = 'Bust after doubling.'; }
    else settleBlackjack(session);
    session.message = d.message; return;
  }
  if (type === 'stand') { settleBlackjack(session); session.message = d.message; return; }
  return fail('Use Hit, Stand, or Double.');
}
function settleBlackjack(session: EngineSession) {
  const d = session.data;
  while (handValue(d.dealer) < 17 && d.deck.length) d.dealer.push(d.deck.pop()!);
  const player = handValue(d.player); const dealer = handValue(d.dealer);
  d.status = 'finished'; session.status = 'finished';
  if (player > 21) d.message = 'Bust. Dealer wins this hand.';
  else if (dealer > 21 || player > dealer) { const base = player === 21 && d.player.length === 2 ? 25 : 15; const pts = base * (d.doubled ? 2 : 1); const earned = award(session, pts); d.message = `You win · +${earned} practice points.`; }
  else if (player === dealer) { const earned = award(session, 3); d.message = `Push · +${earned} practice points.`; }
  else d.message = 'Dealer wins this hand.';
}

function baccaratAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'pick') {
    if (!['Player', 'Banker', 'Tie'].includes(String(action.value))) return fail('Choose Player, Banker, or Tie.');
    d.prediction = String(action.value); return;
  }
  if (type !== 'deal') return fail('Deal a baccarat hand.');
  const shoe = shuffledDeck(session, 8);
  const player = [shoe.pop()!, shoe.pop()!]; const banker = [shoe.pop()!, shoe.pop()!];
  let p = baccaratTotal(player); let b = baccaratTotal(banker);
  if (p < 8 && b < 8) {
    let third: Card | null = null;
    if (p <= 5) { third = shoe.pop()!; player.push(third); p = baccaratTotal(player); }
    const bv = baccaratTotal(banker);
    const t = third ? baccaratCardValue(third.rank) : -1;
    const bankerDraws = third === null ? bv <= 5 : bv <= 2 || (bv === 3 && t !== 8) || (bv === 4 && t >= 2 && t <= 7) || (bv === 5 && t >= 4 && t <= 7) || (bv === 6 && t >= 6 && t <= 7);
    if (bankerDraws) { banker.push(shoe.pop()!); b = baccaratTotal(banker); }
  }
  const winner = p === b ? 'Tie' : p > b ? 'Player' : 'Banker';
  d.player = player; d.banker = banker; d.playerTotal = p; d.bankerTotal = b; d.winner = winner;
  if (winner === d.prediction) { const pts = winner === 'Tie' ? 15 : 12; const earned = award(session, pts); session.message = `${winner} wins ${p}–${b} · +${earned} practice points.`; }
  else session.message = `${winner} wins ${p}–${b}.`;
  session.status = 'playing';
}
function dragonTigerAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'pick') {
    if (!['Dragon', 'Tiger', 'Tie'].includes(String(action.value))) return fail('Choose Dragon, Tiger, or Tie.');
    d.prediction = String(action.value); return;
  }
  if (type !== 'draw') return fail('Draw two cards.');
  const shoe = shuffledDeck(session, 8); const dragon = shoe.pop()!; const tiger = shoe.pop()!;
  const winner = dragon.rank === tiger.rank ? 'Tie' : dragon.rank > tiger.rank ? 'Dragon' : 'Tiger';
  d.dragon = dragon; d.tiger = tiger; d.winner = winner;
  if (winner === d.prediction) { const earned = award(session, winner === 'Tie' ? 5 : 10); session.message = `${winner} wins · +${earned} practice points.`; }
  else session.message = `${winner} wins this draw.`;
  session.status = 'playing';
}
function andarBaharAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'pick') {
    if (!['Andar', 'Bahar'].includes(String(action.value))) return fail('Choose Andar or Bahar.');
    d.prediction = String(action.value); return;
  }
  if (type !== 'deal') return fail('Deal an Andar Bahar round.');
  const deck = shuffledDeck(session); const joker = deck.pop()!; const drawn: string[] = [];
  let winner: 'Andar' | 'Bahar' = 'Andar';
  for (let i = 0; i < deck.length; i += 1) {
    const current = deck.pop()!; drawn.push(cardLabel(current));
    if (current.rank === joker.rank) { winner = i % 2 === 0 ? 'Andar' : 'Bahar'; break; }
  }
  d.joker = joker; d.count = drawn.length; d.shown = drawn.slice(-8); d.winner = winner;
  if (winner === d.prediction) { const earned = award(session, 12); session.message = `${winner} matched after ${drawn.length} cards · +${earned} practice points.`; }
  else session.message = `${winner} matched after ${drawn.length} cards.`;
  session.status = 'playing';
}
function hiloAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'guess') {
    if (d.done) return fail('Start a new streak first.');
    if (!['higher', 'lower'].includes(String(action.value))) return fail('Choose Higher or Lower.');
    const next = randInt(session, 13) + 1; const previous = d.rank;
    const correct = next === previous || (action.value === 'higher' && next > previous) || (action.value === 'lower' && next < previous);
    d.rank = next; d.lastRank = next;
    if (!correct) { d.done = true; session.status = 'finished'; session.message = `It was ${next}. Streak ended at ${d.streak}.`; return; }
    d.streak += 1;
    if (d.streak >= 10) { d.done = true; session.status = 'finished'; const earned = award(session, 25); session.message = `Ten correct calls · +${earned} practice points.`; }
    else { session.status = 'playing'; session.message = `Correct · streak ${d.streak}. Continue or bank it.`; }
    return;
  }
  if (type === 'bank') {
    if (d.done || d.streak < 1) return fail('Make a correct guess before banking.');
    const earned = award(session, d.streak * 3); d.done = true; session.status = 'finished'; session.message = `Banked streak ${d.streak} · +${earned} practice points.`; return;
  }
  return fail('Guess Higher/Lower or bank your streak.');
}

const KENO_PRACTICE: Record<number, Record<number, number>> = {
  1: { 1: 4 }, 2: { 1: 1, 2: 7 }, 3: { 2: 3, 3: 25 }, 4: { 2: 2, 3: 8, 4: 30 },
  5: { 2: 1, 3: 4, 4: 18, 5: 60 }, 6: { 3: 3, 4: 10, 5: 30, 6: 100 },
  7: { 3: 2, 4: 6, 5: 18, 6: 50, 7: 150 }, 8: { 4: 4, 5: 14, 6: 50, 7: 120, 8: 250 },
  9: { 4: 3, 5: 9, 6: 30, 7: 80, 8: 180, 9: 350 }, 10: { 4: 2, 5: 6, 6: 20, 7: 60, 8: 140, 9: 300, 10: 500 },
};
function kenoAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'toggle') {
    const number = Number(action.number);
    if (!Number.isInteger(number) || number < 1 || number > 40) return fail('Choose a number from 1 to 40.');
    if (d.drawn.length) { d.drawn = []; d.hits = 0; d.lastPoints = 0; }
    if (d.picks.includes(number)) d.picks = d.picks.filter((x: number) => x !== number);
    else if (d.picks.length < 10) d.picks.push(number);
    else return fail('Pick up to ten numbers.');
    session.message = `Selected ${d.picks.length} number${d.picks.length === 1 ? '' : 's'}.`;
    return;
  }
  if (type !== 'draw') return fail('Select numbers, then draw.');
  if (d.picks.length < 1 || d.picks.length > 10) return fail('Choose 1 to 10 numbers first.');
  const drawn = sample(session, 40, 10).map((n) => n + 1);
  const hits = d.picks.filter((n: number) => drawn.includes(n)).length;
  const points = KENO_PRACTICE[d.picks.length]?.[hits] ?? 0;
  d.drawn = drawn; d.hits = hits; d.lastPoints = points;
  if (points) award(session, points);
  session.status = 'playing'; session.message = `${hits} hit${hits === 1 ? '' : 's'} · ${points ? `+${points} practice points.` : 'Try another draw.'}`;
}

function fishingAction(session: EngineSession, type: string) {
  const d = session.data;
  if (type === 'bank') {
    if (!d.fish.length || d.done) return fail('Cast at least once before banking.');
    const points = Math.min(100, Math.max(1, Math.round(d.totalMultiplier * 3)));
    const earned = award(session, points); d.done = true; session.status = 'finished'; session.message = `Catches banked · +${earned} practice points.`; return;
  }
  if (type !== 'cast') return fail('Cast your line.');
  if (d.done) return fail('This fishing run is over.');
  if (d.casts >= 30) { d.done = true; session.status = 'finished'; return; }
  d.casts += 1;
  if (randFloat(session) < 0.1) {
    d.lastCatch = { name: 'Crocodile', multiplier: 0, hazard: true }; d.done = true; session.status = 'finished';
    session.message = `A crocodile ended the run after ${d.fish.length} catches.`; return;
  }
  const fish = FISH[weightedIndex(session, FISH.map((x) => x.weight))]!;
  d.fish.push(fish.name); d.lastCatch = { name: fish.name, multiplier: fish.multiplier, hazard: false };
  d.totalMultiplier = Math.min(1_000_000, d.totalMultiplier * fish.multiplier);
  session.status = 'playing'; session.message = `${fish.name} · ${fish.multiplier}× demo value. Keep fishing or bank your practice points.`;
  if (d.casts >= 30) { d.done = true; session.status = 'finished'; const pts = Math.min(100, Math.max(1, Math.round(d.totalMultiplier * 3))); const earned = award(session, pts); session.message = `Thirty casts complete · +${earned} practice points.`; }
}
function penaltyAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type !== 'kick') return fail('Choose a penalty zone to shoot.');
  if (d.done) return fail('The shootout is finished.');
  const zone = pickActionIndex(action, 'zone', d.zones);
  const keeper = randInt(session, d.zones);
  const goal = zone !== keeper;
  d.shots += 1; if (goal) d.goals += 1;
  d.last = { zone, keeper, goal };
  if (d.shots >= 10) {
    d.done = true; session.status = 'finished'; const earned = award(session, d.goals * 4);
    session.message = `Shootout complete: ${d.goals}/10 · +${earned} practice points.`;
  } else { session.status = 'playing'; session.message = goal ? 'Goal!' : 'Saved by the keeper.'; }
}

function poisson(session: EngineSession, lambda: number): number {
  const limit = Math.exp(-lambda); let k = 0; let product = 1;
  do { k += 1; product *= Math.max(1e-12, randFloat(session)); } while (product > limit && k < 12);
  return Math.max(0, k - 1);
}
function footballAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'pick') {
    if (!['Home', 'Draw', 'Away'].includes(String(action.value))) return fail('Choose Home, Draw, or Away.');
    d.prediction = String(action.value); return;
  }
  if (type !== 'simulate') return fail('Simulate a football match.');
  const duration = Number(session.gameName.match(/(\d+) min/)?.[1] ?? 10);
  const lambda = Math.max(0.25, duration / 90 * 1.7);
  const home = poisson(session, lambda); const away = poisson(session, lambda);
  const result = home === away ? 'Draw' : home > away ? 'Home' : 'Away';
  d.scoreline = [home, away]; d.result = result; d.rounds += 1;
  if (result === d.prediction) { const earned = award(session, 10); session.message = `Correct prediction · ${home}–${away} · +${earned} practice points.`; }
  else session.message = `${result} · ${home}–${away}. Try another simulated match.`;
  session.status = 'playing';
}
function cricketAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type !== 'shot') return fail('Choose a batting shot.');
  if (d.done) return fail('This innings is complete.');
  const style = String(action.value);
  if (!['defend', 'drive', 'big-hit'].includes(style)) return fail('Choose Defend, Drive, or Big hit.');
  const roll = randFloat(session); let outcome: number | 'W';
  if (style === 'defend') outcome = roll < 0.06 ? 'W' : [0, 0, 1, 1, 2][randInt(session, 5)]!;
  else if (style === 'drive') outcome = roll < 0.1 ? 'W' : [1, 2, 3, 4, 4, 6][randInt(session, 6)]!;
  else outcome = roll < 0.18 ? 'W' : [0, 1, 2, 4, 6, 6][randInt(session, 6)]!;
  d.balls += 1;
  if (outcome === 'W') d.wickets += 1; else d.runs += outcome;
  const label = outcome === 'W' ? 'Wicket!' : `${outcome} run${outcome === 1 ? '' : 's'}.`;
  if (d.balls >= d.overs * 6 || d.wickets >= 10) {
    d.done = true; session.status = 'finished'; const earned = Math.max(1, Math.floor(d.runs / 2)); award(session, earned);
    session.message = `Innings complete: ${d.runs}/${d.wickets} · +${earned} practice points.`;
  } else { session.status = 'playing'; session.message = label; }
  d.last = label;
}
function basketballAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type !== 'shoot') return fail('Take a shot.');
  if (d.done) return fail('This basketball round is complete.');
  const shot = String(action.value);
  if (!['2pt', '3pt'].includes(shot)) return fail('Choose a 2-point or 3-point shot.');
  const made = randFloat(session) < (shot === '2pt' ? 0.65 : 0.38);
  if (made) d.score += shot === '2pt' ? 2 : 3;
  d.shots += 1; d.last = made ? `Made ${shot.toUpperCase()}!` : `Missed ${shot.toUpperCase()}.`;
  if (d.shots >= 10) {
    d.done = true; session.status = 'finished'; const earned = award(session, d.score);
    session.message = `Ten-shot round complete: ${d.score} points · +${earned} practice points.`;
  } else { session.status = 'playing'; session.message = d.last; }
}
function raceAction(session: EngineSession, type: string, action: FreePlayAction) {
  const d = session.data;
  if (type === 'select') { d.selected = pickActionIndex(action, 'index', d.racers.length); return; }
  if (type !== 'run') return fail('Start the race.');
  const times = d.racers.map(() => Number((7 + randFloat(session) * 5).toFixed(2)));
  const winner = times.indexOf(Math.min(...times));
  d.times = times; d.winner = winner; d.races += 1;
  if (winner === d.selected) { const earned = award(session, 15); session.message = `${d.racers[winner]} won · +${earned} practice points.`; }
  else session.message = `${d.racers[winner]} won this simulated race.`;
  session.status = 'playing';
}
