import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WITHDRAWAL_POLICY,
  agentSourceLimit,
  collectDepositSources,
  recordSourceProfitGrowth,
  recordBoostYieldSourceProfitGrowth,
  methodSourceLimit,
  methodWithdrawalSourceInfo,
  isWithdrawalMethodAvailable,
  isUserWithdrawalMethodVisible,
  isCashAgentWithdrawalVisible,
  fixedCashAgentIdOf,
} from '../withdrawal-policy.ts';

function fixture(overrides = {}) {
  return {
    paymentMeta: { withdrawalPolicy: { ...DEFAULT_WITHDRAWAL_POLICY } },
    walletAgents: [
      { id: 'WAG-A', name: 'Wallet A', methodId: 'PM-A', active: true },
      { id: 'WAG-B', name: 'Wallet B', methodId: 'PM-A', active: true },
    ],
    users: [{ id: 'u1', balance: 500 }],
    depositRequests: [],
    withdrawRequests: [],
    agentPayouts: [],
    transactions: [],
    ...overrides,
  };
}

const approvedDeposit = (id, methodId, amountUsd, sourceAgentId = '') => ({
  id, userId: 'u1', methodId, amountUsd, sourceAgentId, status: 'APPROVED', txId: `TX-${id}`,
});

const withdrawal = (id, methodId, amountUsd, status = 'PENDING', agentId = '') => ({
  id, userId: 'u1', methodId, amountUsd, status, agentId,
});

test('collects only credited deposits and does not double-count their linked ledger rows', () => {
  const db = fixture({
    depositRequests: [
      approvedDeposit('D1', 'PM-A', 100, 'WAG-A'),
      { ...approvedDeposit('D2', 'PM-A', 900, 'WAG-B'), status: 'PENDING' },
      { ...approvedDeposit('D3', 'PM-B', 800), status: 'REJECTED' },
    ],
    transactions: [
      { id: 'TX-D1', userId: 'u1', type: 'DEPOSIT', amount: 100, methodId: 'PM-A', metadata: { depositId: 'D1' } },
      { id: 'TX-OLD', userId: 'u1', type: 'DEPOSIT', amount: 25, metadata: { methodId: 'PM-B' } },
      { id: 'TX-PENDING', userId: 'u1', type: 'DEPOSIT', status: 'PENDING', amount: 500, methodId: 'PM-C' },
      { id: 'TX-FAILED', userId: 'u1', type: 'DEPOSIT', status: 'FAILED', amount: 600, methodId: 'PM-D' },
      { id: 'TX-CASH', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 30, agentId: 'AGT-1001' },
      { id: 'TX-OTHER', userId: 'u2', type: 'AGENT_TRANSFER_RECEIVED', amount: 999, agentId: 'AGT-1001' },
    ],
  });
  const sources = collectDepositSources(db, 'u1');
  assert.equal(sources.methods.get('PM-A'), 100);
  assert.equal(sources.methods.get('PM-B'), 25);
  assert.equal(sources.methods.has('PM-C'), false, 'a pending legacy ledger row must not create source allowance');
  assert.equal(sources.methods.has('PM-D'), false, 'a failed legacy ledger row must not create source allowance');
  assert.equal(sources.agents.get('WAG-A'), 100);
  assert.equal(sources.agents.has('WAG-B'), false);
  assert.equal(sources.agents.get('AGT-1001'), 30);
});

