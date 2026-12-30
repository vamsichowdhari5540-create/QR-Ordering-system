// A login for each staff member: adding, switching off and resetting passwords.
const { lite, applySchema } = require('./helpers/realDatabase');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const adminModel = require('../src/models/adminModel');
const { initSockets } = require('../src/sockets');

const PASSWORD = 'mango river 42 stone';
const NEW_PASSWORD = 'copper lamp 77 forest';
let hash;
let server;
let io;
let base;
let owner;
let visitor = 0;

before(async () => {
  await applySchema();
  hash = await bcrypt.hash(PASSWORD, 4);
  server = http.createServer(app);
  io = initSockets(server);
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  await io.close();
  await lite.close();
});
beforeEach(async () => {
  visitor += 1; // a new address each time, so rate limits don't carry over
  await lite.exec('TRUNCATE admins, orders, table_sessions RESTART IDENTITY CASCADE');
  await lite.query(
    `INSERT INTO admins (email, "passwordHash", name, role) VALUES ('owner@example.test', $1, 'Asha', 'OWNER')`,
    [hash]
  );
  owner = (await login('owner@example.test', PASSWORD)).body.token;
});

async function send(method, path, token, body) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': `203.0.113.${visitor}`,
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const login = (email, password) => send('POST', '/auth/login', null, { email, password });
const add = (fields = {}, token = owner) =>
  send('POST', '/admin/staff', token, {
    name: 'Ravi Kumar', loginName: 'ravi', role: 'SERVER', password: PASSWORD, ...fields,
  });
const setActive = (id, active) => send('POST', `/admin/staff/${id}/active`, owner, { active });
const resetPassword = (id, password) => send('POST', `/admin/staff/${id}/password`, owner, { password });
const canWork = async (token) => (await send('GET', '/admin/dashboard', token)).status;

test('the owner adds a floor server, who can log in and work', async () => {
  const added = await add();
  assert.equal(added.status, 201);
  const res = await login('ravi', PASSWORD);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.admin, { id: added.body.staff.id, email: 'ravi', name: 'Ravi Kumar', role: 'SERVER' });
  assert.equal(await canWork(res.body.token), 200);
});

test('capital letters and spaces around a login name do not matter', async () => {
  assert.equal((await add({ loginName: ' Ravi ' })).status, 201);
  assert.equal((await login('RAVI ', PASSWORD)).status, 200);
  assert.equal((await login('Owner@Example.test', PASSWORD)).status, 200);
});

test('the staff list shows everyone but never a password', async () => {
  await add();
  const res = await send('GET', '/admin/staff', owner);
  assert.deepEqual(res.body.staff.map((s) => [s.name, s.loginName, s.role, s.active]), [
    ['Asha', 'owner@example.test', 'OWNER', true],
    ['Ravi Kumar', 'ravi', 'SERVER', true],
  ]);
  assert.doesNotMatch(JSON.stringify(res.body), /password|\$2/i);
});

test('a login name can be used only once, even after it is switched off', async () => {
  const { body } = await add();
  assert.equal((await add({ name: 'Other' })).status, 409);
  await setActive(body.staff.id, false);
  const res = await add({ name: 'Other', loginName: 'RAVI' });
  assert.equal(res.status, 409);
  assert.match(res.body.error, /already/i);
});

for (const [what, fields] of [
  ['no name', { name: '  ' }],
  ['a login name with a space', { loginName: 'ravi kumar' }],
  ['a very short login name', { loginName: 'r' }],
  ['a second owner', { role: 'OWNER' }],
  ['an unknown role', { role: 'BOSS' }],
  ['a short password', { password: 'short1' }],
  ['an easy password', { password: 'password123' }],
  ['their login name in the password', { loginName: 'venkatesh', password: 'venkatesh 2026' }],
  ['no password', { password: undefined }],
]) {
  test(`${what} is refused`, async () => {
    const res = await add(fields);
    assert.equal(res.status, 400);
    assert.equal(typeof res.body.error, 'string');
    assert.notEqual(res.body.error, 'Invalid value');
    assert.equal((await adminModel.listStaff()).length, 1);
  });
}

