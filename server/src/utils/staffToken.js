const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const adminModel = require('../models/adminModel');

// Changes whenever the password does, so a new password ends older logins.
const passwordVersion = (login) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET).update(login.passwordHash).digest('hex').slice(0, 16);

function issueToken(login) {
  return jwt.sign({ sub: login.id, pv: passwordVersion(login) }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '12h',
  });
}

// The staff member a token belongs to, or null if it is no longer good. Looked
// up every time, so switching someone off takes effect at once. A database
// failure is thrown, not returned as null: it must not log everyone out.
async function staffFromToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    return null;
  }
  const login = await adminModel.findActiveById(payload.sub);
  if (!login || payload.pv !== passwordVersion(login)) return null;
  return { id: login.id, role: login.role || null };
}

module.exports = { issueToken, staffFromToken };
