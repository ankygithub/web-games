// diag1.mjs — diagnose home placement: per-corridor validity of offset spots.
import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8020/index.html';

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__town && window.__town.App && window.__town.App.ready, { timeout: 90000 });

const out = await page.evaluate(() => {
  const R = window.__town;
  const corr = (R.Roads && R.Roads.corridors) || [];
  const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
  function polylineLen(pts) {
    let len = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      len += Math.hypot(b[0] - a[0], (b[2] !== undefined ? b[2] : b[1]) - (a[2] !== undefined ? a[2] : a[1]));
    }
    return len;
  }
  function pointAlong(pts, dist) {
    let acc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const seg = Math.hypot(b[0] - a[0], (b[2] !== undefined ? b[2] : b[1]) - (a[2] !== undefined ? a[2] : a[1]));
      if (acc + seg >= dist || i === pts.length - 2) {
        const t = seg > 0 ? (dist - acc) / seg : 0;
        const dx = b[0] - a[0], dz = (b[2] !== undefined ? b[2] : b[1]) - (a[2] !== undefined ? a[2] : a[1]);
        return { x: a[0] + dx * t, z: (a[2] !== undefined ? a[2] : a[1]) + dz * t, dx, dz };
      }
      acc += seg;
    }
    return { x: pts[0][0], z: pts[0][2] !== undefined ? pts[0][2] : pts[0][1], dx: 0, dz: 0 };
  }
  const res = [];
  for (const c of corr) {
    if (!c.pts || c.pts.length < 6 || c.halfW < 1) { res.push({ name: c.name, skip: 'short' }); continue; }
    const total = polylineLen(c.pts);
    let okCount = 0, landCount = 0, spots = [];
    let along = 0, i = 0;
    while (along < total - 4 && spots.length < 6) {
      const p = pointAlong(c.pts, along);
      const side = (i % 2 === 0) ? 1 : -1;
      const off = c.halfW + 2.0;
      const x = p.x + (-p.dz) * off * side;
      const z = p.z + (p.dx) * off * side;
      const s = R.Island.sample(x, z);
      const fs = R.Island.flatSpot(x, z, 5.5, 5.2, 0);
      if (s && s.land) landCount++;
      if (fs && fs.ok && fs.spread <= 0.9 && s && s.land) okCount++;
      spots.push({ x: +x.toFixed(1), z: +z.toFixed(1), land: !!(s && s.land), tier: s ? s.tier : -1, y: s ? +s.y.toFixed(1) : 0, fs: fs.ok, spread: fs.ok ? +fs.spread.toFixed(2) : null });
      along += 8.5;
      i++;
    }
    res.push({ name: c.name, len: +total.toFixed(0), halfW: +c.halfW.toFixed(1), tierY: +c.tier.toFixed(1), land: landCount, ok: okCount, spots });
  }
  return { corridors: corr.length, homes: (R.Layout.stats || {}).byKind, res };
});
console.log(JSON.stringify(out, null, 2));
await browser.close();
