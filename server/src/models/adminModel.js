const pool = require('../config/db');

// The `email` column holds whatever the person types to log in: an email, or a
// short login name such as "ravi". Always lower case.
async function findByEmail(email) {
  const [rows] = await pool.query(
    'SELECT * FROM admins WHERE email = :email AND active = TRUE',
    { email }
  );
  return rows[0] || null;
}

async function findActiveById(id) {
  const [rows] = await pool.query(
    'SELECT id, role, passwordHash FROM admins WHERE id = :id AND active = TRUE',
    { id }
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

// Everyone for the owner's staff screen, with people switched off last.
async function listStaff() {
  const [rows] = await pool.query(
    `SELECT id, name, email AS "loginName", role, COALESCE(active, FALSE) AS active
     FROM admins ORDER BY active DESC, id`
  );
  return rows;
}

// Anyone but the owner.
async function findStaff(id) {
  const [rows] = await pool.query(
    `SELECT id, email AS "loginName" FROM admins WHERE id = :id AND role <> 'OWNER'`,
    { id }
  );
  return rows[0] || null;
}

async function setStaffActive(id, active) {
  const [result] = await pool.query(
    `UPDATE admins SET active = :active WHERE id = :id AND role <> 'OWNER'`,
    { id, active }
  );
  return result.affectedRows;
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

module.exports = {
  findByEmail,
  findActiveById,
  createAdmin,
  listLogins,
  listStaff,
  findStaff,
  setStaffActive,
  roleHasLogin,
  updatePassword,
};
