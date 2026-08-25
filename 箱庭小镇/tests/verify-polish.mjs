// verify-polish.mjs — check balloon drift, island height, home density, far view.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const OUT = fileURLToPath(new URL('./shots/', import.meta.url));
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const r = await page.evaluate(async () => {
  const R = window.__town;
  const out = {};
  // 1. island: max interior height + tier at center
  let maxY = -99;
  for (let gx = -50; gx <= 50; gx += 10) for (let gz = -50; gz <= 50; gz += 10) {
    const s = R.Island.sample(gx, gz);
    if (s.land && s.y > maxY) maxY = s.y;
  }
  out.islandMaxY = +maxY.toFixed(1);
  const c = R.Island.sample(0, 0);
  out.center = { y: +c.y.toFixed(1), tier: c.tier };

  // 2. balloon exists + drifts
  const scene = window.TOWN.Stage.scene;
  let balloon = null;
  scene.traverse((o) => { if (!balloon && o.isGroup && o.name === 'balloon') balloon = o; });
  out.hasBalloon = !!balloon;
  if (balloon) {
    const p0 = { x: balloon.position.x, y: balloon.position.y, z: balloon.position.z };
    await new Promise((res) => setTimeout(res, 1500));
    const p1 = { x: balloon.position.x, y: balloon.position.y, z: balloon.position.z };
    out.balloonMoved = Math.hypot(p1.x - p0.x, p1.z - p0.z) > 0.1;
    out.balloonPos = p1;
  }

  // 3. layout stats
  if (R.Layout.stats) out.layout = R.Layout.stats;

  // 4. far overview clear
  R.setView('overview', 0); R.App.setHours(12.5); R.App.renderNow();
  out.overview = R.capture();
  return out;
});

console.log(JSON.stringify(r, null, 2));
await page.evaluate(() => { window.__town.setView('overview', 0); window.__town.App.setHours(12.5); window.__town.App.renderNow(); });
await page.screenshot({ path: OUT + 'polish_overview.png' });
await page.evaluate(() => { window.__town.setView('harbour', 0); window.__town.App.setHours(12.5); window.__town.App.renderNow(); });
await page.screenshot({ path: OUT + 'polish_harbour.png' });
console.log('[polish] pageErrors:', errs.length ? errs : 'none');
await browser.close();
