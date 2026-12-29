const rateLimit = require('express-rate-limit');
const { clientIp } = require('../utils/clientIp');

const MINUTE = 60 * 1000;

function limiter({ minutes, max, error, key = clientIp, failuresOnly = false }) {
  return rateLimit({
    windowMs: minutes * MINUTE,
    max,
    keyGenerator: key,
    skipSuccessfulRequests: failuresOnly,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error },
  });
}

// Staff share the restaurant's address, so only failed logins count —
// otherwise the sixth person to start a shift would be locked out.
const loginLimiter = limiter({
  minutes: 15,
  max: 5,
  failuresOnly: true,
  error: 'Too many login attempts, try again later',
});

// Everyone on the restaurant WiFi shares one public address, so a limit per
// address alone lets one table block the rest. Each customer action therefore
// has two limits: a small one per table (or order), and a large one per
// address that a full restaurant stays under but a script does not. The
// per-address one runs first, so it also bounds how many keys can be created.

// Number() so that 3, "3" and "03" are the same table.
const perTable = (value) => (req) => `${clientIp(req)}|table:${Number(value(req))}`;

const orderCreateLimiter = [
  limiter({ minutes: 5, max: 150, error: 'Too many orders from this network, slow down' }),
  limiter({
    minutes: 5,
    max: 20,
    key: perTable((req) => req.body?.tableId),
    error: 'Too many orders from this table, slow down',
  }),
];

// The client already enforces a cooldown after a successful call — this just
// stops one phone from flooding the floor with false alarms.
const callServerLimiter = [
  limiter({ minutes: 2, max: 45, error: 'Too many requests, slow down' }),
  limiter({
    minutes: 2,
    max: 3,
    key: perTable((req) => req.params.tableId),
    error: 'Already called — the server has been notified',
  }),
];

// The order-status page polls every 4s while open, about 75 requests per
// 5 minutes. The per-address limit leaves room for 80 phones doing that at
// once; the access token is the real defense against reading other orders.
const orderLookupLimiter = [
  limiter({ minutes: 5, max: 6000, error: 'Too many requests, slow down' }),
  limiter({
    minutes: 5,
    max: 150,
    key: (req) => `${clientIp(req)}|order:${req.params.orderId}`,
    error: 'Too many requests, slow down',
  }),
];

module.exports = { loginLimiter, orderCreateLimiter, callServerLimiter, orderLookupLimiter };
