const { lite, applySchema } = require('./helpers/realDatabase');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { issueToken } = require('../src/utils/staffToken');
const app = require('../src/app');
const sessionModel = require('../src/models/sessionModel');

const ROLES = ['OWNER', 'SERVER', 'KITCHEN'];
const TABLE = 5;
const CODE = 'a'.repeat(32);
let server;
let base;
let itemId;
let visitor = 0;

before(async () => {
  await applySchema();
  await lite.query('INSERT INTO restaurant_tables (id, code) VALUES ($1, $2)', [TABLE, CODE]);
  for (const [i, role] of ROLES.entries()) {
    await lite.query('INSERT INTO admins (id, email, "passwordHash", role) VALUES ($1, $2, $3, $4)',
      [i + 1, `${role}@example.test`, 'x', role]);
  }
  const category = await lite.query("INSERT INTO categories (name) VALUES ('Starters') RETURNING id");
  const item = await lite.query(
    'INSERT INTO items ("categoryId", name, "basePrice") VALUES ($1, $2, 100) RETURNING id',
    [category.rows[0].id, 'Gobi Chilli']
  );
  itemId = item.rows[0].id;
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  server.close();
  await lite.close();
});
beforeEach(async () => {
  visitor += 1; // a new address each time, so rate limits don't carry over
  await lite.exec('TRUNCATE print_jobs, order_items, orders, table_sessions, customers CASCADE');
});