test('method and agent limits are independent and reserve pending/completed payouts', () => {
  const db = fixture({
    paymentMeta: { withdrawalPolicy: { ...DEFAULT_WITHDRAWAL_POLICY, singleMethodUnlimited: false, singleAgentUnlimited: false } },
    depositRequests: [
      approvedDeposit('D1', 'PM-A', 100, 'WAG-A'),
      approvedDeposit('D2', 'PM-A', 40, 'WAG-B'),
    ],
    withdrawRequests: [
      withdrawal('W1', 'PM-A', 20, 'PENDING', 'WAG-A'),
      withdrawal('W2', 'PM-A', 30, 'COMPLETED', 'WAG-B'),
      withdrawal('W3', 'PM-A', 99, 'REJECTED', 'WAG-A'),
    ],
    agentPayouts: [
      { id: 'APO-1', userId: 'u1', agentId: 'AGT-1001', amount: 8, status: 'PENDING' },
      { id: 'APO-2', userId: 'u1', agentId: 'AGT-1001', amount: 9, status: 'CANCELLED' },
    ],
    transactions: [
      { id: 'TX-CASH', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 25, agentId: 'AGT-1001' },
    ],
  });

  assert.deepEqual(methodSourceLimit(db, 'u1', 'PM-A'), {
    enabled: true, unlimited: false, depositedUsd: 140,
    baseCapUsd: 140, profitGrowthUsd: 0, lifetimeCapUsd: 140,
    reservedUsd: 50, availableUsd: 90,
  });
  assert.equal(agentSourceLimit(db, 'u1', 'WAG-A').availableUsd, 80);
  assert.equal(agentSourceLimit(db, 'u1', 'WAG-B').availableUsd, 10);
  assert.equal(agentSourceLimit(db, 'u1', 'AGT-1001').availableUsd, 17);
  assert.equal(methodSourceLimit(db, 'u1', 'PM-A', { excludeWithdrawId: 'W1' }).availableUsd, 110);
  assert.equal(agentSourceLimit(db, 'u1', 'WAG-A', { excludeWithdrawId: 'W1' }).availableUsd, 100);
});

test('single-source exceptions apply only to the matching sole source', () => {
  const db = fixture({
    depositRequests: [approvedDeposit('D1', 'PM-A', 12)],
    transactions: [{ id: 'TX-CASH', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 8, agentId: 'AGT-1001' }],
  });
  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').unlimited, true);
  assert.equal(methodSourceLimit(db, 'u1', 'PM-B').unlimited, false);
  assert.equal(agentSourceLimit(db, 'u1', 'WAG-A').unlimited, false);
  assert.equal(agentSourceLimit(db, 'u1', 'AGT-1001').unlimited, true);
  const walletAgentOnly = fixture({ depositRequests: [approvedDeposit('DW', 'PM-A', 12, 'WAG-A')] });
  assert.equal(agentSourceLimit(walletAgentOnly, 'u1', 'WAG-A').unlimited, true);

  db.depositRequests.push(approvedDeposit('D2', 'PM-B', 5));
  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').unlimited, false);
  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').availableUsd, 12);

  db.transactions.push({ id: 'TX-CASH-2', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 1, agentId: 'AGT-1002' });
  assert.equal(agentSourceLimit(db, 'u1', 'AGT-1001').unlimited, false);
  assert.equal(agentSourceLimit(db, 'u1', 'AGT-1001').availableUsd, 8);
});

test('wallet-agent options are limited to the selected method and source agents', () => {
  const db = fixture({
    paymentMeta: { withdrawalPolicy: { ...DEFAULT_WITHDRAWAL_POLICY, singleAgentUnlimited: false } },
    depositRequests: [
      approvedDeposit('D1', 'PM-A', 50, 'WAG-A'),
      approvedDeposit('D2', 'PM-A', 20, 'WAG-B'),
      approvedDeposit('D3', 'PM-B', 30, 'WAG-OTHER'),
    ],
    walletAgents: [
      { id: 'WAG-A', name: 'Wallet A', methodId: 'PM-A', active: true },
      { id: 'WAG-B', name: 'Wallet B', methodId: 'PM-A', active: true },
      { id: 'WAG-OTHER', name: 'Other method', methodId: 'PM-B', active: true },
    ],
  });
  const info = methodWithdrawalSourceInfo(db, 'u1', 'PM-A');
  assert.equal(info.agentRequired, true);
  assert.deepEqual(info.walletAgents.map((x) => x.id), ['WAG-A', 'WAG-B']);
  assert.equal(info.methodAvailableUsd, 70);
});

