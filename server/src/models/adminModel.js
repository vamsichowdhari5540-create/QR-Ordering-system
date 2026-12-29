const pool = require('../config/db');

async function findByEmail(email) {
  const [rows] = await pool.query(
    'SELECT * FROM admins WHERE email = :email AND active = TRUE',
    { email }
  );
  return rows[0] || null;
}

async function createAdmin({ email, passwordHash, name, role }) {
  const [result] = await pool.query(
    'INSERT INTO admins (email, passwordHash, name, role) VALUES (:email, :passwordHash, :name, :role) RETURNING id',
    { email, passwordHash, name: name || null, role: role || 'OWNER' }
  );
  return result.insertId;
}

async function listLogins() {
  const [rows] = await pool.query('SELECT id, name, email FROM admins WHERE active = TRUE ORDER BY id');
  return rows;
}

async function roleHasLogin(role) {
  const [rows] = await pool.query('SELECT id FROM admins WHERE role = :role LIMIT 1', { role });
  return rows.length > 0;
}

async function updatePassword(id, passwordHash) {
  const [result] = await pool.query('UPDATE admins SET passwordHash = :passwordHash WHERE id = :id', {
    id,
    passwordHash,
  });
  return result.affectedRows;
}

module.exports = { findByEmail, createAdmin, listLogins, roleHasLogin, updatePassword };
