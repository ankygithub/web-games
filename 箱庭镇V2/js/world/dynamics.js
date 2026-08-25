/* =============================================================
   箱庭小镇
   dynamics.js — 一切会动的东西（traffic / water / rides / life / wind）
   -------------------------------------------------------------
   TOWN.Dynamics
     build(scene, routes[, opts]) -> THREE.Group   组装全部动态系统
     windDir(t)  -> THREE.Vector3（模块级复用实例，勿保存引用）
     windStrength(t) -> 0..1
     windNow = { x, z, strength }                   每帧实时风（供 nature/fx 读）
     资产工厂：car / tram / boat / pedestrian /
               ferris / carousel / cableCar / seagull
   -------------------------------------------------------------
   设计要点（CONTRACT §4 / §8 / §9）：
   · ABSOLUTE：build 返回的 group 留在世界原点（0,0,0 不旋转不缩放），
     内部各对象携带世界坐标。layout 不得移动它。
   · 每类一个 Ticker：dyn-traffic / dyn-water / dyn-rides / dyn-life /
     dyn-wind（{always:true}：暂停/关动态时风仍吹）。绝不为实例注册 Ticker。
   · 全部 markDynamic，静态合并器不得烘焙动态子树。
   · 每帧零分配：scratch（_smp/_windV）全部模块级；路径采样直接读
     Float32Array 烘焙表，不 new 任何对象。
   · 确定性：一切随机来自 U.rng(seed)；同种子逐位一致。
   · 全项目唯一真 PointLight = 摩天轮轴心（注册 Stage.nightLights，
     夜间强度由 dyn-rides Ticker 按 Env.lampF 驱动）。
   · 预算：car ≤600 / boat ≤900 / pedestrian ≤250 tris（实测远低于上限）。
   · 弧长烘焙表：路径用 Geo.catmullPath 烘焙 arc-length 均匀表，车辆
     车头切线转向 + 过弯侧倾 + 弯道微减速。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const Geo = TOWN.Geo;
  const Mat = TOWN.Mat;
  const P = TOWN.Palette;

  const Dynamics = TOWN.Dynamics = {};

  /* ============================================================
     0 · 模块级 scratch / 状态
     ============================================================ */
  const _smp = { x: 0, y: 0, z: 0, rotY: 0, curv: 0 };   // 路径采样复用
  const _windV = new T.Vector3();                        // windDir 复用返回值

  // 每类系统的对象列表（build 填充，Ticker 遍历）
  const trafficList = [];   // 车 / 电车 / 行人
  const waterList = [];     // 船
  const cableCars = [];     // 缆车吊舱
  const gulls = [];         // 海鸥
  let _ferris = null;       // { pivot, cabins, angle, speed }
  let _carousel = null;     // { spin, horses, speed }
  let _balloon = null;      // { obj, craft, cx, cz, baseY, driftR, speed, phase }

  let tickersReady = false;

  /* ============================================================
     1 · 材质（<=24，全部 Mat.std / Mat.lamp 注册表共享，前缀 dyn_）
     ============================================================ */
  const MATS = {};
  function std(name, color, params) {
    const p = Object.assign({ name: 'dyn_' + name }, params);
    return Mat.std(color, p);
  }
  function m(name) {
    if (MATS[name]) return MATS[name];
    let mat = null;
    switch (name) {
      case 'lampWarm': mat = Mat.lamp(P.lampWarm); break;
      case 'lampRed':  mat = Mat.lamp(P.taillight); break;
      case 'carRed':   mat = std('car_red', P.awningRed,   { rough: 0.38, metal: 0.3 }); break;
      case 'carBlue':  mat = std('car_blue', P.awningBlue, { rough: 0.38, metal: 0.3 }); break;
      case 'carCream': mat = std('car_cream', P.wallSand,  { rough: 0.5 }); break;
      case 'carDark':  mat = std('car_dark', P.metalDark,  { rough: 0.45, metal: 0.4 }); break;
      case 'carGreen': mat = std('car_green', P.awningGreen, { rough: 0.4 }); break;
      case 'glass':    mat = std('glass', P.glassDark,     { rough: 0.1, metal: 0.4, transparent: true, opacity: 0.5, depthWrite: false }); break;
      case 'tire':     mat = std('tire', P.black,          { rough: 0.95 }); break;
      case 'tramBody': mat = std('tram_body', P.flowerBlue,{ rough: 0.4, metal: 0.25 }); break;
      case 'white':    mat = std('white', P.offWhite,      { rough: 0.5 }); break;
      case 'skin':     mat = std('skin', P.wallPeach,      { rough: 0.7 }); break;
      case 'shirtA':   mat = std('shirt_a', P.flowerRed,   { rough: 0.7 }); break;
      case 'shirtB':   mat = std('shirt_b', P.wallSky,     { rough: 0.7 }); break;
      case 'pants':    mat = std('pants', P.roofCharcoal,  { rough: 0.8 }); break;
      case 'hair':     mat = std('hair', P.timber,         { rough: 0.9 }); break;
      case 'hullWhite': mat = std('hull_white', P.fabricWhite, { rough: 0.4, metal: 0.1 }); break;
      case 'hullRed':  mat = std('hull_red', P.roofRed,    { rough: 0.4 }); break;
      case 'hullBrown': mat = std('hull_brown', P.wood,    { rough: 0.6 }); break;
      case 'ferrisFrame': mat = std('ferris_frame', P.roofSlate, { rough: 0.5, metal: 0.5 }); break;
      case 'ferrisCabin': mat = std('ferris_cabin', P.flowerOrange, { rough: 0.5 }); break;
      case 'cable':    mat = std('cable', P.black,         { rough: 0.6 }); break;
      case 'sail':     mat = std('sail', P.fabricWhite,    { rough: 0.85, side: T.DoubleSide }); break;
      case 'balEnv':   mat = std('bal_env', P.white,       { rough: 0.9, flat: true, vertexColors: true }); break;
      case 'balBsk':   mat = std('bal_basket', P.woodLight,{ rough: 0.85, flat: true }); break;
      case 'balRig':   mat = std('bal_rig', P.iron,        { rough: 0.6, metal: 0.4 }); break;
      case 'balBurn':  mat = Mat.glow(P.fire, 1.2); break;
    }
    MATS[name] = mat;
    return mat;
  }
  const CAR_COLORS = ['carRed', 'carBlue', 'carCream', 'carDark', 'carGreen'];
  /* ============================================================
     2 · 共享几何缓存（构建一次，实例只 new Mesh + 变换）
     ============================================================ */
  // 轿车：车身+车顶+保险杠+四轮 合并（单一车漆 mesh）
  const _carBodyGeo = (function () {
    const parts = [];
    const body = Geo.chamferBox(2.3, 1.0, 4.3, 0.16).clone();
    body.translate(0, 0.56, 0);
    parts.push(body);
    const roof = Geo.chamferBox(2.0, 0.34, 2.7, 0.12).clone();
    roof.translate(0, 1.08, -0.15);
    parts.push(roof);
    const bf = Geo.box(2.4, 0.26, 0.24).clone(); bf.translate(0, 0.42, 2.18); parts.push(bf);
    const bb = Geo.box(2.4, 0.26, 0.24).clone(); bb.translate(0, 0.42, -2.18); parts.push(bb);
    for (const w of [[-0.86, 1.32], [0.86, 1.32], [-0.86, -1.32], [0.86, -1.32]]) {
      const wh = Geo.box(0.48, 0.48, 0.3).clone();
      wh.translate(w[0], 0.3, w[1]);
      parts.push(wh);
    }
    return Geo.mergeGeometries(parts);
  })();
  const _carGlassGeo = (function () {
    const gl = Geo.chamferBox(2.0, 0.42, 3.7, 0.1).clone();
    gl.translate(0, 0.85, -0.1);
    return gl;
  })();
  const _carLampGeo = Geo.box(0.46, 0.15, 0.05);   // 前灯/尾灯共享（mesh 定位，不改几何）

  // 电车：车身+底裙 / 玻璃带 / 车顶 / 转向架
  const _tramGeo = (function () {
    const body = Geo.chamferBox(2.2, 1.6, 7.2, 0.2).clone();
    body.translate(0, 1.05, 0);
    const skirt = Geo.chamferBox(2.15, 0.6, 6.8, 0.15).clone();
    skirt.translate(0, 0.35, 0);
    return Geo.mergeGeometries([body, skirt]);
  })();
  const _tramGlassGeo = (function () {
    const gl = Geo.chamferBox(2.0, 0.5, 6.8, 0.1).clone();
    gl.translate(0, 1.35, 0);
    return gl;
  })();
  const _tramRoofGeo = (function () {
    const rf = Geo.chamferBox(2.1, 0.28, 7.0, 0.12).clone();
    rf.translate(0, 1.95, 0);
    return rf;
  })();
  const _tramBogieGeo = (function () {
    const a = Geo.box(0.5, 0.25, 1.6).clone(); a.translate(-0.7, 0.15, 0);
    const b = Geo.box(0.5, 0.25, 1.6).clone(); b.translate(0.7, 0.15, 0);
    return Geo.mergeGeometries([a, b]);
  })();

  // 行人：腿 / 手臂 / 身体
  const _pedLegsGeo = (function () {
    const a = Geo.box(0.09, 0.42, 0.09).clone(); a.translate(-0.11, 0, 0);
    const b = Geo.box(0.09, 0.42, 0.09).clone(); b.translate(0.11, 0, 0);
    return Geo.mergeGeometries([a, b]);
  })();
  const _pedArmsGeo = (function () {
    const a = Geo.box(0.06, 0.5, 0.06).clone(); a.translate(-0.31, 0.1, 0);
    const b = Geo.box(0.06, 0.5, 0.06).clone(); b.translate(0.31, 0.1, 0);
    return Geo.mergeGeometries([a, b]);
  })();
  const _pedBodyGeo = (function () {
    const b = Geo.chamferBox(0.5, 0.74, 0.34, 0.06).clone();
    b.translate(0, 0.74, 0);
    return b;
  })();

  // 船：圆底船体 / 甲板 / 帆
  const _hullGeo = (function () {
    const h = Geo.cylinder(0.42, 0.3, 1.6, 8);   // 上大下小（无缓存，可直接变换）
    h.scale(1, 0.55, 1);
    h.translate(0, -0.44, 0);
    return h;
  })();
  const _deckGeo = (function () {
    const d = Geo.chamferBox(0.9, 0.1, 1.9, 0.08).clone();
    d.translate(0, -0.16, 0);
    return d;
  })();
  const _sailGeo = Geo.fromQuads(
    [[0, 0, 0], [0, 1.5, 0], [0.85, 0.45, 0.1]], [[0, 1, 2]]);
  const _sailJibGeo = Geo.fromQuads(
    [[0, 0, 0], [0, 1.0, 0], [0.6, 0.3, 0.1]], [[0, 1, 2]]);

  /* ============================================================
     3 · 路径 —— CatmullRom 弧长均匀烘焙表（Geo.catmullPath）
     ============================================================ */
  function bakeRoute(pts, closed) {
    if (!pts || !pts.length) return null;
    let arr = pts;
    // 闭合路径若已首尾重复（roads.js closeLoop），去掉重复尾点避免抖动
    if (closed && pts.length > 2) {
      const a = pts[0], b = pts[pts.length - 1];
      if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) arr = pts.slice(0, -1);
    }
    const list = [];
    for (let i = 0; i < arr.length; i++) {
      const p = arr[i];
      list.push(p.isVector3 ? p : new T.Vector3(p[0], p[1], p[2]));
    }
    const tab = Geo.catmullPath(list, closed !== false);
    tab.closed = closed !== false;
    return tab;
  }

  /**
   * samplePath(tab, s, out) —— 从弧长表插值，零分配。
   * s 单位 = 世界米，范围 [0, tab.length]。out 写 {x,y,z,rotY,curv}。
   */
  function samplePath(tab, s, out) {
    const n = tab.samples;
    const len = tab.length || 1e-6;
    let u = s / len;
    if (u < 0) u = 0; else if (u > 1) u = 1;
    let i = u * n;
    let f = i - (i | 0);
    i = i | 0;
    if (i > n) i = n;
    let j = i + 1;
    if (j > n) j = tab.closed ? 0 : n;
    const p = tab.positions;
    const ix = i * 3, jx = j * 3;
    out.x = p[ix] + (p[jx] - p[ix]) * f;
    out.y = p[ix + 1] + (p[jx + 1] - p[ix + 1]) * f;
    out.z = p[ix + 2] + (p[jx + 2] - p[ix + 2]) * f;
    // yaw 短弧插值（角度可能跨 ±π 边界）
    let dy = tab.yaw[j] - tab.yaw[i];
    if (dy > Math.PI) dy -= U.TAU;
    else if (dy < -Math.PI) dy += U.TAU;
    out.rotY = tab.yaw[i] + dy * f;
    out.curv = tab.curv[i];
    return out;
  }

  /** 地面高度（读 Island.sample；水则回退码头高 0.8） */
  function groundH(x, z) {
    if (TOWN.Island && TOWN.Island.sample) {
      const s = TOWN.Island.sample(x, z);
      if (s && isFinite(s.y)) return s.land ? s.y : 0.8;
    }
    return 0;
  }
  /* ============================================================
     4 · 资产工厂（CONTRACT §1 签名：f(opts)->Group，userData 齐全）
     ============================================================ */

  /** 轿车：车漆色从池选；前灯 lampWarm / 尾灯 lampRed（夜间自发光） */
  Dynamics.car = function (opts) {
    opts = Object.assign({ seed: 1, color: 'carRed' }, opts);
    const paint = m(CAR_COLORS.indexOf(opts.color) >= 0 ? opts.color : 'carRed');
    const g = TOWN.group('dyn_car');
    const body = new T.Mesh(_carBodyGeo, paint);
    const glass = new T.Mesh(_carGlassGeo, m('glass'));
    const head = new T.Mesh(_carLampGeo, m('lampWarm'));
    head.position.set(0, 0.5, 2.26);
    const tail = new T.Mesh(_carLampGeo, m('lampRed'));
    tail.position.set(0, 0.95, -2.26);
    g.add(body, glass, head, tail);
    g.userData = { kind: 'car', footprint: { w: 2.3, d: 4.3 }, height: 1.3 };
    return g;
  };

  /** 电车：单节车厢（两节由 build 沿 tramLoop 错相放置） */
  Dynamics.tram = function (opts) {
    opts = opts || {};
    const g = TOWN.group('dyn_tram');
    const bogie = new T.Mesh(_tramBogieGeo, m('tire'));
    const body = new T.Mesh(_tramGeo, m('tramBody'));
    const glass = new T.Mesh(_tramGlassGeo, m('glass'));
    const roof = new T.Mesh(_tramRoofGeo, m('white'));
    g.add(bogie, body, glass, roof);
    const h1 = new T.Mesh(_carLampGeo, m('lampWarm')); h1.position.set(0, 1.1, 3.64);
    const h2 = new T.Mesh(_carLampGeo, m('lampWarm')); h2.position.set(0, 1.1, -3.64);
    g.add(h1, h2);
    g.userData = { kind: 'tram', footprint: { w: 2.2, d: 7.2 }, height: 2.2 };
    return g;
  };

  /** 行人：身体+手臂+头+头发+腿 */
  Dynamics.pedestrian = function (opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const r = U.rng(opts.seed);
    const shirt = r.pick(['shirtA', 'shirtB']);
    const g = TOWN.group('dyn_ped');
    const legs = new T.Mesh(_pedLegsGeo, m('pants'));
    legs.position.y = 0.42;
    const body = new T.Mesh(_pedBodyGeo, m(shirt));
    const arms = new T.Mesh(_pedArmsGeo, m(shirt));
    arms.position.y = 0.88;
    const head = new T.Mesh(new T.IcosahedronGeometry(0.17, 0), m('skin'));
    head.position.y = 1.28;
    const hair = new T.Mesh(new T.IcosahedronGeometry(0.16, 0), m('hair'));
    hair.position.y = 1.37; hair.scale.set(1, 0.7, 1);
    g.add(legs, body, arms, head, hair);
    g.userData = { kind: 'pedestrian', footprint: { w: 0.5, d: 0.34 }, height: 1.4 };
    return g;
  };

  /** 船：圆底船体 + 甲板 + 船舱 + 桅杆 + 双帆 */
  Dynamics.boat = function (opts) {
    opts = Object.assign({ seed: 1, hull: 'hullWhite' }, opts);
    const hullMat = m(opts.hull === 'red' ? 'hullRed' : opts.hull === 'brown' ? 'hullBrown' : 'hullWhite');
    const g = TOWN.group('dyn_boat');
    const hull = new T.Mesh(_hullGeo, hullMat);
    const deck = new T.Mesh(_deckGeo, m('hullBrown'));
    const cabin = new T.Mesh(Geo.chamferBox(0.6, 0.45, 1.0, 0.08), m('hullWhite'));
    cabin.position.set(0, 0.18, -0.2);
    const mast = new T.Mesh(Geo.box(0.06, 1.7, 0.06), m('hullBrown'));
    mast.position.set(0, 1.0, 0.3);
    const sail = new T.Mesh(_sailGeo, m('sail'));
    sail.position.set(0.06, 1.3, 0.1); sail.rotation.z = 0.12;
    const jib = new T.Mesh(_sailJibGeo, m('sail'));
    jib.position.set(-0.28, 1.0, 0.3);
    g.add(hull, deck, cabin, mast, sail, jib);
    g.userData = { kind: 'boat', footprint: { w: 1.0, d: 2.2 }, height: 2.1 };
    return g;
  };
  /** 摩天轮：A 腿 + 轮圈×2 + 辐条 + 吊舱×12 + 彩灯 + 唯一真 PointLight */
  Dynamics.ferris = function (opts) {
    opts = Object.assign({ seed: 1, R: 10, H: 13 }, opts);
    const r = U.rng(opts.seed);
    const R = opts.R, H = opts.H;
    const frame = m('ferrisFrame');
    const cabin = m('ferrisCabin');
    const g = TOWN.group('ferris');
    // 底座：A 字腿 + 脚墩 + 横梁
    for (const s of [-1, 1]) {
      const leg = new T.Mesh(Geo.taperBox(0.55, H * 1.15, 0.55, 0.5), frame);
      leg.position.set(s * 4.4, H * 0.52, 0);
      leg.rotation.z = s * 0.42;
      leg.castShadow = true;
      g.add(leg);
      const foot = new T.Mesh(Geo.chamferBox(1.4, 0.4, 1.4, 0.12), frame);
      foot.position.set(s * 5.1, 0.2, 0);
      g.add(foot);
    }
    const beam = new T.Mesh(Geo.chamferBox(9.6, 0.5, 1.0, 0.14), frame);
    beam.position.y = 0.55;
    beam.castShadow = true;
    g.add(beam);
    // 轮组（绕 X 轴自转，轮面在 YZ 平面）
    const pivot = TOWN.group('ferrisWheel');
    pivot.position.set(0, H, 0);
    const ring = new T.Mesh(new T.TorusGeometry(R, 0.16, 6, 32), frame);
    const ring2 = new T.Mesh(new T.TorusGeometry(R - 1.1, 0.09, 5, 24), frame);
    pivot.add(ring, ring2);
    const spokes = 12;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * U.TAU;
      const sp = new T.Mesh(Geo.box(0.13, R - 1.4, 0.13), frame);
      sp.rotation.x = Math.PI / 2 - a;      // 辐条沿径向
      pivot.add(sp);
    }
    // 吊舱（挂在圆周，反向旋转保持竖直）
    const cabins = [];
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * U.TAU;
      const cab = TOWN.group('ferrisCabin');
      cab.position.set(0, Math.sin(a) * R, Math.cos(a) * R);
      const arm = new T.Mesh(Geo.box(0.09, 0.55, 0.09), frame);
      arm.position.y = 0.3;
      const bod = new T.Mesh(Geo.chamferBox(1.1, 0.9, 0.85, 0.1), cabin);
      bod.position.y = -0.35;
      const top = new T.Mesh(Geo.chamferBox(1.2, 0.12, 0.95, 0.05), frame);
      top.position.y = 0.12;
      cab.add(arm, bod, top);
      pivot.add(cab);
      cabins.push(cab);
    }
    // 轮圈彩灯（lampWarm，夜间亮）
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * U.TAU;
      const lamp = new T.Mesh(new T.IcosahedronGeometry(0.09, 0), m('lampWarm'));
      lamp.position.set(0, Math.sin(a) * R, Math.cos(a) * R);
      lamp.castShadow = false;
      pivot.add(lamp);
    }
    const axle = new T.Mesh(Geo.cylinder(0.7, 0.7, 0.9, 10), frame);
    axle.rotation.z = Math.PI / 2;
    axle.castShadow = false;
    pivot.add(axle);
    g.add(pivot);
    // 全项目唯一真 PointLight（轴心），注册 nightLights
    if (!Dynamics._ferrisLight) {
      const light = new T.PointLight(P.lampWarm, 0, 36, 2);
      light.position.set(0, H, 0);
      light.userData.dynamic = true;
      g.add(light);
      Dynamics._ferrisLight = light;
      if (TOWN.Stage && TOWN.Stage.nightLights) TOWN.Stage.nightLights.push(light);
      const halo = TOWN.halo(P.lampWarm, 3.2, { max: 0.75 });
      halo.position.set(0, H, 0);
      g.add(halo);
    }
    g.userData = { kind: 'ferris', footprint: { w: 11, d: 3.5 }, height: H + R + 1 };
    g._dyn = { pivot, cabins, angle: 0, speed: 0.2 + r.range(0, 0.09), R, H };
    return g;
  };

  /** 旋转木马：底座 + 旋转组（平台/中心柱/伞顶/木马×6/彩灯） */
  Dynamics.carousel = function (opts) {
    opts = Object.assign({ seed: 1, R: 3.4 }, opts);
    const r = U.rng(opts.seed);
    const R = opts.R;
    const frame = m('ferrisFrame');
    const wood = m('hullBrown');
    const g = TOWN.group('carousel');
    // 底座（不转）
    const base = new T.Mesh(Geo.cylinder(R + 0.25, R + 0.25, 0.22, 16), frame);
    base.position.y = 0.11;
    base.castShadow = true;
    g.add(base);
    // 旋转组
    const spin = TOWN.group('caroSpin');
    spin.position.y = 0.22;
    const platform = new T.Mesh(Geo.cylinder(R, R, 0.18, 16), wood);
    platform.position.y = 0.09;
    spin.add(platform);
    const pole = new T.Mesh(Geo.lathe([[0.12, 0], [0.14, 0.5], [0.13, 2.2], [0.05, 2.5]], 10), frame);
    spin.add(pole);
    const roof = new T.Mesh(Geo.lathe(
      [[0.06, 2.5], [R - 0.15, 3.0], [R, 2.75], [R, 2.5]], 14), m('carRed'));
    roof.castShadow = true;
    spin.add(roof);
    // 顶棚立柱 + 彩灯
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * U.TAU;
      const col = new T.Mesh(Geo.box(0.09, 2.0, 0.09), frame);
      col.position.set(Math.cos(a) * (R - 0.35), 1.1, Math.sin(a) * (R - 0.35));
      col.castShadow = true;
      spin.add(col);
      const lamp = new T.Mesh(new T.IcosahedronGeometry(0.08, 0), m('lampWarm'));
      lamp.position.set(Math.cos(a) * (R - 0.1), 3.05, Math.sin(a) * (R - 0.1));
      lamp.castShadow = false;
      spin.add(lamp);
    }
    // 木马（沿圆周，面向切线，上下 bob）
    const horses = [];
    const nH = 6;
    for (let i = 0; i < nH; i++) {
      const a = (i / nH) * U.TAU;
      const hp = TOWN.group('horse');
      const support = new T.Mesh(Geo.box(0.1, 0.85, 0.1), frame);
      support.position.y = 0.5;
      const body = new T.Mesh(Geo.chamferBox(0.5, 0.42, 1.15, 0.1), wood);
      body.position.y = 0.9;
      const neck = new T.Mesh(Geo.chamferBox(0.16, 0.4, 0.16, 0.04), wood);
      neck.position.set(0, 1.25, 0.42);
      neck.rotation.x = -0.35;
      const head = new T.Mesh(Geo.chamferBox(0.17, 0.22, 0.3, 0.04), wood);
      head.position.set(0, 1.5, 0.52);
      hp.add(support, body, neck, head);
      hp.position.set(Math.cos(a) * (R * 0.62), 0, Math.sin(a) * (R * 0.62));
      hp.rotation.y = -a + Math.PI / 2;
      spin.add(hp);
      horses.push({
        obj: hp, baseY: 0,
        bobAmp: 0.1 + r.range(0, 0.05),
        bobSpeed: 1.6 + r.range(0, 0.8),
        phase: r.range(0, U.TAU),
      });
    }
    g.add(spin);
    g.userData = { kind: 'carousel', footprint: { w: (R + 0.5) * 2, d: (R + 0.5) * 2 }, height: 3.5 };
    g._dyn = { spin, horses, speed: 0.35 + r.range(0, 0.15) };
    return g;
  };

  /** 缆车吊舱：悬挂 + 车厢 + 顶盖（原点在挂点，随索道移动） */
  Dynamics.cableCar = function (opts) {
    opts = opts || {};
    const g = TOWN.group('cableCar');
    const frame = m('ferrisFrame');
    const hanger = new T.Mesh(Geo.box(0.07, 0.6, 0.07), frame);
    hanger.position.y = 0.3;
    const hook = new T.Mesh(Geo.box(0.34, 0.12, 0.12), frame);
    hook.position.y = 0.62;
    const body = new T.Mesh(Geo.chamferBox(1.0, 0.95, 0.8, 0.1), m('ferrisCabin'));
    body.position.y = -0.45;
    const roof = new T.Mesh(Geo.chamferBox(1.15, 0.14, 0.95, 0.06), m('hullWhite'));
    roof.position.y = 0.0;
    g.add(hanger, hook, body, roof);
    g.userData = { kind: 'cableCar', footprint: { w: 1.2, d: 1.0 }, height: 1.2 };
    return g;
  };

  /** 海鸥：身体 + 头 + 喙 + 尾 + 双翅（翅膀组绕 Z 扇动） */
  Dynamics.seagull = function (opts) {
    opts = opts || {};
    const g = TOWN.group('gull');
    const body = new T.Mesh(new T.IcosahedronGeometry(0.26, 0), m('hullWhite'));
    body.scale.set(1, 0.7, 1.5);
    const head = new T.Mesh(new T.IcosahedronGeometry(0.11, 0), m('hullWhite'));
    head.position.set(0, 0.18, 0.34);
    const beak = new T.Mesh(Geo.box(0.05, 0.04, 0.1), m('ferrisCabin'));
    beak.position.set(0, 0.16, 0.46);
    const tail = new T.Mesh(Geo.box(0.07, 0.03, 0.2), m('hullWhite'));
    tail.position.set(0, 0.05, -0.42);
    tail.rotation.x = -0.4;
    const wings = TOWN.group('wings');
    wings.position.y = 0.12;
    for (const s of [-1, 1]) {
      const wing = new T.Mesh(Geo.box(0.14, 0.025, 0.6), m('hullWhite'));
      wing.position.set(s * 0.34, 0.02, -0.05);
      wing.rotation.y = s * 0.12;
      wings.add(wing);
    }
    g.add(body, head, beak, tail, wings);
    g.userData = { kind: 'seagull', footprint: { w: 0.8, d: 0.5 }, height: 0.5 };
    g._wings = wings;
    return g;
  };
  /* ============================================================
     5 · 每类一个 Ticker（全局各注册一次）
     ============================================================ */
  function ensureTickers() {
    if (tickersReady || !TOWN.Ticker) return;
    tickersReady = true;

    // ---- dyn-traffic：车 / 电车 / 行人（沿路径，弯道减速+侧倾）
    TOWN.Ticker.add(function (dt, elapsed) {
      const len = trafficList.length;
      for (let i = 0; i < len; i++) {
        const it = trafficList[i];
        let s = it.s + it.dir * it.speed * dt;
        if (it.tab.closed) {
          s = U.mod(s, it.tab.length);
        } else if (s >= it.tab.length) {
          s = it.tab.length - (s - it.tab.length); it.dir = -1;
        } else if (s <= 0) {
          s = -s; it.dir = 1;
        }
        it.s = s;
        samplePath(it.tab, s, _smp);
        const sp = U.clamp(it.speed / 5, 0.4, 1.2);
        const roll = U.clamp(-_smp.curv * it.rollK, -0.3, 0.3) * sp;   // 过弯侧倾
        let yOff = 0, sway = 0;
        if (it.walk) {                                   // 行人：走路颠簸 + 摆臂侧摆
          yOff = Math.sin(elapsed * 5 + i * 1.3) * 0.03;
          sway = Math.sin(elapsed * 6 + i * 1.7) * 0.06;
        }
        it.obj.position.set(_smp.x, _smp.y + yOff, _smp.z);
        it.obj.rotation.set(0, _smp.rotY, roll + sway);
      }
    }, 'dyn-traffic');

    // ---- dyn-water：船（海浪浮沉 + 左右横摇）
    TOWN.Ticker.add(function (dt, elapsed) {
      const len = waterList.length;
      for (let i = 0; i < len; i++) {
        const it = waterList[i];
        let s = it.s + it.dir * it.speed * dt;
        if (it.tab.closed) {
          s = U.mod(s, it.tab.length);
        } else if (s >= it.tab.length) {
          s = it.tab.length - (s - it.tab.length); it.dir = -1;
        } else if (s <= 0) {
          s = -s; it.dir = 1;
        }
        it.s = s;
        samplePath(it.tab, s, _smp);
        const bob = Math.sin(elapsed * it.bob + it.phase) * 0.07;
        it.obj.position.set(_smp.x, _smp.y + it.floatY + bob, _smp.z);
        it.obj.rotation.set(0, _smp.rotY, Math.sin(elapsed * it.bob * 1.3 + it.phase) * 0.03);
      }
    }, 'dyn-water');

    // ---- dyn-rides：摩天轮 / 旋转木马 / 缆车 + 摩天轮点光
    TOWN.Ticker.add(function (dt, elapsed, env) {
      if (_ferris) {
        _ferris.angle += dt * _ferris.speed;
        _ferris.pivot.rotation.x = _ferris.angle;
        const cabins = _ferris.cabins;
        for (let i = 0; i < cabins.length; i++) cabins[i].rotation.x = -_ferris.angle;
        if (Dynamics._ferrisLight) {
          Dynamics._ferrisLight.intensity = (env.lampF || 0) * 8;
        }
      }
      if (_carousel) {
        _carousel.spin.rotation.y += dt * _carousel.speed;
        const horses = _carousel.horses;
        for (let i = 0; i < horses.length; i++) {
          const h = horses[i];
          h.obj.position.y = h.baseY + Math.sin(elapsed * h.bobSpeed + h.phase) * h.bobAmp;
        }
      }
      const cLen = cableCars.length;
      for (let i = 0; i < cLen; i++) {
        const it = cableCars[i];
        const s = U.mod(it.phase + elapsed * it.speed, it.len * 2);
        const s2 = s > it.len ? it.len * 2 - s : s;      // 往复
        samplePath(it.tab, s2, _smp);
        it.obj.position.set(_smp.x, _smp.y, _smp.z);
        it.obj.rotation.y = _smp.rotY;
      }
      if (_balloon) {
        const b = _balloon;
        const t = elapsed * b.speed + b.phase;
        b.obj.position.x = b.cx + Math.cos(t) * b.driftR;
        b.obj.position.z = b.cz + Math.sin(t) * b.driftR;
        b.obj.position.y = b.baseY + Math.sin(t * 0.7) * 2.2;
        b.obj.rotation.y = Math.sin(t * 0.4) * 0.25;      // 轻微偏航
        b.craft.rotation.z = Math.sin(t * 0.9) * 0.03;    // 轻微摇摆
      }
    }, 'dyn-rides');

    // ---- dyn-life：海鸥（港湾上空椭圆盘旋 + 翅膀扇动）
    TOWN.Ticker.add(function (dt, elapsed) {
      const len = gulls.length;
      for (let i = 0; i < len; i++) {
        const g = gulls[i];
        const t = elapsed * g.speed + g.phase;
        g.obj.position.x = g.cx + Math.cos(t) * g.rx;
        g.obj.position.z = g.cz + Math.sin(t) * g.rz;
        g.obj.position.y = g.cy + Math.sin(t * 2.1) * g.bob;
        g.obj.rotation.y = t + Math.PI / 2;
        g.obj.rotation.z = Math.sin(t * g.flap) * 0.18;
        g.wings.rotation.z = Math.sin(t * g.flap) * 0.5;
      }
    }, 'dyn-life');

    // ---- dyn-wind：{always:true} 暂停/关动态时风仍吹
    TOWN.Ticker.add(function (dt, elapsed) {
      const now = Dynamics.windNow;
      now.strength = Dynamics.windStrength(elapsed);
      const d = Dynamics.windDir(elapsed);
      now.x = d.x; now.z = d.z;
    }, 'dyn-wind', { always: true });
  }

  /* ============================================================
     5b · 热气球（悬浮漂移；参考版标志性元素）
     ============================================================ */
  /**
   * D.balloon(opts) -> Group
   * opts: { seed, center:[x,y,z], radius, height, driftRadius, altitude }
   * 彩色条纹气球 + 吊篮 + 吊索 + 喷火微光；`_dyn` 带漂移/摇摆数据。
   */
  Dynamics.balloon = function (opts) {
    opts = opts || {};
    const r = U.rng(opts.seed || 1);
    const R = opts.radius === undefined ? 7 : opts.radius;
    const H = opts.height === undefined ? 15 : opts.height;
    const g = TOWN.group('balloon');
    const craft = TOWN.group('craft');
    g.add(craft);

    // ---- 气球（lathe + 按角度分 3 色条纹的顶点色）----
    const prof = [];
    const st = 8, envH = H * 0.78;
    for (let i = 0; i <= st; i++) {
      const t = i / st;
      const rr = R * Math.sin(Math.PI * (0.12 + 0.76 * t)) * (t < 0.15 ? 0.5 + t * 3.2 : 1);
      prof.push([Math.max(0.05, rr), H * 0.22 + t * envH]);
    }
    prof.unshift([0.6, H * 0.19]);
    const envGeo = Geo.lathe(prof, 16);
    const pos = envGeo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const cA = new T.Color(r.pick([P.roofRed, P.roofBlue, P.roofPlum, P.roofTeal]));
    const cB = new T.Color(r.pick([P.flowerYellow, P.offWhite, P.wallCream]));
    const cC = new T.Color(r.pick([P.roofTerracotta, P.flowerOrange, P.wallSky]));
    for (let i = 0; i < pos.count; i++) {
      let a = Math.atan2(pos.getZ(i), pos.getX(i)); if (a < 0) a += U.TAU;
      const k = Math.floor((a / U.TAU) * 16) % 3;
      const c = k === 0 ? cA : (k === 1 ? cB : cC);
      cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
    }
    envGeo.setAttribute('color', new T.BufferAttribute(cols, 3));
    craft.add(TOWN.mesh(envGeo, m('balEnv')));

    // ---- 吊篮 ----
    const bsk = TOWN.mesh(Geo.chamferBox(1.5, 1.05, 1.5, 0.2), m('balBsk'));
    bsk.position.y = H * 0.16;
    craft.add(bsk);

    // ---- 吊索（四根细杆）----
    const basketTop = H * 0.16 + 0.55;
    const rimY = H * 0.22 + 0.4;
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * U.TAU;
      const bx = Math.cos(ang) * 0.55, bz = Math.sin(ang) * 0.55;
      const ex = bx * 2.6, ez = bz * 2.6;
      const len = Math.hypot(ex - bx, rimY - basketTop, ez - bz);
      const strut = new T.Mesh(new T.CylinderGeometry(0.04, 0.04, len, 4), m('balRig'));
      strut.position.set((bx + ex) / 2, (basketTop + rimY) / 2, (bz + ez) / 2);
      strut.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(ex - bx, rimY - basketTop, ez - bz).normalize());
      strut.castShadow = false;
      craft.add(strut);
    }

    // ---- 喷火微光 ----
    const flame = TOWN.halo(P.fire, 1.3, { always: true, max: 0.45 });
    flame.position.y = H * 0.16 + 0.5;
    craft.add(flame);

    g.userData.kind = 'balloon';
    g._dyn = {
      obj: g, craft,
      cx: opts.center ? opts.center[0] : 0,
      cz: opts.center ? opts.center[2] : 0,
      baseY: opts.altitude !== undefined ? opts.altitude : 46,
      driftR: opts.driftRadius !== undefined ? opts.driftRadius : 18,
      speed: 0.045 + r.range(0, 0.02),
      phase: r.range(0, U.TAU),
    };
    TOWN.markDynamic(g);
    return g;
  };

  /* ============================================================
     6 · 确定性风场（纯函数；同 t 同结果）
     ============================================================ */
  Dynamics.windStrength = function (t) {
    t = t || 0;
    const base = 0.45 + 0.22 * Math.sin(t * 0.11 + 0.6);
    const gust = 0.33 * Math.sin(t * 0.37 + 2.1) * Math.sin(t * 0.071 + 4.4);
    return U.clamp(base + gust, 0.05, 1);
  };
  /** 返回风向（x,z 单位向量）；返回值复用模块级实例，勿长期保存引用 */
  Dynamics.windDir = function (t) {
    t = t || 0;
    const a = 0.85 + 0.45 * Math.sin(t * 0.045 + 1.3) + 0.18 * Math.sin(t * 0.013 + 0.4);
    _windV.set(Math.cos(a), 0, Math.sin(a));
    return _windV;
  };
  Dynamics.windNow = { x: 0.6, z: 0.8, strength: 0.5 };
  /* ============================================================
     7 · build —— 组装全部动态系统
     ============================================================ */
  function buildTraffic(root, routes, rng) {
    const makeCars = (routeKey, count) => {
      const pts = routes[routeKey];
      if (!pts || !pts.length) return;
      const tab = bakeRoute(pts, true);
      for (let i = 0; i < count; i++) {
        const g = Dynamics.car({ seed: rng.int(1, 1e9), color: rng.pick(CAR_COLORS) });
        const it = {
          obj: g, tab,
          s: U.mod((i / count) * tab.length + rng.range(-4, 4), tab.length),
          dir: 1, speed: rng.range(4.0, 5.6),
          rollK: 1.6, walk: false,
        };
        samplePath(tab, it.s, _smp);
        g.position.set(_smp.x, _smp.y, _smp.z);
        g.rotation.y = _smp.rotY;
        trafficList.push(it);
        root.add(g);
      }
    };
    // 电车（tramLoop 两节错相）
    if (routes.tramLoop && routes.tramLoop.length) {
      const tab = bakeRoute(routes.tramLoop, true);
      const n = 2;
      for (let i = 0; i < n; i++) {
        const g = Dynamics.tram({ seed: rng.int(1, 1e9) });
        const it = { obj: g, tab, s: (i / n) * tab.length, dir: 1, speed: 4.4, rollK: 0.9, walk: false };
        samplePath(tab, it.s, _smp);
        g.position.set(_smp.x, _smp.y, _smp.z);
        g.rotation.y = _smp.rotY;
        trafficList.push(it);
        root.add(g);
      }
    }
    // 行人
    const makePeds = (routeKey, count, closed) => {
      const pts = routes[routeKey];
      if (!pts || !pts.length) return;
      const tab = bakeRoute(pts, closed);
      for (let i = 0; i < count; i++) {
        const g = Dynamics.pedestrian({ seed: rng.int(1, 1e9) });
        const s0 = closed ? U.mod((i / count) * tab.length + rng.range(-3, 3), tab.length)
          : rng.range(0, tab.length);
        const it = {
          obj: g, tab, s: s0,
          dir: rng.chance(0.5) ? 1 : -1,
          speed: rng.range(0.7, 1.1),
          rollK: 0, walk: true,
        };
        samplePath(tab, it.s, _smp);
        g.position.set(_smp.x, _smp.y, _smp.z);
        g.rotation.y = _smp.rotY;
        trafficList.push(it);
        root.add(g);
      }
    };
    makeCars('townLoop', 12);
    makeCars('fairLoop', 4);
    makeCars('terraceLoop', 4);
    makeCars('quayLoop', 3);
    makePeds('plazaWalk', 6, true);
    makePeds('mainWalk', 3, false);
    makePeds('quayWalk', 3, true);
    makePeds('terraceWalk', 2, true);
  }

  function buildWater(root, routes, rng) {
    // 港湾内船：bayBoats 点列往复
    if (routes.bayBoats && routes.bayBoats.length) {
      const tab = bakeRoute(routes.bayBoats, false);
      const n = 3;
      for (let i = 0; i < n; i++) {
        const g = Dynamics.boat({ seed: rng.int(1, 1e9), hull: rng.pick(['hullWhite', 'hullRed', 'hullBrown']) });
        const it = {
          obj: g, tab,
          s: (i / n) * tab.length * 0.5,
          dir: rng.chance(0.5) ? 1 : -1,
          speed: rng.range(1.1, 1.6),
          floatY: 0.34,
          bob: 0.9 + rng.range(0, 0.5),
          phase: rng.range(0, U.TAU),
        };
        samplePath(tab, it.s, _smp);
        g.position.set(_smp.x, _smp.y + it.floatY, _smp.z);
        g.rotation.y = _smp.rotY;
        waterList.push(it);
        root.add(g);
      }
    }
    // 远海巡游：openSea 环
    if (routes.openSea && routes.openSea.length) {
      const tab = bakeRoute(routes.openSea, true);
      const g = Dynamics.boat({ seed: rng.int(1, 1e9), hull: 'hullWhite' });
      const it = {
        obj: g, tab, s: 0, dir: 1, speed: rng.range(2.2, 2.8),
        floatY: 0.4, bob: 0.8 + rng.range(0, 0.4), phase: rng.range(0, U.TAU),
      };
      samplePath(tab, it.s, _smp);
      g.position.set(_smp.x, _smp.y + it.floatY, _smp.z);
      g.rotation.y = _smp.rotY;
      waterList.push(it);
      root.add(g);
    }
  }

  function buildRides(root, rng) {
    // 摩天轮 —— 游乐场 FAIR 区
    {
      const fg = Dynamics.ferris({ seed: rng.int(1, 1e9), R: 10, H: 13 });
      const fx = 37, fz = -5;
      fg.position.set(fx, groundH(fx, fz) + 0.15, fz);
      _ferris = fg._dyn;
      root.add(fg);
    }
    // 旋转木马 —— 摩天轮旁
    {
      const cg = Dynamics.carousel({ seed: rng.int(1, 1e9), R: 3.4 });
      const cx = 31.5, cz = -1.5;
      cg.position.set(cx, groundH(cx, cz), cz);
      _carousel = cg._dyn;
      root.add(cg);
    }
    // 缆车 —— 山腰 → 海港
    {
      const A = { x: 6, z: 24 }, B = { x: 22, z: 48 };
      const gA = groundH(A.x, A.z), gB = groundH(B.x, B.z);
      const yA = gA + 4.5, yB = gB + 4.5;
      const mx = (A.x + B.x) / 2, mz = (A.z + B.z) / 2;
      const yM = (yA + yB) / 2 - 3.5;                     // 悬链下垂
      const ctrl = [[A.x, yA, A.z], [mx, yM, mz], [B.x, yB, B.z]];
      const tab = bakeRoute(ctrl, false);
      // 缆绳
      const rope = new T.Mesh(new T.TubeGeometry(tab.curve, 48, 0.05, 4, false), m('cable'));
      rope.castShadow = false;
      rope.receiveShadow = false;
      root.add(rope);
      // 两端塔
      for (const P of [[A, yA, gA], [B, yB, gB]]) {
        const x = P[0].x, z = P[0].z, topY = P[1];
        const baseY = Math.min(P[2], topY - 1.5);
        const h = topY - baseY;
        const tower = new T.Mesh(Geo.taperBox(0.5, h, 0.5, 0.85), m('ferrisFrame'));
        tower.position.set(x, baseY + h / 2, z);
        tower.castShadow = true;
        root.add(tower);
        const pulley = new T.Mesh(Geo.cylinder(0.3, 0.3, 0.25, 8), m('tire'));
        pulley.rotation.x = Math.PI / 2;
        pulley.position.set(x, topY, z);
        pulley.castShadow = false;
        root.add(pulley);
      }
      // 吊舱 ×2 错相往复
      const nCab = 2;
      for (let i = 0; i < nCab; i++) {
        const cab = Dynamics.cableCar({ seed: rng.int(1, 1e9) });
        cableCars.push({
          obj: cab, tab, len: tab.length,
          speed: 2.2, phase: (i / nCab) * tab.length,
        });
        root.add(cab);
      }
    }
    // 热气球 —— 海港上空悬浮、缓缓漂移（参考版标志性元素）
    {
      const bg = Dynamics.balloon({
        seed: rng.int(1, 1e9), center: [16, 0, 40], driftRadius: 22, altitude: 46,
      });
      _balloon = bg._dyn;
      root.add(bg);
    }
  }

  function buildLife(root, rng) {
    const n = 4;
    for (let i = 0; i < n; i++) {
      const g = Dynamics.seagull({ seed: rng.int(1, 1e9) });
      const it = {
        obj: g, wings: g._wings,
        cx: 8 + rng.range(-6, 6), cz: 24 + rng.range(-8, 8),
        cy: 15 + rng.range(-2, 4),
        rx: 14 + rng.range(-4, 8), rz: 11 + rng.range(-3, 5),
        speed: 0.16 + rng.range(-0.05, 0.08),
        phase: rng.range(0, U.TAU),
        bob: 1.6 + rng.range(-0.6, 0.8),
        flap: 7 + rng.range(-2, 3),
      };
      // 首帧位置（避免从原点起跳）
      g.position.set(
        it.cx + Math.cos(it.phase) * it.rx,
        it.cy + Math.sin(it.phase * 2.1) * it.bob,
        it.cz + Math.sin(it.phase) * it.rz);
      gulls.push(it);
      root.add(g);
    }
  }

  Dynamics.build = function (scene, routes, opts) {
    opts = opts || {};
    const seed = opts.seed === undefined ? 20250819 : opts.seed;
    routes = routes || ((TOWN.Roads && TOWN.Roads.routes) || {});

    // 清理旧对象（Ticker 不重复注册）
    if (Dynamics.root && Dynamics.root.parent) Dynamics.root.parent.remove(Dynamics.root);
    trafficList.length = 0;
    waterList.length = 0;
    cableCars.length = 0;
    gulls.length = 0;
    _ferris = null;
    _carousel = null;
    _balloon = null;

    ensureTickers();
    const rng = U.rng(seed);
    const root = Dynamics.root = TOWN.group('dynamics');
    if (routes) {
      buildTraffic(root, routes, rng);
      buildWater(root, routes, rng);
    }
    buildRides(root, rng);
    buildLife(root, rng);
    TOWN.markDynamic(root);

    const target = scene || (TOWN.Stage && TOWN.Stage.scene);
    if (target) target.add(root);
    console.log('[TOWN] dynamics built · ' +
      'cars ' + statsCount('car') + ' · trams ' + statsCount('tram') +
      ' · peds ' + statsCount('pedestrian') + ' · boats ' + waterList.length +
      ' · gulls ' + gulls.length + ' · cableCars ' + cableCars.length);
    return root;
  };

  function statsCount(kind) {
    let c = 0;
    for (let i = 0; i < trafficList.length; i++) {
      if (trafficList[i].obj.userData && trafficList[i].obj.userData.kind === kind) c++;
    }
    return c;
  }

  Dynamics.stats = function () {
    return {
      cars: statsCount('car'),
      trams: statsCount('tram'),
      pedestrians: statsCount('pedestrian'),
      boats: waterList.length,
      cableCars: cableCars.length,
      seagulls: gulls.length,
      ferris: _ferris ? 1 : 0,
      carousel: _carousel ? 1 : 0,
      tickers: 5,
      materials: Object.keys(MATS).length,
      wind: { x: Dynamics.windNow.x, z: Dynamics.windNow.z, strength: Dynamics.windNow.strength },
    };
  };

  console.log('[TOWN] dynamics ready');
})(window);/* =============================================================
   探针报告 · dynamics.js（无头验证：node + 真 three r152）
   -------------------------------------------------------------
   导出 API：
     TOWN.Dynamics.build(scene, routes[, opts])  组装全部动态系统（ABSOLUTE）
     TOWN.Dynamics.windDir(t) / windStrength(t)  确定性风场（纯函数）
     TOWN.Dynamics.windNow = { x, z, strength }  每帧实时风（供 nature/fx 读）
     资产工厂：Dynamics.car / tram / boat / pedestrian /
               ferris / carousel / cableCar / seagull
     Dynamics.stats()
   -------------------------------------------------------------
   每类一个 Ticker：dyn-traffic / dyn-water / dyn-rides / dyn-life /
     dyn-wind（{always:true} 暂停/关动态仍吹风）
   tris 实测（真 three r152 构建，按类预算）：
     car 168（车身合并+车窗+前/尾灯）<= 600
     tram 144 / 节
     boat 80（船体+甲板+舱+桅杆+帆）<= 900
     pedestrian 112 <= 250
     seagull 88 / 只；ferris 1846（单体无硬性预算）；carousel ~780；cableCar 吊舱 ~70
   -------------------------------------------------------------
   断言结果：
     0 NaN           （3000 帧全部对象坐标/旋转有限）
     确定性          （同 seed 两次 build 逐位一致；windDir/windStrength 同 t 同值）
     每类一个 Ticker （traffic/water/rides/life/wind = 5 个，无 per-instance）
     唯一真点光源    （仅摩天轮轴心一个 PointLight，注册 Stage.nightLights，
                       强度由 dyn-rides 按 Env.lampF 驱动）
     暂停/关动态     （wind ticker {always:true} 仍运行；traffic 等随 allowDynamic）
   -------------------------------------------------------------
   自测命令与结果：
     node --check js/world/dynamics.js            -> 通过（语法）
     无头探针（真 three r152 + mock DOM，3000 帧）-> ALL PASS
       · 0 NaN；maxAbs=57.0 有界；无 ticker 被杀（6 = island-sea + dyn×5）
       · 确定性 wind 同 t 同值；暂停时 wind 仍跑（{always:true}）
       · PointLight=1 唯一真光源（已注册 nightLights）
       · 预算 car168 / boat80 / ped112 全部达标
   ============================================================= */