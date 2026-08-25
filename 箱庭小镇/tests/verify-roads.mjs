// verify-roads.mjs — check zone roads sit on the right tiers + civic anchors on land + homes distribution.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8018/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const r = await page.evaluate(async () => {
  const R = window.__town;
  const out = { corridors: [], civic: [], plaza: null, layout: null };
  // corridors: sample each road point's tier; report off-zone points
  for (const c of R.Roads.corridors) {
    if (!c.pts) continue;
    const tiers = [];
    let water = 0, off = 0;
    for (const p of c.pts) {
      const s = R.Island.sample(p[0], p[2]);
      tiers.push(s.land ? s.tier : 0);
      if (!s.land) water++;
    }
    // expected tier by zone
    const expect = { main: 3, terrace: 4, harbour: 1, fair: 2, town: 3, hill: 5 };
    const et = expect[c.zone] || 3;
    const avg = tiers.reduce((a, b) => a + b, 0) / tiers.length;
    off = tiers.filter((t) => t && Math.abs(t - et) > 1).length;
    out.corridors.push({ name: c.name, zone: c.zone, pts: c.pts.length, avgTier: +avg.toFixed(2), water, off });
  }
  out.plaza = { x: +R.Roads.PLAZA.x.toFixed(1), z: +R.Roads.PLAZA.z.toFixed(1),
    tier: R.Island.sample(R.Roads.PLAZA.x, R.Roads.PLAZA.z).tier };
  // civic anchors on land?
  out.civic = [];
  const rc = R.Layout.root;
  if (rc) {
    rc.traverse((o) => {
      if (o.isGroup && o.name && /^civ_(townhall|church|lighthouse|windmill|watermill|observatory|gate|library|market|warehouse)$/.test(o.name)) {
        const s = R.Island.sample(o.position.x, o.position.z);
        out.civic.push({ name: o.name, land: s.land, tier: s.tier });
      }
    });
  }
  if (R.Layout.stats) out.layout = R.Layout.stats;
  // far overview
  R.setView('overview', 0); R.App.setHours(12.5); R.App.renderNow();
  out.overview = R.capture();
  return out;
});
console.log(JSON.stringify(r, null, 1));
await page.evaluate(() => { window.__town.setView('overview', 0); window.__town.App.setHours(12.5); window.__town.App.renderNow(); });
await page.screenshot({ path: new URL('./shots/roads_overview.png', import.meta.url).pathname });
console.log('[roads] pageErrors:', errs.length ? errs : 'none');
await browser.close();