async function send(method, path, { body, role } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${visitor}` };
  if (role) headers.Authorization = `Bearer ${issueToken({ id: ROLES.indexOf(role) + 1, passwordHash: 'x' })}`;
  const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
const post = (path, role) => send('POST', path, { role });
function order(fields = {}) {
  return send('POST', '/orders', {
    body: {
      tableCode: CODE,
      customer: { name: 'Asha', mobile: '9700000001' },
      items: [{ itemId, quantity: 1 }],
      ...fields,
    },
  });
}
async function placed(fields) {
  const res = await order(fields);
  assert.equal(res.status, 201);
  return res.body.order;
}
const ready = (id) => post(`/admin/kitchen/orders/${id}/ready`, 'KITCHEN');
const served = (id, role = 'SERVER') => post(`/admin/orders/${id}/complete`, role);
const cancel = (id) =>
  send('POST', `/admin/orders/${id}/cancel`, { role: 'SERVER', body: { reason: 'Changed mind' } });

async function statusOf(id) {
  return (await lite.query('SELECT status FROM orders WHERE id = $1', [id])).rows[0].status;
}
async function sessions() {
  return (await lite.query('SELECT id, status, "totalAmount" FROM table_sessions ORDER BY "openedAt"')).rows;
}
// A trigger stamps lastActivityAt on every update, so it is off while backdating.
async function leaveIdle(minutes) {
  await lite.exec(`
    ALTER TABLE table_sessions DISABLE TRIGGER trg_sessions_last_activity;
    UPDATE table_sessions SET "lastActivityAt" = NOW() - INTERVAL '${minutes} minutes';
    ALTER TABLE table_sessions ENABLE TRIGGER trg_sessions_last_activity;`);
}

// ---- cancelled orders stay cancelled ----

test('an order goes from placed to ready to served', async () => {
  const { id } = await placed();
  assert.equal((await ready(id)).body.order.status, 'READY');
  assert.equal((await served(id)).body.order.status, 'COMPLETED');
});

test('the owner can mark an order served without waiting for ready', async () => {
  const { id } = await placed();
  assert.equal((await served(id, 'OWNER')).status, 200);
});

test('a cancelled order cannot be marked ready or served', async () => {
  const { id } = await placed();
  await cancel(id);
  for (const action of [ready, served]) {
    const res = await action(id);
    assert.equal(res.status, 409);
    assert.match(res.body.error, /cancelled/i);
  }
  assert.equal(await statusOf(id), 'CANCELLED');
});

test('a served order cannot go back to ready', async () => {
  const { id } = await placed();
  await served(id);
  assert.equal((await ready(id)).status, 409);
  assert.equal(await statusOf(id), 'COMPLETED');
});

test('tapping ready or served twice is harmless', async () => {
  const { id } = await placed();
  await ready(id);
  assert.equal((await ready(id)).status, 200);
  await served(id);
  const first = (await lite.query('SELECT "completedAt" AS at FROM orders')).rows[0].at;
  assert.equal((await served(id)).status, 200);
  assert.deepEqual((await lite.query('SELECT "completedAt" AS at FROM orders')).rows[0].at, first);
});

test('marking an unknown order ready or served says it was not found', async () => {
  assert.equal((await ready('ORD-NONE')).status, 404);
  assert.equal((await served('ORD-NONE')).status, 404);
});

// ---- unpaid tables never close by themselves ----

test('an idle table with an unpaid order stays open and keeps its bill', async () => {
  const first = await placed();
  await served(first.id);
  await leaveIdle(500);
  const second = await placed({ customer: { name: 'Ravi', mobile: '9700000002' } });
  assert.equal(second.sessionId, first.sessionId);
  assert.deepEqual(await sessions(), [{ id: first.sessionId, status: 'OPEN', totalAmount: 200 }]);
});

test('calling the server at an idle unpaid table does not close it', async () => {
  const { sessionId } = await placed();
  await leaveIdle(500);
  assert.equal((await post(`/tables/${CODE}/call-server`)).status, 200);
  assert.deepEqual((await sessions()).map((s) => [s.id, s.status]), [[sessionId, 'OPEN']]);
  const { rows } = await lite.query('SELECT "callRequestedAt" AS called FROM table_sessions');
  assert.ok(rows[0].called);
});

test('an idle table with nothing left to pay starts fresh', async () => {
  await post(`/tables/${CODE}/call-server`);
  await leaveIdle(500);
  const { sessionId } = await placed();
  const all = await sessions();
  assert.equal(all.length, 2);
  assert.deepEqual(all.map((s) => s.status).sort(), ['CLOSED', 'OPEN']);
  assert.equal(all.find((s) => s.status === 'OPEN').id, sessionId);
});

test('a table left for less than 90 minutes keeps its session', async () => {
  await post(`/tables/${CODE}/call-server`);
  await leaveIdle(60);
  await placed();
  assert.equal((await sessions()).length, 1);
});

test('a new order after the table is settled opens a new session', async () => {
  const first = await placed();
  await served(first.id);
  const { customerId, sessionId } = first;
  const settled = await send('POST', `/admin/sessions/${sessionId}/settle-guest`, {
    role: 'SERVER', body: { customerId, paymentMethod: 'CASH' },
  });
  assert.equal(settled.body.tableClosed, true);
  assert.notEqual((await placed()).sessionId, sessionId);
});

test('the database refuses a second open session for a table', async () => {
  await placed();
  await assert.rejects(
    lite.query("INSERT INTO table_sessions (id, \"tableId\", status) VALUES ('second', $1, 'OPEN')", [TABLE]),
    /duplicate key/
  );
});

test('two sessions opened in the same millisecond do not clash', async (t) => {
  t.mock.method(Date, 'now', () => 1800000000000);
  for (let i = 0; i < 2; i += 1) {
    await sessionModel.requestServerCall(TABLE);
    await lite.exec("UPDATE table_sessions SET status = 'CLOSED'");
  }
  assert.equal((await sessions()).length, 2);
});

test('reading a table without creating one finds nothing when it is free', async () => {
  assert.equal(await sessionModel.getOpenSessionForTable(TABLE), null);
});

// ---- one tap, one order ----

test('sending the same order twice creates it once', async () => {
  const requestId = randomUUID();
  const first = await placed({ requestId });
  const again = await placed({ requestId });
  assert.equal(again.id, first.id);
  assert.equal(again.accessToken, first.accessToken);
  assert.equal((await lite.query('SELECT 1 FROM orders')).rows.length, 1);
  assert.equal((await sessions())[0].totalAmount, 100);
});

test('ordering the same dishes again on purpose creates a second order', async () => {
  const first = await placed({ requestId: randomUUID() });
  const second = await placed({ requestId: randomUUID() });
  assert.notEqual(second.id, first.id);
  assert.equal((await sessions())[0].totalAmount, 200);
});

test('a repeat that arrives after the table closed does not reopen it', async () => {
  const requestId = randomUUID();
  const first = await placed({ requestId });
  await cancel(first.id);
  assert.equal((await placed({ requestId })).id, first.id);
  assert.deepEqual((await sessions()).map((s) => s.status), ['CLOSED']);
});

test('an order from a page without request ids still works', async () => {
  await placed();
  await placed();
  assert.equal((await lite.query('SELECT 1 FROM orders')).rows.length, 2);
});

test('a malformed request id is refused', async () => {
  assert.equal((await order({ requestId: 'not-an-id' })).status, 400);
});
