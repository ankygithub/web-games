/* =============================================================
   nature.js - vegetation & rocks (trees/bushes/grass/flowers/rocks/vines)
   Anti-cube: lathe trunks + noise-displaced icosahedron crowns (CONTRACT s2).
   Shared unit-geometry cache; variants only change transform/material,
   so clones are fast and materials stay shared (low draw calls).
   Deterministic: every random number comes from U.rng(seed).
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const Geo = TOWN.Geo;
  const Mat = TOWN.Mat;
  const P = TOWN.Palette;

  const Nature = TOWN.Nature = {};

  /* ------------------------------------------------------------
     shared caches & counters
     ------------------------------------------------------------ */
  const geoCache = new Map();
  const MATS = {};
  const usedMats = new Set();
  let builtGroups = 0;
  let swayTicker = null;
  const swayList = [];

  const KINDS = ['tree', 'pine', 'cypress', 'birch', 'cherry', 'autumn',
    'olive', 'fruit', 'bush', 'grass', 'flower', 'rock', 'vine'];
  Nature.kinds = KINDS.slice();
  Nature.lod = 1;

  /* ------------------------------------------------------------
     materials (<=24, all through Mat.std registry, prefix nat_)
     ------------------------------------------------------------ */
  function buildMat(name) {
    const FLAT = { flat: true, rough: 0.85 };
    const table = {
      bark:        ['nat_bark',        P.bark,        FLAT],
      barkLight:   ['nat_barkLight',   P.barkLight,   FLAT],
      barkDark:    ['nat_barkDark',    P.timber,      { flat: true, rough: 0.95 }],
      leafSpring:  ['nat_leaf_spring', P.leafSpring,  FLAT],
      leafDeep:    ['nat_leaf_deep',   P.leafDeep,    FLAT],
      leafLime:    ['nat_leaf_lime',   P.leafLime,    FLAT],
      leafPine:    ['nat_leaf_pine',   P.leafPine,    FLAT],
      leafPineDark:['nat_leaf_pine_dark', P.leafPineDark, FLAT],
      leafPink:    ['nat_leaf_pink',   P.leafPink,    FLAT],
      leafAutumn:  ['nat_leaf_autumn', P.leafAutumn,  FLAT],
      leafRust:    ['nat_leaf_rust',   P.leafRust,    FLAT],
      leafOlive:   ['nat_leaf_olive',  P.leafOlive,   FLAT],
      hedge:       ['nat_hedge',       P.hedge,       FLAT],
      rock:        ['nat_rock',        P.rock,        { flat: true, rough: 0.98 }],
      rockDark:    ['nat_rock_dark',   P.rockDark,    { flat: true, rough: 0.98 }],
      flowerRed:   ['nat_flower_red',  P.flowerRed,   { flat: true, rough: 0.7 }],
      flowerYellow:['nat_flower_yellow', P.flowerYellow, { flat: true, rough: 0.7 }],
      flowerWhite: ['nat_flower_white', P.flowerWhite, { flat: true, rough: 0.7 }],
      flowerPink:  ['nat_flower_pink', P.flowerPink,  { flat: true, rough: 0.7 }],
      flowerBlue:  ['nat_flower_blue', P.flowerBlue,  { flat: true, rough: 0.7 }],
    };
    const c = table[name];
    if (!c) return null;
    const mm = Mat.std(c[1], { rough: c[2].rough, flat: c[2].flat, name: c[0] });
    usedMats.add(c[0]);
    return mm;
  }
  function m(name) {
    if (!MATS[name]) MATS[name] = buildMat(name);
    return MATS[name];
  }

  /* ------------------------------------------------------------
     unit geometries (cached by name + lod; shared by all variants)
     ------------------------------------------------------------ */
  function getUnit(name, lod) {
    lod = lod === undefined ? Nature.lod : lod;
    const key = name + '|' + lod;
    if (geoCache.has(key)) return geoCache.get(key);
    const g = buildUnit(name, lod);
    geoCache.set(key, g);
    return g;
  }

  function buildUnit(name, lod) {
    const detail = [0, 1, 2][lod] || 1;
    const seg = [5, 7, 9][lod] || 7;
    switch (name) {
      case 'trunk': return trunkGeo(seg, 1);
      case 'trunkThin': return trunkGeo(seg, 0.62);
      case 'crown': return crownGeo(detail);
      case 'cone': return coneGeo(detail);
      case 'bush': return bushGeo(detail);
      case 'rock': return rockGeo();
      case 'grass': return grassGeo();
      case 'flower': return flowerGeo();
      case 'fruit': return new T.IcosahedronGeometry(1, 0);
      case 'vineLeaf': return vineLeafGeo(detail);
    }
    return null;
  }

  /** unit trunk: lathe, base radius 1, height 1 -> variant scale controls it */
  function trunkGeo(seg, topFrac) {
    return Geo.lathe([
      [1, 0], [0.9, 0.05], [0.82, 0.18], [0.7, 0.42],
      [0.62, 0.68], [0.58, 0.9], [0.6 * topFrac, 1],
    ], seg);
  }

  /** unit crown: noise-displaced icosahedron (CONTRACT s2), radius 1 */
  function crownGeo(detail) {
    const g = new T.IcosahedronGeometry(1, detail);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const nz = TOWN.noise.n2(x * 1.9 + 5.3, z * 1.9 - 5.3) * 0.32
        + TOWN.noise.n2(x * 4.1 - 2.7, y * 3.0 + 2.7) * 0.18;
      const f = 1 + nz * 0.42;
      pos.setXYZ(i, x * f, y * f, z * f);
    }
    g.computeVertexNormals();
    return g;
  }  /** unit cone crown: noise icosa, top-tapered + vertically stretched */
  function coneGeo(detail) {
    const g = new T.IcosahedronGeometry(1, detail);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const t = (y + 1) / 2;
      const taper = 1 - t * 0.72;
      x *= taper; z *= taper;
      const nz = TOWN.noise.n2(x * 2.3 + 1.7, z * 2.3 - 1.7) * 0.35
        + TOWN.noise.n2(y * 2.4, x * 2.4) * 0.2;
      const f = 1 + nz * 0.5;
      pos.setXYZ(i, x * f, y * 1.45 * f, z * f);
    }
    g.computeVertexNormals();
    return g;
  }

  /** unit bush: squashed noise ball */
  function bushGeo(detail) {
    const g = new T.IcosahedronGeometry(1, detail);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const nz = TOWN.noise.n2(x * 2.0 - 9.1, z * 2.0 + 9.1) * 0.5
        + TOWN.noise.n2(x * 4.4 + 3.3, y * 3.4 - 3.3) * 0.25;
      const f = 1 + nz * 0.5;
      pos.setXYZ(i, x * f, y * 0.62 * f, z * f);
    }
    g.computeVertexNormals();
    return g;
  }

  /** unit rock: 20-face icosa with strong noise (detail 0) */
  function rockGeo() {
    const g = new T.IcosahedronGeometry(1, 0);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const nz = TOWN.noise.n2(x * 2.5 + 8.2, z * 2.5 - 8.2) * 0.7
        + TOWN.noise.n2(x * 5.1 + 1.1, y * 3.2 + 4.4) * 0.4;
      const f = 1 + nz * 0.8;
      pos.setXYZ(i, x * f, y * f * 0.85, z * f);
    }
    g.computeVertexNormals();
    return g;
  }

  /** unit grass clump: 6 thin blades (small-part exemption) leaning outward */
  function grassGeo() {
    const parts = [];
    const r = U.rng(777);
    for (let i = 0; i < 6; i++) {
      const b = Geo.box(0.05, 1, 0.05).clone();
      b.translate(0, 0.5, 0);
      const m4 = new T.Matrix4();
      const e = new T.Euler(r.range(-0.55, 0.55), r.range(0, U.TAU), r.range(-0.3, 0.3));
      const q = new T.Quaternion().setFromEuler(e);
      const s = new T.Vector3(1, r.range(0.7, 1.3), 1);
      const p = new T.Vector3(r.range(-0.06, 0.06), 0, r.range(-0.06, 0.06));
      m4.compose(p, q, s);
      b.applyMatrix4(m4);
      parts.push(b);
    }
    return Geo.mergeGeometries(parts);
  }

  /** unit flower: thin stem (small part) + tiny icosa head, height 1 */
  function flowerGeo() {
    const parts = [];
    const stem = Geo.box(0.03, 1, 0.03).clone();
    stem.translate(0, 0.5, 0);
    parts.push(stem);
    const head = new T.IcosahedronGeometry(0.14, 0);
    head.translate(0, 1.0, 0);
    parts.push(head);
    return Geo.mergeGeometries(parts);
  }

  /** unit vine leaf: squashed small icosa */
  function vineLeafGeo() {
    const g = new T.IcosahedronGeometry(1, 0);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setXYZ(i, pos.getX(i), pos.getY(i) * 0.35, pos.getZ(i));
    }
    g.computeVertexNormals();
    return g;
  }

  /* ------------------------------------------------------------
     tree shape config. h = trunk height range; r = crown radius
     relative to trunk height; flat = crown vertical squash.
     ------------------------------------------------------------ */
  const TREE_CFG = {
    tree:    { crown: 1, mats: ['leafSpring', 'leafDeep', 'leafLime'], trunkMat: 'bark', trunk: [0.06, 0.085], h: [1.3, 2.0], r: [0.5, 0.68], flat: 1.0 },
    pine:    { cone: 1,  mats: ['leafPine', 'leafPineDark'],           trunkMat: 'barkDark', trunk: [0.055, 0.08], h: [2.0, 3.1], r: [0.42, 0.55], layers: 3 },
    cypress: { cone: 1,  mats: ['leafPineDark'],                       trunkMat: 'barkDark', trunk: [0.045, 0.065], h: [2.4, 3.4], r: [0.3, 0.4], layers: 2, thin: 1 },
    birch:   { crown: 1, mats: ['leafLime', 'leafSpring'],             trunkMat: 'barkLight', trunk: [0.055, 0.075], h: [1.8, 2.6], r: [0.38, 0.5], flat: 0.9 },
    cherry:  { crown: 1, mats: ['leafPink'],                           trunkMat: 'bark', trunk: [0.06, 0.08], h: [1.5, 2.2], r: [0.55, 0.7], flat: 0.78 },
    autumn:  { crown: 1, mats: ['leafAutumn', 'leafRust'],             trunkMat: 'bark', trunk: [0.06, 0.085], h: [1.4, 2.2], r: [0.5, 0.65], flat: 0.92 },
    olive:   { crown: 1, mats: ['leafOlive'],                          trunkMat: 'barkDark', trunk: [0.09, 0.12], h: [1.0, 1.5], r: [0.55, 0.75], flat: 0.62 },
    fruit:   { crown: 1, mats: ['leafSpring'],                         trunkMat: 'bark', trunk: [0.06, 0.085], h: [1.3, 1.8], r: [0.45, 0.6], flat: 0.85, fruits: 1 },
  };

  /** fruit tree: small noise balls hanging inside the lower crown */
  function addFruits(pivot, R, flat, rng, lod) {
    const n = rng.int(3, 5);
    const fm = m(rng.pick(['flowerRed', 'flowerYellow']));
    for (let k = 0; k < n; k++) {
      const f = new T.Mesh(getUnit('fruit', lod), fm);
      const a = rng.range(0, U.TAU);
      const rr = R * rng.range(0.5, 0.82);
      const yy = R * (rng.range(-0.2, 0.55) * flat - 0.3);
      f.position.set(Math.cos(a) * rr, yy, Math.sin(a) * rr);
      f.scale.setScalar(rng.range(0.045, 0.08));
      f.castShadow = false;
      pivot.add(f);
    }
  }

  function makeTree(kind, rng, opts) {
    const cfg = TREE_CFG[kind];
    const g = TOWN.group('nat_' + kind);
    const lod = opts.lod;
    const scale = rng.range(0.85, 1.15);
    const trunkH = rng.range(cfg.h[0], cfg.h[1]) * scale;
    const trunkR = trunkH * rng.range(cfg.trunk[0], cfg.trunk[1]);

    const trunk = new T.Mesh(cfg.thin ? getUnit('trunkThin', lod) : getUnit('trunk', lod), m(cfg.trunkMat));
    trunk.scale.set(trunkR, trunkH, trunkR);
    trunk.position.y = trunkH / 2;
    trunk.castShadow = true; trunk.receiveShadow = true;
    g.add(trunk);

    let topY = trunkH, footR = 0;

    if (cfg.crown) {
      const R = trunkH * rng.range(cfg.r[0], cfg.r[1]) * rng.range(0.9, 1.1);
      footR = R * 2;
      const pivot = TOWN.group('crownPivot');
      pivot.position.y = trunkH;
      pivot.userData.swayPivot = true;
      const crown = new T.Mesh(getUnit('crown', lod), m(rng.pick(cfg.mats)));
      crown.scale.set(R, R * cfg.flat, R);
      crown.position.y = -R * 0.30;
      crown.castShadow = true;
      pivot.add(crown);
      if (cfg.fruits) addFruits(pivot, R, cfg.flat, rng, lod);
      g.add(pivot);
      topY = trunkH + R * (cfg.flat - 0.30);
    } else {
      const layers = cfg.layers;
      const baseR = trunkH * rng.range(cfg.r[0], cfg.r[1]) * 1.1;
      footR = baseR * 2;
      const pivotY = trunkH * 0.42;
      const pivot = TOWN.group('crownPivot');
      pivot.position.y = pivotY;
      pivot.userData.swayPivot = true;
      const lhTop = (trunkH * 0.9 / layers) * 1.55 * (cfg.thin ? 1.25 : 1);
      for (let i = 0; i < layers; i++) {
        const t = i / (layers - 1);
        const lr = baseR * (1 - t * 0.62);
        const ay = trunkH * (0.12 + t * 0.80);
        const crown = new T.Mesh(getUnit('cone', lod), m(rng.pick(cfg.mats)));
        crown.scale.set(lr, lhTop, lr);
        crown.position.y = ay - pivotY;
        crown.castShadow = true;
        pivot.add(crown);
      }
      g.add(pivot);
      topY = trunkH * 0.92 + lhTop * 0.5;
    }

    g.userData = {
      kind: kind,
      footprint: { w: Math.max(0.75, footR), d: Math.max(0.75, footR) },
      height: topY,
    };
    return g;
  }

  function makeBush(rng, opts) {
    const g = TOWN.group('nat_bush');
    const r = rng.range(0.4, 0.75);
    const h = rng.range(0.5, 0.9);
    const lobes = rng.int(1, 3);
    for (let i = 0; i < lobes; i++) {
      const b = new T.Mesh(getUnit('bush', opts.lod), m(rng.pick(['leafDeep', 'leafLime', 'hedge'])));
      const lr = r * rng.range(0.75, 1.0);
      b.scale.set(lr, h * rng.range(0.8, 1.1), lr);
      b.position.set(rng.range(-r * 0.5, r * 0.5), h * 0.35, rng.range(-r * 0.5, r * 0.5));
      b.castShadow = true;
      g.add(b);
    }
    g.userData = { kind: 'bush', footprint: { w: Math.max(0.75, r * 2), d: Math.max(0.75, r * 2) }, height: h };
    return g;
  }

  function makeGrass(rng, opts) {
    const g = TOWN.group('nat_grass');
    const c = new T.Mesh(getUnit('grass', opts.lod), m('leafLime'));
    c.scale.setScalar(rng.range(0.5, 0.9));
    c.castShadow = false; c.receiveShadow = false;
    g.add(c);
    g.userData = { kind: 'grass', footprint: { w: 0.3, d: 0.3 }, height: 0.4 };
    return g;
  }

  function makeFlower(rng, opts) {
    const g = TOWN.group('nat_flower');
    const colors = ['flowerRed', 'flowerYellow', 'flowerWhite', 'flowerPink', 'flowerBlue'];
    const n = rng.int(2, 4);
    for (let i = 0; i < n; i++) {
      const f = new T.Mesh(getUnit('flower', opts.lod), m(rng.pick(colors)));
      f.scale.setScalar(rng.range(0.18, 0.3));
      f.position.set(rng.range(-0.15, 0.15), 0, rng.range(-0.15, 0.15));
      f.rotation.y = rng.range(0, U.TAU);
      f.castShadow = false;
      g.add(f);
    }
    g.userData = { kind: 'flower', footprint: { w: 0.3, d: 0.3 }, height: 0.3 };
    return g;
  }  function makeRock(rng, opts) {
    const g = TOWN.group('nat_rock');
    const r = rng.range(0.3, 0.75);
    const h = rng.range(0.6, 1.3) * r;
    const rock = new T.Mesh(getUnit('rock', opts.lod), m(rng.chance(0.6) ? 'rock' : 'rockDark'));
    rock.scale.set(r * rng.range(0.8, 1.2), h, r * rng.range(0.8, 1.2));
    rock.rotation.y = rng.range(0, U.TAU);
    rock.position.y = h * 0.5;
    rock.castShadow = true; rock.receiveShadow = true;
    g.add(rock);
    g.userData = { kind: 'rock', footprint: { w: Math.max(0.6, r * 2), d: Math.max(0.6, r * 2) }, height: h };
    return g;
  }

  /** vine: a string of hanging leaves; layout hangs it from wall tops */
  function makeVine(rng, opts) {
    const g = TOWN.group('nat_vine');
    const n = rng.int(4, 7);
    const len = rng.range(0.6, 1.1);
    for (let i = 0; i < n; i++) {
      const leaf = new T.Mesh(getUnit('vineLeaf', opts.lod), m('leafDeep'));
      const t = i / (n - 1);
      const sway = Math.sin(t * 2.4 + rng.range(0, U.TAU)) * 0.18;
      leaf.scale.setScalar(rng.range(0.09, 0.16));
      leaf.position.set(sway, -t * len, 0);
      leaf.rotation.z = rng.range(-0.5, 0.5);
      leaf.rotation.y = rng.range(0, U.TAU);
      leaf.castShadow = false;
      g.add(leaf);
    }
    g.userData = { kind: 'vine', footprint: { w: 0.4, d: 0.4 }, height: len };
    return g;
  }

  function normKind(k) {
    k = String(k || 'tree').toLowerCase();
    return KINDS.indexOf(k) >= 0 ? k : 'tree';
  }

  function makeGroup(kind, opts) {
    builtGroups++;
    const rng = U.rng(opts.seed);
    switch (kind) {
      case 'tree': case 'pine': case 'cypress': case 'birch':
      case 'cherry': case 'autumn': case 'olive': case 'fruit':
        return makeTree(kind, rng, opts);
      case 'bush': return makeBush(rng, opts);
      case 'grass': return makeGrass(rng, opts);
      case 'flower': return makeFlower(rng, opts);
      case 'rock': return makeRock(rng, opts);
      case 'vine': return makeVine(rng, opts);
    }
    return null;
  }

  /* ------------------------------------------------------------
     ground height (reads shared Island.sample; flat y=0 if absent)
     ------------------------------------------------------------ */
  function groundY(x, z) {
    if (TOWN.Island && TOWN.Island.sample) {
      const s = TOWN.Island.sample(x, z);
      if (s && !isNaN(s.y)) return s.land ? s.y : NaN;
    }
    return 0;
  }

  /** default base greenery: restrained count; Layout may add more */
  function plantBase(root, opts) {
    const rng = U.rng(opts.seed || 20250819);
    const n = opts.plant || 22;
    let placed = 0, guard = 0;
    while (placed < n && guard++ < 400) {
      const ang = rng.range(0, U.TAU);
      const rad = rng.range(14, 52);
      const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
      const y = groundY(x, z);
      if (isNaN(y)) continue;
      const kind = rng.pick(['tree', 'tree', 'pine', 'birch', 'cherry', 'autumn', 'olive', 'fruit']);
      const grp = makeGroup(kind, { seed: rng.int(1, 1000000000), lod: Nature.lod });
      grp.position.set(x, y, z);
      grp.rotation.y = rng.range(0, U.TAU);
      grp.scale.setScalar(rng.range(0.8, 1.15));
      root.add(grp);
      placed++;
    }
    const nb = Math.max(6, Math.round(n * 0.4));
    guard = 0;
    for (let i = 0; i < nb && guard++ < 200; i++) {
      const x = rng.range(-45, 45), z = rng.range(-45, 45);
      const y = groundY(x, z);
      if (isNaN(y)) continue;
      const b = makeGroup('bush', { seed: rng.int(1, 1000000000), lod: Nature.lod });
      b.position.set(x, y, z); b.rotation.y = rng.range(0, U.TAU);
      root.add(b);
    }
    for (let i = 0; i < Math.round(n * 0.3); i++) {
      const x = rng.range(-50, 50), z = rng.range(-50, 50);
      const y = groundY(x, z);
      if (isNaN(y)) continue;
      const rk = makeGroup('rock', { seed: rng.int(1, 1000000000), lod: Nature.lod });
      rk.position.set(x, y, z); rk.rotation.y = rng.range(0, U.TAU);
      root.add(rk);
    }
    const grassN = Math.round(n * 1.5);
    const inst = Geo.instanced({
      geo: getUnit('grass', Nature.lod),
      mat: m('leafLime'),
      count: grassN,
      seed: rng.int(1, 1000000000),
      place: (i, m4, r, p, e, s) => {
        const x = r.range(-48, 48), z = r.range(-48, 48);
        const y = groundY(x, z);
        e.set(0, r.range(0, U.TAU), 0);
        s.setScalar(r.range(0.5, 1.1));
        p.set(x, y, z);
      },
      colors: false,
    });
    root.add(inst.mesh);
  }

  /* ------------------------------------------------------------
     TOWN.Nature public API
     ------------------------------------------------------------ */

  Nature.build = function (scene, opts) {
    opts = opts || {};
    const root = Nature.root = TOWN.group('nature');
    if (scene) scene.add(root);
    if (opts.base !== false) plantBase(root, opts);
    return root;
  };

  Nature.variants = function (kind, n, seed) {
    kind = normKind(kind);
    n = n || 1;
    seed = seed === undefined ? 1 : seed;
    const r = U.rng(seed);
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push(makeGroup(kind, { seed: r.int(1, 1000000000), lod: Nature.lod }));
    }
    return out;
  };

  Nature.group = function (kind, opts) {
    kind = normKind(kind);
    opts = Object.assign({ seed: 1, lod: Nature.lod }, opts);
    return makeGroup(kind, opts);
  };

  Nature.geo = function (part, lod) {
    return getUnit(part, lod === undefined ? Nature.lod : lod);
  };

  Nature.mat = function (name) { return m(name); };

  Nature.sway = function (obj, opts) {
    opts = Object.assign({ amount: 0.05, speed: 1, seed: 1 }, opts);
    let pivot = null;
    obj.traverse((o) => {
      if (!pivot && o.userData && o.userData.swayPivot) pivot = o;
    });
    const e = {
      pivot: pivot || obj,
      amount: opts.amount,
      speed: opts.speed,
      phase: (opts.seed | 0) * 0.91 + 1.3,
    };
    swayList.push(e);
    if (!swayTicker) {
      swayTicker = TOWN.Ticker.add(function (dt, elapsed) {
        for (let i = 0; i < swayList.length; i++) {
          const it = swayList[i];
          const t = elapsed * it.speed + it.phase;
          const a = it.amount * (0.7 + 0.3 * Math.sin(t * 0.61 + it.phase));
          it.pivot.rotation.z = Math.sin(t) * a * 0.55;
          it.pivot.rotation.x = Math.cos(t * 0.79 + 1.3) * a * 0.45;
        }
      }, 'nat-wind');
    }
    return function remove() {
      const i = swayList.indexOf(e);
      if (i >= 0) swayList.splice(i, 1);
    };
  };

  Nature.setQuality = function (q) {
    Nature.lod = q >= 0.66 ? 2 : (q >= 0.33 ? 1 : 0);
  };

  Nature.stats = function () {
    let geoCount = 0, triSum = 0;
    for (const g of geoCache.values()) {
      geoCount++;
      triSum += (g.index ? g.index.count : g.attributes.position.count) / 3;
    }
    return {
      kinds: KINDS.slice(),
      lod: Nature.lod,
      unitGeometries: geoCount,
      unitTris: Math.round(triSum),
      variantsBuilt: builtGroups,
      swayCount: swayList.length,
      materials: usedMats.size,
      rootChildren: Nature.root ? Nature.root.children.length : 0,
    };
  };

  console.log('[TOWN] nature ready · ' + KINDS.length + ' kinds');
})(window);

