// verify-ocean.mjs — island in vast ocean: horizon clean, far islands, no mountain cup.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8018/index.html';
import { fileURLToPath } from 'node:url';
const OUT = fileURLToPath(new URL('./shots/', import.meta.url));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

async function shot(name, setup, hour) {
  const r = await page.evaluate(([s, h]) => {
    const R = window.__town;
    const cam = (window.TOWN.Stage && window.TOWN.Stage.camera) || R.Stage.camera;
    const orbit = window.__town.orbit; // may be undefined
    try { new Function('cam', 'o', 'R', s)(cam, orbit, R); } catch (e) { /* ignore */ }
    R.App.setHours(h); R.App.renderNow();
    return R.capture();
  }, [setup, hour]);
  await page.waitForTimeout(250);
  await page.screenshot({ path: OUT + name + '.png' });
  return r;
}

// 1) overview — island small in a wide sea
const ov = await shot('ocean_overview', `R.setView('overview', 0);`, 12.5);
console.log('overview:', JSON.stringify({ lum: Math.round(ov.meanLum), colors: ov.colors, skyFrac: +ov.brightSkyFrac.toFixed(2), bright: +ov.brightFrac.toFixed(2) }));

// 2) low horizon looking south across open sea (distant islands + sea to horizon)
const low = await shot('ocean_low_horizon', `cam.position.set(0, 22, -150); if (o) o.target.set(0, 0, 40); cam.lookAt(0, 0, 40);`, 12.5);
console.log('low_horizon:', JSON.stringify({ lum: Math.round(low.meanLum), colors: low.colors, skyFrac: +low.brightSkyFrac.toFixed(2) }));

// 3) dusk low horizon — warm haze + far islands
const dusk = await shot('ocean_low_dusk', `cam.position.set(0, 22, -150); if (o) o.target.set(0, 0, 40); cam.lookAt(0, 0, 40);`, 19.5);
console.log('dusk_low:', JSON.stringify({ lum: Math.round(dusk.meanLum), warmth: +dusk.warmth.toFixed(1), colors: dusk.colors }));

// 4) night — stars visible, no black band
const night = await shot('ocean_night', `cam.position.set(0, 22, -150); if (o) o.target.set(0, 0, 40); cam.lookAt(0, 0, 40);`, 23.8);
console.log('night:', JSON.stringify({ lum: Math.round(night.meanLum), colors: night.colors }));

console.log('pageErrors:', errs.length ? errs : 'none');
await browser.close();
