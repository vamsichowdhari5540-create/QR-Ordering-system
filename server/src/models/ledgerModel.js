const pool = require('../config/db');
const { TODAY, localDate } = require('../utils/businessDay');

// "Today" is the restaurant's local calendar day, resolved in SQL rather than
// from the Node process's clock — the app server's OS timezone (IST locally,
// UTC on the host) can disagree with the database's, and either one
// disagreeing with the restaurant's silently drops the night's orders.
// See utils/businessDay.js for why this is explicit rather than a session
// timezone setting.
const ORDER_DATE = localDate('createdAt');

async function getDaySummary(date) {
  const dateExpr = date ? ':date::date' : TODAY;
  const params = date ? { date } : {};

  const [totals] = await pool.query(
    `SELECT
      TO_CHAR(${dateExpr}, 'YYYY-MM-DD') AS date,
      COUNT(*) AS totalOrders,
      COALESCE(SUM(grandTotal), 0) AS totalRevenue,
      COALESCE(SUM(taxTotal), 0) AS totalTax
     FROM orders
     WHERE ${ORDER_DATE} = ${dateExpr} AND status IN ('CONFIRMED', 'READY', 'COMPLETED')`,
    params
  );

  // Money is counted on the day it was handed over, so it can be checked against
  // the cash drawer and the UPI app. Sales above are counted on the day ordered,
  // so the two differ when a guest orders before midnight and pays after.
  const [[received]] = await pool.query(
    `SELECT
      COALESCE(SUM(COALESCE(cashPaid, grandTotal)) FILTER (WHERE paymentMethod IN ('CASH', 'SPLIT')), 0) AS cash,
      COALESCE(SUM(grandTotal - COALESCE(cashPaid, 0)) FILTER (WHERE paymentMethod IN ('UPI', 'SPLIT')), 0) AS upi,
      COALESCE(SUM(grandTotal) FILTER (WHERE paymentMethod IS NULL), 0) AS unrecorded,
      COALESCE(SUM(grandTotal), 0) AS received
     FROM orders
     WHERE ${localDate('paidAt')} = ${dateExpr} AND status <> 'CANCELLED'`,
    params
  );
  const [[owed]] = await pool.query(
    `SELECT COALESCE(SUM(grandTotal), 0) AS unpaid
     FROM orders
     WHERE ${ORDER_DATE} = ${dateExpr} AND paidAt IS NULL
       AND status IN ('CONFIRMED', 'READY', 'COMPLETED')`,
    params
  );

  const [byCategory] = await pool.query(
    `SELECT c.name AS category, SUM(oi.quantity) AS quantity, SUM(oi.itemTotal) AS revenue
     FROM order_items oi
     JOIN orders o ON o.id = oi.orderId
     JOIN items i ON i.id = oi.itemId
     JOIN categories c ON c.id = i.categoryId
     WHERE ${localDate('o.createdAt')} = ${dateExpr}
       AND o.status IN ('CONFIRMED', 'READY', 'COMPLETED')
     GROUP BY c.name
     ORDER BY revenue DESC`,
    params
  );

  return {
    ...totals[0],
    payments: { ...received, ...owed },
    breakdown: { byCategory },
  };
}

// Every order taken on a given day, newest first, with the table visit it belonged to.
// Cancelled orders are included on purpose — the owner wants to see what was voided.
async function getDayOrders(date) {
  const dateExpr = date ? ':date::date' : TODAY;
  const params = date ? { date } : {};

  const [rows] = await pool.query(
    `SELECT o.id, o.sessionId, o.tableId, o.customerName, o.status,
            o.subtotal, o.taxTotal, o.grandTotal, o.createdAt, o.completedAt,
            o.customerId, o.paidAt, o.paymentMethod, o.cashPaid, o.cancelReason,
            COALESCE(settler.name, settler.email) AS settledByName,
            COALESCE(canceller.name, canceller.email) AS cancelledByName,
            COALESCE(corrector.name, corrector.email) AS correctedByName,
            s.status AS sessionStatus, s.openedAt, s.closedAt
     FROM orders o
     JOIN table_sessions s ON s.id = o.sessionId
     LEFT JOIN admins settler ON settler.id = o.settledBy
     LEFT JOIN admins canceller ON canceller.id = o.cancelledBy
     LEFT JOIN admins corrector ON corrector.id = o.paymentCorrectedBy
     WHERE ${localDate('o.createdAt')} = ${dateExpr}
     ORDER BY o.createdAt DESC`,
    params
  );
  return rows;
}

async function upsertDailyLedger(date) {
  const summary = await getDaySummary(date);
  await pool.query(
    `INSERT INTO daily_ledger (date, totalOrders, totalRevenue, totalTax, closedAt)
     VALUES (:date::date, :totalOrders, :totalRevenue, :totalTax, NOW())
     ON CONFLICT (date) DO UPDATE SET
       totalOrders = EXCLUDED.totalOrders, totalRevenue = EXCLUDED.totalRevenue,
       totalTax = EXCLUDED.totalTax, closedAt = EXCLUDED.closedAt`,
    summary
  );
  return summary;
}

module.exports = { getDaySummary, getDayOrders, upsertDailyLedger };
