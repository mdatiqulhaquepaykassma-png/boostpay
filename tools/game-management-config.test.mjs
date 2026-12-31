import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultGameManagementConfig,
  normalizeGameManagementConfig,
  sanitizeGameManagementDraft,
} from '../src/lib/game-management-config.ts';

test('defaults keep Ludo, Spin, and Quiz as unconfigured drafts with the proposed 80% cap', () => {
  const defaults = defaultGameManagementConfig();
  assert.equal(defaults.globalPrizePoolCapPercent, 80);
  assert.deepEqual(Object.keys(defaults.games), ['LUDO', 'SPIN', 'QUIZ']);
  assert.deepEqual(defaults.games.LUDO.approvedCountries, []);
  assert.equal(defaults.games.LUDO.minimumAge, null);
  assert.equal(defaults.games.SPIN.entryFeeAmount, null);
});

test('valid draft values are normalized and only draft fields are returned', () => {
  const draft = sanitizeGameManagementDraft({
    globalPrizePoolCapPercent: 75,
    livePlayEnabled: true,
    walletDebitsEnabled: true,
    games: {
      LUDO: {
        entryFeeAmount: '10.5', currencyCode: 'bdt', payoutFormula: 'documented formula',
        oddsOrWeights: 'published odds', maxPrizePerRound: '100', maxPrizeExposurePerDay: 1000,
        entriesPerUserPerDay: '5', minPlayers: '2', maxPlayers: '4', roundDurationSeconds: '900',
        minimumAge: '18', approvedCountries: 'BD,IN', refundPolicy: 'Refund on server-confirmed cancellation',
      },
    },
  });
  assert.equal(draft.globalPrizePoolCapPercent, 75);
  assert.equal(draft.games.LUDO.currencyCode, 'BDT');
  assert.equal(draft.games.LUDO.entryFeeAmount, 10.5);
  assert.deepEqual(draft.games.LUDO.approvedCountries, ['BD', 'IN']);
  assert.equal(draft.games.SPIN.entryFeeAmount, null);
  assert.equal('livePlayEnabled' in draft, false);
  assert.equal('walletDebitsEnabled' in draft, false);
});

test('rejects a prize-pool cap above 80%', () => {
  assert.throws(() => sanitizeGameManagementDraft({ globalPrizePoolCapPercent: 80.01, games: {} }), /between 0% and 80%/);
});

test('rejects malformed country codes and inconsistent player limits', () => {
  assert.throws(() => sanitizeGameManagementDraft({ globalPrizePoolCapPercent: 80, games: { SPIN: { approvedCountries: ['Bangladesh'] } } }), /two-letter country codes/);
  assert.throws(() => sanitizeGameManagementDraft({ globalPrizePoolCapPercent: 80, games: { LUDO: { minPlayers: 5, maxPlayers: 4 } } }), /cannot exceed/);
});

test('normalization fails closed if persisted data is malformed', () => {
  const normalized = normalizeGameManagementConfig({
    globalPrizePoolCapPercent: 99,
    updatedAt: -1,
    updatedBy: 'admin',
    games: { LUDO: { approvedCountries: ['not-a-country'] } },
    livePlayEnabled: true,
    walletDebitsEnabled: true,
  });
  assert.equal(normalized.globalPrizePoolCapPercent, 80);
  assert.equal(normalized.updatedAt, 0);
  assert.deepEqual(normalized.games.LUDO.approvedCountries, []);
  assert.equal('livePlayEnabled' in normalized, false);
  assert.equal('walletDebitsEnabled' in normalized, false);
});
