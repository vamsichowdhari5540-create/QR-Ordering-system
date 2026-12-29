const sessionModel = require('../models/sessionModel');

function getTable(req, res) {
  res.json({ success: true, table: { id: req.table.id } });
}

// Public, customer-facing — no login on the guest's phone. A tap here is
// deliberately trusted the same way an order is: it just marks the table,
// nothing else.
async function callServer(req, res) {
  await sessionModel.requestServerCall(req.table.id);
  res.json({ success: true });
}

module.exports = { getTable, callServer };
