// diag5.mjs — validate candidate street points land on habitable tiers.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const CAND = {
  mainAve: [[0,30],[8,26],[18,22],[28,16],[34,8],[36,-2],[34,-12],[28,-20],[20,-26]],
  ringSt: [[-18,14],[-8,20],[4,22],[14,20],[22,14],[24,4],[20,-6],[10,-10],[0,-8],[-10,-4],[-18,4]],
  northSt: [[-30,18],[-20,24],[-8,28],[4,28],[14,24],[24,18]],
  eastSt: [[24,18],[28,10],[30,0],[28,-10],[22,-18]],
  westSt: [[-28,10],[-32,0],[-34,-10],[-30,-20]],
  southSt: [[-30,-20],[-20,-26],[-8,-28],[2,-26],[10,-22]],
};
const out = await page.evaluate((CAND) => {
  const R = window.__town;
  const names = ['S', 'Q', 'F', 'T', 'E', 'K', 'H']; // SEA QUAY FAIR TOWN TERRACE KNOLL HILL
  const res = {};
  for (const [name, pts] of Object.entries(CAND)) {
    res[name] = pts.map(([x, z]) => {
      const s = R.Island.sample(x, z);
      return { x, z, t: names[s.tier], y: +s.y.toFixed(1), land: s.land };
    });
  }
  return res;
}, CAND);
for (const [name, pts] of Object.entries(out)) {
  const bad = pts.filter((p) => p.t === 'H' || p.t === 'K' || !p.land);
  console.log(name, bad.length ? 'BAD:' + JSON.stringify(bad) : 'OK', '->', pts.map((p) => p.t + p.y).join(' '));
}
await browser.close();
