import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const implementations = [
  ['root', await import(pathToFileURL(path.join(root, 'src/lib/gmail-alias.ts')))],
  ['admin', await import(pathToFileURL(path.join(root, 'admin-app/src/lib/gmail-alias.ts')))],
];

for (const [name, mod] of implementations) {
  test(`${name}: Gmail dot, plus-tag and googlemail variants share one identity`, () => {
    assert.equal(mod.normalizeEmailIdentity(' First.Name+shopping@gmail.com '), 'firstname@gmail.com');
    assert.equal(mod.normalizeEmailIdentity('first.name+trial@googlemail.com'), 'firstname@gmail.com');
  });

  test(`${name}: non-Gmail providers are only case/space normalized`, () => {
    assert.equal(mod.normalizeEmailIdentity(' User.Name+tag@Example.NET '), 'user.name+tag@example.net');
  });

  test(`${name}: first signup must use undotted, untagged consumer Gmail`, () => {
    assert.equal(mod.isAllowedGmailSignupEmail('firstname@gmail.com'), true);
    assert.equal(mod.isAllowedGmailSignupEmail('first.name@gmail.com'), false);
    assert.equal(mod.isAllowedGmailSignupEmail('first+tag@gmail.com'), false);
    assert.equal(mod.isAllowedGmailSignupEmail('first..name@gmail.com'), false);
    assert.equal(mod.isAllowedGmailSignupEmail('first@gmail.com@googlemail.com'), false);
    assert.equal(mod.isAllowedGmailSignupEmail('first@googlemail.com'), false);
    assert.equal(mod.isAllowedGmailSignupEmail('first name@gmail.com'), false);
  });

  test(`${name}: random-looking dotless Gmail signup triggers inbox verification`, () => {
    assert.equal(mod.requiresSignupEmailVerification('e061x59@gmail.com'), true);
    assert.equal(mod.requiresSignupEmailVerification('a1234b@gmail.com'), true);
    assert.equal(mod.requiresSignupEmailVerification('abcd1234@gmail.com'), true);
    assert.equal(mod.requiresSignupEmailVerification('abcde1234@gmail.com'), false);
    assert.equal(mod.requiresSignupEmailVerification('abc123@gmail.com'), false);
    assert.equal(mod.requiresSignupEmailVerification('123456@gmail.com'), false);
    assert.equal(mod.requiresSignupEmailVerification('randomusername1234@gmail.com'), false);
    assert.equal(mod.requiresSignupEmailVerification('a123.4b@gmail.com'), false);
    assert.equal(mod.requiresSignupEmailVerification('a1234b@googlemail.com'), false);
  });

  test(`${name}: dotted/plus Gmail spellings remain valid for legacy recovery`, () => {
    assert.equal(mod.isValidGmailAddress('first.name+tag@gmail.com'), true);
    assert.equal(mod.isValidGmailAddress('first@gmail.com'), true);
    assert.equal(mod.isValidGmailAddress('first@googlemail.com'), false);
    assert.equal(mod.isValidGmailAddress('first..name@gmail.com'), false);
  });

  test(`${name}: email lookup resolves one alias match and fails closed on ambiguous records`, () => {
    const one = [{ id: '7', email: 'first.name+wallet@gmail.com' }];
    assert.equal(mod.findUniqueUserByEmail(one, 'firstname@googlemail.com'), one[0]);

    const ambiguous = [
      { id: '7', email: 'firstname@gmail.com' },
      { id: '8', email: 'first.name+other@gmail.com' },
    ];
    assert.equal(mod.findUniqueUserByEmail(ambiguous, 'first.name@gmail.com'), null);
  });
}
