/**
 * Agent-to-agent referral tracking and commissions.
 *
 * A referral is created only when a new agent signs up with an existing AGT ID.
 * When that agent later earns a transactional agent commission, their uplines
 * receive a share of that commission income: configured rate at L1, then half
 * the rate at every deeper level. Referral payouts are not themselves a new
 * commission event, so they cannot recursively multiply.
 */
export type AgentReferralConfig = {
  enabled: boolean;
  ratePercent: number;
  dailyReferralLimit: number;
  maxLevels: number;
};

export type AgentReferralCommissionShare = {
  referrerId: string;
  sourceAgentId: string;
  sourceLedgerId: string;
  sourceCommissionUsd: number;
  amountUsd: number;
  ratePercent: number;
  level: number;
  timestamp: number;
  dayKey: string;
};

export const DEFAULT_AGENT_REFERRAL_CONFIG: AgentReferralConfig = {
  enabled: true,
  ratePercent: 10,
  dailyReferralLimit: 20,
  maxLevels: 60,
};

const round2 = (n: number) => Number((Number.isFinite(n) ? n : 0).toFixed(2));
const keyOf = (v: any) => String(v ?? '').trim();

export function agentReferralDayKey(timestamp = Date.now()): string {
  const d = new Date(Number(timestamp) || Date.now());
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function normalizeAgentReferralConfig(value: any): AgentReferralConfig {
  const src = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const rate = Number(src.ratePercent);
  const dailyLimit = Number(src.dailyReferralLimit);
  const levels = Number(src.maxLevels);
  return {
    enabled: src.enabled === undefined ? DEFAULT_AGENT_REFERRAL_CONFIG.enabled : src.enabled === true || src.enabled === 1 || src.enabled === 'true',
    ratePercent: Math.min(100, Math.max(0, Number.isFinite(rate) ? rate : DEFAULT_AGENT_REFERRAL_CONFIG.ratePercent)),
    dailyReferralLimit: Math.min(1000, Math.max(1, Math.trunc(Number.isFinite(dailyLimit) ? dailyLimit : DEFAULT_AGENT_REFERRAL_CONFIG.dailyReferralLimit))),
    maxLevels: Math.min(60, Math.max(1, Math.trunc(Number.isFinite(levels) ? levels : DEFAULT_AGENT_REFERRAL_CONFIG.maxLevels))),
  };
}

/** Add missing collections and migrate safe defaults inside the JSON state doc. */
export function ensureAgentReferralCollections(db: any): AgentReferralConfig {
  if (!db || typeof db !== 'object') throw new Error('Agent referral database state is required.');
  if (!db.config || typeof db.config !== 'object' || Array.isArray(db.config)) db.config = {};
  if (!Array.isArray(db.agentReferrals)) db.agentReferrals = [];
  if (!Array.isArray(db.agentReferralCommissions)) db.agentReferralCommissions = [];
  const config = normalizeAgentReferralConfig(db.config.agentReferral);
  db.config.agentReferral = config;
  return config;
}

export function agentReferralDailyCount(db: any, referrerId: any, dayKey = agentReferralDayKey()): number {
  const id = keyOf(referrerId);
  const rows = Array.isArray(db?.agentReferrals) ? db.agentReferrals : [];
  return rows.filter((row: any) => keyOf(row.referrerId) === id
    && String(row.dayKey || agentReferralDayKey(Number(row.createdAt) || 0)) === dayKey).length;
}

export type AgentReferralSignupResult = {
  applied: boolean;
  referrerId: string | null;
  reason: 'NO_CODE' | 'DISABLED' | 'UNKNOWN_AGENT' | 'INACTIVE_AGENT' | 'DAILY_LIMIT' | 'ALREADY_LINKED' | 'CYCLE' | 'APPLIED';
};

/** Link a newly-created agent to a valid existing agent; invalid codes never block signup. */
export function createAgentReferralLink(db: any, referredAgentId: any, rawCode: any, now = Date.now()): AgentReferralSignupResult {
  const config = ensureAgentReferralCollections(db);
  const referredId = keyOf(referredAgentId);
  const code = keyOf(rawCode).toUpperCase().replace(/\s+/g, '');
  if (!code) return { applied: false, referrerId: null, reason: 'NO_CODE' };
  if (!config.enabled) return { applied: false, referrerId: null, reason: 'DISABLED' };
  if (!/^AGT-[A-Z0-9_-]{1,64}$/.test(code)) return { applied: false, referrerId: null, reason: 'UNKNOWN_AGENT' };

  const agents = Array.isArray(db?.agents) ? db.agents : [];
  const referrer = agents.find((agent: any) => keyOf(agent.id).toUpperCase() === code);
  const referred = agents.find((agent: any) => keyOf(agent.id) === referredId);
  if (!referrer || !referred || keyOf(referrer.id) === referredId) {
    return { applied: false, referrerId: null, reason: 'UNKNOWN_AGENT' };
  }
  if (referrer.isActive === false || referrer.isBlocked || referrer.isFrozen) {
    return { applied: false, referrerId: null, reason: 'INACTIVE_AGENT' };
  }
  const rows = db.agentReferrals as any[];
  if (rows.some((row: any) => keyOf(row.referredId) === referredId)) {
    return { applied: false, referrerId: null, reason: 'ALREADY_LINKED' };
  }

  // Avoid introducing a loop if legacy/admin data already contains corrupt links.
  const parentByChild = new Map<string, string>();
  for (const row of rows) {
    const child = keyOf(row?.referredId);
    const parent = keyOf(row?.referrerId);
    if (child && parent && child !== parent && !parentByChild.has(child)) parentByChild.set(child, parent);
  }
  const visited = new Set<string>([referredId]);
  let cursor = keyOf(referrer.id);
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    cursor = parentByChild.get(cursor) || '';
  }
  if (cursor && visited.has(cursor)) return { applied: false, referrerId: null, reason: 'CYCLE' };

  const dayKey = agentReferralDayKey(now);
  if (agentReferralDailyCount(db, referrer.id, dayKey) >= config.dailyReferralLimit) {
    return { applied: false, referrerId: null, reason: 'DAILY_LIMIT' };
  }

  rows.unshift({
    id: `AR-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    referrerId: keyOf(referrer.id),
    referredId,
    createdAt: now,
    dayKey,
  });
  referred.referredByAgentId = keyOf(referrer.id);
  return { applied: true, referrerId: keyOf(referrer.id), reason: 'APPLIED' };
}

/**
 * Calculate referral shares from one agent's earned transactional commission.
 * The caller persists credits and ledger entries atomically with that event.
 */
export function calculateAgentReferralCommissionShares(
  db: any,
  sourceAgentId: any,
  sourceCommissionUsd: any,
  sourceLedgerId: any,
  now = Date.now(),
): AgentReferralCommissionShare[] {
  const config = ensureAgentReferralCollections(db);
  const sourceId = keyOf(sourceAgentId);
  const ledgerId = keyOf(sourceLedgerId);
  const sourceCommission = round2(Number(sourceCommissionUsd));
  if (!config.enabled || !sourceId || !ledgerId || !(sourceCommission > 0)) return [];
  const agents = Array.isArray(db?.agents) ? db.agents : [];
  if (!agents.some((agent: any) => keyOf(agent.id) === sourceId)) return [];

  const rows = db.agentReferrals as any[];
  const existingCommissions = Array.isArray(db.agentReferralCommissions) ? db.agentReferralCommissions : [];
  // One ledger event can only be processed once. A credit with no eligible
  // upline is intentionally not replayed if settings change later.
  if (existingCommissions.some((row: any) => keyOf(row.sourceLedgerId) === ledgerId)) return [];

  const parentByChild = new Map<string, string>();
  const orderedLinks = rows.slice().sort((a: any, b: any) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  for (const row of orderedLinks) {
    const child = keyOf(row?.referredId);
    const parent = keyOf(row?.referrerId);
    if (!child || !parent || child === parent || parentByChild.has(child)) continue;
    parentByChild.set(child, parent);
  }

  // Referral rewards must never exceed the source agent's actual operational
  // commission, even if Admin chooses a very high L1 rate and depth.
  const maxTotal = sourceCommission;
  if (maxTotal < 0.01) return [];
  const dayKey = agentReferralDayKey(now);
  const visited = new Set<string>([sourceId]);
  const shares: AgentReferralCommissionShare[] = [];
  let uplineId = parentByChild.get(sourceId) || '';
  let paidTotal = 0;

  for (let level = 1; uplineId && level <= config.maxLevels && visited.size <= config.maxLevels + 1; level++) {
    if (visited.has(uplineId)) break;
    visited.add(uplineId);
    const referrer = agents.find((agent: any) => keyOf(agent.id) === uplineId);
    const rate = config.ratePercent / Math.pow(2, level - 1);
    const nextUpline = parentByChild.get(uplineId) || '';

    // Like the user referral path, a suspended upline misses only their own tier;
    // higher eligible uplines can still earn. Do not pay deleted/inactive accounts.
    if (referrer && referrer.isActive !== false && !referrer.isBlocked && !referrer.isFrozen && rate > 0) {
      const rawShare = round2(sourceCommission * rate / 100);
      const remainingCap = round2(maxTotal - paidTotal);
      const amountUsd = Math.min(rawShare, remainingCap);
      if (amountUsd >= 0.01) {
        shares.push({
          referrerId: uplineId,
          sourceAgentId: sourceId,
          sourceLedgerId: ledgerId,
          sourceCommissionUsd: sourceCommission,
          amountUsd: round2(amountUsd),
          ratePercent: Number(rate.toFixed(8)),
          level,
          timestamp: now,
          dayKey,
        });
        paidTotal = round2(paidTotal + amountUsd);
      }
    }
    uplineId = nextUpline;
  }
  return shares;
}

/** A bounded tree walk for the agent's own referral dashboard. */
export function agentReferralNetworkStats(db: any, rootAgentId: any) {
  const root = keyOf(rootAgentId);
  const links = Array.isArray(db?.agentReferrals) ? db.agentReferrals : [];
  const parentByChild = new Map<string, string>();
  const children = new Map<string, string[]>();
  for (const row of links) {
    const parent = keyOf(row?.referrerId);
    const child = keyOf(row?.referredId);
    if (!parent || !child || parent === child || parentByChild.has(child)) continue;
    parentByChild.set(child, parent);
    const list = children.get(parent) || [];
    list.push(child);
    children.set(parent, list);
  }
  const visited = new Set<string>([root]);
  let frontier = [root];
  const levelCounts: number[] = [];
  let level = 0;
  const maxDepth = normalizeAgentReferralConfig(db?.config?.agentReferral).maxLevels;
  while (frontier.length && level < maxDepth && visited.size < 50000) {
    const next: string[] = [];
    for (const parent of frontier) {
      for (const child of children.get(parent) || []) {
        if (visited.has(child)) continue;
        visited.add(child);
        next.push(child);
        if (visited.size >= 50000) break;
      }
      if (visited.size >= 50000) break;
    }
    if (!next.length) break;
    levelCounts.push(next.length);
    frontier = next;
    level += 1;
  }
  return {
    directCount: levelCounts[0] || 0,
    teamCount: Math.max(0, visited.size - 1),
    levelCounts,
    truncated: visited.size >= 50000,
  };
}
