// Pure-JS bcrypt — no native compilation step, and avoids bcrypt's own
// node-pre-gyp -> tar dependency chain (a critical path-traversal CVE with no
// available fix at the pinned version).
const bcrypt = require('bcryptjs');
const adminModel = require('../models/adminModel');
const { issueToken } = require('../utils/staffToken');

// Checked when the login name is unknown. It has to be a complete hash, or the
// check ends early and the quick answer shows that the name doesn't exist.
const NO_SUCH_LOGIN = `$2b$12$${'invalidsalt'.repeat(5).slice(0, 53)}`;

async function login(req, res) {
  const { email, password } = req.body;

  const admin = await adminModel.findByEmail(email);
  // Constant-shape response whether the email exists or not, to avoid user enumeration.
  const passwordHash = admin ? admin.passwordHash : NO_SUCH_LOGIN;
  const valid = await bcrypt.compare(password || '', passwordHash);

  if (!admin || !valid) {
    return res.status(401).json({ success: false, error: 'Invalid email or password' });
  }

  res.json({
    success: true,
    token: issueToken(admin),
    admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
  });
}

module.exports = { login };
