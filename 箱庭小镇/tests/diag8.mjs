// diag8.mjs — probe south-east coast path candidates for coastRing.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });
const CAND = [[30,-20],[28,-24],[26,-27],[22,-29],[16,-31],[10,-31],[6,-30],[0,-31],[-8,-31],[-12,-29],[-16,-27]];
const out = await page.evaluate((CAND) => {
  const R = window.__town;
  const names = ['S', 'Q', 'F', 'T', 'E', 'K', 'H'];
  return CAND.map((p) => { const s = R.Island.sample(p[0], p[1]); return { x: p[0], z: p[1], t: names[s.tier], y: +s.y.toFixed(1) }; });
}, CAND);
console.log(out.map((p) => `(${p.x},${p.z})${p.t}${p.y}`).join('  '));
// also fair inner corner candidates
const F = await page.evaluate(() => {
  const R = window.__town; const names = ['S', 'Q', 'F', 'T', 'E', 'K', 'H'];
  return [[33,-2],[33,-6],[33,-10],[34,2],[34,-4],[34,-8],[36,-12]].map((p) => { const s = R.Island.sample(p[0], p[1]); return { x: p[0], z: p[1], t: names[s.tier], y: +s.y.toFixed(1) }; });
});
console.log('fair inner:', F.map((p) => `(${p.x},${p.z})${p.t}${p.y}`).join('  '));
await browser.close();
