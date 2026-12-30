// Creates each table's secret code and the QR sheet to print from it.
//
//   npm run table-codes                  write the QR sheet (a new restaurant gets its first tables)
//   npm run table-codes -- --replace 5   give table 5 a new code (reprint it)
//
// The codes let anyone holding them order to that table, so the output folder
// is git-ignored. The test database's sheet goes to its own subfolder so that
// it can't be printed by mistake.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const pool = require('../src/config/db');
const { APP_NAME, restaurant } = require('../src/config/restaurant');

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const LIVE = (process.env.DB_NAME?.trim() || 'postgres') === 'postgres';
const BASE_URL =
  process.env.QR_BASE_URL ||
  (LIVE ? 'https://qr-ordering-system-psi.vercel.app' : 'http://localhost:5173');
const TOTAL_TABLES = Number(process.env.TOTAL_TABLES || 15);

const outDir = path.join(__dirname, '..', 'table-qrcodes', LIVE ? '' : 'test');

function tableToReplace() {
  const at = process.argv.indexOf('--replace');
  if (at === -1) return null;
  const table = Number(process.argv[at + 1]);
  if (!Number.isInteger(table) || table < 1) throw new Error('--replace needs a table number');
  return table;
}

async function loadCodes() {
  const replace = tableToReplace();
  // Only for a new restaurant. After that the owner adds and removes tables in
  // the app, and a removed one must not come back.
  await pool.query(
    `INSERT INTO restaurant_tables (id) SELECT generate_series(1, :total::int)
     WHERE NOT EXISTS (SELECT 1 FROM restaurant_tables)`,
    { total: TOTAL_TABLES }
  );
  if (replace) {
    const [result] = await pool.query('UPDATE restaurant_tables SET code = DEFAULT WHERE id = :id', { id: replace });
    if (result.affectedRows !== 1) throw new Error(`There is no table ${replace}`);
    console.log(`Table ${replace} has a new code. Its old QR no longer works.`);
  }
  const [rows] = await pool.query('SELECT id, code FROM restaurant_tables ORDER BY id');
  return rows;
}

async function main() {
  const tables = await loadCodes();
  fs.mkdirSync(outDir, { recursive: true });
  const cards = [];

  for (const { id: table, code } of tables) {
    const url = `${BASE_URL}/t/${code}`;
    const file = path.join(outDir, `table-${table}.png`);
    await QRCode.toFile(file, url, {
      width: 600,
      margin: 2,
      color: { dark: '#1f241f', light: '#ffffff' },
    });
    const dataUrl = await QRCode.toDataURL(url, { width: 400, margin: 2 });
    cards.push({ table, dataUrl });
  }

  const sheetPath = path.join(outDir, 'print-sheet.html');
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(restaurant.name)} — Table QR Codes</title>
<style>
  @page { size: A4; margin: 10mm; }
  body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; background: #fff; }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6mm;
  }
  .card {
    border: 2px dashed #ccc;
    border-radius: 10px;
    padding: 8mm;
    text-align: center;
    page-break-inside: avoid;
  }
  .card img { width: 100%; max-width: 220px; height: auto; }
  .card h2 { margin: 4px 0 2px; font-size: 20px; color: #1f241f; }
  .brand { text-align: center; margin-bottom: 6mm; }
  .brand h1 { margin: 0; font-size: 22px; color: #1f241f; }
  .brand p { margin: 2px 0 0; color: #666; font-size: 12px; }
</style>
</head>
<body>
  <div class="brand">
    <h1>${escapeHtml(restaurant.name)}</h1>
    <p>Scan to view the menu &amp; order — one code per table</p>${restaurant.name === APP_NAME ? '' : `\n    <p>Powered by ${APP_NAME}</p>`}
  </div>
  <div class="grid">
    ${cards
      .map(
        (c) => `<div class="card">
      <img src="${c.dataUrl}" alt="Table ${c.table} QR code">
      <h2>Table ${c.table}</h2>
    </div>`
      )
      .join('\n    ')}
  </div>
</body>
</html>`;

  fs.writeFileSync(sheetPath, html, 'utf8');
  console.log(`${LIVE ? 'LIVE' : 'Test'} codes for ${tables.length} tables. Print sheet: ${sheetPath}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Could not create table codes:', err.message || err.code);
    process.exit(1);
  });
