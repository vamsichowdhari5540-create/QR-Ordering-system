const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { X509Certificate } = require('node:crypto');
const { databaseSsl } = require('../src/config/databaseSsl');

afterEach(() => delete process.env.DB_SSL);

test('the database connection refuses certificates it cannot verify', () => {
  assert.equal(databaseSsl().rejectUnauthorized, true);
});

test('the only authority trusted for the database is the Supabase root', () => {
  const ca = new X509Certificate(databaseSsl().ca);
  assert.match(ca.subject, /CN=Supabase Root 2021 CA/);
  assert.equal(ca.ca, true);
});

test('DB_SSL=false turns TLS off for a local Postgres', () => {
  process.env.DB_SSL = 'false';
  assert.equal(databaseSsl(), undefined);
});
