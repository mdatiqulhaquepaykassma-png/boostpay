export type UserIdRecord = { id?: unknown; phrase?: unknown } | null | undefined;

/**
 * Return the next numeric user ID after the greatest numeric ID already present.
 * BigInt avoids precision loss and, importantly, there is no 100,000 cutoff.
 */
export function getNextSequentialUserId(existingUsers?: readonly UserIdRecord[] | null): string {
  let greatest = 0n;

  for (const user of existingUsers ?? []) {
    if (!user || typeof user !== 'object') continue;

    const rawId = user.id;
    const idText = typeof rawId === 'string'
      ? rawId.trim()
      : typeof rawId === 'bigint'
        ? rawId.toString()
        : typeof rawId === 'number' && Number.isSafeInteger(rawId)
          ? String(rawId)
          : '';

    if (!/^\d+$/.test(idText)) continue;
    const numericId = BigInt(idText);
    if (numericId > greatest) greatest = numericId;
  }

  return (greatest + 1n).toString();
}

export type ExistingUserRecoveryResolution =
  | { status: 'missing' }
  | { status: 'ambiguous' }
  | { status: 'matched'; user: Exclude<UserIdRecord, null | undefined>; via: 'id' | 'phrase' };

/**
 * Prefer the secret recovery phrase. An ID alone is not a proof of account ownership,
 * and a duplicated ID must never silently select the first matching account row.
 */
export function resolveExistingUserForRecovery(
  users: readonly UserIdRecord[] | null | undefined,
  id: unknown,
  phrase: unknown,
): ExistingUserRecoveryResolution {
  const rows = users ?? [];
  const cleanPhrase = typeof phrase === 'string' ? phrase.trim().toLowerCase() : '';

  if (cleanPhrase) {
    const phraseMatches = rows.filter((user) => user && typeof user === 'object' && String(user.phrase ?? '').trim().toLowerCase() === cleanPhrase);
    if (phraseMatches.length > 1) return { status: 'ambiguous' };
    if (phraseMatches.length === 1) return { status: 'matched', user: phraseMatches[0]!, via: 'phrase' };
  }

  const cleanId = id === null || id === undefined ? '' : String(id).trim();
  if (!cleanId) return { status: 'missing' };

  const idMatches = rows.filter((user) => user && typeof user === 'object' && String(user.id ?? '').trim() === cleanId);
  if (idMatches.length > 1) return { status: 'ambiguous' };
  if (idMatches.length === 1) return { status: 'matched', user: idMatches[0]!, via: 'id' };
  return { status: 'missing' };
}

export type VerifiedUserTokenClaims = { sub?: unknown; role?: unknown } | null | undefined;

/**
 * Accept only claims returned by the server's signature/expiry-verified token parser.
 * A matching signed session can self-heal a vanished account; an arbitrary client ID cannot.
 */
export function isValidUserIdRestoreToken(
  requestedId: unknown,
  resolvedId: unknown,
  verifiedClaims: VerifiedUserTokenClaims,
  legacyIdMap: Readonly<Record<string, string>> = {},
): boolean {
  if (!verifiedClaims || verifiedClaims.role !== 'USER') return false;

  const subject = String(verifiedClaims.sub ?? '').trim();
  const requested = requestedId === null || requestedId === undefined ? '' : String(requestedId).trim();
  const resolved = resolvedId === null || resolvedId === undefined ? '' : String(resolvedId).trim();
  if (!subject || !resolved) return false;

  if (subject === resolved) return true;
  return !!requested && legacyIdMap[requested] === resolved && subject === requested;
}
