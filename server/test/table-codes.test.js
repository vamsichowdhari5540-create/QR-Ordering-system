// The database is stubbed at the pool; routes, controllers and models are real.
process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
process.env.NODE_ENV = 'test';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/config/db');
const orderModel = require('../src/models/orderModel');

const CODE = '0f8fad5bd9cb469fa16570867728950e';
let calledTables;
let orderedTables;

pool.query = async (sql, params = {}) => {
  if (/FROM restaurant_tables/i.test(sql)) return [params.code === CODE ? [{ id: 5 }] : []];
  if (/^\s*UPDATE table_sessions SET callRequestedAt/i.test(sql)) return [{ affectedRows: 1 }];
  if (/FROM table_sessions/i.test(sql)) {
    if (params.tableId) calledTables.push(params.tableId);
    return [[{ id: 'sess_1_5', tableId: 5, status: 'OPEN', idleMinutes: 1 }]];
  }
  throw new Error(`Unexpected query in test: ${sql}`);
};
// Placing the order is a transaction covered elsewhere; here only the table matters.
orderModel.createOrder = async ({ tableId }) => {
  orderedTables.push(tableId);
  return { id: 'ORD-1', tableId };
};
const app = require('../src/app');

let server;
let base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server.close());
beforeEach(() => {
  calledTables = [];
  orderedTables = [];
});

function placeOrder(fields) {
  return fetch(`${base}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customer: { name: 'Asha', mobile: '9700000001' },
      items: [{ itemId: 1, quantity: 1 }],
      ...fields,
    }),
  });
}

test('a table code opens its table', async () => {
  const res = await fetch(`${base}/tables/${CODE}`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true, table: { id: 5 } });
});

test('a table number or wrong code does not open a table', async () => {
  for (const code of ['5', 'f'.repeat(32)]) {
    const res = await fetch(`${base}/tables/${code}`);
    assert.equal(res.status, 404);
    assert.match((await res.json()).error, /scan the code on your table/i);
  }
});

test('an order goes to the table its code belongs to', async () => {
  assert.equal((await placeOrder({ tableCode: CODE })).status, 201);
  assert.deepEqual(orderedTables, [5]);
});

test('a table number sent alongside a valid code is ignored', async () => {
  await placeOrder({ tableCode: CODE, tableId: 9 });
  assert.deepEqual(orderedTables, [5]);
});

test('an order with only a table number, or a wrong code, is refused', async () => {
  assert.equal((await placeOrder({ tableId: 5 })).status, 400);
  assert.equal((await placeOrder({ tableCode: 'f'.repeat(32) })).status, 404);
  assert.deepEqual(orderedTables, []);
});

test('calling the server works with a code and not with a table number', async () => {
  const call = (code) => fetch(`${base}/tables/${code}/call-server`, { method: 'POST' });
  assert.equal((await call('5')).status, 404);
  assert.deepEqual(calledTables, []);
  const res = await call(CODE);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true });
  assert.deepEqual(calledTables, [5]);
});

test('the old call-server address by table number is gone', async () => {
  const res = await fetch(`${base}/sessions/table/5/call-server`, { method: 'POST' });
  assert.equal(res.status, 404);
});
