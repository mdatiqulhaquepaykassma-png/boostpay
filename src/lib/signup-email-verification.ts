import crypto from 'node:crypto';

export interface SignupEmailVerificationOptions {
  codeTtlMs?: number;
  proofTtlMs?: number;
  maxAttempts?: number;
}

interface Challenge {
  id: string;
  codeDigest: string;
  expiresAt: number;
  attempts: number;
  proofDigest?: string;
  proofExpiresAt?: number;
}

export type SignupCodeVerificationResult =
  | { ok: true; proof: string; proofExpiresAt: number }
  | { ok: false; reason: 'missing' | 'expired' | 'invalid' | 'too-many-attempts' };

/**
 * In-memory, one-time signup verification challenges. The raw OTP and proof are
 * never retained; only keyed digests are kept. Challenges intentionally expire
 * on process restart, so a restart cannot turn an unverified signup into a
 * verified one. The service is process-local; deployments with multiple API
 * replicas should use sticky routing or move this state to a shared store.
 */
export class SignupEmailVerificationService {
  private readonly challenges = new Map<string, Challenge>();
  private readonly codeTtlMs: number;
  private readonly proofTtlMs: number;
  private readonly maxAttempts: number;

  constructor(private readonly secret: string, options: SignupEmailVerificationOptions = {}) {
    this.codeTtlMs = Math.max(60_000, Number(options.codeTtlMs) || 15 * 60_000);
    this.proofTtlMs = Math.max(60_000, Number(options.proofTtlMs) || 10 * 60_000);
    this.maxAttempts = Math.max(1, Math.trunc(Number(options.maxAttempts) || 5));
  }

  start(emailIdentity: string, code: string, now = Date.now()): { challengeId: string; expiresAt: number } {
    const identity = this.normalizeIdentity(emailIdentity);
    if (!/^\d{6}$/.test(String(code))) throw new Error('Signup verification codes must contain six digits.');
    const challengeId = crypto.randomBytes(16).toString('hex');
    this.challenges.set(identity, {
      id: challengeId,
      codeDigest: this.codeDigest(identity, challengeId, String(code)),
      expiresAt: now + this.codeTtlMs,
      attempts: 0,
    });
    return { challengeId, expiresAt: now + this.codeTtlMs };
  }

  verify(emailIdentity: string, code: string, now = Date.now()): SignupCodeVerificationResult {
    const identity = this.normalizeIdentity(emailIdentity);
    const challenge = this.challenges.get(identity);
    if (!challenge) return { ok: false, reason: 'missing' };
    if (now >= challenge.expiresAt) {
      this.challenges.delete(identity);
      return { ok: false, reason: 'expired' };
    }
    if (challenge.attempts >= this.maxAttempts) {
      this.challenges.delete(identity);
      return { ok: false, reason: 'too-many-attempts' };
    }

    const candidate = this.codeDigest(identity, challenge.id, String(code));
    if (!this.constantTimeHexEqual(challenge.codeDigest, candidate)) {
      challenge.attempts += 1;
      if (challenge.attempts >= this.maxAttempts) {
        this.challenges.delete(identity);
        return { ok: false, reason: 'too-many-attempts' };
      }
      return { ok: false, reason: 'invalid' };
    }

    const proof = crypto.randomBytes(32).toString('base64url');
    const proofExpiresAt = now + this.proofTtlMs;
    challenge.proofDigest = crypto.createHash('sha256').update(proof).digest('hex');
    challenge.proofExpiresAt = proofExpiresAt;
    return { ok: true, proof, proofExpiresAt };
  }

  hasValidProof(emailIdentity: string, proof: string, now = Date.now()): boolean {
    const identity = this.normalizeIdentity(emailIdentity);
    const challenge = this.challenges.get(identity);
    if (!challenge || !challenge.proofDigest || !challenge.proofExpiresAt) return false;
    if (now >= challenge.proofExpiresAt) {
      challenge.proofDigest = undefined;
      challenge.proofExpiresAt = undefined;
      if (now >= challenge.expiresAt) this.challenges.delete(identity);
      return false;
    }
    const token = String(proof || '');
    if (token.length < 32 || token.length > 128) return false;
    const candidate = crypto.createHash('sha256').update(token).digest('hex');
    return this.constantTimeHexEqual(challenge.proofDigest, candidate);
  }

  /** Consume the matching proof after the user profile is successfully created. */
  consumeProof(emailIdentity: string, proof: string, now = Date.now()): boolean {
    const identity = this.normalizeIdentity(emailIdentity);
    if (!this.hasValidProof(identity, proof, now)) return false;
    this.challenges.delete(identity);
    return true;
  }

  /** Remove expired challenges and stale proof state. */
  cleanup(now = Date.now()): void {
    for (const [identity, challenge] of this.challenges) {
      if (challenge.proofExpiresAt && now >= challenge.proofExpiresAt) {
        challenge.proofDigest = undefined;
        challenge.proofExpiresAt = undefined;
      }
      if (now >= challenge.expiresAt && !challenge.proofExpiresAt) {
        this.challenges.delete(identity);
      }
    }
  }

  private normalizeIdentity(emailIdentity: string): string {
    const identity = String(emailIdentity || '').trim().toLowerCase();
    if (!identity || identity.length > 254) throw new Error('A valid email identity is required.');
    return identity;
  }

  private codeDigest(identity: string, challengeId: string, code: string): string {
    return crypto.createHmac('sha256', this.secret)
      .update(`boostpay-signup-otp\0${identity}\0${challengeId}\0${code}`)
      .digest('hex');
  }

  private constantTimeHexEqual(left: string, right: string): boolean {
    if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
    const a = Buffer.from(left, 'hex');
    const b = Buffer.from(right, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}
