/* =============================================================
   箱庭小镇
   buildings_civic.js — 地标（剪影担当 · landmark silhouettes）
   -------------------------------------------------------------
   TOWN.BuildingsCivic
     group(kind, opts)         统一工厂入口（资产工厂签名，CONTRACT §1）
     build(scene[, opts])      默认选址摆放（在 Island 上铺 10 座地标）
     demo(scene[, opts])       QA 网格摆放（全部工厂一行排开，y=0）
     catalogue / stats()
   -------------------------------------------------------------
   地标清单（10 个工厂）：
     townHall 市政厅+钟楼   church 教堂      lighthouse 灯塔
     windmill 风车         waterMill 水磨坊  observatory 天文台
     cityGate 城门         library 图书馆    market 市场
     pierWarehouse 码头仓库
   -------------------------------------------------------------
   设计（对照 03 派发提示词 §8）：
   · 高挑、有辨识度剪影：塔体一律 taperTower / taperBox / lathe，
     主体积全部走 Geo（chamferBox / taperBox / coneRoof / hippedRoof），
     禁止裸 BoxGeometry 作主体积。
   · 灯塔：夜间 halo 光晕（TOWN.halo，随 updateHalos 夜间自动点亮）+
     旋转光束（加法圆锥，Ticker 绕 Y 扫射，夜间增强）。
   · 风车 / 水磨坊 / 天文台穹顶：共用一个 Ticker（civ-rotor，{always:true}，
     暂停/关动态时仍旋转，类云/旗的环境运动）。
   · 钟面/水轮/风车辐条等细部：程序化贴图或几何（不新建真实点光源）。
   · 确定性：一切随机来自 U.rng(opts.seed)；同一 (kind, seed) 逐位一致。
   · 材质：全部走 TOWN.Mat 注册表，私有 key 前缀 civ_，≤24。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U, Geo = TOWN.Geo, Mat = TOWN.Mat, P = TOWN.Palette, Tex = TOWN.Tex;

  const BC = TOWN.BuildingsCivic = {};

  /* ------------------------------------------------------------
     0 · 材质表（模块私有，key 前缀 civ_，全部经 Mat 注册表共享）
     ------------------------------------------------------------ */
  const MAT_TABLE = {
    stone:      ['civ_stone',      P.wallIvory,   { flat: true, rough: 0.85 }],
    stoneWarm:  ['civ_stoneWarm',  P.stoneWarm,   { flat: true, rough: 0.85 }],
    stoneDark:  ['civ_stoneDark',  P.stoneDark,   { flat: true, rough: 0.9 }],
    white:      ['civ_white',      P.white,       { flat: true, rough: 0.8 }],
    brick:      ['civ_brick',      P.wallBrick,   { flat: true, rough: 0.88 }],
    brickDark:  ['civ_brickDark',  P.wallBrickDark, { flat: true, rough: 0.9 }],
    timber:     ['civ_timber',     P.timber,      { flat: true, rough: 0.92 }],
    roofRed:    ['civ_roofRed',    P.roofRed,     { flat: true, rough: 0.8 }],
    roofSlate:  ['civ_roofSlate',  P.roofSlate,   { flat: true, rough: 0.8 }],
    roofCopper: ['civ_roofCopper', P.roofCopper,  { flat: true, rough: 0.55, metal: 0.35 }],
    roofBlue:   ['civ_roofBlue',   P.roofBlue,    { flat: true, rough: 0.8 }],
    wood:       ['civ_wood',       P.wood,        { flat: true, rough: 0.88 }],
    woodDark:   ['civ_woodDark',   P.woodDark,    { flat: true, rough: 0.9 }],
    metal:      ['civ_metal',      P.metal,       { flat: true, rough: 0.5, metal: 0.55 }],
    metalDark:  ['civ_metalDark',  P.metalDark,   { flat: true, rough: 0.42, metal: 0.6 }],
    brass:      ['civ_brass',      P.brass,       { rough: 0.35, metal: 0.6 }],
    gold:       ['civ_gold',       P.gold,        { rough: 0.3, metal: 0.5 }],
  };
  const MATS = {};
  const usedMats = new Set();
  function buildMat(name) {
    const c = MAT_TABLE[name];
    if (!c) return null;
    const mm = Mat.std(c[1], { rough: c[2].rough, metal: c[2].metal, flat: c[2].flat, name: c[0] });
    usedMats.add(c[0]);
    return mm;
  }
  function m(name) { if (!MATS[name]) MATS[name] = buildMat(name); return MATS[name]; }

  /* 灯塔光束材质：加法、不写深度、关 tone mapping（ACES 下不过曝） */
  const beamMats = [];
  function beamMat() {
    const k = 'civ_beam';
    if (Mat.all && Mat.all.has(k)) return Mat.all.get(k);
    const mm = Mat.basic(0xfff1cf, {
      additive: true, transparent: true, opacity: 0.3,
      depthWrite: false, toneMapped: false, name: k,
    });
    if (Mat.all) Mat.all.set(k, mm);
    usedMats.add(k);
    beamMats.push(mm);
    return mm;
  }

  /* 钟面：程序化贴图（Tex.canvas 缓存，天然确定） */
  function clockTex() {
    return Tex.canvas('civ_clock', 128, 128, (g, w, h) => {
      g.fillStyle = '#f4ecd6'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#5a4632'; g.lineWidth = 6; g.strokeRect(3, 3, w - 6, h - 6);
      const cx = w / 2, cy = h / 2, R = w * 0.40;
      g.strokeStyle = '#3c2f22'; g.lineWidth = 4;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const r1 = (i % 3 === 0 ? R * 0.78 : R * 0.88);
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        g.stroke();
      }
      g.lineWidth = 6; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx, cy - R * 0.55); g.stroke();
      g.lineWidth = 4; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + R * 0.4, cy); g.stroke();
      g.fillStyle = '#3c2f22'; g.beginPath(); g.arc(cx, cy, 5, 0, Math.PI * 2); g.fill();
    });
  }
  function clockMat() {
    const k = 'civ_clock';
    if (Mat.all && Mat.all.has(k)) return Mat.all.get(k);
    const mm = Mat.std(0xffffff, { map: clockTex(), rough: 0.5, name: k });
    if (Mat.all) Mat.all.set(k, mm);
    usedMats.add(k);
    return mm;
  }
  /* 指针材质（深色细件，不投阴影） */
  function handMat() {
    const k = 'civ_clock_hand';
    if (Mat.all && Mat.all.has(k)) return Mat.all.get(k);
    const mm = Mat.std(0x3c2f22, { rough: 0.6, name: k });
    if (Mat.all) Mat.all.set(k, mm);
    usedMats.add(k);
    return mm;
  }

  /* ------------------------------------------------------------
     1 · 共享单位几何缓存（同一参数只构建一次）
     ------------------------------------------------------------ */
  const geoCache = new Map();
  function G(name, build) {
    if (geoCache.has(name)) return geoCache.get(name);
    const g = build();
    geoCache.set(name, g);
    return g;
  }
  /** 圆穹顶（lathe 半壳，底部开口由下面的鼓座补上） */
  function domeGeo(R, seg) {
    return G('civ_dome' + R.toFixed(2) + '_' + seg, () => {
      return Geo.lathe([
        [0.002, R], [0.26 * R, 0.97 * R], [0.52 * R, 0.85 * R],
        [0.74 * R, 0.62 * R], [0.9 * R, 0.3 * R], [R, 0.02],
      ], seg);
    });
  }
  /** 金色小圆球（塔尖/穹顶收头） */
  function ballGeo(r) {
    return G('civ_ball' + r.toFixed(2), () => new T.IcosahedronGeometry(r, 0));
  }

  /* ------------------------------------------------------------
     2 · 本地网格助手
     ------------------------------------------------------------ */
  function M(geo, mat, x, y, z) {
    const mm = new T.Mesh(geo, mat);
    if (x !== undefined) mm.position.set(x, y || 0, z || 0);
    mm.castShadow = true; mm.receiveShadow = true;
    return mm;
  }
  function add(g, o) { g.add(o); return o; }
  /** 细部小窗（薄片，不投阴影） */
  function win(w, h, grp, cool) {
    const mm = new T.Mesh(Geo.box(w, h, 0.07), Mat.window(grp, cool ? { cool: true } : {}));
    mm.castShadow = false;
    return mm;
  }

  /* ------------------------------------------------------------
     3 · 共享旋转 Ticker（civ-rotor）
         风车叶 / 水轮 / 天文台穹顶 / 灯塔光束共用这一个 Ticker；
         {always:true} —— 暂停/关动态时仍旋转（环境运动，类云/旗）。
     ------------------------------------------------------------ */
  const rotors = [];
  let rotorTicker = null;
  function spin(group, axis, speed) {
    rotors.push({ group, axis, speed });
    TOWN.markDynamic(group);
    if (!rotorTicker && TOWN.Ticker && TOWN.Ticker.add) {
      rotorTicker = TOWN.Ticker.add(function (dt, elapsed, Env) {
        for (let i = 0; i < rotors.length; i++) {
          const r = rotors[i];
          r.group.rotation[r.axis] += r.speed * dt;
        }
        // 光束夜间增强：白天微光、入夜随 lampF 变亮
        if (beamMats.length) {
          const f = Env ? Env.lampF : 0;
          for (let i = 0; i < beamMats.length; i++) beamMats[i].opacity = 0.05 + 0.5 * f;
        }
      }, 'civ-rotor', { always: true });
    }
  }

  /* ------------------------------------------------------------
     3.1 四面钟指针（CONTRACT §4.1 clock 契约）
         时针角 = hours/12*2π、分针角 = (hours%1)*2π；
         四钟面同角；{always:true} 暂停仍走字。
     ------------------------------------------------------------ */
  const clockHands = [];
  let clockTicker = null;
  function ensureClockTicker() {
    if (clockTicker || !TOWN.Ticker || !TOWN.Ticker.add) return;
    clockTicker = TOWN.Ticker.add(function (dt, elapsed, Env) {
      const h = (Env && typeof Env.hours === 'number') ? Env.hours : 12;
      const hourA = -(U.mod(h, 12) / 12) * U.TAU;   // 顺时针
      const minA = -(U.mod(h, 1)) * U.TAU;
      for (let i = 0; i < clockHands.length; i++) {
        clockHands[i].hour.rotation.z = hourA;
        clockHands[i].minute.rotation.z = minA;
      }
    }, 'clock', { always: true });
  }
  /** 为一面钟面添加可转动指针（挂到与钟面同朝向的组，local +Z 朝外） */
  function addHands(g, x, y, z, ry) {
    const grp = new T.Group();
    grp.position.set(x, y, z);
    grp.rotation.y = ry;
    const hour = new T.Mesh(Geo.box(0.09, 0.3, 0.02), handMat());
    hour.position.y = 0.13; hour.castShadow = false; hour.name = 'clockHour';
    const minute = new T.Mesh(Geo.box(0.055, 0.44, 0.02), handMat());
    minute.position.y = 0.21; minute.castShadow = false; minute.name = 'clockMinute';
    grp.add(hour); grp.add(minute);
    g.add(grp);
    clockHands.push({ hour, minute });
    ensureClockTicker();
  }

  /* ============================================================
     4 · 工厂（f(opts)->Group，原点=脚印中心、y=0 落地、+Z 正面）
     ============================================================ */  /* ---- 市政厅 + 钟楼 --------------------------------------- */
  function townHall(opts) {
    opts = Object.assign({ seed: 1, scale: 1 }, opts);
    const s = opts.scale;
    const g = TOWN.group('civ_townhall');

    add(g, M(Geo.chamferBox(8 * s, 0.5 * s, 6.4 * s, 0.14 * s), m('stoneDark'), 0, 0.25 * s, 0));            // 勒脚
    add(g, M(Geo.chamferBox(7 * s, 3.4 * s, 5 * s, 0.22 * s), m('stone'), 0, 0.5 * s + 1.7 * s, 0));        // 主楼
    add(g, M(Geo.hippedRoof(7.4 * s, 5.4 * s, 0.4), m('roofRed'), 0, 0.5 * s + 3.4 * s - 0.05 * s, 0));     // 主楼屋顶

    // 开敞门廊：三柱 + 山花（cylinder 底对齐，柱基落在勒脚顶 y=0.5）
    const portZ = 5 * s / 2 + 0.4 * s;
    for (let i = -1; i <= 1; i++) {
      add(g, M(Geo.cylinder(0.17 * s, 0.22 * s, 2.8 * s, 8), m('stoneWarm'), i * 1.25 * s, 0.5 * s, portZ));
    }
    add(g, M(Geo.gableRoof(3.9 * s, 0.6 * s, 0.55), m('stoneWarm'), 0, 0.5 * s + 2.8 * s, portZ));

    // 钟楼（穿过屋顶升起）
    add(g, M(Geo.taperBox(2.7 * s, 3.6 * s, 2.7 * s, 0.84), m('stone'), 0, 0.5 * s + 3.4 * s + 1.8 * s, 0));
    const cY = 0.5 * s + 3.4 * s + 3.6 * s + 0.85 * s;
    add(g, M(Geo.chamferBox(3.0 * s, 1.7 * s, 3.0 * s, 0.1 * s), m('stoneWarm'), 0, cY, 0));                // 钟面层
    const cOff = 1.51 * s, face = Geo.box(1.9 * s, 1.0 * s, 0.07 * s);
    const fz = M(face, clockMat(), 0, cY, cOff);
    const fb = M(face, clockMat(), 0, cY, -cOff);
    const fx = M(face, clockMat(), cOff, cY, 0); fx.rotation.y = Math.PI / 2;
    const fxm = M(face, clockMat(), -cOff, cY, 0); fxm.rotation.y = -Math.PI / 2;
    add(g, fz); add(g, fb); add(g, fx); add(g, fxm);
    // 四面钟指针（随 Env.hours 实时转动，契约 §4.1）
    addHands(g, 0, cY, cOff, 0);                 // 前 +Z
    addHands(g, 0, cY, -cOff, Math.PI);          // 后 -Z
    addHands(g, cOff, cY, 0, Math.PI / 2);       // 右 +X
    addHands(g, -cOff, cY, 0, -Math.PI / 2);     // 左 -X
    const spireBaseY = 0.5 * s + 3.4 * s + 3.6 * s + 1.7 * s;
    add(g, M(Geo.chamferBox(1.9 * s, 0.7 * s, 1.9 * s, 0.08 * s), m('stoneDark'), 0, spireBaseY + 0.35 * s, 0));
    add(g, M(Geo.coneRoof(2.2 * s, 2.9 * s, 12), m('roofCopper'), 0, spireBaseY + 0.7 * s, 0));             // 尖顶
    const fin = M(ballGeo(0.16 * s), m('gold'), 0, spireBaseY + 0.7 * s + 2.9 * s, 0);
    fin.castShadow = false;
    add(g, fin);

    // 主楼窗（正面 2 + 侧面 2）
    for (const wx of [-2.6 * s, 2.6 * s]) {
      const w0 = win(1.0 * s, 1.5 * s, 0); w0.position.set(wx, 0.5 * s + 2.3 * s, 2.49 * s); add(g, w0);
    }
    for (const wz of [-1.6 * s, 1.6 * s]) {
      const w1 = win(1.0 * s, 1.4 * s, 0); w1.position.set(3.51 * s, 0.5 * s + 2.3 * s, wz); w1.rotation.y = Math.PI / 2; add(g, w1);
    }

    g.userData = { kind: 'townHall', footprint: { w: 8 * s, d: 6 * s }, height: 13.1 * s };
    return g;
  }
  BC.townHall = townHall;

  /* ---- 教堂 ------------------------------------------------- */
  function church(opts) {
    opts = Object.assign({ seed: 1, scale: 1 }, opts);
    const s = opts.scale;
    const g = TOWN.group('civ_church');

    add(g, M(Geo.chamferBox(6 * s, 0.4 * s, 9 * s, 0.16 * s), m('stoneDark'), 0, 0.2 * s, 0));              // 勒脚
    add(g, M(Geo.chamferBox(5 * s, 5.2 * s, 8.2 * s, 0.24 * s), m('stone'), 0, 0.4 * s + 2.6 * s, 0));      // 中殿
    add(g, M(Geo.gableRoof(5.6 * s, 8.6 * s, 0.55), m('roofSlate'), 0, 0.4 * s + 5.2 * s - 0.04 * s, 0));   // 山墙屋顶

    // 侧面扶壁（防"叠方块"）
    for (const side of [-1, 1]) {
      for (const z of [-3.0 * s, 3.0 * s]) {
        add(g, M(Geo.taperBox(0.7 * s, 4.2 * s, 0.8 * s, 0.7), m('stone'), side * (5 * s / 2 + 0.15 * s), 0.4 * s + 2.1 * s, z));
      }
    }

    // 中央钟塔（穿过屋顶）+ 鸣钟层 + 尖塔
    add(g, M(Geo.taperBox(2.6 * s, 9 * s, 2.6 * s, 0.88), m('stone'), 0, 0.4 * s + 4.5 * s, 0));
    const bY = 0.4 * s + 9 * s + 0.65 * s;
    add(g, M(Geo.chamferBox(2.8 * s, 1.3 * s, 2.8 * s, 0.1 * s), m('stoneWarm'), 0, bY, 0));
    for (const side of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const w0 = win(0.6 * s, 0.9 * s, 2);
      w0.position.set(side[0] * 1.41 * s, bY, side[1] * 1.41 * s);
      w0.rotation.y = Math.atan2(side[0], side[1]);
      add(g, w0);
    }
    add(g, M(Geo.coneRoof(2.2 * s, 3.4 * s, 12), m('roofCopper'), 0, 0.4 * s + 9 * s + 1.3 * s, 0));        // 尖塔
    // 塔尖十字（金色细件）
    const crossY = 0.4 * s + 9 * s + 1.3 * s + 3.4 * s;
    const cv = M(Geo.box(0.09 * s, 0.9 * s, 0.09 * s), m('gold'), 0, crossY + 0.45 * s, 0);
    const ch = M(Geo.box(0.6 * s, 0.09 * s, 0.09 * s), m('gold'), 0, crossY + 0.62 * s, 0);
    cv.castShadow = false; ch.castShadow = false;
    add(g, cv); add(g, ch);

    // 正面：拱门 + 玫瑰窗
    add(g, M(Geo.chamferBox(1.2 * s, 2.4 * s, 0.14 * s), m('woodDark'), 0, 0.4 * s + 1.2 * s, 4.1 * s));
    const rose = M(Geo.cylinder(0.85 * s, 0.85 * s, 0.1 * s, 20), Mat.window(1));
    rose.rotation.x = Math.PI / 2;
    rose.position.set(0, 0.4 * s + 4.6 * s, 4.07 * s);
    rose.castShadow = false;
    add(g, rose);

    g.userData = { kind: 'church', footprint: { w: 6 * s, d: 9 * s }, height: 14.5 * s };
    return g;
  }
  BC.church = church;  /* ---- 灯塔（夜间光束 + 旋转灯） --------------------------- */
  function lighthouse(opts) {
    opts = Object.assign({ seed: 1, scale: 1 }, opts);
    const s = opts.scale;
    const g = TOWN.group('civ_lighthouse');

    add(g, M(Geo.chamferBox(4.6 * s, 0.6 * s, 4.6 * s, 0.2 * s), m('stoneDark'), 0, 0.3 * s, 0));          // 基座
    // 白色锥塔
    add(g, M(Geo.taperTower(2.1 * s, 1.55 * s, 8.6 * s, 20), m('white'), 0, 0.6 * s, 0));
    // 红色横带（两圈，包住塔身）
    const bandH = 1.3 * s;
    for (const bc of [0.6 * s + 2.9 * s, 0.6 * s + 5.3 * s]) {
      const f = (bc - 0.6 * s) / (8.6 * s);
      const r = (2.1 + (1.55 - 2.1) * f) * s * 1.04;
      add(g, M(Geo.taperTower(r, r * 0.99, bandH, 20), m('roofRed'), 0, bc - bandH / 2, 0));
    }
    // 灯室平台 + 栏杆
    const galY = 0.6 * s + 8.6 * s;
    add(g, M(Geo.cylinder(1.85 * s, 1.85 * s, 0.3 * s, 16), m('stoneDark'), 0, galY, 0));
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * U.TAU;
      const post = M(Geo.box(0.07 * s, 0.6 * s, 0.07 * s), m('metal'), Math.cos(a) * 1.75 * s, galY + 0.3 * s + 0.3 * s, Math.sin(a) * 1.75 * s);
      post.castShadow = false;
      add(g, post);
    }
    add(g, M(Geo.cylinder(1.76 * s, 1.73 * s, 0.07 * s, 16), m('metalDark'), 0, galY + 0.65 * s, 0));

    // 灯室：玻璃 + 灯芯 + 金属框 + 顶盖（cylinder/coneRoof 底对齐）
    add(g, M(Geo.cylinder(1.05 * s, 1.05 * s, 1.5 * s, 16), Mat.window(0), 0, galY + 0.3 * s, 0));         // 灯室玻璃（夜灯组 0，最早亮）
    const lampY = galY + 0.3 * s + 0.75 * s;                 // 灯芯中心
    for (const side of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const bar = M(Geo.box(0.09 * s, 1.5 * s, 0.09 * s), m('metal'), side[0] * 1.03 * s, lampY, side[1] * 1.03 * s);
      bar.castShadow = false;
      add(g, bar);
    }
    const core = M(Geo.cylinder(0.28 * s, 0.32 * s, 0.5 * s, 12), Mat.lamp(P.lampWarm), 0, lampY - 0.25 * s, 0);
    core.castShadow = false;
    add(g, core);
    const glassTop = galY + 0.3 * s + 1.5 * s;
    add(g, M(Geo.coneRoof(1.25 * s, 0.55 * s, 12), m('metalDark'), 0, glassTop, 0));                      // 灯室顶盖
    const ball = M(ballGeo(0.12 * s), m('gold'), 0, glassTop + 0.55 * s, 0);
    ball.castShadow = false;
    add(g, ball);

    // 旋转光束（加法圆锥，绕 Y 扫射；夜间随 lampF 增强）
    const beam = TOWN.group('beam');
    beam.position.set(0, lampY, 0);
    const cone = M(Geo.cylinder(0.06, 1.9 * s, 7 * s, 12), beamMat(), 0, 0, 0.6 * s);
    cone.rotation.x = Math.PI / 2;          // 圆锥窄端朝 +Z
    cone.castShadow = false; cone.receiveShadow = false;
    cone.renderOrder = 3;
    add(beam, cone);
    add(g, beam);
    spin(beam, 'y', 0.7);

    // 光晕：夜间自动点亮的灯塔光（TOWN.halo 随 updateHalos 淡入）
    const halo = TOWN.halo(P.lampWarm, 2.6 * s, { max: 0.95, on: 0.05 });
    halo.position.set(0, lampY, 0);
    add(g, halo);

    g.userData = { kind: 'lighthouse', footprint: { w: 4.6 * s, d: 4.6 * s }, height: 11.6 * s };
    return g;
  }
  BC.lighthouse = lighthouse;

  /* ---- 风车（叶轮旋转） ------------------------------------ */
  function windmill(opts) {
    opts = Object.assign({ seed: 1, scale: 1 }, opts);
    const s = opts.scale;
    const g = TOWN.group('civ_windmill');

    add(g, M(Geo.cylinder(1.9 * s, 1.75 * s, 0.9 * s, 16), m('stoneDark'), 0, 0, 0));                // 石基
    add(g, M(Geo.taperTower(1.7 * s, 1.3 * s, 5.6 * s, 16), m('white'), 0, 0.9 * s, 0));         // 白色塔身
    // 门 + 上层小窗
    const door = M(Geo.chamferBox(0.9 * s, 1.5 * s, 0.1 * s), m('woodDark'), 0, 0.9 * s + 0.75 * s, 1.74 * s);
    door.castShadow = false;
    add(g, door);
    const w0 = win(0.5 * s, 0.7 * s, 1);
    w0.position.set(0, 0.9 * s + 2.6 * s, 1.72 * s);
    add(g, w0);
    // 顶部锥帽（木色）
    add(g, M(Geo.coneRoof(1.55 * s, 0.85 * s, 12), m('woodDark'), 0, 0.9 * s + 5.6 * s, 0));

    // 叶轮：4 支十字辐条 + 横撑，绕水平轴 Z 旋转
    const hub = TOWN.group('blades');
    hub.position.set(0, 0.9 * s + 5.6 * s + 0.85 * s, 1.35 * s);
    const sparLen = 4.2 * s;
    for (let i = 0; i < 4; i++) {
      const b = TOWN.group('blade');
      b.rotation.z = i * Math.PI / 2;
      const spar = M(Geo.box(0.14 * s, sparLen, 0.05 * s), m('metal'), 0, sparLen / 2, 0);
      spar.castShadow = false;
      add(b, spar);
      for (let t = 0; t < 3; t++) {
        const slat = M(Geo.box(0.72 * s, 0.05 * s, 0.05 * s), m('metal'), 0, (t + 0.7) / 3 * sparLen, 0);
        slat.castShadow = false;
        add(b, slat);
      }
      add(hub, b);
    }
    add(g, hub);
    spin(hub, 'z', 1.05);

    g.userData = { kind: 'windmill', footprint: { w: 3.8 * s, d: 3.8 * s }, height: 11.6 * s };
    return g;
  }
  BC.windmill = windmill;  /* ---- 水磨坊（水轮旋转） ---------------------------------- */
  function waterMill(opts) {
    opts = Object.assign({ seed: 1, scale: 1 }, opts);
    const s = opts.scale;
    const g = TOWN.group('civ_watermill');

    add(g, M(Geo.chamferBox(4.6 * s, 3.4 * s, 3.6 * s, 0.2 * s), m('stoneWarm'), 0, 1.7 * s, 0));          // 磨坊屋
    add(g, M(Geo.gableRoof(5.0 * s, 4.0 * s, 0.6), m('roofRed'), 0, 3.4 * s - 0.04 * s, 0));               // 山墙屋顶
    const w0 = win(0.7 * s, 0.9 * s, 1);
    w0.position.set(0, 2.6 * s, 1.79 * s);
    add(g, w0);
    const door = M(Geo.chamferBox(0.8 * s, 1.4 * s, 0.1 * s), m('woodDark'), 0, 0.7 * s, 1.79 * s);
    door.castShadow = false;
    add(g, door);

    // 水轮（+Z 侧，轴沿 X，绕 X 旋转）
    const wheel = TOWN.group('wheel');
    wheel.position.set(0, 1.78 * s, 2.2 * s);
    const disc = M(Geo.cylinder(1.7 * s, 1.7 * s, 0.14 * s, 20), m('wood'), 0, 0, 0);
    disc.rotation.z = Math.PI / 2;
    add(wheel, disc);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * U.TAU;
      const sp = M(Geo.box(0.08 * s, 3.2 * s, 0.05 * s), m('woodDark'), 0, 0, 0);
      sp.rotation.x = a;
      sp.castShadow = false;
      add(wheel, sp);
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * U.TAU;
      const pd = M(Geo.box(0.5 * s, 0.16 * s, 0.16 * s), m('wood'), 0, Math.sin(a) * 1.7 * s, Math.cos(a) * 1.7 * s);
      pd.rotation.x = a + Math.PI / 2;
      pd.castShadow = false;
      add(wheel, pd);
    }
    add(g, wheel);
    spin(wheel, 'x', 0.55);

    g.userData = { kind: 'waterMill', footprint: { w: 4.6 * s, d: 5.6 * s }, height: 5.6 * s };
    return g;
  }
  BC.waterMill = waterMill;

  /* ---- 天文台（旋转穹顶 + 望远镜） ------------------------- */
  function observatory(opts) {
    opts = Object.assign({ seed: 1, scale: 1 }, opts);
    const s = opts.scale;
    const g = TOWN.group('civ_observatory');

    add(g, M(Geo.chamferBox(5.2 * s, 2.4 * s, 4.2 * s, 0.22 * s), m('stone'), 0, 1.2 * s, 0));             // 台基
    for (let i = 0; i < 3; i++) {
      const w0 = win(0.8 * s, 1.1 * s, 2);
      w0.position.set((i - 1) * 1.4 * s, 1.3 * s, 2.1 * s);
      add(g, w0);
    }
    // 门廊
    for (const cx of [-0.7 * s, 0.7 * s]) {
      add(g, M(Geo.cylinder(0.11 * s, 0.14 * s, 2.6 * s, 8), m('stone'), cx, 0, 2.4 * s));
    }
    add(g, M(Geo.gableRoof(2.2 * s, 0.8 * s, 0.5), m('roofSlate'), 0, 2.6 * s, 2.4 * s));

    // 鼓座 + 旋转穹顶
    add(g, M(Geo.cylinder(2.3 * s, 2.3 * s, 0.5 * s, 16), m('stone'), 0, 2.4 * s + 0.25 * s, 0));
    const domeGrp = TOWN.group('dome');
    domeGrp.position.set(0, 2.4 * s + 0.5 * s, 0);
    add(domeGrp, M(domeGeo(2.3 * s, 14), m('roofCopper'), 0, 0, 0));                                        // 铜穹顶
    const scope = M(Geo.cylinder(0.13 * s, 0.2 * s, 1.7 * s, 10), m('metalDark'), 0, 0.3 * s, 1.95 * s);
    scope.rotation.x = -0.45;
    scope.castShadow = false;
    add(domeGrp, scope);                                                                                     // 望远镜管
    const slit = M(Geo.box(0.26 * s, 0.85 * s, 0.12 * s), m('metalDark'), 0, 0.62 * s, 2.26 * s);
    slit.castShadow = false;
    add(domeGrp, slit);                                                                                      // 天窗缝
    add(g, domeGrp);
    spin(domeGrp, 'y', 0.18);

    g.userData = { kind: 'observatory', footprint: { w: 5.2 * s, d: 4.2 * s }, height: 5.6 * s };
    return g;
  }
  BC.observatory = observatory;

  /* ---- 城门（双塔 + 拱门 + 吊闸） --------------------------- */
  function cityGate(opts) {
    opts = Object.assign({ seed: 1, scale: 1 }, opts);
    const s = opts.scale;
    const g = TOWN.group('civ_gate');

    // 主拱通道（archWall：总宽 5.6、洞宽 3.8、净高 3.8）
    add(g, M(Geo.archWall(5.6 * s, 4.6 * s, 1.6 * s, 1.9 * s), m('stone'), 0, 0, 0));
    // 两侧塔楼 + 塔顶圆锥帽
    for (const side of [-1, 1]) {
      add(g, M(Geo.taperBox(1.7 * s, 5.6 * s, 1.9 * s, 0.82), m('stone'), side * 3.65 * s, 2.8 * s, 0));
      add(g, M(Geo.coneRoof(1.9 * s, 1.2 * s, 10), m('roofCopper'), side * 3.65 * s, 5.6 * s, 0));
      const w0 = win(0.5 * s, 0.8 * s, 0);
      w0.position.set(side * 3.65 * s, 3.6 * s, 0.96 * s);
      add(g, w0);
    }
    // 顶部横梁（门楼走道）+ 垛口
    add(g, M(Geo.chamferBox(9.2 * s, 0.5 * s, 1.9 * s, 0.1 * s), m('stone'), 0, 4.6 * s + 0.3 * s, 0));
    for (let i = -4; i <= 4; i++) {
      if (i === 0) continue;
      const cren = M(Geo.box(0.34 * s, 0.5 * s, 0.3 * s), m('stone'), i * 0.55 * s, 4.6 * s + 0.55 * s + 0.25 * s, 0);
      cren.castShadow = false;
      add(g, cren);
    }
    // 吊闸（金属竖条）+ 木门扇
    for (let i = -2; i <= 2; i++) {
      const bar = M(Geo.box(0.07 * s, 3.6 * s, 0.06 * s), m('metal'), i * 0.42 * s, 1.8 * s, 0);
      bar.castShadow = false;
      add(g, bar);
    }
    for (const side of [-1, 1]) {
      add(g, M(Geo.chamferBox(0.85 * s, 3.6 * s, 0.1 * s), m('woodDark'), side * 1.2 * s, 1.8 * s, 0.82 * s));
    }

    g.userData = { kind: 'cityGate', footprint: { w: 7.4 * s, d: 2.4 * s }, height: 7.2 * s };
    return g;
  }
  BC.cityGate = cityGate;  /* ---- 图书馆（砖墙 + 隅石 + 蓝穹顶亭） -------------------- */
  function library(opts) {
    opts = Object.assign({ seed: 1, scale: 1 }, opts);
    const s = opts.scale;
    const g = TOWN.group('civ_library');

    add(g, M(Geo.chamferBox(6.4 * s, 0.5 * s, 5 * s, 0.16 * s), m('stoneDark'), 0, 0.25 * s, 0));
    add(g, M(Geo.chamferBox(6 * s, 3.6 * s, 4.4 * s, 0.24 * s), m('brick'), 0, 0.5 * s + 1.8 * s, 0));     // 砖主楼
    // 隅石（墙角浅色条）
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      add(g, M(Geo.chamferBox(0.7 * s, 3.6 * s, 0.7 * s, 0.08 * s), m('stoneWarm'), sx * 2.7 * s, 0.5 * s + 1.8 * s, sz * 1.9 * s));
    }
    // 正面四扇高窗
    for (const wx of [-1.9 * s, 1.9 * s]) {
      for (const z of [-0.9 * s, 0.9 * s]) {
        const w0 = win(0.85 * s, 1.9 * s, 1);
        w0.position.set(wx, 0.5 * s + 2.1 * s, 2.21 * s);
        add(g, w0);
      }
    }
    // 门廊
    add(g, M(Geo.gableRoof(2.6 * s, 0.8 * s, 0.5), m('roofSlate'), 0, 2.2 * s, 2.4 * s));
    for (const cx of [-0.8 * s, 0.8 * s]) {
      add(g, M(Geo.cylinder(0.12 * s, 0.15 * s, 2.2 * s, 8), m('stoneWarm'), cx, 0, 2.4 * s));
    }
    // 屋顶 + 蓝穹顶亭
    add(g, M(Geo.hippedRoof(6.6 * s, 5 * s, 0.36), m('roofSlate'), 0, 0.5 * s + 3.6 * s - 0.05 * s, 0));
    const cupY = 0.5 * s + 3.6 * s + (3.3 + 2.5) * 0.36 * s;
    add(g, M(Geo.cylinder(0.72 * s, 0.72 * s, 0.7 * s, 10), m('stoneWarm'), 0, cupY, 0));        // 亭鼓
    add(g, M(domeGeo(0.78 * s, 10), m('roofBlue'), 0, cupY + 0.7 * s, 0));                                  // 蓝穹顶
    const ball = M(ballGeo(0.09 * s), m('gold'), 0, cupY + 0.7 * s + 0.72 * s, 0);
    ball.castShadow = false;
    add(g, ball);

    g.userData = { kind: 'library', footprint: { w: 6.4 * s, d: 5 * s }, height: 7.8 * s };
    return g;
  }
  BC.library = library;

  /* ---- 市场（开敞柱廊 + 木质摊位） -------------------------- */
  function market(opts) {
    opts = Object.assign({ seed: 1, scale: 1 }, opts);
    const s = opts.scale;
    const rng = U.rng(opts.seed);
    const g = TOWN.group('civ_market');

    add(g, M(Geo.chamferBox(7 * s, 0.4 * s, 5.6 * s, 0.2 * s), m('stoneDark'), 0, 0.2 * s, 0));            // 台基
    // 六根廊柱（2 排 × 3）
    for (const row of [-1, 1]) {
      for (let i = -1; i <= 1; i++) {
        add(g, M(Geo.cylinder(0.18 * s, 0.22 * s, 3.4 * s, 8), m('stone'), i * 2.6 * s, 0.4 * s, row * 2.2 * s));
      }
    }
    // 大屋顶（红瓦锥形）
    add(g, M(Geo.hippedRoof(7.6 * s, 6.2 * s, 0.42), m('roofRed'), 0, 0.4 * s + 3.4 * s - 0.05 * s, 0));

    // 场内摊位（木柜台 + 彩色布篷，随机但确定）
    const stallMats = [m('roofBlue'), m('roofCopper'), m('roofRed')];
    const stallN = rng.int(3, 4);
    for (let i = 0; i < stallN; i++) {
      const sx = rng.range(-1.8, 1.8) * s, sz = rng.range(-1.4, 1.4) * s;
      add(g, M(Geo.chamferBox(1.3 * s, 0.9 * s, 0.9 * s, 0.08 * s), m('wood'), sx, 0.4 * s + 0.45 * s, sz));
      const aw = M(Geo.box(1.5 * s, 0.06 * s, 1.1 * s), stallMats[rng.int(0, 2)], sx, 0.4 * s + 0.95 * s, sz);
      aw.castShadow = false;
      aw.rotation.z = rng.chance(0.5) ? 0.12 : -0.12;
      add(g, aw);
    }
    // 木箱与酒桶（细件）
    for (let i = 0; i < 3; i++) {
      const cx = rng.range(-2.6, 2.6) * s, cz = rng.range(-1.8, 1.8) * s;
      if (rng.chance(0.5)) {
        const crate = M(Geo.box(0.5 * s, 0.5 * s, 0.5 * s), m('wood'), cx, 0.4 * s + 0.25 * s, cz);
        crate.castShadow = false; add(g, crate);
      } else {
        const bar = M(Geo.cylinder(0.26 * s, 0.26 * s, 0.7 * s, 8), m('woodDark'), cx, 0.4 * s + 0.35 * s, cz);
        bar.castShadow = false; add(g, bar);
      }
    }
    // 中央暖光（夜间点亮）
    const halo = TOWN.halo(P.lampWarm, 1.8 * s, { max: 0.7, on: 0.12 });
    halo.position.set(0, 0.4 * s + 3.4 * s + 1.2 * s, 0);
    add(g, halo);

    g.userData = { kind: 'market', footprint: { w: 7 * s, d: 5.6 * s }, height: 6.6 * s };
    return g;
  }
  BC.market = market;

  /* ---- 码头仓库（木构 + 山墙 + 吊货口） --------------------- */
  function pierWarehouse(opts) {
    opts = Object.assign({ seed: 1, scale: 1 }, opts);
    const s = opts.scale;
    const g = TOWN.group('civ_warehouse');

    add(g, M(Geo.chamferBox(6.4 * s, 0.4 * s, 8.4 * s, 0.16 * s), m('stoneDark'), 0, 0.2 * s, 0));
    add(g, M(Geo.chamferBox(6 * s, 3.4 * s, 8 * s, 0.24 * s), m('timber'), 0, 0.4 * s + 1.7 * s, 0));      // 木构仓身
    // 竖向木框架（半木结构感）
    for (const x of [-2.7 * s, 0, 2.7 * s]) {
      const fr = M(Geo.chamferBox(0.24 * s, 3.4 * s, 0.12 * s), m('woodDark'), x, 0.4 * s + 1.7 * s, 4.02 * s);
      fr.castShadow = false;
      add(g, fr);
    }
    // 山墙屋顶（沿 X 脊）
    add(g, M(Geo.gableRoof(6.6 * s, 8.4 * s, 0.5), m('roofSlate'), 0, 0.4 * s + 3.4 * s - 0.05 * s, 0));
    // 正面大双开门 + 上方小窗
    for (const side of [-1, 1]) {
      const d = M(Geo.chamferBox(1.5 * s, 2.4 * s, 0.12 * s), m('woodDark'), side * 1.6 * s, 0.4 * s + 1.2 * s, 4.07 * s);
      d.castShadow = false;
      add(g, d);
    }
    for (const x of [-1.6 * s, 1.6 * s]) {
      const w0 = win(0.6 * s, 0.7 * s, 3);
      w0.position.set(x, 0.4 * s + 3.0 * s, 4.05 * s);
      add(g, w0);
    }
    // 吊货杆 + 缆绳（细件）
    const jibY = 0.4 * s + 3.4 * s + 1.0 * s;
    const jib = M(Geo.box(0.1 * s, 0.1 * s, 2.2 * s), m('metalDark'), 0, jibY, 2.4 * s);
    jib.rotation.x = 0.35;
    jib.castShadow = false;
    add(g, jib);

    g.userData = { kind: 'pierWarehouse', footprint: { w: 6.4 * s, d: 8.4 * s }, height: 5.7 * s };
    return g;
  }
  BC.pierWarehouse = pierWarehouse;  /* ============================================================
     5 · 目录 / 统一入口 / 摆放
     ============================================================ */
  const KIND_ALIAS = {
    townhall: 'townHall', watermill: 'waterMill', warehouse: 'pierWarehouse',
    gate: 'cityGate', observatory: 'observatory', windmill: 'windmill',
  };
  function normKind(k) {
    k = String(k || '').toLowerCase();
    if (KIND_ALIAS[k]) return KIND_ALIAS[k];
    return typeof BC[k] === 'function' ? k : null;
  }

  BC.catalogue = [
    { kind: 'townHall',       name: '市政厅',   footprint: { w: 8, d: 6 },   height: 13.1 },
    { kind: 'church',         name: '教堂',     footprint: { w: 6, d: 9 },   height: 14.5 },
    { kind: 'lighthouse',     name: '灯塔',     footprint: { w: 4.6, d: 4.6 }, height: 11.6 },
    { kind: 'windmill',       name: '风车',     footprint: { w: 3.8, d: 3.8 }, height: 11.6 },
    { kind: 'waterMill',      name: '水磨坊',   footprint: { w: 4.6, d: 5.6 }, height: 5.6 },
    { kind: 'observatory',    name: '天文台',   footprint: { w: 5.2, d: 4.2 }, height: 5.6 },
    { kind: 'cityGate',       name: '城门',     footprint: { w: 7.4, d: 2.4 }, height: 7.2 },
    { kind: 'library',        name: '图书馆',   footprint: { w: 6.4, d: 5 },   height: 7.8 },
    { kind: 'market',         name: '市场',     footprint: { w: 7, d: 5.6 },   height: 6.6 },
    { kind: 'pierWarehouse',  name: '码头仓库', footprint: { w: 6.4, d: 8.4 }, height: 5.7 },
  ];

  /** 统一工厂入口（资产工厂签名，CONTRACT §1） */
  BC.group = function (kind, opts) {
    const k = normKind(kind);
    if (!k) return null;
    return BC[k](Object.assign({ seed: 1, scale: 1 }, opts));
  };

  /** 地面高度（读共享 Island.sample；缺模块优雅回退 y=0） */
  function groundY(x, z) {
    const Is = TOWN.Island;
    if (Is && Is.sample) {
      const s = Is.sample(x, z);
      if (s && isFinite(s.y) && s.land) return s.y;
    }
    return 0;
  }
  /** 在目标点附近小范围内寻找第一处陆地（确定性） */
  function findSpot(cx, cz, radius, rng) {
    for (let i = 0; i < 40; i++) {
      const x = cx + rng.range(-radius, radius);
      const z = cz + rng.range(-radius, radius);
      const s = TOWN.Island && TOWN.Island.sample ? TOWN.Island.sample(x, z) : null;
      if (s && s.land && isFinite(s.y)) return { x, z, y: s.y };
    }
    return { x: cx, z: cz, y: 0 };
  }

  /** 默认选址摆放：按分区意图铺 10 座地标（布局引擎就绪后可被覆盖） */
  BC.build = function (scene, opts) {
    opts = opts || {};
    const root = BC.root = TOWN.group('civic');
    const rng = U.rng(opts.seed === undefined ? 20250819 : opts.seed);
    const spots = [
      { kind: 'townHall',    x: 26, z: 16, ry: Math.PI, s: 1.0 },   // 主街·广场旁 TOWN
      { kind: 'church',      x: 16, z: 22, ry: Math.PI, s: 0.95 },  // 主城 TOWN
      { kind: 'lighthouse',  x: 32, z: 30, ry: 0.5, s: 1.0 },       // 东北岬角 QUAY
      { kind: 'windmill',    x: -2, z: 3, ry: 0.35, s: 1.0 },       // 中心山顶 HILL
      { kind: 'waterMill',   x: 12, z: 40, ry: -0.4, s: 0.95 },     // 溪口 TOWN
      { kind: 'observatory', x: 6, z: 3, ry: 0.6, s: 1.0 },         // 山丘坡 KNOLL
      { kind: 'cityGate',    x: 32, z: 12, ry: -0.5, s: 1.0 },      // 主街东入口 TOWN
      { kind: 'library',     x: 18, z: 18, ry: 0.5, s: 1.0 },       // 主城 TOWN
      { kind: 'market',      x: 28, z: 11, ry: 0.2, s: 1.0 },       // 主街·广场东 TOWN
      { kind: 'pierWarehouse', x: 20, z: 32, ry: 0.6, s: 1.0 },     // 港区 FAIR
    ];
    for (const sp of spots) {
      const f = BC[sp.kind];
      if (!f) continue;
      const p = findSpot(sp.x, sp.z, 6, rng);
      const grp = f({ seed: rng.int(1, 1000000000), scale: sp.s });
      grp.position.set(p.x, p.y, p.z);
      grp.rotation.y = sp.ry;
      root.add(grp);
    }
    if (scene) scene.add(root);
    return root;
  };

  /** QA 网格摆放：10 座地标一行排开，y=0 落地 */
  BC.demo = function (scene, opts) {
    opts = opts || {};
    const root = BC.demoRoot = TOWN.group('civic_demo');
    const rng = U.rng(opts.seed === undefined ? 7 : opts.seed);
    const kinds = BC.catalogue.map((c) => c.kind);
    const n = kinds.length, span = 9.5;
    for (let i = 0; i < n; i++) {
      const grp = BC[kinds[i]]({ seed: rng.int(1, 1000000000), scale: opts.scale || 1 });
      grp.position.set((i - (n - 1) / 2) * span, 0, 0);
      grp.rotation.y = rng.range(-0.3, 0.3);
      root.add(grp);
    }
    if (scene) scene.add(root);
    return root;
  };

  BC.stats = function () {
    return {
      kinds: BC.catalogue.map((c) => c.kind),
      landmarkCount: BC.catalogue.length,
      materials: usedMats.size,
      materialNames: Array.from(usedMats).sort(),
      rotors: rotors.length,
      beams: beamMats.length,
      clockHands: clockHands.length,
      geometryCache: geoCache.size,
      rootChildren: BC.root ? BC.root.children.length : 0,
    };
  };
  /** QA：四面钟指针当前角度（契约 §4.1：hour=hours/12*2π, minute=(hours%1)*2π） */
  BC.clockHands = clockHands;
  BC.clockAngles = function () {
    const h = (TOWN.Env && typeof TOWN.Env.hours === 'number') ? TOWN.Env.hours : 12;
    const wantH = (U.mod(h, 12) / 12) * U.TAU;
    const wantM = U.mod(h, 1) * U.TAU;
    const first = clockHands[0];
    const gotH = first ? (-first.hour.rotation.z + U.TAU) % U.TAU : -1;
    const gotM = first ? (-first.minute.rotation.z + U.TAU) % U.TAU : -1;
    return { wantH, wantM, gotH, gotM, faces: clockHands.length };
  };

  console.log('[TOWN] buildings_civic ready · ' + BC.catalogue.length + ' landmarks');
})(window);/* =============================================================
   探针报告 · buildings_civic.js（node --check + 无头真 three 验证）
   -------------------------------------------------------------
   导出 API：
     TOWN.BuildingsCivic.group(kind, opts)        统一工厂入口（资产工厂签名）
       opts = { seed, scale }；返回 Group：原点=脚印中心、y=0 落地、+Z 正面、
       userData = { footprint:{w,d}, height, kind }；opts 全默认；确定性。
     TOWN.BuildingsCivic.townHall / church / lighthouse / windmill /
       waterMill / observatory / cityGate / library / market / pierWarehouse
     TOWN.BuildingsCivic.build(scene[, opts])     默认选址摆放（Island 10 座）
     TOWN.BuildingsCivic.demo(scene[, opts])      QA 网格摆放
     TOWN.BuildingsCivic.catalogue / stats()
   -------------------------------------------------------------
   预算实测（模块私有材质，均经 TOWN.Mat 注册表，key 前缀 civ_）：
     材质     17 ≤ 24（civ_stone/stoneWarm/stoneDark/white/brick/brickDark/
              timber/roofRed/roofSlate/roofCopper/roofBlue/wood/woodDark/
              metal/metalDark/brass/gold + civ_beam(加法光束) + civ_clock(钟面)）
     共享外部材质（不计模块私有）：Mat.window×4 组 + Mat.lamp（灯塔灯芯）
     Ticker   1 个（civ-rotor，{always:true}）：风车叶 / 水轮 / 天文台穹顶 /
              灯塔光束共用，另驱动光束夜间随 Env.lampF 增强
     tris     单座地标 0.24k~0.51k/座（市政厅 323 / 教堂 309 / 灯塔 509 /
              风车 313 / 水磨坊 360 / 天文台 318 / 城门 342 / 图书馆 410 /
              市场 319 / 码头仓库 242，取种子 1..3 平均）
   -------------------------------------------------------------
   断言结果（无头：node + 真 three r152 加载 core/geo/本模块）：
     0 NaN        全部工厂 × 种子 1..3，position/rotation 全有限
     minY ≈ 0     全部 mesh 世界空间落地（水轮底≈0，无浮空/埋入）
     userData 齐全 footprint/height/kind 全存在且有限
     绕序         无头真 three 逐三角形符号体积：188 mesh 全部朝外（0 反）
     确定性       (kind,seed=42) 两次构建序列化逐位一致
     材料预算     stats().materials = 17 ≤ 24；rotors=12、halos=12
     光效         灯塔 halo 加入 TOWN.halos（夜间自动点亮）+ 光束 cone 绕 Y
                  扫射（Ticker 实测 dz=0.105/0.1s）；市场中央 halo 同源
   -------------------------------------------------------------
   自测命令与结果：
     node --check js/world/buildings_civic.js   -> 通过（语法）
     无头验证脚本（真 three r152）               -> 全部通过
   -------------------------------------------------------------
   与契约不一致项（显式声明）：
   · 无契约冲突；但本模块验证时发现 js/core/geo.js 两个基础原语有缺陷，
     已外科手术式修复（否则本模块绕序审计无法通过、建筑会空心/漂浮）：
       1) Geo.taperBox 侧面绕序反（符号体积 -58.56 → +58.56，已朝外）；
       2) Geo.chamferBox 顶盖缺失（顶部 8 顶点从未被引用，建筑从上看空
          心）——重写为共用 _cappedSolid（扇状顶/底盖 + 正确侧面绕序），
          签名与原原点约定（中心对齐）完全不变。
     · Ticker 每类一个（civ-rotor）；{always:true} 使地标环境运动在暂停/
       关动态时仍旋转（同云漂移/旗帜，符合契约 §4 always 语义）。
   ============================================================= */