// diag2.mjs — debug night glow + audio boot error.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', (e) => errs.push('PAGEERROR: ' + e.message + '\n' + (e.stack || '')));
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const glow = await page.evaluate(() => {
  const T = window.TOWN;
  window.__town.App.setHours(22.5);
  window.__town.App.renderNow();
  const nm = T.Mat.nightMats;
  const lit = nm.filter((e) => e.mat.emissiveIntensity > 0).length;
  return {
    lampF: T.Env.lampF, nightF: T.Env.nightF, hours: T.Env.hours,
    nightMats: nm.length, lit,
    sample: nm.slice(0, 4).map((e) => ({ name: e.mat.name, on: e.profile.on, max: e.profile.max, emissive: e.mat.emissiveIntensity })),
    hasMatWindow: typeof T.Mat.window === 'function',
    buildingWindowNames: [],
  };
});
console.log('[diag2] glow:', JSON.stringify(glow, null, 2));

// audio boot with error stack
const audio = await page.evaluate(() => {
  const T = window.TOWN;
  const out = { ready: false, stats: null };
  try {
    document.getElementById('scene').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2, button: 0 }));
    out.ready = !!(T.Audio && T.Audio.ready);
    if (T.Audio && T.Audio.stats) out.stats = T.Audio.stats();
  } catch (e) { out.threw = e.message; }
  return out;
});
console.log('[diag2] audio:', JSON.stringify(audio, null, 2));
await page.waitForTimeout(500);
console.log('[diag2] errors:', JSON.stringify(errs, null, 2));
await browser.close();
