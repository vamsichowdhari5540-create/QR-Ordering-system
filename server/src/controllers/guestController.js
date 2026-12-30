const guestModel = require('../models/guestModel');

async function findGuest(req, res) {
  const guests = await guestModel.findGuests(req.body.mobile);
  res.json({ success: true, guests: guests.map(({ id, ...guest }) => guest) });
}

async function removeGuest(req, res) {
  const result = await guestModel.removeGuest(req.body.mobile);
  if (result === 'NOT_FOUND') {
    return res.status(404).json({ success: false, error: 'No guest has that number' });
  }
  if (result === 'AT_TABLE') {
    return res.status(409).json({
      success: false,
      error: 'This guest is still at an open table. Settle the table first.',
    });
  }
  res.json({ success: true });
}

module.exports = { findGuest, removeGuest };
