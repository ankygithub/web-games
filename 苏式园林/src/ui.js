// ============================================================================
// ui.js —— DOM HUD / 设置面板绑定。
// 构建四时/昼夜/天气/画质 chips + 各类开关(tog) + 音量滑杆，全部转发到
// world.controls；顶部 #state 文本（季/时/天）仅在变化时写 DOM；
// #stats 每 ~0.5s 刷新一次 FPS/绘制调用/几何体数。
// 导出 init/update/togglePanel/toggleHidden；并在 world.mods['ui'] 上挂出
// togglePanel/toggleHidden（input.js 的 Esc/H 键经此调用），
// world.ui.onQuality 供 quality.js 画质切换时同步高亮。
// ============================================================================
import {
  SEASON_NAMES, TIME_NAMES, WEATHER_NAMES, QUALITY, DEFAULTS, TIME_KEY,
} from './config.js';

let ctxRef = null;
const $ = (id) => document.getElementById(id);

const qKeys = Object.keys(QUALITY); // ['low','medium','high','ultra']
const seasonRefs = [], timeRefs = [], weatherRefs = [], qRefs = [];

// 开关状态（本地兜底；labels/tour/mute 尽量从 world 读回）
const togState = {
  cycle: DEFAULTS.autoCycle, adapt: DEFAULTS.adaptive,
  labels: DEFAULTS.labels, tour: DEFAULTS.tour, mute: DEFAULTS.muted,
};
const togLast = {};
let lastStateStr = '';
let statsAcc = 0;

/* ------------------------------------------------------- 构建控件 */

function buildChips(id, items, onPick) {
  const box = $(id);
  if (!box) return [];
  const refs = [];
  items.forEach((item, i) => {
    const el = document.createElement('div');
    el.className = 'chip';
    el.textContent = (typeof item === 'string') ? item : item.label;
    const key = (typeof item === 'string') ? i : item.key;
    el.addEventListener('click', () => onPick(key));
    box.appendChild(el);
    refs.push(el);
  });
  return refs;
}

function setChip(refs, idx) {
  refs.forEach((el, i) => el.classList.toggle('on', i === idx));
}

function bindRange(id, vid, init, onInput) {
  const el = $(id), vEl = $(vid);
  if (!el) return;
  el.value = init;
  if (vEl) vEl.textContent = Math.round(init * 100);
  el.addEventListener('input', () => {
    const v = parseFloat(el.value);
    if (vEl) vEl.textContent = Math.round(v * 100);
    onInput(v);
  });
}

function bindTog(id, getVal, onToggle) {
  const el = $(id);
  if (!el) return;
  el.addEventListener('click', () => {
    onToggle();
    el.classList.toggle('on', !!getVal());
  });
}

/* ------------------------------------------------------- 状态同步 */

function nearestIdx(v, keys) {
  let bi = 0, bd = Infinity;
  keys.forEach((k, i) => { const d = Math.abs(k - v); if (d < bd) { bd = d; bi = i; } });
  return bi;
}

// 四时/昼夜/天气/画质 chips 高亮（由 onEnvChanged / onQuality 触发，避免每帧刷）
function syncChips() {
  const ENV = ctxRef.ENV;
  const si = ((Math.round(ENV.season) % 4) + 4) % 4;
  const ti = nearestIdx(ENV.time, ctxRef.TIME_KEY || TIME_KEY);
  const wi = ENV.weather >= 0.5 ? 1 : 0;
  const qi = qKeys.indexOf(ctxRef.quality && ctxRef.quality.key);
  setChip(seasonRefs, si);
  setChip(timeRefs, ti);
  setChip(weatherRefs, wi);
  setChip(qRefs, qi);
}

// quality.js 画质切换时回调：仅刷画质 chip
function onQuality(key) {
  setChip(qRefs, qKeys.indexOf(key));
}

// 开关状态（仅变化时写 DOM）
function syncToggles(force) {
  const w = ctxRef.world;
  const checks = {
    'tog-cycle': togState.cycle,
    'tog-adapt': togState.adapt,
    'tog-labels': (w.labels && typeof w.labels.active !== 'undefined') ? !!w.labels.active : togState.labels,
    'tog-tour': !!(w.tour && w.tour.active),
    'tog-mute': (w.audio && typeof w.audio.muted !== 'undefined') ? !!w.audio.muted : togState.mute,
  };
  for (const id in checks) {
    const v = !!checks[id];
    if (force || togLast[id] !== v) {
      togLast[id] = v;
      const el = $(id);
      if (el) el.classList.toggle('on', v);
    }
  }
}

/* ------------------------------------------------------- 面板/隐藏 */

export function togglePanel() {
  const p = $('panel');
  if (p) p.classList.toggle('on');
}

