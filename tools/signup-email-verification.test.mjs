import test from 'node:test';
import assert from 'node:assert/strict';
import { SignupEmailVerificationService } from '../src/lib/signup-email-verification.ts';

const SECRET = 'unit-test-only-secret-that-is-not-used-by-production';

test('signup OTP yields an email-bound, one-time proof without creating an account', () => {
  const service = new SignupEmailVerificationService(SECRET);
  service.start('a1234b@gmail.com', '482913', 1_000);

  const wrong = service.verify('a1234b@gmail.com', '000000', 2_000);
  assert.deepEqual(wrong, { ok: false, reason: 'invalid' });

  const verified = service.verify('a1234b@gmail.com', '482913', 3_000);
  assert.equal(verified.ok, true);
  if (!verified.ok) return;

  assert.equal(service.hasValidProof('a1234b@gmail.com', verified.proof, 4_000), true);
  assert.equal(service.hasValidProof('another@gmail.com', verified.proof, 4_000), false);
  assert.equal(service.consumeProof('a1234b@gmail.com', verified.proof, 4_000), true);
  assert.equal(service.hasValidProof('a1234b@gmail.com', verified.proof, 4_001), false);
});

test('signup OTP expires and limits incorrect attempts', () => {
  const expiryService = new SignupEmailVerificationService(SECRET, { codeTtlMs: 60_000 });
  expiryService.start('a1234b@gmail.com', '482913', 1_000);
  assert.deepEqual(expiryService.verify('a1234b@gmail.com', '482913', 61_000), { ok: false, reason: 'expired' });

  const attemptsService = new SignupEmailVerificationService(SECRET, { maxAttempts: 2 });
  attemptsService.start('a1234b@gmail.com', '482913', 1_000);
  assert.deepEqual(attemptsService.verify('a1234b@gmail.com', '000000', 2_000), { ok: false, reason: 'invalid' });
  assert.deepEqual(attemptsService.verify('a1234b@gmail.com', '000000', 3_000), { ok: false, reason: 'too-many-attempts' });
  assert.deepEqual(attemptsService.verify('a1234b@gmail.com', '482913', 4_000), { ok: false, reason: 'missing' });
});

test('proof expires independently and a new challenge invalidates the old proof', () => {
  const service = new SignupEmailVerificationService(SECRET, { codeTtlMs: 120_000, proofTtlMs: 60_000 });
  service.start('a1234b@gmail.com', '482913', 1_000);
  const verified = service.verify('a1234b@gmail.com', '482913', 2_000);
  assert.equal(verified.ok, true);
  if (!verified.ok) return;
  assert.equal(service.hasValidProof('a1234b@gmail.com', verified.proof, 62_000), false);

  service.start('a1234b@gmail.com', '777777', 63_000);
  assert.equal(service.hasValidProof('a1234b@gmail.com', verified.proof, 64_000), false);
  const next = service.verify('a1234b@gmail.com', '777777', 64_000);
  assert.equal(next.ok, true);
});
