// diag4.mjs — map the island tiers so we can redraw streets on real plateaus.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const map = await page.evaluate(() => {
  const R = window.__town;
  const names = ['SEA', 'QUAY', 'FAIR', 'TOWN', 'TERRACE', 'KNOLL', 'HILL'];
  const N = 25; // 25x25 over [-60,60]
  const rows = [];
  const counts = [0, 0, 0, 0, 0, 0, 0];
  const cells = [];
  for (let gy = 0; gy < N; gy++) {
    let row = '';
    const z = 60 - (gy / (N - 1)) * 120; // top = +z
    for (let gx = 0; gx < N; gx++) {
      const x = -60 + (gx / (N - 1)) * 120;
      const s = R.Island.sample(x, z);
      counts[s.tier]++;
      cells.push({ x, z, tier: s.tier, y: s.y });
      row += names[s.tier][0];
    }
    rows.push(row);
  }
  return { rows, counts, names };
});
console.log('tier counts:', map.counts, 'names:', map.names);
for (const r of map.rows) console.log(r);
await browser.close();
