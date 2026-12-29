// Makes every app icon from logo-source.svg:  node scripts/generate-icons.cjs
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');

const svg = fs.readFileSync(path.join(__dirname, 'logo-source.svg'));
const web = path.join(__dirname, '../public/icons');
const android = path.join(__dirname, '../../android-twa');
const res = path.join(android, 'app/src/main/res');

// The artwork sits inside the middle 80%, which is the part Android's round
// and squircle masks always keep, so one drawing works for every icon.
const targets = [
  [path.join(web, 'icon-192.png'), 192],
  [path.join(web, 'icon-512.png'), 512],
  [path.join(web, 'maskable-192.png'), 192],
  [path.join(web, 'maskable-512.png'), 512],
  [path.join(web, 'apple-touch-icon.png'), 180],
  [path.join(android, 'store_icon.png'), 512],
];
const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [name, scale] of Object.entries(densities)) {
  targets.push([path.join(res, `mipmap-${name}/ic_launcher.png`), 48 * scale]);
  targets.push([path.join(res, `mipmap-${name}/ic_maskable.png`), Math.round(82 * scale)]);
  targets.push([path.join(res, `drawable-${name}/splash.png`), 300 * scale]);
}

(async () => {
  for (const [file, size] of targets) {
    await sharp(svg, { density: 300 }).resize(size, size).png().toFile(file);
  }
  console.log(`wrote ${targets.length} icons`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
