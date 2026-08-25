// 主流程：引导 / 场景组装 / 状态机接线 / 渲染循环 / 可观测性
// 一切按 DESIGN.md 里程碑 M1~M6 装配，模块边界清晰

import * as THREE from 'three';
import { SCENE, CAMERA, BODY_BY_ID, ALL_BODIES, QUALITY_KEYS } from './config.js';
import { U, CamState } from './uniforms.js';
import { detectQuality, makeQuality, makeAdaptive, urlParam } from './quality.js';
import { createSun } from './sun.js';
import { createPlanets } from './planets.js';
import { createAsteroids } from './asteroids.js';
import { createSky } from './sky.js';
import { createPostFX } from './postfx.js';
import { AudioEngine } from './audio.js';
import { createCamera } from './camera.js';
import { createInput } from './input.js';
import { createHUD } from './hud.js';

export async function boot() {
  const diag = window.__diag;
  // ---------- 设置持久化（localStorage，最佳实践 2.6） ----------
  const LS_KEY = 'solar-settings';
  function loadLS() {
    try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); }
    catch { return {}; }
  }
  const saved = loadLS();
  function saveLS() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        q: q.key, adapt: adaptOn, res: resSlider,
        volume: audio.vol.master, music: audio.vol.music, amb: audio.vol.amb, muted: audio.muted,
      }));
    } catch { /* 隐私模式下静默失败 */ }
  }

  // ---------- 渲染器 / 场景 / 相机 ----------
  const canvasHost = document.getElementById('app');
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setPixelRatio(1);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x000000, 1);
  canvasHost.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SCENE.bg);

  const camera = new THREE.PerspectiveCamera(CAMERA.fov, window.innerWidth / window.innerHeight, CAMERA.near, CAMERA.far);
  camera.position.set(0, 20, 46);

  // ---------- 光照（太阳为唯一主光） ----------
  const sunLight = new THREE.DirectionalLight(0xffd9a0, SCENE.sunIntensity);
  sunLight.position.set(8, 6, 10);
  sunLight.target.position.set(0, 0, 0);
  scene.add(sunLight, sunLight.target);
  const ambient = new THREE.AmbientLight(0x223344, SCENE.ambient);
  scene.add(ambient);
  const lightDir = new THREE.Vector3().subVectors(sunLight.target.position, sunLight.position).normalize();

  // ---------- 质量档 ----------
  const qKey = saved.q && QUALITY_KEYS.includes(saved.q) ? saved.q : detectQuality();
  let q = makeQuality(qKey);
  const tierBase = { ...q };
  function applyPixelRatio() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.dprCap));
  }
  applyPixelRatio();

  // ---------- 系统 ----------
  const sun = createSun(scene);
  const planets = createPlanets(scene, q);
  const asteroids = createAsteroids(scene, q);
  const sky = createSky(scene, camera, q);
  const postfx = createPostFX(renderer, scene, camera, q);
  const audio = new AudioEngine();
  const hud = createHUD(hudCallbacks());

  // 大气着色器太阳方向
  for (const p of planets.planets) if (p.atmoMat) p.atmoMat.uniforms.uSunDir.value.copy(lightDir);

  // 相机（含状态机）
  const cam = createCamera(camera, {
    bodyPos: (id) => bodyPosition(id),
    onFocus: (id) => {
      if (!id) {
        hud.hideCard(); hud.setActive('');
        audio.setMood('space');
        return;
      }
      const def = BODY_BY_ID[id];
      hud.showCard(def);
      hud.setActive(id);
      audio.setMood(def.mood);
      audio.event('lock');
    },
  });

  // 输入
  const input = createInput(camera, renderer.domElement, {
    pickables: planets.pickables,
    onPick: (id) => { cam.focusOn(id); audio.event('lock'); },
    onEsc: () => { cam.release(); },
    onTogglePanel: () => hud.togglePanel(),
    onMute: () => { const m = !audio.muted; audio.setMuted(m); hud.setMute(m); },
  });

  function bodyPosition(id) {
    const p = planets.planets.find((x) => x.def.id === id);
    return p ? p.group.position : new THREE.Vector3(0, 0, 0);
  }

  // ---------- HUD 回调 ----------
  let cruiseOn = false;
  let adaptOn = saved.adapt !== false;   // 默认开启自适应
  let resSlider = saved.res || 1;
  const adapt = makeAdaptive((lvl) => {
    const rs = tierBase.resScale * (1 + lvl * 0.15);
    q.resScale = Math.max(0.55, Math.min(1.5, rs));
    postfx.setQuality(q);
  });
  hud.setQuality(q.key);
  hud.setAdapt(adaptOn);

  // 应用上次保存的音量 / 静音 / 分辨率
  if (saved.volume != null) audio.setVol('master', saved.volume);
  if (saved.music != null) audio.setVol('music', saved.music);
  if (saved.amb != null) audio.setVol('amb', saved.amb);
  if (saved.muted) { audio.setMuted(true); hud.setMute(true); }
  if (resSlider !== 1) { q.resScale = tierBase.resScale * resSlider; postfx.setQuality(q); }
  hud.setSliders({ res: resSlider, volume: saved.volume, music: saved.music, amb: saved.amb });

  function hudCallbacks() {
    return {
      onEnter() {
        input.enable();
        audio.ensure();
        hud.showHUD();
        hud.dismissBoot();
        // URL 参数应用
        const p = urlParam('p');
        if (p && BODY_BY_ID[p]) cam.focusOn(p);
        if (urlParam('cruise') === '1') { cruiseOn = true; cam.setCruise(true); hud.setCruiseBtn(true); }
        if (urlParam('muted') === '1') { audio.setMuted(true); hud.setMute(true); }
      },
      onPick(id) { cam.focusOn(id); },
      onCruise() {
        cruiseOn = !cruiseOn;
        cam.setCruise(cruiseOn);
        hud.setCruiseBtn(cruiseOn);
        audio.event('cruise');
      },
      onSoundToggle() {
        const m = !audio.muted;
        audio.setMuted(m); hud.setMute(m);
      },
      onQuality(k) {
        q = makeQuality(k);
        tierBase.resScale = q.resScale;
        applyPixelRatio();
        postfx.setQuality(q);
        hud.setQuality(k);
        hud.setAdapt(adaptOn);
        saveLS();
      },
      onAdapt(on) { adaptOn = on; saveLS(); },
      onRes(v) {
        resSlider = v;
        q.resScale = tierBase.resScale * v;
        postfx.setQuality(q);
        saveLS();
      },
      onBloom(v) { U.uBloom.value = v; },
      onDof(v) { U.uDof.value = v; },
      onExp(v) { U.uExp.value = v; },
      onVolumeMaster(v) { audio.setVol('master', v); saveLS(); },
      onVolumeMusic(v) { audio.setVol('music', v); saveLS(); },
      onVolumeAmb(v) { audio.setVol('amb', v); saveLS(); },
      onMute(m) { audio.setMuted(m); saveLS(); },
    };
  }

  // ---------- 可观测性（最佳实践 2.5） ----------
  let usePost = true;
  window.__solar = {
    renderer, scene, camera, sun, planets, asteroids, postfx, audio, cam, input,
    focus(id) { cam.focusOn(id); },
    release() { cam.release(); },
    setCruise(on) { cam.setCruise(on); },
    setMood(m) { audio.setMood(m); },
    setMuted(m) { audio.setMuted(m); },
    setPost(on) { usePost = !!on; },   // 调试：关闭后处理直接渲染
  };
  if (renderer.debug) {
    renderer.debug.onShaderError = (gl, program, vs, fs) => {
      const msg = `[shader] ${gl.getProgramInfoLog(program) || ''}`;
      diag.shaderErrors.push(msg);
      window.__showErr(msg);
    };
  }

  // ---------- 事件 ----------
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    postfx.resize();
  });
  renderer.domElement.addEventListener('webglcontextlost', (e) => e.preventDefault());
  renderer.domElement.addEventListener('webglcontextrestored', () => postfx.resize());

  // ---------- 渲染循环 ----------
  let last = performance.now();
  let frames = 0, acc = 0, fps = 60;
  let bootDone = false;
  let adaptCool = 0;

  function loop(now) {
    requestAnimationFrame(loop);
    const frameMs = now - last;
    let dt = frameMs / 1000;
    last = now;
    if (dt > 0.05) dt = 0.05;
    const t = now / 1000;

    U.uTime.value = t;
    diag.frames++;

    // 更新
    sun.update(t);
    planets.update(dt, t);
    asteroids.update(dt);
    sky.update(t);
    input.update(dt);
    cam.update(dt, input);
    audio.tick();

    // DOF 参数
    postfx.setFocus(U.uFocus.value);
    postfx.setAperture(U.uAperture.value);

    // 渲染（调试可直渲场景，绕过后处理）
    if (usePost) postfx.render(t);
    else renderer.render(scene, camera);

    // 统计 / 自适应
    frames++; acc += dt;
    if (acc >= 0.5) {
      fps = Math.round(frames / acc);
      frames = 0; acc = 0;
      const calls = renderer.info.render.calls;
      const focusName = CamState.target ? BODY_BY_ID[CamState.target.id].name : '宏观';
      hud.fpsTick(now, fps, frameMs, calls, focusName);
      if (adaptOn && now - adaptCool > 4000) {
        const r = adapt.tick(fps, now);
        if (r === 'down') { adaptCool = now; diag.notes.push('自适应降档'); }
        if (r === 'up') { adaptCool = now; diag.notes.push('自适应升档'); }
      }
    }

    if (!bootDone) { bootDone = true; hud.dismissBoot(); }
    diag.ok = true;
  }
  requestAnimationFrame(loop);
}
