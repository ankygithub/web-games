// diag6.mjs — validate the new street network: flag points on KNOLL/HILL/SEA.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const out = await page.evaluate(() => {
  const R = window.__town;
  const names = ['S', 'Q', 'F', 'T', 'E', 'K', 'H'];
  const roads = R.Roads;
  const res = { corridors: [], plaza: null, routes: {} };
  for (const c of (roads.corridors || [])) {
    const flagged = [];
    for (const p of (c.pts || [])) {
      const s = R.Island.sample(p[0], p[2] !== undefined ? p[2] : p[1]);
      if (!s.land || s.tier === 5 || s.tier === 6) flagged.push({ x: p[0], z: p[2] !== undefined ? p[2] : p[1], t: names[s.tier], y: +s.y.toFixed(1) });
    }
    res.corridors.push({ name: c.name, halfW: c.halfW, pts: (c.pts || []).length, flagged });
  }
  if (roads.PLAZA) {
    const s = R.Island.sample(roads.PLAZA.x, roads.PLAZA.z);
    res.plaza = { x: roads.PLAZA.x, z: roads.PLAZA.z, t: names[s.tier], y: +s.y.toFixed(1), land: s.land };
  }
  if (roads.routes) {
    res.routes = Object.keys(roads.routes);
    for (const [k, pts] of Object.entries(roads.routes)) {
      let bad = 0;
      for (const p of pts) {
        const s = R.Island.sample(p[0], p[2] !== undefined ? p[2] : p[1]);
        if (!s.land || s.tier === 5 || s.tier === 6) bad++;
      }
      res.routes[k] = bad;
    }
  }
  return res;
});
console.log(JSON.stringify(out, null, 2));
await browser.close();
