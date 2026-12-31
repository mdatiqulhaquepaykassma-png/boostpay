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
