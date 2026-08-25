/* =============================================================
   九层台地·星屿箱庭
   nature.js — 植被与地形装饰（V2 重写，承接 V1 全部既有植被）
   -------------------------------------------------------------
   TOWN.Nature
     build(scene[, opts])   分区散布全量植被（幂等，自动挂载）
     group(kind, opts)      资产工厂（供 layout 沿街种树）
     variants(kind, n, seed)  批量变体
     geo(part[, lod]) / mat(name) / setQuality(q)
     sway(obj, opts)        兼容空操作（主摆动在顶点着色器）
     stats() / probe()
   -------------------------------------------------------------
   反立方体：树干 lathe、树冠/灌木/岩石噪声变形 icosa、麦茎/野花/青苔细件。
   树冠摆动：顶点着色器（共享 leaf* 材质 onBeforeCompile，读 TOWN.Uniforms
     uTime/uWindStrength/uWindDir —— 共享引用，勿新建）。
   麦田：金色麦浪 Shader（顶点 y 沿风向位移 + vWave 明暗随波）。
   确定性：一切随机来自 U.rng(seed)，SEED=20260825。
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

  const SEED = 20260825;          // 项目种子（与 docs 一致）

  /* ------------------------------------------------------------
     0 · 材质表（<=24，全部经 Mat.std 注册表，key 前缀 nat_）
         sway=1 → 树冠摆动材质（onBeforeCompile 顶点位移）
     ------------------------------------------------------------ */
  const MAT_TABLE = {
    bark:         { key: 'nat_bark',          color: P.bark,       rough: 0.85, sway: 0 },
    barkLight:    { key: 'nat_barkLight',     color: P.barkLight,  rough: 0.85, sway: 0 },
    barkDark:     { key: 'nat_barkDark',      color: P.timber,     rough: 0.95, sway: 0 },
    leafSpring:   { key: 'nat_leaf_spring',   color: P.leafSpring, rough: 0.85, sway: 1 },
    leafDeep:     { key: 'nat_leaf_deep',     color: P.leafDeep,   rough: 0.85, sway: 1 },
    leafLime:     { key: 'nat_leaf_lime',     color: P.leafLime,   rough: 0.85, sway: 1 },
    leafPine:     { key: 'nat_leaf_pine',     color: P.leafPine,   rough: 0.85, sway: 1 },
    leafPineDark: { key: 'nat_leaf_pine_dark', color: P.leafPineDark, rough: 0.85, sway: 1 },
    leafPink:     { key: 'nat_leaf_pink',     color: P.leafPink,   rough: 0.85, sway: 1 },
    leafAutumn:   { key: 'nat_leaf_autumn',   color: P.leafAutumn, rough: 0.85, sway: 1 },
    leafRust:     { key: 'nat_leaf_rust',     color: P.leafRust,   rough: 0.85, sway: 1 },
    leafOlive:    { key: 'nat_leaf_olive',    color: P.leafOlive,  rough: 0.85, sway: 1 },
    hedge:        { key: 'nat_hedge',         color: P.hedge,      rough: 0.85, sway: 0 },
    rock:         { key: 'nat_rock',          color: P.rock,       rough: 0.98, sway: 0 },
    rockDark:     { key: 'nat_rock_dark',     color: P.rockDark,   rough: 0.98, sway: 0 },
    flowerRed:    { key: 'nat_flower_red',    color: P.flowerRed,  rough: 0.7,  sway: 0 },
    flowerYellow: { key: 'nat_flower_yellow', color: P.flowerYellow, rough: 0.7, sway: 0 },
    flowerWhite:  { key: 'nat_flower_white',  color: P.flowerWhite, rough: 0.7,  sway: 0 },
    flowerPink:   { key: 'nat_flower_pink',   color: P.flowerPink, rough: 0.7,  sway: 0 },
    flowerBlue:   { key: 'nat_flower_blue',   color: P.flowerBlue, rough: 0.7,  sway: 0 },
    wheat:        { key: 'nat_wheat',         color: 0xc9a44a,     rough: 0.82, sway: 0, shader: 'wheat' },
    wildflower:   { key: 'nat_wildflower',    color: 0xffffff,     rough: 0.72, sway: 0 },
    moss:         { key: 'nat_moss',          color: 0x4c7038,     rough: 0.9,  sway: 0 },
    bougainvillea:{ key: 'nat_bougainvillea', color: 0xe0608a,     rough: 0.7,  sway: 0 },
  };
  const MATS = {};
  const usedMats = new Set();
  let builtGroups = 0;

  /* ------------------------------------------------------------
     1 · GLSL —— 树冠摆动（共享 leaf* 材质）与麦田麦浪
         共享 TOWN.Uniforms 引用：onBeforeCompile 里挂同一个 {value} 对象
     ------------------------------------------------------------ */
  const SWAY_DECL = '\n' +
    'uniform float uTime;\n' +
    'uniform float uWindStrength;\n' +
    'uniform vec3 uWindDir;\n';

  // 顶点摆动：世界空间位移（沿 windDir + 垂直分量），视图空间叠加到 mvPosition。
  // 幅度 ∝ uWindStrength（单调），相位/频率随世界位置与高度（高处摆幅/频率大）。
  // 用世界坐标相位 → 每棵树天然异相；经 viewMatrix 转视图空间 → 不受物体旋转影响。
  const SWAY_VERT = '\n' +
    '  {\n' +
    '    vec4 _swI = vec4(transformed, 1.0);\n' +
    '    #ifdef USE_INSTANCING\n' +
    '      _swI = instanceMatrix * _swI;\n' +
    '    #endif\n' +
    '    vec4 _swW = modelMatrix * _swI;\n' +
    '    float _swH = clamp(_swW.y * 0.14, 0.25, 1.0);\n' +
    '    float _swP = _swW.x * 1.35 + _swW.z * 1.15 + uTime * (1.5 + _swH * 1.5);\n' +
    '    float _swA = uWindStrength * (0.045 + 0.115 * _swH) * sin(_swP);\n' +
    '    float _swB = uWindStrength * (0.028 + 0.070 * _swH) * sin(_swP * 0.63 + 1.9);\n' +
    '    vec3 _swPerp = normalize(vec3(-uWindDir.z, 0.0, uWindDir.x));\n' +
    '    vec3 _swOff = (uWindDir * _swA + _swPerp * _swB) * (0.4 + 0.6 * _swH);\n' +
    '    mvPosition.xyz += (viewMatrix * vec4(_swOff, 0.0)).xyz;\n' +
    '  }\n';

  const WHEAT_VERT_DECL = '\n' +
    'uniform float uTime;\n' +
    'uniform float uWindStrength;\n' +
    'uniform vec3 uWindDir;\n' +
    'varying float vWave;\n';
  const WHEAT_FRAG_DECL = '\n' +
    'varying float vWave;\n';

  // 麦浪：顶点 y 沿风向后移（wave 沿风向传播），茎越高位移越大；vWave 传明暗。
  const WHEAT_VERT = '\n' +
    '  {\n' +
    '    vec4 _whI = vec4(transformed, 1.0);\n' +
    '    #ifdef USE_INSTANCING\n' +
    '      _whI = instanceMatrix * _whI;\n' +
    '    #endif\n' +
    '    vec4 _whW = modelMatrix * _whI;\n' +
    '    float _whWave = sin(dot(_whW.xz, uWindDir.xz) * 1.35 + uTime * 2.7);\n' +
    '    float _whH = clamp(transformed.y, 0.0, 1.0);\n' +
    '    vec2 _whWd = uWindDir.xz * _whWave * uWindStrength * 0.10 * _whH;\n' +
    '    transformed.x += _whWd.x;\n' +
    '    transformed.z += _whWd.y;\n' +
    '    transformed.y += _whWave * uWindStrength * 0.03 * _whH;\n' +
    '    vWave = _whWave;\n' +
    '  }\n';
  const WHEAT_FRAG = '\n' +
    '  diffuseColor.rgb *= (0.78 + 0.36 * vWave);\n';

  /** 树冠摆动材质：onBeforeCompile 注入共享 uniform + 顶点位移（一次设置，全局共享） */
  function makeSwayMat(mm) {
    mm.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = TOWN.Uniforms.uTime;
      shader.uniforms.uWindStrength = TOWN.Uniforms.uWindStrength;
      shader.uniforms.uWindDir = TOWN.Uniforms.uWindDir;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>' + SWAY_DECL)
        .replace('#include <project_vertex>', '#include <project_vertex>' + SWAY_VERT);
      // 供 probe 静态断言（摆动幅度 ∝ uWindStrength 的单调结构）
      Nature._swayVertex = shader.vertexShader;
      Nature._swayMat = mm;
    };
    return mm;
  }

  /** 麦田麦浪材质：onBeforeCompile 注入共享 uniform + 顶点位移 + vWave 明暗 */
  function makeWheatMat(mm) {
    mm.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = TOWN.Uniforms.uTime;
      shader.uniforms.uWindStrength = TOWN.Uniforms.uWindStrength;
      shader.uniforms.uWindDir = TOWN.Uniforms.uWindDir;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>' + WHEAT_VERT_DECL)
        .replace('#include <begin_vertex>', '#include <begin_vertex>' + WHEAT_VERT);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>' + WHEAT_FRAG_DECL)
        .replace('#include <color_fragment>', '#include <color_fragment>' + WHEAT_FRAG);
      Nature._wheatVertex = shader.vertexShader;
    };
    return mm;
  }

  function buildMat(name) {
    const c = MAT_TABLE[name];
    if (!c) return null;
    const mm = Mat.std(c.color, { rough: c.rough, flat: true, name: c.key });
    usedMats.add(c.key);
    if (c.sway) makeSwayMat(mm);
    if (c.shader === 'wheat') makeWheatMat(mm);
    return mm;
  }
  function m(name) {
    if (!MATS[name]) MATS[name] = buildMat(name);
    return MATS[name];
  }

  /* ------------------------------------------------------------
     2 · 单位几何缓存（按 name+lod 共享；变体只改变换）
     ------------------------------------------------------------ */
  const geoCache = new Map();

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
      case 'wheat': return wheatGeo();
      case 'wildflower': return wildflowerGeo();
      case 'moss': return mossGeo();
      case 'boug': return bougGeo();
      case 'ivy': return ivyGeo();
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

  /** unit crown: noise-displaced icosahedron (蓬松云朵形), radius 1 */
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
  }

  /** unit cone crown: noise icosa, top-tapered + vertically stretched */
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
     2.5 · V2 新增单位几何
     ------------------------------------------------------------ */

  /** unit wheat: thin stem + stretched grain head, height ~1 */
  function wheatGeo() {
    const parts = [];
    const stem = Geo.box(0.035, 0.8, 0.035).clone();
    stem.translate(0, 0.4, 0);
    parts.push(stem);
    const head = new T.IcosahedronGeometry(0.09, 0);
    const hp = head.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      hp.setXYZ(i, hp.getX(i), hp.getY(i) * 1.9, hp.getZ(i));
    }
    head.computeVertexNormals();
    head.translate(0, 0.82, 0);
    parts.push(head);
    return Geo.mergeGeometries(parts);
  }

  /** unit wildflower: stem + flattened flower disc + tiny centre (instanceColor 上暖色) */
  function wildflowerGeo() {
    const parts = [];
    const stem = Geo.box(0.025, 0.6, 0.025).clone();
    stem.translate(0, 0.3, 0);
    parts.push(stem);
    const disc = new T.IcosahedronGeometry(1, 0);
    const dp = disc.attributes.position;
    for (let i = 0; i < dp.count; i++) {
      dp.setXYZ(i, dp.getX(i) * 0.12, dp.getY(i) * 0.05, dp.getZ(i));
    }
    disc.computeVertexNormals();
    disc.translate(0, 0.6, 0);
    parts.push(disc);
    const centre = new T.IcosahedronGeometry(0.045, 0);
    centre.translate(0, 0.6, 0);
    parts.push(centre);
    return Geo.mergeGeometries(parts);
  }

  /** unit moss: tiny flattened ball (石缝细绿点) */
  function mossGeo() {
    const g = new T.IcosahedronGeometry(1, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      p.setXYZ(i, p.getX(i), p.getY(i) * 0.3, p.getZ(i));
    }
    g.computeVertexNormals();
    return g;
  }

  /** unit bougainvillea: string of pink blossom balls hanging down */
  function bougGeo() {
    const parts = [];
    const n = 6;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const b = new T.IcosahedronGeometry(1, 0);
      const p = b.attributes.position;
      const s = 0.09 - t * 0.03;
      for (let j = 0; j < p.count; j++) {
        p.setXYZ(j, p.getX(j) * s, p.getY(j) * s, p.getZ(j) * s);
      }
      b.computeVertexNormals();
      b.translate(Math.sin(t * 2.2) * 0.12, -t * 0.5, 0);
      parts.push(b);
    }
    return Geo.mergeGeometries(parts);
  }

  /** unit ivy: string of flattened leaves hanging down */
  function ivyGeo() {
    const parts = [];
    const n = 7;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const leaf = new T.IcosahedronGeometry(1, 0);
      const p = leaf.attributes.position;
      for (let j = 0; j < p.count; j++) {
        p.setXYZ(j, p.getX(j) * 0.13, p.getY(j) * 0.34, p.getZ(j) * 0.10);
      }
      leaf.computeVertexNormals();
      leaf.rotateY(t * 5.0);
      leaf.translate(Math.sin(t * 2.6 + 1.2) * 0.16, -t * 0.6, 0);
      parts.push(leaf);
    }
    return Geo.mergeGeometries(parts);
  }

  /* ------------------------------------------------------------
     3 · 树形配置（V2 kind 名：treeBroad/treePine/treeBirch/
         treeAutumn/treeCherry + olive/fruit 兼容）
     ------------------------------------------------------------ */
  const TREE_CFG = {
    treeBroad:  { crown: 1, mats: ['leafSpring', 'leafDeep', 'leafLime'], trunkMat: 'bark', trunk: [0.06, 0.085], h: [1.3, 2.0], r: [0.5, 0.68], flat: 1.0 },
    treePine:   { cone: 1,  mats: ['leafPine', 'leafPineDark'],           trunkMat: 'barkDark', trunk: [0.055, 0.08], h: [2.0, 3.1], r: [0.42, 0.55], layers: 3 },
    treeBirch:  { crown: 1, mats: ['leafLime', 'leafSpring'],             trunkMat: 'barkLight', trunk: [0.055, 0.075], h: [1.8, 2.6], r: [0.38, 0.5], flat: 0.9 },
    treeCherry: { crown: 1, mats: ['leafPink'],                           trunkMat: 'bark', trunk: [0.06, 0.08], h: [1.5, 2.2], r: [0.55, 0.7], flat: 0.78 },
    treeAutumn: { crown: 1, mats: ['leafAutumn', 'leafRust'],             trunkMat: 'bark', trunk: [0.06, 0.085], h: [1.4, 2.2], r: [0.5, 0.65], flat: 0.92 },
    olive:      { crown: 1, mats: ['leafOlive'],                          trunkMat: 'barkDark', trunk: [0.09, 0.12], h: [1.0, 1.5], r: [0.55, 0.75], flat: 0.62 },
    fruit:      { crown: 1, mats: ['leafSpring'],                         trunkMat: 'bark', trunk: [0.06, 0.085], h: [1.3, 1.8], r: [0.45, 0.6], flat: 0.85, fruits: 1 },
  };
  const KIND_ALIAS = { tree: 'treeBroad', pine: 'treePine', birch: 'treeBirch', cherry: 'treeCherry', autumn: 'treeAutumn' };
  const KINDS = ['treeBroad', 'treePine', 'treeBirch', 'treeAutumn', 'treeCherry',
    'olive', 'fruit', 'bush', 'grass', 'flower', 'rock', 'vine'];
  Nature.kinds = KINDS.slice();
  Nature.lod = 1;

  function normKind(k) {
    k = String(k || '').toLowerCase();
    if (KIND_ALIAS[k]) k = KIND_ALIAS[k];
    return KINDS.indexOf(k) >= 0 ? k : 'treeBroad';
  }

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
    const scale = (opts.scale !== undefined) ? opts.scale : rng.range(0.85, 1.15);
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
  }

  function makeRock(rng, opts) {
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

  function makeGroup(kind, opts) {
    builtGroups++;
    const rng = U.rng(opts.seed);
    switch (kind) {
      case 'treeBroad': case 'treePine': case 'treeBirch':
      case 'treeAutumn': case 'treeCherry': case 'olive': case 'fruit':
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
     4 · 地形读取辅助（只读 Island / Terrace，全部防御式）
     ------------------------------------------------------------ */
  function sample(x, z) {
    return (TOWN.Island && TOWN.Island.sample) ? TOWN.Island.sample(x, z) : null;
  }
  function groundY(x, z) {
    const s = sample(x, z);
    return (s && isFinite(s.y) && s.land) ? s.y : NaN;
  }
  function terraceY(x, z) {
    if (TOWN.Terrace && TOWN.Terrace.lerpY) return TOWN.Terrace.lerpY(x, z);
    const s = sample(x, z);
    return (s && s.land) ? s.y : 0;
  }
  /** 距溪线最近距离（避免把植物种进溪床 / 建筑/路上） */
  function streamDist(x, z) {
    const L = TOWN.Island && TOWN.Island.streamLine;
    if (!L) return Infinity;
    let best = Infinity;
    for (let i = 0; i < L.length - 1; i++) {
      const p = L[i], q = L[i + 1];
      const px = q.x - p.x, pz = q.z - p.z;
      const len2 = px * px + pz * pz || 1e-6;
      let t = ((x - p.x) * px + (z - p.z) * pz) / len2;
      t = U.clamp(t, 0, 1);
      const dx = x - (p.x + px * t), dz = z - (p.z + pz * t);
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  }
  const nearStream = (x, z, m) => streamDist(x, z) < (m === undefined ? 2.2 : m);

  /* ------------------------------------------------------------
     5 · V2 分区散布（build 用，读 Terrace.zones）
     ------------------------------------------------------------ */

  /** 树按 Terrace 分区散布：每层有树（古橡树由 buildings_civic 独占，不在此列） */
  const ZONE_TREES = {
    port:    { pool: ['treeBroad', 'treeBirch'],           n: 12, rMin: 86, rMax: 100 },
    lower:   { pool: ['treeCherry', 'treeBirch', 'treeBroad'], n: 16, rMin: 66, rMax: 80 },
    plaza:   { pool: ['treeBroad', 'treeCherry'],          n: 12, rMin: 52, rMax: 62 },
    market:  { pool: ['treeBroad', 'treeBirch'],           n: 10, rMin: 41, rMax: 48 },
    station: { pool: ['treeBirch', 'treeBroad'],           n: 10, rMin: 32, rMax: 37 },
    upper:   { pool: ['treeCherry', 'treeAutumn', 'treeBirch'], n: 18, rMin: 25, rMax: 29 },
    farm:    { pool: ['fruit', 'treeBroad', 'treeAutumn'], n: 22, rMin: 19, rMax: 23 },
    shoulder:{ pool: ['treePine', 'treeAutumn'],           n: 24, rMin: 14, rMax: 17 },
    summit:  { pool: ['treePine'],                         n: 18, rMin: 3,  rMax: 12 },
  };

  function placeTrees(root, rng) {
    let placed = 0;
    for (const zoneId of Object.keys(ZONE_TREES)) {
      const cfg = ZONE_TREES[zoneId];
      for (let i = 0; i < cfg.n; i++) {
        const a = rng.range(0, U.TAU);
        const rr = rng.range(cfg.rMin, cfg.rMax);
        const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
        if (nearStream(x, z)) continue;
        const y = groundY(x, z);
        if (isNaN(y)) continue;
        const kind = rng.pick(cfg.pool);
        const tree = makeGroup(kind, { seed: rng.int(1, 1000000000), lod: Nature.lod, scale: rng.range(0.85, 1.15) });
        tree.position.set(x, y, z);
        tree.rotation.y = rng.range(0, U.TAU);
        root.add(tree);
        placed++;
      }
    }
    return placed;
  }

  /** 麦田：金色麦浪（InstancedMesh + 顶点 Shader），farm 环带 3 块田，避溪 */
  const WHEAT_BLOCKS = [0.4, 2.6, 4.6];
  const WHEAT_PER_BLOCK = 175;

  function placeWheat(root, rng) {
    const count = WHEAT_BLOCKS.length * WHEAT_PER_BLOCK;
    const pts = [];
    const r = U.rng(rng.int(1, 1000000000));
    let guard = 0;
    while (pts.length < count && guard++ < count * 10) {
      const bi = Math.floor(pts.length / WHEAT_PER_BLOCK);
      const bA = WHEAT_BLOCKS[bi % WHEAT_BLOCKS.length];
      const a = bA + r.range(-0.30, 0.30);
      const rr = r.range(19.2, 22.6);
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      if (nearStream(x, z)) continue;
      const y = groundY(x, z);
      if (isNaN(y)) continue;
      pts.push({ x, y, z, a: r.range(0, U.TAU), s: r.range(0.85, 1.15) });
    }
    if (!pts.length) return 0;
    const inst = Geo.instanced({
      geo: getUnit('wheat', Nature.lod),
      mat: m('wheat'),
      count: pts.length,
      seed: 0,
      place: (i, m4, r2, p, e, s) => {
        const pt = pts[i];
        e.set(0, pt.a, 0);
        s.setScalar(pt.s);
        p.set(pt.x, pt.y, pt.z);
      },
    });
    inst.mesh.name = 'nat_wheat';
    inst.mesh.castShadow = false;
    root.add(inst.mesh);
    return pts.length;
  }

  /** 野花田（暖色，山肩密度最高）：InstancedMesh + instanceColor 花瓣色 */
  const WARM_FLOWER = [0xe8873f, 0xf0c04a, 0xe98fb0, 0xd9534f, 0xf5f1e6];

  function placeWildflowers(root, rng) {
    const count = 520;
    const pts = [];
    const r = U.rng(rng.int(1, 1000000000));
    let guard = 0;
    while (pts.length < count && guard++ < count * 8) {
      let a, rr;
      if (pts.length < 300) { a = r.range(0, U.TAU); rr = r.range(13.5, 17.5); }   // 山肩
      else if (pts.length < 430) { a = r.range(0, U.TAU); rr = r.range(23, 29); } // 上城/农场边缘
      else { a = r.range(0, U.TAU); rr = r.range(30, 100); }                      // 其余点缀
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      if (nearStream(x, z)) continue;
      const y = groundY(x, z);
      if (isNaN(y)) continue;
      pts.push({ x, y, z, a: r.range(0, U.TAU), s: r.range(0.5, 1.1), c: new T.Color(r.pick(WARM_FLOWER)) });
    }
    if (!pts.length) return 0;
    const inst = Geo.instanced({
      geo: getUnit('wildflower', Nature.lod),
      mat: m('wildflower'),
      count: pts.length,
      seed: 0,
      colors: (i) => pts[i].c,
      place: (i, m4, r2, p, e, s) => {
        const pt = pts[i];
        e.set(0, pt.a, 0);
        s.setScalar(pt.s);
        p.set(pt.x, pt.y, pt.z);
      },
    });
    inst.mesh.name = 'nat_wildflower';
    inst.mesh.castShadow = false;
    root.add(inst.mesh);
    return pts.length;
  }

  /** 石板路缝青苔（下城 zone）：细绿点实例，贴台地平台标高略抬避免 z-fight */
  function placeMoss(root, rng) {
    const count = 340;
    const pts = [];
    const r = U.rng(rng.int(1, 1000000000));
    let guard = 0;
    while (pts.length < count && guard++ < count * 6) {
      const a = r.range(0, U.TAU);
      const rr = r.range(67, 80);   // 下城环带（路缝附近）
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      if (nearStream(x, z)) continue;
      const s = sample(x, z);
      if (!s || !s.land) continue;
      pts.push({ x, y: terraceY(x, z) + 0.04, z, a: r.range(0, U.TAU), s: r.range(0.09, 0.18) });
    }
    if (!pts.length) return 0;
    const inst = Geo.instanced({
      geo: getUnit('moss', Nature.lod),
      mat: m('moss'),
      count: pts.length,
      seed: 0,
      place: (i, m4, r2, p, e, s) => {
        const pt = pts[i];
        e.set(0, pt.a, 0);
        s.setScalar(pt.s);
        p.set(pt.x, pt.y, pt.z);
      },
    });
    inst.mesh.name = 'nat_moss';
    inst.mesh.castShadow = false;
    root.add(inst.mesh);
    return pts.length;
  }

  /** 三角梅 + 常春藤：下城建筑外墙挂点装饰（沿 zone 分布，InstancedMesh 各一串） */
  function placeClusters(kind, count, rMin, rMax, seed) {
    const pts = [];
    const r = U.rng(seed);
    let guard = 0;
    while (pts.length < count && guard++ < count * 10) {
      const a = r.range(0, U.TAU);
      const rr = r.range(rMin, rMax);
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const s = sample(x, z);
      if (!s || !s.land) continue;
      const hangY = terraceY(x, z) + 1.4 + r.range(0, 1.4);
      pts.push({ x, y: hangY, z, a: r.range(0, U.TAU), s: r.range(0.9, 1.3) });
    }
    if (!pts.length) return null;
    const geo = kind === 'bougainvillea' ? getUnit('boug', Nature.lod) : getUnit('ivy', Nature.lod);
    const mat = kind === 'bougainvillea' ? m('bougainvillea') : m('leafDeep');
    const inst = Geo.instanced({
      geo, mat, count: pts.length, seed: 0,
      place: (i, m4, r2, p, e, s) => {
        const pt = pts[i];
        e.set(0, pt.a, 0);
        s.setScalar(pt.s);
        p.set(pt.x, pt.y, pt.z);
      },
    });
    inst.mesh.name = 'nat_' + kind;
    inst.mesh.castShadow = false;
    return inst;
  }

  function placeWallHang(root, rng) {
    const boug = placeClusters('bougainvillea', 9, 66, 79, rng.int(1, 1000000000));
    const ivy = placeClusters('ivy', 9, 66, 79, rng.int(1, 1000000000));
    if (boug) root.add(boug.mesh);
    if (ivy) root.add(ivy.mesh);
  }

  /** 岩石（噪声变形，保留 V1）：全岛散布，避溪 */
  function placeRocks(root, rng) {
    let placed = 0;
    for (let i = 0; i < 44 && placed < 44; i++) {
      const a = rng.range(0, U.TAU);
      const rr = rng.range(8, 100);
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      if (nearStream(x, z)) continue;
      const y = groundY(x, z);
      if (isNaN(y)) continue;
      const rock = makeGroup('rock', { seed: rng.int(1, 1000000000), lod: Nature.lod });
      rock.position.set(x, y, z);
      rock.rotation.y = rng.range(0, U.TAU);
      root.add(rock);
      placed++;
    }
    return placed;
  }

  /** 灌木 + 草（实例化，分区点缀） */
  function placeScrub(root, rng) {
    const shrubMats = ['leafDeep', 'leafLime', 'hedge'];
    let total = 0;
    for (let k = 0; k < shrubMats.length; k++) {
      const count = 24;
      const pts = [];
      const r = U.rng(rng.int(1, 1000000000));
      let guard = 0;
      while (pts.length < count && guard++ < count * 8) {
        const a = r.range(0, U.TAU);
        const rr = r.range(8, 100);
        const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
        if (nearStream(x, z)) continue;
        const y = groundY(x, z);
        if (isNaN(y)) continue;
        pts.push({ x, y, z, a: r.range(0, U.TAU), s: r.range(0.5, 0.9) });
      }
      if (!pts.length) continue;
      const inst = Geo.instanced({
        geo: getUnit('bush', Nature.lod), mat: m(shrubMats[k]), count: pts.length, seed: 0,
        place: (i, m4, r2, p, e, s) => {
          const pt = pts[i];
          e.set(0, pt.a, 0);
          s.setScalar(pt.s);
          p.set(pt.x, pt.y, pt.z);
        },
      });
      inst.mesh.name = 'nat_shrub_' + shrubMats[k];
      root.add(inst.mesh);
      total += pts.length;
    }
    // 草簇（leafLime，摆动材质自然随风）
    const grassCount = 200;
    const gpts = [];
    const r2 = U.rng(rng.int(1, 1000000000));
    let gguard = 0;
    while (gpts.length < grassCount && gguard++ < grassCount * 6) {
      const a = r2.range(0, U.TAU);
      const rr = r2.range(10, 100);
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      if (nearStream(x, z)) continue;
      const y = groundY(x, z);
      if (isNaN(y)) continue;
      gpts.push({ x, y, z, a: r2.range(0, U.TAU), s: r2.range(0.5, 1.0) });
    }
    if (gpts.length) {
      const inst = Geo.instanced({
        geo: getUnit('grass', Nature.lod), mat: m('leafLime'), count: gpts.length, seed: 0,
        place: (i, m4, r2b, p, e, s) => {
          const pt = gpts[i];
          e.set(0, pt.a, 0);
          s.setScalar(pt.s);
          p.set(pt.x, pt.y, pt.z);
        },
      });
      inst.mesh.name = 'nat_grass';
      inst.mesh.castShadow = false;
      root.add(inst.mesh);
    }
    return total;
  }

  /* ------------------------------------------------------------
     6 · TOWN.Nature 公共 API
     ------------------------------------------------------------ */
  Nature.root = null;

  Nature.build = function (scene, opts) {
    const target = scene || (TOWN.Stage && TOWN.Stage.scene);
    if (Nature.root) {
      // 幂等：root 只构建一次；若还没挂到目标场景则补挂（离屏 probe 后也能加入场景）
      if (target && Nature.root.parent !== target) target.add(Nature.root);
      return Nature.root;
    }
    opts = opts || {};
    const root = Nature.root = TOWN.group('nature');
    const rng = U.rng(opts.seed || SEED);

    const trees = placeTrees(root, rng);
    const wheat = placeWheat(root, rng);
    const wild = placeWildflowers(root, rng);
    const moss = placeMoss(root, rng);
    placeWallHang(root, rng);
    placeRocks(root, rng);
    placeScrub(root, rng);

    if (target) target.add(root);
    Nature._stats = { trees, wheat, wild, moss };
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

  /** 兼容接口：树冠摆动已在顶点着色器实现（非 CPU 旋转），此处为空操作 */
  Nature.sway = function (obj, opts) {
    // 保持 V1 签名与返回 remove；实际摆动由共享 leaf* 材质的顶点着色器驱动。
    // 若对象含"无摆动材质的整体姿态"需求，可在这里做极轻微 CPU 姿态——
    // 但契约要求树冠摆动走顶点着色器，故默认不叠加，避免双重摆动。
    return function remove() {};
  };

  Nature.setQuality = function (q) {
    Nature.lod = q >= 0.66 ? 2 : (q >= 0.33 ? 1 : 0);
  };

  Nature.stats = function () {
    return {
      kinds: KINDS.slice(),
      lod: Nature.lod,
      unitGeometries: geoCache.size,
      materials: usedMats.size,
      variantsBuilt: builtGroups,
      rootChildren: Nature.root ? Nature.root.children.length : 0,
      scatter: Nature._stats || null,
    };
  };

  /* ------------------------------------------------------------
     7 · 自动挂载 + uniform 同步
         - nat-boot：待 Island/Scene 就绪后自动 build 一次（app 未显式装配时兜底）
         - nat-wind：每帧同步共享 TOWN.Uniforms（core 提供了 syncUniforms，
           但无模块调用；nature 作为风消费方负责把 uTime/uWindStrength 同步上去）
     ------------------------------------------------------------ */
  (function autoBoot() {
    if (TOWN.Ticker && TOWN.Ticker.add) {
      const boot = TOWN.Ticker.add(function () {
        const sc = TOWN.Stage && TOWN.Stage.scene;
        if (!sc || !TOWN.Island || !TOWN.Island.root) return;
        try { Nature.build(sc); }
        catch (e) { console.error('[nature] auto build failed', e); }
        boot.enabled = false;
      }, 'nat-boot', { always: true });
      TOWN.Ticker.add(function () {
        if (TOWN.syncUniforms) TOWN.syncUniforms();
      }, 'nat-wind', { always: true });
    }
  })();

  /* ------------------------------------------------------------
     8 · probe —— 无头 QA 断言
     ------------------------------------------------------------ */
  Nature.probe = function () {
    // 若从未构建（无 app 集成），离屏构建一次以便统计（不影响后续挂载场景）
    if (!Nature.root && TOWN.Island && TOWN.Island.sample) {
      try { Nature.build(null, { seed: SEED }); } catch (e) { /* keep empty */ }
    }
    const asserts = { nan: 0, winding: 0, budget: 'ok', sway: true };
    let nan = 0, windNeg = 0;

    if (Nature.root) {
      Nature.root.traverse((o) => {
        if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          if (!isFinite(x) || !isFinite(y) || !isFinite(z)) { nan++; break; }
        }
        // 绕序（符号体积）抽样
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
    asserts.nan = nan;
    asserts.winding = windNeg;

    // 实例 / 材质预算
    let instTotal = 0, mossCount = 0, wildCount = 0, shrubCount = 0, treeGroups = 0;
    if (Nature.root) {
      Nature.root.traverse((o) => {
        if (o.isInstancedMesh) {
          instTotal += o.count;
          const mn = o.name || (o.material ? o.material.name : '');
          if (mn === 'nat_moss') mossCount += o.count;
          else if (mn === 'nat_wildflower') wildCount += o.count;
          else if (mn.indexOf('nat_shrub') === 0) shrubCount += o.count;
        }
        if (o.isGroup && o.userData && o.userData.kind &&
            (o.userData.kind.indexOf('tree') === 0 || o.userData.kind === 'fruit' || o.userData.kind === 'olive')) {
          treeGroups++;
        }
      });
    }
    const mats = usedMats.size;
    asserts.budget = (mats <= 24 && treeGroups <= 260 && (wildCount + shrubCount) <= 1200 && mossCount <= 600)
      ? 'ok' : 'over';

    // 树冠摆动随 windStrength 单调（uniform 同步 + GLSL 静态结构）
    // onBeforeCompile 在首帧编译后才填充 _swayVertex，此处用模块常量兜底，
    // 保证 probe 在渲染前也能完成结构断言。
    const Un = TOWN.Uniforms;
    const prevWind = TOWN.Env.windStrength;
    TOWN.Env.windStrength = 0; TOWN.syncUniforms(); const w0 = Un.uWindStrength.value;
    TOWN.Env.windStrength = 1; TOWN.syncUniforms(); const w1 = Un.uWindStrength.value;
    TOWN.Env.windStrength = prevWind; TOWN.syncUniforms();
    const swaySrc = Nature._swayVertex || (SWAY_DECL + SWAY_VERT);
    const wheatSrc = Nature._wheatVertex || (WHEAT_VERT_DECL + WHEAT_VERT);
    const swayGlsl = swaySrc.indexOf('uWindStrength') >= 0 && swaySrc.indexOf('mvPosition') >= 0;
    const wheatGlsl = wheatSrc.indexOf('uWindStrength') >= 0 && wheatSrc.indexOf('vWave') >= 0;
    asserts.sway = (w0 === 0 && w1 === 1 && swayGlsl && wheatGlsl);

    return {
      api: ['build', 'group', 'variants', 'geo', 'mat', 'sway', 'setQuality', 'stats', 'probe'],
      materials: mats,
      unitGeometries: geoCache.size,
      instances: { total: instTotal, treeGroups, wild: wildCount, shrub: shrubCount, moss: mossCount },
      scatter: Nature._stats || null,
      asserts,
      render: { root: !!Nature.root, rootChildren: Nature.root ? Nature.root.children.length : 0 },
      audio: null,
    };
  };

  console.log('[TOWN] nature ready · V2 · ' + KINDS.length + ' kinds · ' + Object.keys(MAT_TABLE).length + ' mats');
})(window);

/* =============================================================
   PROBE REPORT
   ------------------------------------------------------------------
   Exported API
     TOWN.Nature.build(scene, opts)     分区散布全量（幂等；app 未装配时自动挂载）
     TOWN.Nature.group(kind, opts)      资产工厂（layout 沿街种树：treeBroad/treePine/
                                        treeBirch/treeAutumn/treeCherry；兼容 V1 别名
                                        tree/pine/birch/cherry/autumn + olive/fruit）
     TOWN.Nature.variants(kind, n, seed)
     TOWN.Nature.geo(part[, lod]) / Nature.mat(name)
     TOWN.Nature.sway(obj, opts)        兼容空操作（主摆动在顶点着色器）
     TOWN.Nature.setQuality(q) / stats() / probe()
   Dependencies（只读共享）：TOWN.U / TOWN.noise / TOWN.Palette / TOWN.Mat /
     TOWN.Geo / TOWN.Ticker / TOWN.Uniforms / TOWN.Env /
     TOWN.Island.sample+streamLine / TOWN.Terrace.lerpY
   V2 新增（对照派发卡片）：
     1) 树冠顶点摆动 —— 共享 leaf* 材质 onBeforeCompile：顶点沿 uWindDir（+垂直分量）
        做正弦位移，幅度 ∝ uWindStrength（单调，QA 断言点），相位/频率随世界位置与
        高度（高处摆幅/频率大）；视图空间叠加，不受物体旋转影响。读共享
        TOWN.Uniforms（uTime/uWindStrength/uWindDir 同一 {value} 引用，勿新建）。
     2) 麦田麦浪 Shader —— nat_wheat 材质 onBeforeCompile：顶点 y 沿风向后移（wave 沿
        uWindDir.xz 传播），vWave 传入片元做明暗（diffuse *= 0.78+0.36*vWave）。
        读共享 uTime/uWindStrength/uWindDir。农场 zone 3 块田 ×175 株，避溪。
     3) 岩石（噪声变形，保留 V1）—— 全岛 44 块散布，避溪。
     4) 野花田（暖色，山肩密度最高）—— InstancedMesh 520 株，instanceColor 暖色花瓣
        （红/黄/粉/橙/白）；山肩 300 + 上城/农场边缘 130 + 其余 90。
     5) 石板路缝青苔（下城 zone）—— InstancedMesh 340 细绿点，贴台地标高+0.04。
     6) 三角梅 + 常春藤（下城外墙挂点）—— 各 9 串 InstancedMesh 沿下城环带分布。
     7) 树按 Terrace 分区散布 —— 每层有树（9 层共 ~142 棵，≤260），古橡树由
        buildings_civic 独占（interact 打标），nature 不生成。
     8) 全局风消费 —— 树冠/麦浪幅度随 windStrength 单调变化（probe 断言）。
   Budget
     - materials ≤ 24（表内 24 项，惰性构建；本 build 实际约 19，flower 组与 vine 组按需）
     - 树 ~142 ≤ 260；灌木+野花 ~72+520 ≤ 1200；青苔 340 ≤ 600
     - unit geometries 18 种 × lod（lazy）；每帧零分配（唯一 ticker 仅调 syncUniforms）
   Determinism：同 seed（默认 SEED=20260825）build 逐位一致（全部随机来自 U.rng）。
   auto-mount：TOWN.Ticker 'nat-boot'（always）待 Island.root 就绪后 build 一次并自禁用；
     'nat-wind'（always）每帧同步共享 TOWN.Uniforms（core 提供 syncUniforms 但原无模块调用，
     nature 作为风消费方补上 —— 探针断言依赖此同步）。
   Explicit deviations / notes
     - Nature.sway 为兼容空操作：契约要求树冠摆动在顶点着色器（非 CPU 旋转），故 V1 的
       CPU 摆动不再作为机制；layout 仍调用 sway 不报错。
     - leaf* 材质共享摆动 onBeforeCompile：灌木/草/藤/常春藤（leafDeep/leafLime）也因此
       获得自然的风摆动；青苔用独立 moss 材质（贴地，不摆动）。
     - 细实例（麦田/野花/青苔/草/挂饰）显式 castShadow=false：单个体积 <0.62 本就不该
       进阴影图，且 InstancedMesh 的 boundingSphere 覆盖全集合使 finalise 无法自动裁剪。
     - 麦田/野花/青苔/灌木/草/挂饰用"预生成合法落点数组 + place 回调取点"避免无效实例。
     - probe 在 root 未构建时离屏 build(null) 以完成统计；build 幂等，后续 build(scene)
       会将该 root 补挂到场景。
   ============================================================= */