test('withdrawal catalogue is limited to matching method and cash-agent sources', () => {
  const db = fixture({
    paymentMeta: { withdrawalPolicy: { ...DEFAULT_WITHDRAWAL_POLICY, singleMethodUnlimited: false, singleAgentUnlimited: false } },
    agents: [{ id: 'AGT-1001', name: 'Cash A', isActive: true }],
  });
  const methodA = { id: 'PM-A', category: 'EWALLET' };
  const methodB = { id: 'PM-B', category: 'BANK' };
  const cashMethod = { id: 'PM-TG-AGENT', category: 'AGENT' };

  assert.equal(isWithdrawalMethodAvailable(db, 'u1', methodA), false);
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', cashMethod), false);
  db.depositRequests.push(approvedDeposit('D1', 'PM-A', 50));
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', methodA), true);
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', methodB), false);

  db.transactions.push({ id: 'TX-CASH', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 30, agentId: 'AGT-1001' });
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', cashMethod), true);
  db.agentPayouts.push({ id: 'APO-1', userId: 'u1', agentId: 'AGT-1001', amount: 30, status: 'PENDING' });
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', cashMethod), false, 'fully reserved cash-agent source is not offered');
  db.agents[0].isActive = false;
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', cashMethod), false, 'inactive cash agents are not offered');

  db.paymentMeta.withdrawalPolicy.agentCapsEnabled = false;
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', cashMethod), true, 'Admin can intentionally turn off agent-source enforcement');
});

test('a disabled wallet agent remains required and cannot fall back to method-only payout', () => {
  const db = fixture({
    walletAgents: [{ id: 'WAG-A', name: 'Wallet A', methodId: 'PM-A', active: false }],
    depositRequests: [approvedDeposit('D1', 'PM-A', 40, 'WAG-A')],
  });
  const info = methodWithdrawalSourceInfo(db, 'u1', 'PM-A');
  assert.equal(info.agentRequired, true);
  assert.deepEqual(info.walletAgents, []);
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', { id: 'PM-A', category: 'EWALLET' }), false);
});

test('disabling caps disables enforcement without changing the measured source totals', () => {
  const db = fixture({
    paymentMeta: { withdrawalPolicy: { methodCapsEnabled: false, agentCapsEnabled: false } },
    depositRequests: [approvedDeposit('D1', 'PM-A', 5, 'WAG-A')],
  });
  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').enabled, false);
  assert.equal(agentSourceLimit(db, 'u1', 'WAG-A').enabled, false);
  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').availableUsd, 5);
});

test('per-user method visibility hides only the selected user withdrawal method', () => {
  const db = fixture({
    users: [
      { id: 'u1', withdrawalControls: { hiddenMethodIds: ['PM-A'] } },
      { id: 'u2' },
    ],
    depositRequests: [
      approvedDeposit('D1', 'PM-A', 25),
      { ...approvedDeposit('D2', 'PM-A', 25), userId: 'u2' },
    ],
  });
  const method = { id: 'PM-A', category: 'EWALLET' };
  assert.equal(isUserWithdrawalMethodVisible(db.users[0], 'PM-A'), false);
  assert.equal(isUserWithdrawalMethodVisible(db.users[1], 'PM-A'), true);
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', method), false);
  assert.equal(isWithdrawalMethodAvailable(db, 'u2', method), true);
});

test('per-user method caps reduce lifetime allowance, count existing reservations, and never exceed credited source', () => {
  const db = fixture({
    depositRequests: [approvedDeposit('D1', 'PM-A', 100)],
    users: [{ id: 'u1', withdrawalControls: { methodCapOverridesUsd: { 'PM-A': 50 } } }],
    withdrawRequests: [withdrawal('W1', 'PM-A', 30, 'PENDING')],
  });
  const capped = methodSourceLimit(db, 'u1', 'PM-A');
  assert.deepEqual(capped, {
    enabled: true, unlimited: false, depositedUsd: 100,
    baseCapUsd: 50, profitGrowthUsd: 0, lifetimeCapUsd: 50,
    reservedUsd: 30, availableUsd: 20,
  });
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', { id: 'PM-A', category: 'EWALLET' }), true);

  db.users[0].withdrawalControls.methodCapOverridesUsd['PM-A'] = 150; // corrupted/stale storage must fail closed
  const clamped = methodSourceLimit(db, 'u1', 'PM-A');
  assert.equal(clamped.unlimited, false);
  assert.equal(clamped.availableUsd, 70, 'a stored value above deposits is clamped to credited source minus reservations');

  db.users[0].withdrawalControls.methodCapOverridesUsd['PM-A'] = 0;
  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').availableUsd, 0);
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', { id: 'PM-A', category: 'EWALLET' }), false);
});

