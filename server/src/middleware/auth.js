const { staffFromToken } = require('../utils/staffToken');

const FLOOR_ROLES = ['OWNER', 'SERVER'];

async function adminAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  req.admin = await staffFromToken(token);
  if (!req.admin) {
    return res.status(401).json({ success: false, error: 'Invalid or expired token' });
  }
  next();
}

// Gate for the things only the owner may do — revenue, settling bills, editing the menu.
function requireRole(...roles) {
  return function (req, res, next) {
    if (!roles.includes(req.admin.role)) {
      return res.status(403).json({ success: false, error: 'Not allowed for your role' });
    }
    next();
  };
}

// Used by the /admin Socket.IO namespace handshake — same login, different transport.
// Its events carry guest names and bill totals, so it is for floor staff only.
async function verifySocketToken(token) {
  const staff = await staffFromToken(token);
  if (!staff || !FLOOR_ROLES.includes(staff.role)) throw new Error('Not allowed for this role');
  return staff;
}

module.exports = { adminAuth, requireRole, verifySocketToken, FLOOR_ROLES };