/* =============================================================
   PROBE REPORT
   ------------------------------------------------------------------
   Exported API
     TOWN.Nature.build(scene, opts)
     TOWN.Nature.variants(kind, n, seed)
     TOWN.Nature.group(kind, opts)            // CONTRACT s1 asset factory
     TOWN.Nature.geo(part, lod)               // unit geometry (Geo.instanced)
     TOWN.Nature.mat(name)                    // shared material
     TOWN.Nature.sway(obj, {amount,speed,seed}) // one shared Ticker
     TOWN.Nature.setQuality(q)                // 0..1 -> lod 0/1/2
     TOWN.Nature.stats()
     TOWN.Nature.kinds / Nature.lod / Nature.root
   Dependencies (read-only shared state): TOWN.U / TOWN.noise /
     TOWN.Palette / TOWN.Mat / TOWN.Ticker / TOWN.Geo /
     (optional) TOWN.Island.sample
   Anti-cube: trunks = Geo.lathe; crowns/bushes/rocks = noise-displaced
     icosahedra; grass blades / flower stems = small-part exemption.
   Geometry cache: unit geometries (trunk/trunkThin/crown/cone/bush/rock/
     grass/flower/fruit/vineLeaf) x lod; variants only change transforms.
   Budget (static estimate; headless probe pending integration):
     - materials 20 (bark x3 + leaf x9 + hedge + rock x2 + flower x5) <= 24
     - unit geometries 11 x up to 3 lod entries (lazy build)
     - one broadleaf tree ~94 tris, pine ~254, bush ~160 (detail 1)
   Determinism: same (kind, seed) reproduces bit-identical output.
   Zero allocation per frame: sway Ticker does pure math only.
   LOD: 0/1/2 controls lathe seg (5/7/9) and icosa detail (0/1/2).
   instanced: grass (high repetition) uses Geo.instanced (>12 rule).
   Explicit deviations from CONTRACT:
     - rock footprint floor set to 0.6 (rocks are not plants, may sit
       half-buried); trees/bushes keep >= 0.75;
     - grass/flower are ground-cover plants with footprint < 0.75
       (the 0.75 rule targets standalone trees).
   ============================================================= */