test('referral commission growth keeps the existing full-growth-per-eligible-source rule', () => {
  const db = fixture({
    paymentMeta: { withdrawalPolicy: { ...DEFAULT_WITHDRAWAL_POLICY, singleMethodUnlimited: false, singleAgentUnlimited: false } },
    users: [{ id: 'u1', lifetimeProfit: 500, withdrawalControls: {
      methodCapOverridesUsd: { 'PM-A': 30 }, agentCapOverridesUsd: { 'AGT-A': 25 },
    } }],
    agents: [{ id: 'AGT-A', isActive: true }, { id: 'AGT-B', isActive: true }],
    depositRequests: [approvedDeposit('D1', 'PM-A', 50, 'WAG-A')],
    transactions: [
      { id: 'TX-AGT-A', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 40, agentId: 'AGT-A' },
    ],
  });

  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').profitGrowthUsd, 0, 'pre-feature lifetimeProfit is not backfilled');
  assert.deepEqual(recordSourceProfitGrowth(db, 'u1', 100), {
    methods: ['PM-A'], agents: ['WAG-A', 'AGT-A'],
  });
  db.depositRequests.push(approvedDeposit('D2', 'PM-B', 75, 'WAG-B'));
  db.transactions.push({ id: 'TX-AGT-B', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 60, agentId: 'AGT-B' });
  assert.deepEqual(recordSourceProfitGrowth(db, 'u1', 100), {
    methods: ['PM-A', 'PM-B'], agents: ['WAG-A', 'WAG-B', 'AGT-A', 'AGT-B'],
  });

  assert.deepEqual(methodSourceLimit(db, 'u1', 'PM-A'), {
    enabled: true, unlimited: false, depositedUsd: 50,
    baseCapUsd: 30, profitGrowthUsd: 200, lifetimeCapUsd: 230,
    reservedUsd: 0, availableUsd: 230,
  }, 'the Admin method base gets future growth added on top');
  assert.equal(methodSourceLimit(db, 'u1', 'PM-B').lifetimeCapUsd, 175);
  assert.equal(agentSourceLimit(db, 'u1', 'WAG-A').lifetimeCapUsd, 250);
  assert.equal(agentSourceLimit(db, 'u1', 'WAG-B').lifetimeCapUsd, 175);
  assert.equal(agentSourceLimit(db, 'u1', 'AGT-A').lifetimeCapUsd, 225, 'an Admin AGT base allowance grows by the same profit');
  assert.equal(agentSourceLimit(db, 'u1', 'AGT-B').lifetimeCapUsd, 160);

  db.withdrawRequests.push(withdrawal('W-PM-A', 'PM-A', 10, 'PENDING', 'WAG-A'));
  db.agentPayouts.push({ id: 'P-WAG-A', userId: 'u1', agentId: 'WAG-A', amount: 20, status: 'PENDING' });
  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').availableUsd, 220);
  assert.equal(agentSourceLimit(db, 'u1', 'WAG-A').availableUsd, 220, 'method and agent reservations are deducted from their matching source caps');
});

test('referral growth keeps depleted AGT sources eligible; failed or pending P2P rows and AGT payouts do not reduce principal', () => {
  const db = fixture({
    transactions: [
      { id: 'TX-AGT-A', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 50, agentId: 'AGT-A', timestamp: 100 },
      { id: 'TX-SEND-SETTLED', userId: 'u1', type: 'TRANSFER_SENT', amount: 50, timestamp: 200 },
      { id: 'TX-AGT-B', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 80, agentId: 'AGT-B', timestamp: 300 },
      { id: 'TX-SEND-FAILED', userId: 'u1', type: 'TRANSFER_SENT', amount: 80, timestamp: 400, status: 'FAILED' },
      { id: 'TX-SEND-PENDING', userId: 'u1', type: 'TRANSFER_SENT', amount: 20, timestamp: 500, status: 'PENDING' },
      { id: 'TX-AGENT-PAYOUT', userId: 'u1', type: 'AGENT_TRANSFER_SENT', amount: 40, timestamp: 600, payoutStatus: 'PENDING' },
    ],
  });

  const remaining = collectDepositSources(db, 'u1');
  assert.equal(remaining.agents.has('AGT-A'), false, 'a settled send fully depletes the earlier AGT lot');
  assert.equal(remaining.agents.get('AGT-B'), 80, 'failed and pending rows do not consume principal');
  assert.deepEqual(recordSourceProfitGrowth(db, 'u1', 10), {
    methods: [], agents: ['AGT-A', 'AGT-B'],
  }, 'referral eligibility remains based on the complete credited-source history');
  assert.equal(agentSourceLimit(db, 'u1', 'AGT-A').lifetimeCapUsd, 10);
  assert.equal(agentSourceLimit(db, 'u1', 'AGT-B').lifetimeCapUsd, 90);
});

