const pool = require('../config/db');

async function findTableByCode(code) {
  const [rows] = await pool.query('SELECT id FROM restaurant_tables WHERE code = :code', { code });
  return rows[0] || null;
}

module.exports = { findTableByCode };
