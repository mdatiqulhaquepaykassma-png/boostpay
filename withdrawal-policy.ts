/**
 * Deposit-source withdrawal limits.
 *
 * The wallet balance / boosted-profit rules still decide whether a user has
 * money available to withdraw. This module adds a second, independent ceiling:
 * the amount of approved deposits attributed to the selected payment method
 * and/or agent, less pending and completed withdrawals already charged to that
 * source.
 *
 * Source records:
 *  - payment-method deposits: approved depositRequests and explicitly tagged
 *    DEPOSIT ledger rows (the latter are not double-counted when they belong to
 *    a depositRequest);
 *  - wallet-agent deposits: the same approved request, attributed to the
 *    Wallet Agent who reviewed it (or an Admin-assigned sourceAgentId);
 *  - cash-agent deposits: AGENT_TRANSFER_RECEIVED ledger rows.
 */

export type WithdrawalPolicy = {
  methodCapsEnabled: boolean;
  agentCapsEnabled: boolean;
  singleMethodUnlimited: boolean;
  singleAgentUnlimited: boolean;
};

export const DEFAULT_WITHDRAWAL_POLICY: WithdrawalPolicy = {
  methodCapsEnabled: true,
  agentCapsEnabled: true,
  singleMethodUnlimited: true,
  singleAgentUnlimited: true,
};

/** Per-user withdrawal restrictions configured from Admin → Users. */
export type UserWithdrawalControls = {
  /** Hidden withdrawal methods; an empty list keeps all globally-eligible methods visible. */
  hiddenMethodIds: string[];
  /** Total lifetime cap per method. Each value may only be below that method's credited deposits. */
  methodCapOverridesUsd: Record<string, number>;
  /** Per-user lifetime AGT cash-source allowance; intentionally may raise or lower the credited-source default. */
  agentCapOverridesUsd: Record<string, number>;
  /** Suggested AGT payout handler for future withdrawals; it does not change source attribution. */
  preferredCashAgentId: string;
  /** Require this AGT handler for future Cash Agent withdrawals; empty leaves the choice open. */
  fixedCashAgentId: string;
};

export type SourceLimit = {
  enabled: boolean;
  unlimited: boolean;
  depositedUsd: number;
  baseCapUsd: number;
  profitGrowthUsd: number;
  lifetimeCapUsd: number;
  reservedUsd: number;
  availableUsd: number;
};

const round8 = (n: number) => Number((Number.isFinite(n) ? n : 0).toFixed(8));
const keyOf = (v: any) => String(v ?? '').trim();
const amountOf = (v: any) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function userWithdrawalControlsOf(user: any): UserWithdrawalControls {
  const raw = user?.withdrawalControls && typeof user.withdrawalControls === 'object' && !Array.isArray(user.withdrawalControls)
    ? user.withdrawalControls : {};
  const hiddenMethodIds = Array.from(new Set<string>((Array.isArray(raw.hiddenMethodIds) ? raw.hiddenMethodIds : [])
    .map((id: any) => keyOf(id).toUpperCase())
    .filter((id: string) => /^PM-[A-Z0-9_-]{1,64}$/.test(id)))).slice(0, 300);
  const methodCapOverridesUsd: Record<string, number> = {};
  const rawCaps = raw.methodCapOverridesUsd && typeof raw.methodCapOverridesUsd === 'object' && !Array.isArray(raw.methodCapOverridesUsd)
    ? raw.methodCapOverridesUsd : {};
  for (const [methodId, rawCap] of Object.entries(rawCaps)) {
    const id = keyOf(methodId).toUpperCase();
    const cap = Number(rawCap);
    if (!/^PM-[A-Z0-9_-]{1,64}$/.test(id) || !Number.isFinite(cap) || cap < 0) continue;
    methodCapOverridesUsd[id] = round8(cap);
  }
  const agentCapOverridesUsd: Record<string, number> = {};
  const rawAgentCaps = raw.agentCapOverridesUsd && typeof raw.agentCapOverridesUsd === 'object' && !Array.isArray(raw.agentCapOverridesUsd)
    ? raw.agentCapOverridesUsd : {};
  for (const [agentId, rawCap] of Object.entries(rawAgentCaps).slice(0, 300)) {
    const id = keyOf(agentId);
    const cap = Number(rawCap);
    if (!isCashAgentId(id) || !Number.isFinite(cap) || cap < 0 || cap > 1e12) continue;
    agentCapOverridesUsd[id] = round8(cap);
  }
  const fixedCashAgentId = keyOf(raw.fixedCashAgentId);
  return {
    hiddenMethodIds,
    methodCapOverridesUsd,
    agentCapOverridesUsd,
    preferredCashAgentId: keyOf(raw.preferredCashAgentId || fixedCashAgentId),
    fixedCashAgentId,
  };
}

