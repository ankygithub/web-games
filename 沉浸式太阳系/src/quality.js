// 多维度质量档 + 首屏自动检测 + 运行时自适应 + URL 参数覆盖（最佳实践 2.4）

const TIERS = {
  low:    { resScale: 0.72, dprCap: 1,   farStars: 900,  nearStars: 250, dust: 140, asteroids: 900,  dofTaps: 12, bloomLevels: 4, ambientOk: true },
  medium: { resScale: 0.88, dprCap: 1.5, farStars: 1800, nearStars: 450, dust: 280, asteroids: 1800, dofTaps: 16, bloomLevels: 5, ambientOk: true },
  high:   { resScale: 1.0,  dprCap: 2,   farStars: 2600, nearStars: 700, dust: 420, asteroids: 2600, dofTaps: 22, bloomLevels: 6, ambientOk: true },
};

const URL = new URLSearchParams(location.search);

// 首屏自动选档：移动端->low；显存/内存/像素不足->medium；否则 high
export function detectQuality() {
  const ua = navigator.userAgent || '';
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  if (URL.get('q')) return TIERS[URL.get('q')] ? URL.get('q') : 'high';
  if (mobile) return 'low';
  const px = (screen.width * screen.height * (window.devicePixelRatio || 1));
  const mem = navigator.deviceMemory || 8;
  if (px > 4200000 || mem <= 4) return 'medium';
  return 'high';
}

export function makeQuality(key) {
  const t = TIERS[key] || TIERS.high;
  return { key, ...t };
}

// 运行时自适应：滚动 FPS 窗口，持续低帧降分辨率、持续高帧恢复（带冷却防抖）
export function makeAdaptive(setRes) {
  const samples = [];
  let cooledAt = 0;
  let level = 0; // 0=基准, -1/-2 降, +1 升
  return {
    tick(fps, now) {
      samples.push(fps);
      if (samples.length > 60) samples.shift();
      if (samples.length < 60 || now - cooledAt < 4000) return null;
      const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
      cooledAt = now;
      if (avg < 38 && level > -2) { level--; setRes(level); return 'down'; }
      if (avg > 55 && level < 1)  { level++; setRes(level); return 'up'; }
      return null;
    },
    get level() { return level; },
  };
}

export function urlParam(k) {
  const v = URL.get(k);
  if (v === null || v === '') return null;
  return v;
}
