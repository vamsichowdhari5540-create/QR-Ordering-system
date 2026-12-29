const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const schema = fs.readFileSync(path.join(__dirname, '../src/db/schema.sql'), 'utf8');

// Supabase serves the public schema over its own API. Row security with no
// policies closes that door; this server connects as a role that bypasses it.
test('every table has row level security turned on', () => {
  const tables = [...schema.matchAll(/^CREATE TABLE IF NOT EXISTS (\w+) \(/gm)].map((m) => m[1]);
  const secured = [...schema.matchAll(/ALTER TABLE (\w+) ENABLE ROW LEVEL SECURITY/g)].map((m) => m[1]);
  assert.ok(tables.includes('restaurant_tables'));
  assert.deepEqual(secured.sort(), tables.sort());
});
