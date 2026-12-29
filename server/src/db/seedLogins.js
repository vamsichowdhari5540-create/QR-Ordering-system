const bcrypt = require('bcryptjs');
const adminModel = require('../models/adminModel');

// Goes by role, not email: once a login's email has been changed, looking for
// the old one would add a second login with the example password.
async function seedLogin({ role, name, email, password }) {
  if (!email || !password) {
    console.log(`No email or password set for ${name}, skipping.`);
    return;
  }
  if (await adminModel.roleHasLogin(role)) {
    console.log(`${name} already has a login, skipping.`);
    return;
  }
  await adminModel.createAdmin({ email, passwordHash: await bcrypt.hash(password, 12), name, role });
  console.log(`Seeded ${name}:`, email);
}

async function seedLogins(env = process.env) {
  await seedLogin({ role: 'OWNER', name: 'Owner', email: env.SEED_ADMIN_EMAIL, password: env.SEED_ADMIN_PASSWORD });
  await seedLogin({ role: 'SERVER', name: 'Floor Server', email: env.SEED_SERVER_EMAIL, password: env.SEED_SERVER_PASSWORD });
  await seedLogin({ role: 'KITCHEN', name: 'Kitchen', email: env.SEED_KITCHEN_EMAIL, password: env.SEED_KITCHEN_PASSWORD });
}

module.exports = { seedLogin, seedLogins };