export function toggleHidden() {
  const on = !document.body.classList.contains('hid');
  document.body.classList.toggle('hid', on);
  // 纯观赏模式：隐藏全部 UI（透明度 + 不可交互）
  for (const id of ['hud', 'labels', 'panel', 'cog']) {
    const el = $(id);
    if (!el) continue;
    el.classList.toggle('fade0', on);
    el.style.visibility = on ? 'hidden' : '';
  }
}

/* ------------------------------------------------------- 顶部状态 */

function updateState() {
  const ENV = ctxRef.ENV;
  const names = ctxRef.names || { SEASON_NAMES, TIME_NAMES, WEATHER_NAMES };
  const seasonName = names.SEASON_NAMES[((Math.round(ENV.season) % 4) + 4) % 4];
  const timeName = names.TIME_NAMES[nearestIdx(ENV.time, ctxRef.TIME_KEY || TIME_KEY)];
  const weatherName = names.WEATHER_NAMES[ENV.weather >= 0.5 ? 1 : 0];
  const s = `${seasonName}|${timeName}|${weatherName}`;
  if (s === lastStateStr) return; // 仅变化时写 DOM
  lastStateStr = s;
  $('s-season').textContent = seasonName;
  $('s-time').textContent = timeName;
  $('s-weather').textContent = weatherName;
}

/* ------------------------------------------------------- 模块入口 */

export function init(ctx) {
  ctxRef = ctx;
  const c = ctx.world.controls;

  seasonRefs.push(...buildChips('ch-season', SEASON_NAMES, (i) => c.setSeason(i)));
  timeRefs.push(...buildChips('ch-time', TIME_NAMES, (i) => c.setTimePreset(i)));
  weatherRefs.push(...buildChips('ch-weather', WEATHER_NAMES, (i) => c.setWeather(i)));
  qRefs.push(...buildChips('ch-q', qKeys.map((k) => ({ label: QUALITY[k].label, key: k })), (k) => c.setQuality(k)));

  bindTog('tog-cycle', () => togState.cycle, () => { togState.cycle = !togState.cycle; c.setAutoCycle(togState.cycle); });
  bindTog('tog-adapt', () => togState.adapt, () => { togState.adapt = !togState.adapt; c.setAdaptive(togState.adapt); });
  bindTog('tog-labels', () => togState.labels, () => { togState.labels = !togState.labels; c.toggleLabels(); });
  bindTog('tog-tour', () => !!(ctxRef.world.tour && ctxRef.world.tour.active), () => c.toggleTour());
  bindTog('tog-mute', () => togState.mute, () => { togState.mute = !togState.mute; c.toggleMute(); });

  bindRange('s-volume', 'v-volume', DEFAULTS.volume, (v) => c.setVolume(v));
  bindRange('s-music', 'v-music', DEFAULTS.music, (v) => c.setMusic(v));
  bindRange('s-amb', 'v-amb', DEFAULTS.ambience, (v) => c.setAmbience(v));

  // 设置按钮 ☰ 开合面板（Esc 键由 input.js 调 togglePanel）
  const cog = $('cog');
  if (cog) cog.addEventListener('click', togglePanel);

  // 初始同步
  syncChips();
  syncToggles(true);

  // 环境变化 → 同步 chips（保留既有回调，避免覆盖其他模块）
  const prev = ctx.world.onEnvChanged;
  ctx.world.onEnvChanged = () => { prev && prev(); syncChips(); };

  // 供 quality.js 回调画质切换；供 input.js 经 world.mods['ui'] 调面板/隐藏
  ctx.world.ui = { onQuality, togglePanel, toggleHidden };
  ctx.world.mods['ui'] = { togglePanel, toggleHidden };
}

export function update(dt) {
  if (!ctxRef) return;
  updateState();
  syncToggles(false);

  // #stats：每 ~0.5s 刷新一次
  statsAcc += dt;
  if (statsAcc >= 0.5) {
    statsAcc = 0;
    const info = ctxRef.renderer.info;
    const fps = Math.round(1 / Math.max(dt, 1e-4));
    const el = $('stats');
    if (el) {
      el.textContent = `FPS ${fps} · draw ${info.render.calls} · tris ${(info.render.triangles / 1000).toFixed(0)}k · geo ${info.memory.geometries}`;
    }
    // 常驻角标（对齐参考页：FPS / 网格 / 绘制调用）
    const perf = $('perf');
    if (perf) {
      let meshes = 0;
      ctxRef.scene.traverse((o) => { if (o.isMesh || o.isInstancedMesh) meshes++; });
      perf.textContent = `${fps} FPS · ${meshes} 网格 · ${info.render.calls} draw`;
    }
  }
}
