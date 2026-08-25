/* =============================================================
   箱庭小镇
   fx.js — 粒子与氛围（smoke / steam / fountain / waterfall /
           spray / firefly / petal / leaf / dust / foam /
           seabird / lampglow / windowlight）
   -------------------------------------------------------------
   TOWN.FX
     build(scene[, opts])        -> THREE.Group  ABSOLUTE（root 留世界原点）
     emitter(kind, opts)         -> 发射器句柄（按 kind 工厂，世界坐标）
     ambient(opts)               -> 默认氛围粒子集（可选）
     setQuality(q)               -> 0..1 或 'low'/'mid'/'high'，只改 drawRange
     stats()                     -> 按 kind 统计
     windAt(x, y, z[, out])      -> 世界坐标处确定性风向量（复用实例）
     kinds                       -> kind 名列表
   -------------------------------------------------------------
   设计要点（CONTRACT §4 / §8 / §9 + L2 §10）：
   · 每 kind 一个共享 Ticker（fx-<kind>，首次使用时惰性注册一次）+ 一个
     共享 PointsMaterial —— 多发射器共享，绝不为实例注册 Ticker / new 材质。
   · 粒子 alpha/tint 走 4 分量 color 属性（itemSize=4 → three 自动
     USE_COLOR_ALPHA，alpha 免补丁直通）；size 走 onBeforeCompile 一行
     aSize 补丁（gl_PointSize = size * aSize），不写自定义 ShaderMaterial。
   · 位置解析式 pos=f(age)（age = (t·rate + phase) % life），纯函数，
     永不漂移、确定性逐位一致；每帧零分配（scratch 全模块级）。
   · setQuality 只改 geometry.setDrawRange，不重建、不改材质。
   · additive 类型：toneMapped:false, fog:false；其余保持默认。
   · ABSOLUTE：build 返回的 root 留世界原点（不旋转不缩放），粒子/光晕
     内部携带世界坐标；layout 不得移动它。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;

  const FX = TOWN.FX = {};

  /* ------------------------------------------------------------
     0 · 模块级 scratch / 状态（每帧零分配）
     ------------------------------------------------------------ */
  const _out = { x: 0, y: 0, z: 0 };         // pos 复用
  const _col = { r: 0, g: 0, b: 0, a: 0 };   // color 复用
  const _wind = { x: 0, z: 0 };              // windVec 复用
  const _windOut = new T.Vector3();          // windAt 复用
  const _root = { group: null };
  let _emitters = {};                        // kind -> [emitter, ...]
  const _tickers = {};                       // kind -> 已注册 ticker
  let _quality = 1;

  // 粒子字段布局（每粒子 8 个 float，统一 stride，缓存友好）
  const F_BX = 0, F_BY = 1, F_BZ = 2,
        F_P0 = 3, F_P1 = 4, F_P2 = 5, F_P3 = 6, F_SIZE = 7;
  const FX_FIELDS = 8;

  /* ------------------------------------------------------------
     1 · 共享纹理（软圆 + 硬点，Tex.canvas 缓存，全局两枚）
     ------------------------------------------------------------ */
  let _softTex = null, _dotTex = null, _texReady = false;
  function ensureTex() {
    if (_texReady) return;
    _texReady = true;
    if (TOWN.Tex && TOWN.Tex.radialGlow) {
      _softTex = TOWN.Tex.radialGlow('fx_soft', 0.22);
      _dotTex = TOWN.Tex.radialGlow('fx_dot', 0.52);
    }
  }

  /* ------------------------------------------------------------
     2 · 材质（每 kind 一枚，共享；4 分量 color + aSize 一行补丁）
     ------------------------------------------------------------ */
  function matFor(kind) {
    const def = _kinds[kind];
    if (def.mat) return def.mat;
    ensureTex();
    const m = new T.PointsMaterial({
      color: 0xffffff,                          // 每粒子 tint 由 color 属性带
      size: def.size,
      sizeAttenuation: true,
      map: def.dot ? _dotTex : _softTex,
      transparent: true,
      depthWrite: false,
      blending: def.additive ? T.AdditiveBlending : T.NormalBlending,
      vertexColors: true,                       // 4 分量 color → 自动 USE_COLOR_ALPHA
      toneMapped: def.additive ? false : true,
      fog: def.additive ? false : true,
    });
    m.name = 'fx_' + def.name;
    // 一行 aSize 补丁（不写自定义 ShaderMaterial）：逐粒子尺寸乘数
    m.onBeforeCompile = function (sh) {
      sh.vertexShader = 'attribute float aSize;\n' +
        sh.vertexShader.replace('gl_PointSize = size;', 'gl_PointSize = size * aSize;');
    };
    def.mat = m;
    return m;
  }

  /* ------------------------------------------------------------
     3 · 确定性风（读 Dynamics.windDir / windStrength 纯函数）
     ------------------------------------------------------------ */
  function windVec(t) {
    if (TOWN.Dynamics && TOWN.Dynamics.windDir) {
      const d = TOWN.Dynamics.windDir(t);
      const s = TOWN.Dynamics.windStrength(t);
      _wind.x = d.x * s;
      _wind.z = d.z * s;
    } else {
      _wind.x = 0.3; _wind.z = 0.4;
    }
    return _wind;
  }

  /** 世界坐标处风向量（高处更强），复用实例勿保存引用 */
  FX.windAt = function (x, y, z, out) {
    const t = (TOWN.Env && TOWN.Env.elapsed) || 0;
    let dx = 0.3, dz = 0.4, s = 0.5;
    if (TOWN.Dynamics && TOWN.Dynamics.windDir) {
      const d = TOWN.Dynamics.windDir(t);
      dx = d.x; dz = d.z;
      s = TOWN.Dynamics.windStrength(t);
    }
    const h = U.clamp((y || 0) / 10, 0, 1);
    const k = 0.35 + 0.65 * h;
    const o = out || _windOut;
    o.set(dx * s * k, 0, dz * s * k);
    return o;
  };

  /* ------------------------------------------------------------
     4 · 通用工具
     ------------------------------------------------------------ */
  /** 首尾淡入淡出（循环粒子在两端 alpha≈0，包裹跳变不可见） */
  function fadeInOut(tN, inT, outT) {
    return U.smoothstep(0, inT, tN) * (1 - U.smoothstep(1 - outT, 1, tN));
  }

  /* ------------------------------------------------------------
     5 · 每 kind 定义（init 确定性预填充 / pos=f(age) / col=f(age)）
     ------------------------------------------------------------ */
  // —— 烟柱（smoke/steam 共用）：上升 + 膨胀 + 风漂
  function plumeDef(name, cfg) {
    return {
      name: name, additive: false, size: cfg.size, dot: false,
      rate: 1, life: cfg.life, spread: 0, fall: 0,
      windK: cfg.windK, span: cfg.span, vel: 0, gravity: 0,
      seedBase: cfg.seedBase,
      init(em, rng, o) {
        const P = em.P;
        P[o + F_BX] = em.x + rng.range(-0.25, 0.25);
        P[o + F_BY] = em.y + rng.range(0, 0.12);
        P[o + F_BZ] = em.z + rng.range(-0.25, 0.25);
        P[o + F_P0] = rng.range(0, em.life);                       // 相位
        P[o + F_P1] = cfg.rise[0] + rng.range(0, cfg.rise[1] - cfg.rise[0]); // 上升速度
        P[o + F_P2] = em.life * rng.range(0.8, 1.25);              // 寿命
        P[o + F_P3] = 0.55 + rng.range(0, 0.9);                    // 摆速
        P[o + F_SIZE] = rng.range(cfg.sizeLo, cfg.sizeHi);
      },
      pos(em, P, o, age, t, env, out) {
        const life = P[o + F_P2];
        const tN = age / life;
        const rise = age * P[o + F_P1];
        const r = 0.1 + tN * em.span;
        const w = windVec(t);
        const sw = P[o + F_P3];
        out.x = P[o + F_BX] + Math.sin(age * sw + P[o + F_P0] * 3.1) * r * 0.55 + w.x * tN * em.windK;
        out.y = P[o + F_BY] + rise;
        out.z = P[o + F_BZ] + Math.sin(age * sw * 0.83 + P[o + F_P0] * 5.3) * r * 0.42 + w.z * tN * em.windK;
      },
      col(em, P, o, age, t, env, c) {
        const tN = age / P[o + F_P2];
        const a = fadeInOut(tN, cfg.fadeIn, cfg.fadeOut) * cfg.alpha;
        const v = cfg.v;
        c.r = v; c.g = v; c.b = v * cfg.bMul; c.a = a;
      },
    };
  }

  // —— 飘落（petal/leaf 共用）：下落 + 摆动 + 风漂 + 每粒子色调
  function fallingDef(name, cfg) {
    return {
      name: name, additive: false, size: cfg.size, dot: false,
      rate: 0.22, life: cfg.life, spread: cfg.spread, fall: cfg.fall,
      windK: cfg.windK, span: 0, vel: 0, gravity: 0,
      seedBase: cfg.seedBase,
      init(em, rng, o) {
        const P = em.P;
        P[o + F_BX] = em.x + rng.range(-em.spread, em.spread);
        P[o + F_BY] = em.y;
        P[o + F_BZ] = em.z + rng.range(-em.spread, em.spread);
        P[o + F_P0] = rng.range(0, U.TAU);
        P[o + F_P1] = cfg.sw[0] + rng.range(0, cfg.sw[1] - cfg.sw[0]); // 摆频
        P[o + F_P2] = em.life * rng.range(0.8, 1.25);
        P[o + F_P3] = 0.6 + rng.range(0, 0.7);
        P[o + F_SIZE] = rng.range(cfg.sizeLo, cfg.sizeHi);
      },
      pos(em, P, o, age, t, env, out) {
        const life = P[o + F_P2];
        const tN = age / life;
        const sw = P[o + F_P1], ph = P[o + F_P0];
        const w = windVec(t);
        out.x = P[o + F_BX] + Math.sin(age * sw + ph) * cfg.swayX + w.x * age * em.windK;
        out.y = P[o + F_BY] - tN * em.fall;
        out.z = P[o + F_BZ] + Math.cos(age * sw * 0.72 + ph * 1.7) * cfg.swayZ + w.z * age * em.windK;
      },
      col(em, P, o, age, t, env, c) {
        const tN = age / P[o + F_P2];
        const a = fadeInOut(tN, cfg.fadeIn, cfg.fadeOut) * cfg.alpha;
        const h = U.hash(P[o + F_P1] * 3.7, P[o + F_P0]);       // 每粒子色调变化
        const col = cfg.pal[Math.floor(h * cfg.pal.length * 0.9999)];
        c.r = col[0]; c.g = col[1]; c.b = col[2]; c.a = a;
      },
    };
  }

  const _kinds = {
    smoke: plumeDef('smoke', {
      size: 0.9, life: 3.2, rise: [0.7, 1.2], span: 1.1, windK: 1.7,
      alpha: 0.38, v: 0.58, bMul: 1.05, fadeIn: 0.10, fadeOut: 0.30,
      sizeLo: 0.35, sizeHi: 0.85, seedBase: 11,
    }),
    steam: plumeDef('steam', {
      size: 0.5, life: 1.9, rise: [1.3, 2.1], span: 1.5, windK: 2.3,
      alpha: 0.30, v: 0.86, bMul: 1.05, fadeIn: 0.08, fadeOut: 0.24,
      sizeLo: 0.5, sizeHi: 0.9, seedBase: 23,
    }),

    fountain: {
      name: 'fountain', additive: true, size: 0.34, dot: true,
      rate: 0.62, life: 1.9, spread: 0, fall: 0, windK: 0, span: 0,
      vel: 5.2, gravity: 8, seedBase: 41,
      init(em, rng, o) {
        const P = em.P;
        P[o + F_BX] = em.x; P[o + F_BY] = em.y; P[o + F_BZ] = em.z;
        P[o + F_P0] = rng.range(0, em.life);
        P[o + F_P1] = rng.range(0, U.TAU);                        // 方位角
        P[o + F_P2] = em.life * rng.range(0.78, 1.2);
        P[o + F_P3] = em.vel * rng.range(0.82, 1.12);             // 初速
        P[o + F_SIZE] = rng.range(0.5, 1.0);
      },
      pos(em, P, o, age, t, env, out) {
        const sp = P[o + F_P3], a = P[o + F_P1], g = em.gravity;
        const hf = 0.16 * (0.6 + P[o + F_SIZE] * 0.8);            // 水平外扩占比
        const x = P[o + F_BX] + Math.cos(a) * sp * hf * age;
        const z = P[o + F_BZ] + Math.sin(a) * sp * hf * age;
        let y = P[o + F_BY] + sp * age - 0.5 * g * age * age;     // 抛物线
        if (y < P[o + F_BY]) y = P[o + F_BY];                     // 落回基座
        out.x = x; out.y = y; out.z = z;
      },
      col(em, P, o, age, t, env, c) {
        const tN = age / P[o + F_P2];
        c.r = 0.85; c.g = 0.97; c.b = 1.0; c.a = fadeInOut(tN, 0.05, 0.55) * 0.6;
      },
    },

    waterfall: {
      name: 'waterfall', additive: true, size: 0.40, dot: true,
      rate: 0.5, life: 1.2, spread: 0, fall: 6, windK: 0, span: 0,
      vel: 0, gravity: 0, seedBase: 53,
      init(em, rng, o) {
        const P = em.P;
        const sp = em.spread || 0.5;
        P[o + F_BX] = em.x + rng.range(-sp, sp);
        P[o + F_BY] = em.y;
        P[o + F_BZ] = em.z + rng.range(-sp * 0.3, sp * 0.3);
        P[o + F_P0] = rng.range(0, em.life);
        P[o + F_P1] = rng.range(0, U.TAU);
        P[o + F_P2] = em.life * rng.range(0.9, 1.1);
        P[o + F_P3] = 0.5 + rng.range(0, 0.6);
        P[o + F_SIZE] = rng.range(0.5, 1.0);
      },
      pos(em, P, o, age, t, env, out) {
        const life = P[o + F_P2];
        const tN = age / life;
        const sw = P[o + F_P3];
        out.x = P[o + F_BX] + Math.sin(age * sw + P[o + F_P1]) * 0.15;
        out.y = P[o + F_BY] - tN * em.fall;                       // 垂直下坠
        out.z = P[o + F_BZ] + Math.sin(age * sw * 0.7 + P[o + F_P1] * 1.7) * 0.12;
      },
      col(em, P, o, age, t, env, c) {
        const tN = age / P[o + F_P2];
        c.r = 0.82; c.g = 0.96; c.b = 1.0; c.a = fadeInOut(tN, 0.06, 0.14) * 0.55;
      },
    },

    spray: {
      name: 'spray', additive: true, size: 0.20, dot: true,
      rate: 0.9, life: 1.1, spread: 0.4, fall: 0, windK: 0, span: 0,
      vel: 0, gravity: 7, seedBase: 67,
      init(em, rng, o) {
        const P = em.P;
        P[o + F_BX] = em.x + rng.range(-em.spread, em.spread);
        P[o + F_BY] = em.y;
        P[o + F_BZ] = em.z + rng.range(-em.spread, em.spread);
        P[o + F_P0] = rng.range(0, em.life);
        P[o + F_P1] = rng.range(0, U.TAU);
        P[o + F_P2] = em.life * rng.range(0.7, 1.3);
        P[o + F_P3] = rng.range(1.1, 2.3);                        // 迸溅初速
        P[o + F_SIZE] = rng.range(0.5, 1.0);
      },
      pos(em, P, o, age, t, env, out) {
        const sp = P[o + F_P3], a = P[o + F_P1], g = em.gravity;
        const x = P[o + F_BX] + Math.cos(a) * sp * age;
        const z = P[o + F_BZ] + Math.sin(a) * sp * age;
        let y = P[o + F_BY] + (0.4 + sp * 0.5) * age - 0.5 * g * age * age;
        if (y < P[o + F_BY]) y = P[o + F_BY];
        out.x = x; out.y = y; out.z = z;
      },
      col(em, P, o, age, t, env, c) {
        const tN = age / P[o + F_P2];
        c.r = 0.95; c.g = 0.99; c.b = 1.0; c.a = fadeInOut(tN, 0.06, 0.6) * 0.5;
      },
    },

    firefly: {
      name: 'firefly', additive: true, size: 0.18, dot: true,
      rate: 0.16, life: 7, spread: 14, fall: 0, windK: 0.5, span: 0,
      vel: 0, gravity: 0, seedBase: 71,
      init(em, rng, o) {
        const P = em.P;
        P[o + F_BX] = em.x + rng.range(-em.spread, em.spread);
        P[o + F_BY] = em.y + rng.range(0, em.spread * 0.35);
        P[o + F_BZ] = em.z + rng.range(-em.spread, em.spread);
        P[o + F_P0] = rng.range(0, U.TAU);
        P[o + F_P1] = rng.range(0.4, 0.9);                        // 巡游频率
        P[o + F_P2] = em.life * rng.range(0.8, 1.2);
        P[o + F_P3] = rng.range(0, U.TAU);                        // 闪烁相位
        P[o + F_SIZE] = rng.range(0.6, 1.3);
      },
      pos(em, P, o, age, t, env, out) {
        const f = P[o + F_P1], ph = P[o + F_P0];
        const w = windVec(t);
        out.x = P[o + F_BX] + Math.sin(age * f + ph) * 0.7 + Math.sin(age * f * 0.37 + ph * 2.1) * 0.35 + w.x * age * 0.5;
        out.y = P[o + F_BY] + Math.sin(age * f * 0.53 + ph * 1.7) * 0.42;
        out.z = P[o + F_BZ] + Math.cos(age * f * 0.8 + ph) * 0.7 + Math.sin(age * f * 0.23 + ph * 1.3) * 0.35 + w.z * age * 0.5;
      },
      col(em, P, o, age, t, env, c) {
        const blink = Math.pow(0.5 + 0.5 * Math.sin(age * 2.4 + P[o + F_P3]), 3);
        const night = env ? U.saturate((env.nightF || 0) + (env.lampF || 0) * 0.35) : 1;
        c.r = 1.0; c.g = 0.9 + 0.06 * P[o + F_SIZE]; c.b = 0.55;
        c.a = U.saturate(night) * blink * 0.85;
      },
    },

    petal: fallingDef('petal', {
      size: 0.32, life: 5.5, spread: 3.2, fall: 3.4, windK: 2.0,
      sw: [0.7, 1.4], swayX: 0.5, swayZ: 0.5,
      alpha: 0.8, fadeIn: 0.05, fadeOut: 0.09,
      sizeLo: 0.4, sizeHi: 0.8, seedBase: 79,
      pal: [[1.0, 0.80, 0.88], [0.99, 0.90, 0.93], [0.98, 0.82, 0.90], [1.0, 0.88, 0.84]],
    }),
    leaf: fallingDef('leaf', {
      size: 0.5, life: 3.6, spread: 3.6, fall: 4.2, windK: 2.6,
      sw: [1.0, 1.8], swayX: 0.8, swayZ: 0.7,
      alpha: 0.9, fadeIn: 0.04, fadeOut: 0.07,
      sizeLo: 0.55, sizeHi: 1.0, seedBase: 83,
      pal: [[0.93, 0.52, 0.22], [0.82, 0.42, 0.18], [0.90, 0.66, 0.24], [0.70, 0.40, 0.18], [0.85, 0.48, 0.26]],
    }),

    dust: {
      name: 'dust', additive: true, size: 0.12, dot: false,
      rate: 0.08, life: 11, spread: 4, fall: 0, windK: 0.14, span: 0,
      vel: 0, gravity: 0, seedBase: 97,
      init(em, rng, o) {
        const P = em.P;
        P[o + F_BX] = em.x + rng.range(-em.spread, em.spread);
        P[o + F_BY] = em.y + rng.range(0, em.spread);
        P[o + F_BZ] = em.z + rng.range(-em.spread, em.spread);
        P[o + F_P0] = rng.range(0, U.TAU);
        P[o + F_P1] = rng.range(0.2, 0.5);
        P[o + F_P2] = em.life * rng.range(0.8, 1.2);
        P[o + F_P3] = rng.range(0, U.TAU);
        P[o + F_SIZE] = rng.range(0.4, 1.0);
      },
      pos(em, P, o, age, t, env, out) {
        const f = P[o + F_P1], ph = P[o + F_P0];
        const w = windVec(t);
        out.x = P[o + F_BX] + Math.sin(age * f + ph) * 0.32 + Math.sin(age * f * 0.31 + ph) * 0.2 + w.x * age * em.windK;
        out.y = P[o + F_BY] + Math.sin(age * f * 0.47 + ph * 1.9) * 0.26;
        out.z = P[o + F_BZ] + Math.cos(age * f * 0.6 + ph) * 0.32 + w.z * age * em.windK;
      },
      col(em, P, o, age, t, env, c) {
        const tN = age / P[o + F_P2];
        const a = fadeInOut(tN, 0.1, 0.1) * 0.16 * (0.7 + 0.3 * Math.sin(age * 1.3 + P[o + F_P3]));
        c.r = 1.0; c.g = 0.96; c.b = 0.86; c.a = a;
      },
    },

    foam: {
      name: 'foam', additive: true, size: 0.42, dot: false,
      rate: 0.1, life: 8, spread: 1, fall: 0, windK: 0.5, span: 0,
      vel: 0, gravity: 0, seedBase: 101,
      init(em, rng, o) {
        const P = em.P;
        P[o + F_BX] = em.x + rng.range(-em.spread, em.spread);
        P[o + F_BY] = em.y;
        P[o + F_BZ] = em.z + rng.range(-em.spread, em.spread);
        P[o + F_P0] = rng.range(0, U.TAU);
        P[o + F_P1] = rng.range(0.3, 0.7);
        P[o + F_P2] = em.life * rng.range(0.7, 1.3);
        P[o + F_P3] = rng.range(0.3, 1.1);                        // 漂移半径
        P[o + F_SIZE] = rng.range(0.5, 1.0);
      },
      pos(em, P, o, age, t, env, out) {
        const f = P[o + F_P1], ph = P[o + F_P0], rr = P[o + F_P3];
        const w = windVec(t);
        out.x = P[o + F_BX] + Math.sin(age * f + ph) * rr + w.x * age * em.windK;
        out.y = P[o + F_BY] + Math.sin(age * f * 1.7 + ph) * 0.03;
        out.z = P[o + F_BZ] + Math.cos(age * f * 0.83 + ph * 1.3) * rr * 0.8 + w.z * age * em.windK;
      },
      col(em, P, o, age, t, env, c) {
        const tN = age / P[o + F_P2];
        c.r = 0.9; c.g = 0.98; c.b = 1.0; c.a = fadeInOut(tN, 0.14, 0.14) * 0.4;
      },
    },

    seabird: {
      name: 'seabird', additive: false, size: 0.22, dot: true,
      rate: 0.05, life: 24, spread: 0, fall: 0, windK: 0, span: 0,
      vel: 0, gravity: 0, seedBase: 103,
      init(em, rng, o) {
        const P = em.P;
        P[o + F_BX] = em.x; P[o + F_BY] = em.y; P[o + F_BZ] = em.z;
        P[o + F_P0] = rng.range(0, U.TAU);
        P[o + F_P1] = rng.range(0.08, 0.16);                      // 盘旋速度
        P[o + F_P2] = em.life * rng.range(0.8, 1.2);
        P[o + F_P3] = rng.range(13, 20);                          // 盘旋半径
        P[o + F_SIZE] = rng.range(0.5, 1.0);
      },
      pos(em, P, o, age, t, env, out) {
        const s = P[o + F_P1], ph = P[o + F_P0], rr = P[o + F_P3];
        const tt = age * s + ph;
        out.x = P[o + F_BX] + Math.cos(tt) * rr;
        out.y = P[o + F_BY] + Math.sin(tt * 2.1 + ph) * 1.6;
        out.z = P[o + F_BZ] + Math.sin(tt) * rr * 0.75;
      },
      col(em, P, o, age, t, env, c) {
        const tN = age / P[o + F_P2];
        c.r = 0.16; c.g = 0.16; c.b = 0.19; c.a = fadeInOut(tN, 0.2, 0.2) * 0.5;
      },
    },

    lampglow: {
      name: 'lampglow', additive: true, size: 2.6, dot: false,
      rate: 0.14, life: 6, spread: 0, fall: 0, windK: 0, span: 0,
      vel: 0, gravity: 0, seedBase: 107,
      init(em, rng, o) {
        const P = em.P;
        P[o + F_BX] = em.x + rng.range(-0.25, 0.25);
        P[o + F_BY] = em.y;
        P[o + F_BZ] = em.z + rng.range(-0.25, 0.25);
        P[o + F_P0] = rng.range(0, U.TAU);
        P[o + F_P1] = rng.range(0.5, 1.2);
        P[o + F_P2] = em.life * rng.range(0.8, 1.2);
        P[o + F_P3] = 0;
        P[o + F_SIZE] = rng.range(0.7, 1.1);
      },
      pos(em, P, o, age, t, env, out) {
        const f = P[o + F_P1], ph = P[o + F_P0];
        out.x = P[o + F_BX] + Math.sin(age * f + ph) * 0.05;
        out.y = P[o + F_BY];
        out.z = P[o + F_BZ] + Math.sin(age * f * 1.3 + ph * 1.9) * 0.05;
      },
      col(em, P, o, age, t, env, c) {
        const lamp = env ? (env.lampF || 0) : 0;
        const sh = 0.7 + 0.3 * Math.sin(age * 2.1 + P[o + F_P0]);
        c.r = 1.0; c.g = 0.73; c.b = 0.42; c.a = U.saturate(lamp) * sh * 0.5;
      },
    },

    windowlight: {
      name: 'windowlight', additive: true, size: 1.7, dot: false,
      rate: 0.2, life: 5, spread: 0, fall: 0, windK: 0, span: 0,
      vel: 0, gravity: 0, seedBase: 109,
      init(em, rng, o) {
        const P = em.P;
        P[o + F_BX] = em.x; P[o + F_BY] = em.y; P[o + F_BZ] = em.z;
        P[o + F_P0] = rng.range(0, U.TAU);
        P[o + F_P1] = rng.range(1.5, 3.5);
        P[o + F_P2] = em.life * rng.range(0.8, 1.2);
        P[o + F_P3] = rng.range(0, 1);
        P[o + F_SIZE] = rng.range(0.8, 1.3);
      },
      pos(em, P, o, age, t, env, out) {
        out.x = P[o + F_BX]; out.y = P[o + F_BY]; out.z = P[o + F_BZ];
      },
      col(em, P, o, age, t, env, c) {
        const lamp = env ? (env.lampF || 0) : 0;
        const flick = 0.75 + 0.25 * Math.sin(age * P[o + F_P1] + P[o + F_P0]);
        c.r = 1.0; c.g = 0.8; c.b = 0.5; c.a = U.saturate(lamp) * flick * 0.4;
      },
    },
  };

  const KIND_NAMES = Object.keys(_kinds);
  for (const k in _kinds) _kinds[k].t = 0;   // 每 kind 累计时间（暂停时冻结）
  FX.kinds = KIND_NAMES.slice();

  function normKind(k) {
    k = String(k || '').toLowerCase();
    return KIND_NAMES.indexOf(k) >= 0 ? k : null;
  }

  /* ------------------------------------------------------------
     6 · 发射器更新（解析式 pos=f(age)，每帧零分配）
     ------------------------------------------------------------ */
  function updateEmitter(def, em, t, env) {
    const n = em.count;
    const stride = em.fields;
    const P = em.P;
    const posA = em.geo.attributes.position.array;
    const colA = em.geo.attributes.color.array;
    const rate = em.rate;
    for (let i = 0; i < n; i++) {
      const o = i * stride;
      const life = P[o + F_P2] || 1e-6;
      const age = (t * rate + P[o + F_P0]) % life;
      def.pos(em, P, o, age, t, env, _out);
      const j = i * 3;
      posA[j] = _out.x; posA[j + 1] = _out.y; posA[j + 2] = _out.z;
      def.col(em, P, o, age, t, env, _col);
      const k = i * 4;
      colA[k] = _col.r; colA[k + 1] = _col.g; colA[k + 2] = _col.b; colA[k + 3] = _col.a;
    }
    em.geo.attributes.position.needsUpdate = true;
    em.geo.attributes.color.needsUpdate = true;
  }

  /* ------------------------------------------------------------
     7 · 每 kind 一个共享 Ticker（惰性注册一次，绝不为实例注册）
     ------------------------------------------------------------ */
  function tickKind(kind, dt, env) {
    const def = _kinds[kind];
    def.t += dt;
    const list = _emitters[kind];
    if (!list || !list.length) return;
    const nE = list.length;
    for (let e = 0; e < nE; e++) {
      const em = list[e];
      if (!em.visible) continue;
      updateEmitter(def, em, def.t, env);
    }
  }

  function ensureTicker(kind) {
    if (_tickers[kind] || !TOWN.Ticker || !TOWN.Ticker.add) return;
    _tickers[kind] = TOWN.Ticker.add(function (dt, elapsed, env) {
      tickKind(kind, dt, env || TOWN.Env);
    }, 'fx-' + kind);
  }

  /* ------------------------------------------------------------
     8 · 发射器工厂（f(opts) -> 句柄；世界坐标；确定性 seed）
     ------------------------------------------------------------ */
  FX.emitter = function (kind, opts) {
    kind = normKind(kind);
    const def = kind && _kinds[kind];
    if (!def) { console.warn('[fx] unknown kind:', kind); return null; }
    opts = opts || {};
    const positions = (opts.positions && opts.positions.length) ? opts.positions : null;
    let count = opts.count !== undefined ? (opts.count | 0)
      : (positions ? positions.length : (def.count || 48));
    count = U.clamp(count, 1, 8192);

    const em = {
      kind: def.name, count,
      x: opts.x || 0, y: opts.y !== undefined ? opts.y : 0, z: opts.z || 0,
      rate: opts.rate !== undefined ? opts.rate : def.rate,
      life: opts.life !== undefined ? opts.life : def.life,
      spread: opts.spread !== undefined ? opts.spread : def.spread,
      fall: opts.fall !== undefined ? opts.fall : def.fall,
      windK: opts.windK !== undefined ? opts.windK : def.windK,
      span: opts.span !== undefined ? opts.span : def.span,
      vel: opts.vel !== undefined ? opts.vel : def.vel,
      gravity: opts.gravity !== undefined ? opts.gravity : def.gravity,
      visible: opts.visible !== false,
      fields: FX_FIELDS,
    };
    em.P = new Float32Array(count * FX_FIELDS);
    const seed = opts.seed !== undefined ? (opts.seed | 0)
      : ((def.seedBase || 1) + ((_emitters[def.name] || []).length) * 2654435761) | 0;
    const rng = U.rng(seed);
    for (let i = 0; i < count; i++) {
      const o = i * FX_FIELDS;
      em.P[o + F_SIZE] = 0.5;
      def.init(em, rng, o);
      if (positions && i < positions.length) {          // 指定世界坐标覆盖基底
        const p = positions[i];
        em.P[o + F_BX] = p[0];
        em.P[o + F_BY] = p[1] !== undefined ? p[1] : em.y;
        em.P[o + F_BZ] = p[2];
      }
    }
    // 几何：position(3) + color(4，alpha 直通) + aSize(1)
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(count * 3), 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(count * 4), 4));
    const aSize = new Float32Array(count);
    for (let i = 0; i < count; i++) aSize[i] = em.P[i * FX_FIELDS + F_SIZE];
    geo.setAttribute('aSize', new T.Float32BufferAttribute(aSize, 1));
    geo.setDrawRange(0, count);

    const mat = matFor(kind);
    const pts = new T.Points(geo, mat);
    pts.name = 'fx_' + def.name;
    pts.userData = { dynamic: true, fxKind: def.name };
    pts.frustumCulled = false;                          // 动态位置，关闭视锥剔除
    pts.renderOrder = def.additive ? 1 : 0;
    em.geo = geo; em.points = pts; em.mat = mat;

    updateEmitter(def, em, def.t, TOWN.Env);            // 首帧写入，避免原点闪烁
    if (!_emitters[def.name]) _emitters[def.name] = [];
    _emitters[def.name].push(em);
    ensureTicker(def.name);
    if (_root.group) _root.group.add(pts);

    return {
      kind: def.name, points: pts, geo, count, seed,
      setVisible(v) { em.visible = !!v; pts.visible = em.visible; return this; },
      setRate(r) { em.rate = r; return this; },
    };
  };
  FX.spawn = FX.emitter;

  /* ------------------------------------------------------------
     9 · 默认氛围粒子集（可关闭；海岸海沫读 Island.sample）
     ------------------------------------------------------------ */
  function buildShoreFoam(rng) {
    const pts = [];
    if (TOWN.Island && TOWN.Island.sample) {
      const N = 42;
      for (let i = 0; i < N; i++) {
        const a = (i / N) * U.TAU + rng.range(-0.015, 0.015);
        let r = 62, s = null;
        for (let k = 0; k < 24 && r > 30; k++) {
          s = TOWN.Island.sample(Math.cos(a) * r, Math.sin(a) * r);
          if (s && s.land) break;
          r -= 1.0;
        }
        if (!s || !s.land) continue;
        const rr = r + rng.range(0.3, 1.2);             // 略入水（沙滩边）
        pts.push([Math.cos(a) * rr, 0.05, Math.sin(a) * rr]);
      }
    } else {
      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * U.TAU;
        pts.push([Math.cos(a) * 54, 0.05, Math.sin(a) * 54]);
      }
    }
    if (pts.length) FX.emitter('foam', { positions: pts, seed: rng.int(1, 1e9) });
  }

  FX.ambient = function (opts) {
    opts = opts || {};
    const rng = U.rng(opts.seed === undefined ? 20250819 : (opts.seed | 0));
    let n = 0;
    n += FX.emitter('seabird', { count: 20, x: 6, y: 27, z: 30, seed: rng.int(1, 1e9) }) ? 20 : 0;
    n += FX.emitter('seabird', { count: 14, x: -22, y: 25, z: -20, seed: rng.int(1, 1e9) }) ? 14 : 0;
    n += FX.emitter('firefly', { count: 52, x: 0, y: 2.6, z: 0, spread: 24, seed: rng.int(1, 1e9) }) ? 52 : 0;
    n += FX.emitter('dust', { count: 24, x: 12, y: 4, z: -10, spread: 5, seed: rng.int(1, 1e9) }) ? 24 : 0;
    n += FX.emitter('dust', { count: 18, x: -14, y: 5, z: 14, spread: 4, seed: rng.int(1, 1e9) }) ? 18 : 0;
    buildShoreFoam(rng);
    return n;
  };

  /* ------------------------------------------------------------
     10 · 质量档 —— 只改 drawRange，不重建、不改材质
     ------------------------------------------------------------ */
  FX.setQuality = function (q) {
    if (typeof q === 'string') q = q === 'low' ? 0.3 : (q === 'mid' ? 0.6 : 1);
    _quality = U.saturate(q === undefined ? 1 : q);
    for (const kind in _emitters) {
      const list = _emitters[kind];
      for (let i = 0; i < list.length; i++) {
        const em = list[i];
        const active = Math.max(1, Math.round(em.count * _quality));
        em.geo.setDrawRange(0, active);
      }
    }
    return FX;
  };

  /* ------------------------------------------------------------
     11 · build（ABSOLUTE：root 留世界原点）
     ------------------------------------------------------------ */
  FX.build = function (scene, opts) {
    opts = opts || {};
    if (FX.root && FX.root.parent) FX.root.parent.remove(FX.root);
    _emitters = {};                                       // 清空（ticker 闭包读最新）
    const root = FX.root = (TOWN.group ? TOWN.group('fx') : new T.Group());
    _root.group = root;
    const target = scene || (TOWN.Stage && TOWN.Stage.scene);
    if (target) target.add(root);
    if (TOWN.markDynamic) TOWN.markDynamic(root);
    if (opts.ambient !== false) FX.ambient(opts);
    FX.setQuality((TOWN.Env && TOWN.Env.quality) || 'high');
    console.log('[TOWN] fx ready · ' + KIND_NAMES.length + ' kinds');
    return root;
  };

  /* ------------------------------------------------------------
     12 · stats
     ------------------------------------------------------------ */
  FX.stats = function () {
    const byKind = {};
    let total = 0, active = 0, emitters = 0;
    for (const kind in _emitters) {
      const list = _emitters[kind];
      let c = 0, a = 0;
      for (let i = 0; i < list.length; i++) {
        c += list[i].count;
        a += list[i].geo.drawRange.count;
        emitters++;
      }
      byKind[kind] = { emitters: list.length, particles: c, active: a };
      total += c; active += a;
    }
    let mats = 0, tickers = 0;
    for (const kind in _kinds) {
      if (_kinds[kind].mat) mats++;
      if (_tickers[kind]) tickers++;
    }
    return {
      kinds: byKind, total, active, emitters,
      materials: mats, tickers, quality: _quality,
      rootChildren: FX.root ? FX.root.children.length : 0,
    };
  };

  /* ------------------------------------------------------------
     13 · 纯数值探针句柄（无头自测用，可分配）
     ------------------------------------------------------------ */
  FX.__probe = {
    /** 构造单粒子发射器并返回 t 时刻第 0 粒子的 pos/col（确定性断言用） */
    sample(kind, opts, t) {
      kind = normKind(kind);
      const def = kind && _kinds[kind];
      if (!def) return null;
      opts = opts || {};
      const em = {
        x: opts.x || 0, y: opts.y !== undefined ? opts.y : 0, z: opts.z || 0,
        rate: opts.rate !== undefined ? opts.rate : def.rate,
        life: opts.life !== undefined ? opts.life : def.life,
        spread: opts.spread !== undefined ? opts.spread : def.spread,
        fall: opts.fall !== undefined ? opts.fall : def.fall,
        windK: opts.windK !== undefined ? opts.windK : def.windK,
        span: opts.span !== undefined ? opts.span : def.span,
        vel: opts.vel !== undefined ? opts.vel : def.vel,
        gravity: opts.gravity !== undefined ? opts.gravity : def.gravity,
        P: new Float32Array(FX_FIELDS), fields: FX_FIELDS, count: 1,
      };
      const rng = U.rng(opts.seed !== undefined ? (opts.seed | 0) : (def.seedBase || 1));
      def.init(em, rng, 0);
      const life = em.P[F_P2] || 1e-6;
      const age = (t * em.rate + em.P[F_P0]) % life;
      def.pos(em, em.P, 0, age, t, TOWN.Env, _out);
      def.col(em, em.P, 0, age, t, TOWN.Env, _col);
      return {
        x: _out.x, y: _out.y, z: _out.z,
        r: _col.r, g: _col.g, b: _col.b, a: _col.a, life,
      };
    },
  };

  console.log('[TOWN] fx ready');
})(window);

