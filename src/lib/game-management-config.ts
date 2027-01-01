export const GAME_IDS = ['LUDO', 'SPIN', 'QUIZ'] as const;

export type GameId = (typeof GAME_IDS)[number];

export interface GameRuleDraft {
  entryFeeAmount: number | null;
  currencyCode: string;
  payoutFormula: string;
  oddsOrWeights: string;
  maxPrizePerRound: number | null;
  maxPrizeExposurePerDay: number | null;
  entriesPerUserPerDay: number | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  roundDurationSeconds: number | null;
  minimumAge: number | null;
  approvedCountries: string[];
  refundPolicy: string;
}

/**
 * This is deliberately a draft-only control document. The server hard-locks
 * live play, wallet debits, and prize settlement independently of this config.
 */
export interface GameManagementConfig {
  schemaVersion: 1;
  globalPrizePoolCapPercent: number;
  games: Record<GameId, GameRuleDraft>;
  updatedAt: number;
  updatedBy: string;
}

export type PaidLaunchRequestStatus = 'NONE' | 'PENDING' | 'CANCELLED';
export type PaidLaunchRequestAction = 'REQUEST_PAID_LIVE' | 'CANCEL_REQUEST';

/** An audited request only; there is deliberately no live-enabled field. */
export interface PaidLaunchRequest {
  status: PaidLaunchRequestStatus;
  requestedAt: number | null;
  requestedBy: string;
  requestedDraftUpdatedAt: number | null;
  cancelledAt: number | null;
  cancelledBy: string;
}

export type GameLaunchRequests = Record<GameId, PaidLaunchRequest>;

const blankRule = (): GameRuleDraft => ({
  entryFeeAmount: null,
  currencyCode: '',
  payoutFormula: '',
  oddsOrWeights: '',
  maxPrizePerRound: null,
  maxPrizeExposurePerDay: null,
  entriesPerUserPerDay: null,
  minPlayers: null,
  maxPlayers: null,
  roundDurationSeconds: null,
  minimumAge: null,
  approvedCountries: [],
  refundPolicy: '',
});

export function defaultGameManagementConfig(): GameManagementConfig {
  return {
    schemaVersion: 1,
    globalPrizePoolCapPercent: 80,
    games: {
      LUDO: blankRule(),
      SPIN: blankRule(),
      QUIZ: blankRule(),
    },
    updatedAt: 0,
    updatedBy: '',
  };
}

function isRecord(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function optionalNumber(
  value: unknown,
  label: string,
  options: { min: number; max: number; integer?: boolean },
): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(parsed) || parsed < options.min || parsed > options.max) {
    throw new Error(`${label} must be between ${options.min} and ${options.max}.`);
  }
  if (options.integer && !Number.isInteger(parsed)) {
    throw new Error(`${label} must be a whole number.`);
  }
  return parsed;
}

function cleanText(value: unknown, label: string, maxLength: number): string {
  const text = String(value ?? '').trim();
  if (text.length > maxLength) throw new Error(`${label} must be ${maxLength} characters or fewer.`);
  return text;
}

function cleanCountries(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : String(value ?? '').split(/[\s,;]+/).filter(Boolean);
  if (raw.length > 100) throw new Error('Use no more than 100 country codes per game.');
  const countries = [...new Set(raw.map((entry) => String(entry).trim().toUpperCase()).filter(Boolean))];
  if (countries.some((code) => !/^[A-Z]{2}$/.test(code))) {
    throw new Error('Approved regions must be two-letter country codes (ISO 3166-1 alpha-2 format).');
  }
  return countries.sort();
}

