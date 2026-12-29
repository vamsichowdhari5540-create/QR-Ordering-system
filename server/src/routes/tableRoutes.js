const express = require('express');
const tableController = require('../controllers/tableController');
const { resolveTable } = require('../middleware/resolveTable');
const { callServerLimiter, tableLookupLimiter } = require('../middleware/rateLimit');

const router = express.Router();
const fromUrl = resolveTable((req) => req.params.code);

// Public routes only. Reading a table's orders is for staff, in adminRoutes.
router.get('/:code', tableLookupLimiter, fromUrl, tableController.getTable);
router.post('/:code/call-server', callServerLimiter, fromUrl, tableController.callServer);

module.exports = router;
