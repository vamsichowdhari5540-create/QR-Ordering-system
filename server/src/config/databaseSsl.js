const fs = require('node:fs');
const path = require('node:path');

// Supabase signs its database certificates with its own authority, which Node
// doesn't know about, so the root is shipped with the app (it is public). It
// covers every Supabase project and the pooler. It expires on 26 April 2031;
// replace it before then from Supabase's Database Settings -> SSL Configuration.
const CA_FILE = path.join(__dirname, '../../certs/supabase-prod-ca-2021.crt');

function databaseSsl() {
  if (process.env.DB_SSL?.trim() === 'false') return undefined;
  return { ca: fs.readFileSync(CA_FILE, 'utf8'), rejectUnauthorized: true };
}

module.exports = { databaseSsl };