export function isUserWithdrawalMethodVisible(user: any, methodId: any): boolean {
  const id = keyOf(methodId).toUpperCase();
  return !userWithdrawalControlsOf(user).hiddenMethodIds.includes(id);
}

export function preferredCashAgentIdOf(user: any): string {
  return userWithdrawalControlsOf(user).preferredCashAgentId;
}

export function fixedCashAgentIdOf(user: any): string {
  return userWithdrawalControlsOf(user).fixedCashAgentId;
}

/** The standalone Cash Agent withdrawal flow is represented by an AGENT method. */
export function isCashAgentWithdrawalVisible(db: any, user: any): boolean {
  const methods = Array.isArray(db?.paymentMethods) ? db.paymentMethods : [];
  const agentMethods = methods.filter((m: any) => String(m?.category || '').toUpperCase() === 'AGENT');
  if (!agentMethods.length) return true;
  const cashMethod = agentMethods.find((m: any) => keyOf(m.id).toUpperCase() === 'PM-TG-AGENT') || agentMethods[0];
  return isUserWithdrawalMethodVisible(user, cashMethod?.id);
}

export function normalizeWithdrawalPolicy(value: any): WithdrawalPolicy {
  const src = value && typeof value === 'object' ? value : {};
  const bool = (key: keyof WithdrawalPolicy) => src[key] === undefined
    ? DEFAULT_WITHDRAWAL_POLICY[key]
    : src[key] === true || src[key] === 1 || src[key] === 'true';
  return {
    methodCapsEnabled: bool('methodCapsEnabled'),
    agentCapsEnabled: bool('agentCapsEnabled'),
    singleMethodUnlimited: bool('singleMethodUnlimited'),
    singleAgentUnlimited: bool('singleAgentUnlimited'),
  };
}

/** Add missing defaults without touching any other payment metadata. */
export function ensureWithdrawalPolicy(db: any): WithdrawalPolicy {
  if (!db.paymentMeta || typeof db.paymentMeta !== 'object' || Array.isArray(db.paymentMeta)) {
    db.paymentMeta = { version: 1 };
  }
  const policy = normalizeWithdrawalPolicy(db.paymentMeta.withdrawalPolicy);
  db.paymentMeta.withdrawalPolicy = policy;
  return policy;
}

function addAmount(map: Map<string, number>, id: any, value: any) {
  const key = keyOf(id);
  const amount = amountOf(value);
  if (!key || amount <= 0) return;
  map.set(key, round8((map.get(key) || 0) + amount));
}

function walletAgentIdFromReview(db: any, row: any): string {
  const explicit = keyOf(row?.sourceAgentId || row?.agentId);
  if (explicit) return explicit;
  const reviewer = keyOf(row?.reviewedBy);
  const prefix = 'walletagent:';
  if (!reviewer.toLowerCase().startsWith(prefix)) return '';
  const email = reviewer.slice(prefix.length).trim().toLowerCase();
  if (!email) return '';
  const agent = (Array.isArray(db?.walletAgents) ? db.walletAgents : [])
    .find((a: any) => String(a.email || '').trim().toLowerCase() === email);
  return agent ? keyOf(agent.id) : '';
}

export type DepositSourceLot = {
  /** Stable request/ledger key for this one credited deposit. */
  id: string;
  timestamp: number;
  creditedUsd: number;
  /** Remaining principal after pro-rata Send Money deductions from AGT lots. */
  remainingUsd: number;
  methodId: string;
  agentId: string;
};

export type DepositSources = {
  methods: Map<string, number>;
  agents: Map<string, number>;
  /** Wallet-agent source amounts, keyed by payment method, then wallet-agent ID. */
  walletAgentsByMethod: Map<string, Map<string, number>>;
  /** Unique credited deposits; a deposit attributed to both a method and WAG is still one lot. */
  lots: DepositSourceLot[];
};

