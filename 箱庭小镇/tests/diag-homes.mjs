// diag-homes.mjs — per-zone home distribution + key screenshots.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8018/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const r = await page.evaluate(() => {
  const R = window.__town;
  const out = { byZone: {}, byZoneKind: {}, farZoneHomes: 0 };
  const roads = R.Roads;
  function nearestZone(x, z) {
    let best = Infinity, zone = '?';
    for (const c of roads.corridors) {
      if (!c.pts || c.pts.length < 2) continue;
      for (let i = 0; i < c.pts.length - 1; i++) {
        const a = c.pts[i], b = c.pts[i + 1];
        const ax = a[0], az = a[2] !== undefined ? a[2] : a[1];
        const bx = b[0], bz = b[2] !== undefined ? b[2] : b[1];
        const dx = bx - ax, dz = bz - az;
        const l2 = dx * dx + dz * dz || 1e-6;
        let t = ((x - ax) * dx + (z - az) * dz) / l2;
        t = t < 0 ? 0 : (t > 1 ? 1 : t);
        const px = ax + dx * t, pz = az + dz * t;
        const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d2 < best) { best = d2; zone = c.zone || 'town'; }
      }
    }
    return { zone, d: Math.sqrt(best) };
  }
  R.Layout.root.traverse((o) => {
    if (o.isGroup && o.userData && o.userData.kind && o.parent) {
      const { zone, d } = nearestZone(o.position.x, o.position.z);
      out.byZone[zone] = (out.byZone[zone] || 0) + 1;
      out.byZoneKind[zone] = out.byZoneKind[zone] || {};
      out.byZoneKind[zone][o.userData.kind] = (out.byZoneKind[zone][o.userData.kind] || 0) + 1;
      if (d > 26) out.farZoneHomes++;
    }
  });
  return out;
});
console.log('byZone:', JSON.stringify(r.byZone));
console.log('byZoneKind:', JSON.stringify(r.byZoneKind, null, 1));
console.log('farZoneHomes(>26 from any road):', r.farZoneHomes);

// screenshots at key views
const views = [['overview', 12.5], ['harbour', 12.5], ['plaza', 17.5], ['hill', 20.5]];
for (const [v, h] of views) {
  await page.evaluate(([vv, hh]) => {
    window.__town.setView(vv, 0); window.__town.App.setHours(hh); window.__town.App.renderNow();
  }, [v, h]);
  await page.waitForTimeout(300);
  await page.screenshot({ path: new URL(`./shots/zone_${v}_${h}.png`, import.meta.url).pathname });
}
console.log('shots saved');
await browser.close();
