const express = require('express');
const { param } = require('express-validator');
const sessionController = require('../controllers/sessionController');
const { validate } = require('../middleware/validate');
const { callServerLimiter } = require('../middleware/rateLimit');

const router = express.Router();

// Public routes only. Reading a session exposes every guest's orders at the
// table, so that lives behind staff login in adminRoutes.
router.post(
  '/table/:tableId/call-server',
  callServerLimiter,
  [param('tableId').isInt({ min: 1, max: 50 }).toInt()],
  validate,
  sessionController.callServer
);

module.exports = router;
