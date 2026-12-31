import test from 'node:test';
import assert from 'node:assert/strict';
import { BoostPayStore as UserStore } from '../src/services/store.ts';
import { BoostPayStore as AdminStore } from '../admin-app/src/services/store.ts';

function makeStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
    values,
  };
}

const originalStorage = globalThis.localStorage;
const originalFetch = globalThis.fetch;
const storage = makeStorage();
globalThis.localStorage = storage;
globalThis.fetch = async () => { throw new TypeError('simulated offline network'); };

test('root signup store never creates a local account for a verification-gated Gmail', async () => {
  await assert.rejects(
    UserStore.registerUser('e061x59@gmail.com', 'strong-password', undefined, 'x'.repeat(43)),
    /Online signup is required/,
  );
  await assert.rejects(
    UserStore.registerUser('e061x59@gmail.com', 'strong-password'),
    /Verify this Gmail inbox/,
  );
  assert.equal(storage.getItem('boostpay_users_v4'), null);
  assert.equal(storage.getItem('boostpay_current_user_v4'), null);
});

test('Admin signup store also fails closed instead of using its offline fallback', async () => {
  await assert.rejects(
    AdminStore.registerUser('e061x59@gmail.com', 'strong-password', 'x'.repeat(43)),
    /Online signup is required/,
  );
  await assert.rejects(
    AdminStore.registerUser('e061x59@gmail.com', 'strong-password'),
    /Verify this Gmail inbox/,
  );
  assert.equal(storage.getItem('boostpay_users_v4'), null);
  assert.equal(storage.getItem('boostpay_current_user_v4'), null);
});

test.after(() => {
  if (originalStorage === undefined) delete globalThis.localStorage;
  else globalThis.localStorage = originalStorage;
  if (originalFetch === undefined) delete globalThis.fetch;
  else globalThis.fetch = originalFetch;
});
