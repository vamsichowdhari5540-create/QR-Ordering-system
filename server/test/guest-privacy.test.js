// Guest names and numbers are removed 90 days after their last visit, or when
// the owner is asked to. Bills and totals stay.
const { lite, start, stop, reset, send, order, visit } = require('./helpers/liveApp');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { removeOldGuests } = require('../src/models/guestModel');

before(start);
after(stop);
beforeEach(reset);

// The table's trigger sets lastOrderAt on every update, so it is off for this.
async function lastVisit(days) {
  await lite.exec(`ALTER TABLE customers DISABLE TRIGGER trg_customers_last_order;
    UPDATE customers SET "lastOrderAt" = NOW() - INTERVAL '${days} days';
    ALTER TABLE customers ENABLE TRIGGER trg_customers_last_order`);
}
const everything = async () => {
  const out = {};
  for (const t of ['customers', 'orders', 'order_items', 'print_jobs']) out[t] = (await lite.query(`SELECT * FROM ${t}`)).rows;
  return out;
};
const find = (mobile, role = 'OWNER') => send('POST', '/admin/guests/find', role, { mobile });
const remove = (mobile) => send('POST', '/admin/guests/remove', 'OWNER', { mobile });

test('after 90 days nothing personal is left, and the money is unchanged', async () => {
  await visit({ name: 'Lakshmi', mobile: '9700000001', specialNotes: 'for Lakshmi, no nuts' });
  const mobileEncrypted = (await everything()).customers[0].mobileEncrypted;
  assert.match(JSON.stringify(await everything()), /9700000001/, 'the saved bill holds the number');
  const before = (await send('GET', '/admin/history', 'OWNER')).body;

  await lastVisit(91);
  assert.equal(await removeOldGuests(), 1);

  const left = JSON.stringify(await everything());
  assert.doesNotMatch(left, /Lakshmi|9700000001/);
  assert.ok(!left.includes(mobileEncrypted));
  const after = (await send('GET', '/admin/history', 'OWNER')).body;
  assert.deepEqual(after.summary, before.summary);
  assert.equal(after.visits[0].guest, 'Guest');
  assert.equal(await removeOldGuests(), 0, 'and it is only done once');
});

test('a guest who came within 90 days is kept', async () => {
  await visit({ name: 'Lakshmi' });
  await lastVisit(89);
  assert.equal(await removeOldGuests(), 0);
  assert.equal((await find('9700000001')).body.guests[0].name, 'Lakshmi');
});

test('a guest still at an open table is never removed', async () => {
  await order({ name: 'Lakshmi' });
  await lastVisit(200);
  assert.equal(await removeOldGuests(), 0);
  const res = await remove('9700000001');
  assert.equal(res.status, 409);
  assert.match(res.body.error, /table/i);
  assert.match(JSON.stringify(await everything()), /Lakshmi/);
});

test('a removed guest who comes back starts fresh', async () => {
  await visit({ name: 'Lakshmi' });
  await lastVisit(91);
  await removeOldGuests();
  await visit({ name: 'Lakshmi' });
  const { guests } = (await find('9700000001')).body;
  assert.deepEqual(guests.map((g) => [g.name, g.orders]), [['Lakshmi', 1]]);
});

test('two guests removed together do not clash, and separate bills stay separate', async () => {
  await visit({ name: 'Lakshmi', mobile: '9700000001' });
  await visit({ name: 'Ravi', mobile: '9700000002' });
  await lastVisit(91);
  assert.equal(await removeOldGuests(), 2);
  const { orders } = await everything();
  assert.notEqual(orders[0].customerId, orders[1].customerId);
});

test('a receipt for a removed guest still prints, without a number', async () => {
  const { id } = await visit({ name: 'Lakshmi' });
  await lastVisit(91);
  await removeOldGuests();
  const res = await send('POST', `/admin/print/receipt/${id}`, 'OWNER');
  assert.equal(res.status, 200);
  assert.equal(res.body.job.payload.customerMobile, 'N/A');
});

for (const [saved, typed] of [
  ['9700000001', '97000 00001'],
  ['+919700000001', '9700000001'],
  ['919700000001', '09700000001'],
  ['9700000001', '+91 97000-00001'],
]) {
  test(`the owner can find ${saved} by typing "${typed}"`, async () => {
    await visit({ name: 'Lakshmi', mobile: saved });
    const res = await find(typed);
    assert.equal(res.status, 200);
    assert.equal(res.body.guests[0]?.name, 'Lakshmi');
    assert.equal(res.body.guests[0].orders, 1);
    assert.ok(res.body.guests[0].lastVisit);
  });
}

test('a foreign number does not match an Indian one with the same ending', async () => {
  await visit({ name: 'Lakshmi', mobile: '9700000001' });
  assert.deepEqual((await find('+44 9700000001')).body.guests, []);
});

test('the owner removes one guest on request, and only that guest', async () => {
  await visit({ name: 'Lakshmi', mobile: '9700000001' });
  await visit({ name: 'Ravi', mobile: '9700000002' });
  assert.equal((await remove('9700000001')).status, 200);
  const left = JSON.stringify(await everything());
  assert.doesNotMatch(left, /Lakshmi|9700000001/);
  assert.match(left, /Ravi/);
  assert.equal((await remove('9700000001')).status, 404);
});

test('a number that is not a phone number is refused', async () => {
  assert.equal((await find('hello')).status, 400);
  assert.equal((await remove('')).status, 400);
});

test('the menu tells guests how long details are kept', async () => {
  assert.equal((await send('GET', '/menu/full')).body.restaurant.guestDetailsDays, 90);
});
