// ============================================================================
// main.js —— 入口编排：渲染器/场景/相机/主循环/状态机，装配所有子模块。
// 契约约定：每个子模块导出 init(ctx) 与可选 update(dt)；ctx 见本文件 initCtx。
// ============================================================================
import * as THREE from 'three';
import {
  WORLD, ZONES, SEASON_NAMES, TIME_NAMES, WEATHER_NAMES, TIME_KEY,
  DEFAULTS, QUALITY, detectQuality, urlParams,
} from './config.js';
import { U } from './uniforms.js';
import { resolve } from './look.js';
import * as quality from './quality.js';
import * as input from './input.js';

import * as terrain from './terrain.js';
import * as water from './water.js';
import * as rockery from './rockery.js';
import * as architecture from './architecture.js';
import * as plants from './plants.js';
import * as sky from './sky.js';
import * as lighting from './lighting.js';
import * as weather from './weather.js';
import * as fx from './fx.js';
import * as camMod from './camera.js';
import * as labels from './labels.js';
import * as tour from './tour.js';
import * as ui from './ui.js';
import * as audio from './audio.js';
import * as postfx from './postfx.js';

export async function boot() {
  // ---- 渲染器 / 场景 / 相机 ----
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NoToneMapping; // 调色交给 postfx（ACES）
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.debug.onShaderError = (gl, program, vs, fs) => {
    try {
      window.__diag.shaderErrors.push('PROGRAM: ' + (gl.getProgramInfoLog(program) || '(no log)'));
    } catch (e) { /* 忽略 */ }
  };
  document.getElementById('app').appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0e12);
  scene.fog = null; // 雾由 postfx / 自定义材质处理

  const camera = new THREE.PerspectiveCamera(WORLD.fov, window.innerWidth / window.innerHeight, WORLD.near, WORLD.far);
  camera.position.set(0, 7, 30);
  camera.lookAt(0, 1, -2);

  const clock = new THREE.Clock();

  // ---- 环境状态（单一事实来源：四时×昼夜×天气）----
  const ENV = {
    season: DEFAULTS.season, seasonTo: DEFAULTS.season, seasonBlend: 1,
    timePreset: DEFAULTS.timePreset, time: TIME_KEY[DEFAULTS.timePreset], timeTarget: TIME_KEY[DEFAULTS.timePreset],
    weather: DEFAULTS.weather, weatherTarget: DEFAULTS.weather,
    autoCycle: DEFAULTS.autoCycle,
  };

  // ---- 模块间通信总线 ----
  const world = {
    camera: null, flyTo: null, labels: null, tour: null, audio: null,
    controls: null, mods: {}, L: null, ENV,
  };

  const ctx = {
    scene, renderer, camera, clock, U, ENV, world,
    zones: ZONES, names: { SEASON_NAMES, TIME_NAMES, WEATHER_NAMES }, TIME_KEY,
    quality: null, L: null,
  };

  // ---- 画质 ----
  quality.initQuality(ctx);
  ctx.quality = quality.getQuality(ctx);

  // ---- 环境状态控制（UI/输入共用）----
  world.controls = {
    setSeason(i) {
      const n = ((i % 4) + 4) % 4;
      if (n === ENV.season && ENV.seasonBlend === 1) return;
      ENV.seasonTo = n;
      if (ENV.seasonBlend === 1) { ENV.season = ENV.seasonTo; ENV.seasonBlend = 0; }
      else { ENV.season = ENV.season; ENV.seasonBlend = 0; } // 继续向 seasonTo 过渡
      world.onEnvChanged && world.onEnvChanged();
    },
    nextSeason() { world.controls.setSeason(ENV.seasonTo + 1); },
    setTimePreset(p) {
      const n = ((p % 4) + 4) % 4;
      ENV.timePreset = n; ENV.timeTarget = TIME_KEY[n];
      world.onEnvChanged && world.onEnvChanged();
    },
    nextTime() { world.controls.setTimePreset(ENV.timePreset + 1); },
    toggleWeather() {
      ENV.weatherTarget = ENV.weatherTarget === 0 ? 1 : 0;
      world.onEnvChanged && world.onEnvChanged();
    },
    setWeather(v) { ENV.weatherTarget = v ? 1 : 0; world.onEnvChanged && world.onEnvChanged(); },
    setAutoCycle(b) { ENV.autoCycle = b; },
    flyToZone(id) { world.flyTo && world.flyTo(id); },
    toggleTour() { world.tour && world.tour.toggle(); },
    setLabels(b) { world.labels && world.labels.setVisible(b); },
    toggleLabels() { world.labels && world.labels.toggle(); },
    setQuality(k) { quality.applyQuality(ctx, k); ctx.quality = quality.getQuality(ctx); },
    setAdaptive(b) { quality.setAdaptive(ctx, b); },
    toggleMute() { world.audio && world.audio.toggleMute(); },
    setVolume(v) { world.audio && world.audio.setVolume(v); },
    setMusic(v) { world.audio && world.audio.setMusic(v); },
    setAmbience(v) { world.audio && world.audio.setAmbience(v); },
  };

  // ---- 装配子模块（顺序敏感：先地形/水/建筑，再相机/标签/巡游/UI/音频）----
  // 调试：?skip=terrain,water,... 可跳过指定模块（二分定位着色器/模块问题）
  const skip = new Set((new URLSearchParams(location.search).get('skip') || '').split(',').filter(Boolean));
  const mods = { terrain, water, rockery, architecture, plants, sky, lighting, weather, fx };
  for (const k in mods) {
    if (skip.has(k)) continue;
    const m = mods[k];
    if (typeof m.init === 'function') { m.init(ctx); world.mods[k] = m; }
  }
  if (!skip.has('camera')) camMod.init(ctx);   // 提供 world.camera / world.flyTo
  if (!skip.has('labels')) labels.init(ctx);   // 提供 world.labels
  if (!skip.has('tour')) tour.init(ctx);       // 提供 world.tour
  if (!skip.has('ui')) ui.init(ctx);           // 绑定 DOM
  if (!skip.has('audio')) audio.init(ctx);     // 提供 world.audio
  if (!skip.has('postfx')) postfx.init(ctx);

  // 首帧解析 look
  resolve(ENV);
  ctx.L = world.L = resolve(ENV);

  // ---- 输入 ----
  input.bind(ctx);

  // ---- URL 参数 ----
  const up = urlParams();
  if (up.quality) quality.applyQuality(ctx, up.quality);
  if (up.season !== undefined) world.controls.setSeason(up.season);
  if (up.timePreset !== undefined) world.controls.setTimePreset(up.timePreset);
  if (up.weather !== undefined) world.controls.setWeather(up.weather);
  if (up.tour) world.controls.toggleTour();
  ctx.quality = quality.getQuality(ctx);
  ctx.L = world.L = resolve(ENV);

  // ---- 主循环 ----
  function updateEnv(dt) {
    // 季节过渡
    if (ENV.seasonBlend < 1) {
      ENV.seasonBlend = Math.min(1, ENV.seasonBlend + dt / 2.2);
      if (ENV.seasonBlend >= 1) ENV.season = ENV.seasonTo;
    }
    // 时刻平滑趋近目标（约 2s 完成一次时刻切换）
    const d = ENV.timeTarget - ENV.time;
    const step = dt * 0.12;
    if (Math.abs(d) <= step) ENV.time = ENV.timeTarget;
    else ENV.time += Math.sign(d) * step;
    // 自动流转：每 32s 进入下一时刻
    if (ENV.autoCycle) {
      ENV._cyc = (ENV._cyc || 0) + dt;
      if (ENV._cyc > 32) { ENV._cyc = 0; world.controls.setTimePreset(ENV.timePreset + 1); }
    }
    // 天气过渡
    ENV.weather += (ENV.weatherTarget - ENV.weather) * Math.min(1, dt / 2.4);
    if (Math.abs(ENV.weatherTarget - ENV.weather) < 0.002) ENV.weather = ENV.weatherTarget;
    // 风
    U.uTime.value += dt;
    U.uWindDir.value.set(0.7, 0.6).multiplyScalar(Math.sin(U.uTime.value * 0.05) * 0.3 + 1).normalize();
    U.uWindStrength.value = 0.55 + 0.25 * Math.sin(U.uTime.value * 0.11) * Math.sin(U.uTime.value * 0.043 + 1.3);
  }

  function frame() {
    const dt = Math.min(clock.getDelta(), 0.05);
    window.__diag.frames++;
    updateEnv(dt);
    ctx.L = world.L = resolve(ENV);

    // 各模块更新（可选；?skip= 跳过的模块不更新）
    const updNames = ['terrain', 'water', 'rockery', 'architecture', 'plants', 'sky', 'lighting',
                      'weather', 'fx', 'camera', 'labels', 'tour', 'ui', 'audio'];
    const modsArr = [terrain, water, rockery, architecture, plants, sky, lighting,
                     weather, fx, camMod, labels, tour, ui, audio];
    for (let i = 0; i < modsArr.length; i++) {
      if (skip.has(updNames[i])) continue;
      const m = modsArr[i];
      if (typeof m.update === 'function') m.update(dt);
    }

    quality.tickQuality(ctx, dt);
    if (skip.has('postfx')) renderer.render(scene, camera); // 调试：旁路后处理
    else postfx.render(ctx, dt);
    requestAnimationFrame(frame);
  }

  // ---- 窗口自适应 ----
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (!skip.has('postfx') && postfx.resize) postfx.resize(ctx);
  });

  // ---- 调试句柄 ----
  window.__game = {
    renderer, scene, camera, U, ENV, world, zones: ZONES,
    season: world.controls.setSeason, time: world.controls.setTimePreset,
    weather: world.controls.setWeather, fly: world.controls.flyToZone,
    tour: world.controls.toggleTour, quality: world.controls.setQuality,
  };

  // ---- 收尾：隐藏加载层 ----
  const bootEl = document.getElementById('boot');
  if (bootEl) bootEl.classList.add('gone');
  window.__diag.ok = true;

  requestAnimationFrame(frame);
}
