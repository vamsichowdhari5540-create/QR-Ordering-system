const bcrypt = require('bcryptjs');
const adminModel = require('../models/adminModel');

const MIN_LENGTH = 10;
const MAX_BYTES = 72; // bcrypt ignores anything after this
// Includes the words in the example passwords, which are public.
const APP_NAMES = /yem[ _-]?kavali|food[ _-]?politics/i;
const COMMON = ['admin', 'owner', 'server', 'kitchen', 'password', '12345', 'qwerty'];
const ADVICE = 'Try three unrelated words and a number.';

// What is wrong with a new password, or null if it is fine.
function passwordProblem(password, loginName = '') {
  if (password !== password.trim()) return "Don't start or end it with a space.";
  if (password.length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters.`;
  if (Buffer.byteLength(password) > MAX_BYTES) return 'That is too long.';
  if (APP_NAMES.test(password)) return `Don't use the app's name in the password. ${ADVICE}`;
  const common = COMMON.find((word) => password.toLowerCase().includes(word));
  if (common) return `Don't use "${common}" in the password. It is too easy to guess. ${ADVICE}`;
  if (/^(.)\1*$/.test(password)) return `Don't repeat the same character. ${ADVICE}`;
  const own = loginName.split('@')[0].toLowerCase();
  if (own.length > 2 && password.toLowerCase().includes(own)) return "Don't use the login name in the password.";
  return null;
}

async function setPassword(login, password) {
  const changed = await adminModel.updatePassword(login.id, await bcrypt.hash(password, 12));
  if (changed !== 1) throw new Error('The password was not changed: that login was not found.');
}

module.exports = { passwordProblem, setPassword };
