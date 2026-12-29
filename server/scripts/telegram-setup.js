// Finds the chat ID for error alerts and sends a test message:
//   npm run telegram-setup
// The bot token is typed here and not shown, saved or logged.
const readline = require('node:readline');

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => {
      rl.close();
      console.log();
      resolve(answer.trim());
    });
    rl._writeToOutput = () => {}; // set after the question is printed
  });
}

async function telegram(token, method, body) {
  let res;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Error("Couldn't reach Telegram. Check your internet connection.");
  }
  if (res.status === 401 || res.status === 404) throw new Error('Telegram did not accept that token. Copy it again from BotFather.');
  const data = await res.json();
  if (!data.ok) throw new Error(`Telegram said: ${data.description}`);
  return data.result;
}

async function main() {
  const token = await askHidden('Paste the bot token (it stays hidden), then press Enter: ');
  if (!/^\d+:[\w-]+$/.test(token)) throw new Error('That does not look like a bot token.');
  const bot = await telegram(token, 'getMe');
  const updates = await telegram(token, 'getUpdates');
  const chats = new Map();
  for (const u of updates) {
    const chat = (u.message || u.my_chat_member || {}).chat;
    if (chat) chats.set(chat.id, chat.title || chat.first_name || 'chat');
  }
  if (chats.size === 0) {
    throw new Error(`Open Telegram, find @${bot.username}, press Start and send "hi". Then run this again.`);
  }
  console.log('\nTELEGRAM_CHAT_ID for each chat that has messaged this bot:');
  for (const [id, name] of chats) console.log(`  ${id}   (${name})`);
  if (chats.size === 1) {
    const [id] = chats.keys();
    await telegram(token, 'sendMessage', { chat_id: id, text: '✅ Food Politics: this chat can receive error alerts.' });
    console.log('\nA test message was sent. Check your phone.');
  } else {
    console.log('\nMore than one chat found. Use only your own, because alerts go to whichever you choose.');
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
