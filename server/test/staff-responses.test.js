// What staff responses contain. The database is stubbed at the pool.
process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const pool = require('../src/config/db');

const ORDER = {
  id: 'ORD-0101-001', sessionId: 'sess_1_5', tableId: 5, customerId: 9, customerName: 'Asha',
  status: 'CONFIRMED', subtotal: 100, cgstAmount: 2.5, sgstAmount: 2.5, taxTotal: 5, grandTotal: 105,
  accessToken: 'a'.repeat(48), createdAt: '2026-01-01T10:00:00.000Z',
};
const ITEM = {
  id: 1, orderId: ORDER.id, itemId: 3, itemName: 'Paneer Tikka', quantity: 2, variantName: 'Full',
  selectedModifiers: ['Spicy'], specialNotes: 'No onion', itemPrice: 50, itemTotal: 100,
};
pool.query = async (sql) => {
  if (/^\s*UPDATE/i.test(sql)) return [{ affectedRows: 1 }];
  if (/FROM order_items/i.test(sql)) return [[ITEM]];
  if (/FROM table_sessions/i.test(sql)) return [[{ id: ORDER.sessionId, tableId: 5 }]];
  if (/FROM orders/i.test(sql)) return [[ORDER]];
  throw new Error(`Unexpected query in test: ${sql}`);
};
const app = require('../src/app');

let server;
let base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api/admin`;
});
after(() => server.close());

async function as(role, method, path) {
  const token = jwt.sign({ sub: 1, email: 'staff@example.test', role }, process.env.JWT_SECRET);
  const res = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  return res.json();
}

const TICKET = {
  id: ORDER.id, tableId: 5, status: 'CONFIRMED', createdAt: ORDER.createdAt,
  items: [{
    id: 1, itemName: 'Paneer Tikka', quantity: 2, variantName: 'Full',
    selectedModifiers: ['Spicy'], specialNotes: 'No onion',
  }],
};

test('the kitchen queue has what is needed to cook and nothing about the bill', async () => {
  assert.deepEqual((await as('KITCHEN', 'GET', '/kitchen/orders')).orders, [TICKET]);
});

test('marking an order ready returns only the kitchen ticket', async () => {
  const { order } = await as('KITCHEN', 'POST', `/kitchen/orders/${ORDER.id}/ready`);
  assert.deepEqual(order, TICKET);
});

for (const [method, path] of [
  ['GET', '/dashboard'],
  ['GET', `/orders/${ORDER.id}`],
  ['POST', `/orders/${ORDER.id}/complete`],
]) {
  test(`${method} ${path} does not give staff the customer's access token`, async () => {
    const body = JSON.stringify(await as('SERVER', method, path));
    assert.match(body, /ORD-0101-001/);
    assert.doesNotMatch(body, /accessToken/);
  });
}
