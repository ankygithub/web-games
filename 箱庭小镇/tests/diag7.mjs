// diag7.mjs — probe coastal-ring + cross street candidates for habitable tiers.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const CAND = {
  coastRing: [[-32,12],[-24,20],[-14,27],[-2,31],[10,30],[20,25],[28,18],[34,10],[37,0],[36,-10],[30,-20],[20,-27],[8,-29],[-4,-29],[-16,-27],[-28,-22],[-35,-12],[-37,-2],[-35,8]],
  crossE: [[28,18],[32,12],[36,4],[36,-6],[32,-16]],
  crossW: [[-24,20],[-30,14],[-36,6],[-38,-4],[-34,-14],[-28,-22]],
  crossN: [[-14,27],[-8,18],[-6,10],[-8,2]],
  plazaCand: [[33,4],[34,-2],[36,-2],[30,4],[32,-8]],
  plaza: [32,2],
};
const out = await page.evaluate((CAND) => {
  const R = window.__town;
  const names = ['S', 'Q', 'F', 'T', 'E', 'K', 'H'];
  const res = {};
  for (const [name, pts] of Object.entries(CAND)) {
    res[name] = (pts[0] && !Array.isArray(pts[0])) ? [pts] : pts;
    res[name] = res[name].map((p) => {
      const s = R.Island.sample(p[0], p[1]);
      return { x: p[0], z: p[1], t: names[s.tier], y: +s.y.toFixed(1), land: s.land };
    });
  }
  return res;
}, CAND);
for (const [name, pts] of Object.entries(out)) {
  const bad = pts.filter((p) => p.t === 'K' || p.t === 'H' || !p.land);
  console.log(name, bad.length ? 'BAD:' + JSON.stringify(bad) : 'OK', '->', pts.map((p) => p.t + p.y).join(' '));
}
await browser.close();