function timestampOf(...values: any[]): number {
  for (const value of values) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
    if (typeof value === 'string' && value.trim()) {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return 0;
}

const SOURCE_UNIT = 100_000_000n;
function sourceUnits(value: number): bigint {
  return BigInt(Math.round(round8(value) * Number(SOURCE_UNIT)));
}
function sourceUsd(units: bigint): number {
  return round8(Number(units) / Number(SOURCE_UNIT));
}

/** Allocate integer 1e-8 USD units by largest remainder; shares sum exactly to totalUnits. */
function allocateProRataUnits(totalUnits: bigint, weights: bigint[]): bigint[] {
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0n);
  if (totalUnits <= 0n || totalWeight <= 0n || weights.length === 0) return weights.map(() => 0n);
  const shares = weights.map((weight) => totalUnits * weight / totalWeight);
  const remainders = weights.map((weight, index) => ({
    index,
    remainder: (totalUnits * weight) % totalWeight,
  })).sort((a, b) => a.remainder === b.remainder
    ? a.index - b.index
    : a.remainder > b.remainder ? -1 : 1);
  let left = totalUnits - shares.reduce((sum, share) => sum + share, 0n);
  for (let i = 0; left > 0n && remainders.length > 0; i++, left--) {
    shares[remainders[i % remainders.length].index] += 1n;
  }
  return shares;
}

/**
 * Collect one lot per credited deposit. A method deposit attributed to a WAG is
 * one economic lot with two source labels, not two weights in yield allocation.
 * P2P Send Money reduces only AGT lots, pro-rata across the AGT principal that
 * existed when each send was made; the send can never consume a later deposit.
 */
