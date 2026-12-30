const express = require('express');
const { body, param, query } = require('express-validator');
const adminController = require('../controllers/adminController');
const guestController = require('../controllers/guestController');
const tableAdminController = require('../controllers/tableAdminController');
const staffController = require('../controllers/staffController');
const { adminAuth, requireRole, FLOOR_ROLES } = require('../middleware/auth');
const { announceChanges } = require('../middleware/announce');
const { validate } = require('../middleware/validate');

const router = express.Router();
router.use(adminAuth, announceChanges);

// Every route below names who may use it. test/staff-permissions.test.js holds
// the full list and fails if a route is added without one.
const ownerOnly = requireRole('OWNER');
const floorStaff = requireRole(...FLOOR_ROLES);
const kitchenStaff = requireRole('OWNER', 'KITCHEN');

// The refresh hint is for a staff screen left open since before this was asked.
const paymentMethod = () =>
  body('paymentMethod')
    .isIn(['CASH', 'UPI', 'SPLIT'])
    .withMessage('Choose cash or UPI. If you can’t see those buttons, refresh this page.');

// The cash in a part cash, part UPI payment.
const cashPart = () =>
  body('cashAmount', 'The cash part must be more than zero and less than the bill')
    .optional()
    .isFloat({ min: 0.01, max: 9999999 })
    .toFloat();

router.get('/dashboard', floorStaff, adminController.getDashboard);
router.get('/menu', ownerOnly, adminController.getFullMenu);

// Order detail for the ledger panels — OWNER and SERVER both work the floor.
router.get(
  '/orders/:orderId',
  floorStaff,
  [param('orderId').isString().trim().notEmpty()],
  validate,
  adminController.getOrderDetail
);

router.post(
  '/categories',
  ownerOnly,
  [body('name').trim().isLength({ min: 1, max: 100 }), body('displayOrder').optional().isInt().toInt()],
  validate,
  adminController.createCategory
);

router.put(
  '/categories/:categoryId',
  ownerOnly,
  [
    param('categoryId').isInt({ min: 1 }).toInt(),
    body('name').optional().trim().isLength({ min: 1, max: 100 }),
    body('displayOrder').optional().isInt().toInt(),
    body('active').optional().isBoolean(),
  ],
  validate,
  adminController.updateCategory
);

router.post(
  '/items',
  ownerOnly,
  [
    body('categoryId').isInt({ min: 1 }).toInt(),
    body('name').trim().isLength({ min: 1, max: 150 }),
    body('description').optional().isString().isLength({ max: 2000 }),
    body('basePrice').isFloat({ min: 0 }).toFloat(),
    body('displayOrder').optional().isInt().toInt(),
    body('variants').optional().isArray(),
    body('modifiers').optional().isArray(),
  ],
  validate,
  adminController.createItem
);

router.put(
  '/items/:itemId',
  ownerOnly,
  [
    param('itemId').isInt({ min: 1 }).toInt(),
    body('name').optional().trim().isLength({ min: 1, max: 150 }),
    body('description').optional().isString().isLength({ max: 2000 }),
    body('basePrice').optional().isFloat({ min: 0 }).toFloat(),
    body('displayOrder').optional().isInt().toInt(),
    body('active').optional().isBoolean(),
  ],
  validate,
  adminController.updateItem
);

router.post(
  '/print/kot/:orderId',
  ownerOnly,
  [param('orderId').isString().trim().notEmpty()],
  validate,
  adminController.printKot
);

router.post(
  '/print/receipt/:orderId',
  ownerOnly,
  [param('orderId').isString().trim().notEmpty()],
  validate,
  adminController.printReceipt
);

router.put(
  '/items/:itemId/availability',
  ownerOnly,
  [param('itemId').isInt({ min: 1 }).toInt(), body('available').isBoolean()],
  validate,
  adminController.setItemAvailability
);

router.get(
  '/sessions/:sessionId',
  floorStaff,
  [param('sessionId').isString().trim().notEmpty()],
  validate,
  adminController.getSession
);

router.post(
  '/sessions/:sessionId/close',
  floorStaff,
  [param('sessionId').isString().trim().notEmpty(), body('notes').optional().isString().isLength({ max: 1000 }), paymentMethod().optional(), cashPart()],
  validate,
  adminController.closeSession
);

// Bills one guest at a shared table without closing it for whoever else is still seated there.
router.post(
  '/sessions/:sessionId/settle-guest',
  floorStaff,
  [
    param('sessionId').isString().trim().notEmpty(),
    body('customerId').isInt({ min: 1 }).toInt(),
    paymentMethod(),
    cashPart(),
    body('amount').optional().isFloat({ min: 0 }).toFloat(),
  ],
  validate,
  adminController.settleGuest
);

// Clears the blinking "call server" indicator once staff has seen it.
router.post(
  '/sessions/:sessionId/acknowledge-call',
  floorStaff,
  [param('sessionId').isString().trim().notEmpty()],
  validate,
  adminController.acknowledgeCall
);

