// The app's own name, and the details of the restaurant using it. This is the
// only place either is written down. Another restaurant sets the RESTAURANT_
// values in its own environment instead of changing code.
const setting = (key, fallback) => process.env[key]?.trim() || fallback;

const APP_NAME = 'Yem Kavali';

// How long after their last visit a guest's name and number are kept. Guests
// are told this when they order.
const GUEST_DETAILS_DAYS = 90;

module.exports = {
  APP_NAME,
  GUEST_DETAILS_DAYS,
  restaurant: {
    name: setting('RESTAURANT_NAME', APP_NAME),
    address: setting('RESTAURANT_ADDRESS', 'Thummalapenta Rd, Kavali, AP'),
    gstin: setting('GSTIN', 'N/A'),
  },
};
