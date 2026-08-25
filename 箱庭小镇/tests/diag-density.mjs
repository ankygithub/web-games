// diag-density.mjs — precise homes-by-tier + homes-by-road-distance + road/zone sanity.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8018/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const r = await page.evaluate(() => {
  const R = window.__town;
  const TNAMES = R.Island.TIER_NAMES;
  const homesByTier = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  const homesByDist = { '0-5': 0, '5-10': 0, '10-20': 0, '20+': 0 };
  const homesByTierKind = {};
  const roads = R.Roads;
  function distToRoads(x, z) {
    let best = Infinity;
    for (const c of roads.corridors) {
      if (!c.pts || c.pts.length < 2) continue;
      for (let i = 0; i < c.pts.length - 1; i++) {
        const a = c.pts[i], b = c.pts[i + 1];
        const ax = a[0], az = a[2] !== undefined ? a[2] : a[1];
        const bx = b[0], bz = b[2] !== undefined ? b[2] : b[1];
        const dx = bx - ax, dz = bz - az;
        const l2 = dx * dx + dz * dz || 1e-6;
        let t = ((x - ax) * dx + (z - az) * dz) / l2;
        t = t < 0 ? 0 : (t > 1 ? 1 : t);
        const px = ax + dx * t, pz = az + dz * t;
        const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d2 < best) best = d2;
      }
    }
    return Math.sqrt(best);
  }
  R.Layout.root.traverse((o) => {
    if (o.isGroup && o.userData && o.userData.kind && o.parent && o.userData.kind !== 'tree' && o.userData.kind !== 'lamp' && o.userData.kind !== 'bench' && o.userData.kind !== 'fountain') {
      const s = R.Island.sample(o.position.x, o.position.z);
      const t = s.land ? s.tier : 0;
      homesByTier[t]++;
      const d = distToRoads(o.position.x, o.position.z);
      const key = d <= 5 ? '0-5' : d <= 10 ? '5-10' : d <= 20 ? '10-20' : '20+';
      homesByDist[key]++;
      homesByTierKind[t] = homesByTierKind[t] || {};
      homesByTierKind[t][o.userData.kind] = (homesByTierKind[t][o.userData.kind] || 0) + 1;
    }
  });
  return { homesByTier, homesByDist, homesByTierKind, total: Object.values(homesByTier).reduce((a, b) => a + b, 0) };
});
console.log('homesByTier:', JSON.stringify(r.homesByTier), '(0SEA 1QUAY 2FAIR 3TOWN 4TERRACE 5KNOLL 6HILL)');
console.log('homesByDist:', JSON.stringify(r.homesByDist), 'total', r.total);
console.log('byTierKind:', JSON.stringify(r.homesByTierKind));
await browser.close();
