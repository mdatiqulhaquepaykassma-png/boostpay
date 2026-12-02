import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AGENT_REFERRAL_CONFIG,
  agentReferralDailyCount,
  agentReferralNetworkStats,
  calculateAgentReferralCommissionShares,
  createAgentReferralLink,
  ensureAgentReferralCollections,
  normalizeAgentReferralConfig,
} from '../agent-referrals.ts';

function fixture(overrides = {}) {
  return {
    config: {},
    agents: [
      { id: 'AGT-1001', name: 'Alpha', isActive: true },
      { id: 'AGT-1002', name: 'Bravo', isActive: true },
      { id: 'AGT-1003', name: 'Charlie', isActive: true },
      { id: 'AGT-1004', name: 'Delta', isActive: true },
    ],
    agentReferrals: [],
    agentReferralCommissions: [],
    ...overrides,
  };
}

test('agent referral defaults are enabled at 10%, capped at 20 direct joins/day and 60 payout levels', () => {
  const db = fixture();
  assert.deepEqual(ensureAgentReferralCollections(db), DEFAULT_AGENT_REFERRAL_CONFIG);
  assert.deepEqual(db.config.agentReferral, DEFAULT_AGENT_REFERRAL_CONFIG);
  assert.deepEqual(db.agentReferrals, []);
  assert.deepEqual(db.agentReferralCommissions, []);
});

test('admin referral settings are clamped to safe rate, daily limit and level bounds', () => {
  assert.deepEqual(normalizeAgentReferralConfig({ enabled: false, ratePercent: 200, dailyReferralLimit: 0, maxLevels: 999 }), {
    enabled: false,
    ratePercent: 100,
    dailyReferralLimit: 1,
    maxLevels: 60,
  });
  assert.deepEqual(normalizeAgentReferralConfig({ ratePercent: -5, dailyReferralLimit: 25.9, maxLevels: 3.8 }), {
    enabled: true,
    ratePercent: 0,
    dailyReferralLimit: 25,
    maxLevels: 3,
  });
});

test('only a valid existing AGT ID can refer a new agent; invalid links do not prevent signup', () => {
  const db = fixture();
  db.agents.push({ id: 'AGT-2000', name: 'New agent', isActive: true });
  const linked = createAgentReferralLink(db, 'AGT-2000', 'agt-1001', 1_800_000_000_000);
  assert.deepEqual(linked, { applied: true, referrerId: 'AGT-1001', reason: 'APPLIED' });
  assert.equal(db.agentReferrals[0].referredId, 'AGT-2000');
  assert.equal(db.agents.find((a) => a.id === 'AGT-2000').referredByAgentId, 'AGT-1001');

  for (const code of ['1001', 'PM-1001', 'U1001', 'UNKNOWN']) {
    db.agents.push({ id: `AGT-NEW-${db.agents.length}`, isActive: true });
    const id = db.agents.at(-1).id;
    assert.equal(createAgentReferralLink(db, id, code, 1_800_000_000_001).reason, 'UNKNOWN_AGENT');
  }
});

test('inactive referrers, disabled settings, duplicate links and daily caps fail closed', () => {
  const disabled = fixture({ config: { agentReferral: { enabled: false } } });
  disabled.agents.push({ id: 'AGT-2000', isActive: true });
  assert.equal(createAgentReferralLink(disabled, 'AGT-2000', 'AGT-1001', 1_800_000_000_000).reason, 'DISABLED');

  const inactive = fixture();
  inactive.agents[0].isActive = false;
  inactive.agents.push({ id: 'AGT-2000', isActive: true });
  assert.equal(createAgentReferralLink(inactive, 'AGT-2000', 'AGT-1001', 1_800_000_000_000).reason, 'INACTIVE_AGENT');

  const duplicate = fixture({ agentReferrals: [{ id: 'AR-1', referrerId: 'AGT-1001', referredId: 'AGT-1002', createdAt: 1, dayKey: '1970-01-01' }] });
  assert.equal(createAgentReferralLink(duplicate, 'AGT-1002', 'AGT-1003', 1_800_000_000_000).reason, 'ALREADY_LINKED');

  const limited = fixture({
    config: { agentReferral: { dailyReferralLimit: 1 } },
    agentReferrals: [{ id: 'AR-1', referrerId: 'AGT-1001', referredId: 'AGT-1002', createdAt: 1_800_000_000_000, dayKey: '2027-01-15' }],
  });
  limited.agents.push({ id: 'AGT-2000', isActive: true });
  assert.equal(agentReferralDailyCount(limited, 'AGT-1001', '2027-01-15'), 1);
  assert.equal(createAgentReferralLink(limited, 'AGT-2000', 'AGT-1001', 1_800_000_000_001).reason, 'DAILY_LIMIT');
});

test('a new signup cannot create a self link or a referral cycle', () => {
  const db = fixture({ agentReferrals: [{ id: 'AR-1', referrerId: 'AGT-1002', referredId: 'AGT-1001', createdAt: 1 }] });
  assert.equal(createAgentReferralLink(db, 'AGT-1001', 'AGT-1001', 1_800_000_000_000).reason, 'UNKNOWN_AGENT');
  db.agents.push({ id: 'AGT-2000', isActive: true });
  db.agentReferrals.push({ id: 'AR-2', referrerId: 'AGT-2000', referredId: 'AGT-1002', createdAt: 2 });
  assert.equal(createAgentReferralLink(db, 'AGT-2000', 'AGT-1001', 1_800_000_000_000).reason, 'CYCLE');
});

