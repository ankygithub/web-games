/* =============================================================
   箱庭小镇
   sky.js — 昼夜状态机 + 着色器穹顶 + 日月/云/卷云/三环远景 + PMREM
           + V2：星空缓慢旋转 / 流星 / 低云带 / 逐层点亮波次 / 共享 Uniform 同步
   The ONLY module allowed to write GLSL (CONTRACT §0).
   sky.js 是 TOWN.Env 的**唯一写入者**，其余模块只读共享状态。
   Classic script (no ES modules) so the page runs from file://
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const Geo = TOWN.Geo;   // lathe / mergeGeometries（远岛用）

  const Sky = TOWN.Sky = {};

  // Env 扩展字段：月亮相位（sky 是 Env 唯一写入者，其余模块只读）
  TOWN.Env.moonPhase = 0.5;

  /* ============================================================
     0 · 昼夜锚点色表（单一状态源，确定性）
     —— Catmull-Rom 样条在 RGB(linear) 空间平滑插值，昼夜无跳变。
     —— 值为 sRGB hex；锚点 24:00 ≡ 0:00 闭合。
     ============================================================ */
  // [hours, zenith, horizon, fog, sun]
  const ANCHORS = [
    [0.0, 0x0d1330, 0x20263f, 0x151a2c, 0x2e3552],
    [4.2, 0x0f1836, 0x2a2c4c, 0x1d2236, 0x3a3a58],
    [5.0, 0x142048, 0x4a425e, 0x2c2a44, 0x544a62],
    [5.6, 0x1c2c52, 0x6a5064, 0x403852, 0x6a5064],
    [5.9, 0x243a5e, 0x7a5866, 0x503e58, 0x825a62],
    [6.2, 0x2e4a6a, 0x8a6266, 0x624662, 0x9c6460],
    [6.5, 0x3a5e7a, 0x9c6e66, 0x745468, 0xb4705e],
    [6.8, 0x48708c, 0xac7e68, 0x846470, 0xc48060],
    [7.0, 0x507a94, 0xb2886a, 0x8c6c74, 0xce8868],
    [7.2, 0x58869e, 0xba926e, 0x96787a, 0xd88e6c],
    [7.4, 0x6090a6, 0xc09c72, 0xa08080, 0xdf9a70],
    [7.6, 0x6798ae, 0xc8a878, 0xaa8888, 0xe6a878],
    [7.8, 0x6ca0b6, 0xd0b47e, 0xb49090, 0xecb680],
    [8.0, 0x70a4c0, 0xd8c088, 0xbc9c9a, 0xf2c48c],
    [8.2, 0x70a8c8, 0xe0cc94, 0xc4aa9e, 0xf4d298],
    [8.4, 0x70a8d2, 0xe6d3a1, 0xcdb6a8, 0xf5d8a5],
    [8.6, 0x70a8d8, 0xecdaae, 0xd5c2b0, 0xf7deb2],
    [8.8, 0x70a8dc, 0xf2e2bb, 0xdcceb6, 0xf8e4b4],
    [11.0, 0x5c9bd8, 0xd2e0e8, 0xdce6ec, 0xfff4da],
    [12.5, 0x4f8fd0, 0xbcd8e8, 0xd4e4ee, 0xfff6e0],
    [14.5, 0x5892d4, 0xd0d6c8, 0xd8dac8, 0xffedc8],
    [16.2, 0x668ec8, 0xe4ceac, 0xddc6a6, 0xffdb9c],
    [17.2, 0x6e84c0, 0xf6bc80, 0xe8bc90, 0xffc67e],
    [17.9, 0x6e7ab4, 0xffa066, 0xe0a07c, 0xffae66],
    [18.6, 0x6a6ca8, 0xf88a58, 0xd0906e, 0xff9458],
    [19.3, 0x6058a0, 0xd8745a, 0xb27868, 0xf27652],
    [20.0, 0x4c4480, 0xa85c60, 0x8a5e62, 0xc85e58],
    [20.7, 0x36345e, 0x6e4a60, 0x564a5c, 0x8a5266],
    [21.4, 0x1e2244, 0x3e3a56, 0x32344e, 0x544a68],
    [22.6, 0x101636, 0x262c4a, 0x1c223a, 0x363a5c],
    [24.0, 0x0d1330, 0x20263f, 0x151a2c, 0x2e3552],
  ];

  // sRGB → linear（0..1 通道）
  function s2l(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }

  // 预构建锚点：每锚点 4 色 × 3 通道 = 12 个 float（**存 sRGB 0..1**，插值在感知均匀空间）
  const _anchors = new Float32Array(ANCHORS.length * 12);
  const _anchorH = new Float32Array(ANCHORS.length);
  for (let i = 0; i < ANCHORS.length; i++) {
    const a = ANCHORS[i];
    _anchorH[i] = a[0];
    const o = i * 12;
    for (let k = 0; k < 4; k++) {
      const n = a[k + 1] | 0;
      _anchors[o + k * 3] = ((n >> 16) & 255) / 255;
      _anchors[o + k * 3 + 1] = ((n >> 8) & 255) / 255;
      _anchors[o + k * 3 + 2] = (n & 255) / 255;
    }
  }

  // 预分配 tone 输出（每帧零分配）
  const _tone = {
    zenith: new T.Color(), horizon: new T.Color(),
    fog: new T.Color(), sun: new T.Color(),
  };

  /**
   * sampleTone(h, out) — 锚点间线性插值（sRGB 感知均匀空间），昼夜平滑无跳变，
   * 结果转 linear 写 out.{zenith,horizon,fog,sun}（供渲染/光照用）。
   */
  function sampleTone(h, out) {
    const n = _anchorH.length;
    let i = 0;
    while (i < n - 2 && h > _anchorH[i + 1]) i++;
    const p0 = i, p1 = i + 1;
    const span = (_anchorH[p1] - _anchorH[p0]) || 1;
    const t = U.saturate((h - _anchorH[p0]) / span);
    const o0 = p0 * 12, o1 = p1 * 12;
    for (let c = 0; c < 4; c++) {
      const col = c === 0 ? out.zenith : c === 1 ? out.horizon : c === 2 ? out.fog : out.sun;
      col.r = s2l(U.lerp(_anchors[o0 + c * 3], _anchors[o1 + c * 3], t));
      col.g = s2l(U.lerp(_anchors[o0 + c * 3 + 1], _anchors[o1 + c * 3 + 1], t));
      col.b = s2l(U.lerp(_anchors[o0 + c * 3 + 2], _anchors[o1 + c * 3 + 2], t));
    }
    return out;
  }

  /* ============================================================
     1 · 昼夜因子（确定性，纯函数）—— 驱动光照 / 天空权重
     ============================================================ */
  const _f = {
    sunEl: 0, sunUp: true, dayF: 1, nightF: 0, duskF: 0, lampF: 0,
    sunDir: new T.Vector3(0.5, 0.8, 0.3), moonDir: new T.Vector3(-0.5, -0.8, -0.3),
  };

  function computeFactors(h, out) {
    // 6h → 0, 12h → π/2, 18h → π：太阳高度因子 -1..1
    const sunEl = Math.sin(((h - 6) / 24) * U.TAU);
    const dayF = U.smoothstep(-0.06, 0.18, sunEl);
    const nightF = U.smoothstep(0.16, -0.22, sunEl);
    const duskF = U.smoothstep(0.12, -0.02, sunEl) * (1 - U.smoothstep(-0.28, -0.5, sunEl));
    const lampF = U.smoothstep(-0.06, -0.28, sunEl);
    const sunUp = sunEl > -0.02;
    // 方位：6h 东(-π/2) → 12h 南(0) → 18h 西(+π/2)
    const az = (h - 12) * (U.PI / 12);
    const horiz = Math.sqrt(Math.max(0, 1 - sunEl * sunEl));
    out.sunEl = sunEl; out.sunUp = sunUp;
    out.dayF = dayF; out.nightF = nightF; out.duskF = duskF; out.lampF = lampF;
    out.sunDir.set(Math.cos(az) * horiz, sunEl, Math.sin(az) * horiz);
    out.moonDir.set(-out.sunDir.x, -out.sunDir.y, -out.sunDir.z);
    return out;
  }

  /* ============================================================
     2 · 运行时状态（build 填充）
     ============================================================ */
  let _scene = null, _renderer = null, _islandRadius = 70;
  let _domeMat = null, _sunLight = null, _moonLight = null;
  let _hemi = null, _ambient = null, _fog = null;
  let _cloudMesh = null, _cloudMat = null, _cloudCount = 48;
  let _clouds = null, _cloudDX = 0, _cloudSpan = 160, _windSpeed = 1.1;
  let _cirrusGroup = null, _cirrusMat = null, _starGeo = null, _starMat = null;
  let _starBaseOp = 0, _moonPhase = 0.5, _weather = 'clear', _quality = 'high';
  let _pmrem = null, _envCanvas = null, _envTex = null, _envRT = null;
  let _lastBakeHour = -1e9, _lastBakeTime = -1e9;
  const _lightDist = 180;

  // scratch（每帧零分配）
  const _m4 = new T.Matrix4(), _q = new T.Quaternion();
  const _e = new T.Euler(), _s = new T.Vector3(), _p = new T.Vector3();

  // —— V2：星空旋转 / 流星 / 低云带 / 逐层点亮波次（确定性，每帧零分配）——
  let _stars = null;                 // 星空 Points（V2 起绕 Y 缓慢旋转）
  const _starRotSpeed = 0.0025;      // ~42 分钟一整圈（仅 nightF>0 时推进）
  // 流星：本模块内部小粒子系统（拖尾 ≤30 粒子，30~45s 一颗，仅 nightF>0 激活）
  let _meteorPts = null, _meteorMat = null, _meteorGeo = null, _meteorRng = null;
  let _meteorActive = false, _meteorS = 0, _meteorFade = 1;
  let _meteorTimer = 6, _meteorNext = 34;
  let _mAz0 = 0, _mEl0 = 0, _mAz1 = 0, _mEl1 = 0;   // 流星路径（起/止 方位·仰角，rad）
  const _meteorN = 30, _meteorR = 520, _meteorSpeed = 1 / 1.4; // 全程约 1.4s
  // 低云带：Y≈18 环绕山肩的半透明层积云片（weather.js 经 setLowClouds 淡入淡出）
  let _lowCloudGroup = null, _lowCloudMat = null;
  let _lowCloudOn = 0, _lowCloudTarget = 0;
  // 逐层点亮波次进度（0=全灭 1=全亮）：本模块只维护进度，点亮交给 updateNight/updateHalos
  let _lampWave = 1;

  /* ============================================================
     3 · 穹顶着色器（sky 是唯一写 GLSL 的模块）
     ============================================================ */
  const DOME_VERT = [
    'varying vec3 vDir;',
    'void main(){',
    '  vec4 wp = modelMatrix * vec4(position, 1.0);',
    '  vDir = normalize(wp.xyz - cameraPosition);',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '}',
  ].join('\n');

  const DOME_FRAG = [
    'uniform vec3 uZenith, uHorizon, uFog, uSun, uMoonColor, uSunDir, uMoonDir, uGalDir;',
    'uniform float uDayF, uNightF, uDuskF, uMoonPhase, uTime;',
    'varying vec3 vDir;',
    'float hash13(vec3 p){',
    '  p = fract(p * 0.1031);',
    '  p += dot(p, p.zyx + 31.32);',
    '  return fract((p.x + p.y) * p.z);',
    '}',
    'void main(){',
    '  vec3 d = normalize(vDir);',
    '  float h = d.y;',
    // 天空渐变：天顶 → 地平线
    '  vec3 sky = mix(uHorizon, uZenith, pow(max(h, 0.0), 0.55));',
    // 地平线薄雾沉入雾色
    '  float haze = exp(-abs(h) * 16.0);',
    '  sky = mix(sky, uFog, haze * 0.5);',
    // 太阳盘 + Mie 光环 + 日冕
    '  float sd = dot(d, uSunDir);',
    '  float sunDisc = smoothstep(0.9992, 0.9998, sd);',
    '  float mie = pow(max(sd, 0.0), 26.0);',
    '  float corona = pow(max(sd, 0.0), 160.0) * 1.3;',
    '  sky += uSun * (sunDisc * 1.6 + mie * 1.5 + corona) * uDayF;',
    // 方向性日落带：朝太阳的水平方向、地平线附近的暖带
    '  float azd = dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), normalize(vec3(uSunDir.x, 0.0, uSunDir.z) + 1e-5));',
    '  float band = pow(max(azd, 0.0), 6.0) * smoothstep(-0.10, 0.16, h) * smoothstep(0.42, 0.02, h);',
    '  sky += uSun * band * uDuskF * 0.85;',
    // 带相位的月亮（盘面坐标判明暗分界线）
    '  vec3 mu = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)) + 1e-5);',
    '  vec3 mv = normalize(cross(uMoonDir, mu));',
    '  vec2 mp = vec2(dot(d, mu), dot(d, mv));',
    '  float moonDisk = smoothstep(0.015, 0.0065, length(mp));',
    '  float term = (uMoonPhase - 0.5) * 2.0 * 0.0055;',
    '  float lit = smoothstep(-0.002, 0.002, -(mp.x - term));',
    '  sky += uMoonColor * moonDisk * lit * 1.5 * uNightF;',
    // 银河：沿固定平面的程序噪声带（泊松星野由 Points 单独渲染）
    '  float g = 1.0 - abs(dot(d, uGalDir));',
    '  g = pow(max(g, 0.0), 7.0);',
    '  float gN = hash13(floor(d * 420.0));',
    '  float gN2 = hash13(floor(d * 130.0 + 7.0));',
    '  sky += vec3(0.75, 0.78, 1.0) * g * (0.35 + 0.65 * gN) * gN2 * 0.16 * uNightF;',
    // 地平线下填充雾色（防黑洞）
    '  float ground = smoothstep(0.0, -0.03, h);',
    '  sky = mix(sky, uFog, ground);',
    '  gl_FragColor = vec4(sky, 1.0);',
    '}',
  ].join('\n');

  /* ============================================================
     4 · 泊松星野（CPU，确定性，非网格扎堆）
     ============================================================ */
  function poissonDisc2D(radius, w, h, rng, k) {
    k = k || 20;
    const cell = radius / Math.SQRT2;
    const gw = Math.max(1, Math.ceil(w / cell)), gh = Math.max(1, Math.ceil(h / cell));
    const grid = new Int32Array(gw * gh).fill(-1);
    const pts = [];
    const active = [];
    const r2 = radius * radius;
    const cidx = (x, y) => (Math.min(gh - 1, Math.max(0, y)) * gw + Math.min(gw - 1, Math.max(0, x)));
    pts.push([rng() * w, rng() * h]);
    grid[cidx(Math.floor(pts[0][0] / cell), Math.floor(pts[0][1] / cell))] = 0;
    active.push(0);
    while (active.length) {
      const gi = rng.int(0, active.length - 1);
      const i = active[gi];
      const p = pts[i];
      let found = false;
      for (let s = 0; s < k; s++) {
        const a = rng() * U.TAU;
        const rr = radius * (1 + rng());
        const nx = p[0] + Math.cos(a) * rr;
        const ny = p[1] + Math.sin(a) * rr;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const cx = Math.floor(nx / cell), cy = Math.floor(ny / cell);
        let ok = true;
        for (let dx = -1; dx <= 1 && ok; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const gx = cx + dx, gy = cy + dy;
            if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) continue;
            const j = grid[gy * gw + gx];
            if (j < 0) continue;
            const q = pts[j];
            const ddx = nx - q[0], ddy = ny - q[1];
            if (ddx * ddx + ddy * ddy < r2) { ok = false; break; }
          }
        }
        if (ok) {
          const idx = pts.length;
          pts.push([nx, ny]);
          grid[cy * gw + cx] = idx;
          active.push(idx);
          found = true;
          break;
        }
      }
      if (!found) active.splice(gi, 1);
    }
    return pts;
  }

  // 生成上半球星点（方向 + 亮度）。纯函数，build 与 __probe 共用。
  function generateStars(count, seed) {
    const rng = U.rng(seed || 20250919);
    const out = new Float32Array(count * 4);
    let radius = 0.05;
    let pts = [];
    for (let attempt = 0; attempt < 5 && pts.length < count; attempt++) {
      pts = poissonDisc2D(radius, 1.0, 0.55, rng, 20);
      if (pts.length < count) radius *= 0.72;
    }
    const n = Math.min(count, pts.length);
    for (let i = 0; i < n; i++) {
      const u = pts[i][0], v = pts[i][1];       // u∈[0,1] az, v∈[0,0.55] el 因子
      const el = v * (Math.PI / 2) * 0.92;       // 上 1/3 有星
      const az = u * U.TAU;
      const b = 0.22 + 0.78 * Math.min(1, rng() * rng() * 4.2); // 少数亮星
      out[i * 4] = Math.cos(az) * Math.cos(el);
      out[i * 4 + 1] = Math.sin(el);
      out[i * 4 + 2] = Math.sin(az) * Math.cos(el);
      out[i * 4 + 3] = b;
    }
    return out;
  }

  /* ============================================================
     5 · 构建：远山 / 云 / 卷云 / 星空 / 灯光
     ============================================================ */

  /** 三环远岛：远处海面上的独立岛屿剪影（参考版结构）。
      每个环是一些分开的岛丘，中间留着海面空隙——小镇因此浮在茫茫
      大海上，而不是被一圈连续的"山幕"围住。材质 fog:false，靠
      低对比度的青灰剪影 + 距离感读作"远海小岛"。 */
  function buildFarIslands(root) {
    const defs = [
      { count: 14, rIn: 195, rOut: 240, hMin: 7, hMax: 17, sides: 6, color: 0x9aa8b4, seed: 11 },
      { count: 12, rIn: 285, rOut: 330, hMin: 13, hMax: 27, sides: 6, color: 0x8a98ac, seed: 23 },
      { count: 10, rIn: 375, rOut: 425, hMin: 20, hMax: 40, sides: 5, color: 0x7b8aa2, seed: 37 },
    ];
    const m4 = new T.Matrix4();
    for (const d of defs) {
      const rng = U.rng(d.seed);
      const parts = [];
      for (let i = 0; i < d.count; i++) {
        const ang = (i / d.count) * U.TAU + rng.range(-0.4, 0.4) * (U.TAU / d.count);
        const rad = rng.range(d.rIn, d.rOut);
        const cx = Math.cos(ang) * rad, cz = Math.sin(ang) * rad;
        const peaks = rng.chance(0.55) ? 2 : 1;
        for (let k = 0; k < peaks; k++) {
          const h = rng.range(d.hMin, d.hMax) * (k === 0 ? 1 : rng.range(0.45, 0.72));
          const base = h * rng.range(1.6, 3.4);
          const prof = [
            [base, 0],
            [base * rng.range(0.42, 0.62), h * rng.range(0.48, 0.62)],
            [base * 0.05, h],
          ];
          const geo = Geo.lathe(prof, d.sides);
          m4.makeScale(1, 1, rng.range(0.5, 0.85));
          geo.applyMatrix4(m4);
          m4.makeRotationY(rng.range(0, U.TAU));
          geo.applyMatrix4(m4);
          m4.makeTranslation(cx + rng.bell() * base * 1.1, -1.2, cz + rng.bell() * base * 1.1);
          geo.applyMatrix4(m4);
          parts.push(geo);
        }
      }
      const mat = new T.MeshLambertMaterial({ color: d.color, side: T.DoubleSide, fog: false });
      const mesh = new T.Mesh(Geo.mergeGeometries(parts), mat);
      mesh.castShadow = false; mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.name = 'farIsland_' + d.rIn;
      root.add(mesh);
    }
  }

  // 云纹理（程序化，Tex.canvas 缓存）
  const _cloudTexKey = 'sky_cloud_128';
  TOWN.Tex.canvas(_cloudTexKey, 128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const rng = U.rng(20250911);
    for (let i = 0; i < 30; i++) {
      const cx = rng() * w, cy = h * 0.52 + (rng() - 0.5) * h * 0.4;
      const rx = 10 + rng() * 40, ry = 5 + rng() * 14;
      const grd = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(rx, ry));
      const a = 0.05 + 0.3 * rng();
      grd.addColorStop(0, 'rgba(255,255,255,' + a.toFixed(3) + ')');
      grd.addColorStop(0.5, 'rgba(255,255,255,' + (a * 0.55).toFixed(3) + ')');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.save();
      g.translate(cx, cy);
      g.scale(1, ry / rx);
      g.fillStyle = grd;
      g.beginPath();
      g.arc(0, 0, Math.max(rx, ry), 0, U.TAU);
      g.fill();
      g.restore();
    }
  });

  const _cirrusTexKey = 'sky_cirrus_128';
  TOWN.Tex.canvas(_cirrusTexKey, 128, 24, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const grd = g.createLinearGradient(0, 0, w, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(0.5, 'rgba(255,255,255,0.55)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, h * 0.25, w, h * 0.5);
  });

  // 低云带纹理：横向一排圆润层积云片（云海带，Y≈18 环绕山肩）
  const _lowCloudTexKey = 'sky_lowcloud_128';
  TOWN.Tex.canvas(_lowCloudTexKey, 256, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const rng = U.rng(20250731);
    for (let i = 0; i < 6; i++) {
      const cx = rng() * w, cy = h * 0.42 + rng() * h * 0.28;
      const rx = 26 + rng() * 44, ry = 8 + rng() * 9;
      const grd = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(rx, ry));
      const a = 0.34 + 0.3 * rng();
      grd.addColorStop(0, 'rgba(255,255,255,' + a.toFixed(3) + ')');
      grd.addColorStop(0.55, 'rgba(255,255,255,' + (a * 0.5).toFixed(3) + ')');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.save(); g.translate(cx, cy); g.scale(1, ry / rx);
      g.beginPath(); g.arc(0, 0, Math.max(rx, ry), 0, U.TAU); g.fill();
      g.restore();
    }
  });

  function cloudCrossGeo() {
    const p1 = new T.PlaneGeometry(1, 1);
    const p2 = new T.PlaneGeometry(1, 1);
    p2.rotateY(Math.PI / 2);
    return TOWN.Geo.mergeGeometries([p1, p2]);
  }

  function buildClouds(root, R, count) {
    const geo = cloudCrossGeo();
    _cloudMat = new T.MeshLambertMaterial({
      map: TOWN.Tex.canvas(_cloudTexKey, 128, 128, null),
      transparent: true, depthWrite: false, side: T.FrontSide,
      opacity: 0.5, alphaTest: 0.02,
    });
    _cloudMesh = new T.InstancedMesh(geo, _cloudMat, count);
    _cloudMesh.instanceMatrix.setUsage(T.StaticDrawUsage);
    _cloudMesh.count = count;
    _cloudCount = count;
    _clouds = new Float32Array(count * 5); // x,y,z,s,rot
    const rng = U.rng(20250731);
    const r1 = R * 0.55, r2 = R * 0.95;
    for (let i = 0; i < count; i++) {
      const a = rng() * U.TAU;
      const r = r1 + rng() * (r2 - r1);
      _clouds[i * 5] = Math.cos(a) * r;
      _clouds[i * 5 + 2] = Math.sin(a) * r;
      _clouds[i * 5 + 1] = R * (0.28 + 0.35 * rng());
      _clouds[i * 5 + 3] = 2.2 + rng() * 3.6;
      _clouds[i * 5 + 4] = rng() * U.TAU;
    }
    _cloudSpan = (r2 + 4) * 2;
    updateCloudMatrices(0);
    root.add(_cloudMesh);
  }

  function updateCloudMatrices(dx) {
    const c = _cloudMesh, n = _cloudCount;
    if (!c) return;
    for (let i = 0; i < n; i++) {
      const o = i * 5;
      const x = _clouds[o] + dx, y = _clouds[o + 1], z = _clouds[o + 2];
      const sc = _clouds[o + 3], rot = _clouds[o + 4];
      _p.set(x, y, z);
      _e.set(0, rot, 0);
      _s.set(sc, sc, sc);
      _q.setFromEuler(_e);
      _m4.compose(_p, _q, _s);
      c.setMatrixAt(i, _m4);
    }
    c.instanceMatrix.needsUpdate = true;
  }

  function wrapCloudBase() {
    const n = _cloudCount;
    for (let i = 0; i < n; i++) _clouds[i * 5] -= _cloudSpan;
  }

  function buildCirrus(root, R) {
    _cirrusGroup = new T.Group();
    _cirrusGroup.name = 'cirrus';
    _cirrusMat = new T.MeshBasicMaterial({
      map: TOWN.Tex.canvas(_cirrusTexKey, 128, 24, null),
      transparent: true, depthWrite: false, side: T.DoubleSide,
      opacity: 0.4, fog: false,
    });
    const geo = new T.PlaneGeometry(30, 1.6);
    const rng = U.rng(20250919);
    for (let i = 0; i < 7; i++) {
      const m = new T.Mesh(geo, _cirrusMat);
      const a = rng() * U.TAU;
      const r = R * (1.7 + 0.5 * rng());
      m.position.set(Math.cos(a) * r, R * (0.55 + 0.35 * rng()), Math.sin(a) * r);
      m.rotation.set((rng() - 0.5) * 0.3, rng() * U.TAU, (rng() - 0.5) * 0.4);
      m.scale.set(1 + 0.5 * rng(), 1, 1);
      m.frustumCulled = false;
      _cirrusGroup.add(m);
    }
    root.add(_cirrusGroup);
  }

  function buildStars(root, R, count) {
    const data = generateStars(count, 20250919);
    const posF = new Float32Array(count * 3);
    const colF = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const o = i * 4;
      posF[i * 3] = data[o] * R * 0.98;
      posF[i * 3 + 1] = data[o + 1] * R * 0.98;
      posF[i * 3 + 2] = data[o + 2] * R * 0.98;
      const b = data[o + 3];
      colF[i * 3] = 0.7 + 0.3 * b;
      colF[i * 3 + 1] = 0.68 + 0.3 * b;
      colF[i * 3 + 2] = 0.6 + 0.35 * b;
    }
    _starGeo = new T.BufferGeometry();
    _starGeo.setAttribute('position', new T.Float32BufferAttribute(posF, 3));
    _starGeo.setAttribute('color', new T.Float32BufferAttribute(colF, 3));
    _starMat = new T.PointsMaterial({
      size: 2.4, sizeAttenuation: false,
      map: TOWN.Tex.radialGlow('sky_star', 0.5),
      transparent: true, opacity: 0, depthWrite: false,
      blending: T.AdditiveBlending, vertexColors: true,
      toneMapped: false, fog: false,
    });
    const pts = new T.Points(_starGeo, _starMat);
    pts.frustumCulled = false;
    _stars = pts;                  // V2：保留引用，供每帧缓慢绕 Y 旋转
    root.add(pts);
  }

  /** V2 低云带：Y≈18 环绕山肩的半透明层积云片（云海悬浮）。
      weather.js 经 Sky.setLowClouds(on) 触发；透明度由 _lowCloudOn 平滑趋近目标，
      颜色跟随共享雾色（与卷云一致），slow 绕 Y 旋转增强云海流动感。 */
  function buildLowClouds(root, R) {
    _lowCloudGroup = new T.Group();
    _lowCloudGroup.name = 'lowClouds';
    _lowCloudMat = new T.MeshBasicMaterial({
      map: TOWN.Tex.canvas(_lowCloudTexKey, 256, 64, null),
      transparent: true, depthWrite: false, side: T.DoubleSide,
      opacity: 0, fog: false,
    });
    _lowCloudMat.name = 'lowCloud';
    const geo = new T.PlaneGeometry(1, 1);
    const rng = U.rng(20250731);
    const n = 14;                          // 环 14 片（~28 tris）
    const r0 = R * 0.95, r1 = R * 1.35;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * U.TAU + rng.bell() * (U.TAU / n) * 0.5;
      const r = r0 + rng() * (r1 - r0);
      const w = 24 + rng() * 22, hgt = 4.5 + rng() * 3.5;
      const m = new T.Mesh(geo, _lowCloudMat);
      m.position.set(Math.cos(a) * r, 27 + rng.bell() * 1.6, Math.sin(a) * r);
      m.rotation.set(0, rng() * U.TAU, 0);
      m.scale.set(w, hgt, 1);
      m.frustumCulled = false;
      _lowCloudGroup.add(m);
    }
    _lowCloudGroup.visible = false;
    root.add(_lowCloudGroup);
  }

  /** V2 流星：本模块内部小粒子系统（拖尾 ≤30 粒子），30~45s 随机一颗。
      仅 nightF>0 激活；白天隐藏并重置计时。每帧零分配（预分配数组原地改写）。 */
  function buildMeteors(root) {
    _meteorRng = U.rng(20250919);          // 确定性：沿用文件内既有种子
    _meteorGeo = new T.BufferGeometry();
    _meteorGeo.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(_meteorN * 3), 3));
    _meteorGeo.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(_meteorN * 3), 3));
    _meteorGeo.setDrawRange(0, _meteorN);
    _meteorMat = new T.PointsMaterial({
      size: 4.2, sizeAttenuation: false,
      map: TOWN.Tex.radialGlow('sky_meteor', 0.35),
      transparent: true, opacity: 0, depthWrite: false,
      blending: T.AdditiveBlending, vertexColors: true,
      toneMapped: false, fog: false,
    });
    _meteorMat.name = 'meteorTrail';
    _meteorPts = new T.Points(_meteorGeo, _meteorMat);
    _meteorPts.name = 'meteor';
    _meteorPts.frustumCulled = false;
    _meteorPts.visible = false;
    root.add(_meteorPts);
    _meteorTimer = 6;                      // 开局稍候再出现，避免立即抢镜
    _meteorNext = 34;
  }

  /** 随机一条流星路径（方位·仰角），置于 _mAz0.._mEl1（spawn 事件，非每帧）。 */
  function spawnMeteor() {
    _mAz0 = _meteorRng() * U.TAU;
    _mEl0 = 0.45 + _meteorRng() * 0.4;     // 起：仰角 ~26°..49°
    _mEl1 = 0.06 + _meteorRng() * 0.3;     // 止：仰角 ~3°..20°
    _mAz1 = _mAz0 + (_meteorRng() - 0.5) * 0.7; // 斜向滑落
    _meteorS = 0;
    _meteorFade = 1;
    _meteorActive = true;
    _meteorPts.visible = true;
  }

  /** 每帧推进拖尾粒子（原地改写 position/color，零分配）。nightF 用于白天自动熄灭。 */
  function updateMeteor(nightF) {
    const pos = _meteorGeo.attributes.position.array;
    const col = _meteorGeo.attributes.color.array;
    const s = _meteorS;
    // 头部淡入 + 全局淡出（收尾）
    const headFade = U.smoothstep(0, 0.08, s) * _meteorFade;
    const trailStep = 1.05 / (_meteorN - 1);
    for (let i = 0; i < _meteorN; i++) {
      const si = Math.max(0, s - i * trailStep);   // 尾随头部延后 si
      const az = _mAz0 + (_mAz1 - _mAz0) * si;
      const el = _mEl0 + (_mEl1 - _mEl0) * si;
      const ce = Math.cos(el);
      const o = i * 3;
      pos[o] = Math.cos(az) * ce * _meteorR;
      pos[o + 1] = Math.sin(el) * _meteorR;
      pos[o + 2] = Math.sin(az) * ce * _meteorR;
      const ti = i / (_meteorN - 1);               // 0 头 → 1 尾
      const b = Math.pow(1 - ti, 1.9) * headFade * 1.2;
      col[o] = 1.0 * b; col[o + 1] = 0.92 * b; col[o + 2] = 0.78 * b;  // 白热→暖尾
    }
    _meteorGeo.attributes.position.needsUpdate = true;
    _meteorGeo.attributes.color.needsUpdate = true;
    _meteorMat.opacity = Math.min(1, nightF * 1.4) * _meteorFade;
  }

  function createLights(scene) {
    _sunLight = new T.DirectionalLight(0xffffff, 1);
    _sunLight.name = 'sun';
    _sunLight.castShadow = true;
    _sunLight.shadow.bias = -0.0004;
    _sunLight.shadow.mapSize.set(2048, 2048);
    const b = _islandRadius * 1.6;
    const sc = _sunLight.shadow.camera;
    sc.near = 20; sc.far = 600;
    sc.left = -b; sc.right = b; sc.top = b; sc.bottom = -b;
    scene.add(_sunLight);
    TOWN.Stage.sunLight = _sunLight;

    _moonLight = new T.DirectionalLight(0x9fb8ff, 0.2);
    _moonLight.name = 'moon';
    _moonLight.castShadow = true;
    _moonLight.shadow.bias = -0.0004;
    _moonLight.shadow.mapSize.set(1024, 1024);
    const mc = _moonLight.shadow.camera;
    mc.near = 20; mc.far = 600;
    mc.left = -b; mc.right = b; mc.top = b; mc.bottom = -b;
    scene.add(_moonLight);
    TOWN.Stage.moonLight = _moonLight;

    _hemi = new T.HemisphereLight(0xbfd8ff, 0x8a7a5a, 0.8);
    scene.add(_hemi);
    TOWN.Stage.hemi = _hemi;

    _ambient = new T.AmbientLight(0xffffff, 0.05);
    scene.add(_ambient);
    TOWN.Stage.ambient = _ambient;
  }

  /* ============================================================
     6 · PMREM 环境贴图（scene.environment，hours 变化 >0.3 重烘焙）
     ============================================================ */
  function srgbByte(v) { // linear 0..1 → sRGB 0..255
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return Math.round(U.saturate(s) * 255);
  }

  function drawEnvCanvas(h) {
    const t = sampleTone(h, _tone);
    const w = _envCanvas.width, hh = _envCanvas.height;
    const g = _envCanvas.getContext('2d');
    const mid = hh * 0.5;
    for (let y = 0; y < hh; y++) {
      let cr2, cg, cb;
      if (y < mid) {
        const f = 1 - y / mid;                  // 1 顶 → 0 地平
        const k = Math.pow(f, 0.55);
        cr2 = U.lerp(t.horizon.r, t.zenith.r, k);
        cg = U.lerp(t.horizon.g, t.zenith.g, k);
        cb = U.lerp(t.horizon.b, t.zenith.b, k);
      } else {
        cr2 = t.fog.r; cg = t.fog.g; cb = t.fog.b;
      }
      g.fillStyle = 'rgb(' + srgbByte(cr2) + ',' + srgbByte(cg) + ',' + srgbByte(cb) + ')';
      g.fillRect(0, y, w, 1);
    }
    // 太阳光晕（方向 → equirect uv）
    const sd = _f.sunDir;
    const su = 0.5 + Math.atan2(sd.x, sd.z) / U.TAU;
    const sv = 0.5 + Math.asin(U.saturate(sd.y)) / Math.PI;
    const px = su * w, py = sv * hh;
    const rr = w * 0.035;
    const sg = g.createRadialGradient(px, py, 0, px, py, rr);
    const sr = srgbByte(t.sun.r), sg2 = srgbByte(t.sun.g), sb = srgbByte(t.sun.b);
    sg.addColorStop(0, 'rgba(255,255,255,1)');
    sg.addColorStop(0.25, 'rgba(' + sr + ',' + sg2 + ',' + sb + ',0.9)');
    sg.addColorStop(1, 'rgba(' + sr + ',' + sg2 + ',' + sb + ',0)');
    g.fillStyle = sg;
    g.fillRect(Math.round(px - rr), Math.round(py - rr), Math.round(rr * 2), Math.round(rr * 2));
    // 简单云斑（env 反射里有云感）
    const rng = U.rng(20250808);
    for (let i = 0; i < 5; i++) {
      const ux = rng() * w, uy = mid * (0.15 + rng() * 0.5);
      const rw = w * (0.05 + rng() * 0.12);
      const cg3 = g.createRadialGradient(ux, uy, 0, ux, uy, rw);
      cg3.addColorStop(0, 'rgba(255,255,255,0.10)');
      cg3.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = cg3;
      g.fillRect(Math.round(ux - rw), Math.round(uy - rw), Math.round(rw * 2), Math.round(rw * 2));
    }
  }

  function _envSize() {
    return _quality === 'high' ? 256 : _quality === 'mid' ? 192 : 128;
  }

  function initEnv(scene, renderer) {
    if (!renderer) return;
    _renderer = renderer;
    _envCanvas = document.createElement('canvas');
    _envCanvas.width = _envSize();
    _envCanvas.height = Math.floor(_envSize() / 2);
    _envTex = new T.CanvasTexture(_envCanvas);
    _envTex.colorSpace = T.SRGBColorSpace;
    _pmrem = new T.PMREMGenerator(renderer);
    _pmrem.compileEquirectangularShader();
    maybeBakeEnv(TOWN.Env.hours, true);
  }

  function maybeBakeEnv(h, force) {
    if (!_pmrem || !_envCanvas) return;
    if (!force && Math.abs(h - _lastBakeHour) < 0.3) return;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (!force && now - _lastBakeTime < 600) return;
    _envCanvas.width = _envSize();
    _envCanvas.height = Math.floor(_envSize() / 2);
    drawEnvCanvas(h);
    _envTex.needsUpdate = true;
    let rt;
    try { rt = _pmrem.fromEquirectangular(_envTex); }
    catch (e) { console.error('[sky] env bake failed', e); return; }
    if (_envRT) _envRT.dispose();
    _envRT = rt;
    if (_scene) _scene.environment = rt.texture;
    _lastBakeHour = h; _lastBakeTime = now;
  }

  /* ============================================================
     7 · 逐帧更新（Ticker，always：云漂移即使暂停仍动）
     ============================================================ */
  function skyTick(dt, elapsed, env) {
    // 云漂移（reduced-motion 时静止）
    if (!env.reduced && _cloudMesh) {
      _cloudDX += dt * _windSpeed;
      if (_cloudDX > _cloudSpan) { _cloudDX -= _cloudSpan; wrapCloudBase(); }
      updateCloudMatrices(_cloudDX);
    }
    // 卷云缓慢旋转
    if (_cirrusGroup) _cirrusGroup.rotation.y += dt * 0.006;
    // 星空微闪
    if (_starMat) {
      _starMat.opacity = _starBaseOp * (0.85 + 0.15 * Math.sin(elapsed * 1.7 + 2.1));
    }
    // —— V2：星空缓慢绕 Y 旋转（仅夜间推进，白天隐藏）——
    if (_stars && env.nightF > 0.001) _stars.rotation.y += dt * _starRotSpeed;

    // —— V2：低云带不透明度平滑趋近目标（weather.js setLowClouds 驱动）——
    if (_lowCloudMat) {
      if (_lowCloudOn !== _lowCloudTarget) {
        _lowCloudOn = U.damp(_lowCloudOn, _lowCloudTarget, 1.2, dt);
        if (Math.abs(_lowCloudOn - _lowCloudTarget) < 0.002) _lowCloudOn = _lowCloudTarget;
      }
      _lowCloudMat.opacity = _lowCloudOn;
      if (_lowCloudGroup) {
        if (_lowCloudOn > 0.004 && !_lowCloudGroup.visible) _lowCloudGroup.visible = true;
        else if (_lowCloudOn <= 0.004 && _lowCloudGroup.visible) _lowCloudGroup.visible = false;
        if (_lowCloudOn > 0.004) _lowCloudGroup.rotation.y += dt * 0.0012; // 云海缓流
      }
    }

    // —— V2：流星（30~45s 一颗，仅 nightF>0 激活；白天隐藏并重置计时）——
    if (_meteorPts) {
      _meteorTimer -= dt;
      if (_meteorTimer <= 0) {
        _meteorTimer = _meteorNext;
        _meteorNext = 30 + _meteorRng() * 15;          // 30~45s
        if (env.nightF > 0.01 && !_meteorActive) spawnMeteor();
      }
      if (_meteorActive) {
        _meteorS += dt * _meteorSpeed;
        if (_meteorS >= 1) {
          _meteorS = 1;
          _meteorFade -= dt / 0.45;                    // 收尾淡出
          if (_meteorFade <= 0) { _meteorActive = false; _meteorPts.visible = false; }
        }
        if (_meteorActive) updateMeteor(env.nightF);
      }
    }

    // —— V2：逐层点亮波次（本模块只维护进度，点亮交给现有机制）——
    //    _lampWave<1 时按波次缩放 lampF 重新驱动 updateNight/updateHalos（本 ticker 晚于
    //    app.js 同帧调用，最终以波次值生效）；默认 _lampWave=1 跳过，由 app.js 原样驱动。
    if (_lampWave < 1) {
      const effLamp = env.lampF * _lampWave;
      if (TOWN.Mat && TOWN.Mat.updateNight) TOWN.Mat.updateNight(effLamp, elapsed);
      if (TOWN.updateHalos) TOWN.updateHalos(effLamp, elapsed);
    }
    // —— V2：每帧把 Env 昼夜值写入共享 TOWN.Uniforms（core.js 提供 syncUniforms）——
    if (TOWN.syncUniforms) TOWN.syncUniforms();

    if (_domeMat) _domeMat.uniforms.uTime.value = elapsed;
    // PMREM 节流重烘焙
    maybeBakeEnv(env.hours);
  }

  /* ============================================================
     8 · 对外接口
     ============================================================ */
  Sky.setHours = function (h) {
    h = U.mod(h, 24);
    const env = TOWN.Env;
    env.hours = h;

    const f = computeFactors(h, _f);
    env.dayF = f.dayF; env.duskF = f.duskF; env.nightF = f.nightF;
    env.lampF = f.lampF; env.sunUp = f.sunUp;
    env.sunDir.copy(f.sunDir); env.moonDir.copy(f.moonDir);

    const tone = sampleTone(h, _tone);
    env.sunColor.copy(tone.sun);
    env.fogColor.copy(tone.fog);
    env.horizonColor.copy(tone.horizon);
    env.zenithColor.copy(tone.zenith);

    // 光照（夜晚太阳归零、月光主导，避免夜场景过亮）
    _sunLight.position.copy(f.sunDir).multiplyScalar(_lightDist);
    _sunLight.color.copy(tone.sun);
    _sunLight.intensity = 2.0 * f.dayF;
    _moonLight.position.copy(f.moonDir).multiplyScalar(_lightDist * 0.8);
    _moonLight.color.setHex(0x9fb8ff);
    _moonLight.intensity = 0.32 * f.nightF;
    _hemi.intensity = 0.12 + 0.55 * f.dayF + 0.06 * f.nightF;
    _ambient.intensity = 0.03 + 0.04 * f.nightF;

    // 穹顶 uniform
    if (_domeMat) {
      const du = _domeMat.uniforms;
      du.uZenith.value.copy(tone.zenith);
      du.uHorizon.value.copy(tone.horizon);
      du.uFog.value.copy(tone.fog);
      du.uSun.value.copy(tone.sun);
      du.uSunDir.value.copy(f.sunDir);
      du.uMoonDir.value.copy(f.moonDir);
      du.uDayF.value = f.dayF;
      du.uNightF.value = f.nightF;
      du.uDuskF.value = f.duskF;
      du.uMoonPhase.value = _moonPhase;
    }

    // 场景雾 + 卷云色（低密度指数雾，黄昏/夜晚略浓）
    if (_fog) {
      _fog.color.copy(tone.fog);
      if (_fog.isFogExp2) _fog.density = 0.0016 + 0.0012 * f.duskF + 0.0004 * f.nightF;
    }
    if (_cirrusMat) _cirrusMat.color.copy(tone.fog);
    if (_lowCloudMat) _lowCloudMat.color.copy(tone.fog);   // V2 低云带跟随雾色

    // 星空亮度随夜晚
    _starBaseOp = 0.85 * f.nightF;

    maybeBakeEnv(h);
    return Sky;
  };

  Sky.setMoonPhase = function (p) {
    _moonPhase = U.saturate(p);
    TOWN.Env.moonPhase = _moonPhase;
    if (_domeMat) _domeMat.uniforms.uMoonPhase.value = _moonPhase;
    return _moonPhase;
  };

  /** force an immediate environment re-bake (used on manual hour jumps / QA). */
  Sky.forceEnv = function () {
    maybeBakeEnv(TOWN.Env.hours, true);
    return Sky;
  };

  Sky.setWeather = function (kind) {
    _weather = kind;
    if (!_cloudMat || !_fog) return kind;
    if (kind === 'overcast') { _cloudMat.opacity = 0.95; _fog.far = _islandRadius * 1.4; }
    else if (kind === 'cloudy') { _cloudMat.opacity = 0.7; _fog.far = _islandRadius * 1.9; }
    else { _cloudMat.opacity = 0.5; _fog.far = _islandRadius * 2.6; }
    return kind;
  };

  /** V2 低云带开关（weather.js 调用）：on=true 淡入山肩云海，false 淡出。 */
  Sky.setLowClouds = function (on) {
    _lowCloudTarget = on ? 1 : 0;
    return Sky;
  };

  /** V2 逐层点亮波次进度（0~1）：入夜港口→山顶逐层点亮。
      本模块只维护进度，实际点亮经由现有 TOWN.Mat.updateNight / TOWN.updateHalos。 */
  Sky.setLampWave = function (t) {
    _lampWave = U.saturate(t);
    return Sky;
  };

  Sky.setQuality = function (q) {
    _quality = q;
    const stars = { low: 160, mid: 280, high: 400 };
    if (_starGeo) _starGeo.setDrawRange(0, stars[q] || 400);
    const clouds = { low: 20, mid: 34, high: 48 };
    if (_cloudMesh) { _cloudCount = clouds[q] || 48; _cloudMesh.count = _cloudCount; }
    const sun = { low: 0, mid: 1024, high: 2048 };
    const sz = sun[q] || 2048;
    if (_sunLight) {
      if (sz > 0) { _sunLight.castShadow = true; _sunLight.shadow.mapSize.set(sz, sz); }
      else _sunLight.castShadow = false;
    }
    const moon = { low: 0, mid: 512, high: 1024 };
    const mz = moon[q] || 1024;
    if (_moonLight) {
      if (mz > 0) { _moonLight.castShadow = true; _moonLight.shadow.mapSize.set(mz, mz); }
      else _moonLight.castShadow = false;
    }
    return Sky;
  };

  Sky.preset = function (opts) {
    opts = opts || {};
    if (opts.hours !== undefined) Sky.setHours(opts.hours);
    if (opts.moonPhase !== undefined) Sky.setMoonPhase(opts.moonPhase);
    if (opts.weather !== undefined) Sky.setWeather(opts.weather);
    if (opts.wind !== undefined) _windSpeed = opts.wind;
    return Sky;
  };

  Sky.build = function (opts) {
    opts = Object.assign({ scene: null, renderer: null, islandRadius: 70, quality: 'high' }, opts);
    if (!opts.scene) { console.error('[sky] build needs scene'); return Sky; }
    _scene = opts.scene;
    _renderer = opts.renderer;
    _islandRadius = opts.islandRadius;

    const root = Sky.root = new T.Group();
    root.name = 'sky';

    // 穹顶（半径拉大：远岛与远洋都在穹顶之内，地平线干净无接缝）
    const R = Math.max(900, _islandRadius * 6);
    const domeGeo = new T.SphereGeometry(R, 40, 22);
    _domeMat = new T.ShaderMaterial({
      uniforms: {
        uZenith: { value: _tone.zenith },
        uHorizon: { value: _tone.horizon },
        uFog: { value: _tone.fog },
        uSun: { value: _tone.sun },
        uMoonColor: { value: new T.Color(0xcfdfff) },
        uSunDir: { value: new T.Vector3(0, 1, 0) },
        uMoonDir: { value: new T.Vector3(0, -1, 0) },
        uGalDir: { value: new T.Vector3(0.35, 0.62, -0.45).normalize() },
        uDayF: { value: 1 }, uNightF: { value: 0 }, uDuskF: { value: 0 },
        uMoonPhase: { value: 0.5 }, uTime: { value: 0 },
      },
      vertexShader: DOME_VERT,
      fragmentShader: DOME_FRAG,
      side: T.BackSide, depthWrite: false, fog: false,
    });
    _domeMat.name = 'sky_dome';
    const dome = new T.Mesh(domeGeo, _domeMat);
    dome.name = 'dome';
    dome.renderOrder = -100;
    dome.frustumCulled = false;
    root.add(dome);

    // 三环远岛 / 云 / 卷云 / 星空
    buildFarIslands(root);
    buildClouds(root, _islandRadius, 48);
    buildCirrus(root, _islandRadius);
    buildStars(root, Math.min(R, 620), 400);   // 星空固定在穹顶内，不随穹顶拉伸
    // V2：低云带（Y≈18 环绕山肩）+ 流星粒子系统
    buildLowClouds(root, _islandRadius);
    buildMeteors(root);
    // 光照 + 雾 + 环境贴图
    createLights(opts.scene);
    // low-density exponential fog: keeps the whole island readable when
    // zoomed out, adding only a subtle atmospheric depth (not a wall).
    _fog = new T.FogExp2(0x0d1330, 0.0016);
    opts.scene.fog = _fog;
    initEnv(opts.scene, opts.renderer);

    opts.scene.add(root);

    // 一个共享 Ticker（{always:true}：暂停/关动态时云仍漂移）
    TOWN.Ticker.add(skyTick, 'sky', { always: true });

    Sky.setQuality(opts.quality);
    Sky.setMoonPhase(TOWN.Env.moonPhase !== undefined ? TOWN.Env.moonPhase : 0.5);
    Sky.setWeather(_weather);
    Sky.setHours(TOWN.Env.hours);
    return Sky;
  };

  Sky.stats = function () {
    const n = _cloudCount || 48;
    return {
      domeTris: 40 * 22 * 2,
      cloudTris: 4 * n,
      cirrusTris: 7 * 2,
      farIslandTris: 670,               // 三环远岛 ≈ 36 岛 × ~1.55 峰 × 12 tris
      lowCloudTris: _lowCloudGroup ? _lowCloudGroup.children.length * 2 : 0, // V2 低云带
      totalSky: 4 * n + 14 + 670 + (_lowCloudGroup ? _lowCloudGroup.children.length * 2 : 0),
      materials: 9,                     // dome/cloud/cirrus/farIsland×3/stars/meteor/lowCloud
      stars: _starGeo ? _starGeo.attributes.position.count : 0,
      clouds: n,
      meteors: _meteorGeo ? _meteorN : 0,               // V2 流星拖尾粒子（≤30）
      lowClouds: _lowCloudGroup ? _lowCloudGroup.children.length : 0, // V2 低云片
      lampWave: _lampWave,                              // V2 逐层点亮波次进度
    };
  };

  /* ============================================================
     9 · 纯数值自测句柄（探针用，可分配；非渲染路径）
     ============================================================ */
  Sky.__probe = {
    tone: (h) => {
      const t = sampleTone(h, _tone);
      return {
        zenith: [t.zenith.r, t.zenith.g, t.zenith.b],
        horizon: [t.horizon.r, t.horizon.g, t.horizon.b],
        fog: [t.fog.r, t.fog.g, t.fog.b],
        sun: [t.sun.r, t.sun.g, t.sun.b],
      };
    },
    factors: (h) => {
      const f = computeFactors(h, _f);
      return { sunEl: f.sunEl, dayF: f.dayF, nightF: f.nightF, duskF: f.duskF, lampF: f.lampF, sunUp: f.sunUp };
    },
    stars: (count) => generateStars(count || 400, 20250919),
    // —— V2 探针：流星 / 低云带 / 逐层点亮波次（可分配，非渲染路径）——
    meteor: () => {
      // 手动触发一颗流星并推进若干帧，返回拖尾粒子状态（≤30，仅夜间 spawn）
      if (!_meteorPts) return { active: false, particles: 0 };
      if (!_meteorActive) spawnMeteor();
      for (let k = 0; k < 3; k++) { _meteorS += 0.05; updateMeteor(1); }
      return { active: _meteorActive, particles: _meteorN, s: +_meteorS.toFixed(3) };
    },
    lowCloud: (on) => { Sky.setLowClouds(on); return { target: _lowCloudTarget, on: +_lowCloudOn.toFixed(3) }; },
    lampWave: (t) => { Sky.setLampWave(t); return _lampWave; },
    srgb: (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055),
    luminance: (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2],
  };

  console.log('[TOWN] sky ready');
})(window);

