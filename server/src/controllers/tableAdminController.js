const tableModel = require('../models/tableModel');
const { restaurant } = require('../config/restaurant');

// Includes each table's secret code, so this is for the owner only.
async function listTables(req, res) {
  res.json({ success: true, restaurantName: restaurant.name, tables: await tableModel.listTables() });
}

async function addTable(req, res) {
  const { number } = req.body;
  if (!(await tableModel.addTable(number))) {
    return res.status(409).json({ success: false, error: `Table ${number} already exists` });
  }
  res.status(201).json({ success: true });
}

async function removeTable(req, res) {
  const { number } = req.params;
  if (await tableModel.removeTable(number)) return res.json({ success: true });
  if (await tableModel.tableExists(number)) {
    return res.status(409).json({
      success: false,
      error: `Table ${number} is occupied. Settle it first, then remove it.`,
    });
  }
  res.status(404).json({ success: false, error: `There is no table ${number}` });
}

module.exports = { listTables, addTable, removeTable };
