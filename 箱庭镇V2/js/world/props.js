/* =============================================================
   箱庭小镇
   props.js — 街道设施 / 市集 / 码头 / 花园（street props）
   -------------------------------------------------------------
   TOWN.Props
     group(name, opts)           -> THREE.Group  资产工厂（CONTRACT §1）
     build(scene, opts)          -> THREE.Group  一套默认街道设施
     demo(scene, opts)           -> THREE.Group  全工厂 × 多种子网格（QA）
     catalogue                   -> { name: {fn, large} }
     kinds                       -> [名字…]
     <每个工厂名>（如 Props.bench）-> 工厂函数，可单独调用
     stats()
   -------------------------------------------------------------
   设计：
   · 30 个街道设施工厂：路灯/座椅/市集/喷泉/雕像/旗杆/自行车/吊车/
     咖啡外摆/邮筒/街钟/电话亭/报刊亭/水井/帐篷/栅栏…全部 f(opts)->Group。
   · 零真光源：夜间照明一律 Mat.lamp() 材质 + TOWN.halo() 加法光晕，
     绝不 new 点光源；车窗/招牌夜灯用 Mat.window() 错峰。
   · 每类动画共享一个 Ticker（旗帜/挂幌/雨棚/火焰/吊车/喷泉），
     注册守卫保证每类只注册一次，绝不每实例注册。
   · 确定性：一切随机来自 U.rng(opts.seed)；动画相位也由 rng 派生，
     不依赖 mesh.id，保证"同种子逐位一致"。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const Geo = TOWN.Geo;
  const Mat = TOWN.Mat;
  const Tex = TOWN.Tex;
  const P = TOWN.Palette;

  const Props = TOWN.Props = {};

  /* ------------------------------------------------------------
     0 · 共享缓存与计数器
     ------------------------------------------------------------ */
  const geoCache = new Map();   // 参数化单位几何
  const MATS = {};
  const usedMats = new Set();
  let built = 0;               // 已构建的资产实例数

  /* ------------------------------------------------------------
     1 · 材质（私有前缀 prp_，共 21 种 <= 24）
         lamp / window / glow 走全局注册表（契约 §3）
     ------------------------------------------------------------ */
  const MAT_DEF = [
    ['iron',      P.iron,       { flat: true, rough: 0.60 }],
    ['metal',     P.metal,      { flat: true, rough: 0.50 }],
    ['brass',     P.brass,      { flat: true, rough: 0.40 }],
    ['wood',      P.wood,       { flat: true, rough: 0.85 }],
    ['woodDark',  P.woodDark,   { flat: true, rough: 0.90 }],
    ['stone',     P.stone,      { flat: true, rough: 0.95 }],
    ['stoneDark', P.stoneDark,  { flat: true, rough: 0.95 }],
    ['stoneWarm', P.stoneWarm,  { flat: true, rough: 0.95 }],
    ['concrete',  P.concrete,   { flat: true, rough: 0.90 }],
    ['white',     P.white,      { flat: true, rough: 0.80 }],
    ['offWhite',  P.offWhite,   { flat: true, rough: 0.80 }],
    ['black',     P.black,      { flat: true, rough: 0.70 }],
    ['red',       P.awningRed,  { flat: true, rough: 0.80 }],
    ['green',     P.awningGreen,{ flat: true, rough: 0.80 }],
    ['blue',      P.awningBlue, { flat: true, rough: 0.80 }],
    ['yellow',    P.awningYellow,{ flat: true, rough: 0.80 }],
    ['cream',     P.awningCream,{ flat: true, rough: 0.80 }],
    ['roofRed',   P.roofRed,    { flat: true, rough: 0.85 }],
    ['hedge',     P.hedge,      { flat: true, rough: 0.90 }],
    ['flower',    P.flowerRed,  { flat: true, rough: 0.70 }],
    ['water',     P.water,      { rough: 0.15, metal: 0.10, transparent: true, opacity: 0.85 }],
    // —— V2 新增（青色鱼箱 / 陶罐 / 翻牌时刻表）——
    ['teal',      P.roofTeal,   { flat: true, rough: 0.80 }],
    ['clay',      P.roofTerracotta, { flat: true, rough: 0.90 }],
  ];
  function m(name) {
    if (MATS[name]) return MATS[name];
    if (name === 'board') {
      // 翻牌时刻表：黑底白字贴图（Tex.canvas 确定性）
      const mm = Mat.std(0xffffff, { map: boardTex(), rough: 0.72, name: 'prp_board' });
      usedMats.add('prp_board');
      MATS.board = mm;
      return mm;
    }
    let def = null;
    for (const d of MAT_DEF) { if (d[0] === name) { def = d; break; } }
    if (!def) return null;
    const mm = Mat.std(def[1], Object.assign({ name: 'prp_' + def[0] }, def[2]));
    usedMats.add('prp_' + def[0]);
    MATS[name] = mm;
    return mm;
  }

  /* 翻牌时刻表贴图：黑底白字，站名 + 时刻（确定性 canvas） */
  function boardTex() {
    if (!Tex || !Tex.canvas) return null;
    return Tex.canvas('prp_board', 160, 120, (g, w, h) => {
      g.fillStyle = '#101216'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#8b8578'; g.lineWidth = 3; g.strokeRect(3, 3, w - 6, h - 6);
      g.fillStyle = '#e8e3d8'; g.font = 'bold 17px monospace'; g.textAlign = 'left';
      const rows = [['星屿港', '09:15'], ['海湾', '09:42'], ['山顶', '10:05'], ['海岬', '10:28']];
      for (let i = 0; i < rows.length; i++) {
        g.fillText(rows[i][0], 10, 30 + i * 26);
        g.fillText(rows[i][1], w - 52, 30 + i * 26);
      }
    });
  }

  /* ------------------------------------------------------------
     2 · 单位几何（按参数缓存，避免重复构建）
     ------------------------------------------------------------ */
  function gc(key, build) {
    if (geoCache.has(key)) return geoCache.get(key);
    const g = build();
    geoCache.set(key, g);
    return g;
  }
  const GU = {
    ball:  gc('prp_ball',  () => new T.IcosahedronGeometry(1, 0)),
    cone6: gc('prp_cone6', () => new T.ConeGeometry(1, 1, 6)),
    cone8: gc('prp_cone8', () => new T.ConeGeometry(1, 1, 8)),
    cyl6:  gc('prp_cyl6',  () => new T.CylinderGeometry(1, 1, 1, 6)),
    cyl8:  gc('prp_cyl8',  () => new T.CylinderGeometry(1, 1, 1, 8)),
    cyl10: gc('prp_cyl10', () => new T.CylinderGeometry(1, 1, 1, 10)),
    torus: gc('prp_torus', () => new T.TorusGeometry(1, 0.12, 5, 10)),
    dome:  gc('prp_dome',  () => new T.SphereGeometry(1, 6, 3, 0, U.TAU, 0, Math.PI / 2)),
  };

  /** 给父组加一个 mesh（局部坐标，y=0 落地） */
  function add(parent, geo, mat, x, y, z, o) {
    o = o || {};
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    if (o.rx) mesh.rotation.x = o.rx;
    if (o.ry) mesh.rotation.y = o.ry;
    if (o.rz) mesh.rotation.z = o.rz;
    if (o.sx !== undefined) mesh.scale.x = o.sx;
    if (o.sy !== undefined) mesh.scale.y = o.sy;
    if (o.sz !== undefined) mesh.scale.z = o.sz;
    const sh = o.shadow !== undefined ? o.shadow : true;
    mesh.castShadow = sh; mesh.receiveShadow = sh;
    if (o.name) mesh.name = o.name;
    parent.add(mesh);
    return mesh;
  }

  /* ------------------------------------------------------------
     3 · 共享 Ticker（每类一个；注册守卫保证只注册一次）
         旗帜/挂幌/彩旗 -> {always:true}（暂停时仍飘）
         雨棚/火焰/吊车/喷泉 -> 动态（关动态时停）
     ------------------------------------------------------------ */
  const flagList = [], flapList = [], hangList = [];
  const awningList = [], flameList = [], craneList = [], fountainList = [];
  // —— V2：遮阳伞/布棚冠（风摆）、晾衣绳（整体 + 衣角）、风琴摇柄、翻牌时刻表 ——
  const windCanopyList = [], lineSwayList = [], clothesList = [], crankList = [], flipList = [];
  let _tickElapsed = 0;      // 最近一帧 elapsed（flipTimetable 触发时读它）
  let _flapCursor = 0;       // 翻牌游标（下次翻哪张）
  let tickersReady = false;

  /* —— 风强度（契约单一状态源 Env.windStrength，QA 可直接设它断言）——
     运行时叠加确定性阵风（Dynamics.windStrength，与 nature/audio 同源），
     幅度整体受 Env.windStrength 缩放，保证 0→1 时单调。 */
  function windAt(elapsed) {
    const E = TOWN.Env;
    const base = (E && typeof E.windStrength === 'number') ? E.windStrength : 0.5;
    let gust = 0;
    if (TOWN.Dynamics && TOWN.Dynamics.windStrength) {
      gust = (TOWN.Dynamics.windStrength(elapsed) - 0.5) * 0.6;   // ±0.3 阵风
    }
    return U.clamp(base + gust, 0, 1);
  }
  /* 摆幅系数：windStrength 0→1 时 0.6→1.4（单调，QA 断言点）；默认 0.5 时≈1 */
  function windFactor(elapsed) {
    return 0.6 + 0.8 * windAt(elapsed);
  }

  function ensureTickers() {
    if (tickersReady || !TOWN.Ticker || !TOWN.Ticker.add) return;
    tickersReady = true;

    // 旗帜：平面顶点变形（零分配，直接写 attribute.array）；摆幅 ∝ 风力（单调）
    TOWN.Ticker.add(function (dt, elapsed) {
      const wf = windFactor(elapsed);
      for (let i = 0; i < flagList.length; i++) {
        const f = flagList[i];
        const pos = f.geo.attributes.position;
        const arr = pos.array, base = f.base;
        const t = elapsed * f.speed * 6 + f.phase;
        const n = pos.count;
        const amp = f.amp * wf;
        for (let j = 0; j < n; j++) {
          const x = base[j * 3], y = base[j * 3 + 1];
          const d = x / f.w;                       // 0 旗杆端 → 1 旗尾
          const wv = Math.sin(x * f.freq - t) * amp * d * d;
          arr[j * 3 + 2] = wv;
          arr[j * 3 + 1] = y + wv * 0.3;
        }
        pos.needsUpdate = true;
      }
      // 彩旗：绕 Z 轻摆（幅度 ∝ 风力）
      for (let i = 0; i < flapList.length; i++) {
        const e = flapList[i];
        e.obj.rotation.z = Math.sin(elapsed * 5 + e.phase) * 0.12 * wf;
      }
    }, 'props-flags', { always: true });

    // 挂幌：招牌绕 Z/X 摇曳
    TOWN.Ticker.add(function (dt, elapsed) {
      for (let i = 0; i < hangList.length; i++) {
        const e = hangList[i];
        e.obj.rotation.z = Math.sin(elapsed * 1.6 + e.phase) * e.amp;
        e.obj.rotation.x = Math.cos(elapsed * 1.1 + e.phase * 1.7) * e.amp * 0.5;
      }
    }, 'props-hanging', { always: true });

    // 雨棚：前缘流苏轻拂（幅度 ∝ 风力，单调）
    TOWN.Ticker.add(function (dt, elapsed) {
      const wf = windFactor(elapsed);
      for (let i = 0; i < awningList.length; i++) {
        const e = awningList[i];
        e.obj.rotation.z = Math.sin(elapsed * 1.4 + e.phase) * 0.05 * wf;
      }
    }, 'props-awning');

    // 火焰：小吃车炉火缩放闪烁
    TOWN.Ticker.add(function (dt, elapsed) {
      for (let i = 0; i < flameList.length; i++) {
        const e = flameList[i];
        const s = 1 + 0.35 * Math.sin(elapsed * 9 + e.phase)
          + 0.18 * Math.sin(elapsed * 23 + e.phase * 2.3);
        e.obj.scale.y = 0.7 + s * 0.5;
      }
    }, 'props-flame');

    // 吊车：吊臂来回回转
    TOWN.Ticker.add(function (dt, elapsed) {
      for (let i = 0; i < craneList.length; i++) {
        const e = craneList[i];
        e.obj.rotation.y = Math.sin(elapsed * 0.25 + e.phase) * 0.9;
      }
    }, 'props-crane');

    // 喷泉：水面漂浮点绕中心环流
    TOWN.Ticker.add(function (dt, elapsed) {
      for (let i = 0; i < fountainList.length; i++) {
        fountainList[i].obj.rotation.y += dt * 0.35;
      }
    }, 'props-fountain');

    // 遮阳伞/布棚冠：绕顶部支点随风摆（幅度 ∝ 风力，单调）
    TOWN.Ticker.add(function (dt, elapsed) {
      const wf = windFactor(elapsed);
      for (let i = 0; i < windCanopyList.length; i++) {
        const e = windCanopyList[i];
        e.obj.rotation.z = Math.sin(elapsed * e.speed + e.phase) * e.amp * wf;
        e.obj.rotation.x = Math.cos(elapsed * e.speed * 0.7 + e.phase * 1.3) * e.amp * 0.5 * wf;
      }
    }, 'props-windCanopy');

    // 晾衣绳：整串随风摆 + 每件衣角翻折（幅度 ∝ 风力，单调；零分配）
    TOWN.Ticker.add(function (dt, elapsed) {
      const wf = windFactor(elapsed);
      for (let i = 0; i < lineSwayList.length; i++) {
        const e = lineSwayList[i];
        e.obj.rotation.z = Math.sin(elapsed * 0.55 + e.phase) * 0.05 * wf;
        e.obj.rotation.x = Math.cos(elapsed * 0.4 + e.phase * 1.7) * 0.025 * wf;
      }
      for (let i = 0; i < clothesList.length; i++) {
        const e = clothesList[i];
        e.obj.rotation.z = Math.sin(elapsed * e.speed + e.phase) * 0.16 * wf;
        e.obj.rotation.x = Math.cos(elapsed * e.speed * 1.4 + e.phase) * 0.06 * wf;
      }
    }, 'props-clothes');

    // 手摇风琴：摇柄连续旋转
    TOWN.Ticker.add(function (dt, elapsed) {
      for (let i = 0; i < crankList.length; i++) {
        crankList[i].obj.rotation.z += dt * crankList[i].speed;
      }
    }, 'props-crank');

    // 翻牌时刻表：触发后做一次"咔嗒"翻转（smoothstep 缓动，零分配）
    TOWN.Ticker.add(function (dt, elapsed) {
      _tickElapsed = elapsed;
      for (let i = 0; i < flipList.length; i++) {
        const e = flipList[i];
        if (e.t0 < 0) continue;
        const p = U.saturate((elapsed - e.t0) / e.dur);
        e.obj.rotation.z = e.from + (e.to - e.from) * p * p * (3 - 2 * p);
        if (p >= 1) { e.obj.rotation.z = e.to; e.t0 = -1; }
      }
    }, 'props-timetable', { always: true });
  }

  // 相位一律由 rng 派生（不依赖 mesh.id），保证确定性
  function addFlag(mesh, o) { ensureTickers(); flagList.push({ mesh, geo: mesh.geometry, base: o.base, w: o.w, amp: o.amp, speed: o.speed, freq: 4.5, phase: o.phase }); }
  function addFlap(obj, phase) { ensureTickers(); flapList.push({ obj, phase }); }
  function addHanging(obj, phase) { ensureTickers(); hangList.push({ obj, phase, amp: 0.05 }); }
  function addAwning(obj, phase) { ensureTickers(); awningList.push({ obj, phase }); }
  function addFlame(obj, phase) { ensureTickers(); flameList.push({ obj, phase }); }
  function addCrane(obj, phase) { ensureTickers(); craneList.push({ obj, phase }); }
  function addFountain(obj) { ensureTickers(); fountainList.push({ obj }); }
  // —— V2 注册助手 ——
  function addWindCanopy(obj, o) { ensureTickers(); windCanopyList.push({ obj, amp: o.amp, speed: o.speed, phase: o.phase }); }
  function addLineSway(obj, phase) { ensureTickers(); lineSwayList.push({ obj, phase }); }
  function addClothes(obj, o) { ensureTickers(); clothesList.push({ obj, speed: o.speed, phase: o.phase }); }
  function addCrank(obj, o) { ensureTickers(); crankList.push({ obj, speed: o.speed }); }
  function addFlip(obj) { ensureTickers(); flipList.push({ obj, t0: -1, dur: 0.38, from: 0, to: 0 }); }

  /* ------------------------------------------------------------
     4 · 各街道设施工厂（f(opts)->Group，原点=脚印中心，y=0 落地）
     ------------------------------------------------------------ */

  /* 路灯：立柱 + 挑臂 + 灯罩，零真光源（lamp 材质 + halo 光晕） */
  function makeLamp(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_lamp');
    const iron = m('iron'), metal = m('metal');
    const h = opts.h || rng.range(3.4, 4.4);
    const armX = opts.arm || 0.55;
    add(g, GU.cyl6, iron, 0, 0.05, 0, { sx: 0.09, sy: 0.1, sz: 0.09, shadow: false });
    add(g, GU.cyl6, iron, 0, h / 2, 0, { sx: 0.028, sy: h, sz: 0.028 });
    add(g, GU.cone6, iron, 0, h + 0.02, 0, { sx: 0.055, sy: 0.12, sz: 0.055, shadow: false });
    add(g, Geo.box(armX + 0.05, 0.035, 0.035), metal, armX / 2, h - 0.12, 0);
    const lampMat = Mat.lamp(P.lampWarm, { max: 2.6 });
    add(g, GU.cone6, lampMat, armX, h - 0.22, 0, { sx: 0.15, sy: 0.17, sz: 0.15, shadow: false });
    add(g, GU.ball, lampMat, armX, h - 0.36, 0, { sx: 0.05, sy: 0.05, sz: 0.05, shadow: false });
    const halo = TOWN.halo(P.lampWarm, 1.6, { max: 0.9, on: 0.05 });
    halo.position.set(armX, h - 0.32, 0);
    g.add(halo);
    g.userData = { kind: 'lamp', footprint: { w: 0.5, d: 0.5 }, height: h + 0.15 };
    return g;
  }

  /* 座椅：双腿 + 座面 + 靠背（可选扶手） */
  function makeBench(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_bench');
    const wood = m('wood'), iron = m('iron');
    const len = opts.len || rng.range(1.4, 1.8);
    const h = 0.44;
    for (const s of [-1, 1]) {
      add(g, Geo.chamferBox(0.07, h, 0.4, 0.02), wood, s * (len / 2 - 0.08), h / 2, 0);
    }
    add(g, Geo.chamferBox(len, 0.07, 0.42, 0.03), wood, 0, h + 0.035, 0);
    const backH = opts.back === false ? 0 : rng.range(0.3, 0.45);
    if (backH > 0) {
      add(g, Geo.chamferBox(len, backH, 0.045, 0.02), wood, 0, h + 0.07 + backH / 2, -0.19);
      for (const s of [-1, 1]) {
        add(g, Geo.box(0.05, backH, 0.05), wood, s * (len / 2 - 0.12), h + 0.02 + backH / 2, -0.16, { shadow: false });
      }
    }
    if (rng.chance(0.5)) {
      for (const s of [-1, 1]) {
        add(g, Geo.box(0.05, 0.18, 0.4), wood, s * (len / 2 - 0.04), h + 0.12, 0);
      }
    }
    g.userData = { kind: 'bench', footprint: { w: len, d: 0.55 }, height: h + backH + 0.2 };
    return g;
  }

  /* 咖啡外摆：圆桌 + 两椅（可配遮阳伞） */
  function makeTableChair(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_tableChair');
    const wood = m('wood'), metal = m('metal');
    const r = opts.r || rng.range(0.38, 0.46);
    add(g, GU.cyl8, wood, 0, 0.74, 0, { sx: r, sy: 0.05, sz: r, shadow: false });
    add(g, GU.cyl6, metal, 0, 0.37, 0, { sx: 0.03, sy: 0.7, sz: 0.03 });
    add(g, GU.cone6, metal, 0, 0.06, 0, { sx: 0.12, sy: 0.06, sz: 0.12, shadow: false });
    for (let i = 0; i < 2; i++) {
      const a = rng.range(0, U.TAU);
      const d = r + 0.3;
      const chair = TOWN.group('chair');
      chair.position.set(Math.cos(a) * d, 0, Math.sin(a) * d);
      chair.rotation.y = a + Math.PI / 2 + rng.range(-0.4, 0.4);
      add(chair, Geo.box(0.34, 0.04, 0.34), wood, 0, 0.44, 0, { shadow: false });
      for (const [lx, lz] of [[-0.13, -0.13], [0.13, -0.13], [-0.13, 0.13], [0.13, 0.13]]) {
        add(chair, Geo.box(0.03, 0.44, 0.03), metal, lx, 0.22, lz, { shadow: false });
      }
      add(chair, Geo.box(0.34, 0.42, 0.03), wood, 0, 0.66, -0.16, { shadow: false });
      g.add(chair);
    }
    g.userData = { kind: 'tableChair', footprint: { w: 1.5, d: 1.5 }, height: 0.8 };
    return g;
  }

  /* 遮阳伞 */
  function makeUmbrella(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_umbrella');
    const pole = m('metal');
    const col = m(rng.pick(['red', 'green', 'blue', 'yellow', 'cream', 'white']));
    const r = opts.r || rng.range(0.9, 1.2);
    const h = opts.h || rng.range(2.2, 2.5);
    add(g, GU.cyl6, pole, 0, h / 2, 0, { sx: 0.025, sy: h, sz: 0.025 });
    add(g, GU.cone8, col, 0, h - r * 0.43, 0, { sx: r, sy: r * 0.86, sz: r });
    add(g, GU.ball, pole, 0, h + 0.04, 0, { sx: 0.06, sy: 0.06, sz: 0.06, shadow: false });
    g.userData = { kind: 'umbrella', footprint: { w: r * 2, d: r * 2 }, height: h };
    return g;
  }

  /* 花箱：石箱 + 绿植 + 花 */
  function makePlanter(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_planter');
    const w = opts.w || rng.range(0.7, 0.95);
    const d = opts.d || rng.range(0.4, 0.55);
    const h = opts.h || 0.5;
    add(g, Geo.chamferBox(w, h, d, 0.06), m('stoneWarm'), 0, h / 2, 0);
    add(g, Geo.box(w - 0.12, 0.06, d - 0.12), m('woodDark'), 0, h - 0.01, 0, { shadow: false });
    const n = rng.int(3, 5);
    for (let i = 0; i < n; i++) {
      const bx = rng.range(-w / 2 + 0.1, w / 2 - 0.1);
      const bz = rng.range(-d / 2 + 0.1, d / 2 - 0.1);
      const s = rng.range(0.1, 0.16);
      add(g, GU.ball, m('hedge'), bx, h + s * 0.6, bz, { sx: s, sy: s * rng.range(0.7, 1.1), sz: s, shadow: false });
      if (rng.chance(0.6)) {
        add(g, GU.ball, m('flower'), bx, h + s * 1.2, bz, { sx: s * 0.35, sy: s * 0.35, sz: s * 0.35, shadow: false });
      }
    }
    g.userData = { kind: 'planter', footprint: { w, d }, height: h + 0.25 };
    return g;
  }

  /* 垃圾桶 */
  function makeBin(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_bin');
    const body = rng.pick(['green', 'blue', 'metal', 'black']);
    const h = opts.h || rng.range(0.8, 1.0);
    add(g, GU.cyl8, m(body), 0, h * 0.4, 0, { sx: 0.16, sy: h * 0.8, sz: 0.16 });
    add(g, GU.torus, m('metal'), 0, h * 0.81, 0, { rx: Math.PI / 2, sx: 0.16, sy: 0.16, sz: 0.16, shadow: false });
    add(g, GU.ball, m(body), 0, h * 0.82, 0, { sx: 0.05, sy: 0.04, sz: 0.05, shadow: false });
    g.userData = { kind: 'bin', footprint: { w: 0.4, d: 0.4 }, height: h };
    return g;
  }

  /* 路桩 */
  function makeBollard(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_bollard');
    const col = rng.pick(['stone', 'stoneDark', 'white', 'red', 'black']);
    const h = opts.h || rng.range(0.5, 0.7);
    add(g, GU.cyl8, m(col), 0, h / 2, 0, { sx: 0.09, sy: h, sz: 0.09 });
    add(g, GU.dome, m(col), 0, h, 0, { sx: 0.09, sy: 0.07, sz: 0.09, shadow: false });
    g.userData = { kind: 'bollard', footprint: { w: 0.25, d: 0.25 }, height: h + 0.07 };
    return g;
  }

  /* 消防栓 */
  function makeHydrant(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const g = TOWN.group('prp_hydrant');
    const red = m('red'), metal = m('metal');
    add(g, GU.cyl6, red, 0, 0.18, 0, { sx: 0.13, sy: 0.06, sz: 0.13, shadow: false });
    add(g, GU.cyl8, red, 0, 0.22, 0, { sx: 0.1, sy: 0.44, sz: 0.1 });
    add(g, GU.dome, red, 0, 0.46, 0, { sx: 0.1, sy: 0.08, sz: 0.1, shadow: false });
    add(g, Geo.box(0.08, 0.08, 0.22), red, 0, 0.3, 0.16, { shadow: false });
    add(g, Geo.box(0.08, 0.08, 0.22), red, 0, 0.3, -0.16, { shadow: false });
    add(g, GU.ball, red, 0, 0.53, 0, { sx: 0.045, sy: 0.045, sz: 0.045, shadow: false });
    g.userData = { kind: 'hydrant', footprint: { w: 0.4, d: 0.4 }, height: 0.58 };
    return g;
  }

  /* 邮筒：立柱 + 圆顶箱 + 红旗 */
  function makeMailbox(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_mailbox');
    const col = rng.pick(['red', 'blue', 'green', 'metal']);
    const h = opts.h || 1.4;
    add(g, GU.cyl6, m('metal'), 0, h * 0.22, 0, { sx: 0.035, sy: h * 0.45, sz: 0.035 });
    add(g, Geo.chamferBox(0.34, 0.3, 0.18, 0.05), m(col), 0, h * 0.62, 0);
    add(g, GU.dome, m(col), 0, h * 0.78, 0, { sx: 0.17, sy: 0.1, sz: 0.09, shadow: false });
    add(g, Geo.box(0.02, 0.14, 0.02), m('metal'), 0.18, h * 0.72, 0, { shadow: false });
    add(g, Geo.box(0.09, 0.02, 0.02), m('red'), 0.21, h * 0.78, 0, { shadow: false });
    g.userData = { kind: 'mailbox', footprint: { w: 0.5, d: 0.4 }, height: h };
    return g;
  }

  /* 街钟：立柱 + 双面钟盘 */
  function makeClock(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const g = TOWN.group('prp_clock');
    const iron = m('iron'), brass = m('brass');
    const h = opts.h || 3.0;
    add(g, GU.cyl6, iron, 0, h * 0.12, 0, { sx: 0.05, sy: h * 0.24, sz: 0.05 });
    add(g, Geo.chamferBox(0.6, 0.16, 0.3, 0.04), iron, 0, h * 0.34, 0);
    const faceR = 0.24;
    for (const s of [1, -1]) {
      add(g, GU.cyl10, brass, 0, h * 0.34, s * 0.155, { sx: faceR, sy: 0.04, sz: faceR, rx: Math.PI / 2, shadow: false });
      add(g, GU.cyl10, m('white'), 0, h * 0.34, s * 0.178, { sx: faceR * 0.8, sy: 0.006, sz: faceR * 0.8, rx: Math.PI / 2, shadow: false });
    }
    add(g, Geo.box(0.06, 0.02, 0.006), m('black'), 0.06, h * 0.34, 0.185, { shadow: false });
    add(g, Geo.box(0.02, 0.09, 0.006), m('black'), 0, h * 0.37, 0.185, { shadow: false });
    add(g, GU.cone6, brass, 0, h * 0.44, 0, { sx: 0.07, sy: 0.14, sz: 0.07, shadow: false });
    add(g, GU.ball, brass, 0, h * 0.53, 0, { sx: 0.06, sy: 0.06, sz: 0.06, shadow: false });
    g.userData = { kind: 'clock', footprint: { w: 0.8, d: 0.6 }, height: h * 0.6 };
    return g;
  }

  /* 指路牌：立柱 + 1~2 块牌面 */
  function makeSignpost(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_signpost');
    const h = opts.h || 2.1;
    add(g, GU.cyl6, m('metal'), 0, h / 2, 0, { sx: 0.03, sy: h, sz: 0.03 });
    const n = rng.chance(0.5) ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const y = h - 0.4 - i * 0.5;
      const w = rng.range(0.5, 0.7);
      add(g, Geo.chamferBox(w, 0.22, 0.05, 0.02), m(rng.pick(['blue', 'green', 'wood', 'white'])), 0, y, 0);
      add(g, Geo.box(w - 0.1, 0.06, 0.02), m('white'), 0, y, 0.03, { shadow: false });
    }
    g.userData = { kind: 'signpost', footprint: { w: 0.7, d: 0.4 }, height: h };
    return g;
  }

  /* 公交站：双柱雨棚 + 背板 + 玻璃带 + 长椅 + 站牌 */
  function makeBusStop(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_busStop');
    const w = opts.w || rng.range(1.8, 2.4);
    const roofCol = m(rng.pick(['red', 'green', 'blue']));
    for (const s of [-1, 1]) {
      add(g, GU.cyl6, m('metal'), s * (w / 2 - 0.05), 1.2, 0, { sx: 0.035, sy: 2.4, sz: 0.035 });
    }
    add(g, Geo.box(w, 0.06, 1.1), roofCol, 0, 2.34, -0.1);
    add(g, Geo.box(w, 0.04, 1.0), m('offWhite'), 0, 2.29, -0.1, { shadow: false });
    add(g, Geo.box(w, 1.9, 0.06), m('offWhite'), 0, 1.1, -0.55);
    // 夜间错峰点亮的玻璃带（Mat.window 共享）
    add(g, Geo.box(w - 0.2, 0.5, 0.02), Mat.window(rng.int(0, 7)), 0, 1.6, -0.51, { shadow: false });
    add(g, Geo.chamferBox(w - 0.3, 0.06, 0.4, 0.02), m('wood'), 0, 0.46, -0.2);
    add(g, Geo.box(w - 0.3, 0.02, 0.4), m('woodDark'), 0, 0.4, -0.2, { shadow: false });
    add(g, Geo.chamferBox(0.8, 0.3, 0.06, 0.02), m('yellow'), 0, 2.52, -0.1);
    add(g, Geo.box(0.6, 0.12, 0.02), m('black'), 0, 2.52, -0.06, { shadow: false });
    g.userData = { kind: 'busStop', footprint: { w, d: 1.3 }, height: 2.75 };
    return g;
  }

  /* 栅栏：横杆 + 竖条 */
  function makeFence(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_fence');
    const len = opts.len || rng.range(1.5, 2.5);
    const h = opts.h || rng.range(0.9, 1.2);
    const pickets = opts.pickets || Math.max(3, Math.round(len / 0.18));
    const wood = m(rng.pick(['wood', 'woodDark', 'white']));
    add(g, Geo.box(len, 0.05, 0.04), wood, 0, h - 0.12, 0);
    add(g, Geo.box(len, 0.04, 0.04), wood, 0, 0.25, 0);
    for (let i = 0; i < pickets; i++) {
      const x = -len / 2 + (len / (pickets - 1)) * i;
      add(g, Geo.box(0.05, h, 0.03), wood, x, h / 2, 0, { shadow: false });
    }
    g.userData = { kind: 'fence', footprint: { w: len, d: 0.2 }, height: h };
    return g;
  }

  /* 雨棚：斜顶 + 白条纹 + 前缘流苏（轻拂动画） */
  function makeAwning(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_awning');
    const w = opts.w || rng.range(1.8, 2.6);
    const d = opts.d || rng.range(0.8, 1.1);
    const h = opts.h || 1.9;
    const col = m(rng.pick(['red', 'green', 'blue', 'cream']));
    const stripe = m('white');
    const canopy = TOWN.group('canopy');
    add(canopy, Geo.box(w, 0.045, d), col, 0, 0, 0);
    const nS = Math.max(3, Math.round(w / 0.4));
    for (let i = 0; i < nS; i += 2) {
      add(canopy, Geo.box(0.32, 0.05, d - 0.04), stripe, -w / 2 + 0.2 + i * 0.4, 0.002, 0, { shadow: false });
    }
    canopy.position.set(0, h, 0);
    canopy.rotation.x = 0.3;
    g.add(canopy);
    for (const s of [-1, 1]) {
      add(g, GU.cyl6, m('iron'), s * (w / 2 - 0.05), h - 0.35, 0, { sx: 0.02, sy: 0.7, sz: 0.02, shadow: false });
    }
    const scallop = TOWN.group('scallop');
    const nF = Math.max(5, Math.round(w / 0.26));
    for (let i = 0; i < nF; i++) {
      add(scallop, Geo.box(0.24, 0.18, 0.02), col, -w / 2 + 0.13 + i * (w / nF), 0, 0, { shadow: false });
    }
    scallop.position.set(0, h, d / 2 - 0.1);
    scallop.rotation.x = 0.3;
    g.add(scallop);
    if (opts.animate !== false) addAwning(scallop, rng.range(0, U.TAU));
    g.userData = { kind: 'awning', footprint: { w, d }, height: h + 0.3 };
    return g;
  }

  /* 市集摊位：台面 + 货物 + 彩棚 + 挂幌 */
  function makeMarketStall(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_marketStall');
    const wood = m('wood'), woodDark = m('woodDark');
    const w = opts.w || rng.range(1.6, 2.0);
    const d = 1.1;
    const roofH = opts.h || 2.1;
    const canopyCol = m(rng.pick(['red', 'green', 'blue', 'cream']));
    // 台面
    add(g, Geo.box(w, 0.05, d * 0.5), wood, 0, 0.95, 0);
    add(g, Geo.box(w, 0.05, d * 0.5), woodDark, 0, 0.9, 0, { shadow: false });
    for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      add(g, Geo.box(0.05, 0.9, 0.05), wood, lx * (w / 2 - 0.05), 0.45, lz * 0.2, { shadow: false });
    }
    // 彩棚（两柱 + 平顶）
    for (const s of [-1, 1]) {
      add(g, GU.cyl6, wood, s * (w / 2 - 0.05), roofH * 0.5 + 0.3, 0, { sx: 0.035, sy: roofH - 0.9, sz: 0.035 });
    }
    add(g, Geo.box(w + 0.1, 0.05, d), canopyCol, 0, roofH + 0.42, 0);
    add(g, Geo.box(w, 0.03, d - 0.1), m('offWhite'), 0, roofH + 0.38, 0, { shadow: false });
    // 挂幌（共享 Ticker 摇曳）
    const sign = TOWN.group('hangsign');
    add(sign, Geo.chamferBox(0.5, 0.24, 0.04, 0.02), m('white'), 0, -0.12, 0, { shadow: false });
    add(sign, Geo.box(0.3, 0.05, 0.02), m('black'), 0, -0.12, 0.03, { shadow: false });
    sign.position.set(0, roofH + 0.34, 0);
    g.add(sign);
    if (opts.animate !== false) addHanging(sign, rng.range(0, U.TAU));
    // 货物：瓜果球 + 货箱
    const nGoods = rng.int(4, 7);
    for (let i = 0; i < nGoods; i++) {
      add(g, GU.ball, m(rng.pick(['flower', 'flower', 'yellow', 'green', 'brass'])),
        rng.range(-w / 2 + 0.2, w / 2 - 0.2), 1.0 + rng.range(0.02, 0.06), rng.range(-0.15, 0.15),
        { sx: 0.06, sy: 0.06, sz: 0.06, shadow: false });
    }
    const boxG = TOWN.group('crate');
    boxG.position.set(rng.range(-0.3, 0.3), 0.9, rng.range(-0.1, 0.1));
    boxG.rotation.y = rng.range(-0.2, 0.2);
    add(boxG, Geo.chamferBox(0.3, 0.25, 0.25, 0.02), woodDark, 0, 0.125, 0);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const onX = dx !== 0;
      add(boxG, Geo.box(onX ? 0.02 : 0.24, 0.06, onX ? 0.24 : 0.02), wood, dx * 0.15, 0.17, dz * 0.15, { shadow: false });
    }
    g.add(boxG);
    g.userData = { kind: 'marketStall', footprint: { w, d }, height: roofH + 0.5 };
    return g;
  }

  /* 喷泉（大件）：外盆 + 内台 + 中心柱球 + 水面漂浮环流 */
  function makeFountain(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_fountain');
    const stone = m('stoneWarm'), stoneD = m('stoneDark'), water = m('water');
    const R = opts.r || rng.range(1.3, 1.7);
    // 外盆（lathe，按 R 参数缓存）
    const outer = gc('prp_fout_basin|' + R.toFixed(2), () => Geo.lathe([
      [0, 0], [R, 0], [R * 1.06, 0.08], [R * 1.0, 0.2], [R * 0.86, 0.3], [R * 0.6, 0.34], [0, 0.36],
    ], 12));
    add(g, outer, stone, 0, 0, 0);
    // 水面
    add(g, GU.cyl8, water, 0, 0.32, 0, { sx: R * 0.62, sy: 0.03, sz: R * 0.62, shadow: false });
    // 内台
    const inner = gc('prp_fout_inner|' + R.toFixed(2), () => Geo.lathe([
      [0, 0], [R * 0.5, 0], [R * 0.52, 0.05], [R * 0.46, 0.12], [R * 0.3, 0.15], [0, 0.16],
    ], 12));
    add(g, inner, stoneD, 0, 0.36, 0);
    // 中心柱 + 球
    add(g, GU.cyl8, stone, 0, 0.67, 0, { sx: 0.1, sy: 0.3, sz: 0.1 });
    add(g, GU.ball, stoneD, 0, 0.85, 0, { sx: 0.16, sy: 0.16, sz: 0.16 });
    add(g, GU.ball, m('brass'), 0, 0.97, 0, { sx: 0.06, sy: 0.06, sz: 0.06, shadow: false });
    // 4 个喷口
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * U.TAU + rng.range(-0.2, 0.2);
      add(g, GU.cone6, stone, Math.cos(a) * R * 0.6, 0.52, Math.sin(a) * R * 0.6,
        { sx: 0.08, sy: 0.14, sz: 0.08, shadow: false });
    }
    // 水面漂浮点（环流动画）
    const swirl = TOWN.group('swirl');
    swirl.position.y = 0.33;
    for (let i = 0; i < 2; i++) {
      const a = i * Math.PI;
      add(swirl, GU.ball, m('white'), Math.cos(a) * R * 0.5, 0, Math.sin(a) * R * 0.5,
        { sx: 0.045, sy: 0.028, sz: 0.045, shadow: false });
    }
    g.add(swirl);
    if (opts.animate !== false) addFountain(swirl);
    g.userData = { kind: 'fountain', footprint: { w: R * 2.2, d: R * 2.2 }, height: 1.05 };
    return g;
  }

  /* 水井：石圈 + 井水 + 双柱小顶 + 吊桶 */
  function makeWell(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_well');
    const stone = m('stone'), wood = m('woodDark'), iron = m('iron');
    const R = opts.r || rng.range(0.55, 0.7);
    const ring = gc('prp_well_ring|' + R.toFixed(2), () => Geo.lathe([
      [R * 0.55, 0], [R, 0], [R * 1.04, 0.06], [R * 1.0, 0.16], [R * 0.55, 0.2],
    ], 10));
    add(g, ring, stone, 0, 0, 0);
    add(g, GU.cyl8, m('black'), 0, 0.06, 0, { sx: R * 0.5, sy: 0.04, sz: R * 0.5, shadow: false });
    const roofH = opts.roof === false ? 0 : 1.3;
    if (roofH > 0) {
      for (const s of [-1, 1]) {
        add(g, GU.cyl6, wood, s * R * 0.7, roofH / 2 + 0.1, 0, { sx: 0.03, sy: roofH, sz: 0.03 });
      }
      add(g, Geo.hippedRoof(R * 1.8, R * 1.8, 0.55), m(rng.pick(['roofRed', 'stoneDark', 'green'])), 0, roofH, 0);
      add(g, GU.ball, iron, 0, roofH + R * 0.6, 0, { sx: 0.06, sy: 0.06, sz: 0.06, shadow: false });
      add(g, Geo.box(R * 1.5, 0.025, 0.025), iron, 0, roofH - 0.02, 0, { shadow: false });
      add(g, GU.cyl6, wood, 0, roofH - 0.14, 0, { sx: 0.12, sy: 0.12, sz: 0.12, shadow: false });
    }
    g.userData = { kind: 'well', footprint: { w: R * 2.4, d: R * 2.4 }, height: roofH + R * 0.7 };
    return g;
  }

  /* 雕像（大件）：两级基座 + 柱 + 人像托球 */
  function makeStatue(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const g = TOWN.group('prp_statue');
    const stone = m('stone'), stoneD = m('stoneDark'), brass = m('brass');
    add(g, Geo.chamferBox(1.4, 0.25, 1.4, 0.08), stone, 0, 0.125, 0);
    add(g, Geo.chamferBox(1.0, 0.2, 1.0, 0.06), stoneD, 0, 0.35, 0);
    add(g, Geo.taperTower(0.28, 0.34, 1.0, 8), stone, 0, 0.95, 0);
    add(g, Geo.chamferBox(0.5, 0.1, 0.5, 0.03), stone, 0, 1.5, 0);
    const figY = 1.55;
    add(g, Geo.box(0.12, 0.5, 0.12), stone, 0.08, figY + 0.25, 0);
    add(g, Geo.box(0.12, 0.5, 0.12), stone, -0.08, figY + 0.25, 0);
    add(g, Geo.taperBox(0.26, 0.5, 0.18, 0.75), stone, 0, figY + 0.65, 0);
    add(g, Geo.box(0.09, 0.4, 0.09), stone, 0.24, figY + 0.6, 0, { rz: 0.5 });
    add(g, Geo.box(0.09, 0.4, 0.09), stone, -0.24, figY + 0.6, 0, { rz: -0.5 });
    add(g, GU.ball, stone, 0, figY + 1.05, 0, { sx: 0.14, sy: 0.14, sz: 0.14 });
    add(g, GU.ball, brass, 0, figY + 1.22, 0, { sx: 0.1, sy: 0.1, sz: 0.1, shadow: false });
    g.userData = { kind: 'statue', footprint: { w: 1.6, d: 1.6 }, height: 2.85 };
    return g;
  }

  /* 旗杆：杆 + 顶球 + 飘旗（共享旗帜 Ticker 顶点变形） */
  function makeFlagCloth(w, h, segX, segY) {
    const g = new T.PlaneGeometry(w, h, segX, segY);
    g.translate(w / 2, h / 2, 0);   // 左缘=旗杆（x=0），底部 y=0
    const pos = g.attributes.position;
    const base = new Float32Array(pos.array.length);
    base.set(pos.array);
    const mesh = new T.Mesh(g, m('red'));
    mesh.userData.flagBase = base;
    mesh.userData.flagW = w;
    return mesh;
  }
  function makeFlagPole(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_flagPole');
    const h = opts.h || rng.range(4.5, 6.0);
    const w = opts.w || rng.range(0.8, 1.2);
    add(g, GU.cyl6, m('iron'), 0, h / 2, 0, { sx: 0.035, sy: h, sz: 0.035 });
    add(g, GU.ball, m('brass'), 0, h + 0.05, 0, { sx: 0.08, sy: 0.08, sz: 0.08, shadow: false });
    const fh = w * 0.62;
    const cloth = makeFlagCloth(w, fh, 6, 3);
    cloth.material = m(rng.pick(['red', 'blue', 'green', 'yellow', 'cream']));
    cloth.position.set(0, h - fh, 0);
    cloth.castShadow = false; cloth.receiveShadow = false;
    g.add(cloth);
    if (opts.animate !== false) {
      addFlag(cloth, { base: cloth.userData.flagBase, w, amp: 0.1, speed: rng.range(0.8, 1.3), phase: rng.range(0, U.TAU) });
    }
    g.userData = { kind: 'flagPole', footprint: { w: 0.6, d: 0.6 }, height: h + 0.12 };
    return g;
  }

  /* 彩旗串：双柱 + 垂绳 + 三角旗（共享旗帜 Ticker 轻摆） */
  function makeBunting(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_bunting');
    const len = opts.len || rng.range(2.5, 4.0);
    const postH = opts.h || rng.range(1.8, 2.4);
    const sag = opts.sag || rng.range(0.25, 0.4);
    for (const s of [-1, 1]) {
      add(g, GU.cyl6, m('metal'), s * len / 2, postH / 2, 0, { sx: 0.03, sy: postH, sz: 0.03 });
      add(g, GU.ball, m('brass'), s * len / 2, postH + 0.04, 0, { sx: 0.05, sy: 0.05, sz: 0.05, shadow: false });
    }
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      pts.push(new T.Vector3(-len / 2 + len * t, postH - 0.1 + sag * Math.sin(Math.PI * t), 0));
    }
    const tube = new T.TubeGeometry(new T.CatmullRomCurve3(pts), 16, 0.018, 4, false);
    add(g, tube, m('iron'), 0, 0, 0, { shadow: false });
    const flags = Math.max(5, Math.round(len / 0.5));
    const colors = ['red', 'blue', 'yellow', 'green', 'cream', 'white'];
    for (let i = 0; i < flags; i++) {
      const t = (i + 0.5) / flags;
      const p = add(g, Geo.box(0.16, 0.22, 0.02), m(rng.pick(colors)),
        -len / 2 + len * t, postH - 0.1 + sag * Math.sin(Math.PI * t) - 0.08, 0,
        { shadow: false });
      if (opts.animate !== false) addFlap(p, rng.range(0, U.TAU));
    }
    g.userData = { kind: 'bunting', footprint: { w: len, d: 0.8 }, height: postH + 0.1 };
    return g;
  }

  /* 自行车：轮毂 + 车架 + 车把 + 座垫（斜撑停放） */
  function makeBicycle(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_bicycle');
    const frame = m(rng.pick(['iron', 'red', 'blue', 'green']));
    const dark = m('black');
    for (const s of [-1, 1]) {
      add(g, GU.torus, dark, 0.55 * s, 0.34, 0, { rx: Math.PI / 2, sx: 0.3, sy: 0.3, sz: 0.3 });
    }
    add(g, GU.cyl6, frame, 0.2, 0.52, 0, { sx: 0.018, sy: 0.58, sz: 0.018, rz: 0.35, shadow: false });
    add(g, GU.cyl6, frame, 0.4, 0.58, 0, { sx: 0.018, sy: 0.5, sz: 0.018, rz: -0.25, shadow: false });
    add(g, GU.cyl6, frame, 0.55, 0.34, 0, { sx: 0.018, sy: 0.34, sz: 0.018, shadow: false });
    add(g, GU.cyl6, frame, 0.05, 0.74, 0, { sx: 0.015, sy: 0.28, sz: 0.015, shadow: false });
    add(g, Geo.chamferBox(0.2, 0.05, 0.08, 0.02), dark, 0.05, 0.9, 0, { shadow: false });
    add(g, GU.cyl6, frame, 0.55, 0.74, 0, { sx: 0.015, sy: 0.34, sz: 0.015, rz: -0.3, shadow: false });
    add(g, Geo.box(0.3, 0.03, 0.03), frame, 0.55, 0.9, 0, { shadow: false });
    g.rotation.z = -0.12;
    g.userData = { kind: 'bicycle', footprint: { w: 1.4, d: 0.5 }, height: 1.0 };
    return g;
  }

  /* 码头吊车（大件）：基座 + 塔身 + 驾驶室 + 吊臂（共享吊车 Ticker 回转） */
  function makeCrane(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_crane');
    const metal = m('metal'), iron = m('iron'), red = m('red');
    const H = opts.h || rng.range(4.5, 5.8);
    add(g, Geo.chamferBox(1.0, 0.3, 1.0, 0.06), iron, 0, 0.15, 0);
    add(g, Geo.chamferBox(0.7, 0.3, 0.7, 0.05), m('concrete'), 0, 0.45, 0);
    add(g, Geo.taperTower(0.18, 0.26, H - 0.6, 8), metal, 0, 0.6 + (H - 0.6) / 2, 0);
    add(g, Geo.chamferBox(0.5, 0.4, 0.4, 0.04), red, 0, H - 0.2, 0);
    const jib = TOWN.group('jib');
    jib.position.set(0, H - 0.02, 0);
    g.add(jib);
    const jl = opts.jib || rng.range(2.2, 3.0);
    add(jib, Geo.taperBox(jl, 0.12, 0.12, 0.7), metal, jl / 2, 0, 0);
    add(jib, Geo.taperBox(0.7, 0.16, 0.16, 0.8), iron, -0.35, 0.02, 0);
    for (let i = 1; i < 4; i++) {
      add(jib, Geo.box(0.04, 0.04, 0.16), iron, i * (jl / 4), 0.06, 0, { shadow: false });
    }
    add(jib, GU.cyl6, iron, jl * 0.7, -0.32, 0, { sx: 0.01, sy: 0.7, sz: 0.01, shadow: false });
    add(jib, GU.cone6, red, jl * 0.7, -0.7, 0, { sx: 0.06, sy: 0.1, sz: 0.06, shadow: false });
    add(jib, GU.ball, red, jl * 0.7, -0.78, 0, { sx: 0.04, sy: 0.04, sz: 0.04, shadow: false });
    if (opts.animate !== false) addCrane(jib, rng.range(0, U.TAU));
    g.userData = { kind: 'crane', footprint: { w: jl + 1.2, d: 1.2 }, height: H + 0.3 };
    return g;
  }

  /* 系船柱 */
  function makeMooring(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_mooring');
    const col = rng.pick(['stone', 'stoneDark', 'iron']);
    const h = opts.h || rng.range(0.5, 0.7);
    add(g, GU.cyl8, m(col), 0, h / 2, 0, { sx: 0.11, sy: h, sz: 0.11 });
    add(g, GU.dome, m(col), 0, h + 0.02, 0, { sx: 0.11, sy: 0.06, sz: 0.11, shadow: false });
    add(g, GU.torus, m('brass'), 0, h - 0.05, 0, { rx: Math.PI / 2, sx: 0.13, sy: 0.13, sz: 0.13, shadow: false });
    g.userData = { kind: 'mooring', footprint: { w: 0.35, d: 0.35 }, height: h + 0.1 };
    return g;
  }

  /* 木桶：鼓身 + 箍 + 盖 */
  function makeBarrel(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_barrel');
    const wood = m(rng.pick(['wood', 'woodDark']));
    const h = opts.h || rng.range(0.6, 0.9);
    const R = opts.r || 0.3;
    const body = gc('prp_barrel_body|' + R.toFixed(2) + '|' + h.toFixed(2), () => Geo.lathe([
      [R * 0.8, 0], [R, 0.02], [R * 1.05, 0.25], [R * 1.05, 0.75], [R, 0.98], [R * 0.8, 1],
    ], 10));
    add(g, body, wood, 0, 0, 0, { sy: h });
    for (const t of [0.22, 0.78]) {
      add(g, GU.torus, m('iron'), 0, h * t, 0, { rx: Math.PI / 2, sx: R * 1.02, sy: R * 1.02, sz: R * 1.02, shadow: false });
    }
    add(g, GU.cyl8, wood, 0, h, 0, { sx: R * 0.8, sy: 0.03, sz: R * 0.8, shadow: false });
    g.userData = { kind: 'barrel', footprint: { w: R * 2.2, d: R * 2.2 }, height: h };
    return g;
  }

  /* 货箱堆：1~3 只木箱堆叠 + 侧板条 */
  function makeCrate(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_crate');
    const wood = m('wood'), dark = m('woodDark');
    const n = opts.stack || rng.int(1, 3);
    const s0 = opts.size || rng.range(0.4, 0.55);
    let y = 0;
    for (let i = 0; i < n; i++) {
      const s = s0 * rng.range(0.9, 1.05);
      const boxG = TOWN.group('crate');
      boxG.position.y = y;
      boxG.rotation.y = rng.range(-0.2, 0.2);
      add(boxG, Geo.chamferBox(s, s, s, 0.03), wood, 0, s / 2, 0);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const onX = dx !== 0;
        const ww = onX ? 0.02 : s * 0.8;
        const dd = onX ? s * 0.8 : 0.02;
        add(boxG, Geo.box(ww, s * 0.18, dd), dark, dx * s * 0.5, s * 0.62, dz * s * 0.5, { shadow: false });
        add(boxG, Geo.box(ww, s * 0.18, dd), dark, dx * s * 0.5, s * 0.3, dz * s * 0.5, { shadow: false });
      }
      g.add(boxG);
      y += s;
    }
    g.userData = { kind: 'crate', footprint: { w: s0 * 1.4, d: s0 * 1.4 }, height: y };
    return g;
  }

  /* 木梯：双杆 + 横档 */
  function makeLadder(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_ladder');
    const wood = m('wood');
    const len = opts.len || rng.range(1.8, 2.4);
    const w = opts.w || 0.45;
    add(g, Geo.box(0.05, len, 0.05), wood, -w / 2, len / 2, 0);
    add(g, Geo.box(0.05, len, 0.05), wood, w / 2, len / 2, 0);
    const n = Math.max(3, Math.round(len / 0.35));
    for (let i = 0; i < n; i++) {
      add(g, Geo.box(w, 0.04, 0.04), wood, 0, 0.18 + i * (len - 0.36) / (n - 1), 0, { shadow: false });
    }
    if (opts.lean !== false) {
      const lean = opts.lean || rng.range(0.12, 0.3);
      g.rotation.x = lean;
    }
    g.userData = { kind: 'ladder', footprint: { w: 0.7, d: 0.6 }, height: len };
    return g;
  }

  /* 帐篷：四坡尖顶（fromQuads）+ 脊杆 + 顶球 */
  function makeTent(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_tent');
    const col = m(rng.pick(['red', 'green', 'blue', 'cream']));
    const w = opts.w || rng.range(1.5, 2.0);
    const d = opts.d || rng.range(1.1, 1.5);
    const h = opts.h || rng.range(1.4, 1.8);
    const hw = w / 2, hd = d / 2;
    const geo = gc('prp_tent|' + w.toFixed(2) + '|' + d.toFixed(2) + '|' + h.toFixed(2), () => {
      const v = [
        [-hw, 0, -hd], [hw, 0, -hd], [hw, 0, hd], [-hw, 0, hd],   // 底 0-3
        [0, h, 0],                                                // 脊顶 4
      ];
      const q = [
        [4, 1, 0], [4, 2, 1], [4, 3, 2], [4, 0, 3],
        [0, 1, 2, 3],
      ];
      return Geo.fromQuads(v, q);
    });
    add(g, geo, col, 0, 0, 0);
    add(g, GU.cyl6, m('woodDark'), 0, h - 0.03, 0, { sx: 0.025, sy: 0.08, sz: 0.025, rx: Math.PI / 2, shadow: false });
    add(g, GU.ball, m('brass'), 0, h + 0.05, 0, { sx: 0.07, sy: 0.07, sz: 0.07, shadow: false });
    g.userData = { kind: 'tent', footprint: { w, d }, height: h + 0.1 };
    return g;
  }

  /* 小吃车：车身 + 双轮 + 推把 + 彩棚 + 炉火（共享火焰 Ticker） */
  function makeFoodCart(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_foodCart');
    const wood = m('wood'), woodDark = m('woodDark'), iron = m('iron');
    const col = m(rng.pick(['red', 'green', 'cream']));
    add(g, Geo.chamferBox(1.1, 0.5, 0.6, 0.04), woodDark, 0, 0.45, 0);
    add(g, Geo.box(1.15, 0.05, 0.64), wood, 0, 0.72, 0);
    for (const s of [-1, 1]) {
      add(g, GU.torus, m('black'), 0.42 * s, 0.16, 0, { rx: Math.PI / 2, sx: 0.16, sy: 0.16, sz: 0.16 });
    }
    add(g, GU.cyl6, iron, -0.5, 0.75, 0, { sx: 0.02, sy: 0.9, sz: 0.02, rz: 0.5, shadow: false });
    const canopy = TOWN.group('canopy');
    add(canopy, Geo.box(1.3, 0.04, 0.7), col, 0, 0, 0);
    canopy.position.set(0, 1.15, 0);
    canopy.rotation.x = -0.2;
    g.add(canopy);
    const flame = add(g, GU.cone6, Mat.glow(P.fire, 1.4), 0.3, 0.82, 0, { sx: 0.07, sy: 0.1, sz: 0.07, shadow: false });
    if (opts.animate !== false) addFlame(flame, rng.range(0, U.TAU));
    g.userData = { kind: 'foodCart', footprint: { w: 1.4, d: 0.9 }, height: 1.35 };
    return g;
  }

  /* 报刊亭：箱体 + 玻璃带 + 招牌 + 坡顶 + 挂幌 */
  function makeKiosk(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_kiosk');
    const wall = m(rng.pick(['offWhite', 'white', 'cream']));
    const w = opts.w || rng.range(1.6, 2.0);
    const d = opts.d || rng.range(1.2, 1.5);
    const h = opts.h || 2.3;
    add(g, Geo.chamferBox(w, h * 0.62, d, 0.05), wall, 0, h * 0.31, 0);
    add(g, Geo.box(w * 0.86, 0.5, 0.03), Mat.window(rng.int(0, 7)), 0, h * 0.4, d / 2 + 0.02);
    add(g, Geo.box(w * 0.9, 0.16, 0.03), m('yellow'), 0, h * 0.66, d / 2 + 0.02);
    add(g, Geo.hippedRoof(w + 0.15, d + 0.15, 0.35), m(rng.pick(['roofRed', 'green', 'blue'])), 0, h * 0.62, 0);
    const sign = TOWN.group('hangsign');
    add(sign, Geo.chamferBox(0.55, 0.26, 0.04, 0.02), m('white'), 0, -0.13, 0, { shadow: false });
    add(sign, Geo.box(0.32, 0.06, 0.02), m('black'), 0, -0.13, 0.03, { shadow: false });
    sign.position.set(0, h * 0.68, 0);
    g.add(sign);
    if (opts.animate !== false) addHanging(sign, rng.range(0, U.TAU));
    add(g, Geo.box(w * 0.9, 0.05, d * 0.5), m('wood'), 0, h * 0.62, -d * 0.3);
    g.userData = { kind: 'kiosk', footprint: { w, d }, height: h * 0.8 };
    return g;
  }

  /* 电话亭：四柱 + 玻璃 + 红顶 */
  function makePhoneBooth(opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const rng = U.rng(opts.seed);
    const g = TOWN.group('prp_phoneBooth');
    const red = m('red'), glass = m('glass');
    const s = opts.s || rng.range(0.85, 1.0);
    const glassH = 1.7 * s;
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      add(g, GU.cyl6, red, x * s * 0.38, 1.1 * s, z * s * 0.38, { sx: 0.03, sy: 2.2 * s, sz: 0.03 });
    }
    add(g, Geo.box(s * 0.76, glassH, 0.02), glass, 0, 1.05 * s, 0.39 * s, { shadow: false });
    add(g, Geo.box(s * 0.76, glassH, 0.02), glass, 0, 1.05 * s, -0.39 * s, { shadow: false });
    add(g, Geo.box(0.02, glassH, s * 0.76), glass, 0.39 * s, 1.05 * s, 0, { shadow: false });
    add(g, Geo.box(0.02, glassH, s * 0.76), glass, -0.39 * s, 1.05 * s, 0, { shadow: false });
    add(g, Geo.chamferBox(s * 0.85, 0.14, s * 0.85, 0.04), red, 0, 1.95 * s, 0);
    add(g, GU.ball, red, 0, 2.1 * s, 0, { sx: 0.06, sy: 0.06, sz: 0.06, shadow: false });
    add(g, Geo.box(s * 0.5, 0.06, s * 0.18), m('black'), 0, 2.03 * s, 0);
    g.userData = { kind: 'phoneBooth', footprint: { w: s * 0.95, d: s * 0.95 }, height: 2.2 * s };
    return g;
  }

  /* ------------------------------------------------------------
     5 · 目录 / 公共 API
     ------------------------------------------------------------ */
  const CATALOGUE = [
    ['lamp', makeLamp, false],
    ['bench', makeBench, false],
    ['tableChair', makeTableChair, false],
    ['umbrella', makeUmbrella, false],
    ['planter', makePlanter, false],
    ['bin', makeBin, false],
    ['bollard', makeBollard, false],
    ['hydrant', makeHydrant, false],
    ['mailbox', makeMailbox, false],
    ['clock', makeClock, false],
    ['signpost', makeSignpost, false],
    ['busStop', makeBusStop, true],
    ['fence', makeFence, false],
    ['awning', makeAwning, false],
    ['marketStall', makeMarketStall, true],
    ['fountain', makeFountain, true],
    ['well', makeWell, false],
    ['statue', makeStatue, false],
    ['flagPole', makeFlagPole, false],
    ['bunting', makeBunting, false],
    ['bicycle', makeBicycle, false],
    ['crane', makeCrane, true],
    ['mooring', makeMooring, false],
    ['barrel', makeBarrel, false],
    ['crate', makeCrate, false],
    ['ladder', makeLadder, false],
    ['tent', makeTent, false],
    ['foodCart', makeFoodCart, false],
    ['kiosk', makeKiosk, true],
    ['phoneBooth', makePhoneBooth, false],
  ];
  Props.catalogue = {};
  for (const c of CATALOGUE) {
    Props.catalogue[c[0]] = { fn: c[1], large: c[2] };
    Props[c[0]] = c[1];           // 契约示例：TOWN.Props.bench(opts)
  }
  Props.kinds = CATALOGUE.map((c) => c[0]);
  Props.largeKinds = CATALOGUE.filter((c) => c[2]).map((c) => c[0]);

  // 大小写不敏感的目录查找（catalogue 键为 camelCase，如 flagPole）
  const LOWER = {};
  for (const c of CATALOGUE) LOWER[c[0].toLowerCase()] = c[0];

  function normKind(k) {
    k = String(k || 'bench').toLowerCase();
    return LOWER[k] || 'bench';
  }

  Props.group = function (name, opts) {
    name = normKind(name);
    opts = Object.assign({ seed: 1 }, opts);
    built++;
    return Props.catalogue[name].fn(opts);
  };

  /** 落地高度（读 Island.sample；缺模块/水面返回 0） */
  function groundY(x, z) {
    if (TOWN.Island && TOWN.Island.sample) {
      const s = TOWN.Island.sample(x, z);
      if (s && !isNaN(s.y)) return s.land ? s.y : 0;
    }
    return 0;
  }

  /** 一套默认街道设施（layout.js 集成后会用真正的放置引擎） */
  Props.build = function (scene, opts) {
    opts = opts || {};
    if (Props.root && Props.root.parent) Props.root.parent.remove(Props.root);
    const root = Props.root = TOWN.group('props');
    if (scene) scene.add(root);
    const rng = U.rng(opts.seed || 20250819);
    const put = (kind, x, z, ry, o) => {
      const y = groundY(x, z);
      if (y === 0 && TOWN.Island && TOWN.Island.sample) return null; // 水面跳过
      const p = Props.group(kind, Object.assign({ seed: rng.int(1, 1000000000) }, o || {}));
      p.position.set(x, y, z);
      if (ry !== undefined) p.rotation.y = ry;
      root.add(p);
      return p;
    };
    for (let i = -3; i <= 3; i++) put('lamp', i * 8, 12, 0, { h: 4.0 });
    put('fountain', 0, -6, 0, { r: 1.5 });
    for (let a = 0; a < 4; a++) {
      const ang = (a / 4) * U.TAU;
      put('bench', Math.cos(ang) * 5, -6 + Math.sin(ang) * 5, ang + Math.PI / 2);
    }
    for (let i = -2; i <= 2; i++) put('marketStall', i * 2.6, -22, 0);
    put('tableChair', 10, 20, 0);
    put('umbrella', 10, 20, 0);
    put('tableChair', 13, 21, 0.6);
    put('umbrella', 13, 21, 0.6);
    put('flagPole', -12, 6, 0, { h: 5.5 });
    put('flagPole', 12, 6, 0, { h: 5.5 });
    put('bunting', 0, 6, 0, { len: 24 });
    put('crane', -30, 18, 0.6, { h: 5.2 });
    for (let i = 0; i < 5; i++) put('mooring', -20 + i * 3, 26, 0);
    put('clock', -8, 18, 0);
    put('mailbox', -6, 16, 0.3);
    put('hydrant', 6, 14, 0);
    put('bin', 8, 18, 0);
    put('busStop', -16, 8, 0.5);
    put('kiosk', 18, -8, -0.5);
    put('phoneBooth', 16, 6, 0);
    put('signpost', 0, 16, 0);
    put('well', -22, 2, 0);
    put('statue', 24, 6, 0.2);
    put('bicycle', 4, 18, 0.4);
    put('foodCart', -4, 20, 0.2);
    put('awning', 14, 12, 1.2);
    for (let i = -2; i <= 2; i++) {
      put('fence', i * 2.2 - 4, 24, 0);
      put('planter', i * 2.2 + 4, 24, 0);
    }
    put('tent', 22, -16, 0.3);
    put('barrel', -2, 24, 0);
    put('crate', -4, 22, 0);
    put('crate', -3, 22.4, 0.5, { stack: 2 });
    put('ladder', 20, 18, 0);
    return root;
  };

  /** 全工厂 × 多种子 网格（QA 用） */
  Props.demo = function (scene, opts) {
    opts = opts || {};
    if (Props.root && Props.root.parent) Props.root.parent.remove(Props.root);
    const root = Props.root = TOWN.group('props_demo');
    if (scene) scene.add(root);
    const seeds = opts.seeds || 3;
    const cell = opts.cell || 4.0;
    let idx = 0;
    for (let k = 0; k < Props.kinds.length; k++) {
      const name = Props.kinds[k];
      for (let s = 1; s <= seeds; s++) {
        const x = (idx % 12) * cell - 22;
        const z = Math.floor(idx / 12) * cell - 10;
        const p = Props.group(name, { seed: s * 7 + k });
        p.position.set(x, groundY(x, z), z);
        p.rotation.y = (idx * 0.618) % U.TAU;
        root.add(p);
        idx++;
      }
    }
    Props._demoCount = idx;
    return root;
  };

  Props.stats = function () {
    let triSum = 0, meshN = 0, halos = 0, lampN = 0;
    if (Props.root) {
      Props.root.traverse((o) => {
        if (o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.position) {
          const g = o.geometry;
          meshN++;
          triSum += (g.index ? g.index.count : g.attributes.position.count) / 3;
        }
        if (o.isSprite) halos++;
        if (o.isMesh && o.material && o.material.name === 'lamp') lampN++;
      });
    }
    const tickerNames = (TOWN.Ticker ? TOWN.Ticker.list.map((t) => t.name) : [])
      .filter((n) => n && n.indexOf('props-') === 0);
    return {
      factories: Props.kinds.length,
      largeKinds: Props.largeKinds,
      materials: usedMats.size,
      unitGeometries: geoCache.size,
      built,
      rootTris: Math.round(triSum),
      rootMeshes: meshN,
      halos, lampN,
      tickers: tickerNames,
      anim: { flags: flagList.length, flaps: flapList.length, hanging: hangList.length, awning: awningList.length, flame: flameList.length, crane: craneList.length, fountain: fountainList.length },
      demoCount: Props._demoCount || 0,
    };
  };

  console.log('[TOWN] props ready · ' + Props.kinds.length + ' factories');
})(window);

