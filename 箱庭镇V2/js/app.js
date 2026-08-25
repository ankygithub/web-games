/* =============================================================
   app.js — bootstrap, render loop, day/night clock, the UI and the
   audio facade (TOWN.Audio). Also the QA harness hooks.
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;

  const App = TOWN.App = {
    hours: 8.4,
    auto: true,
    speed: 0.55,
    dynamics: true,
    quality: 'high',
    shadows: true,
    fogOn: true,
    paused: false,
    muted: false,
  };

  let renderer, scene, camera, orbit, clock;
  let stats = { fps: 0, frames: 0, acc: 0, drawCalls: 0, tris: 0 };
  const el = (id) => document.getElementById(id);

  /* ------------------------------------------------------------
     Boot
     ------------------------------------------------------------ */
  function boot() {
    const canvas = el('scene');
    const loading = el('loading');
    const setProgress = (p, label) => {
      const bar = el('loadbar');
      if (bar) bar.style.width = (p * 100).toFixed(0) + '%';
      const t = el('loadtext');
      if (t && label) t.textContent = label;
    };

    /* ---- renderer ---- */
    renderer = new T.WebGLRenderer({
      canvas, antialias: true, powerPreference: 'high-performance', stencil: false,
    });
    renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 2));
    renderer.setSize(canvas.clientWidth || global.innerWidth, canvas.clientHeight || global.innerHeight, false);
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.useLegacyLights = true;
    renderer.info.autoReset = false;
    TOWN.Stage.renderer = renderer;

    /* ---- scene + camera ---- */
    scene = new T.Scene();
    TOWN.Stage.scene = scene;
    camera = new T.PerspectiveCamera(36, 1, 0.4, 4000);
    camera.position.set(100, 74, 112);
    TOWN.Stage.camera = camera;

    orbit = new TOWN.Orbit(camera, canvas, {
      target: new T.Vector3(0, 8, 0), minDist: 26, maxDist: 260,
      minPolar: 0.12, maxPolar: 1.45, damping: 0.14,
    });
    orbit.setFromCamera();
    TOWN.Stage.orbit = orbit;

    /* ---- build the world, yielding to the browser so the bar moves ---- */
    const steps = [
      ['天空与光照', () => TOWN.Sky.build({ scene, renderer, islandRadius: (TOWN.Island && TOWN.Island.islandRadius) || 58 })],
      ['塑造岛屿地形', () => TOWN.Island.build(scene)],
      ['铺设街道与桥梁', () => TOWN.Roads.build(scene)],
      ['建造小镇', () => TOWN.Layout.build(scene, { merge: true })],
      ['三级跌水', () => { if (TOWN.Water && TOWN.Water.build) TOWN.Water.build(scene); }],
      ['注入动态生命', () => { if (TOWN.Dynamics && TOWN.Dynamics.build) TOWN.Dynamics.build(scene); }],
      ['蒸汽火车', () => { if (TOWN.Rail && TOWN.Rail.build) TOWN.Rail.build(scene); }],
      ['小镇居民', () => { if (TOWN.Npc && TOWN.Npc.build) TOWN.Npc.build(scene); }],
      ['氛围粒子', () => { if (TOWN.FX && TOWN.FX.build) TOWN.FX.build(scene); }],
      ['收集要素', () => { if (TOWN.Collect && TOWN.Collect.build) TOWN.Collect.build(scene); }],
      ['天气事件', () => { if (TOWN.Weather && TOWN.Weather.build) TOWN.Weather.build(scene); }],
      ['季节主题', () => { if (TOWN.Season && TOWN.Season.build) TOWN.Season.build(scene); }],
      ['点击交互', () => { if (TOWN.Interact && TOWN.Interact.build) TOWN.Interact.build(scene, camera, canvas); }],
      ['整理与优化', () => finalise()],
    ];
    let i = 0;
    function step() {
      if (i >= steps.length) {
        setProgress(1, '完成');
        loading.classList.add('done');
        setTimeout(() => { loading.style.display = 'none'; }, 620);
        start();
        return;
      }
      const [label, fn] = steps[i];
      setProgress(i / steps.length, label);
      try { fn(); }
      catch (e) { console.error('[boot] ' + label + ' failed', e); }
      i++;
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  /* ------------------------------------------------------------
     Post-build tidy
     ------------------------------------------------------------ */
  function finalise() {
    // shadow-pass thinning: tiny props don't cast into the depth map
    const sph = new T.Sphere();
    let noCast = 0;
    scene.traverse((o) => {
      if (!o.isMesh || !o.castShadow) return;
      const g = o.geometry;
      if (!g || !g.attributes.position) return;
      if (!g.boundingSphere) g.computeBoundingSphere();
      if (!g.boundingSphere) return;
      sph.copy(g.boundingSphere);
      const sc = o.getWorldScale(new T.Vector3());
      const r = sph.radius * Math.max(sc.x, sc.y, sc.z);
      if (r < 0.62 || o.isSprite) { o.castShadow = false; noCast++; }
    });
    App.shadowThinned = noCast;

    // count what we ended up with
    let tris = 0, meshes = 0;
    scene.traverse((o) => {
      if (!o.isMesh) return;
      meshes++;
      const g = o.geometry;
      if (!g || !g.attributes.position) return;
      const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
      tris += n * (o.isInstancedMesh ? o.count : 1);
    });
    stats.tris = Math.round(tris);
    stats.meshes = meshes;
    App.sceneStats = { tris: stats.tris, meshes };
    console.log('[TOWN] scene: ' + meshes + ' meshes, ' + stats.tris.toLocaleString() + ' triangles');

    applyQuality(App.quality);
    TOWN.Sky.setHours(App.hours);
  }

  /* ------------------------------------------------------------
     Quality / toggles
     ------------------------------------------------------------ */
  function applyQuality(q) {
    App.quality = q;
    if (q === 'low') {
      renderer.setPixelRatio(1);
      renderer.shadowMap.enabled = false;
      if (TOWN.FX && TOWN.FX.setQuality) TOWN.FX.setQuality(0.35);
    } else if (q === 'mid') {
      renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 1.35));
      renderer.shadowMap.enabled = App.shadows;
      if (TOWN.FX && TOWN.FX.setQuality) TOWN.FX.setQuality(0.7);
    } else {
      renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = App.shadows;
      if (TOWN.FX && TOWN.FX.setQuality) TOWN.FX.setQuality(1);
    }
    onResize();
  }

  function onResize() {
    const canvas = el('scene');
    const w = canvas.clientWidth || global.innerWidth;
    const h = canvas.clientHeight || global.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  }

  /* ------------------------------------------------------------
     Loop
     ------------------------------------------------------------ */
  function start() {
    clock = new T.Clock();
    bindUI();
    onResize();
    global.addEventListener('resize', onResize);
    renderer.setAnimationLoop(frame);
    App.ready = true;
  }

  let _lastHours = 8.4;

  function frame() {
    const dtRaw = clock.getDelta();
    const dt = Math.min(dtRaw, 0.06);
    const t = clock.elapsedTime;

    if (App.auto && !App.paused) {
      App.hours = U.mod(App.hours + App.speed * dt, 24);
      syncTimeUI();
      // 跨 0 点：游戏日 +1（季节日随之）
      if (App.hours < _lastHours) {
        TOWN.Env.gameDay = (TOWN.Env.gameDay | 0) + 1;
        TOWN.Env.seasonDay = (TOWN.Env.seasonDay | 0) + 1;
      }
      _lastHours = App.hours;
    }

    TOWN.Env.dt = dt;
    TOWN.Env.elapsed = t;
    TOWN.Env.reduced = !App.dynamics;
    TOWN.Env.speed = App.speed;
    TOWN.Env.paused = App.paused;
    TOWN.Env.timeScale = (App.paused || App.speed === 0) ? 0 : 1;

    TOWN.Sky.setHours(App.hours);
    TOWN.Mat.updateNight(TOWN.Env.lampF, t);
    TOWN.updateHalos(TOWN.Env.lampF, t);
    orbit.update(dt);
    TOWN.Ticker.update(dt, t, App.dynamics && !App.paused);

    // audio follows the clock
    if (TOWN.Audio && TOWN.Audio.ready && !App.muted) {
      TOWN.Audio.setHours(App.hours);
    }

    renderer.info.reset();
    renderer.render(scene, camera);
    stats.drawCalls = renderer.info.render.calls;

    stats.acc += dtRaw; stats.frames++;
    if (stats.acc >= 0.5) {
      stats.fps = stats.frames / stats.acc;
      stats.frames = 0; stats.acc = 0;
      const f = el('fps');
      if (f) f.textContent = stats.fps.toFixed(0) + ' fps · ' + stats.drawCalls + ' draws · ' +
        (stats.tris / 1000).toFixed(0) + 'k tris';
    }
  }

  /* ------------------------------------------------------------
     UI
     ------------------------------------------------------------ */
  const PRESET_VIEWS = {
    overview: { r: 150, theta: 0.85, phi: 0.92, t: [0, 9, 0] },
    harbour: { r: 62, theta: 0.34, phi: 1.10, t: [16, 3, 26] },
    square: { r: 46, theta: 1.30, phi: 1.05, t: [4, 6, -6] },
    terrace: { r: 66, theta: 2.35, phi: 1.02, t: [-30, 12, -2] },
    station: { r: 50, theta: 2.45, phi: 0.98, t: [20, 14, 12] },
    hill: { r: 64, theta: 2.05, phi: 0.86, t: [-30, 22, -14] },
    fair: { r: 56, theta: -0.55, phi: 1.05, t: [37, 8, -5] },
    lighthouse: { r: 46, theta: -0.25, phi: 1.12, t: [44, 6, 27] },
    windmill: { r: 52, theta: 3.05, phi: 0.95, t: [13, 11, -39] },
  };

  function timeLabel(h) {
    const hh = Math.floor(U.mod(h, 24));
    const mm = Math.floor((h - Math.floor(h)) * 60);
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    let name = '深夜';
    if (h >= 4.6 && h < 6.4) name = '黎明';
    else if (h >= 6.4 && h < 10) name = '清晨';
    else if (h >= 10 && h < 14.5) name = '正午';
    else if (h >= 14.5 && h < 17) name = '午后';
    else if (h >= 17 && h < 18.7) name = '黄金时刻';
    else if (h >= 18.7 && h < 19.8) name = '日落';
    else if (h >= 19.8 && h < 21.5) name = '暮色';
    else if (h >= 21.5 || h < 4.6) name = '夜晚';
    return pad(hh) + ':' + pad(mm) + '　' + name;
  }

  function syncTimeUI() {
    const s = el('time');
    if (s && document.activeElement !== s) s.value = App.hours.toFixed(2);
    const lab = el('timelabel');
    if (lab) {
      lab.textContent = timeLabel(App.hours);
      lab.classList.toggle('paused', App.paused);   // 暂停时显示"已暂停"徽标
    }
  }

  /** 统一暂停/恢复入口：冻结时间+光照+全部动态（⏸/▶、空格共用） */
  function setPaused(v) {
    App.paused = !!v;
    TOWN.Env.paused = App.paused;
    TOWN.Env.timeScale = (App.paused || App.speed === 0) ? 0 : 1;
    const play = el('btn-play');
    if (play) {
      play.textContent = App.paused ? '▶' : '⏸';
      play.classList.toggle('on', App.paused);
    }
    syncTimeUI();
    if (TOWN.AudioMusic && TOWN.AudioMusic.setPaused) {
      try { TOWN.AudioMusic.setPaused(App.paused); } catch (e) {}
    }
  }

  function bindUI() {
    const time = el('time');
    if (time) time.addEventListener('input', () => {
      App.hours = parseFloat(time.value);
      App.auto = false;
      const b = el('btn-auto');
      if (b) b.classList.remove('on');
      syncTimeUI();
    });
    document.querySelectorAll('[data-hour]').forEach((b) => {
      b.addEventListener('click', () => {
        App.hours = parseFloat(b.dataset.hour);
        App.auto = false;
        const a = el('btn-auto');
        if (a) a.classList.remove('on');
        syncTimeUI();
      });
    });
    document.querySelectorAll('[data-view]').forEach((b) => {
      b.addEventListener('click', () => {
        const v = PRESET_VIEWS[b.dataset.view];
        if (!v) return;
        orbit.set(v.r, v.theta, v.phi, new T.Vector3(v.t[0], v.t[1], v.t[2]), 1500);
        document.querySelectorAll('[data-view]').forEach((o) => o.classList.remove('on'));
        b.classList.add('on');
      });
    });

    const toggle = (id, get, set) => {
      const b = el(id);
      if (!b) return;
      if (get()) b.classList.add('on');
      b.addEventListener('click', () => {
        set(!get());
        b.classList.toggle('on', get());
      });
    };
    toggle('btn-auto', () => App.auto, (v) => { App.auto = v; });
    toggle('btn-dyn', () => App.dynamics, (v) => { App.dynamics = v; TOWN.Env.reduced = !v; });
    toggle('btn-spin', () => orbit.autoRotate, (v) => { orbit.autoRotate = v; });
    toggle('btn-shadow', () => App.shadows, (v) => {
      App.shadows = v;
      renderer.shadowMap.enabled = v && App.quality !== 'low';
      scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
    });
    toggle('btn-fog', () => App.fogOn, (v) => {
      App.fogOn = v;
      if (v) { if (TOWN.Sky && TOWN.Sky.savedFog) scene.fog = TOWN.Sky.savedFog; }
      else { if (TOWN.Sky) TOWN.Sky.savedFog = scene.fog; scene.fog = null; }
      scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
    });
    toggle('btn-mute', () => App.muted, (v) => {
      App.muted = v;
      if (TOWN.Audio) TOWN.Audio.setMuted(v);
    });

    const sp = el('speed');
    if (sp) sp.addEventListener('input', () => {
      App.speed = parseFloat(sp.value);
      const l = el('speedlabel');
      if (l) l.textContent = App.speed.toFixed(2) + '×';
    });

    // 播放/暂停（⏸/▶）：冻结时间 + 光照 + 全部动态逻辑
    const play = el('btn-play');
    if (play) {
      play.addEventListener('click', () => setPaused(!App.paused));
      play.textContent = App.paused ? '▶' : '⏸';
      play.classList.toggle('on', App.paused);
    }

    // 阴影质量下拉（高/中/低/关闭）
    const sq = el('shadow-q');
    if (sq) {
      sq.addEventListener('change', () => {
        const v = sq.value;
        const sizes = { high: 2048, mid: 1024, low: 512 };
        App.shadows = v !== 'off';
        renderer.shadowMap.enabled = App.shadows && App.quality !== 'low';
        const sz = sizes[v] || 1024;
        const sun = TOWN.Stage && TOWN.Stage.sunLight;
        const moon = TOWN.Stage && TOWN.Stage.moonLight;
        if (sun) { sun.castShadow = App.shadows; sun.shadow.mapSize.set(sz, sz); }
        if (moon) { moon.castShadow = App.shadows; moon.shadow.mapSize.set(sz, sz); }
        scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
      });
    }

    const mv = el('musicvol');
    if (mv) mv.addEventListener('input', () => {
      const l = el('musiclabel');
      if (l) l.textContent = parseFloat(mv.value).toFixed(2);
      if (TOWN.Audio) TOWN.Audio.setMusicLevel(parseFloat(mv.value));
    });
    const av = el('ambvol');
    if (av) av.addEventListener('input', () => {
      const l = el('amblabel');
      if (l) l.textContent = parseFloat(av.value).toFixed(2);
      if (TOWN.Audio) TOWN.Audio.setAmbLevel(parseFloat(av.value));
    });

    document.querySelectorAll('[data-quality]').forEach((b) => {
      b.addEventListener('click', () => {
        applyQuality(b.dataset.quality);
        document.querySelectorAll('[data-quality]').forEach((o) => o.classList.remove('on'));
        b.classList.add('on');
      });
    });

    const shot = el('btn-shot');
    if (shot) shot.addEventListener('click', () => {
      renderer.render(scene, camera);
      const url = renderer.domElement.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = '箱庭小镇-' + timeLabel(App.hours).slice(0, 5).replace(':', '') + '.png';
      a.click();
    });

    const collapse = el('btn-collapse');
    if (collapse) collapse.addEventListener('click', () => {
      document.body.classList.toggle('panel-hidden');
      collapse.textContent = document.body.classList.contains('panel-hidden') ? '‹' : '›';
    });

    global.addEventListener('keydown', (e) => {
      if (e.target && /input|textarea/i.test(e.target.tagName)) return;
      switch (e.key) {
        case ' ': setPaused(!App.paused); e.preventDefault(); break;
        case 'a': case 'A': App.auto = !App.auto; el('btn-auto').classList.toggle('on', App.auto); break;
        case 'r': case 'R': orbit.autoRotate = !orbit.autoRotate; el('btn-spin').classList.toggle('on', orbit.autoRotate); break;
        case 'd': case 'D': App.dynamics = !App.dynamics; el('btn-dyn').classList.toggle('on', App.dynamics); break;
        case 'm': case 'M': el('btn-mute').click(); break;
        case 'h': case 'H': document.body.classList.toggle('panel-hidden'); break;
        case '1': setHour(6.4); break;
        case '2': setHour(12.5); break;
        case '3': setHour(17.8); break;
        case '4': setHour(18.9); break;
        case '5': setHour(22.0); break;
        case 'ArrowLeft': setHour(App.hours - 0.25); break;
        case 'ArrowRight': setHour(App.hours + 0.25); break;
      }
    });
    function setHour(h) {
      App.hours = U.mod(h, 24);
      App.auto = false;
      el('btn-auto').classList.remove('on');
      syncTimeUI();
    }

    // audio unlock on first gesture
    const unlockAudio = () => {
      if (TOWN.Audio && !TOWN.Audio.ready) TOWN.Audio.unlock();
    };
    global.addEventListener('pointerdown', unlockAudio, { once: false });
    global.addEventListener('keydown', unlockAudio);

    // reduced motion: default dynamics off
    if (global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      App.dynamics = false;
      const b = el('btn-dyn');
      if (b) b.classList.remove('on');
    }

    syncTimeUI();
    const l = el('speedlabel');
    if (l) l.textContent = App.speed.toFixed(2) + '×';
    const m = el('musiclabel');
    if (m) m.textContent = '1.00';
    const am = el('amblabel');
    if (am) am.textContent = '0.85';
    document.querySelector('[data-quality="high"]').classList.add('on');
    document.querySelector('[data-view="overview"]').classList.add('on');
  }

  /* ------------------------------------------------------------
     Audio facade — TOWN.Audio
     ------------------------------------------------------------ */
  const Audio = TOWN.Audio = {
    ready: false,
    musicLevel: 1,
    ambLevel: 0.85,
    _muted: false,

    unlock() {
      if (this.ready) return true;
      const Bus = TOWN.AudioBus;
      if (!Bus || !Bus.unlock) return false;
      Bus.unlock();
      if (!Bus.ctx) return false;
      this.ready = true;
      try {
        if (TOWN.AudioEnv && TOWN.AudioEnv.build) TOWN.AudioEnv.build({ seed: 7 });
        if (TOWN.AudioMusic && TOWN.AudioMusic.build) TOWN.AudioMusic.build({ seed: 11 });
      } catch (e) { console.error('[audio] build failed', e); }
      this.setMuted(this._muted);
      this.setMusicLevel(this.musicLevel);
      this.setAmbLevel(this.ambLevel);
      console.log('[TOWN] audio ready');
      return true;
    },

    setMuted(v) {
      this._muted = v;
      const Bus = TOWN.AudioBus;
      if (!Bus || !Bus.ctx || !Bus.master) return;
      const target = v ? 0.0001 : 1;
      Bus.rampGain(Bus.master, target);
    },

    setMusicLevel(v) {
      this.musicLevel = v;
      const Bus = TOWN.AudioBus;
      if (!Bus || !Bus.ctx || !Bus.musicBus) return;
      Bus.rampGain(Bus.musicBus, v * (this._muted ? 0.0001 : 1));
    },

    setAmbLevel(v) {
      this.ambLevel = v;
      const Bus = TOWN.AudioBus;
      if (!Bus || !Bus.ctx || !Bus.ambBus) return;
      Bus.rampGain(Bus.ambBus, v * (this._muted ? 0.0001 : 1));
    },

    setHours(h) {
      if (TOWN.AudioMusic && TOWN.AudioMusic.setHours) TOWN.AudioMusic.setHours(h);
    },

    fx(name) {
      if (this.ready && !this._muted && TOWN.AudioMusic && TOWN.AudioMusic.fx) {
        try { TOWN.AudioMusic.fx(name); } catch (e) { /* ignore */ }
      }
    },

    stats() {
      const s = { ready: this.ready, muted: this._muted };
      if (TOWN.AudioEnv && TOWN.AudioEnv.stats) s.env = TOWN.AudioEnv.stats();
      if (TOWN.AudioMusic && TOWN.AudioMusic.stats) s.music = TOWN.AudioMusic.stats();
      return s;
    },
  };

  /* ------------------------------------------------------------
     public helpers used by the verification harness
     ------------------------------------------------------------ */
  App.setHours = function (h) { App.hours = U.mod(h, 24); App.auto = false; TOWN.Sky.setHours(App.hours); if (TOWN.Sky.forceEnv) TOWN.Sky.forceEnv(); syncTimeUI(); };
  App.setView = function (name, ms) {
    const v = PRESET_VIEWS[name];
    if (!v) return false;
    orbit.set(v.r, v.theta, v.phi, new T.Vector3(v.t[0], v.t[1], v.t[2]), ms === undefined ? 0 : ms);
    return true;
  };
  App.renderNow = function () { orbit.update(0.016); renderer.render(scene, camera); };

  let grabRT = null;
  App.grab = function () {
    const cw = renderer.domElement.width, ch = renderer.domElement.height;
    const w = Math.min(1280, cw), h = Math.round(w * ch / Math.max(1, cw));
    if (!grabRT || grabRT.width !== w || grabRT.height !== h) {
      if (grabRT) grabRT.dispose();
      grabRT = new T.WebGLRenderTarget(w, h, {
        type: T.UnsignedByteType, colorSpace: T.SRGBColorSpace,
        minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: true,
      });
    }
    orbit.update(0.016);
    const prevRT = renderer.getRenderTarget();
    renderer.setRenderTarget(grabRT);
    renderer.render(scene, camera);
    const px = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(grabRT, 0, 0, w, h, px);
    renderer.setRenderTarget(prevRT);
    renderer.render(scene, camera);
    let sum = 0, sr = 0, sg = 0, sb = 0, n = 0, bright = 0, brightTop = 0;
    const uniq = new Set();
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const i = (y * w + x) * 4;
        const r = px[i], g = px[i + 1], b = px[i + 2];
        const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        sum += L; sr += r; sg += g; sb += b; n++;
        uniq.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
        if (L > 205) { bright++; if (y > h * 0.62) brightTop++; }
      }
    }
    return {
      w, h, samples: n,
      meanLum: +(sum / n).toFixed(2),
      meanR: +(sr / n).toFixed(2), meanG: +(sg / n).toFixed(2), meanB: +(sb / n).toFixed(2),
      warmth: +((sr - sb) / n).toFixed(2),
      colors: uniq.size,
      brightFrac: +(bright / n).toFixed(5),
      brightSkyFrac: +(brightTop / n).toFixed(5),
      drawCalls: renderer.info.render.calls, tris: stats.tris,
    };
  };
  App.stats = () => ({ fps: stats.fps, drawCalls: stats.drawCalls, tris: stats.tris, meshes: stats.meshes });

  /* ------------------------------------------------------------
     debug handle (best practice §2.5)
     ------------------------------------------------------------ */
  global.__town = {
    App, Sky: TOWN.Sky, Island: TOWN.Island, Roads: TOWN.Roads,
    Terrace: TOWN.Terrace, Layout: TOWN.Layout, Nature: TOWN.Nature,
    Props: TOWN.Props, Dynamics: TOWN.Dynamics, FX: TOWN.FX,
    Water: TOWN.Water, Rail: TOWN.Rail, Npc: TOWN.Npc,
    Interact: TOWN.Interact, Collect: TOWN.Collect,
    Weather: TOWN.Weather, Season: TOWN.Season,
    Audio, Env: TOWN.Env,
    setHours: App.setHours, setView: App.setView,
    capture() { return App.grab(); },
  };

  /* ------------------------------------------------------------
     集成探针（QA 入口，04 §4.1）：遍历所有模块 probe()，聚合结果
     ------------------------------------------------------------ */
  App.probe = function () {
    const out = {};
    for (const key in global.__town) {
      if (key === 'App') continue;              // 防递归：App 自身
      const mod = global.__town[key];
      if (mod && typeof mod.probe === 'function') {
        try { out[key] = mod.probe(); }
        catch (e) { out[key] = { error: e.message }; }
      }
    }
    out.app = {
      ready: !!App.ready,
      hours: App.hours,
      speed: App.speed,
      paused: App.paused,
      quality: App.quality,
      shadows: App.shadows,
      gameDay: TOWN.Env.gameDay,
      stats: App.stats(),
    };
    return out;
  };

  /* ------------------------------------------------------------ */
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
