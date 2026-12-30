// The owner adds and removes tables. Each has its own secret QR code.
const { lite, CODE, start, stop, reset, send, order, visit } = require('./helpers/liveApp');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

before(start);
after(stop);
beforeEach(reset);

const add = (number) => send('POST', '/admin/tables', 'OWNER', { number });
const remove = (number) => send('POST', `/admin/tables/${number}/remove`, 'OWNER');
const list = async () => (await send('GET', '/admin/tables', 'OWNER')).body.tables;
const floor = async (role = 'SERVER') => (await send('GET', '/admin/dashboard', role)).body;

test('a new table shows on the floor and takes orders with its own code', async () => {
  assert.equal((await add(16)).status, 201);
  const table = (await list()).find((t) => t.id === 16);
  assert.match(table.code, /^[0-9a-f]{32}$/);
  assert.notEqual(table.code, CODE);
  assert.deepEqual((await floor()).tables, [5, 16]);
  assert.equal((await order({ tableCode: table.code })).tableId, 16);
});

test('floor staff see table numbers but not the secret codes', async () => {
  assert.ok(!JSON.stringify(await floor()).includes(CODE));
});

test('a table number can be used only once', async () => {
  const res = await add(5);
  assert.equal(res.status, 409);
  assert.match(res.body.error, /already/i);
  assert.equal((await list())[0].code, CODE, 'its printed QR still works');
});

for (const number of [0, -1, 1000, 2.5, 'A1', null]) {
  test(`${JSON.stringify(number)} is refused as a table number`, async () => {
    const res = await add(number);
    assert.equal(res.status, 400);
    assert.notEqual(res.body.error, 'Invalid value');
  });
}

test('removing a table stops its QR code and keeps its past sales', async () => {
  await visit();
  const before = (await send('GET', '/admin/history', 'OWNER')).body.summary;
  assert.equal((await remove(5)).status, 200);
  assert.deepEqual(await list(), []);
  assert.equal((await send('GET', `/tables/${CODE}`)).status, 404);
  assert.deepEqual((await send('GET', '/admin/history', 'OWNER')).body.summary, before);
});

test('a table added again gets a different code', async () => {
  await remove(5);
  await add(5);
  assert.notEqual((await list())[0].code, CODE);
});

test('a table with guests cannot be removed', async () => {
  await order();
  const res = await remove(5);
  assert.equal(res.status, 409);
  assert.equal((await list()).length, 1);
});

test('a table that does not exist cannot be removed', async () => {
  assert.equal((await remove(77)).status, 404);
});

test('an open bill stays on the floor even if its table is gone', async () => {
  await order();
  await lite.exec('DELETE FROM restaurant_tables');
  assert.deepEqual((await floor()).tables, [5]);
});
