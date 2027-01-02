import test from 'node:test';
import assert from 'node:assert/strict';
import {
  actOnFreePlaySession,
  createFreePlaySession,
  freePlayGameCatalog,
  getFreePlaySession,
  FreePlayEngineError,
} from '../src/lib/free-play-engine.ts';

const ACTIONS = {
  ludo: { type: 'roll' }, wheel: { type: 'spin' }, quiz: { type: 'answer', answer: 'Mars' },
  crash: { type: 'start' }, chicken: { type: 'choose', index: 0 }, mines: { type: 'pick', index: 0 },
  crystal: { type: 'spin' }, plinko: { type: 'drop' }, dice: { type: 'roll' }, tower: { type: 'choose', index: 0 },
  thimbles: { type: 'choose', index: 0 }, roulette: { type: 'spin' }, memory: { type: 'flip', index: 0 },
  slots: { type: 'spin' }, blackjack: { type: 'deal' }, baccarat: { type: 'deal' },
  'dragon-tiger': { type: 'draw' }, 'andar-bahar': { type: 'deal' }, hilo: { type: 'guess', value: 'higher' },
  keno: { type: 'toggle', number: 7 }, fishing: { type: 'cast' }, penalty: { type: 'kick', zone: 0 },
  knockout: { type: 'spin' }, football: { type: 'simulate' }, cricket: { type: 'shot', value: 'defend' },
  basketball: { type: 'shoot', value: '2pt' }, race: { type: 'run' },
};
const actionFor = (kind) => ACTIONS[kind];

test('all 39 named titles start a server-owned session with no wallet fields', () => {
  const catalog = freePlayGameCatalog();
  assert.equal(catalog.length, 39);
  const sessions = catalog.map((game, index) => createFreePlaySession(`player-${index}`, game.name));
  assert.equal(new Set(sessions.map((session) => session.id)).size, 39);
  for (const session of sessions) {
    assert.equal(session.score, 0);
    assert.equal(session.gameName, catalog.find((game) => game.name === session.gameName)?.name);
    assert.equal(session.kind, catalog.find((game) => game.name === session.gameName)?.kind);
    assert.ok(!('balance' in session));
    assert.ok(!('wallet' in session));
    assert.ok(!('payout' in session));
    assert.ok(!('stake' in session));
  }
});

test('server processes at least one legal action for every title', () => {
  const catalog = freePlayGameCatalog();
  catalog.forEach((game, index) => {
    const session = createFreePlaySession(`action-player-${index}`, game.name);
    const result = actOnFreePlaySession(`action-player-${index}`, session.id, actionFor(game.kind));
    assert.equal(result.gameName, game.name);
    assert.equal(result.kind, game.kind);
    assert.equal(typeof result.message, 'string');
    assert.ok(result.state && typeof result.state === 'object');
    assert.ok(result.score >= 0);
  });
});

test('server hides mines and token locations until the game reveals them', () => {
  const mines = createFreePlaySession('hidden-player-1', 'Mines');
  assert.equal(mines.state.hazards, undefined);
  assert.equal('mines' in mines.state, false);
  const cups = createFreePlaySession('hidden-player-2', 'Thimbles');
  assert.equal(cups.state.found, null);
  assert.equal('ball' in cups.state, false);
  const memory = createFreePlaySession('hidden-player-3', 'Lucky Gems');
  assert.ok(memory.state.board.every((symbol) => symbol === null));
});

test('session ownership, input validation, and idempotency are enforced', () => {
  const game = createFreePlaySession('owner-1', 'Spin');
  assert.throws(() => getFreePlaySession('owner-2', game.id), (error) => error instanceof FreePlayEngineError && error.statusCode === 403);
  assert.throws(() => actOnFreePlaySession('owner-1', game.id, { type: 'award', points: 10000 }), /Spin the wheel/);
  const once = actOnFreePlaySession('owner-1', game.id, { type: 'spin', actionId: 'click_12345678' });
  const twice = actOnFreePlaySession('owner-1', game.id, { type: 'spin', actionId: 'click_12345678' });
  assert.deepEqual(twice, once, 'replayed action IDs return the original result');
  for (const invalidName of ['unknown game', 'constructor', 'toString', '__proto__']) {
    assert.throws(() => createFreePlaySession('owner-1', invalidName), (error) => error instanceof FreePlayEngineError && error.statusCode === 404);
  }
});

test('reset starts a fresh round without touching score or wallet data', () => {
  const game = createFreePlaySession('reset-owner', 'Quiz');
  const answered = actOnFreePlaySession('reset-owner', game.id, { type: 'answer', answer: 'Mars' });
  const reset = actOnFreePlaySession('reset-owner', game.id, { type: 'reset' });
  assert.ok(reset.score >= answered.score);
  assert.equal(reset.state.index, 0);
  assert.equal(reset.state.answered, false);
  assert.equal('balance' in reset, false);
});
