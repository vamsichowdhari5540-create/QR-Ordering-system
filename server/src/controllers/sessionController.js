const sessionModel = require('../models/sessionModel');

// Public, customer-facing — no login on the guest's phone. A tap here is
// deliberately trusted the same way an order is: it just marks the table,
// nothing else.
async function callServer(req, res) {
  const tableId = Number(req.params.tableId);
  await sessionModel.requestServerCall(tableId);
  res.json({ success: true });
}

module.exports = { callServer };
