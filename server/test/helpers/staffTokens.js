// Staff logins for tests that run without a database.
const adminModel = require('../../src/models/adminModel');
const { issueToken } = require('../../src/utils/staffToken');

const ROLES = ['OWNER', 'SERVER', 'KITCHEN', undefined];
const login = (id) => ({ id, role: ROLES[id - 1], passwordHash: 'x' });
adminModel.findActiveById = async (id) => login(id);

module.exports = { tokenFor: (role) => issueToken(login(ROLES.indexOf(role) + 1)) };