export function collectDepositSources(
  db: any,
  userId: any,
  options: { applySendMoneyDeductions?: boolean } = {},
): DepositSources {
  const uid = keyOf(userId);
  const lots: DepositSourceLot[] = [];
  const seenLotIds = new Set<string>();
  const creditedRequestIds = new Set<string>();
  const linkedTransactionIds = new Set<string>();
  const requests = Array.isArray(db?.depositRequests) ? db.depositRequests : [];
  const transactions = Array.isArray(db?.transactions) ? db.transactions : [];
  const transactionById = new Map<string, any>();
  for (const tx of transactions) if (tx?.id !== undefined) transactionById.set(keyOf(tx.id), tx);

  const addLot = (lot: DepositSourceLot) => {
    if (!lot.id || seenLotIds.has(lot.id) || lot.creditedUsd <= 0) return;
    seenLotIds.add(lot.id);
    lots.push({ ...lot, remainingUsd: round8(lot.creditedUsd) });
  };

  for (const row of requests) {
    if (keyOf(row.userId) !== uid) continue;
    if (!['APPROVED', 'COMPLETED', 'CREDITED'].includes(String(row.status || '').toUpperCase())) continue;
    const methodId = keyOf(row.methodId);
    const amount = amountOf(row.amountUsd);
    if (!methodId || amount <= 0) continue;
    const requestId = keyOf(row.id);
    const txId = keyOf(row.txId);
    const linkedTx = txId ? transactionById.get(txId) : undefined;
    const id = `REQ:${requestId || txId}`;
    if (requestId) creditedRequestIds.add(requestId);
    if (txId) linkedTransactionIds.add(txId);
    addLot({
      id,
      timestamp: timestampOf(linkedTx?.timestamp, row.reviewedAt, row.updatedAt, row.createdAt, row.timestamp),
      creditedUsd: round8(amount), remainingUsd: round8(amount),
      methodId,
      agentId: walletAgentIdFromReview(db, row),
    });
  }

  transactions.forEach((tx: any) => {
    if (keyOf(tx.userId) !== uid) return;
    const type = String(tx.type || '').toUpperCase();
    if (type === 'AGENT_TRANSFER_RECEIVED') {
      const agentId = keyOf(tx.agentId || tx.senderId || tx.metadata?.agentId);
      const amount = amountOf(tx.amount);
      if (!agentId || amount <= 0) return;
      addLot({
        id: `AGT:${keyOf(tx.id)}`,
        timestamp: timestampOf(tx.timestamp, tx.createdAt),
        creditedUsd: round8(amount), remainingUsd: round8(amount), methodId: '', agentId,
      });
      return;
    }
    if (type !== 'DEPOSIT') return;
    const status = String(tx.status || '').toUpperCase();
    // A legacy DEPOSIT row without a status is treated as credited (older
    // successful callbacks had no status field), but explicit non-success rows
    // must never create source allowance.
    if (status && !['CREDITED', 'APPROVED', 'COMPLETED', 'SUCCESS', 'SUCCEEDED', 'SUCCESSFUL'].includes(status)) return;
    if (linkedTransactionIds.has(keyOf(tx.id))) return;
    const linkedDepositId = keyOf(tx.metadata?.depositId || tx.depositId || '');
    if (linkedDepositId && creditedRequestIds.has(linkedDepositId)) return;
    if (creditedRequestIds.has(keyOf(tx.referenceId))) return;
    const methodId = keyOf(tx.methodId || tx.metadata?.methodId);
    const amount = amountOf(tx.amount);
    if (!methodId || amount <= 0) return; // do not guess a source for legacy/unattributed deposits
    const agentId = keyOf(tx.sourceAgentId || tx.agentId || tx.metadata?.sourceAgentId || tx.metadata?.agentId);
    addLot({
      id: `DEPOSIT:${keyOf(tx.id)}`,
      timestamp: timestampOf(tx.timestamp, tx.createdAt),
      creditedUsd: round8(amount), remainingUsd: round8(amount), methodId, agentId,
    });
  });

  // Referral commissions keep the prior credited-source eligibility rule. Their
  // allocator asks for an unadjusted view; boost yield and withdrawal limits use
  // remaining principal after successful P2P Send Money debits.
  if (options.applySendMoneyDeductions !== false) {
    // The /api/transfer route creates TRANSFER_SENT only after it debits and
    // credits both wallets, then commits the receipt and ledger together. Failed
    // sends have no such row; ignore any explicitly non-settled legacy/imported row.
    // Cash-agent payouts use AGENT_TRANSFER_SENT plus payoutStatus and are handled
    // as payout reservations, not as P2P Send Money principal deductions.
    const nonSettledStatuses = new Set([
      'PENDING', 'PROCESSING', 'FAILED', 'FAILURE', 'REJECTED', 'CANCELLED', 'CANCELED',
      'EXPIRED', 'REFUNDED', 'REVERSED', 'VOID', 'VOIDED', 'ABORTED', 'ERROR',
    ]);
    const sends: Array<{ amount: number; timestamp: number; index: number }> = [];
    transactions.forEach((tx: any, index: number) => {
      if (keyOf(tx.userId) !== uid || String(tx.type || '').toUpperCase() !== 'TRANSFER_SENT') return;
      if (nonSettledStatuses.has(String(tx.status || '').toUpperCase())) return;
      const amount = amountOf(tx.amount);
      const timestamp = timestampOf(tx.timestamp, tx.createdAt);
      if (amount > 0 && timestamp > 0) sends.push({ amount, timestamp, index });
    });
    sends.sort((a, b) => a.timestamp - b.timestamp || b.index - a.index);
    for (const send of sends) {
      const eligibleLots = lots.filter((lot) => isCashAgentId(lot.agentId)
        && lot.timestamp <= send.timestamp && sourceUnits(lot.remainingUsd) > 0n);
      if (!eligibleLots.length) continue;
      const weights = eligibleLots.map((lot) => sourceUnits(lot.remainingUsd));
      const totalPrincipal = weights.reduce((sum, weight) => sum + weight, 0n);
      const deduction = sourceUnits(send.amount) < totalPrincipal ? sourceUnits(send.amount) : totalPrincipal;
      const deductions = allocateProRataUnits(deduction, weights);
      eligibleLots.forEach((lot, index) => {
        lot.remainingUsd = sourceUsd(weights[index] - deductions[index]);
      });
    }
  }

  const methods = new Map<string, number>();
  const agents = new Map<string, number>();
  const walletAgentsByMethod = new Map<string, Map<string, number>>();
  for (const lot of lots) {
    const amount = amountOf(lot.remainingUsd);
    if (amount <= 0) continue;
    addAmount(methods, lot.methodId, amount);
    addAmount(agents, lot.agentId, amount);
    if (isWalletAgentId(lot.agentId) && lot.methodId) {
      let byAgent = walletAgentsByMethod.get(lot.methodId);
      if (!byAgent) {
        byAgent = new Map<string, number>();
        walletAgentsByMethod.set(lot.methodId, byAgent);
      }
      addAmount(byAgent, lot.agentId, amount);
    }
  }
  return { methods, agents, walletAgentsByMethod, lots };
}

export type SourceProfitGrowthKind = 'method' | 'agent';

/** Read profit earned into the lifetime cap after this source was first credited. */
export function sourceProfitGrowthUsdOf(user: any, kind: SourceProfitGrowthKind, sourceId: any): number {
  const map = kind === 'method'
    ? user?.withdrawalSourceProfitGrowthUsd?.methods
    : user?.withdrawalSourceProfitGrowthUsd?.agents;
  const amount = Number(map && map[keyOf(sourceId)]);
  return Number.isFinite(amount) && amount > 0 ? round8(amount) : 0;
}