test('switching someone off stops the phone they are already logged in on', async () => {
  const { body } = await add();
  const { token } = (await login('ravi', PASSWORD)).body;
  assert.equal(await canWork(token), 200);
  assert.equal((await setActive(body.staff.id, false)).status, 200);
  const res = await send('GET', '/admin/dashboard', token);
  assert.equal(res.status, 401);
  assert.match(res.body.error, /invalid/i, 'staff screens go to the login page on this word');
  assert.equal((await login('ravi', PASSWORD)).status, 401);
});

test('someone switched back on can log in again', async () => {
  const { body } = await add();
  await setActive(body.staff.id, false);
  await setActive(body.staff.id, true);
  assert.equal((await login('ravi', PASSWORD)).status, 200);
});

test('a new password works, and the old one and old logins stop', async () => {
  const { body } = await add();
  const { token } = (await login('ravi', PASSWORD)).body;
  assert.equal((await resetPassword(body.staff.id, NEW_PASSWORD)).status, 200);
  assert.equal(await canWork(token), 401);
  assert.equal((await login('ravi', PASSWORD)).status, 401);
  const again = await login('ravi', NEW_PASSWORD);
  assert.equal(await canWork(again.body.token), 200);
});

test('a weak new password is refused and changes nothing', async () => {
  const { body } = await add();
  assert.equal((await resetPassword(body.staff.id, 'short')).status, 400);
  assert.equal((await login('ravi', PASSWORD)).status, 200);
});

test('the owner login cannot be switched off or reset from the staff screen', async () => {
  assert.equal((await setActive(1, false)).status, 404);
  assert.equal((await resetPassword(1, NEW_PASSWORD)).status, 404);
  assert.equal((await login('owner@example.test', PASSWORD)).status, 200);
});

test('someone who does not exist is reported as not found', async () => {
  assert.equal((await setActive(999, false)).status, 404);
  assert.equal((await resetPassword(999, NEW_PASSWORD)).status, 404);
});

test('a login from before this update has to log in again', async () => {
  const old = jwt.sign({ sub: 1, email: 'owner@example.test', role: 'OWNER' }, process.env.JWT_SECRET);
  assert.equal(await canWork(old), 401);
});

test('the role comes from the database, not from the login', async () => {
  await add();
  const { token } = (await login('ravi', PASSWORD)).body;
  await lite.query(`UPDATE admins SET role = 'KITCHEN' WHERE email = 'ravi'`);
  assert.equal(await canWork(token), 403);
});

test('a database problem does not log staff out', async () => {
  const real = adminModel.findActiveById;
  const quiet = console.error;
  adminModel.findActiveById = async () => { throw new Error('connection lost'); };
  console.error = () => {};
  try {
    const res = await send('GET', '/admin/dashboard', owner);
    assert.equal(res.status, 500);
    assert.doesNotMatch(res.body.error, /unauthorized|invalid/i);
  } finally {
    adminModel.findActiveById = real;
    console.error = quiet;
  }
});

for (const [what, action] of [
  ['switched off', (id) => setActive(id, false)],
  ['given a new password', (id) => resetPassword(id, NEW_PASSWORD)],
]) {
  test(`live updates stop for someone ${what}, and only for them`, async () => {
    const { body } = await add();
    const cut = [];
    const real = io.of('/admin').in;
    io.of('/admin').in = (room) => ({ disconnectSockets: (close) => cut.push([room, close]) });
    try {
      await action(body.staff.id);
    } finally {
      io.of('/admin').in = real;
    }
    assert.deepEqual(cut, [[`staff:${body.staff.id}`, true]]);
  });
}

test('the day book shows which person took a payment', async () => {
  await add();
  const { token } = (await login('ravi', PASSWORD)).body;
  await lite.exec(`INSERT INTO customers (id, name, "mobileIndex", "mobileEncrypted") VALUES (1, 'Guest', 'i', 'e')
    ON CONFLICT DO NOTHING;
    INSERT INTO table_sessions (id, "tableId", status) VALUES ('s1', 5, 'OPEN');
    INSERT INTO orders (id, "sessionId", "tableId", "customerId", "customerName", status, subtotal, "cgstAmount",
      "sgstAmount", "taxTotal", "grandTotal") VALUES ('ORD-1', 's1', 5, 1, 'Guest', 'COMPLETED', 100, 0, 0, 0, 100)`);
  const paid = await send('POST', '/admin/sessions/s1/settle-guest', token, { customerId: 1, paymentMethod: 'CASH' });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.match(JSON.stringify((await send('GET', '/admin/history', owner)).body), /"settledByName":"Ravi Kumar"/);
});
