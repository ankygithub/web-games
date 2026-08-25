// diag10.mjs — probe inland terrace crossing above the south-east bay.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });
const CAND = [[36,-14],[34,-16],[32,-18],[30,-18],[28,-18],[26,-18],[24,-18],[22,-18],[20,-18],[18,-18],[16,-20],[14,-22],[12,-24],[10,-26],[8,-28],[6,-30],[4,-32],[0,-32]];
const out = await page.evaluate((CAND) => {
  const R = window.__town; const names = ['S', 'Q', 'F', 'T', 'E', 'K', 'H'];
  return CAND.map((p) => { const s = R.Island.sample(p[0], p[1]); return { x: p[0], z: p[1], t: names[s.tier], y: +s.y.toFixed(1) }; });
}, CAND);
console.log(out.map((p) => `(${p.x},${p.z})${p.t}${p.y}`).join('  '));
await browser.close();
