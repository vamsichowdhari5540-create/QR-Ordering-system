const http = require('http');
const app = require('./app');
const { APP_NAME } = require('./config/restaurant');
const { startGuestCleanup } = require('./utils/guestCleanup');
const { initSockets } = require('./sockets');
const { alerts, alertOnCrash } = require('./utils/alerts');

alertOnCrash(alerts);

// Fail loudly at boot rather than crashing customers' first order with a
// generic 500 the moment a phone number needs hashing/encrypting.
const REQUIRED_ENV = ['JWT_SECRET', 'MOBILE_INDEX_KEY', 'ENCRYPTION_KEY'];
const missing = REQUIRED_ENV.filter((key) => !process.env[key]?.trim());
if (missing.length > 0) {
  console.error(`Missing required environment variable(s): ${missing.join(', ')}`);
  process.exit(1);
}
if (!/^[0-9a-fA-F]{64}$/.test(process.env.ENCRYPTION_KEY.trim())) {
  console.error('ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes) for AES-256-GCM.');
  process.exit(1);
}

if (Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()) !== Boolean(process.env.TELEGRAM_CHAT_ID?.trim())) {
  console.error('Error alerts are off: set both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.');
}

const port = process.env.PORT || 4000;
const httpServer = http.createServer(app);

initSockets(httpServer);

httpServer.listen(port, () => {
  console.log(`${APP_NAME} server listening on port ${port}`);
  startGuestCleanup();
});
