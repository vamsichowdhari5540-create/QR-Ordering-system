process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
process.env.NODE_ENV = 'test';
process.env.TELEGRAM_BOT_TOKEN = '123:secret-token';
process.env.TELEGRAM_CHAT_ID = '42';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const jwt = require('jsonwebtoken');

// Stands in for Telegram; every other address is reached as normal.
const realFetch = global.fetch;
let sent = [];
let telegram;
global.fetch = async (url, options) => {
  if (!String(url).startsWith('https://api.telegram.org/')) return realFetch(url, options);
  sent.push({ url: String(url), ...JSON.parse(options.body) });
  return telegram();
};

const pool = require('../src/config/db');
const { createAlerts } = require('../src/utils/alerts');
const app = require('../src/app');

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alertsWith = (options) => createAlerts({ token: 'T', chatId: '1', retryMs: 1, ...options });

let server;
let base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  sent = [];
  telegram = async () => ({ ok: true, status: 200 });
});

test('a server error sends one alert without any customer details', async () => {
  pool.query = async () => {
    const err = new Error('duplicate key: (Ravi Kumar, 9876543210)');
    err.code = '23505';
    err.detail = 'Key (name)=(Ravi Kumar) already exists.';
    throw err;
  };
  const res = await realFetch(`${base}/api/menu/full?name=Ravi&mobile=9876543210`);
  assert.equal(res.status, 500);
  await pause(20);

  assert.equal(sent.length, 1);
  assert.equal(sent[0].chat_id, '42');
  assert.match(sent[0].text, /GET \/api\/menu\/full/);
  assert.match(sent[0].text, /23505/);
  assert.doesNotMatch(sent[0].text, /Ravi|9876543210|secret-token/);
});

test("a visitor's bad request is not an alert", async () => {
  const res = await realFetch(`${base}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{broken',
  });
  assert.equal(res.status, 400);
  await pause(20);
  assert.equal(sent.length, 0);
});

test('repeats are counted and sent as one summary', async () => {
  const alerts = alertsWith({ windowMs: 60 });
  const err = new TypeError('x');
  for (let i = 0; i < 5; i += 1) alerts.report(err, { action: 'GET /api/menu/full' });
  await pause(20);
  assert.equal(sent.length, 1);
  await pause(80);
  assert.equal(sent.length, 2);
  assert.match(sent[1].text, /4 more times/);
  await pause(150);
  assert.equal(sent.length, 2, 'nothing more once it stops');
});

test('a database outage is one alert, whichever pages fail', async () => {
  const alerts = alertsWith(); // the usual window, so no summary lands in a later test
  const refused = Object.assign(new Error('connect'), { code: 'ECONNREFUSED' });
  alerts.report(refused, { action: 'GET /api/menu/full' });
  alerts.report(new Error('Connection terminated unexpectedly'), { action: 'POST /api/orders' });
  alerts.report(new Error('no answer in 5000ms'), { action: 'Database health check' });
  alerts.report(new Error('timeout exceeded when trying to connect'), { action: 'GET /api/admin/tables' });
  await pause(20);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /database/i);
});

test('a failed send is tried once more and never throws or logs the token', async (t) => {
  const logged = [];
  t.mock.method(console, 'error', (...args) => logged.push(args.join(' ')));
  telegram = async () => {
    throw new Error('failed https://api.telegram.org/botSECRET/sendMessage');
  };
  await alertsWith({ token: 'SECRET' }).report(new Error('x'), { action: 'a' });
  assert.equal(sent.length, 2);
  assert.ok(logged.length > 0);
  assert.doesNotMatch(logged.join(' '), /SECRET/);
});

test('without Telegram settings nothing is sent', async () => {
  await createAlerts({}).report(new Error('x'), { action: 'a' });
  assert.equal(sent.length, 0);
});

test('a crash sends an alert, then still stops the server', () => {
  const script = `
    global.fetch = async (url, o) => { console.log('SENT ' + JSON.parse(o.body).text); return { ok: true }; };
    const { createAlerts, alertOnCrash } = require('./src/utils/alerts');
    alertOnCrash(createAlerts({ token: 'T', chatId: '1' }));
    setTimeout(() => { throw new Error('boom 9876543210'); }, 1);
    setTimeout(() => console.log('STILL RUNNING'), 3000);`;
  const run = spawnSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /SENT .*stopped/s);
  assert.doesNotMatch(run.stdout, /STILL RUNNING|9876543210/);
  assert.match(run.stderr, /boom/, 'the full error stays in the logs');
});

async function sendTestAlert() {
  const token = jwt.sign({ sub: 1, email: 'owner@example.test', role: 'OWNER' }, process.env.JWT_SECRET);
  const res = await realFetch(`${base}/api/admin/alerts/test`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: res.status, body: await res.json() };
}

test('the owner can send a test alert, every time they ask', async () => {
  for (let i = 0; i < 2; i += 1) {
    const { status, body } = await sendTestAlert();
    assert.equal(status, 200);
    assert.equal(body.success, true);
  }
  assert.equal(sent.length, 2);
  assert.equal(sent[0].chat_id, '42');
  assert.match(sent[0].text, /test/i);
});

for (const [name, answer, expected] of [
  ['a wrong token', async () => ({ ok: false, status: 401 }), /TELEGRAM_BOT_TOKEN/],
  ['a badly pasted token', async () => ({ ok: false, status: 404 }), /TELEGRAM_BOT_TOKEN/],
  ['a wrong chat', async () => ({ ok: false, status: 400 }), /TELEGRAM_CHAT_ID/],
  ['a blocked bot', async () => ({ ok: false, status: 403 }), /Start/],
  ['no connection', async () => { throw new TypeError('failed at bot123:secret-token'); }, /reach Telegram/],
]) {
  test(`a test alert that fails because of ${name} says what to fix`, async () => {
    telegram = answer;
    const { status, body } = await sendTestAlert();
    assert.equal(status, 502);
    assert.match(body.error, expected);
    assert.doesNotMatch(body.error, /secret-token/);
  });
}

test('a test alert that fails the first time is tried again', async () => {
  let tries = 0;
  telegram = async () => {
    tries += 1;
    if (tries === 1) throw new TypeError('fetch failed');
    return { ok: true, status: 200 };
  };
  assert.equal(await alertsWith({}).sendTest(), null);
  assert.equal(sent.length, 2);
});

test('a slow answer from Telegram is waited for', async () => {
  const limits = [];
  const realTimeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => {
    limits.push(ms);
    return realTimeout.call(AbortSignal, ms);
  };
  try {
    await alertsWith({}).sendTest();
    await alertsWith({}).crashed(new Error('x'));
  } finally {
    AbortSignal.timeout = realTimeout;
  }
  assert.ok(limits[0] >= 15000);
  assert.ok(limits[1] <= 5000, 'a crash must not hold up the restart');
});

test('a test alert without the settings says which are missing', async () => {
  const problem = await createAlerts({ token: '', chatId: '1' }).sendTest();
  assert.match(problem, /TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID/);
  assert.equal(sent.length, 0);
});