test('future boost yield is prorated across unique deposit lots and credited only to each lot’s linked sources', () => {
  const db = fixture({
    users: [{ id: 'u1', lifetimeProfit: 500 }],
    depositRequests: [
      approvedDeposit('D1', 'PM-A', 40, 'WAG-A'),
      approvedDeposit('D2', 'PM-B', 60, 'WAG-B'),
    ],
    transactions: [
      { id: 'TX-AGT-A', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 40, agentId: 'AGT-A', timestamp: 100 },
      { id: 'TX-AGT-B', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 60, agentId: 'AGT-B', timestamp: 200 },
    ],
  });

  const lots = collectDepositSources(db, 'u1').lots;
  assert.equal(lots.length, 4, 'a method+WAG deposit is one economic deposit lot');
  const credited = recordBoostYieldSourceProfitGrowth(db, 'u1', 20);
  assert.deepEqual(credited, {
    methods: ['PM-A', 'PM-B'],
    agents: ['WAG-A', 'WAG-B', 'AGT-A', 'AGT-B'],
    depositLots: ['REQ:D1', 'REQ:D2', 'AGT:TX-AGT-A', 'AGT:TX-AGT-B'],
  });
  const growth = db.users[0].withdrawalSourceProfitGrowthUsd;
  assert.deepEqual(growth.depositLots, {
    'REQ:D1': 4, 'REQ:D2': 6, 'AGT:TX-AGT-A': 4, 'AGT:TX-AGT-B': 6,
  });
  assert.deepEqual(growth.methods, { 'PM-A': 4, 'PM-B': 6 });
  assert.deepEqual(growth.agents, { 'WAG-A': 4, 'WAG-B': 6, 'AGT-A': 4, 'AGT-B': 6 });
  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').profitGrowthUsd, 4);
  assert.equal(agentSourceLimit(db, 'u1', 'WAG-A').profitGrowthUsd, 4);
});

test('Send Money reduces AGT principal pro-rata across deposits that already existed, not methods or later AGT deposits', () => {
  const db = fixture({
    depositRequests: [approvedDeposit('D1', 'PM-A', 40, 'WAG-A')],
    transactions: [
      { id: 'TX-SEND-EARLY', userId: 'u1', type: 'TRANSFER_SENT', amount: 10, timestamp: 50 },
      { id: 'TX-AGT-A', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 40, agentId: 'AGT-A', timestamp: 100 },
      { id: 'TX-AGT-B', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 60, agentId: 'AGT-B', timestamp: 200 },
      { id: 'TX-SEND', userId: 'u1', type: 'TRANSFER_SENT', amount: 50, timestamp: 300 },
      { id: 'TX-AGT-C', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 25, agentId: 'AGT-C', timestamp: 400 },
    ],
  });

  const sources = collectDepositSources(db, 'u1');
  assert.equal(sources.methods.get('PM-A'), 40, 'the selected Send Money rule reduces AGT deposits only');
  assert.equal(sources.agents.get('WAG-A'), 40);
  assert.equal(sources.agents.get('AGT-A'), 20);
  assert.equal(sources.agents.get('AGT-B'), 30);
  assert.equal(sources.agents.get('AGT-C'), 25, 'the send predates this deposit, so it cannot consume it');
  assert.deepEqual(sources.lots.filter((lot) => lot.agentId.startsWith('AGT-')).map((lot) => [lot.id, lot.remainingUsd]), [
    ['AGT:TX-AGT-A', 20], ['AGT:TX-AGT-B', 30], ['AGT:TX-AGT-C', 25],
  ]);
});

