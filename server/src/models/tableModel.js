const pool = require('../config/db');

async function findTableByCode(code) {
  const [rows] = await pool.query('SELECT id FROM restaurant_tables WHERE code = :code', { code });
  return rows[0] || null;
}

async function listTables() {
  const [rows] = await pool.query('SELECT id, code FROM restaurant_tables ORDER BY id');
  return rows;
}

// The numbers to show on the floor. A table with an open bill is always
// included, so its bill can be settled even if the table was just removed.
async function floorTables() {
  const [rows] = await pool.query(
    `SELECT id FROM restaurant_tables
     UNION SELECT tableId FROM table_sessions WHERE status = 'OPEN' ORDER BY id`
  );
  return rows.map((r) => r.id);
}

async function tableExists(id) {
  const [rows] = await pool.query('SELECT id FROM restaurant_tables WHERE id = :id', { id });
  return rows.length > 0;
}

// The database gives each new table its own random code.
async function addTable(id) {
  const [result] = await pool.query(
    'INSERT INTO restaurant_tables (id) VALUES (:id) ON CONFLICT (id) DO NOTHING RETURNING id',
    { id }
  );
  return result.affectedRows > 0;
}

// Past orders keep the table number; only the table and its code go.
async function removeTable(id) {
  const [result] = await pool.query(
    `DELETE FROM restaurant_tables WHERE id = :id
       AND NOT EXISTS (SELECT 1 FROM table_sessions WHERE tableId = :id AND status = 'OPEN')`,
    { id }
  );
  return result.affectedRows > 0;
}

module.exports = { findTableByCode, listTables, floorTables, tableExists, addTable, removeTable };