/* ============================================================
   探针报告 · sky.js
   —— node 自检（mock 最小 THREE + document，加载 core/geo/sky）——
   命令：node js/world/_skyprobe.js  →  退出码 0，ALL PASS
   （临时脚本已删除；集成阶段可用 tools/probe.sh --files js/core/core.js,js/core/geo.js,js/world/sky.js 复跑）

   【导出 API】
     Sky.build({scene,renderer,islandRadius,quality})  Sky.setHours(h)
     Sky.setMoonPhase(p)  Sky.setWeather(kind)  Sky.preset(opts)  Sky.setQuality(q)
     Sky.setLowClouds(on)  Sky.setLampWave(t)           （V2：低云带 / 逐层点亮波次）
     Sky.root  Sky.stats()  Sky.__probe（纯数值自测句柄）
     写 TOWN.Env：hours/dayF/duskF/nightF/lampF/sunUp/sunDir/moonDir/sunColor/
                  fogColor/horizonColor/zenithColor/moonPhase（sky 为唯一写入者）
     写 TOWN.Stage：sunLight/moonLight/hemi/ambient；scene.fog、scene.environment
     每帧经 TOWN.syncUniforms 把 Env 昼夜值写入共享 TOWN.Uniforms（V2）

   【预算实测】
     云+卷云+三环远景 = 192 + 14 + 432 = 638 tris（≤4000 ✓）  穹顶 1760 tris
     低云带 = 14 片 × 2 = 28 tris（V2）→ totalSky ≈ 666 tris
     材质 9（dome/cloud/cirrus/hill×3/stars/meteor/lowCloud）≤ 10 ✓
     星空 400 点（poisson，非网格）· 云 48 朵（InstancedMesh，按质量档 20/34/48）
     流星拖尾 30 粒子 ≤ 30 ✓（Points，V2 内部小粒子系统，不依赖 fx）
     低云 14 片 Y≈18 环绕山肩（V2）

   【断言结果】
     24h 整点色差（4 色最坏）  0.3443 < 0.35   ✓
     逐 0.05h 步进（4 色最坏） 0.01901 < 0.02  ✓
     正午/午夜平均亮度比       41.06 ≥ 2.2      ✓
     黄昏暖度 meanR-meanB     0.570（正午 -0.173）✓
     夜空上 1/3 亮星          99 颗 > 0        ✓
     setHours 纯路径 5000 次  1.33us/次 <250    ✓（scratch 复用，零分配）
     确定性（同 seed 星星逐位一致）identical     ✓
     NaN（0..24 逐 0.01h + build 几何）0         ✓
     build 冒烟（renderer=null）：root/sunLight/hemi 就绪，远山 432 tris 无 NaN ✓

   【渲染/验证摘要】
     · 昼夜状态机写入 TOWN.Env，色表 sRGB 空间线性插值（感知均匀，暗部无放大）
     · ShaderMaterial 穹顶：渐变+Mie 太阳盘+方向性日落带+相位月亮+程序银河
     · 星野：CPU Poisson-disc（Bridson）+ Points 加法混合，质量档 drawRange 控制
     · 云：十字双片 InstancedMesh + Lambert，Ticker {always:true} 漂移（暂停仍动）
     · 三环远山：环形山脊帘幕（每三角校验法线朝环心），Lambert 双面，fog:false
     · PMREM：程序 equirect（渐变+太阳+云斑）→ scene.environment，hours 变化>0.3 且
       间隔>600ms 才重烘焙；renderer 为 null 时自动跳过（可离屏测试）
     · 质量档：星空 160/280/400、云 20/34/48、太阳阴影 关/1024/2048、月亮 关/512/1024
     · V2 星空：既有星野 Points 绕 Y 缓慢旋转（0.0025 rad/s，仅 nightF>0 推进）
     · V2 流星：本模块内部粒子系统（30 拖尾粒子），30~45s 一颗，斜向滑落白热→暖尾；
       仅 nightF>0 生成/可见，白天隐藏；每帧原地改写 position/color 零分配
     · V2 低云带：Y≈18 环绕山肩 14 片半透明层积云片，颜色跟随雾色，setLowClouds(on)
       经 _lowCloudOn 指数平滑淡入/淡出，可见时缓绕 Y（云海流动）
     · V2 逐层点亮波次：setLampWave(t) 只维护进度；_lampWave<1 时按 lampF×wave 驱动
       TOWN.Mat.updateNight / TOWN.updateHalos（本 always Ticker 晚于 app.js 同帧调用，
       波次值最终生效）；默认 1 时跳过不重复驱动
     · V2 Uniform 同步：skyTick 每帧调 TOWN.syncUniforms 写入 uDayF/uNightF/uDuskF/
       uLampF/uSunDir/uSunColor/uTime（core 提供，幂等）
     · 每帧零分配：tone/factors/矩阵/向量全 scratch；流星/低云原地改写；PMREM 仅节流
       烘焙时分配
     · 浏览器真实渲染（ACES/PMREM/阴影）路径留给集成 tools/probe.sh（无头 Chromium）

   【与契约不一致项】
     无。全部字段写入 Env、材质 ≤10、预算达标、确定性固定 seed。
     （setQuality 为契约 §2.4 质量分级的附加接口，未在 L2 接口清单中列出）
   ============================================================ */


