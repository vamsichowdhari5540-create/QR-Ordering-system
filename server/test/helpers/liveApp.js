// The real app on a real (in-memory) database, with one login per role.
const { lite, applySchema } = require('./realDatabase');
const app = require('../../src/app');
const { issueToken } = require('../../src/utils/staffToken');

const ROLES = ['OWNER', 'SERVER', 'KITCHEN'];
const CODE = 'a'.repeat(32);
let server;
let base;
let itemId;
let visitor = 0;

async function start() {
  await applySchema();
  for (const [i, role] of ROLES.entries()) {
    await lite.query('INSERT INTO admins (id, email, "passwordHash", role) VALUES ($1, $2, $3, $4)',
      [i + 1, role.toLowerCase(), 'x', role]);
  }
  const { rows } = await lite.query("INSERT INTO categories (name) VALUES ('Starters') RETURNING id");
  itemId = (await lite.query(
    `INSERT INTO items ("categoryId", name, "basePrice") VALUES ($1, 'Gobi Chilli', 100) RETURNING id`, [rows[0].id]
  )).rows[0].id;
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
}
async function stop() {
  server.close();
  await lite.close();
}
// Each test gets table 5 to itself and a new address, so limits don't carry over.
async function reset() {
  visitor += 1;
  await lite.exec('TRUNCATE print_jobs, order_items, orders, table_sessions, customers, restaurant_tables CASCADE');
  await lite.query('INSERT INTO restaurant_tables (id, code) VALUES (5, $1)', [CODE]);
}
async function send(method, path, role, body) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': `203.0.113.${visitor}`,
      ...(role && { Authorization: `Bearer ${issueToken({ id: ROLES.indexOf(role) + 1, passwordHash: 'x' })}` }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
async function order({ name = 'Asha', mobile = '9700000001', tableCode = CODE, specialNotes = '' } = {}) {
  const res = await send('POST', '/orders', null, {
    tableCode, customer: { name, mobile }, items: [{ itemId, quantity: 1, specialNotes }],
  });
  return res.body.order || res;
}
// Served, paid and the table closed.
async function visit(details) {
  const placed = await order(details);
  await send('POST', `/admin/orders/${placed.id}/complete`, 'SERVER');
  await send('POST', `/admin/sessions/${placed.sessionId}/close`, 'SERVER', { paymentMethod: 'CASH' });
  return placed;
}

module.exports = { lite, CODE, start, stop, reset, send, order, visit };