router.get(
  '/history',
  ownerOnly,
  [query('date').optional().isISO8601()],
  validate,
  adminController.getDayHistory
);

router.get(
  '/history/export',
  ownerOnly,
  [query('date').optional().isISO8601()],
  validate,
  adminController.exportDayStatement
);

// Counting the drawer at the end of the day.
const amount = (field) =>
  body(field, 'Enter an amount of zero or more').isFloat({ min: 0, max: 9999999 }).toFloat();
router.post(
  '/cash-counts',
  ownerOnly,
  [
    body('date', 'Choose a date').isDate({ format: 'YYYY-MM-DD', strictMode: true }),
    amount('openingCash'),
    amount('countedCash'),
    amount('takenOut').optional(),
    body('notes').optional().isString().trim().isLength({ max: 300 }),
  ],
  validate,
  adminController.recordCashCount
);

router.get(
  '/daily-summary',
  ownerOnly,
  [query('date').optional().isISO8601()],
  validate,
  adminController.getDailySummary
);

// Marking an order served is the floor server's job (owner can still do it).
router.post(
  '/orders/:orderId/complete',
  floorStaff,
  [param('orderId').isString().trim().notEmpty()],
  validate,
  adminController.completeOrder
);

// Guest changed their mind before the food reached them.
router.post(
  '/orders/:orderId/cancel',
  floorStaff,
  [
    param('orderId').isString().trim().notEmpty(),
    body('reason', 'Give a reason for cancelling. If you can’t see where, refresh this page.')
      .isString()
      .bail()
      .trim()
      .isLength({ min: 1, max: 200 }),
  ],
  validate,
  adminController.cancelOrder
);

// Fixes a bill recorded as cash that was really UPI, or the other way round.
router.post(
  '/orders/:orderId/payment-method',
  ownerOnly,
  [param('orderId').isString().trim().notEmpty(), paymentMethod(), cashPart()],
  validate,
  adminController.correctPaymentMethod
);

// A login for each person, so the day book can say who did what.
const staffId = () => param('id').isInt({ min: 1, max: 2147483647 }).toInt();
const password = () => body('password', 'Enter a password').isString().isLength({ min: 1, max: 200 });
router.get('/staff', ownerOnly, staffController.listStaff);
router.post(
  '/staff',
  ownerOnly,
  [
    body('name', 'Enter their name').isString().bail().trim().isLength({ min: 1, max: 100 }),
    body('loginName', 'The login name needs 3 to 30 letters or numbers, with no spaces')
      .isString()
      .bail()
      .trim()
      .toLowerCase()
      .matches(/^[a-z0-9][a-z0-9._-]{2,29}$/),
    body('role', 'Choose floor or kitchen').isIn(['SERVER', 'KITCHEN']),
    password(),
  ],
  validate,
  staffController.addStaff
);
router.post('/staff/:id/password', ownerOnly, [staffId(), password()], validate, staffController.resetStaffPassword);
router.post(
  '/staff/:id/active',
  ownerOnly,
  [staffId(), body('active').isBoolean({ strict: true })],
  validate,
  staffController.setStaffActive
);

// Tables and the QR code for each.
router.get('/tables', ownerOnly, tableAdminController.listTables);
const tableNumber = (field) => field.isInt({ min: 1, max: 999 }).toInt();
router.post(
  '/tables',
  ownerOnly,
  [tableNumber(body('number', 'Enter a table number from 1 to 999'))],
  validate,
  tableAdminController.addTable
);
router.post(
  '/tables/:number/remove',
  ownerOnly,
  [tableNumber(param('number'))],
  validate,
  tableAdminController.removeTable
);

// For a guest who asks to be forgotten. Both are POST so that the phone number
// never appears in an address, where it would be logged.
const guestMobile = () =>
  body('mobile', 'Enter the guest’s phone number').isString().bail().trim().matches(/^\+?(?:[\s-]*\d){8,15}$/);
router.post('/guests/find', ownerOnly, [guestMobile()], validate, guestController.findGuest);
router.post('/guests/remove', ownerOnly, [guestMobile()], validate, guestController.removeGuest);

// Lets the owner check that problem alerts reach their phone.
router.post('/alerts/test', ownerOnly, adminController.sendTestAlert);

// Consumed by the kitchen display screen (client /kitchen)
router.get('/kitchen/orders', kitchenStaff, adminController.getKitchenQueue);
router.post(
  '/kitchen/orders/:orderId/ready',
  kitchenStaff,
  [param('orderId').isString().trim().notEmpty()],
  validate,
  adminController.markOrderReady
);

// Consumed by /print-agent
router.get('/print-jobs/pending', ownerOnly, adminController.getPendingPrintJobs);
router.post(
  '/print-jobs/:id/complete',
  ownerOnly,
  [param('id').isInt({ min: 1 }).toInt(), body('status').optional().isIn(['PRINTED', 'FAILED'])],
  validate,
  adminController.completePrintJob
);

module.exports = router;
