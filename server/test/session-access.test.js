// The database is stubbed at the pool, so routing, auth, controllers and
// models all run for real without touching Supabase.
process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const pool = require('../src/config/db');

const SESSION = { id: 'sess_1_5', tableId: 5, status: 'OPEN', totalAmount: 100, totalTax: 5, idleMinutes: 1 };
const ORDER = {
  id: 'ORD-0101-001', sessionId: SESSION.id, customerName: 'Asha', status: 'CONFIRMED',
  accessToken: 'a'.repeat(48),
};

pool.query = async (sql, params = {}) => {
  if (/^\s*UPDATE/i.test(sql)) return [{ affectedRows: 1 }];
  if (/FROM table_sessions/i.test(sql)) {
    const known = params.tableId === SESSION.tableId || [params.sessionId, params.id].includes(SESSION.id);
    return [known ? [SESSION] : []];
  }
  if (/FROM orders/i.test(sql)) return [[ORDER]];
  throw new Error(`Unexpected query in test: ${sql}`);
};

const app = require('../src/app');

let server;
let base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function get(path, role) {
  const headers = role
    ? { Authorization: `Bearer ${jwt.sign({ sub: 1, email: 'staff@example.test', role }, process.env.JWT_SECRET)}` }
    : {};
  return fetch(base + path, { headers });
}

test('a stranger cannot read a table\'s orders by table number', async () => {
  const res = await get('/api/sessions/table/5');
  assert.equal(res.status, 404);
});

test('a stranger cannot read a table\'s orders by session id', async () => {
  const res = await get(`/api/sessions/${SESSION.id}`);
  assert.equal(res.status, 404);
});

test('calling the server does not reveal the table\'s session', async () => {
  const res = await fetch(`${base}/api/sessions/table/5/call-server`, { method: 'POST' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true });
});

test('the staff session endpoint rejects a request with no login', async () => {
  const res = await get(`/api/admin/sessions/${SESSION.id}`);
  assert.equal(res.status, 401);
});

test('the staff session endpoint rejects the kitchen role', async () => {
  const res = await get(`/api/admin/sessions/${SESSION.id}`, 'KITCHEN');
  assert.equal(res.status, 403);
});

for (const role of ['OWNER', 'SERVER']) {
  test(`${role} can read a session without receiving customer access tokens`, async () => {
    const res = await get(`/api/admin/sessions/${SESSION.id}`, role);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.session.id, SESSION.id);
    assert.equal(body.orders[0].id, ORDER.id);
    assert.equal('accessToken' in body.orders[0], false);
  });
}

test('staff get a 404 for a session that does not exist', async () => {
  const res = await get('/api/admin/sessions/sess_missing', 'OWNER');
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'Session not found');
});
