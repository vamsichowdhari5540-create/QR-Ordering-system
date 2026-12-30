// Sends a Telegram message when the server itself fails, so someone notices
// before a guest complains. Off unless both TELEGRAM_ settings are present.
//
// Error messages are never sent: Postgres puts the offending values in them,
// which can be a guest's name or number. The full error stays in Render's logs.
const { APP_NAME, restaurant } = require('../config/restaurant');

const WINDOW_MS = 15 * 60 * 1000; // repeats within this time become one summary
const SEND_TIMEOUT_MS = 15000; // Telegram can take over 5 seconds to answer Render
const CRASH_TIMEOUT_MS = 5000; // the restart waits for this one
const SENDER = restaurant.name === APP_NAME ? APP_NAME : `${APP_NAME} · ${restaurant.name}`;

// What the common failures mean to the restaurant.
const MEANING = {
  'POST /api/orders': "A guest couldn't place an order.",
  'GET /api/menu/full': "Guests can't see the menu.",
  'POST /api/auth/login': "Staff can't log in.",
};

const WRONG_TOKEN = "Telegram didn't accept the bot token. Check TELEGRAM_BOT_TOKEN in Render.";
const TEST_PROBLEMS = {
  'status 401': WRONG_TOKEN,
  'status 404': WRONG_TOKEN,
  'status 400': "Telegram couldn't find the chat. Check TELEGRAM_CHAT_ID in Render.",
  'status 403': "The bot isn't allowed to message you. Open it in Telegram and press Start.",
};

function isDatabaseDown(err) {
  return (
    /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|EPIPE|08|57P0|53300)/.test(err?.code || '') ||
    /^(Connection terminated|timeout exceeded when trying to connect|no answer in)/.test(err?.message || '')
  );
}

// The first line of our own code in the stack, e.g. "orderModel.js:107".
function placeInCode(err) {
  const line = String(err?.stack || '')
    .split('\n')
    .find((l) => /[\\/]src[\\/]/.test(l) && !/node_modules|config[\\/]db\.js/.test(l));
  const match = line?.match(/([^\\/()]+\.js):(\d+)/);
  return match ? `${match[1]}:${match[2]}` : null;
}

function describe(err, action) {
  if (isDatabaseDown(err)) {
    return {
      key: 'database',
      title: "The app can't reach the database.",
      detail: 'Ordering and billing may not work until it is back.',
    };
  }
  const kind = [err?.name || 'Error', err?.code].filter(Boolean).join(' ');
  const place = placeInCode(err);
  return {
    key: `${action} ${kind} ${place}`,
    title: MEANING[action] || 'Something in the app failed.',
    detail: `${action}\n${kind}${place ? ` at ${place}` : ''}`,
  };
}

function createAlerts({ token, chatId, windowMs = WINDOW_MS, retryMs = 2000 }) {
  const recent = new Map(); // key -> repeats since the last message

  async function attempt(text, timeoutMs = SEND_TIMEOUT_MS) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return res.ok ? null : `status ${res.status}`;
    } catch (err) {
      return err.name; // the message could contain the token
    }
  }

  // Tries twice. Returns what went wrong, or null once it is delivered.
  async function deliver(text) {
    if (!(await attempt(text))) return null;
    await new Promise((resolve) => setTimeout(resolve, retryMs));
    const problem = await attempt(text);
    if (problem) console.error('Telegram alert not delivered:', problem);
    return problem;
  }

  function startWindow(key, title) {
    recent.set(key, 0);
    setTimeout(() => {
      const repeats = recent.get(key);
      recent.delete(key);
      if (repeats === 0) return;
      startWindow(key, title);
      const times = repeats === 1 ? 'once more' : `${repeats} more times`;
      deliver(`⚠️ ${SENDER}\n${title}\nThis happened ${times} in the last ${Math.round(windowMs / 60000)} minutes.`);
    }, windowMs).unref();
  }

  // Never throws, and callers needn't wait for it.
  async function report(err, { action }) {
    if (!token || !chatId) return;
    const { key, title, detail } = describe(err, action);
    if (recent.has(key)) {
      recent.set(key, recent.get(key) + 1);
      return;
    }
    startWindow(key, title);
    await deliver(`🔴 ${SENDER}\n${title}\n\n${detail}\n\nThe full error is in Render's logs.`);
  }

  // A crash has to be sent before the process ends.
  async function crashed(err) {
    if (!token || !chatId) return;
    const { detail } = describe(err, 'The server crashed');
    await attempt(`🔴 ${SENDER}\nThe server stopped because of an error. Render should restart it.\n\n${detail}`, CRASH_TIMEOUT_MS);
  }

  // The owner's check that alerts arrive. Returns what to fix, or null if sent.
  async function sendTest() {
    if (!token || !chatId) {
      return 'Alerts are off. Add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Render.';
    }
    const problem = await deliver(`✅ ${SENDER}\nThis is a test. Problem alerts from the app will reach this chat.`);
    if (!problem) return null;
    return TEST_PROBLEMS[problem] || "The app couldn't reach Telegram. Try again in a minute.";
  }

  return { report, crashed, sendTest };
}

// Node would stop the server after either of these anyway; this only sends a
// message first.
function alertOnCrash(alerts) {
  let stopping = false;
  const stop = async (err) => {
    console.error(err);
    if (stopping) return;
    stopping = true;
    await alerts.crashed(err);
    process.exit(1);
  };
  process.on('uncaughtException', stop);
  process.on('unhandledRejection', stop);
}

const alerts = createAlerts({
  token: process.env.TELEGRAM_BOT_TOKEN?.trim(),
  chatId: process.env.TELEGRAM_CHAT_ID?.trim(),
});

module.exports = { alerts, createAlerts, alertOnCrash };
