process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
process.env.NODE_ENV = 'test';

const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/config/db');

const working = async () => [[{ ok: 1 }]];
let database = working;
let queries = 0;
pool.query = (...args) => {
  queries += 1;
  return database(...args);
};

const app = require('../src/app');

let server;
let base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
afterEach(() => {
  database = working;
  queries = 0;
});

test('the database health check passes when the database answers', async () => {
  const res = await fetch(`${base}/api/health/db`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true, database: 'ok' });
});

test('the database health check fails, without details, when the database is down', async () => {
  database = async () => {
    throw new Error('tenant/user postgres.secretref not found');
  };
  const res = await fetch(`${base}/api/health/db`);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { success: false, database: 'unavailable' });
});

test('the database health check gives up on a database that never answers', async () => {
  let release;
  database = () => new Promise((resolve) => { release = resolve; });
  const res = await fetch(`${base}/api/health/db`, { signal: AbortSignal.timeout(8000) });
  assert.equal(res.status, 503);
  release([[]]);
});

test('many health checks at once use a single database query', async () => {
  database = () => new Promise((resolve) => setTimeout(() => resolve([[]]), 200));
  await Promise.all(Array.from({ length: 20 }, () => fetch(`${base}/api/health/db`)));
  assert.equal(queries, 1);
});

test('the basic health check stays up when the database is down', async () => {
  database = async () => {
    throw new Error('down');
  };
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
});