function cleanRule(value: unknown, gameId: GameId): GameRuleDraft {
  const source = isRecord(value) ? value : {};
  const prefix = `${gameId} `;
  const currencyCode = cleanText(source.currencyCode, `${prefix}currency`, 3).toUpperCase();
  if (currencyCode && !/^[A-Z]{3}$/.test(currencyCode)) {
    throw new Error(`${prefix}currency must be a three-letter code or left blank.`);
  }

  const minPlayers = optionalNumber(source.minPlayers, `${prefix}minimum players`, { min: 1, max: 1000, integer: true });
  const maxPlayers = optionalNumber(source.maxPlayers, `${prefix}maximum players`, { min: 1, max: 1000, integer: true });
  if (minPlayers !== null && maxPlayers !== null && minPlayers > maxPlayers) {
    throw new Error(`${prefix}minimum players cannot exceed maximum players.`);
  }

  return {
    entryFeeAmount: optionalNumber(source.entryFeeAmount, `${prefix}entry fee`, { min: 0, max: 1_000_000_000 }),
    currencyCode,
    payoutFormula: cleanText(source.payoutFormula, `${prefix}payout formula`, 2000),
    oddsOrWeights: cleanText(source.oddsOrWeights, `${prefix}odds/weights`, 2000),
    maxPrizePerRound: optionalNumber(source.maxPrizePerRound, `${prefix}maximum prize per round`, { min: 0, max: 1_000_000_000 }),
    maxPrizeExposurePerDay: optionalNumber(source.maxPrizeExposurePerDay, `${prefix}daily prize exposure`, { min: 0, max: 10_000_000_000 }),
    entriesPerUserPerDay: optionalNumber(source.entriesPerUserPerDay, `${prefix}daily entries per user`, { min: 1, max: 1_000_000, integer: true }),
    minPlayers,
    maxPlayers,
    roundDurationSeconds: optionalNumber(source.roundDurationSeconds, `${prefix}round duration`, { min: 1, max: 86_400, integer: true }),
    minimumAge: optionalNumber(source.minimumAge, `${prefix}minimum age`, { min: 0, max: 120, integer: true }),
    approvedCountries: cleanCountries(source.approvedCountries),
    refundPolicy: cleanText(source.refundPolicy, `${prefix}refund rule`, 2000),
  };
}

/** Validate and pick only editable draft fields. No request can turn on play or settlement. */
export function sanitizeGameManagementDraft(value: unknown): {
  globalPrizePoolCapPercent: number;
  games: Record<GameId, GameRuleDraft>;
} {
  if (!isRecord(value)) throw new Error('A game-management draft is required.');
  const cap = Number(value.globalPrizePoolCapPercent);
  if (!Number.isFinite(cap) || cap < 0 || cap > 80) {
    throw new Error('The proposed prize-pool cap must be between 0% and 80%.');
  }
  const sourceGames = isRecord(value.games) ? value.games : {};
  return {
    globalPrizePoolCapPercent: cap,
    games: {
      LUDO: cleanRule(sourceGames.LUDO, 'LUDO'),
      SPIN: cleanRule(sourceGames.SPIN, 'SPIN'),
      QUIZ: cleanRule(sourceGames.QUIZ, 'QUIZ'),
    },
  };
}

/** Normalize stored data but never trust persisted values to enable live-money actions. */
export function normalizeGameManagementConfig(value: unknown): GameManagementConfig {
  const fallback = defaultGameManagementConfig();
  if (!isRecord(value)) return fallback;
  try {
    const safeDraft = sanitizeGameManagementDraft(value);
    return {
      ...fallback,
      ...safeDraft,
      updatedAt: Number.isSafeInteger(value.updatedAt) && Number(value.updatedAt) > 0 ? Number(value.updatedAt) : 0,
      updatedBy: cleanText(value.updatedBy, 'Updated by', 160),
    };
  } catch {
    return fallback;
  }
}

const emptyPaidLaunchRequest = (): PaidLaunchRequest => ({
  status: 'NONE',
  requestedAt: null,
  requestedBy: '',
  requestedDraftUpdatedAt: null,
  cancelledAt: null,
  cancelledBy: '',
});

export function defaultGameLaunchRequests(): GameLaunchRequests {
  return { LUDO: emptyPaidLaunchRequest(), SPIN: emptyPaidLaunchRequest(), QUIZ: emptyPaidLaunchRequest() };
}

function safeTimestamp(value: unknown): number | null {
  return Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : null;
}

