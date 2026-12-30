// Who may use each staff route. Handlers are replaced with a marker, so this
// checks only the routing and role rules, never the database.
process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { tokenFor } = require('./helpers/staffTokens');
const adminController = require('../src/controllers/adminController');
const staffController = require('../src/controllers/staffController');
const guestController = require('../src/controllers/guestController');
const tableAdminController = require('../src/controllers/tableAdminController');

for (const controller of [adminController, staffController, guestController, tableAdminController]) {
  for (const name of Object.keys(controller)) controller[name] = (req, res) => res.json({ reached: name });
}
const adminRoutes = require('../src/routes/adminRoutes');
const app = require('../src/app');

const OWNER = ['OWNER'];
const FLOOR = ['OWNER', 'SERVER'];
const KITCHEN = ['OWNER', 'KITCHEN'];

const PERMISSIONS = {
  'GET /dashboard': FLOOR,
  'GET /orders/:orderId': FLOOR,
  'POST /orders/:orderId/complete': FLOOR,
  'POST /orders/:orderId/cancel': FLOOR,
  'GET /sessions/:sessionId': FLOOR,
  'POST /sessions/:sessionId/close': FLOOR,
  'POST /sessions/:sessionId/settle-guest': FLOOR,
  'POST /sessions/:sessionId/acknowledge-call': FLOOR,
  'GET /kitchen/orders': KITCHEN,
  'POST /kitchen/orders/:orderId/ready': KITCHEN,
  'GET /menu': OWNER,
  'POST /cash-counts': OWNER,
  'POST /alerts/test': OWNER,
  'POST /guests/find': OWNER,
  'POST /guests/remove': OWNER,
  'GET /tables': OWNER,
  'POST /tables': OWNER,
  'POST /tables/:number/remove': OWNER,
  'GET /staff': OWNER,
  'POST /staff': OWNER,
  'POST /staff/:id/password': OWNER,
  'POST /staff/:id/active': OWNER,
  'POST /orders/:orderId/payment-method': OWNER,
  'POST /categories': OWNER,
  'PUT /categories/:categoryId': OWNER,
  'POST /items': OWNER,
  'PUT /items/:itemId': OWNER,
  'PUT /items/:itemId/availability': OWNER,
  'POST /print/kot/:orderId': OWNER,
  'POST /print/receipt/:orderId': OWNER,
  'GET /history': OWNER,
  'GET /history/export': OWNER,
  'GET /daily-summary': OWNER,
  'GET /print-jobs/pending': OWNER,
  'POST /print-jobs/:id/complete': OWNER,
};

let server;
let base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api/admin`;
});
after(() => server.close());

async function statusFor(route, role) {
  const [method, path] = route.split(' ');
  const token = tokenFor(role);
  const res = await fetch(base + path.replace(/:\w+/g, '1'), {
    method,
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.status;
}

test('every staff route has a declared permission', () => {
  const actual = adminRoutes.stack
    .filter((layer) => layer.route)
    .flatMap((layer) =>
      Object.keys(layer.route.methods).map((m) => `${m.toUpperCase()} ${layer.route.path}`)
    );
  assert.deepEqual(actual.sort(), Object.keys(PERMISSIONS).sort());
});

for (const [route, allowed] of Object.entries(PERMISSIONS)) {
  test(`${route} is open to ${allowed.join(' and ')} only`, async () => {
    for (const role of ['OWNER', 'SERVER', 'KITCHEN', undefined]) {
      const refused = (await statusFor(route, role)) === 403;
      assert.equal(refused, !allowed.includes(role), `${role || 'a login with no role'}`);
    }
  });
}
