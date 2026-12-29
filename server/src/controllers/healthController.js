const pool = require('../config/db');
const { alerts } = require('../utils/alerts');

const TIMEOUT_MS = 5000;
let inFlight = null;

// Public and unauthenticated, so simultaneous checks share one query — hitting
// this endpoint can't use up the connections that real orders need.
function pingDatabase() {
  if (!inFlight) {
    inFlight = pool.query('SELECT 1 AS ok').finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

// For an uptime monitor. Deliberately not Render's own healthCheckPath:
// restarting the server can't fix a database that is down.
async function databaseHealth(req, res) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${TIMEOUT_MS}ms`)), TIMEOUT_MS);
  });
  try {
    await Promise.race([pingDatabase(), timeout]);
    res.json({ success: true, database: 'ok' });
  } catch (err) {
    console.error('Database health check failed:', err.message);
    alerts.report(err, { action: 'Database health check' });
    res.status(503).json({ success: false, database: 'unavailable' });
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { databaseHealth };