type SourceProfitGrowthMaps = {
  methods: Record<string, number>;
  agents: Record<string, number>;
  /** New boost yield is recorded against the stable ID of each credited deposit lot. */
  depositLots: Record<string, number>;
};

function sourceProfitGrowthMapsOf(user: any): SourceProfitGrowthMaps {
  const raw = user?.withdrawalSourceProfitGrowthUsd && typeof user.withdrawalSourceProfitGrowthUsd === 'object'
    && !Array.isArray(user.withdrawalSourceProfitGrowthUsd) ? user.withdrawalSourceProfitGrowthUsd : {};
  const normalize = (value: any, validId: (id: string) => boolean) => {
    const out: Record<string, number> = {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
    for (const [rawId, rawValue] of Object.entries(value)) {
      const id = keyOf(rawId);
      const amount = Number(rawValue);
      if (!validId(id) || !Number.isFinite(amount) || amount <= 0) continue;
      out[id] = round8(amount);
    }
    return out;
  };
  return {
    methods: normalize(raw.methods, (id) => /^PM-[A-Z0-9_-]{1,64}$/i.test(id)),
    agents: normalize(raw.agents, (id) => isCashAgentId(id) || isWalletAgentId(id)),
    depositLots: normalize(raw.depositLots, (id) => /^(?:REQ|DEPOSIT|AGT):[^\s]{1,200}$/.test(id)),
  };
}

/**
 * Referral commissions keep the existing rule: the full new commission grows
 * every method/agent source already credited to that user. This is future-only;
 * historical lifetimeProfit is never used to seed either aggregate map.
 */
export function recordSourceProfitGrowth(db: any, userId: any, rawAmount: any): { methods: string[]; agents: string[] } {
  const amount = round8(amountOf(rawAmount));
  if (amount <= 0) return { methods: [], agents: [] };
  const user = (Array.isArray(db?.users) ? db.users : []).find((row: any) => keyOf(row.id) === keyOf(userId));
  if (!user) return { methods: [], agents: [] };

  // Preserve the original referral rule: eligibility is based on all credited
  // sources, even if a later P2P send has depleted the source's principal.
  const sources = collectDepositSources(db, userId, { applySendMoneyDeductions: false });
  const growth = sourceProfitGrowthMapsOf(user);
  const creditedMethods: string[] = [];
  const creditedAgents: string[] = [];
  for (const id of sources.methods.keys()) {
    if (!/^PM-[A-Z0-9_-]{1,64}$/i.test(id)) continue;
    growth.methods[id] = round8((growth.methods[id] || 0) + amount);
    creditedMethods.push(id);
  }
  for (const id of sources.agents.keys()) {
    if (!isCashAgentId(id) && !isWalletAgentId(id)) continue;
    growth.agents[id] = round8((growth.agents[id] || 0) + amount);
    creditedAgents.push(id);
  }
  if (creditedMethods.length || creditedAgents.length) {
    user.withdrawalSourceProfitGrowthUsd = growth;
  }
  return { methods: creditedMethods, agents: creditedAgents };
}

/**
 * Allocate each future boost-yield credit across unique credited deposit lots
 * in proportion to their remaining principal. A WAG deposit tied to both a
 * method and an agent is weighted once, then its allocated share updates both
 * matching source caps. Existing growth is preserved but never backfilled into
 * the per-deposit map.
 */
export function recordBoostYieldSourceProfitGrowth(
  db: any,
  userId: any,
  rawAmount: any,
): { methods: string[]; agents: string[]; depositLots: string[] } {
  const amount = round8(amountOf(rawAmount));
  if (amount <= 0) return { methods: [], agents: [], depositLots: [] };
  const user = (Array.isArray(db?.users) ? db.users : []).find((row: any) => keyOf(row.id) === keyOf(userId));
  if (!user) return { methods: [], agents: [], depositLots: [] };

  const lots = collectDepositSources(db, userId).lots
    .filter((lot) => lot.remainingUsd > 0 && (/^PM-[A-Z0-9_-]{1,64}$/i.test(lot.methodId)
      || isCashAgentId(lot.agentId) || isWalletAgentId(lot.agentId)));
  if (!lots.length) return { methods: [], agents: [], depositLots: [] };
  const weights = lots.map((lot) => sourceUnits(lot.remainingUsd));
  const shares = allocateProRataUnits(sourceUnits(amount), weights);
  const growth = sourceProfitGrowthMapsOf(user);
  const creditedMethods = new Set<string>();
  const creditedAgents = new Set<string>();
  const creditedLots: string[] = [];

  lots.forEach((lot, index) => {
    const share = sourceUsd(shares[index]);
    if (share <= 0) return;
    growth.depositLots[lot.id] = round8((growth.depositLots[lot.id] || 0) + share);
    creditedLots.push(lot.id);
    if (/^PM-[A-Z0-9_-]{1,64}$/i.test(lot.methodId)) {
      growth.methods[lot.methodId] = round8((growth.methods[lot.methodId] || 0) + share);
      creditedMethods.add(lot.methodId);
    }
    if (isCashAgentId(lot.agentId) || isWalletAgentId(lot.agentId)) {
      growth.agents[lot.agentId] = round8((growth.agents[lot.agentId] || 0) + share);
      creditedAgents.add(lot.agentId);
    }
  });

  if (creditedLots.length) user.withdrawalSourceProfitGrowthUsd = growth;
  return {
    methods: Array.from(creditedMethods),
    agents: Array.from(creditedAgents),
    depositLots: creditedLots,
  };
}

function isCommittedWithdrawal(row: any): boolean {
  return ['PENDING', 'COMPLETED'].includes(String(row?.status || '').toUpperCase());
}

function methodSourceLimitFromSources(
  db: any,
  userId: any,
  methodId: any,
  opts: { excludeWithdrawId?: any },
  sources: DepositSources,
  policy: WithdrawalPolicy,
): SourceLimit {
  const id = keyOf(methodId);
  const depositedUsd = sources.methods.get(id) || 0;
  const user = (Array.isArray(db?.users) ? db.users : []).find((u: any) => keyOf(u.id) === keyOf(userId));
  const controls = userWithdrawalControlsOf(user);
  const hasAdminCap = Object.prototype.hasOwnProperty.call(controls.methodCapOverridesUsd, id);
  const adminCapUsd = hasAdminCap ? controls.methodCapOverridesUsd[id] : depositedUsd;
  const baseCapUsd = round8(Math.min(depositedUsd, adminCapUsd));
  const profitGrowthUsd = sourceProfitGrowthUsdOf(user, 'method', id);
  const lifetimeCapUsd = round8(baseCapUsd + profitGrowthUsd);
  const soleMethod = sources.methods.size === 1 && sources.methods.has(id);
  // A per-user Admin base cap deliberately disables the single-source unlimited
  // exception for this method. Its credited-source base is still bounded by deposits.
  const unlimited = !hasAdminCap && policy.singleMethodUnlimited && soleMethod;
  const excluded = keyOf(opts.excludeWithdrawId);
  const withdrawals = Array.isArray(db?.withdrawRequests) ? db.withdrawRequests : [];
  const reservedUsd = round8(withdrawals.reduce((sum: number, row: any) => {
    if (keyOf(row.userId) !== keyOf(userId) || keyOf(row.methodId) !== id) return sum;
    if (excluded && keyOf(row.id) === excluded) return sum;
    return isCommittedWithdrawal(row) ? sum + amountOf(row.amountUsd) : sum;
  }, 0));
  return {
    enabled: policy.methodCapsEnabled || hasAdminCap,
    unlimited,
    depositedUsd,
    baseCapUsd,
    profitGrowthUsd,
    lifetimeCapUsd,
    reservedUsd,
    availableUsd: round8(Math.max(0, lifetimeCapUsd - reservedUsd)),
  };
}

export function methodSourceLimit(
  db: any,
  userId: any,
  methodId: any,
  opts: { excludeWithdrawId?: any } = {},
): SourceLimit {
  const policy = ensureWithdrawalPolicy(db);
  return methodSourceLimitFromSources(db, userId, methodId, opts, collectDepositSources(db, userId), policy);
}

function agentSourceLimitFromSources(
  db: any,
  userId: any,
  agentId: any,
  opts: { excludeWithdrawId?: any },
  sources: DepositSources,
  policy: WithdrawalPolicy,
): SourceLimit {
  const id = keyOf(agentId);
  const depositedUsd = sources.agents.get(id) || 0;
  const user = (Array.isArray(db?.users) ? db.users : []).find((u: any) => keyOf(u.id) === keyOf(userId));
  const controls = userWithdrawalControlsOf(user);
  const hasAdminCap = Object.prototype.hasOwnProperty.call(controls.agentCapOverridesUsd, id);
  const adminCapUsd = hasAdminCap ? controls.agentCapOverridesUsd[id] : depositedUsd;
  const baseCapUsd = round8(hasAdminCap ? adminCapUsd : depositedUsd);
  const profitGrowthUsd = sourceProfitGrowthUsdOf(user, 'agent', id);
  const lifetimeCapUsd = round8(baseCapUsd + profitGrowthUsd);
  const soleAgent = sources.agents.size === 1 && sources.agents.has(id);
  const unlimited = !hasAdminCap && policy.singleAgentUnlimited && soleAgent;
  const excluded = keyOf(opts.excludeWithdrawId);
  const paymentWithdrawals = Array.isArray(db?.withdrawRequests) ? db.withdrawRequests : [];
  const cashPayouts = Array.isArray(db?.agentPayouts) ? db.agentPayouts : [];
  const paymentReserved = paymentWithdrawals.reduce((sum: number, row: any) => {
    if (keyOf(row.userId) !== keyOf(userId) || keyOf(row.agentId) !== id) return sum;
    if (excluded && keyOf(row.id) === excluded) return sum;
    return isCommittedWithdrawal(row) ? sum + amountOf(row.amountUsd) : sum;
  }, 0);
  const cashReserved = cashPayouts.reduce((sum: number, row: any) => {
    if (keyOf(row.userId) !== keyOf(userId) || keyOf(row.agentId) !== id) return sum;
    if (excluded && keyOf(row.id) === excluded) return sum;
    return ['PENDING', 'CLAIMED'].includes(String(row.status || '').toUpperCase())
      ? sum + amountOf(row.amount)
      : sum;
  }, 0);
  const reservedUsd = round8(paymentReserved + cashReserved);
  return {
    enabled: policy.agentCapsEnabled || hasAdminCap,
    unlimited,
    depositedUsd,
    baseCapUsd,
    profitGrowthUsd,
    lifetimeCapUsd,
    reservedUsd,
    availableUsd: round8(Math.max(0, lifetimeCapUsd - reservedUsd)),
  };
}

export function agentSourceLimit(
  db: any,
  userId: any,
  agentId: any,
  opts: { excludeWithdrawId?: any } = {},
): SourceLimit {
  const policy = ensureWithdrawalPolicy(db);
  return agentSourceLimitFromSources(db, userId, agentId, opts, collectDepositSources(db, userId), policy);
}

export type WithdrawalAgentOption = {
  id: string;
  name: string;
  availableUsd: number;
  unlimited: boolean;
};

/** Wallet Agents that have source deposits for this user's selected method. */
function walletAgentOptionsFromSources(
  db: any,
  userId: any,
  methodId: any,
  sources: DepositSources,
  policy: WithdrawalPolicy,
  opts: { excludeWithdrawId?: any } = {},
): WithdrawalAgentOption[] {
  const byAgent = sources.walletAgentsByMethod.get(keyOf(methodId)) || new Map<string, number>();
  const walletAgents = Array.isArray(db?.walletAgents) ? db.walletAgents : [];
  const options: WithdrawalAgentOption[] = [];
  for (const [id, amount] of byAgent) {
    if (!isWalletAgentId(id) || amount <= 0) continue;
    const agent = walletAgents.find((a: any) => keyOf(a.id) === id);
    if (!agent || keyOf(agent.methodId) !== keyOf(methodId) || agent.active === false) continue;
    const limit = agentSourceLimitFromSources(db, userId, id, opts, sources, policy);
    options.push({ id, name: keyOf(agent.name) || id, availableUsd: limit.availableUsd, unlimited: limit.unlimited });
  }
  return options.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function walletAgentOptionsForMethod(db: any, userId: any, methodId: any): WithdrawalAgentOption[] {
  const policy = ensureWithdrawalPolicy(db);
  const sources = collectDepositSources(db, userId);
  return walletAgentOptionsFromSources(db, userId, methodId, sources, policy);
}

/** Returns a structured view used by the user app and by Admin edit validation. */
export function methodWithdrawalSourceInfo(db: any, userId: any, methodId: any, excludeWithdrawId?: any) {
  const policy = ensureWithdrawalPolicy(db);
  const sources = collectDepositSources(db, userId);
  const method = methodSourceLimitFromSources(db, userId, methodId, { excludeWithdrawId }, sources, policy);
  const walletAgentSources = sources.walletAgentsByMethod.get(keyOf(methodId));
  const walletAgents = walletAgentOptionsFromSources(db, userId, methodId, sources, policy, { excludeWithdrawId });
  const user = (Array.isArray(db?.users) ? db.users : []).find((u: any) => keyOf(u.id) === keyOf(userId));
  const controls = userWithdrawalControlsOf(user);
  const methodKey = keyOf(methodId);
  const hasAdminCap = Object.prototype.hasOwnProperty.call(controls.methodCapOverridesUsd, methodKey);
  return {
    methodCapEnabled: method.enabled,
    methodGlobalCapEnabled: policy.methodCapsEnabled,
    methodAdminCapEnabled: hasAdminCap,
    methodAdminCapUsd: hasAdminCap ? Math.min(method.depositedUsd, controls.methodCapOverridesUsd[methodKey]) : null,
    agentCapEnabled: policy.agentCapsEnabled,
    methodAvailableUsd: method.availableUsd,
    methodUnlimited: method.unlimited,
    methodDepositedUsd: method.depositedUsd,
    methodReservedUsd: method.reservedUsd,
    methodBaseCapUsd: method.baseCapUsd,
    methodProfitGrowthUsd: method.profitGrowthUsd,
    methodLifetimeCapUsd: method.lifetimeCapUsd,
    walletAgents,
    // Keep requiring the original source even if that wallet-agent account has
    // been disabled or removed. Otherwise an empty eligible-agent list used to
    // turn into a method-only withdrawal and bypass the agent cap.
    agentRequired: policy.agentCapsEnabled && !!walletAgentSources && Array.from(walletAgentSources.values()).some((amount) => amount > 0),
  };
}

/**
 * Whether a configured withdrawal channel can be offered to this user.
 * Source enforcement still runs again when the request is submitted; this only
 * prevents showing methods/agents that have no matching deposit source.
 */
export function withdrawalMethodAvailability(
  db: any,
  userId: any,
  method: any,
): { available: boolean; sourcePolicy?: ReturnType<typeof methodWithdrawalSourceInfo> } {
  const policy = ensureWithdrawalPolicy(db);
  const user = (Array.isArray(db?.users) ? db.users : []).find((u: any) => keyOf(u.id) === keyOf(userId));
  if (!isUserWithdrawalMethodVisible(user, method?.id)) return { available: false };
  if (String(method?.category || '').toUpperCase() === 'AGENT') {
    if (!isCashAgentWithdrawalVisible(db, user)) return { available: false };
    const controls = userWithdrawalControlsOf(user);
    if (!policy.agentCapsEnabled && Object.keys(controls.agentCapOverridesUsd).length === 0) return { available: true };
    const sources = collectDepositSources(db, userId);
    const cashAgents = Array.isArray(db?.agents) ? db.agents : [];
    const available = cashAgents.some((agent: any) => {
      const id = keyOf(agent.id);
      if (!isCashAgentId(id) || agent.isActive === false) return false;
      const limit = agentSourceLimitFromSources(db, userId, id, {}, sources, policy);
      // If global caps are off, agents without a per-user cap remain eligible.
      // A manual per-user cap also makes an otherwise uncredited AGT eligible.
      return !limit.enabled || limit.unlimited || limit.availableUsd > 0;
    });
    return { available };
  }

  const sourcePolicy = methodWithdrawalSourceInfo(db, userId, method?.id);
  const methodLimit = methodSourceLimitFromSources(db, userId, method?.id, {}, collectDepositSources(db, userId), policy);
  if (methodLimit.enabled && methodLimit.depositedUsd <= 0) {
    return { available: false, sourcePolicy };
  }
  if (methodLimit.enabled && !methodLimit.unlimited && methodLimit.availableUsd <= 0) {
    return { available: false, sourcePolicy };
  }
  if (policy.agentCapsEnabled && sourcePolicy.agentRequired
    && !sourcePolicy.walletAgents.some((agent) => agent.unlimited || agent.availableUsd > 0)) {
    return { available: false, sourcePolicy };
  }
  return { available: true, sourcePolicy };
}

export function isWithdrawalMethodAvailable(db: any, userId: any, method: any): boolean {
  return withdrawalMethodAvailability(db, userId, method).available;
}

export function isCashAgentId(id: any): boolean {
  return /^AGT-/i.test(keyOf(id));
}

export function isWalletAgentId(id: any): boolean {
  return /^WAG-/i.test(keyOf(id));
}
