import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPaidLaunchRequest,
  defaultGameLaunchRequests,
  defaultGameManagementConfig,
  normalizeGameLaunchRequests,
  normalizeGameManagementConfig,
  paidLaunchBlockers,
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

test('paid-live requests default to NONE and normalization never accepts a live-enabled flag', () => {
  const defaults = defaultGameLaunchRequests();
  assert.deepEqual(Object.keys(defaults), ['LUDO', 'SPIN', 'QUIZ']);
  assert.equal(defaults.LUDO.status, 'NONE');
  assert.equal('liveEnabled' in defaults.LUDO, false);
  const normalized = normalizeGameLaunchRequests({ LUDO: { status: 'LIVE', liveEnabled: true }, SPIN: { status: 'PENDING' } });
  assert.equal(normalized.LUDO.status, 'NONE');
  assert.equal(normalized.SPIN.status, 'NONE');
});

test('paid-live requests are audit-request states only and can be cancelled idempotently', () => {
  const pending = applyPaidLaunchRequest(defaultGameLaunchRequests(), 'LUDO', 'REQUEST_PAID_LIVE', 'superadmin@example.com', 0, 1000);
  assert.equal(pending.LUDO.status, 'PENDING');
  assert.equal(pending.LUDO.requestedAt, 1000);
  assert.equal(pending.LUDO.requestedBy, 'superadmin@example.com');
  assert.equal(pending.LUDO.requestedDraftUpdatedAt, 0);
  assert.equal('liveEnabled' in pending.LUDO, false);
  const samePending = applyPaidLaunchRequest(pending, 'LUDO', 'REQUEST_PAID_LIVE', 'superadmin@example.com', 0, 2000);
  assert.equal(samePending.LUDO.requestedAt, 1000);
  const cancelled = applyPaidLaunchRequest(pending, 'LUDO', 'CANCEL_REQUEST', 'superadmin@example.com', 0, 3000);
  assert.equal(cancelled.LUDO.status, 'CANCELLED');
  assert.equal(cancelled.LUDO.cancelledAt, 3000);
  assert.equal(cancelled.LUDO.requestedAt, 1000);
  assert.equal(applyPaidLaunchRequest(cancelled, 'LUDO', 'CANCEL_REQUEST', 'superadmin@example.com', 0, 4000).LUDO.cancelledAt, 3000);
});

test('launch requests are independent per game and malformed persisted metadata fails closed', () => {
  const first = applyPaidLaunchRequest(defaultGameLaunchRequests(), 'LUDO', 'REQUEST_PAID_LIVE', 'admin@example.com', 0, 1000);
  const second = applyPaidLaunchRequest(first, 'QUIZ', 'REQUEST_PAID_LIVE', 'admin@example.com', 0, 2000);
  assert.equal(second.LUDO.status, 'PENDING');
  assert.equal(second.QUIZ.status, 'PENDING');
  assert.equal(second.SPIN.status, 'NONE');
  const cancelledLudo = applyPaidLaunchRequest(second, 'LUDO', 'CANCEL_REQUEST', 'admin@example.com', 0, 3000);
  assert.equal(cancelledLudo.LUDO.status, 'CANCELLED');
  assert.equal(cancelledLudo.QUIZ.status, 'PENDING');
  const normalized = normalizeGameLaunchRequests({
    LUDO: { status: 'PENDING', requestedAt: 1000, requestedBy: 'x'.repeat(161), requestedDraftUpdatedAt: 0 },
    SPIN: { status: 'PENDING', requestedAt: 1000, requestedBy: 'admin@example.com', requestedDraftUpdatedAt: 0, liveEnabled: true },
  });
  assert.equal(normalized.LUDO.status, 'NONE');
  assert.equal(normalized.SPIN.status, 'PENDING');
  assert.equal('liveEnabled' in normalized.SPIN, false);
});

test('paid-live request blockers always include missing runtime and settlement gates', () => {
  const blockers = paidLaunchBlockers(defaultGameManagementConfig(), 'SPIN');
  assert.ok(blockers.some((item) => /runtime/i.test(item)));
  assert.ok(blockers.some((item) => /settlement/i.test(item)));
  assert.ok(blockers.some((item) => /legal approval/i.test(item)));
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
