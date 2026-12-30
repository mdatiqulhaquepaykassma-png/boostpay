import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getNextSequentialUserId,
  isValidUserIdRestoreToken,
  resolveExistingUserForRecovery,
} from '../src/lib/user-id-integrity.ts';
import { getNextSequentialUserId as getAdminNextSequentialUserId } from '../admin-app/src/lib/user-id-integrity.ts';

test('starts IDs at 1 and uses the next ID after the greatest numeric ID', () => {
  assert.equal(getNextSequentialUserId([]), '1');
  assert.equal(getNextSequentialUserId([{ id: '1' }, { id: '8' }, { id: 4 }]), '9');
});

test('continues past 100000 and existing higher outlier IDs', () => {
  assert.equal(getNextSequentialUserId([{ id: '99999' }]), '100000');
  assert.equal(getNextSequentialUserId([{ id: '99999' }, { id: '100000' }]), '100001');
  assert.equal(getNextSequentialUserId([{ id: '99999' }, { id: '100000' }, { id: '100000' }]), '100001');
  assert.equal(getNextSequentialUserId([{ id: '100000' }, { id: '999999' }]), '1000000');
});

test('standalone Admin allocator matches the shared allocator', () => {
  const cases = [
    [],
    [{ id: '99999' }],
    [{ id: '99999' }, { id: '100000' }],
    [{ id: '100000' }, { id: '999999' }],
    [{ id: '9007199254740991' }],
    [{ id: 'invalid' }, { id: Number.MAX_SAFE_INTEGER + 1 }],
  ];

  for (const users of cases) {
    assert.equal(getAdminNextSequentialUserId(users), getNextSequentialUserId(users));
  }
});

test('ignores malformed, zero, negative, and unsafe number IDs', () => {
  assert.equal(getNextSequentialUserId([
    { id: 'abc' }, { id: '12x' }, { id: '-2' }, { id: '0' }, { id: Number.MAX_SAFE_INTEGER + 1 },
  ]), '1');
});

test('parses large decimal ID strings without floating-point rounding', () => {
  assert.equal(getNextSequentialUserId([{ id: '9007199254740991' }]), '9007199254740992');
});

test('recovery phrase identifies the matching account even when IDs collide', () => {
  const rows = [
    { id: '100000', phrase: 'alpha beta' },
    { id: '100000', phrase: 'gamma delta' },
  ];
  const result = resolveExistingUserForRecovery(rows, '100000', 'gamma delta');
  assert.equal(result.status, 'matched');
  if (result.status === 'matched') assert.equal(result.user.phrase, 'gamma delta');
});

test('ID-only recovery fails closed when more than one record shares the ID', () => {
  assert.deepEqual(
    resolveExistingUserForRecovery([{ id: 100000 }, { id: '100000' }], '100000', ''),
    { status: 'ambiguous' },
  );
});

test('ID-only recovery resolves a unique row but still requires a verified matching token', () => {
  const result = resolveExistingUserForRecovery([{ id: '42' }], '42', '');
  assert.equal(result.status, 'matched');
  assert.equal(isValidUserIdRestoreToken('42', '42', { sub: '42', role: 'USER' }), true);
  assert.equal(isValidUserIdRestoreToken('42', '42', null), false);
  assert.equal(isValidUserIdRestoreToken('42', '42', { sub: '7', role: 'USER' }), false);
  assert.equal(isValidUserIdRestoreToken('42', '42', { sub: '42', role: 'AGENT' }), false);
});

test('a missing client-supplied ID cannot be restored without its signed session', () => {
  assert.equal(isValidUserIdRestoreToken('999999', '999999', null), false);
  assert.equal(isValidUserIdRestoreToken('999999', '999999', { sub: '999999', role: 'USER' }), true);
});

test('legacy ID mapping accepts only a matching verified legacy subject', () => {
  const map = { '849201': '1' };
  assert.equal(isValidUserIdRestoreToken('849201', '1', { sub: '849201', role: 'USER' }, map), true);
  assert.equal(isValidUserIdRestoreToken('849201', '1', { sub: '2', role: 'USER' }, map), false);
});