test('later deposits receive no earlier boost growth; referral growth stays full-source and preserves lot records', () => {
  const db = fixture({
    users: [{ id: 'u1', lifetimeProfit: 500 }],
    depositRequests: [approvedDeposit('D1', 'PM-A', 100, 'WAG-A')],
  });

  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').profitGrowthUsd, 0, 'historical lifetimeProfit is not backfilled');
  recordBoostYieldSourceProfitGrowth(db, 'u1', 10);
  db.depositRequests.push(approvedDeposit('D2', 'PM-B', 100, 'WAG-B'));
  assert.equal(methodSourceLimit(db, 'u1', 'PM-B').profitGrowthUsd, 0, 'a newly credited deposit gets no prior yield share');
  assert.equal(db.users[0].withdrawalSourceProfitGrowthUsd.depositLots['REQ:D2'], undefined);

  recordBoostYieldSourceProfitGrowth(db, 'u1', 20);
  let growth = db.users[0].withdrawalSourceProfitGrowthUsd;
  assert.equal(growth.depositLots['REQ:D1'], 20);
  assert.equal(growth.depositLots['REQ:D2'], 10);
  assert.equal(growth.methods['PM-A'], 20);
  assert.equal(growth.methods['PM-B'], 10);

  recordSourceProfitGrowth(db, 'u1', 5); // referral commission: retain the old full-source rule
  growth = db.users[0].withdrawalSourceProfitGrowthUsd;
  assert.equal(growth.methods['PM-A'], 25);
  assert.equal(growth.methods['PM-B'], 15);
  assert.equal(growth.agents['WAG-A'], 25);
  assert.equal(growth.agents['WAG-B'], 15);
  assert.equal(growth.depositLots['REQ:D1'], 20, 'referral growth does not rewrite per-deposit boost-yield history');
  assert.equal(growth.depositLots['REQ:D2'], 10);
});

test('new boost allocation preserves previously recorded aggregate growth without reassigning it to old lots', () => {
  const db = fixture({
    users: [{ id: 'u1', withdrawalSourceProfitGrowthUsd: {
      methods: { 'PM-A': 7 }, agents: { 'WAG-A': 8 },
    } }],
    depositRequests: [approvedDeposit('D1', 'PM-A', 10, 'WAG-A')],
  });

  recordBoostYieldSourceProfitGrowth(db, 'u1', 2);
  const growth = db.users[0].withdrawalSourceProfitGrowthUsd;
  assert.equal(growth.methods['PM-A'], 9);
  assert.equal(growth.agents['WAG-A'], 10);
  assert.equal(growth.depositLots['REQ:D1'], 2);
});

test('per-user AGT lifetime source caps can raise or lower remaining allowance and still count reservations', () => {
  const db = fixture({
    paymentMeta: { withdrawalPolicy: { ...DEFAULT_WITHDRAWAL_POLICY, agentCapsEnabled: true, singleAgentUnlimited: true } },
    agents: [{ id: 'AGT-1001', name: 'Cash A', isActive: true }],
    users: [{ id: 'u1', withdrawalControls: { agentCapOverridesUsd: { 'AGT-1001': 100 } } }],
    transactions: [{ id: 'TX-A', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 30, agentId: 'AGT-1001' }],
    agentPayouts: [
      { id: 'P1', userId: 'u1', agentId: 'AGT-1001', amount: 20, status: 'PENDING' },
      { id: 'P2', userId: 'u1', agentId: 'AGT-1001', amount: 10, status: 'CLAIMED' },
      { id: 'P3', userId: 'u1', agentId: 'AGT-1001', amount: 50, status: 'CANCELLED' },
    ],
  });
  const raised = agentSourceLimit(db, 'u1', 'AGT-1001');
  assert.deepEqual(raised, {
    enabled: true, unlimited: false, depositedUsd: 30,
    baseCapUsd: 100, profitGrowthUsd: 0, lifetimeCapUsd: 100,
    reservedUsd: 30, availableUsd: 70,
  });
  db.paymentMeta.withdrawalPolicy.agentCapsEnabled = false;
  assert.deepEqual(agentSourceLimit(db, 'u1', 'AGT-1001'), raised, 'the per-user override remains enforced when global AGT caps are off');

  db.users[0].withdrawalControls.agentCapOverridesUsd['AGT-1001'] = 25;
  const loweredBelowReserved = agentSourceLimit(db, 'u1', 'AGT-1001');
  assert.equal(loweredBelowReserved.enabled, true);
  assert.equal(loweredBelowReserved.availableUsd, 0, 'a reduced lifetime cap cannot erase an already reserved/paid amount');

  db.users[0].withdrawalControls.agentCapOverridesUsd['AGT-1001'] = 40;
  const lowered = agentSourceLimit(db, 'u1', 'AGT-1001');
  assert.equal(lowered.availableUsd, 10, 'pending and claimed payouts reduce the Admin lifetime cap');

  delete db.users[0].withdrawalControls.agentCapOverridesUsd;
  const restoredDefault = agentSourceLimit(db, 'u1', 'AGT-1001');
  assert.equal(restoredDefault.enabled, false, 'global source caps stay off once the per-user override is removed');
  assert.equal(restoredDefault.availableUsd, 0, 'blank Admin override restores credited-source default less used/reserved payouts');

  db.paymentMeta.withdrawalPolicy.agentCapsEnabled = true;
  const globalDefault = agentSourceLimit(db, 'u1', 'AGT-1001');
  assert.equal(globalDefault.enabled, true);
  assert.equal(globalDefault.unlimited, true, 'without a per-user override, the configured single-agent unlimited exception remains intact');
});

