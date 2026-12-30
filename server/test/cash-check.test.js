const { lite, applySchema } = require('./helpers/realDatabase');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { issueToken } = require('../src/utils/staffToken');
const app = require('../src/app');

let owner;
let server;
let base;
let today;
let orders = 0;

before(async () => {
  await applySchema();
  const { rows } = await lite.query(
    `INSERT INTO admins (email, "passwordHash", name) VALUES ('owner@example.test', 'x', 'Asha') RETURNING id`
  );
  owner = rows[0].id;
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api/admin`;
  today = (await history()).date;
});
after(async () => {
  server.close();
  await lite.close();
});
beforeEach(() => lite.exec('TRUNCATE cash_counts, orders, table_sessions CASCADE'));

const headers = () => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${issueToken({ id: owner, passwordHash: 'x' })}`,
});
async function history(date) {
  const res = await fetch(`${base}/history${date ? `?date=${date}` : ''}`, { headers: headers() });
  return res.json();
}
async function count(body) {
  const res = await fetch(`${base}/cash-counts`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ date: today, ...body }),
  });
  return { status: res.status, body: await res.json() };
}
async function paid(amount, method) {
  orders += 1;
  await lite.query(`INSERT INTO table_sessions (id, "tableId", status) VALUES ($1, 5, 'CLOSED')`, [`s${orders}`]);
  await lite.query(
    `INSERT INTO orders (id, "sessionId", "tableId", "customerName", status, subtotal, "cgstAmount",
       "sgstAmount", "taxTotal", "grandTotal", "paidAt", "paymentMethod")
     VALUES ($1, $2, 5, 'Asha', 'COMPLETED', $3, 0, 0, 0, $3, NOW(), $4)`,
    [`ORD-${orders}`, `s${orders}`, amount, method]
  );
}
function shift(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

test('a drawer that matches shows no difference', async () => {
  await paid(500, 'CASH');
  await paid(300, 'UPI');
  const res = await count({ openingCash: 1000, countedCash: 1500 });
  assert.equal(res.status, 201);
  const { latest } = (await history()).cashCheck;
  assert.equal(latest.cashReceived, 500);
  assert.equal(latest.expected, 1500);
  assert.equal(latest.difference, 0);
  assert.equal(latest.countedByName, 'Asha');
});

test('short and over are worked out to the paisa', async () => {
  await paid(220.5, 'CASH');
  await count({ openingCash: 0.1, countedCash: 200.35 });
  assert.equal((await history()).cashCheck.latest.difference, -20.25);
  await count({ openingCash: 0.1, countedCash: 230.8 });
  assert.equal((await history()).cashCheck.latest.difference, 10.2);
});

test('cash taken out lowers what should be there, and needs a note', async () => {
  await paid(500, 'CASH');
  const bare = await count({ openingCash: 1000, countedCash: 1300, takenOut: 200 });
  assert.equal(bare.status, 400);
  assert.match(bare.body.error, /what.*taken out/i);
  await count({ openingCash: 1000, countedCash: 1300, takenOut: 200, notes: ' Vegetables ' });
  const { latest } = (await history()).cashCheck;
  assert.equal(latest.expected, 1300);
  assert.equal(latest.difference, 0);
  assert.equal(latest.notes, 'Vegetables');
});

test('counting again keeps the earlier count', async () => {
  await count({ openingCash: 1000, countedCash: 900 });
  await count({ openingCash: 1000, countedCash: 1000 });
  const { cashCheck } = await history();
  assert.equal(cashCheck.latest.difference, 0);
  assert.equal(cashCheck.earlier.length, 1);
  assert.equal(cashCheck.earlier[0].difference, -100);
});

test('cash recorded after the count is pointed out, not reported as short', async () => {
  await count({ openingCash: 1000, countedCash: 1000 });
  await paid(250, 'CASH');
  const { latest, changedSince } = (await history()).cashCheck;
  assert.equal(latest.difference, 0);
  assert.equal(changedSince, 250);
});

test('the opening change is remembered from the last count', async () => {
  assert.equal((await history()).cashCheck.suggestedOpening, 0);
  await count({ date: shift(today, -1), openingCash: 1500, countedCash: 1500 });
  const { cashCheck } = await history();
  assert.equal(cashCheck.latest, null);
  assert.equal(cashCheck.suggestedOpening, 1500);
});

test('a day is only counted once it has started, with real amounts', async () => {
  assert.equal((await count({ date: shift(today, 1), openingCash: 0, countedCash: 0 })).status, 400);
  for (const bad of [
    { openingCash: 0 },
    { openingCash: -1, countedCash: 0 },
    { openingCash: 0, countedCash: 'abc' },
    { openingCash: 0, countedCash: 1e12 },
    { openingCash: 0, countedCash: 0, date: '2026-13-45' },
    { openingCash: 0, countedCash: 0, date: undefined },
  ]) {
    assert.equal((await count(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await history()).cashCheck.latest, null);
});

test('the statement downloads with and without a count', async () => {
  for (const step of [() => {}, () => count({ openingCash: 1000, countedCash: 990 })]) {
    await step();
    const res = await fetch(`${base}/history/export`, { headers: headers() });
    assert.equal(res.status, 200);
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  }
});
