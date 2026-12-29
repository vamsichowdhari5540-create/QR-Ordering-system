const { lite, applySchema } = require('./helpers/realDatabase');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const app = require('../src/app');

const TABLE = 5;
const CODE = 'a'.repeat(32);
const staff = {};
let server;
let base;
let itemId;
let visitor = 0;

before(async () => {
  await applySchema();
  await lite.query('INSERT INTO restaurant_tables (id, code) VALUES ($1, $2)', [TABLE, CODE]);
  for (const [role, name] of [['OWNER', 'Vijay'], ['SERVER', 'Ravi']]) {
    const { rows } = await lite.query(
      'INSERT INTO admins (email, "passwordHash", name, role) VALUES ($1, $2, $3, $4) RETURNING id',
      [`${role}@example.test`, 'x', name, role]
    );
    staff[role] = rows[0].id;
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
  if (role) {
    headers.Authorization = `Bearer ${jwt.sign({ sub: staff[role], role }, process.env.JWT_SECRET)}`;
  }
  const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
async function placed(name = 'Asha', mobile = '9700000001') {
  const res = await send('POST', '/orders', {
    body: { tableCode: CODE, customer: { name, mobile }, items: [{ itemId, quantity: 1 }] },
  });
  assert.equal(res.status, 201);
  return res.body.order;
}
async function served(name, mobile) {
  const order = await placed(name, mobile);
  await send('POST', `/admin/orders/${order.id}/complete`, { role: 'SERVER' });
  return order;
}
const settle = (order, paymentMethod, role = 'SERVER') =>
  send('POST', `/admin/sessions/${order.sessionId}/settle-guest`, {
    role,
    body: { customerId: order.customerId, paymentMethod },
  });
const closeTable = (order, body = {}) =>
  send('POST', `/admin/sessions/${order.sessionId}/close`, { role: 'OWNER', body });
const cancel = (order, reason) =>
  send('POST', `/admin/orders/${order.id}/cancel`, { role: 'SERVER', body: { reason } });
const history = async (date) =>
  (await send('GET', `/admin/history${date ? `?date=${date}` : ''}`, { role: 'OWNER' })).body;
async function row(order) {
  return (await lite.query('SELECT * FROM orders WHERE id = $1', [order.id])).rows[0];
}

// ---- how the bill was paid ----

for (const method of ['CASH', 'UPI']) {
  test(`settling a guest records ${method} and who took it`, async () => {
    const order = await served();
    assert.equal((await settle(order, method)).status, 200);
    const saved = await row(order);
    assert.equal(saved.paymentMethod, method);
    assert.equal(saved.settledBy, staff.SERVER);
    assert.ok(saved.paidAt);
  });
}

test('a bill cannot be settled without cash or UPI', async () => {
  const order = await served();
  for (const method of [undefined, 'CARD', 'cash']) {
    const res = await settle(order, method);
    assert.equal(res.status, 400);
    assert.match(res.body.error, /cash or UPI/i);
  }
  assert.equal((await row(order)).paidAt, null);
});

test('settling a second time does not change how it was paid', async () => {
  const order = await served();
  await served('Ravi', '9700000002'); // keeps the table open
  await settle(order, 'CASH');
  assert.equal((await settle(order, 'UPI', 'OWNER')).status, 400);
  const saved = await row(order);
  assert.equal(saved.paymentMethod, 'CASH');
  assert.equal(saved.settledBy, staff.SERVER);
});

test('closing a whole table needs a method and keeps what guests already paid', async () => {
  const first = await served();
  const second = await served('Ravi', '9700000002');
  await settle(first, 'CASH');
  assert.equal((await closeTable(second)).status, 400);
  assert.equal((await row(second)).paidAt, null);
  assert.equal((await closeTable(second, { paymentMethod: 'UPI' })).status, 200);
  assert.equal((await row(first)).paymentMethod, 'CASH');
  assert.equal((await row(second)).paymentMethod, 'UPI');
  assert.equal((await row(second)).settledBy, staff.OWNER);
});

test('a table that owes nothing closes without a method', async () => {
  await send('POST', `/tables/${CODE}/call-server`);
  const { rows } = await lite.query('SELECT id AS "sessionId" FROM table_sessions');
  assert.equal((await closeTable(rows[0])).status, 200);
});

// ---- correcting a method ----

const correct = (order, paymentMethod, role = 'OWNER') =>
  send('POST', `/admin/orders/${order.id}/payment-method`, { role, body: { paymentMethod } });

test('the owner can correct the method for a whole bill, and it is recorded', async () => {
  const first = await served();
  const second = await served(); // same guest, so the same bill
  const other = await served('Sita', '9700000003');
  await settle(first, 'CASH');
  await settle(other, 'CASH');
  const paidAt = (await row(first)).paidAt;

  assert.equal((await correct(first, 'UPI')).status, 200);
  for (const order of [first, second]) {
    const saved = await row(order);
    assert.equal(saved.paymentMethod, 'UPI');
    assert.equal(saved.settledBy, staff.SERVER);
    assert.equal(saved.paymentCorrectedBy, staff.OWNER);
    assert.ok(saved.paymentCorrectedAt);
    assert.deepEqual(saved.paidAt, paidAt);
  }
  assert.equal((await row(other)).paymentMethod, 'CASH');
  const orders = (await history()).visits.flatMap((v) => v.orders);
  assert.equal(orders.find((o) => o.id === first.id).correctedByName, 'Vijay');
});

test('correcting to the same method records nothing', async () => {
  const order = await served();
  await settle(order, 'CASH');
  assert.equal((await correct(order, 'CASH')).status, 200);
  assert.equal((await row(order)).paymentCorrectedBy, null);
});

test('only a paid bill can be corrected, and only by the owner', async () => {
  const order = await served();
  assert.equal((await correct(order, 'UPI')).status, 409);
  await settle(order, 'CASH');
  assert.equal((await correct(order, 'UPI', 'SERVER')).status, 403);
  assert.equal((await correct(order, 'CARD')).status, 400);
  assert.equal((await correct({ id: 'ORD-NONE' }, 'UPI')).status, 404);
  assert.equal((await row(order)).paymentMethod, 'CASH');
});

// ---- part cash, part UPI (each order here is 105.00) ----

const settleWith = (order, body) =>
  send('POST', `/admin/sessions/${order.sessionId}/settle-guest`, {
    role: 'SERVER',
    body: { customerId: order.customerId, ...body },
  });
const correctWith = (order, body) =>
  send('POST', `/admin/orders/${order.id}/payment-method`, { role: 'OWNER', body });
const paymentsToday = async () => (await history()).summary.payments;

test('a bill can be paid part in cash and part by UPI', async () => {
  const order = await served();
  const res = await settleWith(order, { paymentMethod: 'SPLIT', cashAmount: 40.25, amount: 105 });
  assert.equal(res.status, 200);
  const saved = await row(order);
  assert.equal(saved.paymentMethod, 'SPLIT');
  assert.equal(saved.cashPaid, 40.25);
  const { cash, upi, received } = await paymentsToday();
  assert.deepEqual({ cash, upi, received }, { cash: 40.25, upi: 64.75, received: 105 });
});

test('a split across several orders adds up to exactly the cash given', async () => {
  const orders = [await served(), await served(), await served()];
  await settleWith(orders[0], { paymentMethod: 'SPLIT', cashAmount: 150.1, amount: 315 });
  const saved = await Promise.all(orders.map(row));
  assert.deepEqual(saved.map((o) => [o.paymentMethod, o.cashPaid]), [
    ['CASH', null], ['SPLIT', 45.1], ['UPI', null],
  ]);
  const { cash, upi } = await paymentsToday();
  assert.deepEqual({ cash, upi }, { cash: 150.1, upi: 164.9 });
});

test('the cash part must be more than nothing and less than the bill', async () => {
  const order = await served();
  for (const cashAmount of [undefined, 0, -5, 105, 200, 'abc']) {
    const res = await settleWith(order, { paymentMethod: 'SPLIT', cashAmount });
    assert.equal(res.status, 400, String(cashAmount));
    assert.match(res.body.error, /cash part/i);
  }
  assert.equal((await row(order)).paidAt, null);
});

test('a bill that changed since staff saw it is not settled', async () => {
  const order = await served();
  await served(); // another round arrives while the settle screen is open
  const res = await settleWith(order, { paymentMethod: 'CASH', amount: 105 });
  assert.equal(res.status, 409);
  assert.match(res.body.error, /210\.00/);
  assert.equal((await row(order)).paidAt, null);
  assert.equal((await settleWith(order, { paymentMethod: 'CASH', amount: 210 })).status, 200);
});

test('the owner can correct a bill to a split, change the split, and undo it', async () => {
  const first = await served();
  const second = await served();
  await settle(first, 'CASH');
  await correctWith(first, { paymentMethod: 'SPLIT', cashAmount: 50 });
  assert.equal((await paymentsToday()).cash, 50);
  assert.equal((await row(first)).paymentCorrectedBy, staff.OWNER);
  await correctWith(second, { paymentMethod: 'SPLIT', cashAmount: 60 });
  assert.equal((await paymentsToday()).cash, 60);
  await correctWith(first, { paymentMethod: 'UPI' });
  const payments = await paymentsToday();
  assert.equal(payments.cash, 0);
  assert.equal(payments.upi, 210);
  assert.equal((await row(first)).cashPaid, null);
  assert.equal((await correctWith(first, { paymentMethod: 'SPLIT', cashAmount: 210 })).status, 400);
});

test('the database refuses a split that does not add up', async () => {
  const order = await served();
  for (const set of [
    `"paymentMethod" = 'SPLIT'`,
    `"paymentMethod" = 'CASH', "cashPaid" = 10`,
    `"cashPaid" = 10`,
    `"paymentMethod" = 'SPLIT', "cashPaid" = 105`,
  ]) {
    await assert.rejects(lite.query(`UPDATE orders SET ${set} WHERE id = $1`, [order.id]), /check/i, set);
  }
});

test('the schema can be applied again over split payments', async () => {
  const order = await served();
  await settleWith(order, { paymentMethod: 'SPLIT', cashAmount: 5 });
  await applySchema();
  assert.equal((await row(order)).cashPaid, 5);
});

// ---- cancelling ----

test('cancelling records the reason, who and when', async () => {
  const order = await placed();
  assert.equal((await cancel(order, '  Guest changed their mind ')).status, 200);
  const saved = await row(order);
  assert.equal(saved.cancelReason, 'Guest changed their mind');
  assert.equal(saved.cancelledBy, staff.SERVER);
  assert.ok(saved.cancelledAt);
});

test('an order cannot be cancelled without a reason', async () => {
  const order = await placed();
  for (const reason of [undefined, '   ', 'x'.repeat(201)]) {
    const res = await cancel(order, reason);
    assert.equal(res.status, 400);
    assert.match(res.body.error, /reason/i);
  }
  assert.equal((await row(order)).status, 'CONFIRMED');
});

test('the guest is not shown staff details or the reason', async () => {
  const order = await placed();
  await cancel(order, 'Guest was rude');
  const res = await send('GET', `/orders/${order.id}?token=${order.accessToken}`);
  assert.equal(res.body.order.status, 'CANCELLED');
  for (const shown of [order, res.body.order]) {
    for (const field of ['cancelReason', 'cancelledBy', 'settledBy', 'paymentCorrectedBy']) assert.ok(!(field in shown), field);
  }
});

// ---- the owner's day ----

test('the day separates cash, UPI and money still owed', async () => {
  const price = Number((await served()).grandTotal);
  const [asha] = (await lite.query('SELECT * FROM orders')).rows;
  await settle(asha, 'CASH');
  const ravi = await served('Ravi', '9700000002');
  const sita = await served('Sita', '9700000003');
  await settle(ravi, 'UPI');
  await cancel(await placed('Gone', '9700000004'), 'Left');

  const { summary } = await history();
  assert.equal(summary.totalRevenue, price * 3);
  assert.deepEqual(summary.payments, {
    cash: price, upi: price, unrecorded: 0, received: price * 2, unpaid: price,
  });
  assert.ok(sita);
});

test('bills settled before methods were recorded are shown as unrecorded', async () => {
  const order = await served();
  await lite.query('UPDATE orders SET "paidAt" = NOW() WHERE id = $1', [order.id]);
  const { payments } = (await history()).summary;
  assert.equal(payments.unrecorded, Number(order.grandTotal));
  assert.equal(payments.received, Number(order.grandTotal));
});

test("money counts on the day it was paid, not the day it was ordered", async () => {
  const order = await served();
  await lite.query(`UPDATE orders SET "createdAt" = "createdAt" - INTERVAL '1 day'`);
  await settle(order, 'CASH');
  const today = await history();
  assert.equal(today.summary.totalRevenue, 0);
  assert.equal(today.summary.payments.cash, Number(order.grandTotal));

  const [y, m, d] = today.date.split('-').map(Number);
  const yesterday = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  const { summary } = await history(yesterday);
  assert.equal(summary.totalRevenue, Number(order.grandTotal));
  assert.equal(summary.payments.received, 0);
  assert.equal(summary.payments.unpaid, 0);
});

test('the day book shows how each order was paid, and who cancelled and why', async () => {
  const paid = await served();
  await served('Sita', '9700000003');
  await settle(paid, 'UPI');
  const gone = await placed('Gone', '9700000004');
  await cancel(gone, 'Left early');
  const orders = (await history()).visits.flatMap((v) => v.orders);
  const find = (o) => orders.find((x) => x.id === o.id);
  assert.equal(find(paid).paymentMethod, 'UPI');
  assert.equal(find(paid).settledByName, 'Ravi');
  assert.ok(find(paid).paidAt);
  assert.equal(find(gone).cancelReason, 'Left early');
  assert.equal(find(gone).cancelledByName, 'Ravi');
});

test('the statement still downloads as a PDF', async () => {
  await settle(await served(), 'CASH');
  await cancel(await placed('Gone', '9700000004'), 'Left early');
  const token = jwt.sign({ sub: staff.OWNER, role: 'OWNER' }, process.env.JWT_SECRET);
  const res = await fetch(`${base}/admin/history/export`, { headers: { Authorization: `Bearer ${token}` } });
  const pdf = Buffer.from(await res.arrayBuffer());
  assert.equal(res.status, 200);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
});