test('a per-user AGT override can make Cash Agent available without recorded source credits', () => {
  const db = fixture({
    paymentMeta: { withdrawalPolicy: { ...DEFAULT_WITHDRAWAL_POLICY, agentCapsEnabled: true, singleAgentUnlimited: false } },
    paymentMethods: [{ id: 'PM-TG-AGENT', category: 'AGENT' }],
    agents: [{ id: 'AGT-1001', name: 'Cash A', isActive: true }],
    users: [{ id: 'u1', withdrawalControls: { agentCapOverridesUsd: { 'AGT-1001': 25 } } }],
  });
  assert.equal(agentSourceLimit(db, 'u1', 'AGT-1001').availableUsd, 25);
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', { id: 'PM-TG-AGENT', category: 'AGENT' }), true);

  db.users[0].withdrawalControls.agentCapOverridesUsd['AGT-1001'] = 0;
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', { id: 'PM-TG-AGENT', category: 'AGENT' }), false);
});

test('per-user caps remain enforced when global method caps are off; AGT selection is distinct from WAG source attribution', () => {
  const user = { id: 'u1', withdrawalControls: { methodCapOverridesUsd: { 'PM-A': 40 }, fixedCashAgentId: 'AGT-1001' } };
  const db = fixture({
    paymentMeta: { withdrawalPolicy: { methodCapsEnabled: false, agentCapsEnabled: true } },
    users: [user],
    depositRequests: [approvedDeposit('D1', 'PM-A', 90, 'WAG-A')],
  });
  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').enabled, true);
  assert.equal(methodSourceLimit(db, 'u1', 'PM-A').availableUsd, 40);
  assert.equal(fixedCashAgentIdOf(user), 'AGT-1001');
  assert.equal(agentSourceLimit(db, 'u1', 'WAG-A').depositedUsd, 90, 'Admin fixed AGT must not alter the Wallet Agent source');
  assert.equal(agentSourceLimit(db, 'u1', 'AGT-1001').depositedUsd, 0);
});

test('hiding the cash-agent method blocks its withdrawal flow without affecting other methods', () => {
  const db = fixture({
    paymentMethods: [{ id: 'PM-TG-AGENT', category: 'AGENT' }, { id: 'PM-A', category: 'EWALLET' }],
    users: [{ id: 'u1', withdrawalControls: { hiddenMethodIds: ['PM-TG-AGENT'] } }],
    agents: [{ id: 'AGT-1001', name: 'Cash A', isActive: true }],
    depositRequests: [approvedDeposit('D1', 'PM-A', 25)],
    transactions: [{ id: 'TX-CASH', userId: 'u1', type: 'AGENT_TRANSFER_RECEIVED', amount: 10, agentId: 'AGT-1001' }],
  });
  assert.equal(isCashAgentWithdrawalVisible(db, db.users[0]), false);
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', db.paymentMethods[0]), false);
  assert.equal(isWithdrawalMethodAvailable(db, 'u1', db.paymentMethods[1]), true);
});
