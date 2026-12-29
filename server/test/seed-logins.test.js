const { test } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/config/db');
const { seedLogin } = require('../src/db/seedLogins');

const owner = { role: 'OWNER', name: 'Owner', email: 'owner@example.test', password: 'example' };

function database(t, roles) {
  const added = [];
  t.mock.method(console, 'log', () => {});
  t.mock.method(pool, 'query', async (sql, params) => {
    if (/^\s*INSERT/i.test(sql)) {
      added.push(params);
      return [{ insertId: 1 }];
    }
    return [roles.includes(params.role) ? [{ id: 1 }] : []];
  });
  return added;
}

test('a role with a login gets no second one, even after its email changes', async (t) => {
  const added = database(t, ['OWNER']);
  await seedLogin(owner);
  assert.equal(added.length, 0);
});

test('an empty database gets the login', async (t) => {
  const added = database(t, ['SERVER']);
  await seedLogin(owner);
  assert.equal(added.length, 1);
  assert.equal(added[0].email, 'owner@example.test');
  assert.equal(added[0].role, 'OWNER');
});

test('a login without an email or password is skipped', async (t) => {
  const added = database(t, []);
  await seedLogin({ ...owner, password: undefined });
  assert.equal(added.length, 0);
});
