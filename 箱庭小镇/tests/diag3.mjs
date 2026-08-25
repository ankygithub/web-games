// diag3.mjs — manually drive Mat.updateNight and watch emissiveIntensity.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const r = await page.evaluate(async () => {
  const T = window.TOWN;
  const out = {};
  // 1. frame running? check a counter via rAF
  out.rafCount = await new Promise((res) => { let n = 0; const f = () => { if (++n >= 30) res(n); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  // 2. Env + manual updateNight
  T.Env.lampF = 1;
  T.Mat.updateNight(1, 1);
  const nm = T.Mat.nightMats;
  out.afterManual = { len: nm.length, lit: nm.filter((e) => e.mat.emissiveIntensity > 0).length };
  out.first5 = nm.slice(0, 5).map((e) => e.mat.emissiveIntensity);
  // 3. wait 500ms with the real frame loop driving lampF=1
  T.Env.lampF = 1;
  await new Promise((res) => setTimeout(res, 700));
  out.afterWait = { lit: nm.filter((e) => e.mat.emissiveIntensity > 0).length, first5: nm.slice(0, 5).map((e) => e.mat.emissiveIntensity), lampF: T.Env.lampF };
  // 4. is frame() actually the setAnimationLoop? check Ticker ran (cars)
  const scene = T.Stage.scene;
  let car = null;
  if (scene) scene.traverse((o) => { if (!car && o.isMesh && o.userData && o.userData.kind === 'car') car = o; });
  out.carPos = car ? (car.position.x + car.position.z) : 'no car';
  await new Promise((res) => setTimeout(res, 500));
  out.carPos2 = car ? (car.position.x + car.position.z) : 'no car';
  return out;
});
console.log(JSON.stringify(r, null, 2));
await browser.close();