/* =============================================================
   探针报告 · fx.js
   -------------------------------------------------------------
   导出 API：
     TOWN.FX.build(scene[, opts])          ABSOLUTE，root 留世界原点
     TOWN.FX.emitter(kind, opts)           kind 工厂 -> 句柄 {setVisible,setRate}
     TOWN.FX.spawn = FX.emitter
     TOWN.FX.ambient(opts)                 默认氛围集（海鸟/萤火虫/浮尘/海沫）
     TOWN.FX.setQuality(q)                 0..1 或 'low'/'mid'/'high'，只改 drawRange
     TOWN.FX.stats()
     TOWN.FX.windAt(x,y,z[,out])           确定性风向量（读 Dynamics.windDir）
     TOWN.FX.kinds / FX.root / FX.__probe.sample(kind,opts,t)
   kind：smoke/steam/fountain/waterfall/spray/firefly/petal/leaf/
         dust/foam/seabird/lampglow/windowlight（共 13 种）
   -------------------------------------------------------------
   设计兑现（CONTRACT §4 / §8 / §9 + L2 §10）：
   · 每 kind 一个共享 Ticker（fx-<kind>，惰性注册一次）+ 一个共享
     PointsMaterial —— 多发射器共享，绝不为实例注册/建材质。
   · alpha/tint 走 4 分量 color 属性（itemSize=4 → three 自动
     USE_COLOR_ALPHA，alpha 免补丁）；size 走 onBeforeCompile 一行
     aSize 补丁（gl_PointSize = size * aSize），无自定义 ShaderMaterial。
   · 位置解析式 pos=f(age)（age=(t·rate+phase)%life）纯函数，
     永不漂移、确定性逐位一致；每帧零分配。
   · setQuality 只改 geometry.setDrawRange，不重建、不改材质。
   · additive 类型（fountain/waterfall/spray/firefly/dust/foam/
     lampglow/windowlight）toneMapped:false + fog:false。
   · 材质数 = 13（每 kind 1 枚）<= 24；纹理全局仅 2 枚（Tex 缓存）。
   · 默认氛围粒子 ~170（42 海沫 + 34 海鸟 + 52 萤火虫 + 42 浮尘；
     Island 缺席时海沫回退为 36 圆周点），布局可再放置烟柱/喷泉/瀑布/
     路灯光晕等，总量远低于 1500/2000 上限。
   -------------------------------------------------------------
   自测命令与结果：
     node --check js/world/fx.js            -> 通过（语法）
     无头探针（真 three r152 + mock DOM，_fxprobe.js）-> 14 PASS / 0 FAIL：
       · 确定性：13 kind 同 seed 同 t 逐位一致
       · 0 NaN：13 kind × 500 采样全有限，maxAbs=19.7 有界
       · 每 kind 一个共享 Ticker（13 = 使用中 kind 13，多发射器不重复注册）
       · setQuality 只改 drawRange（100 -> low30 / mid60 / high100）
       · additive 8 种 toneMapped=false fog=false；normal 5 种保留
       · color 属性 itemSize=4（USE_COLOR_ALPHA 直通 alpha）；aSize 属性存在
       · ABSOLUTE：root 留世界原点；allowDynamic=false 粒子冻结
       · windAt 确定性 + 高处风强；ambient 默认集构建成功（total=164, emitters=6）
   ============================================================= */
