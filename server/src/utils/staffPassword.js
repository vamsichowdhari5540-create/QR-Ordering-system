const bcrypt = require('bcryptjs');
const adminModel = require('../models/adminModel');

const MIN_LENGTH = 10;
const MAX_BYTES = 72; // bcrypt ignores anything after this
// Includes the words in the example passwords, which are public.
const GUESSABLE = /admin|owner|server|kitchen|password|yem ?kavali|food ?politics|12345|qwerty|^(.)\1*$/i;

// What is wrong with a new password, or null if it is fine.
function passwordProblem(password, loginName = '') {
  if (password !== password.trim()) return "Don't start or end it with a space.";
  if (password.length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters.`;
  if (Buffer.byteLength(password) > MAX_BYTES) return 'That is too long.';
  if (GUESSABLE.test(password)) return 'That is easy to guess. Try three unrelated words and a number.';
  const own = loginName.split('@')[0].toLowerCase();
  if (own.length > 2 && password.toLowerCase().includes(own)) return "Don't use the login name in the password.";
  return null;
}

async function setPassword(login, password) {
  const changed = await adminModel.updatePassword(login.id, await bcrypt.hash(password, 12));
  if (changed !== 1) throw new Error('The password was not changed: that login was not found.');
}

module.exports = { passwordProblem, setPassword };
