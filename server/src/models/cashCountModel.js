const pool = require('../config/db');
const { TODAY } = require('../utils/businessDay');
const { round2 } = require('../utils/gst');
const ledgerModel = require('./ledgerModel');

function withResult(row) {
  const expected = round2(row.openingCash + row.cashReceived - row.takenOut);
  return { ...row, expected, difference: round2(row.countedCash - expected) };
}

// Saves a count of the drawer along with the cash bills recorded up to now.
// Returns false for a day that hasn't started.
async function recordCount({ date, openingCash, takenOut, countedCash, notes, staffId }) {
  const { payments } = await ledgerModel.getDaySummary(date);
  const [result] = await pool.query(
    `INSERT INTO cash_counts (date, openingCash, takenOut, countedCash, cashReceived, notes, countedBy)
     SELECT :date::date, :openingCash::numeric, :takenOut::numeric, :countedCash::numeric,
            :cashReceived::numeric, :notes::text, :staffId::int
     WHERE :date::date <= ${TODAY}`,
    { date, openingCash, takenOut, countedCash, cashReceived: payments.cash, notes, staffId }
  );
  return result.affectedRows > 0;
}

// `cashNow` is the cash recorded for that day at this moment. If bills were
// settled or corrected after the count, it no longer matches what was counted.
async function getCashCheck(date, cashNow) {
  const [rows] = await pool.query(
    `SELECT c.id, c.openingCash, c.takenOut, c.countedCash, c.cashReceived, c.notes, c.createdAt,
            COALESCE(a.name, a.email) AS countedByName
     FROM cash_counts c LEFT JOIN admins a ON a.id = c.countedBy
     WHERE c.date = :date::date
     ORDER BY c.id DESC`,
    { date }
  );
  const [previous] = await pool.query(
    `SELECT openingCash FROM cash_counts WHERE date <= :date::date ORDER BY date DESC, id DESC LIMIT 1`,
    { date }
  );
  const [latest = null, ...earlier] = rows.map(withResult);
  return {
    latest,
    earlier,
    changedSince: latest ? round2(cashNow - latest.cashReceived) : 0,
    suggestedOpening: previous[0]?.openingCash ?? 0,
  };
}

module.exports = { recordCount, getCashCheck };
