process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
process.env.NODE_ENV = 'test';
process.env.RESTAURANT_NAME = 'Sri Test Bhavan';
process.env.RESTAURANT_ADDRESS = 'Main Rd, Nellore';
process.env.GSTIN = '37TESTGSTIN';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const menuModel = require('../src/models/menuModel');

menuModel.getFullMenuForCustomer = async () => [];
const app = require('../src/app');
const { renderReceipt } = require('../src/printing/receiptGenerator');
const { renderFinalBill } = require('../src/printing/finalBillGenerator');

const order = {
  id: 'ORD-1', tableId: 1, customerName: 'A', createdAt: new Date(), items: [],
  subtotal: 0, cgstAmount: 0, sgstAmount: 0, grandTotal: 0,
};

let server;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
});
after(() => server.close());

test("bills and receipts carry the restaurant's own name, address and GST number", () => {
  for (const text of [renderReceipt(order, 'x'), renderFinalBill({ tableId: 1 }, [order], 'x')]) {
    assert.match(text, /SRI TEST BHAVAN/);
    assert.match(text, /Main Rd, Nellore/);
    assert.match(text, /GSTIN: 37TESTGSTIN/);
    assert.doesNotMatch(text, /POLITICS/i);
  }
});

test("the menu tells the guest's screen which restaurant it is", async () => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/menu/full`);
  assert.deepEqual((await res.json()).restaurant, { name: 'Sri Test Bhavan' });
});

test('without its own name set, a restaurant is shown as Yem Kavali, only once', () => {
  const env = { ...process.env, TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHAT_ID: '1' };
  delete env.RESTAURANT_NAME;
  const script = `
    global.fetch = async (url, o) => { console.log(JSON.parse(o.body).text); return { ok: true }; };
    console.log(require('./src/config/restaurant').restaurant.name);
    require('./src/utils/alerts').alerts.report(new Error('x'), { action: 'a' });`;
  const run = spawnSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' });
  assert.match(run.stdout, /^Yem Kavali\n🔴 Yem Kavali\n/);
});

// Dish names in the seed menu are this restaurant's data, not the app's name.
test('no screen or printout has a restaurant name typed into it', () => {
  const allowed = new Set(['seed.js']);
  const files = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
      f.isDirectory() ? files(path.join(dir, f.name)) : [path.join(dir, f.name)]
    );
  const client = path.join(__dirname, '../../client');
  const checked = [...files(path.join(__dirname, '../src')), ...files(path.join(client, 'src')),
    path.join(client, 'index.html'), path.join(client, 'vite.config.js'), path.join(__dirname, '../scripts/table-codes.js'), path.join(__dirname, '../scripts/generate-ppt.js'),
    path.join(__dirname, '../../android-twa/twa-manifest.json'), path.join(__dirname, '../../android-twa/app/build.gradle'),
    path.join(__dirname, '../../android-twa/app/src/main/res/raw/web_app_manifest.json')];
  const found = checked.filter(
    (f) => /\.(js|jsx|html|css|sql|json|gradle)$/.test(f) && !allowed.has(path.basename(f)) && /vijay|food politics/i.test(fs.readFileSync(f, 'utf8'))
  );
  assert.deepEqual(found.map((f) => path.basename(f)), []);
});