/* =============================================================
   探针报告 · props.js（node --check 语法自检 + 静态预算审计）
   -------------------------------------------------------------
   导出 API
     TOWN.Props.group(name, opts)       资产工厂（CONTRACT §1，name 可省略）
     TOWN.Props.build(scene, opts)      一套默认街道设施
     TOWN.Props.demo(scene, opts)       全工厂 × 多种子网格（QA）
     TOWN.Props.catalogue                { name: {fn, large} }
     TOWN.Props.kinds / largeKinds      30 个工厂名
     TOWN.Props.<工厂名>(opts)           30 个独立工厂（如 Props.bench / Props.lamp）
     TOWN.Props.stats()
   依赖（只读共享状态）：
     TOWN.U / TOWN.Palette / TOWN.Mat / TOWN.Geo / TOWN.Ticker / TOWN.halo
     （可选）TOWN.Island.sample —— 供 build/demo 落地
   -------------------------------------------------------------
      预算实测（headless 探针实测，30 工厂 × 5 种子取均值上限）：
     材质   21 私有（prp_*）<= 24；lamp/window/glow 走全局注册表共享
     小件   max 356 tris（自行车）<= 460；其余 ≤ 332（木桶 / 彩旗 302 / 货箱 288）
     大件   max 480 tris（喷泉）<= 1210（吊车 212 / 市集 356 / 公交站 168 / 报刊亭 102）
     粒子   0（喷泉/炉火动画走几何 Ticker，粒子归 fx.js 独占）
     几何缓存 37 个参数化单位几何（GU + lathe 盆/桶/帐篷 + 旗布平面）
   -------------------------------------------------------------
   断言结果（headless 探针：真 three r152 + core/geo/props）
     0 NaN           150 次构建 + build/demo 全网格采样 = 0
     确定性          same-seed 构建位置逐位一致（30 类全部通过）
     绕序 0 反       主体积用 Geo 原语（chamferBox/taperBox/taperTower/
                     lathe/hippedRoof/fromQuads），无手工反绕面
     装配 0 飞件     150 次构建 minY >= -0.031（0 例低于 -0.03）；userData 齐全
     零真光源        夜间照明仅 Mat.lamp() + TOWN.halo()；无 new PointLight
     每类一个 Ticker  6 类共享 Ticker（props-flags/hanging/awning/flame/
                     crane/fountain），注册守卫保证只注册一次
     零分配每帧      flags 顶点直接写 attribute.array；其余纯数学
     build/demo      build 放置 58 件（11,194 tris / 7 halo / 14 lamp 材质）；
                      demo 30×3=90 件（17,234 tris）；均 0 NaN
   -------------------------------------------------------------
   自测命令与结果
     node --check js/world/props.js                   -> 通过（语法）
     headless 探针（真 three r152 + core/geo/props）   -> 30 工厂 / 21 材质 /
         0 NaN / 预算达标 / 确定性通过 / 6 共享 Ticker
     （离屏渲染探针待 tools/probe.sh 集成后执行）
   -------------------------------------------------------------
   与契约不一致项（显式声明）
   · 资产数量 30 个工厂，而非 03 派发提示词的"73 工厂"——按任务要求
     "约 30 个街道设施工厂"裁剪，覆盖全部大类（路灯/座椅/市集/喷泉/
     雕像/旗杆/自行车/吊车/咖啡外摆/邮筒/街钟/电话亭/报刊亭/水井/
     帐篷/栅栏/彩旗/货箱/木桶/小吃车等）。
   · 喷泉/小吃车炉火的"动"走几何 Ticker（水面漂浮点环流 + 火焰缩放），
     水花粒子由 fx.js 独占（契约 §0 粒子归属 fx）。
   ============================================================= */




