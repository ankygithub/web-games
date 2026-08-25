// diag-terrain.mjs — print coarse tier map + harbour bay direction.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });
const map = await page.evaluate(() => {
  const R = window.__town;
  const TIERS = R.Island.TIER_NAMES; // ['SEA','QUAY','FAIR','TOWN','TERRACE','KNOLL','HILL']
  const chars = { 0: '.', 1: 'Q', 2: 'F', 3: 'T', 4: 'R', 5: 'K', 6: 'H' };
  const rows = [];
  for (let z = 60; z >= -60; z -= 4) {
    let line = '';
    for (let x = -60; x <= 60; x += 4) {
      const s = R.Island.sample(x, z);
      line += s.land ? chars[s.tier] : '.';
    }
    rows.push(line);
  }
  // find harbour: lowest coastRadius angle (deepest bay) over sampled angles
  let bestA = 0, bestR = Infinity;
  for (let i = 0; i < 360; i++) {
    const a = (i / 360) * Math.PI * 2;
    // use sample far enough out to catch the bay mouth
    let minR = Infinity;
    for (let r = 40; r <= 80; r += 2) {
      const s = R.Island.sample(Math.cos(a) * r, Math.sin(a) * r);
      if (s.land) minR = r;
    }
    if (minR < bestR) { bestR = minR; bestA = a; }
  }
  return { rows, bayAngleDeg: +((bestA * 180 / Math.PI) % 360).toFixed(0), bayFarRadius: bestR };
});
console.log(map.rows.join('\n'));
console.log('bayAngleDeg:', map.bayAngleDeg, 'bayFarRadius:', map.bayFarRadius);
await browser.close();
