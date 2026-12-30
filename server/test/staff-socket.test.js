process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tokenFor } = require('./helpers/staffTokens');
const { verifySocketToken } = require('../src/middleware/auth');

test('every staff role can listen for changes', async () => {
  for (const role of ['OWNER', 'SERVER', 'KITCHEN']) {
    assert.equal((await verifySocketToken(tokenFor(role))).role, role);
  }
});

test('a login with no role cannot', async () => {
  await assert.rejects(verifySocketToken(tokenFor(undefined)));
});