test('referral shares use actual agent commission income: 10%, then 5%, then 2.5%', () => {
  const db = fixture({
    agentReferrals: [
      { id: 'AR-1', referrerId: 'AGT-1001', referredId: 'AGT-1002', createdAt: 1 },
      { id: 'AR-2', referrerId: 'AGT-1002', referredId: 'AGT-1003', createdAt: 2 },
      { id: 'AR-3', referrerId: 'AGT-1003', referredId: 'AGT-1004', createdAt: 3 },
    ],
  });
  const shares = calculateAgentReferralCommissionShares(db, 'AGT-1004', 20, 'ALD-SOURCE-1', 1_800_000_000_000);
  assert.deepEqual(shares.map((row) => [row.referrerId, row.level, row.ratePercent, row.amountUsd]), [
    ['AGT-1003', 1, 10, 2],
    ['AGT-1002', 2, 5, 1],
    ['AGT-1001', 3, 2.5, 0.5],
  ]);
  assert.equal(shares.reduce((sum, row) => sum + row.amountUsd, 0), 3.5, 'all levels are based on the $20 commission event, not the payment volume');
});

test('disabled/inactive upline misses only its own level and deeper levels are not overpaid', () => {
  const db = fixture({
    agents: [
      { id: 'AGT-1001', isActive: true },
      { id: 'AGT-1002', isActive: false },
      { id: 'AGT-1003', isActive: true },
      { id: 'AGT-1004', isActive: true },
    ],
    agentReferrals: [
      { id: 'AR-1', referrerId: 'AGT-1001', referredId: 'AGT-1002', createdAt: 1 },
      { id: 'AR-2', referrerId: 'AGT-1002', referredId: 'AGT-1003', createdAt: 2 },
      { id: 'AR-3', referrerId: 'AGT-1003', referredId: 'AGT-1004', createdAt: 3 },
    ],
  });
  const shares = calculateAgentReferralCommissionShares(db, 'AGT-1004', 20, 'ALD-SOURCE-2', 1_800_000_000_000);
  assert.deepEqual(shares.map((row) => [row.referrerId, row.level, row.amountUsd]), [
    ['AGT-1003', 1, 2],
    ['AGT-1001', 3, 0.5],
  ]);
});

test('commission payout is disabled by Admin, bounded by max levels, idempotent by source ledger, and cycle safe', () => {
  const graph = [
    { id: 'AR-1', referrerId: 'AGT-1001', referredId: 'AGT-1002', createdAt: 1 },
    { id: 'AR-2', referrerId: 'AGT-1002', referredId: 'AGT-1003', createdAt: 2 },
    { id: 'AR-3', referrerId: 'AGT-1003', referredId: 'AGT-1004', createdAt: 3 },
  ];
  const db = fixture({ config: { agentReferral: { maxLevels: 2 } }, agentReferrals: graph });
  assert.equal(calculateAgentReferralCommissionShares(db, 'AGT-1004', 20, 'ALD-SOURCE-3').length, 2);
  db.agentReferralCommissions.push({ sourceLedgerId: 'ALD-SOURCE-4' });
  assert.deepEqual(calculateAgentReferralCommissionShares(db, 'AGT-1004', 20, 'ALD-SOURCE-4'), []);

  const turnedOff = fixture({ config: { agentReferral: { enabled: false } }, agentReferrals: graph });
  assert.deepEqual(calculateAgentReferralCommissionShares(turnedOff, 'AGT-1004', 20, 'ALD-SOURCE-5'), []);

  const cycle = fixture({
    agentReferrals: [
      { id: 'AR-1', referrerId: 'AGT-1001', referredId: 'AGT-1002', createdAt: 1 },
      { id: 'AR-2', referrerId: 'AGT-1002', referredId: 'AGT-1003', createdAt: 2 },
      { id: 'AR-3', referrerId: 'AGT-1003', referredId: 'AGT-1001', createdAt: 3 },
      { id: 'AR-4', referrerId: 'AGT-1003', referredId: 'AGT-1004', createdAt: 4 },
    ],
  });
  assert.equal(calculateAgentReferralCommissionShares(cycle, 'AGT-1004', 20, 'ALD-SOURCE-6').length, 3);
  assert.deepEqual(agentReferralNetworkStats(cycle, 'AGT-1001').levelCounts, [1, 1, 1]);
});

test('Admin-selected rate and depth cannot pay more than the source agent earned', () => {
  const db = fixture({
    config: { agentReferral: { ratePercent: 100, maxLevels: 5 } },
    agentReferrals: [
      { id: 'AR-1', referrerId: 'AGT-1001', referredId: 'AGT-1002', createdAt: 1 },
      { id: 'AR-2', referrerId: 'AGT-1002', referredId: 'AGT-1003', createdAt: 2 },
      { id: 'AR-3', referrerId: 'AGT-1003', referredId: 'AGT-1004', createdAt: 3 },
    ],
  });
  const shares = calculateAgentReferralCommissionShares(db, 'AGT-1004', 20, 'ALD-SOURCE-CAP');
  assert.equal(shares.reduce((sum, row) => sum + row.amountUsd, 0), 20);
});
