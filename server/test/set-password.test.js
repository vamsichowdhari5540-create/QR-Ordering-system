const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const pool = require('../src/config/db');
const { passwordProblem, setPassword } = require('../src/utils/staffPassword');

const owner = { id: 1, name: 'Owner', email: 'owner@example.test' };

test('a password that is easy to guess is refused', () => {
  assert.match(passwordProblem('short1'), /at least 10/);
  assert.match(passwordProblem('yemkavali2026'), /app's name/);
  assert.match(passwordProblem('Yem Kavali 2026'), /app's name/);
  assert.match(passwordProblem('food-politics-9'), /app's name/);
  assert.match(passwordProblem('my-kitchen-987'), /"kitchen"/);
  assert.match(passwordProblem('Admin-98765'), /"admin"/);
  assert.match(passwordProblem('mango-12345'), /"12345"/);
  assert.match(passwordProblem('aaaaaaaaaaaa'), /same character/);
  assert.match(passwordProblem('ravi mango 72', 'ravi'), /login name/);
  assert.match(passwordProblem(' mango river 72'), /space/);
  assert.match(passwordProblem('ఏ'.repeat(30)), /too long/, 'bcrypt ignores all after 72 bytes');
  assert.equal(passwordProblem('mango-river-72'), null);
});

test('only the chosen login gets the new password, stored scrambled', async (t) => {
  let call;
  t.mock.method(pool, 'query', async (sql, params) => {
    call = { sql, params };
    return [{ affectedRows: 1 }];
  });
  await setPassword(owner, 'mango-river-72');
  assert.match(call.sql, /WHERE id = :id/);
  assert.equal(call.params.id, 1);
  assert.ok(!JSON.stringify(call.params).includes('mango-river-72'));
  assert.ok(await bcrypt.compare('mango-river-72', call.params.passwordHash));
});

test('a login that is no longer there is reported', async (t) => {
  t.mock.method(pool, 'query', async () => [{ affectedRows: 0 }]);
  await assert.rejects(setPassword(owner, 'mango-river-72'), /not changed/);
});
