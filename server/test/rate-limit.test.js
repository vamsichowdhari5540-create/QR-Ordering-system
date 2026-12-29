// The database is stubbed at the pool; the real app, limiters and routes run.
// Every test uses its own visitor addresses, because the limiters keep counts
// in memory for the life of the process.
process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
process.env.NODE_ENV = 'test';
process.env.RENDER = 'true';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const pool = require('../src/config/db');

const STAFF = {
  id: 1, email: 'staff@example.com', role: 'SERVER', passwordHash: bcrypt.hashSync('right-password', 4),
};

pool.query = async (sql, params = {}) => {
  if (/^\s*UPDATE/i.test(sql)) return [{ affectedRows: 1 }];
  if (/FROM table_sessions/i.test(sql)) {
    return [[{ id: 'sess_1_1', tableId: params.tableId, status: 'OPEN', idleMinutes: 1 }]];
  }
  if (/FROM orders/i.test(sql)) return [[]];
  if (/FROM admins/i.test(sql)) return [params.email === STAFF.email ? [STAFF] : []];
  throw new Error(`Unexpected query in test: ${sql}`);
};

const app = require('../src/app');
const TOKEN = 'x'.repeat(40);

let server;
let base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

// Render's shape: Cloudflare names the visitor, while the last
// X-Forwarded-For entry is whichever proxy happened to carry the request.
function from(visitor, proxy = '10.0.0.1') {
  return { 'CF-Connecting-IP': visitor, 'X-Forwarded-For': `${visitor}, ${proxy}` };
}
async function lookup(orderId, headers) {
  return (await fetch(`${base}/api/orders/${orderId}?token=${TOKEN}`, { headers })).status;
}
async function call(tableId, headers) {
  return (await fetch(`${base}/api/sessions/table/${tableId}/call-server`, { method: 'POST', headers })).status;
}
// An empty cart is refused with 400, but still counts as an attempt.
async function order(tableId, headers) {
  const res = await fetch(`${base}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ tableId, customer: { name: 'A', mobile: '9700000001' }, items: [] }),
  });
  return res.status;
}
async function login(headers, password) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(password ? { email: STAFF.email, password } : {}),
  });
  return res.status;
}
async function times(n, fn) {
  const out = [];
  while (out.length < n) {
    const size = Math.min(50, n - out.length);
    out.push(...(await Promise.all(Array.from({ length: size }, (_, i) => fn(out.length + i)))));
  }
  return out;
}

test('customers on one WiFi tracking different orders do not block each other', async () => {
  const wifi = from('203.0.113.1');
  assert.equal((await times(150, () => lookup('ORD-A', wifi))).includes(429), false);
  assert.equal(await lookup('ORD-B', wifi), 404);
});

test('polling one order too fast is still limited', async () => {
  const wifi = from('203.0.113.2');
  await times(150, () => lookup('ORD-A', wifi));
  assert.equal(await lookup('ORD-A', wifi), 429);
});

test('one visitor sweeping through many order ids is stopped', async () => {
  const wifi = from('203.0.113.3');
  await times(6000, (i) => lookup(`ORD-${i}`, wifi));
  assert.equal(await lookup('ORD-NEW', wifi), 429);
});

test('one table using up its call-server limit does not block another table', async () => {
  const wifi = from('203.0.113.4');
  assert.deepEqual(await times(3, () => call(1, wifi)), [200, 200, 200]);
  assert.equal(await call(1, wifi), 429);
  assert.equal(await call(2, wifi), 200);
});

test('writing a table number differently does not reset its limit', async () => {
  const wifi = from('203.0.113.5');
  await times(3, () => call('3', wifi));
  assert.equal(await call('03', wifi), 429);
});

test('one visitor cannot call the server from every table forever', async () => {
  const wifi = from('203.0.113.6');
  await times(45, (i) => call(1 + (i % 15), wifi));
  assert.equal(await call(16, wifi), 429);
});

test('one table using up its order limit does not block another table', async () => {
  const wifi = from('203.0.113.7');
  assert.equal((await times(20, () => order(1, wifi))).includes(429), false);
  assert.equal(await order(1, wifi), 429);
  assert.equal(await order(2, wifi), 400);
});

test('one visitor cannot flood orders by changing the table number', async () => {
  const wifi = from('203.0.113.8');
  await times(150, (i) => order(1 + (i % 15), wifi));
  assert.equal(await order(16, wifi), 429);
});

test('successful staff logins do not use up the login limit', async () => {
  const wifi = from('203.0.113.13');
  for (let i = 0; i < 8; i += 1) assert.equal(await login(wifi, 'right-password'), 200);
});

test('five wrong passwords lock the login, even with successes in between', async () => {
  const wifi = from('203.0.113.14');
  for (let i = 0; i < 5; i += 1) {
    assert.equal(await login(wifi, 'wrong-password'), 401);
    if (i < 4) assert.equal(await login(wifi, 'right-password'), 200);
  }
  assert.equal(await login(wifi, 'right-password'), 429);
});

test('visitors who share a Render proxy do not share a login limit', async () => {
  await times(5, () => login(from('203.0.113.9', '10.0.0.9')));
  assert.equal(await login(from('203.0.113.9', '10.0.0.9')), 429);
  assert.equal(await login(from('203.0.113.10', '10.0.0.9')), 400);
});

test('one visitor arriving through different proxies keeps one login limit', async () => {
  await times(5, (i) => login(from('203.0.113.11', `10.0.1.${i}`)));
  assert.equal(await login(from('203.0.113.11', '10.0.1.99')), 429);
});

test('rotating addresses inside one IPv6 network does not reset the login limit', async () => {
  await times(5, (i) => login(from(`2001:db8:1:2::${i + 1}`, `10.0.2.${i}`)));
  assert.equal(await login(from('2001:db8:1:2:ffff::9', '10.0.2.99')), 429);
  assert.equal(await login(from('2001:db8:1:3::1', '10.0.2.98')), 400);
});

test('away from Render, a visitor cannot pick their address with a header', async () => {
  delete process.env.RENDER;
  try {
    const forged = (i) => ({ 'CF-Connecting-IP': `198.51.100.${i}`, 'X-Forwarded-For': '203.0.113.12' });
    await times(5, (i) => login(forged(i)));
    assert.equal(await login(forged(99)), 429);
  } finally {
    process.env.RENDER = 'true';
  }
});
