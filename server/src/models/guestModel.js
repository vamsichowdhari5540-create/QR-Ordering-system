const pool = require('../config/db');
const { mobileIndex } = require('../utils/crypto');
const { GUEST_DETAILS_DAYS } = require('../config/restaurant');

const AT_OPEN_TABLE = `EXISTS (
  SELECT 1 FROM orders o JOIN table_sessions s ON s.id = o.sessionId
  WHERE o.customerId = customers.id AND s.status = 'OPEN')`;

// Every way one phone number may have been typed on the order form.
function spellings(mobile) {
  const digits = mobile.replace(/\D/g, '').replace(/^0+/, '');
  const indian = digits.match(/^(?:91)?(\d{10})$/)?.[1];
  return indian ? [indian, `91${indian}`, `+91${indian}`] : [digits, `+${digits}`];
}

async function findGuests(mobile, conn = pool, { lock = false } = {}) {
  const [rows] = await conn.query(
    `SELECT id, name, totalOrders AS orders, lastOrderAt AS "lastVisit" FROM customers
     WHERE mobileIndex IN (:indexes) ORDER BY id${lock ? ' FOR UPDATE' : ''}`,
    { indexes: spellings(mobile).map(mobileIndex) }
  );
  return rows;
}

// Takes out everything that says who the guest was. The row itself stays, as a
// bare number, so each bill's orders still belong together.
async function scrub(ids, conn) {
  await conn.query(
    `UPDATE customers SET name = NULL, mobileIndex = 'removed-' || id, mobileEncrypted = ''
     WHERE id IN (:ids)`,
    { ids }
  );
  // Saved bills hold the number too. A table's bill can cover several guests,
  // so all of them for that visit go.
  await conn.query(
    `DELETE FROM print_jobs WHERE orderId IN (
       SELECT o.id FROM orders o JOIN orders theirs ON theirs.sessionId = o.sessionId
       WHERE theirs.customerId IN (:ids))`,
    { ids }
  );
  await conn.query(
    `UPDATE order_items SET specialNotes = NULL
     WHERE specialNotes IS NOT NULL AND orderId IN (SELECT id FROM orders WHERE customerId IN (:ids))`,
    { ids }
  );
  await conn.query(`UPDATE orders SET customerName = 'Guest' WHERE customerId IN (:ids)`, { ids });
}

async function inTransaction(work) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Placing an order locks and updates the guest's row, so a guest who is ordering
// right now is either skipped here or no longer old once the lock is free.
function removeOldGuests() {
  return inTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT id FROM customers
       WHERE lastOrderAt < NOW() - make_interval(days => :days::int)
         AND mobileEncrypted <> '' AND NOT ${AT_OPEN_TABLE}
       FOR UPDATE SKIP LOCKED`,
      { days: GUEST_DETAILS_DAYS }
    );
    if (rows.length > 0) await scrub(rows.map((r) => r.id), conn);
    return rows.length;
  });
}

// Returns 'REMOVED', 'NOT_FOUND', or 'AT_TABLE' if they still have an open bill.
function removeGuest(mobile) {
  return inTransaction(async (conn) => {
    const ids = (await findGuests(mobile, conn, { lock: true })).map((g) => g.id);
    if (ids.length === 0) return 'NOT_FOUND';
    const [open] = await conn.query(
      `SELECT id FROM customers WHERE id IN (:ids) AND ${AT_OPEN_TABLE}`,
      { ids }
    );
    if (open.length > 0) return 'AT_TABLE';
    await scrub(ids, conn);
    return 'REMOVED';
  });
}

module.exports = { findGuests, removeGuest, removeOldGuests };
