const tableModel = require('../models/tableModel');

// Customers never say which table they are at; the secret code in their QR link
// does. That stops anyone from ordering to a table by guessing its number.
function resolveTable(readCode) {
  return async function (req, res, next) {
    const table = await tableModel.findTableByCode(readCode(req));
    if (!table) {
      return res.status(404).json({
        success: false,
        error: "This table link isn't valid. Please scan the code on your table.",
      });
    }
    req.table = table;
    next();
  };
}

module.exports = { resolveTable };
