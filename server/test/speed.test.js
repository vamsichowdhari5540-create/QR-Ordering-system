// Each question to the database is a round trip, 60ms or more from the server.
// These hold the number down on the two paths every guest uses.
const { lite, applySchema } = require('./helpers/realDatabase');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const orderModel = require('../src/models/orderModel');
const menuModel = require('../src/models/menuModel');

const asked = [];
const realQuery = lite.query.bind(lite);
lite.query = (text, ...rest) => {
  asked.push(text);
  return realQuery(text, ...rest);
};

const dishes = [];
before(async () => {
  await applySchema();
  for (const name of ['Starters', 'Rice', 'Hidden']) {
    const categoryId = await menuModel.createCategory({ name });
    for (const n of [1, 2]) {
      dishes.push(
        await menuModel.createItem({
          categoryId,
          name: `${name} ${n}`,
          basePrice: 100.5,
          displayOrder: 3 - n,
          variants: n === 1 ? [{ name: 'Half' }, { name: 'Full', priceModifier: 50 }] : [],
          modifiers: n === 1 ? [{ name: 'Spice', type: 'RADIO', options: ['Mild', 'Hot'] }] : [],
        })
      );
    }
  }
  await realQuery("UPDATE categories SET active = FALSE WHERE name = 'Hidden'");
});
after(() => lite.close());
beforeEach(async () => {
  await lite.exec('TRUNCATE print_jobs, order_items, orders, table_sessions, customers, order_sequences CASCADE');
  asked.length = 0;
});

const place = (ids, mobile = '9700000001', tableId = 5) =>
  orderModel.createOrder({
    tableId,
    customer: { name: 'Asha', mobile },
    items: ids.map((itemId) => ({ itemId, quantity: 1 })),
  });
const plain = () => [dishes[1], dishes[3]];

test('the whole menu is read in one question', async () => {
  const menu = await menuModel.getFullMenuForCustomer();
  assert.equal(asked.length, 1);
  assert.deepEqual(menu.map((c) => c.name).sort(), ['Rice', 'Starters']);
  const starters = menu.find((c) => c.name === 'Starters');
  assert.deepEqual(starters.items.map((i) => i.name), ['Starters 2', 'Starters 1'], 'in display order');
  const [simple, sized] = starters.items;
  assert.equal(simple.basePrice, 100.5);
  assert.equal(simple.available, true);
  assert.deepEqual(simple.variants, []);
  assert.deepEqual(sized.variants.map((v) => v.priceModifier), [0, 50]);
  assert.deepEqual(sized.modifiers[0].options.map((o) => o.name), ['Mild', 'Hot']);
});

test('a sold out dish leaves the guest menu but stays on the owner’s', async () => {
  await menuModel.setItemAvailability(dishes[1], false);
  const names = (menu) => menu.flatMap((c) => c.items).map((i) => i.name);
  assert.ok(!names(await menuModel.getFullMenuForCustomer()).includes('Starters 2'));
  const all = await menuModel.getFullMenuForAdmin();
  assert.equal(all.flatMap((c) => c.items).find((i) => i.name === 'Starters 2').available, false);
  await menuModel.setItemAvailability(dishes[1], true);
});

test('a bigger order asks no more questions than a small one', async () => {
  await place(plain());
  const small = asked.length;
  asked.length = 0;
  await place([...plain(), ...plain(), ...plain(), ...plain()]);
  assert.equal(asked.length, small);
  assert.ok(small <= 13, `${small} questions`);
});

test('the order number is taken in the last step, so other orders do not wait', async () => {
  await place(plain());
  const step = asked.findIndex((sql) => /order_sequences/.test(sql));
  assert.match(asked[step + 1], /^COMMIT/);
});

test('order numbers count up, past 999 too', async () => {
  const first = await place(plain());
  assert.match(first.id, /^ORD-\d{4}-001$/);
  await realQuery('UPDATE order_sequences SET seq = 999');
  assert.match((await place(plain())).id, /-1000$/);
});

test('dishes stay in the order the guest chose them', async () => {
  const order = await place([dishes[3], dishes[1], dishes[3]]);
  assert.deepEqual(order.items.map((i) => i.itemId), [dishes[3], dishes[1], dishes[3]]);
});

test('a returning guest is one customer with their orders counted', async () => {
  await place(plain());
  await place(plain());
  const { rows } = await realQuery('SELECT "totalOrders" FROM customers');
  assert.deepEqual(rows, [{ totalOrders: 2 }]);
});
