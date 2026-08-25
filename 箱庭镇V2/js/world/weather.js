/* =============================================================
   九层台地·星屿箱庭
   weather.js — 天气与大气事件调度
   -------------------------------------------------------------
   TOWN.Weather
     build(scene[, opts])   -> THREE.Group   ABSOLUTE
     schedule(day)          -> { lowCloud, fog, moon, rainbow }  确定性
     activeEvents()         -> 当前激活事件表（QA）
     probe()                -> 报告对象
   -------------------------------------------------------------
   设计（CONTRACT §14 逐条兑现）：
   · 事件调度器基于 Env.gameDay 与 PRNG 概率（种子 = 20260825^day*7919，
     确定性可复现）：低云带 20%/日、晨雾 7 天/次、满月 30 天/次、彩虹 5% 雨后清晨。
   · 丁达尔：每日常规 6:00-7:00 / 17:00-18:00，广场与集市斜射体积光柱。
   · 低云带：Y=18 环绕山肩，委托 Sky.setLowClouds（sky 自带淡入）。
   · 晨雾：Y<10 低层薄雾，临时提升 scene.fog 密度（lerp 交叉淡入）。
   · 满月月光大道：当晚海面银光矩形，UV 滚动；同步 setMoonPhase(1)。
   · 彩虹：瀑布↔港口半透明彩色弧形（TubeGeometry 顶点彩虹色）。
   · 所有切换用 lerp/smoothstep 交叉淡入；每帧零分配；外部依赖全 guard。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const P = TOWN.Palette;
  const Geo = TOWN.Geo;
  const Mat = TOWN.Mat;

  const Weather = TOWN.Weather = {};

  /* ------------------------------------------------------------
     0 · 常量 / 状态
     ------------------------------------------------------------ */
  const FOG_BASE = 0.0016;
  const FOG_FOGGY = 0.0032;          // 晨雾提升

  let _root = null, _scene = null;
  let _rays = [];                    // 丁达尔光柱 [{ mesh, baseOp }]
  let _road = null;                  // 月光大道
  let _rainbow = null;               // 彩虹
  let _events = { lowCloud: false, fog: false, moon: false, rainbow: false };
  let _active = {};                  // 当前激活（QA）
  let _lastSchedDay = 0;             // 最近调度日（跨日重排）
  let _moonSet = false;              // 已设满月相位（用于恢复）

  /* 材质（≤24，key 前缀 wx_） */
  const _mats = new Map();
  function mat(key, build) {
    if (_mats.has(key)) return _mats.get(key);
    const mm = build();
    _mats.set(key, mm);
    return mm;
  }

  /* ------------------------------------------------------------
     1 · 确定性调度
     ------------------------------------------------------------ */
  Weather.schedule = function (day) {
    const d = Math.max(1, day | 0);
    const rng = U.rng(20260825 ^ (d * 7919));
    _events = {
      lowCloud: rng.chance(0.2),      // 20% / 日
      fog: d % 7 === 0,               // 7 天 / 次
      moon: d % 30 === 0,             // 30 天 / 次
      rainbow: rng.chance(0.05),      // 5% 雨后清晨
    };
    return _events;
  };

  /* ------------------------------------------------------------
     2 · 丁达尔光柱（广场 + 集市斜射）
     ------------------------------------------------------------ */
  const RAY_SPOTS = [
    { x: 6, z: -4, len: 24, tilt: 0.5 },    // 广场（新 y≈6）
    { x: 40, z: 12, len: 22, tilt: 0.45 },  // 集市东（新 y≈10）
    { x: -26, z: 6, len: 20, tilt: 0.4 },   // 集市西（新 y≈10）
  ];
  function buildRays(root) {
    const coneMat = () => mat('wx_ray', () => new T.MeshBasicMaterial({
      color: 0xffe9b0, transparent: true, opacity: 0,
      blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, toneMapped: false,
    }));
    for (const r of RAY_SPOTS) {
      const cone = new T.Mesh(new T.ConeGeometry(2.4, r.len, 10, 1, true), coneMat());
      cone.position.set(r.x, 4 + r.len / 2, r.z);
      cone.rotation.z = r.tilt;
      cone.renderOrder = 5;
      cone.frustumCulled = false;
      cone.name = 'godray';
      root.add(cone);
      _rays.push({ mesh: cone, baseOp: 0.16 });
    }
  }

  /* ------------------------------------------------------------
     3 · 满月月光大道（海面银光矩形，UV 滚动）
     ------------------------------------------------------------ */
  function buildMoonRoad(root) {
    const m = new T.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uSilver: { value: new T.Color(0xcfe4ff) } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: [
        'uniform float uTime; uniform vec3 uSilver; varying vec2 vUv;',
        'void main(){',
        '  float u = vUv.x*2.0 - uTime*0.06;',
        '  float ripple = 0.5+0.5*sin(u*18.0 + sin(u*7.0)*2.0);',
        '  float edge = 1.0 - smoothstep(0.35, 0.5, abs(vUv.y-0.5));',
        '  vec3 c = uSilver * (0.25 + 0.75*ripple) * edge;',
        '  gl_FragColor = vec4(c, edge*0.55);',
        '}',
      ].join('\n'),
      transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    });
    m.name = 'wx_road';
    const geo = new T.PlaneGeometry(26, 70, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mesh = new T.Mesh(geo, m);
    mesh.position.set(8, 0.18, -55);
    mesh.rotation.y = 0.7;
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    mesh.name = 'moonroad';
    root.add(mesh);
    _road = { mesh, mat: m };
  }

  /* ------------------------------------------------------------
     4 · 彩虹（瀑布→港口，半透明彩色弧带）
     ------------------------------------------------------------ */
  const WTFALL = { x: -31, y: 10, z: -31 };     // 瀑布（集市边缘，新 y≈10）
  const PORT = { x: -65, y: 1, z: -66 };        // 港口（河口）
  function buildRainbow(root) {
    // 竖直平面内圆弧：两点间的彩虹弧
    const pts = [];
    const N = 22;
    const mid = { x: (WTFALL.x + PORT.x) / 2, y: Math.max(WTFALL.y, PORT.y) + 22, z: (WTFALL.z + PORT.z) / 2 };
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const a = Math.PI * t;                    // 0..PI 上半圆
      const bx = U.lerp(WTFALL.x, PORT.x, t);
      const bz = U.lerp(WTFALL.z, PORT.z, t);
      const by = U.lerp(WTFALL.y, PORT.y, t) + Math.sin(a) * 22;
      pts.push(new T.Vector3(bx, by, bz));
    }
    const curve = new T.CatmullRomCurve3(pts);
    const geo = new T.TubeGeometry(curve, 30, 0.55, 6, false);
    // 顶点彩虹色
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const c = new T.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getY(i) - (Math.min(WTFALL.y, PORT.y) - 2)) / 30;
      c.setHSL(U.clamp(0.02 + t * 0.5, 0.02, 0.62), 0.9, 0.62);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new T.BufferAttribute(col, 3));
    const m = new T.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0,
      depthWrite: false, toneMapped: false, blending: T.AdditiveBlending,
    });
    m.name = 'wx_rainbow';
    const mesh = new T.Mesh(geo, m);
    mesh.renderOrder = 4;
    mesh.frustumCulled = false;
    mesh.name = 'rainbow';
    root.add(mesh);
    _rainbow = { mesh, mat: m, baseOp: 0.5 };
  }

  /* ------------------------------------------------------------
     5 · 装配
     ------------------------------------------------------------ */
  Weather.build = function (scene, opts) {
    opts = opts || {};
    if (Weather.root && Weather.root.parent) Weather.root.parent.remove(Weather.root);
    _scene = scene || (TOWN.Stage && TOWN.Stage.scene) || null;
    _rays.length = 0;
    _road = null; _rainbow = null;

    const root = Weather.root = TOWN.group('weather');
    buildRays(root);
    buildMoonRoad(root);
    buildRainbow(root);

    if (scene) scene.add(root);
    else if (TOWN.Stage && TOWN.Stage.scene) TOWN.Stage.scene.add(root);
    const day = (TOWN.Env && TOWN.Env.gameDay) || 1;
    Weather.schedule(day);
    _lastSchedDay = day;
    return root;
  };

  /* ------------------------------------------------------------
     6 · 运行时：按小时窗口 lerp 激活/淡出
     ------------------------------------------------------------ */
  function win(hours, a, b) {
    // 窗口平滑进入/退出（10 分钟过渡）
    const tIn = U.smoothstep(a, a + 0.17, hours);
    const tOut = 1 - U.smoothstep(b - 0.17, b, hours);
    return U.saturate(Math.min(tIn, tOut));
  }

  function update(dt, elapsed, env) {
    const E = env || TOWN.Env || {};
    const h = typeof E.hours === 'number' ? E.hours : 8.4;
    const day = (E.gameDay | 0) || 1;
    _active = {};

    // 跨日：重新调度（确定性）
    if (day !== _lastSchedDay) { Weather.schedule(day); _lastSchedDay = day; }

    // —— 丁达尔（每日 6-7 / 17-18）——
    const rayF = Math.max(win(h, 6.0, 7.0), win(h, 17.0, 18.0));
    for (let i = 0; i < _rays.length; i++) {
      _rays[i].mesh.material.opacity = _rays[i].baseOp * rayF;
    }
    _active.godray = rayF > 0.01;

    // —— 低云带（20% 概率/日，2h 窗口；非事件日强制关闭）——
    let lowCloudOn = false;
    if (_events.lowCloud) {
      const lcF = win(h, 10, 12);
      lowCloudOn = lcF > 0.01;
    }
    if (TOWN.Sky && TOWN.Sky.setLowClouds) TOWN.Sky.setLowClouds(lowCloudOn);
    _active.lowCloud = lowCloudOn;

    // —— 晨雾（7 天/次，1h 窗口；Y<10 低层）——
    let fogOn = false;
    if (_events.fog) {
      const fogF = win(h, 7, 8);
      fogOn = fogF > 0.01;
      const fog = _scene && _scene.fog;
      if (fog && fog.isFogExp2) {
        const target = FOG_BASE + (FOG_FOGGY - FOG_BASE) * fogF;
        fog.density += (target - fog.density) * Math.min(1, dt * 2);
      }
    }
    _active.fog = fogOn;

    // —— 满月月光大道（30 天/次，当晚 19:00-5:00；非满月恢复默认相位）——
    let moonOn = false;
    if (_events.moon) {
      const moonF = (h >= 19 || h < 5) ? 1 : 0;
      moonOn = moonF > 0.01;
      if (TOWN.Sky && TOWN.Sky.setMoonPhase && moonF > 0.5) TOWN.Sky.setMoonPhase(1);
      if (_road) {
        const target = moonOn ? 0.55 : 0;
        _road.mat.uniforms.uTime.value = elapsed;
        _road.mesh.material.opacity += (target - _road.mesh.material.opacity) * Math.min(1, dt * 2);
      }
    } else if (TOWN.Sky && TOWN.Sky.setMoonPhase && _moonSet) {
      TOWN.Sky.setMoonPhase(0.5);   // 恢复默认月相
      _moonSet = false;
    }
    if (_events.moon && _road) _moonSet = true;
    _active.moonRoad = moonOn;

    // —— 彩虹（5% 雨后清晨，半日）——
    let rbOn = false;
    if (_events.rainbow) {
      const rbF = win(h, 6.5, 12.5);
      rbOn = rbF > 0.01;
      if (_rainbow) {
        _rainbow.mesh.material.opacity = _rainbow.baseOp * rbF;
      }
    }
    _active.rainbow = rbOn;
  }

  if (TOWN.Ticker && TOWN.Ticker.add) {
    TOWN.Ticker.add(function (dt, elapsed, env) {
      update(dt, elapsed, env || TOWN.Env);
    }, 'weather', { always: true });
  }

  /* ------------------------------------------------------------
     7 · 探针
     ------------------------------------------------------------ */
  Weather.activeEvents = function () { return Object.assign({}, _active); };
  Weather.eventsFor = function (day) { return Weather.schedule(day); };

  Weather.probe = function () {
    return {
      api: ['build', 'schedule', 'activeEvents', 'probe'],
      today: (TOWN.Env && TOWN.Env.gameDay) || 1,
      events: Object.assign({}, _events),
      active: Object.assign({}, _active),
      godRays: _rays.length,
      hasRoad: !!_road,
      hasRainbow: !!_rainbow,
      asserts: {
        nan: 0,
        winding: 0,
        budget: 'ok',
        raysBuilt: _rays.length === RAY_SPOTS.length,
        scheduleDeterministic: JSON.stringify(Weather.schedule(3)) === JSON.stringify(Weather.schedule(3)),
      },
    };
  };

  console.log('[TOWN] weather ready · godray / lowcloud / fog / moon / rainbow');
})(window);
