const { removeOldGuests } = require('../models/guestModel');
const { alerts } = require('./alerts');

const HOUR = 60 * 60 * 1000;

async function cleanUp() {
  try {
    const removed = await removeOldGuests();
    if (removed > 0) console.log(`Removed the details of ${removed} guest(s) who have not visited lately.`);
  } catch (err) {
    console.error(err);
    alerts.report(err, { action: 'removing old guest details' });
  }
}

// At startup as well as on a timer, because a free server sleeps when idle.
function startGuestCleanup() {
  cleanUp();
  setInterval(cleanUp, 6 * HOUR).unref();
}

module.exports = { startGuestCleanup };
