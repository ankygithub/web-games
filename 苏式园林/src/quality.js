// ============================================================================
// quality.js —— 4 档画质：首屏自动检测 + 运行时自适应 + URL 覆盖。
// 档位控制多维度（分辨率/阴影/后处理/密度/精度），非只调分辨率。
// ============================================================================
import { QUALITY, DEFAULTS, detectQuality } from './config.js';

let state = {
  key: 'high', params: QUALITY.high,
  adaptive: true, fps: [], lastSwitch: 0, userSet: false,
};

export function getQuality() { return { key: state.key, params: state.params }; }
export function setAdaptive(ctx, b) { state.adaptive = b; }
export function currentKey() { return state.key; }

export function applyQuality(ctx, key) {
  if (!QUALITY[key]) key = 'high';
  state.key = key;
  state.params = QUALITY[key];
  state.userSet = true;
  const renderer = ctx.renderer;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * state.params.resScale);
  renderer.shadowMap.enabled = !!state.params.shadows;
  // 广播给各模块（重建或按倍率缩放粒子/密度）
  ctx.world && ctx.world.onQuality && ctx.world.onQuality(state.params);
  if (ctx.world && ctx.world.ui) ctx.world.ui.onQuality && ctx.world.ui.onQuality(state.key);
}

export function initQuality(ctx) {
  const up = new URLSearchParams(location.search);
  const q = up.get('q');
  const key = q && QUALITY[q] ? q : detectQuality();
  applyQuality(ctx, key);
  state.userSet = !!q;
}

// 运行时自适应：滚动 FPS 窗口，持续低帧降档 / 持续高帧升档（带冷却防抖）
export function tickQuality(ctx, dt) {
  if (!state.adaptive) return;
  const fps = 1 / Math.max(dt, 1e-4);
  state.fps.push(fps);
  if (state.fps.length > 90) state.fps.shift();
  const now = performance.now();
  if (state.fps.length < 60 || now - state.lastSwitch < 9000) return;
  const avg = state.fps.reduce((a, b) => a + b, 0) / state.fps.length;
  const order = ['low', 'medium', 'high', 'ultra'];
  const idx = order.indexOf(state.key);
  if (avg < 36 && idx > 0) {
    applyQuality(ctx, order[idx - 1]);
    state.lastSwitch = now; state.fps.length = 0;
  } else if (avg > 55 && idx < order.length - 1 && !state.userSet) {
    applyQuality(ctx, order[idx + 1]);
    state.lastSwitch = now; state.fps.length = 0;
  }
}

export { QUALITY, DEFAULTS };