/** Normalize request-only records. Persisted input can never imply a live game. */
export function normalizeGameLaunchRequests(value: unknown): GameLaunchRequests {
  const fallback = defaultGameLaunchRequests();
  if (!isRecord(value)) return fallback;
  for (const gameId of GAME_IDS) {
    try {
      const source = isRecord(value[gameId]) ? value[gameId] : {};
      const requestedAt = safeTimestamp(source.requestedAt);
      const requestedBy = cleanText(source.requestedBy, `${gameId} request actor`, 160);
      const requestedDraftUpdatedAt = Number.isSafeInteger(source.requestedDraftUpdatedAt) && Number(source.requestedDraftUpdatedAt) >= 0
        ? Number(source.requestedDraftUpdatedAt)
        : null;
      if (source.status === 'PENDING' && requestedAt && requestedBy && requestedDraftUpdatedAt !== null) {
        fallback[gameId] = { ...emptyPaidLaunchRequest(), status: 'PENDING', requestedAt, requestedBy, requestedDraftUpdatedAt };
      } else if (source.status === 'CANCELLED' && requestedAt && requestedBy && safeTimestamp(source.cancelledAt)) {
        fallback[gameId] = {
          status: 'CANCELLED', requestedAt, requestedBy, requestedDraftUpdatedAt,
          cancelledAt: safeTimestamp(source.cancelledAt),
          cancelledBy: cleanText(source.cancelledBy, `${gameId} cancellation actor`, 160),
        };
      }
    } catch {
      // Invalid persisted request metadata fails closed to NONE for that game.
    }
  }
  return fallback;
}

/** Record/cancel an audited paid-live request. This does not activate a game. */
export function applyPaidLaunchRequest(
  value: unknown,
  gameId: GameId,
  action: PaidLaunchRequestAction,
  actor: string,
  draftUpdatedAt: number,
  now = Date.now(),
): GameLaunchRequests {
  if (!GAME_IDS.includes(gameId)) throw new Error('Unknown game id.');
  if (action !== 'REQUEST_PAID_LIVE' && action !== 'CANCEL_REQUEST') throw new Error('Unsupported launch-request action.');
  if (!Number.isSafeInteger(draftUpdatedAt) || draftUpdatedAt < 0) throw new Error('A valid draft version is required.');
  if (!Number.isSafeInteger(now) || now <= 0) throw new Error('A valid request timestamp is required.');
  const requests = normalizeGameLaunchRequests(value);
  const current = requests[gameId];
  const requestedBy = cleanText(actor || 'admin', `${gameId} request actor`, 160) || 'admin';
  if (action === 'REQUEST_PAID_LIVE') {
    if (current.status === 'PENDING' && current.requestedDraftUpdatedAt === draftUpdatedAt) return requests;
    requests[gameId] = {
      status: 'PENDING', requestedAt: now, requestedBy, requestedDraftUpdatedAt: draftUpdatedAt,
      cancelledAt: null, cancelledBy: '',
    };
    return requests;
  }
  if (current.status !== 'PENDING') return requests;
  requests[gameId] = {
    ...current,
    status: 'CANCELLED',
    cancelledAt: now,
    cancelledBy: requestedBy,
  };
  return requests;
}

/** Hard blockers are informational; this release intentionally has no activation path. */
export function paidLaunchBlockers(config: GameManagementConfig, gameId: GameId): string[] {
  const rule = config.games[gameId];
  const blockers = [
    'Game runtime and server-authoritative outcomes are not connected.',
    'Wallet debit, idempotent refund, and prize-settlement controls are not implemented.',
    'Legal approval for the selected market and age policy is not recorded.',
  ];
  if (rule.entryFeeAmount === null || rule.entryFeeAmount <= 0 || !rule.currencyCode) blockers.push('A positive entry fee and currency are not configured.');
  if (!rule.payoutFormula || !rule.oddsOrWeights) blockers.push('Published payout and outcome/odds rules are incomplete.');
  if (rule.maxPrizePerRound === null || rule.maxPrizeExposurePerDay === null) blockers.push('Absolute per-round and daily prize caps are incomplete.');
  if (rule.entriesPerUserPerDay === null) blockers.push('The per-player daily entry limit is not configured.');
  if (rule.minimumAge === null || rule.approvedCountries.length === 0) blockers.push('Minimum age and approved countries are not configured.');
  if (!rule.refundPolicy) blockers.push('The cancellation and refund policy is not configured.');
  return blockers;
}
