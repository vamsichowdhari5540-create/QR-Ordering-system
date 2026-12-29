const { lite, applySchema } = require('./helpers/realDatabase');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const orderModel = require('../src/models/orderModel');
const menuModel = require('../src/models/menuModel');

let categoryId;
let plain;
let biryani;
let sizes;

before(async () => {
  await applySchema();
  categoryId = await menuModel.createCategory({ name: 'Biryani' });
  plain = await menuModel.createItem({ categoryId, name: 'Raita', basePrice: 40 });
  biryani = await menuModel.createItem({
    categoryId,
    name: 'Biryani',
    basePrice: 200,
    variants: [{ name: 'Half' }, { name: 'Full', priceModifier: 100 }],
    modifiers: [
      { name: 'Spice', type: 'RADIO', options: ['Mild', 'Hot'] },
      { name: 'Extras', type: 'CHECKBOX', options: ['Egg', 'Cheese'] },
    ],
  });
  await lite.exec(`UPDATE modifier_options SET "priceModifier" = 15 WHERE name = 'Egg';
                   UPDATE modifier_options SET "priceModifier" = 30 WHERE name = 'Cheese'`);
  const { rows } = await lite.query('SELECT id, name FROM item_variants');
  sizes = Object.fromEntries(rows.map((v) => [v.name, v.id]));
});
after(() => lite.close());
beforeEach(() => lite.exec('TRUNCATE print_jobs, order_items, orders, table_sessions, customers CASCADE'));

const order = (line) =>
  orderModel.createOrder({
    tableId: 5,
    customer: { name: 'Asha', mobile: '9700000001' },
    items: [{ quantity: 1, ...line }],
  });
const refused = (line, message) =>
  assert.rejects(order(line), (err) => err.status === 400 && message.test(err.message));

test('paid extras are added to the bill', async () => {
  const placed = await order({
    itemId: biryani, variantId: sizes.Full, modifiers: ['Hot', 'Egg', 'Cheese'], quantity: 2,
  });
  assert.equal(Number(placed.subtotal), (200 + 100 + 15 + 30) * 2);
  assert.equal(Number(placed.items[0].itemPrice), 345);
  assert.deepEqual(placed.items[0].selectedModifiers, ['Hot', 'Egg', 'Cheese']);
});

test('repeating an extra does not charge or print it twice', async () => {
  const placed = await order({ itemId: biryani, variantId: sizes.Half, modifiers: ['Egg', 'Egg'] });
  assert.equal(Number(placed.subtotal), 215);
  assert.deepEqual(placed.items[0].selectedModifiers, ['Egg']);
});

test('options that are not on the menu are refused', async () => {
  await refused({ itemId: biryani, variantId: sizes.Half, modifiers: ['Free dessert'] }, /option/i);
  await refused({ itemId: plain, modifiers: ['Egg'] }, /option/i);
  await refused({ itemId: biryani, variantId: sizes.Half, modifiers: [{ name: 'Egg' }] }, /option/i);
});

test('only one choice is allowed where the menu says choose one', async () => {
  await refused({ itemId: biryani, variantId: sizes.Half, modifiers: ['Mild', 'Hot'] }, /one.*Spice/i);
});

test('a dish sold in sizes needs a size', async () => {
  await refused({ itemId: biryani }, /size|choose/i);
});

test('a dish removed from the menu cannot be ordered', async () => {
  const gone = await menuModel.createItem({ categoryId, name: 'Old dish', basePrice: 10 });
  await menuModel.updateItem(gone, { active: false });
  await refused({ itemId: gone }, /no longer/i);

  const closed = await menuModel.createCategory({ name: 'Closed' });
  const hidden = await menuModel.createItem({ categoryId: closed, name: 'Hidden dish', basePrice: 10 });
  await menuModel.updateCategory(closed, { active: false });
  await refused({ itemId: hidden }, /no longer/i);
});

test('a plain dish needs nothing extra', async () => {
  assert.equal(Number((await order({ itemId: plain })).subtotal), 40);
});
