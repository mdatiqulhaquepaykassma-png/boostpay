import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOSTPAY_GAME_NAMES,
  FREEPLAY_KIND_BY_GAME_NAME,
  VPS_GAMES,
  getFreePlayKind,
} from '../src/lib/free-play-catalog.ts';

test('every named BoostPay and VPS title has a free-play renderer', () => {
  const names = [...BOOSTPAY_GAME_NAMES, ...VPS_GAMES.map((game) => game.name)];
  assert.equal(BOOSTPAY_GAME_NAMES.length, 3);
  assert.equal(VPS_GAMES.length, 36);
  assert.equal(names.length, 39);
  assert.equal(new Set(names).size, names.length, 'catalog names must be unique');
  assert.deepEqual(Object.keys(FREEPLAY_KIND_BY_GAME_NAME).sort(), [...names].sort());
  for (const name of names) assert.ok(getFreePlayKind(name), `${name} has no free-play renderer`);
});

test('unknown and prototype-like names are not treated as catalog games', () => {
  for (const name of ['Live Provider Games', 'Sportsbook / Odds Feed', 'unknown title', 'constructor', 'toString', 'valueOf', '__proto__']) {
    assert.equal(getFreePlayKind(name), undefined, `${name} must not resolve to a game`);
  }
});

test('all renderer kinds are in the typed local game set', () => {
  const kinds = new Set(Object.values(FREEPLAY_KIND_BY_GAME_NAME));
  for (const expected of [
    'ludo', 'wheel', 'quiz', 'crash', 'chicken', 'mines', 'plinko', 'dice', 'tower',
    'thimbles', 'crystal', 'roulette', 'memory', 'slots', 'blackjack', 'baccarat',
    'dragon-tiger', 'andar-bahar', 'hilo', 'keno', 'fishing', 'penalty', 'knockout',
    'football', 'cricket', 'basketball', 'race',
  ]) assert.ok(kinds.has(expected), `missing renderer kind ${expected}`);
});
