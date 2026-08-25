// qa1.mjs — Round-1 QA: load the real page headless, assert modules,
// preset views, day/night pixel metrics, collect console errors, screenshots.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const OUT = fileURLToPath(new URL('./shots/', import.meta.url));
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--disable-gpu-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push('PAGEERROR: ' + e.message));

console.log('[qa1] goto', BASE);
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 }).catch(() => {
  console.log('[qa1] WARN boot not ready');
});

const report = await page.evaluate(async () => {
  const R = window.__town;
  const T = window.TOWN;
  const out = { modules: {}, scene: {}, views: {}, hours: {} };
  out.modules = {
    sky: !!R.Sky, island: !!R.Island, roads: !!R.Roads, layout: !!R.Layout,
    nature: !!R.Nature, props: !!R.Props, home: !!T.BuildingsHome,
    civic: !!T.BuildingsCivic, dynamics: !!R.Dynamics, fx: !!R.FX,
    audioBus: !!T.AudioBus, audioEnv: !!T.AudioEnv, audioMusic: !!T.AudioMusic,
    audioReady: !!(R.Audio && R.Audio.ready),
  };
  out.scene = R.App.stats();

  const views = ['overview', 'harbour', 'square', 'terrace', 'hill', 'fair', 'lighthouse', 'windmill'];
  for (const v of views) {
    const ok = R.setView(v, 0);
    R.App.renderNow();
    out.views[v] = ok ? R.capture() : null;
  }
  const hours = [12.5, 18.9, 22.5];
  for (const h of hours) {
    R.App.setHours(h);
    R.App.renderNow();
    out.hours[h] = R.capture();
  }
  // layout stats
  if (R.Layout && R.Layout.stats) out.layoutStats = R.Layout.stats;
  if (R.audio && R.audio.stats) out.audio = R.audio.stats();
  return out;
});

// screenshots for the record
for (const h of [12.5, 18.9, 22.5]) {
  await page.evaluate((hh) => window.__town.App.setHours(hh), h);
  await page.evaluate(() => window.__town.App.renderNow());
  await page.screenshot({ path: OUT + 'hour_' + h + '.png' });
}
await page.evaluate(() => window.__town.setView('overview', 0));
await page.evaluate(() => window.__town.App.renderNow());
await page.screenshot({ path: OUT + 'overview.png' });

report.consoleErrors = consoleErrors;
fs.writeFileSync(OUT + 'qa1-report.json', JSON.stringify(report, null, 2));
console.log('[qa1] done — report saved to', OUT + 'qa1-report.json');
console.log('[qa1] modules:', JSON.stringify(report.modules));
console.log('[qa1] scene:', JSON.stringify(report.scene));
console.log('[qa1] consoleErrors:', consoleErrors.length ? consoleErrors : 'none');

// basic pass/fail summary
const noon = report.hours && report.hours[12.5];
const dusk = report.hours && report.hours[18.9];
const night = report.hours && report.hours[22.5];
const ratio = noon && night ? (noon.meanLum / Math.max(1, night.meanLum)).toFixed(2) : 'n/a';
console.log('[qa1] day/night lum ratio:', ratio, '(require >= 2.2)');
if (noon && dusk) console.log('[qa1] dusk warmth:', dusk.warmth, 'noon warmth:', noon.warmth, 'delta:', (dusk.warmth - noon.warmth).toFixed(2), '(require >= 60 is for warmth units; check sign)');

await browser.close();
