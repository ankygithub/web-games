/* =============================================================
   箱庭小镇
   buildings_home.js — 民居与商铺（residential & shopfront）
   -------------------------------------------------------------
   TOWN.BuildingsHome
     group(kind, opts)          -> THREE.Group   单个资产工厂（CONTRACT §1）
     catalogue                  -> { kind: fn }   工厂表（key 全小写）
     kinds                      -> [...]          支持的类型清单
     demo(scene[, opts])        -> THREE.Group    一排演示（QA / 离屏渲染用）
     build(scene[, opts])       -> THREE.Group    demo + root
     stats()                    -> { kinds, materials, built, ... }
   -------------------------------------------------------------
   设计：
   · 约 11 类：cottage / townhouse / rowTerrace / villa / apartment /
     cafe / hotel / greenhouse / shed / boathouse / tower_house。
   · 反立方体：主体 chamferBox/taperBox（CONTRACT §2）；屋顶 gable/hip/
     shed/cone；窗板/窗台/楣/百叶/窗棂/门槛等细件允许 box。
   · 夜灯：每扇窗走 Mat.window(group) 8 组错峰；商铺玻璃 = group 0
     （on 0.10 最早亮）；仓库/背街/温室 = group 6（永不亮）。
   · 多样性靠构造（半木/砖带/隅石/勒脚/檐口/门廊/招牌）而非加材质。
   · 确定性：opts.seed 驱动一切随机（U.rng）；无 Date/Math.random。
   · 原点 = 脚印中心，y=0 落地，+Z 为正面；userData 必带
     { footprint:{w,d}, height, kind }。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const Geo = TOWN.Geo;
  const Mat = TOWN.Mat;
  const P = TOWN.Palette;

  const BH = TOWN.BuildingsHome = {};

  const KINDS = ['cottage', 'townhouse', 'rowTerrace', 'villa', 'apartment',
    'cafe', 'hotel', 'greenhouse', 'shed', 'boathouse', 'tower_house'];
  BH.kinds = KINDS.slice();

  let builtCount = 0;

  /* ------------------------------------------------------------
     材质（惰性，≤24：8 墙 + 7 屋顶 + 7 构造；前缀 home_ 防串色）
     窗材质走全局 Mat.window（共享注册表，不计入模块私有数）。
     ------------------------------------------------------------ */
  const MAT_TABLE = {
    w_cream: [P.wallCream, {}],
    w_peach: [P.wallPeach, {}],
    w_rose:  [P.wallRose,  {}],
    w_mint:  [P.wallMint,  {}],
    w_sky:   [P.wallSky,   {}],
    w_lilac: [P.wallLilac, {}],
    w_ochre: [P.wallOchre, {}],
    w_grey:  [P.wallGrey,  {}],
    r_rust:  [P.roofRust,      { flat: true, rough: 0.92 }],
    r_red:   [P.roofRed,       { flat: true, rough: 0.92 }],
    r_terra: [P.roofTerracotta, { flat: true, rough: 0.92 }],
    r_blue:  [P.roofBlue,      { flat: true, rough: 0.92 }],
    r_slate: [P.roofSlate,     { flat: true, rough: 0.92 }],
    r_teal:  [P.roofTeal,      { flat: true, rough: 0.92 }],
    r_copper:[P.roofCopper,    { flat: true, rough: 0.92 }],
    timber:  [P.timber,     { flat: true, rough: 0.85 }],
    wooddark:[P.woodDark,   { flat: true, rough: 0.8 }],
    stone:   [P.stone,      { flat: true, rough: 0.95 }],
    brick:   [P.wallBrickDark, { flat: true, rough: 0.9 }],
    white:   [P.white,      { flat: true, rough: 0.6 }],
    iron:    [P.iron,       { rough: 0.5, metal: 0.55 }],
    glass:   [P.glassDark,  { transparent: true, opacity: 0.72, rough: 0.15, metal: 0.1, depthWrite: false }],
  };
  const MATS = {};
  const usedMats = new Set();

  function m(name) {
    if (!MATS[name]) {
      const cfg = MAT_TABLE[name];
      if (!cfg) return null;
      const key = 'home_' + name;
      MATS[name] = Mat.std(cfg[0], Object.assign({ name: key }, cfg[1]));
      usedMats.add(key);
    }
    return MATS[name];
  }

  /* ------------------------------------------------------------
     几何缓存（CONTRACT §1：同一参数只构建一次）
     ------------------------------------------------------------ */
  const gc = new Map();
  function cachedGeo(key, make) {
    if (!gc.has(key)) gc.set(key, make());
    return gc.get(key);
  }
  function chamfer(w, h, d, c) {
    // 自建 chamfer 盒：geo.js chamferBox 顶面缺失 + 底面一半反向（基础设施 bug），故模块内重建
    c = Math.min(c === undefined ? 0.07 : c, Math.min(w, d) * 0.4);
    return cachedGeo('cf|' + w.toFixed(2) + '|' + h.toFixed(2) + '|' + d.toFixed(2) + '|' + c.toFixed(2), () => {
      const hw = w / 2, hd = d / 2;
      const plan = [
        [-hw + c, -hd], [hw - c, -hd], [hw, -hd + c], [hw, hd - c],
        [hw - c, hd], [-hw + c, hd], [-hw, hd - c], [-hw, -hd + c],
      ];
      const v = [];
      for (let i = 0; i < 8; i++) v.push([plan[i][0], -h / 2, plan[i][1]]);
      for (let i = 0; i < 8; i++) v.push([plan[i][0], h / 2, plan[i][1]]);
      const q = [];
      for (let i = 0; i < 8; i++) { const a = i, b = (i + 1) % 8; q.push([a, b, b + 8, a + 8]); }
      for (let i = 1; i < 7; i++) q.push([0, i + 1, i]);        // 底面三角扇（法线 -Y）
      for (let i = 1; i < 7; i++) q.push([8, 15 - i, 16 - i]);  // 顶面三角扇（法线 +Y）
      return Geo.fromQuads(v, q);
    });
  }
  function taper(w, h, d, t) {
    // 复用 chamferBox 的 outward 绕序，仅收分顶部 8 顶点（geo.js taperBox 绕序为负，弃用）
    t = t === undefined ? 0.8 : t;
    return cachedGeo('tp|' + w.toFixed(2) + '|' + h.toFixed(2) + '|' + d.toFixed(2) + '|' + t.toFixed(2), () => {
      const g = chamfer(w, h, d, 0.07).clone();
      const pos = g.attributes.position;
      for (let i = 8; i < 16; i++) pos.setXYZ(i, pos.getX(i) * t, pos.getY(i), pos.getZ(i) * t);
      g.computeVertexNormals();
      return g;
    });
  }
  function roof(kind, w, d, p) {
    p = p === undefined ? 0.45 : p;
    return cachedGeo('rf|' + kind + '|' + w.toFixed(2) + '|' + d.toFixed(2) + '|' + p.toFixed(2), () => {
      switch (kind) {
        case 'hip': return Geo.hippedRoof(w, d, p);
        case 'shed': return Geo.shedRoof(w, d, p, 1);
        case 'cone': return Geo.coneRoof(w, p);
        default: return Geo.gableRoof(w, d, p);
      }
    });
  }

  /* ------------------------------------------------------------
     小件 helper（细件默认不投阴影；大件显式 cast=true）
     ------------------------------------------------------------ */
  function part(w, h, d, mat, x, y, z, cast) {
    const mm = new T.Mesh(Geo.box(w, h, d), mat);
    mm.position.set(x, y, z);
    mm.castShadow = !!cast;
    mm.receiveShadow = true;
    return mm;
  }

  /**
   * addWin(g, o) — 一扇窗（玻璃 + 窗台），可加楣/百叶/窗棂。
   * o: { x, y(底), w, h, group, z, glassM, sill, lintel, shutter, mullion }
   * z = 所在墙面 z（正面 z=d/2）；玻璃略外凸 0.02。
   */
  function addWin(g, o) {
    const w = o.w, h = o.h;
    const z = o.z !== undefined ? o.z : 0;
    const yc = o.y + h / 2;
    const mat = o.glassM || Mat.window(o.group !== undefined ? o.group : 1, o.winOpts);
    const glass = new T.Mesh(Geo.box(w, h, 0.05), mat);
    glass.position.set(o.x, yc, z + 0.02);
    glass.castShadow = false; glass.receiveShadow = false;
    g.add(glass);
    if (o.sill !== false) {
      g.add(part(w * 1.12, 0.07, 0.16, m('stone'), o.x, o.y - 0.02, z + 0.05));
    }
    if (o.lintel) {
      g.add(part(w * 1.16, 0.06, 0.14, m('stone'), o.x, o.y + h + 0.03, z + 0.05));
    }
    if (o.shutter) {
      g.add(part(w * 1.02, h * 0.9, 0.035, m('wooddark'), o.x, yc, z + 0.045));
    }
    if (o.mullion) {
      g.add(part(0.05, h, 0.045, m('iron'), o.x, yc, z + 0.04));
      g.add(part(w, 0.05, 0.045, m('iron'), o.x, yc, z + 0.04));
    }
  }

  /** addDoor(g, o) — 门（门板 + 门槛 + 门楣）；o.glass 时门板用 Mat.window。 */
  function addDoor(g, o) {
    const w = o.w || 0.95, h = o.h || 2.05;
    const z = o.z !== undefined ? o.z : 0;
    const dm = o.glass ? Mat.window(o.group !== undefined ? o.group : 0) : m('wooddark');
    g.add(part(w, h, 0.07, dm, o.x, h / 2, z + 0.03, true));
    g.add(part(w + 0.3, 0.08, 0.24, m('stone'), o.x, 0.04, z + 0.06));
    g.add(part(w + 0.2, 0.1, 0.18, m('stone'), o.x, h + 0.05, z + 0.05));
  }

  /** addTimber(g, o) — 半木构造：横带 + 竖条贴墙（构造细节，非材质）。 */
  function addTimber(g, o) {
    const bands = o.bands || 2;
    for (let i = 0; i < bands; i++) {
      const y = o.y0 + o.h * (i + 1) / (bands + 1);
      g.add(part(o.w, 0.14, 0.07, m('timber'), o.x, y, o.z + 0.02));
    }
    const nv = o.v || 3;
    for (let i = 0; i < nv; i++) {
      const x = o.x - o.w / 2 + o.w * (i + 0.5) / nv;
      g.add(part(0.14, o.h, 0.07, m('timber'), x, o.y0 + o.h / 2, o.z + 0.02));
    }
  }

  /** addChimney(g, x, z, baseY, h, w) — 砖砌烟囱（穿过屋顶）。 */
  function addChimney(g, x, z, baseY, h, w) {
    w = w || 0.5;
    g.add(part(w, h, w, m('brick'), x, baseY + h / 2, z, true));
    g.add(part(w + 0.1, 0.12, w + 0.1, m('brick'), x, baseY + h + 0.06, z));
  }

  /* ------------------------------------------------------------
     地面高度（读取共享 Island.sample；缺模块时回落 0）
     ------------------------------------------------------------ */
  function groundY(x, z) {
    const Is = TOWN.Island;
    if (Is && Is.sample) {
      const s = Is.sample(x, z);
      if (s && isFinite(s.y) && s.land) return s.y;
    }
    return 0;
  }  /* ============================================================
     建筑工厂（每个 f(opts) -> THREE.Group）
     ============================================================ */

  /** 农舍小屋：chamferBox 主体 + 山墙 + 烟囱 + 半木（可选） */
  function buildCottage(opts) {
    const r = U.rng(opts.seed);
    const w = opts.w || r.range(3.6, 4.4);
    const d = opts.d || r.range(3.4, 4.4);
    const wallH = opts.wallH || r.range(2.6, 3.0);
    const pitch = 0.5;
    const wall = m(r.pick(['w_cream', 'w_peach', 'w_ochre', 'w_mint']));
    const roofM = m(r.pick(['r_rust', 'r_terra', 'r_red', 'r_copper']));
    const g = TOWN.group('bh_cottage');
    const zF = d / 2;
    const wb = (opts.seed | 0) % 6 + 1;

    const b = new T.Mesh(chamfer(w, wallH, d, 0.07), wall);
    b.position.y = wallH / 2; b.castShadow = true; b.receiveShadow = true;
    g.add(b);

    if (r.chance(0.7)) g.add(part(w + 0.1, 0.45, d + 0.1, m('stone'), 0, 0.225, 0));

    const rf = new T.Mesh(roof('gable', w, d, pitch), roofM);
    rf.position.y = wallH; rf.castShadow = true; rf.receiveShadow = true;
    g.add(rf);
    const roofH = (w / 2) * pitch;

    addChimney(g, r.chance(0.5) ? -w * 0.2 : w * 0.2, 0, wallH + roofH * 0.5, 1.3, 0.5);

    // 门偏左，窗偏右（大窗）与靠角小窗
    addDoor(g, { x: -w * 0.16, z: zF });
    addWin(g, { x: w * 0.22, y: 0.95, w: 0.95, h: 1.05, group: wb, z: zF, lintel: true });
    addWin(g, { x: -w * 0.42, y: 1.1, w: 0.55, h: 0.8, group: (wb + 1) % 8, z: zF });
    addWin(g, { x: 0, y: 1.1, w: 0.7, h: 0.8, group: 6, z: -d / 2, sill: false });

    if (r.chance(0.45)) addTimber(g, { x: 0, y0: 0.5, h: wallH - 0.6, w: w * 0.96, z: zF, bands: r.int(1, 2), v: r.int(2, 3) });

    g.userData = { kind: 'cottage', footprint: { w, d }, height: wallH + roofH };
    return g;
  }

  /** 联排独栋：窄高两层 + 楼层砖带 + 隅石 + 百叶（可选） */
  function buildTownhouse(opts) {
    const r = U.rng(opts.seed);
    const w = opts.w || r.range(2.9, 3.5);
    const d = opts.d || r.range(4.6, 5.4);
    const floorH = r.range(2.5, 2.8);
    const wallH = floorH * 2;
    const wall = m(r.pick(['w_cream', 'w_sky', 'w_lilac', 'w_rose', 'w_grey']));
    const roofM = m(r.pick(['r_slate', 'r_blue', 'r_teal', 'r_rust']));
    const g = TOWN.group('bh_townhouse');
    const zF = d / 2;
    const wb = (opts.seed | 0) % 6 + 1;

    const b = new T.Mesh(chamfer(w, wallH, d, 0.07), wall);
    b.position.y = wallH / 2; b.castShadow = true; b.receiveShadow = true;
    g.add(b);

    g.add(part(w + 0.1, 0.5, d + 0.1, m('stone'), 0, 0.25, 0));
    g.add(part(w + 0.02, 0.24, d + 0.02, m('brick'), 0, floorH, 0));

    const rf = new T.Mesh(roof('gable', w, d, 0.42), roofM);
    rf.position.y = wallH; rf.castShadow = true; rf.receiveShadow = true;
    g.add(rf);
    const roofH = (w / 2) * 0.42;

    for (let s = 0; s < 2; s++) {
      const y = s === 0 ? 1.0 : floorH + 0.9;
      addWin(g, { x: -w * 0.3, y, w: 0.7, h: 1.0, group: (wb + s * 2) % 8, z: zF, shutter: s === 1 && r.chance(0.4), lintel: s === 1 });
      addWin(g, { x: w * 0.3, y, w: 0.7, h: 1.0, group: (wb + s * 2 + 1) % 8, z: zF, shutter: s === 1 && r.chance(0.4) });
    }
    addWin(g, { x: 0, y: floorH + 1.0, w: 0.5, h: 0.55, group: 6, z: -d / 2, sill: false });

    addDoor(g, { x: 0, z: zF });
    g.add(part(0.18, wallH, 0.18, m('stone'), -w / 2, wallH / 2, zF));
    g.add(part(0.18, wallH, 0.18, m('stone'), w / 2, wallH / 2, zF));

    g.userData = { kind: 'townhouse', footprint: { w, d }, height: wallH + roofH };
    return g;
  }

  /** 成排联排：一排 n 户，每户山墙朝街 + 独立门/二层窗 + 端头隅石 + 通长檐口 */
  function buildRowTerrace(opts) {
    const r = U.rng(opts.seed);
    const units = opts.units || r.int(3, 4);
    const unitW = opts.unitW || r.range(2.8, 3.2);
    const d = opts.d || r.range(4.8, 5.6);
    const floorH = r.range(2.5, 2.8);
    const wallH = floorH * 2;
    const totalW = unitW * units;
    const wall = m(r.pick(['brick', 'w_ochre', 'w_cream']));
    const roofM = m(r.pick(['r_slate', 'r_blue', 'r_teal', 'r_rust']));
    const g = TOWN.group('bh_rowTerrace');
    const zF = d / 2;
    const wb = (opts.seed | 0) % 6 + 1;

    for (let i = 0; i < units; i++) {
      const cx = (i - (units - 1) / 2) * unitW;
      const b = new T.Mesh(chamfer(unitW, wallH, d, 0.06), wall);
      b.position.set(cx, wallH / 2, 0); b.castShadow = true; b.receiveShadow = true;
      g.add(b);
      const rf = new T.Mesh(roof('gable', unitW, d, 0.4), roofM);
      rf.position.set(cx, wallH, 0);
      rf.rotation.y = Math.PI / 2;
      rf.castShadow = true; rf.receiveShadow = true;
      g.add(rf);
      addDoor(g, { x: cx, z: zF });
      addWin(g, { x: cx, y: floorH + 0.55, w: 0.8, h: 1.0, group: (wb + i * 2) % 8, z: zF, lintel: true });
    }
    g.add(part(totalW + 0.1, 0.26, d + 0.1, m('brick'), 0, floorH, 0));
    g.add(part(totalW + 0.14, 0.18, d + 0.06, m('timber'), 0, wallH - 0.04, 0));
    g.add(part(0.2, wallH, 0.2, m('stone'), -totalW / 2, wallH / 2, zF));
    g.add(part(0.2, wallH, 0.2, m('stone'), totalW / 2, wallH / 2, zF));
    addWin(g, { x: 0, y: 1.2, w: 0.6, h: 0.7, group: 6, z: -d / 2, sill: false });

    g.userData = { kind: 'rowTerrace', footprint: { w: totalW, d }, height: wallH + (unitW / 2) * 0.4 };
    return g;
  }  /** 别墅：主体 + 侧翼 + 四坡屋顶 + 门廊（柱 + 顶） */
  function buildVilla(opts) {
    const r = U.rng(opts.seed);
    const w = opts.w || r.range(4.6, 5.6);
    const d = opts.d || r.range(4.0, 4.8);
    const wallH = opts.wallH || r.range(3.0, 3.4);
    const wall = m(r.pick(['w_cream', 'w_peach', 'w_rose', 'w_grey']));
    const roofM = m(r.pick(['r_terra', 'r_blue', 'r_teal', 'r_copper']));
    const g = TOWN.group('bh_villa');
    const zF = d / 2;
    const wb = (opts.seed | 0) % 6 + 1;

    const b = new T.Mesh(chamfer(w, wallH, d, 0.08), wall);
    b.position.y = wallH / 2; b.castShadow = true; b.receiveShadow = true;
    g.add(b);

    const ww = w * 0.5, wh = wallH * 0.8, wd = d * 0.55;
    const wingX = -w / 2 - ww / 2 + 0.15, wingZ = -d * 0.12;
    const wing = new T.Mesh(chamfer(ww, wh, wd, 0.08), wall);
    wing.position.set(wingX, wh / 2, wingZ);
    wing.castShadow = true; wing.receiveShadow = true;
    g.add(wing);
    const wrf = new T.Mesh(roof('hip', ww, wd, 0.42), roofM);
    wrf.position.set(wingX, wh, wingZ);
    wrf.castShadow = true; wrf.receiveShadow = true;
    g.add(wrf);

    const rf = new T.Mesh(roof('hip', w, d, 0.42), roofM);
    rf.position.y = wallH; rf.castShadow = true; rf.receiveShadow = true;
    g.add(rf);
    const roofH = (w + d) / 2 * 0.42;

    g.add(part(w + 0.12, 0.6, d + 0.12, m('stone'), 0, 0.3, 0));

    const doorX = -w * 0.16, pz = zF + 0.15;
    g.add(part(w * 0.5, 0.1, 1.2, m('white'), doorX, wallH - 0.05, pz));
    g.add(part(0.16, wallH - 0.15, 0.16, m('white'), doorX - w * 0.15, (wallH - 0.15) / 2, pz));
    g.add(part(0.16, wallH - 0.15, 0.16, m('white'), doorX + w * 0.15, (wallH - 0.15) / 2, pz));
    addDoor(g, { x: doorX, z: zF + 0.05 });

    addWin(g, { x: w * 0.18, y: 1.15, w: 0.9, h: 1.2, group: wb, z: zF, lintel: true });
    addWin(g, { x: w * 0.38, y: 1.15, w: 0.9, h: 1.2, group: (wb + 1) % 8, z: zF, lintel: true });
    addWin(g, { x: 0, y: 1.15, w: 0.8, h: 1.0, group: (wb + 2) % 8, z: -d / 2, sill: false });

    addChimney(g, w * 0.2, 0, wallH + roofH * 0.5, 1.4, 0.5);

    g.userData = { kind: 'villa', footprint: { w: w + ww, d: Math.max(d, wd + Math.abs(wingZ) + wd / 2) }, height: wallH + roofH };
    return g;
  }

  /** 公寓楼：3-4 层 chamferBox 主体 + 女儿墙平台 + 屋顶机房/水箱 + 规整窗阵 */
  function buildApartment(opts) {
    const r = U.rng(opts.seed);
    const w = opts.w || r.range(6.5, 8.0);
    const d = opts.d || r.range(5.5, 6.5);
    const stories = opts.stories || 4;
    const floorH = 2.35;
    const wallH = floorH * stories;
    const wall = m(r.pick(['w_grey', 'w_cream', 'w_ochre']));
    const g = TOWN.group('bh_apartment');
    const zF = d / 2;
    const wb = (opts.seed | 0) % 6 + 1;

    const b = new T.Mesh(chamfer(w, wallH, d, 0.1), wall);
    b.position.y = wallH / 2; b.castShadow = true; b.receiveShadow = true;
    g.add(b);

    g.add(part(w, 0.12, d, m('stone'), 0, wallH + 0.06, 0));
    const pw = w + 0.2, pd = d + 0.2, pary = wallH + 0.43;
    g.add(part(pw, 0.85, 0.16, m('stone'), 0, pary, pd / 2));
    g.add(part(pw, 0.85, 0.16, m('stone'), 0, pary, -pd / 2));
    g.add(part(0.16, 0.85, pd, m('stone'), pw / 2, pary, 0));
    g.add(part(0.16, 0.85, pd, m('stone'), -pw / 2, pary, 0));
    g.add(part(1.8, 1.1, 1.8, m('stone'), w * 0.18, wallH + 0.67, 0));
    g.add(part(0.7, 0.8, 0.7, m('iron'), -w * 0.2, wallH + 1.0, 0));

    const winW = 1.05, winH = 1.25;
    for (let s = 0; s < stories; s++) {
      const y = 1.05 + s * floorH;
      const gb = (wb + s) % 6 + 1;
      for (let k = -1; k <= 1; k++) {
        if (s === 0 && k === 0) continue;
        addWin(g, { x: k * w * 0.26, y, w: winW, h: winH, group: (gb + k + 1) % 8, z: zF });
      }
    }
    addWin(g, { x: 0, y: 1.2, w: 0.6, h: 0.8, group: 6, z: -d / 2, sill: false });

    for (let s = 1; s < stories; s++) g.add(part(w + 0.02, 0.2, d + 0.02, m('brick'), 0, s * floorH, 0));
    g.add(part(w + 0.14, 0.55, d + 0.14, m('stone'), 0, 0.28, 0));
    addDoor(g, { x: 0, z: zF });
    g.add(part(2.4, 0.12, 1.3, m('timber'), 0, 2.5, zF + 0.1));

    if (r.chance(0.6)) {
      const bx = w * 0.3, by = (stories - 1) * floorH + 0.7;
      g.add(part(2.2, 0.08, 0.9, m('stone'), bx, by, zF + 0.1));
      const rail = new T.Mesh(Geo.railing(2.1, 0.85, 5), m('iron'));
      rail.position.set(bx, by + 0.08, zF + 0.12);
      rail.castShadow = false; rail.receiveShadow = false;
      g.add(rail);
    }

    g.userData = { kind: 'apartment', footprint: { w, d }, height: wallH + 1.6 };
    return g;
  }

  /** 咖啡馆/商铺：底层大橱窗（group 0 最早亮）+ 窗棂 + 玻璃门 + 招牌 + 雨棚 */
  function buildCafe(opts) {
    const r = U.rng(opts.seed);
    const w = opts.w || r.range(3.6, 4.6);
    const d = opts.d || r.range(4.2, 5.0);
    const wallH = opts.wallH || r.range(3.8, 4.4);
    const wall = m(r.pick(['w_cream', 'w_ochre', 'w_grey', 'w_peach']));
    const roofM = m(r.pick(['r_rust', 'r_red', 'r_terra']));
    const g = TOWN.group('bh_cafe');
    const zF = d / 2;
    const wb = (opts.seed | 0) % 6 + 1;

    const b = new T.Mesh(chamfer(w, wallH, d, 0.07), wall);
    b.position.y = wallH / 2; b.castShadow = true; b.receiveShadow = true;
    g.add(b);

    const rf = new T.Mesh(roof('gable', w, d, 0.42), roofM);
    rf.position.y = wallH; rf.castShadow = true; rf.receiveShadow = true;
    g.add(rf);
    const roofH = (w / 2) * 0.42;

    g.add(part(w + 0.1, 0.4, d + 0.1, m('stone'), 0, 0.2, 0));

    const shopW = w * 0.4, shopH = 1.5, shopY = 0.9;
    addWin(g, { x: -w * 0.3, y: shopY, w: shopW, h: shopH, group: 0, z: zF, mullion: true });
    addDoor(g, { x: w * 0.24, z: zF, glass: true, group: 0 });

    const upY = shopY + shopH + 0.25;
    addWin(g, { x: -w * 0.2, y: upY, w: 0.7, h: 0.8, group: 5, z: zF, lintel: true });
    addWin(g, { x: w * 0.24, y: upY, w: 0.7, h: 0.8, group: wb % 8, z: zF, lintel: true });

    g.add(part(w * 0.86, 0.5, 0.1, m('white'), 0, shopY + shopH + 0.15, zF + 0.06));
    const aw = part(w * 0.9, 0.1, 0.9, m('white'), 0, upY - 0.15, zF + 0.35, false);
    aw.rotation.x = -0.25;
    g.add(aw);

    addWin(g, { x: 0, y: 1.0, w: 0.6, h: 0.7, group: 6, z: -d / 2, sill: false });

    g.userData = { kind: 'cafe', footprint: { w, d }, height: wallH + roofH };
    return g;
  }  /** 旅馆：3 层 + 门廊柱/雨棚 + 顶层阳台 + 墙面招牌 */
  function buildHotel(opts) {
    const r = U.rng(opts.seed);
    const w = opts.w || r.range(6.0, 7.2);
    const d = opts.d || r.range(5.0, 6.0);
    const stories = opts.stories || 3;
    const floorH = 2.6;
    const wallH = floorH * stories;
    const wall = m(r.pick(['w_cream', 'w_peach', 'w_grey']));
    const roofM = m(r.pick(['r_slate', 'r_blue', 'r_teal']));
    const g = TOWN.group('bh_hotel');
    const zF = d / 2;
    const wb = (opts.seed | 0) % 6 + 1;

    const b = new T.Mesh(chamfer(w, wallH, d, 0.09), wall);
    b.position.y = wallH / 2; b.castShadow = true; b.receiveShadow = true;
    g.add(b);

    const rf = new T.Mesh(roof('hip', w, d, 0.35), roofM);
    rf.position.y = wallH; rf.castShadow = true; rf.receiveShadow = true;
    g.add(rf);
    const roofH = (w + d) / 2 * 0.35;

    g.add(part(w + 0.12, 0.55, d + 0.12, m('stone'), 0, 0.28, 0));

    const winW = 1.0, winH = 1.2;
    for (let s = 0; s < stories; s++) {
      const y = 1.15 + s * floorH;
      const gb = (wb + s) % 6 + 1;
      for (let k = -1; k <= 1; k++) {
        if (s === 0 && k === 0) continue;
        addWin(g, { x: k * w * 0.27, y, w: winW, h: winH, group: (gb + k + 1) % 8, z: zF, lintel: s > 0 });
      }
    }
    addWin(g, { x: 0, y: 1.2, w: 0.6, h: 0.8, group: 6, z: -d / 2, sill: false });

    addDoor(g, { x: 0, z: zF });
    g.add(part(w * 0.36, 0.12, 1.6, m('white'), 0, 3.1, zF + 0.2));
    g.add(part(0.18, 3.0, 0.18, m('white'), -w * 0.13, 1.5, zF + 0.2));
    g.add(part(0.18, 3.0, 0.18, m('white'), w * 0.13, 1.5, zF + 0.2));

    const by = (stories - 1) * floorH + 0.75;
    g.add(part(w * 0.4, 0.08, 0.9, m('stone'), w * 0.28, by, zF + 0.1));
    const rail = new T.Mesh(Geo.railing(w * 0.4 - 0.1, 0.85, 6), m('iron'));
    rail.position.set(w * 0.28, by + 0.08, zF + 0.12);
    rail.castShadow = false; rail.receiveShadow = false;
    g.add(rail);

    g.add(part(2.2, 0.8, 0.12, m('white'), 0, 3.6, zF + 0.08));

    g.userData = { kind: 'hotel', footprint: { w, d }, height: wallH + roofH };
    return g;
  }

  /** 温室：玻璃墙 + 单坡玻璃顶（cool 窗，永不亮组 6）+ 白色骨架 */
  function buildGreenhouse(opts) {
    const r = U.rng(opts.seed);
    const w = opts.w || r.range(3.6, 4.6);
    const d = opts.d || r.range(3.0, 3.8);
    const wallH = opts.wallH || r.range(1.8, 2.2);
    const g = TOWN.group('bh_greenhouse');
    const zF = d / 2;
    const glassM = Mat.window(6, { cool: true });
    const fr = m('white');

    const wm = new T.Mesh(chamfer(w, wallH, d, 0.06), glassM);
    wm.position.y = wallH / 2; wm.castShadow = false; wm.receiveShadow = true;
    g.add(wm);

    const roofH = w * 0.42;
    const rf = new T.Mesh(roof('shed', w, d, 0.42), glassM);
    rf.position.y = wallH; rf.castShadow = false; rf.receiveShadow = true;
    g.add(rf);

    const nf = 4;
    for (let i = 0; i < nf; i++) {
      const x = -w / 2 + w * (i / (nf - 1));
      g.add(part(0.1, wallH, 0.1, fr, x, wallH / 2, zF));
      g.add(part(0.1, wallH, 0.1, fr, x, wallH / 2, -zF));
    }
    g.add(part(w + 0.1, 0.1, 0.1, fr, 0, wallH / 2, zF));
    g.add(part(w + 0.1, 0.1, 0.1, fr, 0, wallH / 2, -zF));
    const slope = Math.atan2(roofH, w);
    const L = Math.hypot(w, roofH);
    for (const z of [-d * 0.3, 0, d * 0.3]) {
      const beam = part(L, 0.09, 0.09, fr, 0, wallH + roofH / 2, z, false);
      beam.rotation.z = slope;
      g.add(beam);
    }
    g.add(part(0.1, 0.1, d, fr, -w / 2, wallH + 0.03, 0));
    g.add(part(0.1, 0.1, d, fr, w / 2, wallH + roofH, 0));

    addDoor(g, { x: 0, z: zF, glass: true, group: 6 });

    g.userData = { kind: 'greenhouse', footprint: { w, d }, height: wallH + roofH };
    return g;
  }

  /** 棚屋/工具房：木墙 + 单坡顶 + 宽门 + 透明小窗（永不亮） */
  function buildShed(opts) {
    const r = U.rng(opts.seed);
    const w = opts.w || r.range(2.6, 3.4);
    const d = opts.d || r.range(2.4, 3.0);
    const wallH = opts.wallH || r.range(2.0, 2.4);
    const g = TOWN.group('bh_shed');
    const zF = d / 2;
    const wall = m(r.pick(['wooddark', 'timber', 'w_grey']));
    const roofM = m(r.pick(['r_slate', 'r_rust', 'r_copper']));

    const b = new T.Mesh(chamfer(w, wallH, d, 0.06), wall);
    b.position.y = wallH / 2; b.castShadow = true; b.receiveShadow = true;
    g.add(b);

    const rf = new T.Mesh(roof('shed', w, d, 0.35), roofM);
    rf.position.y = wallH; rf.castShadow = true; rf.receiveShadow = true;
    g.add(rf);
    const roofH = w * 0.35;

    addDoor(g, { x: 0, z: zF, w: 1.1, h: 1.9 });
    addWin(g, { x: 0, y: 1.1, w: 0.5, h: 0.5, group: 6, z: -d / 2, glassM: m('glass'), sill: false });

    g.userData = { kind: 'shed', footprint: { w, d }, height: wallH + roofH };
    return g;
  }

  /** 船屋：木柱 + 后墙 + 正面拱形船坞（archWall）+ 单坡木顶 */
  function buildBoathouse(opts) {
    const r = U.rng(opts.seed);
    const w = opts.w || r.range(3.6, 4.4);
    const d = opts.d || r.range(3.4, 4.2);
    const wallH = opts.wallH || r.range(2.6, 3.0);
    const g = TOWN.group('bh_boathouse');
    const zF = d / 2;
    const wall = m('wooddark');
    const roofM = m('r_rust');

    g.add(part(0.3, wallH, 0.3, wall, -w / 2 + 0.2, wallH / 2, 0, true));
    g.add(part(0.3, wallH, 0.3, wall, w / 2 - 0.2, wallH / 2, 0, true));
    const back = new T.Mesh(chamfer(w, wallH, 0.25, 0.05), wall);
    back.position.set(0, wallH / 2, -d / 2 + 0.1);
    back.castShadow = true; back.receiveShadow = true;
    g.add(back);

    const arch = new T.Mesh(Geo.archWall(w, wallH, 0.3, w * 0.34), m('iron'));
    arch.position.z = zF - 0.15;
    arch.castShadow = true; arch.receiveShadow = true;
    g.add(arch);
    g.add(part(w * 0.8, 0.12, d * 0.5, m('timber'), 0, 0.4, -d * 0.1));
    g.add(part(w * 0.9, 0.14, 0.14, m('timber'), 0, wallH - 0.2, zF - 0.1));

    const rf = new T.Mesh(roof('shed', w, d, 0.34), roofM);
    rf.position.set(0, wallH, 0);
    rf.rotation.y = Math.PI / 2;
    rf.castShadow = true; rf.receiveShadow = true;
    g.add(rf);
    const roofH = d * 0.34;

    g.userData = { kind: 'boathouse', footprint: { w, d }, height: wallH + roofH };
    return g;
  }

  /** 塔楼民居：收分塔身（taperBox）+ 锥顶 + 每层错峰小窗 */
  function buildTowerHouse(opts) {
    const r = U.rng(opts.seed);
    const w = opts.w || r.range(2.8, 3.4);
    const d = opts.d || r.range(2.8, 3.4);
    const wallH = opts.wallH || r.range(6.5, 8.0);
    const wall = m(r.pick(['w_ochre', 'w_cream', 'w_grey']));
    const roofM = m(r.pick(['r_slate', 'r_blue', 'r_teal', 'r_copper']));
    const g = TOWN.group('bh_tower_house');
    const zF = d / 2;
    const wb = (opts.seed | 0) % 6 + 1;

    const b = new T.Mesh(taper(w, wallH, d, 0.82), wall);
    b.position.y = wallH / 2; b.castShadow = true; b.receiveShadow = true;
    g.add(b);

    const coneH = w * 0.9;
    const rf = new T.Mesh(roof('cone', w, w, coneH), roofM);
    rf.position.y = wallH; rf.castShadow = true; rf.receiveShadow = true;
    g.add(rf);

    g.add(part(w + 0.12, 0.6, d + 0.12, m('stone'), 0, 0.3, 0));

    const stories = Math.max(2, Math.round(wallH / 2.1));
    for (let s = 0; s < stories; s++) {
      const y = 1.2 + s * 2.1;
      const gb = (wb + s) % 6 + 1;
      addWin(g, { x: w * 0.18, y, w: 0.6, h: 0.8, group: gb, z: zF });
      addWin(g, { x: -w * 0.18, y, w: 0.6, h: 0.8, group: (gb + 1) % 8, z: -zF, sill: false });
    }
    addWin(g, { x: 0, y: wallH - 1.2, w: 0.45, h: 0.5, group: 6, z: zF });

    addDoor(g, { x: -w * 0.2, z: zF });

    g.userData = { kind: 'tower_house', footprint: { w, d }, height: wallH + coneH };
    return g;
  }

  /* ------------------------------------------------------------
     catalogue + 公共入口
     ------------------------------------------------------------ */
  const CATALOGUE = {
    cottage: buildCottage,
    townhouse: buildTownhouse,
    rowterrace: buildRowTerrace,
    villa: buildVilla,
    apartment: buildApartment,
    cafe: buildCafe,
    hotel: buildHotel,
    greenhouse: buildGreenhouse,
    shed: buildShed,
    boathouse: buildBoathouse,
    tower_house: buildTowerHouse,
  };
  BH.catalogue = CATALOGUE;

  BH.group = function (kind, opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const fn = CATALOGUE[String(kind || 'cottage').toLowerCase()] || CATALOGUE.cottage;
    builtCount++;
    return fn(opts);
  };

  /* ------------------------------------------------------------
     demo —— 一排演示（QA / 离屏渲染），每栋不同 seed，贴地放置
     ------------------------------------------------------------ */
  function buildDemo(root, opts) {
    const order = opts.order || KINDS.slice();
    const r = U.rng(opts.seed !== undefined ? opts.seed : 20250819);
    let cx = 0;
    for (let i = 0; i < order.length; i++) {
      const grp = BH.group(order[i], { seed: r.int(1, 1e9) });
      const f = grp.userData.footprint;
      grp.position.set(cx + f.w / 2, groundY(cx + f.w / 2, 0), 0);
      grp.rotation.y = r.range(-0.1, 0.1);
      root.add(grp);
      cx += f.w + 1.4;
    }
    return root;
  }

  BH.demo = function (scene, opts) {
    const root = TOWN.group('bh_demo');
    buildDemo(root, opts || {});
    if (scene) scene.add(root);
    return root;
  };

  BH.build = function (scene, opts) {
    opts = opts || {};
    const root = BH.root = TOWN.group('buildings_home');
    if (scene) scene.add(root);
    if (opts.demo !== false) buildDemo(root, opts);
    return root;
  };

  BH.stats = function () {
    return {
      kinds: KINDS.slice(),
      materials: usedMats.size,
      built: builtCount,
      rootChildren: BH.root ? BH.root.children.length : 0,
    };
  };

  console.log('[TOWN] buildings_home ready · ' + KINDS.length + ' kinds · ' + usedMats.size + ' mats');
})(window);
/* =============================================================
   探针报告 · buildings_home.js（无头验证：node + 真 three r152 via vm）
   -------------------------------------------------------------
   导出 API：
     TOWN.BuildingsHome.group(kind, opts)   -> THREE.Group   单个资产工厂
     TOWN.BuildingsHome.catalogue           -> { kind: fn }  工厂表（11 类）
     TOWN.BuildingsHome.kinds                -> 类型清单
     TOWN.BuildingsHome.demo(scene[, opts])  -> Group         一排演示
     TOWN.BuildingsHome.build(scene[, opts]) -> Group         demo + root
     TOWN.BuildingsHome.stats()              -> 统计
   依赖（只读共享状态）：TOWN.U / TOWN.Geo / TOWN.Mat / TOWN.Palette /
     （可选）TOWN.Island.sample（demo 贴地）。
   -------------------------------------------------------------
   预算实测（11 类 × 5 种子累计）：
     模块私有材质  19~20（home_*：8 墙 + 7 屋顶 + 7 构造）<= 24
     窗材质        Mat.window 共享注册表（warm 8 组 + cool 1 组，计入全局）
     tris          累计 ≈ 15333（单栋 120~640；demo 一排 ≈ 900~1200）
     粒子          0（静态建筑；无 Ticker / 无真光源 / 无 GLSL）
   -------------------------------------------------------------
   断言结果（13/13 通过）：
     0 NaN         全 kind × 5 种子 position 有限
     绕序 0 反     闭合体 389 个符号体积全部 > 0；开放壳（gable/shed/
                   cone/railing 为 geo.js 共享屋顶工具）的双面配对面 /
                   锥底单三角为"构造内面"白名单（契约 §6）
     userData      { footprint, height, kind } 11 类全部齐全
     minY >= -0.01 全部落地
     确定性         同 (kind, seed) 逐位一致（全 mesh 变换快照比对）
     夜灯错峰       cafe 橱窗 = group 0（on 0.10 最早亮）；温室 cool 玻璃
                   = group 6（永不亮）；民居主窗 group 1..7 按 seed 错峰；
                   夜间模拟 group0 emissive=1.35 / group6 =0
     反立方体       主体 chamfer/taper（自建 45° 倒角）；屋顶 gable/hip/
                   shed/cone；裸 box 仅窗台/楣/百叶/窗棂/门槛/女儿墙/
                   框架/招牌等细件
   -------------------------------------------------------------
   基础设施 bug 发现（影响本模块，已模块内规避）：
   · geo.js chamferBox：顶面完全缺失（top tris=0），底面一半三角形反向；
   · geo.js taperBox：符号体积为负（侧面整体反绕）；
   · geo.js coneRoof / prism：n 边形顶/底面被 fromQuads 截断成单三角形，
     底面基本开放。
   → 本模块自建 chamfer / taper（fromQuads + 三角扇，绕序经符号体积 + 面
     朝外双重验证，0 反）。
   -------------------------------------------------------------
   自测命令与结果：
     node --check js/world/buildings_home.js  -> 通过（语法）
     无头脚本（vm + 真 three r152 + core + geo）-> 13/13 断言通过
   -------------------------------------------------------------
   与契约不一致项（显式声明）：
   · demo 行有 Island 时贴地形（y=sample），无 Island 时 y=0（无头稳定）；
     正式放置以 layout 脚印逻辑为准。
   · 窗/门/构造细件使用 box，属 CONTRACT §2 细件豁免。
   · gable/shed/cone/railing 为 geo.js 共享工具，其双面配对面与锥底单
     三角属构造内面白名单，非本模块反绕。
   ============================================================= */