const pool = require('../config/db');
const { newSessionId } = require('../utils/ids');

const IDLE_TIMEOUT_MINUTES = 90;

async function getOpenSessionForTable(tableId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT * FROM table_sessions WHERE tableId = :tableId AND status = 'OPEN'`,
    { tableId }
  );
  return rows[0] || null;
}

// Frees a table that was left idle, but never one that still owes money: that
// stays open until staff settle it. Idle time is measured by the database's own
// clock, so a disagreement with the app server's clock can't matter.
async function closeIfAbandoned(tableId, conn) {
  await conn.query(
    `UPDATE table_sessions SET status = 'CLOSED', closedAt = NOW()
     WHERE tableId = :tableId AND status = 'OPEN'
       AND lastActivityAt < NOW() - make_interval(mins => :minutes::int)
       AND NOT EXISTS (
         SELECT 1 FROM orders
         WHERE orders.sessionId = table_sessions.id
           AND orders.status <> 'CANCELLED' AND orders.paidAt IS NULL
       )`,
    { tableId, minutes: IDLE_TIMEOUT_MINUTES }
  );
}

// The table's open session, created if there isn't one, and locked until the
// caller's transaction ends. Settling and closing take the same lock, so an
// order can't land on a table at the moment its bill is being closed.
async function lockOrOpenSessionForTable(tableId, conn) {
  await closeIfAbandoned(tableId, conn);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await conn.query(
      `INSERT INTO table_sessions (id, tableId, status) VALUES (:id, :tableId, 'OPEN')
       ON CONFLICT (tableId) WHERE status = 'OPEN' DO NOTHING`,
      { id: newSessionId(tableId), tableId }
    );
    const [rows] = await conn.query(
      `SELECT * FROM table_sessions WHERE tableId = :tableId AND status = 'OPEN' FOR UPDATE`,
      { tableId }
    );
    // Empty only if staff closed it while this was waiting for the lock.
    if (rows[0]) return rows[0];
  }
  throw new Error(`Could not open a session for table ${tableId}`);
}

async function getSessionById(sessionId, conn = pool) {
  const [rows] = await conn.query('SELECT * FROM table_sessions WHERE id = :sessionId', {
    sessionId,
  });
  return rows[0] || null;
}

async function touchSession(sessionId, conn = pool) {
  await conn.query('UPDATE table_sessions SET lastActivityAt = NOW() WHERE id = :sessionId', {
    sessionId,
  });
}

async function addToSessionTotals(sessionId, { amount, tax }, conn = pool) {
  await conn.query(
    `UPDATE table_sessions
     SET totalAmount = totalAmount + :amount, totalTax = totalTax + :tax
     WHERE id = :sessionId`,
    { sessionId, amount, tax }
  );
}

async function getOrdersForSession(sessionId, conn = pool) {
  const [rows] = await conn.query(
    'SELECT * FROM orders WHERE sessionId = :sessionId ORDER BY createdAt',
    { sessionId }
  );
  return rows;
}

// Locks the session row so settle/close can't race with itself — two
// near-simultaneous taps (two staff members, or a double-tap) on the same
// table would otherwise both pass the "anything still unpaid?" check before
// either write lands, generating a duplicate final-bill print job.
async function lockSessionForUpdate(sessionId, conn) {
  const [rows] = await conn.query('SELECT * FROM table_sessions WHERE id = :sessionId FOR UPDATE', {
    sessionId,
  });
  return rows[0] || null;
}

async function closeSession(sessionId, notes, conn = pool) {
  await conn.query(
    `UPDATE table_sessions SET status = 'CLOSED', closedAt = NOW(), notes = :notes WHERE id = :sessionId`,
    { sessionId, notes: notes || null }
  );
  return getSessionById(sessionId, conn);
}

async function getActiveSessions() {
  const [rows] = await pool.query(
    `SELECT * FROM table_sessions WHERE status = 'OPEN' ORDER BY openedAt`
  );
  return rows;
}

// A guest tapping "Call server" implies an occupied table — reuses the same
// lazy session-creation the first order would, so calling before ordering
// still shows the table as occupied on the floor.
async function requestServerCall(tableId) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const session = await lockOrOpenSessionForTable(tableId, conn);
    await conn.query('UPDATE table_sessions SET callRequestedAt = NOW() WHERE id = :id', {
      id: session.id,
    });
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function acknowledgeServerCall(sessionId) {
  await pool.query('UPDATE table_sessions SET callRequestedAt = NULL WHERE id = :sessionId', {
    sessionId,
  });
  return getSessionById(sessionId);
}

module.exports = {
  getOpenSessionForTable,
  lockOrOpenSessionForTable,
  getSessionById,
  touchSession,
  addToSessionTotals,
  getOrdersForSession,
  closeSession,
  getActiveSessions,
  requestServerCall,
  acknowledgeServerCall,
  lockSessionForUpdate,
};
