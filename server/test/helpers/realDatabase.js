// A real Postgres engine (PGlite) in memory, loaded with the real schema.
// Require this before anything that loads src/config/db. It has a single
// connection, so it can't show two transactions racing each other.
process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
process.env.MOBILE_INDEX_KEY = 'test-only-index-key';
process.env.ENCRYPTION_KEY = '0'.repeat(64);
process.env.NODE_ENV = 'test';

const fs = require('node:fs');
const path = require('node:path');
const pg = require('pg');
const { PGlite, types } = require('@electric-sql/pglite');

// The same number parsing src/config/db sets up for the real driver.
const lite = new PGlite({
  parsers: { [types.INT8]: (v) => parseInt(v, 10), [types.NUMERIC]: parseFloat },
});

async function query(text, values) {
  const result = await lite.query(text, values);
  return {
    rows: result.rows,
    fields: result.fields,
    command: text.trim().split(/\s/)[0].toUpperCase(),
    rowCount: result.affectedRows,
  };
}

pg.Pool = class {
  query(text, values) {
    return query(text, values);
  }
  on() {}
  async connect() {
    return { query, release() {} };
  }
};

const schema = fs.readFileSync(path.join(__dirname, '../../src/db/schema.sql'), 'utf8');

module.exports = { lite, applySchema: () => lite.exec(schema) };
