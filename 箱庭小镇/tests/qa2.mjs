// qa2.mjs — Round-2 comprehensive QA: animation stability, dynamics motion,
// night glow, audio gesture boot, day/night metrics, screenshots.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const OUT = fileURLToPath(new URL('./shots/', import.meta.url));
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--disable-gpu-sandbox', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push('PAGEERROR: ' + e.message));

console.log('[qa2] goto', BASE);
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const results = {};
const check = (name, ok, detail) => { results[name] = { ok: !!ok, detail: detail === undefined ? (ok ? 'PASS' : 'FAIL') : detail }; };

// ---- 1. module presence + scene stats ----
const mods = await page.evaluate(() => {
  const T = window.TOWN, R = window.__town;
  const names = ['Sky', 'Island', 'Roads', 'Layout', 'Nature', 'Props', 'Dynamics', 'FX', 'AudioBus', 'AudioEnv', 'AudioMusic'];
  const all = names.every((n) => !!T[n]);
  const home = !!T.BuildingsHome && !!T.BuildingsCivic;
  return { all, home, stats: R.App.stats(), layout: R.Layout.stats };
});
check('modules.all', mods.all && mods.home);
check('scene.tris', mods.stats.tris > 50000, mods.stats.tris + ' tris');
check('scene.meshes', mods.stats.meshes > 200, mods.stats.meshes + ' meshes');
check('layout.homes', (mods.layout.byKind ? Object.values(mods.layout.byKind).reduce((a, b) => a + b, 0) : 0) >= 15,
  JSON.stringify(mods.layout.byKind));

// ---- 2. animation stability (90 frames, no errors) ----
await page.evaluate(() => new Promise((res) => {
  let n = 0;
  const loop = () => { if (++n >= 90) { res(); return; } requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}));
check('anim.noErrors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));

// ---- 3. dynamics actually move ----
const moved = await page.evaluate(() => {
  const R = window.__town;
  const scene = R.App && R.App.stats ? window.TOWN.Stage.scene : null;
  if (!scene) return null;
  const dyn = (scene.getObjectByName && scene.getObjectByName('dynamics')) || R.Dynamics.root;
  if (!dyn) return null;
  const grab = (obj) => {
    const v = new THREE.Vector3();
    obj.getWorldPosition(v);
    return v.x + v.y + v.z;
  };
  // find a moving mesh (car / boat / seagull)
  let mover = null;
  dyn.traverse((o) => { if (!mover && o.isMesh && o.userData && o.userData.kind === 'car') mover = o; });
  if (!mover) dyn.traverse((o) => { if (!mover && o.isMesh) mover = o; });
  if (!mover) return null;
  const a = grab(mover);
  return new Promise((res) => {
    setTimeout(() => { const b = grab(mover); res({ a, b, moved: Math.abs(b - a) > 1e-4 }); }, 600);
  });
});
check('dynamics.move', !!(moved && moved.moved), JSON.stringify(moved));

// ---- 4. night glow: windows + lamps + halos (after a frame applies the new hour) ----
await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const nightGlow = await page.evaluate(() => {
  window.__town.App.setHours(22.5);
  window.__town.App.renderNow();
  return new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const T = window.TOWN;
    const lit = T.Mat.nightMats.filter((e) => e.mat.emissiveIntensity > 0).length;
    const halosVisible = T.halos.filter((h) => h.s.visible).length;
    res({ lit, halosVisible, lampF: T.Env.lampF });
  })));
});
check('night.glowMats', nightGlow.lit > 5, 'lit materials ' + nightGlow.lit + ' lampF ' + nightGlow.lampF);
check('night.halos', nightGlow.halosVisible > 10, 'halos ' + nightGlow.halosVisible);

// ---- 5. audio boots on a real click + mood follows hours ----
await page.mouse.click(640, 360);
await page.waitForTimeout(200);
const audio = await page.evaluate(() => {
  const T = window.TOWN;
  const after = { ready: !!(T.Audio && T.Audio.ready) };
  let mood = null;
  if (T.AudioMusic && T.AudioMusic.stats) {
    T.Audio.setHours(12.5);
    mood = { noon: T.AudioMusic.stats().mood };
    T.Audio.setHours(22.5);
    mood.night = T.AudioMusic.stats().mood;
  }
  return { after, mood };
});
check('audio.readyAfterGesture', audio.after.ready, JSON.stringify(audio.after));
check('audio.moodFollowsHours', audio.mood && audio.mood.noon !== audio.mood.night, JSON.stringify(audio.mood));

// ---- 6. day/night metrics ----
const metrics = await page.evaluate(() => {
  const R = window.__town;
  const grab = (h) => { R.App.setHours(h); R.App.renderNow(); return R.capture(); };
  const noon = grab(12.5), dusk = grab(18.9), night = grab(22.5);
  return { noon, dusk, night };
});
const ratio = (metrics.noon.meanLum / Math.max(1, metrics.night.meanLum)).toFixed(2);
check('metric.dayNightRatio', parseFloat(ratio) >= 2.2, 'ratio ' + ratio);
check('metric.duskWarmer', metrics.dusk.warmth > metrics.noon.warmth + 10,
  'dusk ' + metrics.dusk.warmth + ' vs noon ' + metrics.noon.warmth);
check('metric.nightHasLight', metrics.night.colors > 100, 'night colors ' + metrics.night.colors);

// ---- 7. screenshots ----
for (const h of [12.5, 18.9, 22.5]) {
  await page.evaluate((hh) => { window.__town.App.setHours(hh); window.__town.App.renderNow(); }, h);
  await page.screenshot({ path: OUT + 'r2_hour_' + h + '.png' });
}
await page.evaluate(() => { window.__town.setView('harbour', 0); window.__town.App.renderNow(); });
await page.screenshot({ path: OUT + 'r2_harbour.png' });
await page.evaluate(() => { window.__town.setView('fair', 0); window.__town.App.renderNow(); });
await page.screenshot({ path: OUT + 'r2_fair.png' });

// ---- final console error audit ----
check('audit.noConsoleErrors', consoleErrors.length === 0, consoleErrors.slice(0, 8).join(' | '));

const report = { results, metrics: { ratio, duskWarmth: metrics.dusk.warmth, noonWarmth: metrics.noon.warmth }, consoleErrors };
fs.writeFileSync(OUT + 'qa2-report.json', JSON.stringify(report, null, 2));
console.log('[qa2] report ->', OUT + 'qa2-report.json');
let fails = 0;
for (const [k, v] of Object.entries(results)) {
  if (!v.ok) fails++;
  console.log(`[qa2] ${v.ok ? 'PASS' : 'FAIL'} ${k}: ${v.detail}`);
}
console.log('[qa2] verdict:', fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
await browser.close();
process.exit(fails === 0 ? 0 : 1);
