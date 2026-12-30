// Staff screens are told at once that something changed. The signal carries no
// details; each screen then fetches what its own login may see.
const { lite, applySchema } = require('./helpers/realDatabase');
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { io: connect } = require('socket.io-client');
const app = require('../src/app');
const { initSockets } = require('../src/sockets');
const { issueToken } = require('../src/utils/staffToken');

const CODE = 'a'.repeat(32);
const ROLES = ['OWNER', 'SERVER', 'KITCHEN'];
const token = (role) => issueToken({ id: ROLES.indexOf(role) + 1, passwordHash: 'x' });
let server;
let io;
let base;
let itemId;
let visitor = 0;
let open = [];

before(async () => {
  await applySchema();
  await lite.query('INSERT INTO restaurant_tables (id, code) VALUES (5, $1)', [CODE]);
  const { rows } = await lite.query("INSERT INTO categories (name) VALUES ('Starters') RETURNING id");
  itemId = (await lite.query(
    `INSERT INTO items ("categoryId", name, "basePrice") VALUES ($1, 'Gobi Chilli', 100) RETURNING id`, [rows[0].id]
  )).rows[0].id;
  server = http.createServer(app);
  io = initSockets(server);
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await io.close();
  await lite.close();
});
beforeEach(async () => {
  visitor += 1;
  await lite.exec('TRUNCATE admins, print_jobs, order_items, orders, table_sessions, customers CASCADE');
  for (const [i, role] of ROLES.entries()) {
    await lite.query('INSERT INTO admins (id, email, "passwordHash", role) VALUES ($1, $2, $3, $4)',
      [i + 1, role.toLowerCase(), 'x', role]);
  }
});
afterEach(() => {
  open.forEach((s) => s.close());
  open = [];
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A staff screen: resolves once connected, and records every message it gets.
async function screen(auth, namespace = '/admin') {
  const socket = connect(base + namespace, { auth, transports: ['websocket'], forceNew: true, reconnection: false });
  open.push(socket);
  const messages = [];
  socket.onAny((...args) => messages.push(args));
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return { socket, messages };
}
async function until(check) {
  for (let i = 0; i < 100 && !check(); i += 1) await pause(10);
  assert.ok(check(), 'nothing arrived within a second');
}
async function send(path, role, body = {}, method = 'POST') {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': `203.0.113.${visitor}`,
      ...(role && { Authorization: `Bearer ${token(role)}` }),
    },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const placeOrder = () =>
  send('/orders', null, {
    tableCode: CODE, customer: { name: 'Asha', mobile: '9700000001' }, items: [{ itemId, quantity: 1 }],
  });

for (const role of ROLES) {
  test(`a new order reaches the ${role} screen at once, with no details in the signal`, async () => {
    const { messages } = await screen({ token: token(role) });
    assert.equal((await placeOrder()).status, 201);
    await until(() => messages.length > 0);
    assert.deepEqual(messages, [['changed']]);
  });
}

test('calling the server, seeing the call, cooking, serving and settling all reach the floor', async () => {
  const { order } = (await placeOrder()).body;
  const { messages } = await screen({ token: token('SERVER') });
  const steps = [
    [`/tables/${CODE}/call-server`, null],
    [`/admin/sessions/${order.sessionId}/acknowledge-call`, 'SERVER'],
    [`/admin/kitchen/orders/${order.id}/ready`, 'KITCHEN'],
    [`/admin/orders/${order.id}/complete`, 'SERVER'],
    [`/admin/sessions/${order.sessionId}/close`, 'SERVER', { paymentMethod: 'CASH' }],
  ];
  for (const [i, [path, role, body]] of steps.entries()) {
    const res = await send(path, role, body);
    assert.equal(res.status, 200, `${path}: ${res.body.error}`);
    await until(() => messages.length === i + 1);
  }
});

test('looking at a screen, or an action that is refused, tells nobody', async () => {
  const { messages } = await screen({ token: token('OWNER') });
  assert.equal((await send('/admin/dashboard', 'SERVER', null, 'GET')).status, 200);
  assert.equal((await send('/admin/orders/NOPE/complete', 'SERVER')).status, 404);
  assert.equal((await send('/orders', null, {})).status, 400);
  await pause(100);
  assert.deepEqual(messages, []);
});

test('nobody can listen without a good login', async () => {
  await assert.rejects(screen({}), /Unauthorized/);
  await assert.rejects(screen({ token: 'made-up' }), /Unauthorized/);
  await lite.query('UPDATE admins SET active = FALSE WHERE id = 2');
  await assert.rejects(screen({ token: token('SERVER') }), /Unauthorized/);
});

test('a guest\'s phone does not get staff signals', async () => {
  const { messages } = await screen({}, '/customer');
  await placeOrder();
  await pause(100);
  assert.deepEqual(messages, []);
});

test('someone switched off is cut off, and other staff stay connected', async () => {
  const gone = await screen({ token: token('SERVER') });
  const stays = await screen({ token: token('KITCHEN') });
  await send('/admin/staff/2/active', 'OWNER', { active: false });
  await until(() => !gone.socket.connected);
  await placeOrder();
  await until(() => stays.messages.length > 0);
  assert.equal(stays.socket.connected, true);
});
