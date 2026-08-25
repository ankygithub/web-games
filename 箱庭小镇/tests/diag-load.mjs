import pw from 'file:///C:/Program Files/nodejs/node_modules/playwright/index.js';
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:8018/index.html';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle'] });
const page = await browser.newPage();
const logs = [];
page.on('console', (m) => logs.push('[console] ' + m.type() + ': ' + m.text()));
page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(4000);
const st = await page.evaluate(() => {
  const T = window.TOWN;
  return {
    ready: !!(window.__town && window.__town.App && window.__town.App.ready),
    sunLight: !!(T.Stage && T.Stage.sunLight),
    sky: !!(T.Sky && T.Sky.root),
    skyChildren: T.Sky && T.Sky.root ? T.Sky.root.children.map((c) => c.name || 'mesh') : [],
    islandSea: !!(T.Island && T.Island.seaMesh),
    islandSeaFar: !!(T.Island && T.Island.seaFar),
    stats: (T.Sky && T.Sky.stats) ? T.Sky.stats() : null,
  };
});
console.log('STATE:', JSON.stringify(st, null, 1));
console.log('LOGS:');
console.log(logs.join('\n') || '(none)');
await browser.close();
