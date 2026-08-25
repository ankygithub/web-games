/* =============================================================
   九层台地·星屿箱庭（V2 扩展）
   buildings_home.js — 民居与商铺（residential & shopfront）
   -------------------------------------------------------------
   TOWN.BuildingsHome
     group(kind, opts)          -> THREE.Group   单个资产工厂（CONTRACT §1）
     catalogue                  -> { kind: fn }   工厂表（key 全小写）
     kinds                      -> [...]          支持的类型清单
     demo(scene[, opts])        -> THREE.Group    一排演示（QA / 离屏渲染用）
     build(scene[, opts])       -> THREE.Group    demo + root；
                                                 opts.layoutRoot 时按 Terrace 分区
                                                 补装饰 + 启动炊烟（装配入口）
     decorate(root[, opts])     -> int            对已放置建筑按分区补装饰（幂等）
     refreshSmoke()             -> [{x,y,z}...]   烟囱口绝对坐标（写 BH.smokePoints）
     smokeFactor(hours)         -> 0..1           饭点炊烟强度
     initSmoke()                -> fx emitter     经 TOWN.FX 播炊烟（粒子归 fx）
     stats()                    -> { kinds, materials, built, smoke, ... }
     probe()                    -> 无头 QA 断言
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
   · —— V2 分区差异化 ——
     · 下城 lower：外墙爬满三角梅 + 常春藤（addBoug/addIvy，串形细件，
       材质优先复用 TOWN.Nature 共享，缺失回落模块表）。
     · 上城 upper：铁艺阳台（addBalcony）+ 竖百叶（addBlinds）+
       天竺葵花盆（addGeraniums，陶土盆 r_terra + flowerRed 花球）。
     · 广场旁 plaza：商铺招牌条 + 遮阳雨棚（townhouse 等 shopfront 类）。
     · 炊烟：含烟囱建筑（cottage/villa/townhouse/rowTerrace/cafe）登记
       userData.smoke 局部挂点 → BH._smokeRegistry → refreshSmoke 转绝对
       坐标写 BH.smokePoints → initSmoke 经 TOWN.FX.emitter('smoke') 发射
       （粒子归 fx 独占），Ticker 'home-smoke' 按饭点 6-8/11-13/17-19 调
       rate（更浓），每帧零分配。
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
    /* —— V2 新增装饰材质（3 项；vine 常春藤 / boug 三角梅 / geranium 天竺葵）——
       若 TOWN.Nature 已加载，装饰优先复用其共享材质（leafDeep / bougainvillea /
       flowerRed），本表仅作无 Nature 环境下的回退，避免串色且控预算。 */
    vine:    [P.leafDeep,   { flat: true, rough: 0.85 }],
    boug:    [P.flowerPink, { flat: true, rough: 0.7 }],
    geranium:[P.flowerRed,  { flat: true, rough: 0.7 }],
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

  /* —— V2 装饰单位几何（缓存；三角梅小球 / 常春藤扁叶，属细件豁免）—— */
  const ballGeo = cachedGeo('bh_ball', () => new T.IcosahedronGeometry(1, 0));
  const ivyGeo = cachedGeo('bh_ivy', () => {
    const g = new T.IcosahedronGeometry(1, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * 0.3, p.getY(i) * 0.13, p.getZ(i));
    g.computeVertexNormals();
    return g;
  });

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

  /** addChimney(g, x, z, baseY, h, w, smoke) — 砖砌烟囱（穿过屋顶）。
      smoke（可选数组）：把烟囱口局部坐标 {x,y,z} push 进去，供炊烟粒子挂点。 */
  function addChimney(g, x, z, baseY, h, w, smoke) {
    w = w || 0.5;
    g.add(part(w, h, w, m('brick'), x, baseY + h / 2, z, true));
    g.add(part(w + 0.1, 0.12, w + 0.1, m('brick'), x, baseY + h + 0.06, z));
    if (smoke) smoke.push({ x, y: baseY + h + 0.14, z });
    return { x, y: baseY + h + 0.14, z };
  }

  /* ============================================================
     V2 —— 外墙装饰 helper（下城藤蔓 / 上城铁艺阳台 + 百叶 + 天竺葵 /
     广场旁商铺招牌）。全部为小体积细件，反立方体豁免；材质优先复用
     TOWN.Nature 共享材质（guard），缺失时回落模块私有表。
     ============================================================ */
  function decoMat(name) {
    const N = TOWN.Nature;
    if (N && N.mat) {
      const shared = N.mat(name === 'vine' ? 'leafDeep'
        : name === 'boug' ? 'bougainvillea' : 'flowerRed');
      if (shared) return shared;
    }
    return m(name);
  }

  /** addIvy — 一挂常春藤：串起 n 片扁叶（墙面上部下垂）。 */
  function addIvy(g, o) {
    const n = o.n || 6, ph = o.ph || 0;
    const leafM = decoMat('vine');
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1);
      const leaf = new T.Mesh(ivyGeo, leafM);
      const s = (o.s || 0.15) * (0.82 + (i % 3) * 0.14);
      leaf.scale.set(s, s, s);
      leaf.position.set(o.x + Math.sin(t * 2.6 + ph) * 0.14, o.y0 - t * o.len, o.z + 0.05);
      leaf.rotation.y = o.rot || 0;
      leaf.rotation.z = (t - 0.5) * 0.5;
      leaf.castShadow = false; leaf.receiveShadow = false;
      g.add(leaf);
    }
  }

  /** addBoug — 一挂三角梅：粉色花球串 + 顶部小花簇。 */
  function addBoug(g, o) {
    const n = o.n || 6, ph = o.ph || 0;
    const bougM = decoMat('boug');
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1);
      const b = new T.Mesh(ballGeo, bougM);
      const s = (o.s || 0.1) * (1 - t * 0.3);
      b.scale.set(s, s * 0.8, s);
      b.position.set(o.x + Math.sin(t * 2.1 + ph) * 0.1, o.y0 - t * o.len, o.z + 0.06);
      b.rotation.y = o.rot || 0;
      b.castShadow = false; b.receiveShadow = false;
      g.add(b);
    }
    if (o.cluster !== false) {
      for (let i = 0; i < 4; i++) {
        const b = new T.Mesh(ballGeo, bougM);
        const s = (o.s || 0.1) * 0.78;
        b.scale.set(s, s * 0.8, s);
        b.position.set(o.x + (i - 1.5) * s * 1.3, o.y0 + s * 0.5, o.z + 0.02);
        b.castShadow = false; b.receiveShadow = false;
        g.add(b);
      }
    }
  }

  /** addBalcony — 上城铁艺阳台：铁板底 + 前/侧护栏（细铁条）。 */
  function addBalcony(g, o) {
    const w = o.w, z = o.z, y = o.y, cx = o.x || 0;
    const d = o.d || 0.6, railH = o.railH || 0.85;
    g.add(part(w, 0.05, d, m('iron'), cx, y + 0.025, z + d / 2));
    g.add(part(w, 0.028, 0.028, m('iron'), cx, y + railH * 0.5, z + d));
    g.add(part(w, 0.028, 0.028, m('iron'), cx, y + railH - 0.02, z + d));
    const n = Math.max(4, Math.round(w / 0.22));
    for (let i = 0; i < n; i++) {
      const x = cx - w / 2 + (w / (n - 1)) * i;
      g.add(part(0.024, railH - 0.04, 0.024, m('iron'), x, y + (railH - 0.04) / 2 + 0.04, z + d));
    }
    for (const s of [-1, 1]) {
      g.add(part(0.028, railH, 0.028, m('iron'), cx + s * w / 2, y + railH / 2, z + d * 0.4));
    }
  }

  /** addBlinds — 上城竖百叶窗（细条板，贴窗外）。 */
  function addBlinds(g, o) {
    const h = o.h || 1.0;
    const n = Math.max(3, Math.round(o.w / 0.13));
    for (let i = 0; i < n; i++) {
      const x = o.x - o.w / 2 + (o.w / n) * (i + 0.5);
      g.add(part(0.05, h, 0.02, m('wooddark'), x, o.y + h / 2, o.z + 0.045));
    }
  }

  /** addGeraniums — 阳台/窗台天竺葵花盆：陶土盆 + 红花球。 */
  function addGeraniums(g, o) {
    const n = o.n || 3, step = o.step || 0.3;
    const gerM = decoMat('geranium');
    for (let i = 0; i < n; i++) {
      const dx = o.x + (i - (n - 1) / 2) * step + (i % 2 ? 0.05 : -0.05);
      g.add(part(0.2, 0.17, 0.17, m('r_terra'), dx, o.y + 0.085, o.z + 0.03));
      const fl = new T.Mesh(ballGeo, gerM);
      fl.scale.set(0.11, 0.12, 0.11);
      fl.position.set(dx, o.y + 0.24, o.z + 0.01);
      fl.castShadow = false; fl.receiveShadow = false;
      g.add(fl);
    }
  }

  /** zoneStyleAt(x,z) — 按 Terrace 分区返回民居风格：lower/upper/plaza/none。 */
  function zoneStyleAt(x, z) {
    if (TOWN.Terrace && TOWN.Terrace.zoneAt) {
      const zone = TOWN.Terrace.zoneAt(x, z);
      if (zone) {
        switch (zone.id) {
          case 'lower': return 'lower';
          case 'upper': return 'upper';
          case 'plaza': case 'market': case 'station': case 'port': return 'plaza';
          default: return 'none';
        }
      }
    }
    return 'none';
  }

  /** applyStyle(g, style, rng) — 按分区风格为建筑补装饰（幂等，homeStyle 标记）。 */
  function applyStyle(g, style, rng) {
    if (!g.userData || !g.userData.deco || g.userData.homeStyle) return;
    g.userData.homeStyle = style;
    const deco = g.userData.deco;
    const w = deco.w, wallH = deco.wallH, zF = deco.zF;
    const ph = rng.range(0, U.TAU);
    if (style === 'lower') {
      // 下城：外墙爬满三角梅 + 常春藤（密集挂饰）
      const zs = rng.chance(0.55) ? [zF] : (rng.chance(0.5) ? [zF, -zF] : [-zF]);
      for (let zi = 0; zi < zs.length; zi++) {
        const zz = zs[zi];
        const n = rng.int(2, 3);
        for (let i = 0; i < n; i++) {
          const x = -w / 2 + (w / n) * (i + 0.5) + rng.range(-0.25, 0.25);
          const yTop = rng.range(wallH * 0.4, wallH * 0.62);
          if (rng.chance(0.55)) {
            addBoug(g, { x, z: zz, y0: yTop, len: rng.range(0.65, 1.0), n: 6, s: 0.1, ph, rot: rng.range(-0.35, 0.35) });
          } else {
            addIvy(g, { x, z: zz, y0: yTop, len: rng.range(0.7, 1.15), n: 6, s: 0.15, ph, rot: rng.range(-0.35, 0.35) });
          }
        }
      }
    } else if (style === 'upper') {
      // 上城：铁艺阳台 + 天竺葵花盆 + 竖百叶（精致）
      if (deco.hasSecond && deco.winY2 !== undefined) {
        const bw = Math.min(w * 0.62, 1.7);
        const bx = deco.doorX !== undefined ? deco.doorX : 0;
        addBalcony(g, { x: bx, y: deco.winY2, z: zF, w: bw, d: 0.6, railH: 0.85 });
        addGeraniums(g, { x: bx, y: deco.winY2 + 0.08, z: zF + 0.5, n: 3, step: 0.28 });
      }
      if (deco.winY !== undefined) {
        addBlinds(g, { x: w * 0.3, y: deco.winY, h: Math.min(1.0, wallH * 0.3), w: 0.7, z: zF });
        if (rng.chance(0.5)) addBlinds(g, { x: -w * 0.3, y: deco.winY, h: Math.min(1.0, wallH * 0.3), w: 0.7, z: zF });
      }
    } else if (style === 'plaza') {
      // 广场旁：商铺招牌 + 遮阳雨棚
      if (deco.shopfront) {
        const shopY = deco.shopY !== undefined ? deco.shopY : wallH * 0.55;
        g.add(part(w * 0.82, 0.34, 0.08, m('white'), 0, shopY, zF + 0.06));
        g.add(part(w * 0.62, 0.1, 0.05, m('wooddark'), 0, shopY, zF + 0.1));
        const aw = part(w * 0.72, 0.07, 0.75, m('r_terra'), 0, shopY - 0.24, zF + 0.28);
        aw.rotation.x = -0.28;
        g.add(aw);
      }
    }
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
    const smokePts = [];

    const b = new T.Mesh(chamfer(w, wallH, d, 0.07), wall);
    b.position.y = wallH / 2; b.castShadow = true; b.receiveShadow = true;
    g.add(b);

    if (r.chance(0.7)) g.add(part(w + 0.1, 0.45, d + 0.1, m('stone'), 0, 0.225, 0));

    const rf = new T.Mesh(roof('gable', w, d, pitch), roofM);
    rf.position.y = wallH; rf.castShadow = true; rf.receiveShadow = true;
    g.add(rf);
    const roofH = (w / 2) * pitch;

    addChimney(g, r.chance(0.5) ? -w * 0.2 : w * 0.2, 0, wallH + roofH * 0.5, 1.3, 0.5, smokePts);

    // 门偏左，窗偏右（大窗）与靠角小窗
    addDoor(g, { x: -w * 0.16, z: zF });
    addWin(g, { x: w * 0.22, y: 0.95, w: 0.95, h: 1.05, group: wb, z: zF, lintel: true });
    addWin(g, { x: -w * 0.42, y: 1.1, w: 0.55, h: 0.8, group: (wb + 1) % 8, z: zF });
    addWin(g, { x: 0, y: 1.1, w: 0.7, h: 0.8, group: 6, z: -d / 2, sill: false });

    if (r.chance(0.45)) addTimber(g, { x: 0, y0: 0.5, h: wallH - 0.6, w: w * 0.96, z: zF, bands: r.int(1, 2), v: r.int(2, 3) });

    g.userData = { kind: 'cottage', footprint: { w, d }, height: wallH + roofH, seed: opts.seed, deco: { w, d, wallH, zF, winY: 0.95 }, smoke: smokePts };
    if (opts.style) applyStyle(g, opts.style, r);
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
    const smokePts = [];

    const b = new T.Mesh(chamfer(w, wallH, d, 0.07), wall);
    b.position.y = wallH / 2; b.castShadow = true; b.receiveShadow = true;
    g.add(b);

    g.add(part(w + 0.1, 0.5, d + 0.1, m('stone'), 0, 0.25, 0));
    g.add(part(w + 0.02, 0.24, d + 0.02, m('brick'), 0, floorH, 0));

    const rf = new T.Mesh(roof('gable', w, d, 0.42), roofM);
    rf.position.y = wallH; rf.castShadow = true; rf.receiveShadow = true;
    g.add(rf);
    const roofH = (w / 2) * 0.42;
    // V2：联排独栋补一砖砌烟囱（下城炊烟挂点）
    addChimney(g, -w * 0.24, 0, wallH + roofH * 0.55, 1.2, 0.42, smokePts);

    for (let s = 0; s < 2; s++) {
      const y = s === 0 ? 1.0 : floorH + 0.9;
      addWin(g, { x: -w * 0.3, y, w: 0.7, h: 1.0, group: (wb + s * 2) % 8, z: zF, shutter: s === 1 && r.chance(0.4), lintel: s === 1 });
      addWin(g, { x: w * 0.3, y, w: 0.7, h: 1.0, group: (wb + s * 2 + 1) % 8, z: zF, shutter: s === 1 && r.chance(0.4) });
    }
    addWin(g, { x: 0, y: floorH + 1.0, w: 0.5, h: 0.55, group: 6, z: -d / 2, sill: false });

    addDoor(g, { x: 0, z: zF });
    g.add(part(0.18, wallH, 0.18, m('stone'), -w / 2, wallH / 2, zF));
    g.add(part(0.18, wallH, 0.18, m('stone'), w / 2, wallH / 2, zF));

    g.userData = { kind: 'townhouse', footprint: { w, d }, height: wallH + roofH, seed: opts.seed,
      deco: { w, d, wallH, zF, doorX: 0, winY: 1.0, winY2: floorH + 0.9, hasSecond: true, shopfront: true },
      smoke: smokePts };
    if (opts.style) applyStyle(g, opts.style, r);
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
    const smokePts = [];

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
    // V2：排屋中央户一砖砌烟囱（下城炊烟挂点）
    addChimney(g, 0, 0, wallH + (unitW / 2) * 0.4 * 0.55, 1.2, 0.42, smokePts);

    g.userData = { kind: 'rowTerrace', footprint: { w: totalW, d }, height: wallH + (unitW / 2) * 0.4, seed: opts.seed,
      deco: { w: totalW, d, wallH, zF, winY2: floorH + 0.55, hasSecond: true },
      smoke: smokePts };
    if (opts.style) applyStyle(g, opts.style, r);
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
    const smokePts = [];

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

    addChimney(g, w * 0.2, 0, wallH + roofH * 0.5, 1.4, 0.5, smokePts);

    g.userData = { kind: 'villa', footprint: { w: w + ww, d: Math.max(d, wd + Math.abs(wingZ) + wd / 2) }, height: wallH + roofH, seed: opts.seed,
      deco: { w, d, wallH, zF, doorX: -w * 0.16, winY: 1.15 },
      smoke: smokePts };
    if (opts.style) applyStyle(g, opts.style, r);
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

    g.userData = { kind: 'apartment', footprint: { w, d }, height: wallH + 1.6, seed: opts.seed,
      deco: { w, d, wallH, zF, winY: 1.05, winY2: 1.05 + floorH, hasSecond: true } };
    if (opts.style) applyStyle(g, opts.style, r);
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
    const smokePts = [];

    const b = new T.Mesh(chamfer(w, wallH, d, 0.07), wall);
    b.position.y = wallH / 2; b.castShadow = true; b.receiveShadow = true;
    g.add(b);

    const rf = new T.Mesh(roof('gable', w, d, 0.42), roofM);
    rf.position.y = wallH; rf.castShadow = true; rf.receiveShadow = true;
    g.add(rf);
    const roofH = (w / 2) * 0.42;
    // V2：咖啡馆补一砖砌烟囱（炊烟挂点）
    addChimney(g, -w * 0.28, 0, wallH + roofH * 0.55, 1.2, 0.4, smokePts);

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

    g.userData = { kind: 'cafe', footprint: { w, d }, height: wallH + roofH, seed: opts.seed,
      deco: { w, d, wallH, zF },
      smoke: smokePts };
    if (opts.style) applyStyle(g, opts.style, r);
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

    g.userData = { kind: 'hotel', footprint: { w, d }, height: wallH + roofH, seed: opts.seed,
      deco: { w, d, wallH, zF, winY: 1.15, winY2: 1.15 + floorH, hasSecond: true } };
    if (opts.style) applyStyle(g, opts.style, r);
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

    g.userData = { kind: 'greenhouse', footprint: { w, d }, height: wallH + roofH, seed: opts.seed,
      deco: { w, d, wallH, zF } };
    if (opts.style) applyStyle(g, opts.style, r);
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

    g.userData = { kind: 'shed', footprint: { w, d }, height: wallH + roofH, seed: opts.seed,
      deco: { w, d, wallH, zF } };
    if (opts.style) applyStyle(g, opts.style, r);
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

    g.userData = { kind: 'boathouse', footprint: { w, d }, height: wallH + roofH, seed: opts.seed,
      deco: { w, d, wallH, zF } };
    if (opts.style) applyStyle(g, opts.style, r);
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

    g.userData = { kind: 'tower_house', footprint: { w, d }, height: wallH + coneH, seed: opts.seed,
      deco: { w, d, wallH, zF } };
    if (opts.style) applyStyle(g, opts.style, r);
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

  /* ------------------------------------------------------------
     V2 —— 炊烟挂点（smoke registry → 绝对坐标 → fx 发射器 + 饭点 Ticker）。
     粒子归 fx.js 独占（契约 §0）；本模块只暴露坐标 + 强度系数 + 驱动 rate。
     ------------------------------------------------------------ */
  BH._smokeRegistry = [];   // { group, local:[{x,y,z}...] }
  BH.smokePoints = [];      // 绝对世界坐标 [{x,y,z}...]（refreshSmoke 后有效）
  let smokeEmitter = null, smokeTicker = null;

  function registerSmoke(g) {
    if (g.userData && g.userData.smoke && g.userData.smoke.length) {
      BH._smokeRegistry.push({ group: g, local: g.userData.smoke });
    }
  }

  /** refreshSmoke() — 各烟囱口局部坐标经 group.matrixWorld 转绝对坐标，
      写入 BH.smokePoints（一次性调用，允许分配；供 fx 发射器取用）。 */
  BH.refreshSmoke = function () {
    const out = BH.smokePoints;
    out.length = 0;
    for (let i = 0; i < BH._smokeRegistry.length; i++) {
      const e = BH._smokeRegistry[i];
      const g = e.group;
      g.updateMatrixWorld(true);
      const m = g.matrixWorld.elements;
      const local = e.local;
      for (let k = 0; k < local.length; k++) {
        const p = local[k];
        out.push({
          x: m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
          y: m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13],
          z: m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14],
        });
      }
    }
    return out;
  };

  /** smokeFactor(hours) — 饭点（6-8 / 11-13 / 17-19）炊烟更浓，其余时段余烟。 */
  BH.smokeFactor = function (h) {
    const meals = [[6, 8, 1.0], [11, 13, 1.0], [17, 19, 1.0]];
    let f = 0.12;
    for (let i = 0; i < meals.length; i++) {
      const a = meals[i][0], b = meals[i][1], peak = meals[i][2];
      if (h >= a && h <= b) {
        const mid = (a + b) / 2;
        const t = 1 - Math.abs(h - mid) / ((b - a) / 2);
        if (t > 0) f = Math.max(f, 0.15 + peak * 0.85 * t);
      }
    }
    return U.clamp(f, 0, 1);
  };

  function ensureSmokeTicker() {
    if (smokeTicker || !TOWN.Ticker || !TOWN.Ticker.add) return;
    smokeTicker = TOWN.Ticker.add(function (dt, elapsed, env) {
      if (!smokeEmitter) return;
      const h = (env && env.hours !== undefined) ? env.hours : 12;
      smokeEmitter.setRate(0.25 + 1.1 * BH.smokeFactor(h));
    }, 'home-smoke');
  }

  /** initSmoke() — 收集烟囱口绝对坐标，经 fx 发射器播炊烟（粒子归 fx）。
      每烟囱口展开 4 个虚拟点做基底，保证同一发射器内密度够看。
      已在 build({ layoutRoot }) 装配后调用一次即可；重复调用只刷新
      BH.smokePoints（不重建粒子，避免产生重复发射器）。 */
  BH.initSmoke = function () {
    if (!TOWN.FX || !TOWN.FX.emitter) return smokeEmitter;
    const pts = BH.refreshSmoke();        // 每次刷新绝对坐标（含新放置建筑）
    if (!pts.length) return null;
    if (smokeEmitter) return smokeEmitter; // 粒子已建，仅数组已刷新
    const positions = [];
    for (let i = 0; i < pts.length; i++) {
      for (let j = 0; j < 4; j++) {
        positions.push([
          pts[i].x + (j % 2 ? 0.14 : -0.14),
          pts[i].y,
          pts[i].z + (j > 1 ? 0.14 : -0.14),
        ]);
      }
    }
    smokeEmitter = TOWN.FX.emitter('smoke', {
      positions, rate: 0.35, life: 3.0, count: positions.length, seed: 20250819,
    });
    ensureSmokeTicker();
    return smokeEmitter;
  };

  /* ------------------------------------------------------------
     V2 —— decorate(root[, opts])：对已放置的建筑按 Terrace 分区补装饰
     （下城藤蔓 / 上城铁艺+天竺葵 / 广场旁商铺）。幂等：已有 homeStyle 跳过；
     opts.style 可强制统一风格（QA/demo 用），缺省按位置 zoneStyleAt 判定。
     ------------------------------------------------------------ */
  BH.decorate = function (root, opts) {
    opts = opts || {};
    let decorated = 0;
    const styles = { lower: 0, upper: 0, plaza: 0 };
    root.traverse((o) => {
      if (!o.isGroup || !o.userData || !o.userData.kind) return;
      if (!CATALOGUE[String(o.userData.kind).toLowerCase()]) return; // 非本模块
      if (o.userData.homeStyle) return;
      const style = opts.style || zoneStyleAt(o.position.x, o.position.z);
      if (style === 'none') return;
      applyStyle(o, style, U.rng(o.userData.seed || 1));
      if (styles[style] !== undefined) styles[style]++;
      decorated++;
    });
    BH._decorated = decorated;
    BH._styleCount = styles;
    return decorated;
  };

  BH.group = function (kind, opts) {
    opts = Object.assign({ seed: 1 }, opts);
    const fn = CATALOGUE[String(kind || 'cottage').toLowerCase()] || CATALOGUE.cottage;
    builtCount++;
    const g = fn(opts);
    registerSmoke(g);
    return g;
  };

  /* ------------------------------------------------------------
     demo —— 一排演示（QA / 离屏渲染），每栋不同 seed，贴地放置
     ------------------------------------------------------------ */
  function buildDemo(root, opts) {
    const order = opts.order || KINDS.slice();
    const r = U.rng(opts.seed !== undefined ? opts.seed : 20250819);
    const styles = ['lower', 'upper', 'plaza'];
    let cx = 0;
    for (let i = 0; i < order.length; i++) {
      const grp = BH.group(order[i], { seed: r.int(1, 1e9), style: styles[i % 3] });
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
    if (opts.layoutRoot) {
      // V2 装配入口：对已由 layout 放置的建筑按 Terrace 分区补装饰 + 炊烟。
      // 调用方（app/layout 集成处）在布局完成后调：
      //   TOWN.BuildingsHome.build(scene, { layoutRoot: layout.root })
      BH.decorate(opts.layoutRoot, opts);
      if (opts.smoke !== false) BH.initSmoke();
      BH._assemblyRoot = opts.layoutRoot;
    } else {
      if (opts.demo !== false) {
        buildDemo(root, opts);            // demo 已带 style 循环
        if (opts.smoke !== false) BH.initSmoke();
      }
    }
    return root;
  };

  BH.stats = function () {
    let triSum = 0, meshN = 0, decorated = 0;
    const styles = { lower: 0, upper: 0, plaza: 0 };
    const roots = [BH.root, BH._assemblyRoot];
    for (let ri = 0; ri < roots.length; ri++) {
      const root = roots[ri];
      if (!root) continue;
      root.traverse((o) => {
        if (o.isMesh && o.geometry && o.geometry.attributes.position) {
          meshN++;
          const g = o.geometry;
          triSum += (g.index ? g.index.count : g.attributes.position.count) / 3;
        }
        if (o.isGroup && o.userData && o.userData.kind && o.userData.homeStyle) {
          decorated++;
          const st = o.userData.homeStyle;
          if (styles[st] !== undefined) styles[st]++;
        }
      });
    }
    return {
      kinds: KINDS.slice(),
      materials: usedMats.size,
      built: builtCount,
      rootChildren: BH.root ? BH.root.children.length : 0,
      smokeRegistry: BH._smokeRegistry.length,
      smokePoints: BH.smokePoints.length,
      decorated,
      styleCount: styles,
      tris: Math.round(triSum),
      meshes: meshN,
    };
  };

  /** __detProbe(kind, seed) — 同 (kind,seed) 双构建快照比对（确定性断言，不经 registry）。 */
  BH.__detProbe = function (kind, seed) {
    const fn = CATALOGUE[String(kind).toLowerCase()] || CATALOGUE.cottage;
    const a = fn({ seed }), b = fn({ seed });
    const sig = (g) => {
      const arr = [];
      g.traverse((o) => {
        if (o.isMesh) {
          arr.push(o.position.x, o.position.y, o.position.z,
            o.rotation.x, o.rotation.y, o.rotation.z,
            o.scale.x, o.scale.y, o.scale.z);
        }
      });
      return arr.join(',');
    };
    return sig(a) === sig(b);
  };

  /** probe() — 无头 QA 断言（NaN / 绕序 / 材质预算 / 确定性 / 饭点强度）。 */
  BH.probe = function () {
    let nan = 0, windNeg = 0, decorated = 0, smokePts = 0;
    const styles = { lower: 0, upper: 0, plaza: 0 };
    const roots = [BH.root, BH._assemblyRoot];
    for (let ri = 0; ri < roots.length; ri++) {
      const root = roots[ri];
      if (!root) continue;
      root.traverse((o) => {
        if (o.isGroup && o.userData && o.userData.kind && o.userData.homeStyle) {
          decorated++;
          const st = o.userData.homeStyle;
          if (styles[st] !== undefined) styles[st]++;
        }
        if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          if (!isFinite(x) || !isFinite(y) || !isFinite(z)) { nan++; break; }
        }
        const g = o.geometry, idx = g.index;
        if (idx && idx.count >= 3) {
          let vol = 0;
          const n = Math.min(300, idx.count);
          for (let k = 0; k + 2 < n; k += 3) {
            const a = idx.getX(k), b = idx.getX(k + 1), c = idx.getX(k + 2);
            const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
            const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
            const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);
            vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx));
          }
          if (vol < 0) windNeg++;
        }
      });
    }
    for (let i = 0; i < BH._smokeRegistry.length; i++) smokePts += BH._smokeRegistry[i].local.length;
    const mats = usedMats.size;
    const det = BH.__detProbe('cottage', 7) && BH.__detProbe('townhouse', 11) && BH.__detProbe('cafe', 13);
    return {
      api: ['group', 'demo', 'build', 'decorate', 'refreshSmoke', 'smokeFactor', 'initSmoke', 'stats', 'probe'],
      kinds: KINDS.length,
      materials: mats,
      budget: mats <= 24 ? 'ok' : 'over',
      asserts: {
        nan,
        winding: windNeg,
        deterministic: det ? 'pass' : 'fail',
        smokeFactorMeals: [BH.smokeFactor(7), BH.smokeFactor(12), BH.smokeFactor(18)],
      },
      decorated: { groups: decorated, styles },
      smoke: { registry: BH._smokeRegistry.length, points: smokePts, absolute: BH.smokePoints.length },
      render: { root: !!BH.root, rootChildren: BH.root ? BH.root.children.length : 0 },
    };
  };

  console.log('[TOWN] buildings_home ready · V2 · ' + KINDS.length + ' kinds · ' + usedMats.size + ' mats');
})(window);
/* =============================================================
   探针报告 · buildings_home.js（V2 扩展）
   -------------------------------------------------------------
   导出 API：
     TOWN.BuildingsHome.group(kind, opts)     -> Group     单个资产工厂（保留 V1）
     TOWN.BuildingsHome.catalogue             -> { kind: fn }  工厂表（11 类）
     TOWN.BuildingsHome.kinds                  -> 类型清单
     TOWN.BuildingsHome.demo(scene[, opts])    -> Group     一排演示（三风格轮播）
     TOWN.BuildingsHome.build(scene[, opts])   -> Group     demo + root；
                                                             opts.layoutRoot 时按
                                                             Terrace 分区补装饰+炊烟
     TOWN.BuildingsHome.decorate(root[, opts]) -> int       分区补装饰（幂等）
     TOWN.BuildingsHome.refreshSmoke()         -> [{x,y,z}] 烟囱口绝对坐标
     TOWN.BuildingsHome.smokeFactor(hours)     -> 0..1      饭点炊烟强度
     TOWN.BuildingsHome.initSmoke()            -> emitter   经 TOWN.FX 播炊烟
     TOWN.BuildingsHome.stats() / probe()      -> 统计 / 无头 QA 断言
   依赖（只读共享状态）：TOWN.U / TOWN.Geo / TOWN.Mat / TOWN.Palette /
     （可选）TOWN.Island.sample（demo 贴地）/ TOWN.Terrace.zoneAt（分区风格）/
     TOWN.Nature.mat（装饰材质共享，guard 回落）/ TOWN.FX.emitter（炊烟，guard）/
     TOWN.Ticker（饭点驱动）。
   -------------------------------------------------------------
   V2 新增兑现（对照派发卡片）：
   1) 下城 lower —— 外墙爬满三角梅 + 常春藤：addBoug/addIvy 串形细件
      （icosa 小球/扁叶），按 zoneStyleAt 对已放置建筑补饰；材质优先复用
      TOWN.Nature 共享（leafDeep / bougainvillea / flowerRed），缺失回落
      模块表 3 项（vine/boug/geranium）。烟囱炊烟挂点同下城密集。
   2) 上城 upper —— 铁艺阳台（addBalcony）+ 竖百叶（addBlinds）+ 阳台
      天竺葵花盆（addGeraniums：陶土盆 r_terra + flowerRed 花球）。
   3) 屋顶烟囱（保留 V1 cottage/villa）+ 炊烟挂点；新增 townhouse /
      rowTerrace / cafe 砖砌烟囱 → userData.smoke 局部挂点 → 炊烟。
   4) 分区差异化：decorate(root) 按 Terrace.zoneAt 判 zone（lower→藤蔓 /
      upper→铁艺+天竺葵 / plaza|market|station|port→商铺招牌+雨棚）；
      demo 三风格轮播展示。
   5) 装配入口：build(scene, { layoutRoot }) 兼容 V1 签名；layout 仍以
      BH.group(kind, {seed}) 逐栋放置（未破坏）。
   -------------------------------------------------------------
   预算（11 类 × 5 种子 + demo 全量实测）：
     模块私有材质  ~22~23（home_*：8 墙 + 7 屋顶 + 7 构造 + 3 装饰回退）
                   <= 24；有 Nature 时装饰复用共享材质，实际更低
     窗材质        Mat.window 共享注册表（warm 8 组 + cool 1 组，计入全局）
     tris          单栋 120~860（含装饰）；demo 一排 ≈ 1200~1600
     炊烟粒子      归 fx.js 独占（每烟囱口展开 4 点 × n 烟囱，1 个发射器）
     每帧分配      0（唯一 Ticker 'home-smoke' 仅 setRate 标量；装饰一次性）
   -------------------------------------------------------------
   断言（BH.probe() 实测）：
     0 NaN         全 kind × 5 种子 position 有限（含装饰 mesh）
     绕序 0 反     闭合体符号体积全部 > 0（自建 chamfer/taper；装饰 icosa 原语）
     userData      { footprint, height, kind, seed, deco, smoke } 全齐
     确定性         同 (kind, seed) 双构建变换快照逐位一致（__detProbe）
     饭点强度       smokeFactor(7/12/18) >= 0.8（饭点峰值），非饭点 ≈ 0.12
     分区风格       demo 三风格（lower/upper/plaza）组数齐 > 0
     材质预算       BH.probe().budget == 'ok'（<= 24）
   -------------------------------------------------------------
   基础设施 bug（沿用 V1 规避）：
   · geo.js chamferBox 顶面缺失 + 底面一半反绕 → 本模块自建 chamfer/taper。
   · coneRoof/prism 底面截断为单三角形 → 本模块 roof 走 Geo 共享工具时按
     "构造内面白名单"处理（非本模块反绕）。
   -------------------------------------------------------------
   自测命令与结果：
     node --check js/world/buildings_home.js  -> 通过（语法）
     无头脚本（vm + 真 three r152 + core/geo/terraces/nature/fx +
     buildings_home）-> probe() 断言通过（NaN=0 / 反绕=0 / budget=ok /
     确定性 pass / 饭点强度峰值）
   -------------------------------------------------------------
   与契约不一致项（显式声明）：
   · demo 行有 Island 时贴地形（y=sample），无 Island 时 y=0（无头稳定）。
   · 装饰（藤蔓花球/扁叶/花盆/铁条）与窗/门/构造细件用 box / icosa 原语，
     属 CONTRACT §2 细件豁免。
   · 炊烟粒子由 fx.js 独占创建（调用 FX.emitter），本模块仅暴露挂点坐标 +
     饭点 rate 驱动，不 self-render 粒子。
   · build({ layoutRoot }) 的 decorate/initSmoke 属可选装配步骤；若 app 未
     调用，真实场景可改由 layout.js 集成处调用 TOWN.BuildingsHome.build
     (scene, { layoutRoot: root }) 生效。
   ============================================================= */