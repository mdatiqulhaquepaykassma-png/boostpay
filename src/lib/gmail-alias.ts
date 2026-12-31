/**
 * Canonical email identity for duplicate-account checks.
 *
 * Consumer Gmail ignores dots in the mailbox name, strips a plus-tag, and treats
 * gmail.com/googlemail.com as the same inbox. We only canonicalize those two
 * domains; other providers may assign different meaning to dots or plus tags.
 * Stored/displayed addresses are not rewritten.
 */
export function normalizeEmailIdentity(value: unknown): string {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : String(value ?? '').trim().toLowerCase();
  const match = /^([^@\s]+)@(gmail\.com|googlemail\.com)$/.exec(email);
  if (!match) return email;

  const rawLocal = match[1];
  const baseLocal = rawLocal.split('+', 1)[0];
  // Do not collapse malformed Gmail local-parts into a valid mailbox key.
  if (!/^[a-z0-9]+(?:\.[a-z0-9]+)*$/.test(baseLocal)) return email;
  const mailbox = baseLocal.replace(/\./g, '');
  if (!mailbox) return email;
  return `${mailbox}@gmail.com`;
}

/**
 * New signups must use the dotless, untagged @gmail.com identity. Gmail ignores
 * dots and +tags, so allowing either here would let an alias create the first
 * profile for an inbox. Users with an existing dotted address can still recover
 * and sign in through normalizeEmailIdentity/findUniqueUserByEmail.
 */
export function isAllowedGmailSignupEmail(value: unknown): boolean {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : String(value ?? '').trim().toLowerCase();
  return /^[a-z0-9]+@gmail\.com$/.test(email);
}

/** Valid legacy Gmail spelling for recovery/contact; not allowed for new signup. */
export function isValidGmailAddress(value: unknown): boolean {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : String(value ?? '').trim().toLowerCase();
  return /^[a-z0-9]+(?:\.[a-z0-9]+)*(?:\+[^@\s]+)?@gmail\.com$/.test(email);
}

/**
 * Addresses that look randomly generated must prove inbox access before signup.
 * Trigger: dotless Gmail local-part length 6–10; at least four digits, at least
 * one letter, and digits make up at least half of the local-part.
 */
export function requiresSignupEmailVerification(value: unknown): boolean {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : String(value ?? '').trim().toLowerCase();
  const match = /^([a-z0-9]{6,10})@gmail\.com$/.exec(email);
  if (!match) return false;
  const local = match[1];
  const digits = (local.match(/[0-9]/g) || []).length;
  const letters = (local.match(/[a-z]/g) || []).length;
  return digits >= 4 && letters >= 1 && digits * 2 >= local.length;
}


/**
 * Resolve a Gmail identity only when it maps to exactly one profile. If legacy
 * alias collisions ever appear, callers fail closed rather than choosing one.
 */
export function findUniqueUserByEmail<T extends { email?: unknown }>(
  users: readonly T[] | null | undefined,
  email: unknown,
): T | null {
  const key = normalizeEmailIdentity(email);
  if (!key) return null;

  let found: T | null = null;
  for (const user of users ?? []) {
    if (normalizeEmailIdentity(user?.email) !== key) continue;
    if (found) return null;
    found = user;
  }
  return found;
}
