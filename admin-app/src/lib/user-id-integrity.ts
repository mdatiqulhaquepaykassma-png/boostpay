type UserIdRecord = { id?: unknown } | null | undefined;

/**
 * Admin's standalone Dokploy build uses /admin-app as its source context, so it
 * cannot import the root app's shared module. Keep this allocator in sync with
 * src/lib/user-id-integrity.ts; the integrity test suite checks both copies.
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
