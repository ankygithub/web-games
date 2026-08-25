// verify-farview.mjs — confirm the zoomed-out overview is clear (fog fix).
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });
const r = await page.evaluate(() => {
  const R = window.__town;
  R.setView('overview', 0); // far zoomed-out view of the whole island
  const out = {};
  for (const h of [12.5, 18.9]) {
    R.App.setHours(h);
    R.App.renderNow();
    out[h] = R.capture();
  }
  return out;
});
console.log('overview noon :', JSON.stringify({ meanLum: r[12.5].meanLum, warmth: r[12.5].warmth, colors: r[12.5].colors, drawCalls: r[12.5].drawCalls }));
console.log('overview dusk :', JSON.stringify({ meanLum: r[18.9].meanLum, warmth: r[18.9].warmth, colors: r[18.9].colors }));
// a fogged-out frame would be uniformly dark navy (~#0d1330 => lum ~20, low colors). Clear frame = higher lum + many colors.
console.log('verdict:', (r[12.5].meanLum > 120 && r[12.5].colors > 60) ? 'FAR VIEW CLEAR (not fogged)' : 'STILL FOGGED');
await browser.close();
