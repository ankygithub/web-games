/* =============================================================
   九层台地·星屿箱庭
   island.js — 大岛高度场 + 海面 + 远处小岛 + 溪线（terrain + sea）
   -------------------------------------------------------------
   TOWN.Island
     sample(x, z[, out])  -> { y, land, zoneId, terraceY, d }  单一解析高度场
     build(scene[, opts]) -> THREE.Group                        地形网格 + 海面
     flatSpot(x,z,w,d,rot) -> { ok, y, spread, zoneId }
     streamLine            -> [{x,y,z}...]  溪线（山肩→港口→海，单调下降）
     heightTex / islandRadius / seaLevel / stats()
   -------------------------------------------------------------
   设计：
   · 海岸线 = 手工径向多边形（谐波 + 域噪声扰动）+ 两处手工雕刻港湾/海湾。
   · 九层台地：读 Terrace.zones（全项目唯一真源），标高 = 所属 zone.y，
     台地间形成挡土墙/崖壁（陡坡顶点色读作岩石）。
   · 溪线 streamLine：山泉源(山肩 Y≈18) → 农场/上城/集市/下城 → 港口 → 海，
     y 单调不增；water.js 消费它生成三级跌水。
   · 小岛浮大海：近海(半径~220 波浪) + 远洋大平环(→2400) + 远处岛丘剪影。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const P = TOWN.Palette;
  const Mat = TOWN.Mat;
  const Terrace = TOWN.Terrace;

  const Island = TOWN.Island = {};

  /* ------------------------------------------------------------
     0 · constants
     ------------------------------------------------------------ */
  const SEED = 20260825;          // 项目种子（与文档一致）
  const SEA_LEVEL = 0;
  const R_ISLAND = 104;           // 名义岛屿半径（海岸线中线）
  const TERRAIN_EXTENT = 118;     // 地形网格半宽（陆地 + 浅水海床）
  const SEA_RADIUS = 220;         // 近海面圆半径（波浪/泡沫材质）
  const SEABED_DEPTH = 3.2;
  const HILL_TOP = 33;            // 最高点（山顶 32 + 峰顶）
  const SEA_MIN = -3.2;
  const SEA_MAX = 35.0;
  const ZONE_BLEND = 3.0;         // 台地间过渡带宽度

  /* 手工雕刻的两个水湾 */
  const HARBOUR_A = -0.85, HARBOUR_W = 0.24, HARBOUR_D = 0.36; // 大港湾（西南，港口）
  const COVE_A = 2.30, COVE_W = 0.15, COVE_D = 0.20;           // 小海湾（东北）

  /* 远处小岛（岛丘剪影，留海面空隙） */
  const FAR_ISLES = [
    { x: 0, z: 300, r: 34, h: 14 },
    { x: -260, z: -160, r: 26, h: 10 },
    { x: 240, z: -220, r: 22, h: 8 },
    { x: 120, z: -360, r: 18, h: 7 },
  ];

  Island.seaLevel = SEA_LEVEL;
  Island.islandRadius = R_ISLAND;
  Island.radius = R_ISLAND;
  Island.extent = TERRAIN_EXTENT;
  Island.seaRadius = SEA_RADIUS;

  /* ------------------------------------------------------------
     1 · 溪线 streamLine —— 山泉源(山肩) → 港口 → 海（y 单调不增）
         water.js 消费它生成三级跌水。角度 A0 固定（东南侧）。
     ------------------------------------------------------------ */
  const STREAM_A = -2.35;
  function streamPt(r, y) {
    return { x: Math.cos(STREAM_A) * r, y: y, z: Math.sin(STREAM_A) * r };
  }
  Island.streamLine = [
    streamPt(13.5, 26.0),  // 山泉源（山肩，新 y≈27）
    streamPt(16.0, 25.0),  // 山肩
    streamPt(20.0, 22.0),  // 农场
    streamPt(24.5, 18.0),  // 上城
    streamPt(29.0, 15.0),  // 车站上沿
    streamPt(34.0, 14.0),  // 车站
    streamPt(44.0, 10.0),  // 集市（瀑布上沿）
    streamPt(57.0, 6.0),   // 广场
    streamPt(73.0, 3.0),   // 下城（磨坊潭）
    streamPt(93.0, 1.0),   // 港口
    streamPt(104.0, 0.6),  // 河口入海
    streamPt(150.0, 0.0),  // 海
  ];
  /* 溪流在 xz 平面最近距离（供 Island.sample 切溪床） */
  function streamDistSq(x, z) {
    let best = Infinity;
    const L = Island.streamLine;
    for (let i = 0; i < L.length - 1; i++) {
      const p = L[i], q = L[i + 1];
      const px = q.x - p.x, pz = q.z - p.z;
      const len2 = px * px + pz * pz || 1e-6;
      let t = ((x - p.x) * px + (z - p.z) * pz) / len2;
      t = U.clamp(t, 0, 1);
      const cx = p.x + px * t, cz = p.z + pz * t;
      const dx = x - cx, dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
    }
    return best;
  }
  /* 溪床半宽（越往下游越宽） */
  Island.streamBedHalfWidth = function (y) {
    return U.lerp(0.8, 2.6, U.clamp((y - 0) / 19, 0, 1));
  };

  /* ------------------------------------------------------------
     2 · 海岸线 —— 稠密径向 LUT（有机、确定性）
     ------------------------------------------------------------ */
  const COAST_N = 512;
  const coastR = new Float32Array(COAST_N);

  (function buildCoast() {
    const noise = TOWN.makeNoise(SEED ^ 0x51ab3);
    const wrap = (d) => Math.atan2(Math.sin(d), Math.cos(d));
    for (let i = 0; i < COAST_N; i++) {
      const a = (i / COAST_N) * U.TAU;
      let r = R_ISLAND * (
        1.00
        + 0.15 * Math.sin(3 * a + 0.8)
        + 0.10 * Math.sin(5 * a + 2.1)
        + 0.07 * Math.sin(2 * a + 4.2)
        + 0.05 * Math.sin(7 * a + 1.3)
      );
      r *= 1 + 0.13 * noise.n2(a * 1.7, 7.3);
      const g1 = wrap(a - HARBOUR_A);
      r *= 1 - HARBOUR_D * Math.exp(-(g1 * g1) / (2 * HARBOUR_W * HARBOUR_W));
      const g2 = wrap(a - COVE_A);
      r *= 1 - COVE_D * Math.exp(-(g2 * g2) / (2 * COVE_W * COVE_W));
      r *= 1 + 0.06 * noise.n2(a * 5.1, 21.7);
      coastR[i] = r;
    }
  })();

  function coastRadius(a) {
    a = U.mod(a, U.TAU);
    const f = (a / U.TAU) * COAST_N;
    const i0 = f | 0;
    const t = f - i0;
    const i1 = (i0 + 1) % COAST_N;
    return coastR[i0] * (1 - t) + coastR[i1] * t;
  }

  /* ------------------------------------------------------------
     3 · 起伏噪声 + 台地包络
     ------------------------------------------------------------ */
  const reliefNoise = TOWN.makeNoise(SEED ^ 0x7c1e5);
  function reliefAt(x, z) {
    return reliefNoise.fbm(x * 0.03, z * 0.03, 3, 2.03, 0.5);
  }

  /**
   * terraceYAt(r, a) —— 九层台地标高。
   * 每层一个平台（zone.y），层间过渡带 ZONE_BLEND 内做 smoothstep 混合，
   * 形成挡土墙/崖壁；叠加确定性轻微起伏保证有机感。
   */
  function terraceYAt(r, a) {
    const zone = Terrace.byRadius(r);
    const idx = Terrace.zoneIndex(zone.id);
    let y = zone.y;
    // 层间过渡：向外看低层，向内看高层
    const inner = Terrace.zones[Math.min(8, idx + 1)];
    const outer = Terrace.zones[Math.max(0, idx - 1)];
    // 向高层过渡（r 减小）
    if (inner && r < zone.rMin + ZONE_BLEND && inner.y > zone.y) {
      const t = U.smoothstep(zone.rMin, zone.rMin - ZONE_BLEND, r);
      y = U.lerp(zone.y, inner.y, t);
    }
    // 向低层过渡（r 增大）
    if (outer && r > zone.rMax - ZONE_BLEND && outer.y < zone.y) {
      const t = U.smoothstep(zone.rMax, zone.rMax + ZONE_BLEND, r);
      y = U.lerp(zone.y, outer.y, t);
    }
    // 轻微起伏（海岸带抑制，保证港口/街道平整）
    y += reliefAt(Math.cos(a) * r, Math.sin(a) * r) * 0.16 * U.smoothstep(0.6, 4.0, r - zone.rMin + 4);
    return y;
  }

  /* ------------------------------------------------------------
     4 · 唯一解析高度场 terrainAt
         （溪床切割：溪线附近返回溪床标高，切出台地缺口）
     ------------------------------------------------------------ */
  const _s = { y: 0, land: false, zoneId: 'sea', terraceY: 0, d: 0 };

  function terrainAt(x, z, out) {
    out = out || _s;
    const a = Math.atan2(z, x);
    const r = Math.hypot(x, z);
    const R = coastRadius(a);
    if (r < R) {
      const d = R - r;
      let y = terraceYAt(r, a);
      // 溪床切割
      const sd2 = streamDistSq(x, z);
      const bedW = Island.streamBedHalfWidth(y);
      if (sd2 < bedW * bedW) {
        const t = U.smoothstep(bedW * bedW, bedW * bedW * 0.2, sd2);
        // 溪床比台地低 0.35~1.2（下游更深）
        const cut = U.lerp(0.35, 1.2, U.clamp(y / 19, 0, 1));
        y -= cut * t;
      }
      const zone = Terrace.byRadius(r);
      out.y = y; out.land = true; out.zoneId = zone.id; out.terraceY = zone.y; out.d = d;
      return out;
    }
    // 水域：先查远处岛丘（剪影），再给浅滩-深海床
    for (let i = 0; i < FAR_ISLES.length; i++) {
      const isl = FAR_ISLES[i];
      const dx = x - isl.x, dz = z - isl.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < isl.r * isl.r) {
        const d = Math.sqrt(d2);
        const h = isl.h * (1 - U.smoothstep(0, isl.r, d));
        if (h > 0.05) {
          out.y = h; out.land = true; out.zoneId = 'sea'; out.terraceY = 0; out.d = isl.r - d;
          return out;
        }
      }
    }
    const shelf = U.smoothstep(0, 7, r - R);
    out.y = -SEABED_DEPTH * shelf; out.land = false; out.zoneId = 'sea'; out.terraceY = 0; out.d = -(r - R);
    return out;
  }

  Island.sample = function (x, z, out) { return terrainAt(x, z, out); };
  Island.sampleHeight = function (x, z) { return terrainAt(x, z, _s).y; };

  /* ------------------------------------------------------------
     5 · flatSpot —— 布局引擎可放置性检测
     ------------------------------------------------------------ */
  Island.flatSpot = function (x, z, w, d, rot) {
    rot = rot || 0;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const hw = w / 2, hd = d / 2;
    const pts = [
      [x, z],
      [x + cos * hw - sin * hd, z + sin * hw + cos * hd],
      [x - cos * hw + sin * hd, z - sin * hw - cos * hd],
      [x + cos * hw + sin * hd, z + sin * hw - cos * hd],
      [x - cos * hw - sin * hd, z - sin * hw + cos * hd],
      [x + cos * hw, z + sin * hw],
      [x - cos * hw, z - sin * hw],
      [x + sin * hd, z - cos * hd],
      [x - sin * hd, z + cos * hd],
    ];
    let minY = Infinity, maxY = -Infinity;
    const zoneCount = {};
    for (let i = 0; i < pts.length; i++) {
      const s = terrainAt(pts[i][0], pts[i][1], _s);
      if (!s.land) return { ok: false, y: 0, spread: Infinity, zoneId: 'sea' };
      if (s.y < minY) minY = s.y;
      if (s.y > maxY) maxY = s.y;
      zoneCount[s.zoneId] = (zoneCount[s.zoneId] || 0) + 1;
    }
    let zoneId = 'port', tc = 0;
    for (const k in zoneCount) if (zoneCount[k] > tc) { tc = zoneCount[k]; zoneId = k; }
    const spread = maxY - minY;
    const ok = spread < 1.2;
    return { ok, y: (minY + maxY) / 2, spread, zoneId };
  };

  /* ------------------------------------------------------------
     6 · 顶点色 —— 按层级 / 坡度 / 海岸沙滩 / 岩石
     ------------------------------------------------------------ */
  const zoneGrass = {
    port: P.stone, lower: P.grass, plaza: P.grass, market: P.grass,
    station: P.grassDark, upper: P.grassDark, farm: P.grassDry,
    shoulder: P.grassDry, summit: P.grass,
  };
  function colorVertex(c, c2, x, z, y, land, zoneId, slope, d) {
    if (!land) {
      c.set(P.sandWet); c2.set(P.soilDark);
      c.lerp(c2, U.clamp(-y / SEABED_DEPTH, 0, 1) * 0.9);
      return;
    }
    c.set(zoneGrass[zoneId] || P.grass);
    // 海岸沙滩带
    const beachF = U.smoothstep(0.8, 3.4, d);
    c2.set(P.sand);
    c.lerp(c2, (1 - beachF) * 0.82);
    // 山顶岩石
    if (zoneId === 'summit' && y > 18) {
      c2.set(P.rock);
      c.lerp(c2, U.smoothstep(18, 20, y) * 0.4);
    }
    // 陡坡（台地壁/溪床）读作岩石
    if (slope > 0.32) {
      c2.set(P.rock);
      c.lerp(c2, U.smoothstep(0.32, 1.1, slope) * 0.85);
    }
    // 溪床读作土壤
    const sd2 = streamDistSq(x, z);
    const bedW = Island.streamBedHalfWidth(y);
    if (sd2 < bedW * bedW) {
      c2.set(P.soilDark);
      c.lerp(c2, U.smoothstep(bedW * bedW, bedW * bedW * 0.3, sd2) * 0.9);
    }
    // 确定性轻微斑驳
    c.offsetHSL(0, 0, (U.hash(x * 1.7, z * 1.3) - 0.5) * 0.05);
  }

  /* ------------------------------------------------------------
     7 · 地形网格
     ------------------------------------------------------------ */
  function buildTerrain(res) {
    const extent = TERRAIN_EXTENT;
    const cells = Math.max(16, Math.round((extent * 2) / res));
    const vx = cells + 1;
    const span = extent * 2;
    const step = span / cells;
    const n = vx * vx;

    const hy = new Float32Array(n);
    const landA = new Uint8Array(n);
    const zoneA = new Array(n);
    const depthA = new Float32Array(n);

    for (let iz = 0; iz < vx; iz++) {
      const z = -extent + span * (iz / cells);
      for (let ix = 0; ix < vx; ix++) {
        const x = -extent + span * (ix / cells);
        const s = terrainAt(x, z, _s);
        const k = iz * vx + ix;
        hy[k] = s.y; landA[k] = s.land ? 1 : 0; zoneA[k] = s.zoneId; depthA[k] = s.d;
      }
    }

    const col = new Float32Array(n * 3);
    const cA = new T.Color(), cB = new T.Color();
    for (let iz = 0; iz < vx; iz++) {
      const z = -extent + span * (iz / cells);
      for (let ix = 0; ix < vx; ix++) {
        const x = -extent + span * (ix / cells);
        const k = iz * vx + ix;
        const hl = ix > 0 ? hy[k - 1] : hy[k];
        const hr = ix < vx - 1 ? hy[k + 1] : hy[k];
        const hu = iz > 0 ? hy[k - vx] : hy[k];
        const hd = iz < vx - 1 ? hy[k + vx] : hy[k];
        const slope = Math.max(Math.abs(hr - hl), Math.abs(hd - hu)) / (2 * step);
        colorVertex(cA, cB, x, z, hy[k], landA[k], zoneA[k], slope, depthA[k]);
        col[k * 3] = cA.r; col[k * 3 + 1] = cA.g; col[k * 3 + 2] = cA.b;
      }
    }

    const pos = new Float32Array(n * 3);
    for (let iz = 0; iz < vx; iz++) {
      const z = -extent + span * (iz / cells);
      for (let ix = 0; ix < vx; ix++) {
        const k = iz * vx + ix;
        pos[k * 3] = -extent + span * (ix / cells);
        pos[k * 3 + 1] = hy[k];
        pos[k * 3 + 2] = z;
      }
    }

    const idx = [];
    for (let iz = 0; iz < cells; iz++) {
      for (let ix = 0; ix < cells; ix++) {
        const a = iz * vx + ix, b = a + 1, c = a + vx, d = c + 1;
        idx.push(a, d, b, a, c, d);
      }
    }

    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('color', new T.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();

    const mesh = TOWN.mesh(geo,
      Mat.std(0xffffff, { vertexColors: true, flat: true, rough: 0.95, metal: 0, name: 'island_terrain' }));
    mesh.name = 'island_terrain';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  /* ------------------------------------------------------------
     8 · 烘焙高度纹理（CPU/GPU 同源，海面着色读它）
     ------------------------------------------------------------ */
  Island.heightTex = null;
  function bakeHeightTex() {
    if (Island.heightTex) return Island.heightTex;
    const N = 256;
    const half = SEA_RADIUS;
    const span = half * 2;
    const data = new Uint8Array(N * N * 4);
    for (let iy = 0; iy < N; iy++) {
      for (let ix = 0; ix < N; ix++) {
        const x = -half + span * (ix / (N - 1));
        const z = -half + span * (iy / (N - 1));
        const s = terrainAt(x, z, _s);
        const o = (iy * N + ix) * 4;
        data[o] = Math.round(U.clamp((s.y - SEA_MIN) / (SEA_MAX - SEA_MIN), 0, 1) * 255);
        data[o + 1] = s.land ? 255 : 0;
        data[o + 2] = 0;
        data[o + 3] = 255;
      }
    }
    const tex = new T.DataTexture(data, N, N, T.RGBAFormat);
    tex.minFilter = T.LinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    Island.heightTex = tex;
    return tex;
  }

  /* ------------------------------------------------------------
     9 · 海面
     ------------------------------------------------------------ */
  let seaTime = null;

  const SEA_GLSL = {
    decl: '\n' +
      'uniform sampler2D uHeightTex;\n' +
      'uniform float uHalf;\n' +
      'uniform float uMinY;\n' +
      'uniform float uMaxY;\n' +
      'uniform float uTime;\n' +
      'uniform vec3 uDeep;\n' +
      'uniform vec3 uShallow;\n' +
      'uniform vec3 uFoam;\n' +
      'varying vec3 vWPos;\n',
    main: '\n' +
      '  vec2 suv = (vWPos.xz / (2.0 * uHalf)) + 0.5;\n' +
      '  vec4 sht = texture2D(uHeightTex, suv);\n' +
      '  float sLand = sht.g;\n' +
      '  float sY = mix(uMinY, uMaxY, sht.r);\n' +
      '  float sDepth = clamp((0.0 - sY) / ' + SEABED_DEPTH + ', 0.0, 1.0);\n' +
      '  float sFoam = (1.0 - smoothstep(0.02, 0.2, sDepth));\n' +
      '  sFoam *= 0.7 + 0.3 * sin(vWPos.x * 0.9 + uTime * 1.5) * sin(vWPos.z * 0.7 + uTime * 1.2);\n' +
      '  vec3 sCol = mix(uShallow, uDeep, smoothstep(0.08, 0.65, sDepth));\n' +
      '  sCol = mix(sCol, uFoam, sFoam * 0.55);\n' +
      '  diffuseColor.rgb = sCol;\n' +
      '  diffuseColor.a = mix(0.62, 0.97, smoothstep(0.05, 0.6, sDepth));\n' +
      '  if (sLand > 0.5) discard;\n',
    normal: '\n' +
      '  float we = 0.45;\n' +
      '  float hx = (0.12 * sin((vWPos.x + we) * 0.55 + uTime * 1.1) * cos(vWPos.z * 0.4 + uTime * 0.8))\n' +
      '           - (0.12 * sin((vWPos.x - we) * 0.55 + uTime * 1.1) * cos(vWPos.z * 0.4 + uTime * 0.8));\n' +
      '  float hz = (0.10 * cos(vWPos.x * 0.7 + uTime * 0.9) * sin((vWPos.z + we) * 0.6 + uTime * 1.3))\n' +
      '           - (0.10 * cos(vWPos.x * 0.7 + uTime * 0.9) * sin((vWPos.z - we) * 0.6 + uTime * 1.3));\n' +
      '  vec3 sN = normalize(vec3(hx / (2.0 * we), 2.0, hz / (2.0 * we)));\n' +
      '  normal = normalize(mix(normal, sN, 0.65));\n',
  };

  function makeSeaMaterial() {
    const key = 'island|sea';
    if (Mat.all && Mat.all.has(key)) return Mat.all.get(key);
    const m = new T.MeshStandardMaterial({
      color: P.water,
      transparent: true,
      opacity: 0.88,
      roughness: 0.18,
      metalness: 0.0,
      envMapIntensity: 1.35,
      depthWrite: false,
    });
    m.name = 'island_sea';
    const deep = new T.Color(P.waterDeep);
    const shallow = new T.Color(P.waterShallow);
    const foam = new T.Color(P.foam);
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uHeightTex = { value: Island.heightTex };
      shader.uniforms.uHalf = { value: SEA_RADIUS };
      shader.uniforms.uMinY = { value: SEA_MIN };
      shader.uniforms.uMaxY = { value: SEA_MAX };
      shader.uniforms.uTime = { value: 0 };
      shader.uniforms.uDeep = { value: deep };
      shader.uniforms.uShallow = { value: shallow };
      shader.uniforms.uFoam = { value: foam };
      seaTime = shader.uniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>' + SEA_GLSL.decl)
        .replace('#include <project_vertex>',
          'vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#include <project_vertex>');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>' + SEA_GLSL.decl)
        .replace('#include <color_fragment>', '#include <color_fragment>' + SEA_GLSL.main)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>' + SEA_GLSL.normal);
    };
    if (Mat.all) Mat.all.set(key, m);
    return m;
  }

  function buildSea() {
    const grp = TOWN.group('sea');
    // 近海
    const geo = new T.CircleGeometry(SEA_RADIUS, 72);
    geo.rotateX(-Math.PI / 2);
    const mesh = new T.Mesh(geo, makeSeaMaterial());
    mesh.name = 'island_sea';
    mesh.position.y = 0.1;
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    grp.add(mesh);
    Island.seaMesh = mesh;

    // 远洋大平环（→2400，廉价无波浪）
    const farMat = Mat.std(P.waterDeep, { rough: 0.22, metal: 0.05, name: 'seaFar' });
    const far = new T.Mesh(new T.RingGeometry(SEA_RADIUS + 2, 2400, 64, 4), farMat);
    far.rotation.x = -Math.PI / 2;
    far.position.y = -0.15;
    far.renderOrder = 0;
    far.frustumCulled = false;
    grp.add(far);
    Island.seaFar = far;

    // 远处岛丘剪影（静态，带简单海床）
    const isleMat = Mat.std(P.rockDark, { flat: true, rough: 1, name: 'farIsle' });
    for (let i = 0; i < FAR_ISLES.length; i++) {
      const isl = FAR_ISLES[i];
      const g = new T.ConeGeometry(isl.r, isl.h * 2.2, 24, 4);
      g.translate(0, isl.h, 0);
      const m = new T.Mesh(g, isleMat);
      m.position.set(isl.x, 0, isl.z);
      m.rotation.y = isl.x * 0.3;
      m.castShadow = false;
      grp.add(m);
    }
    return grp;
  }

  if (TOWN.Ticker && TOWN.Ticker.add) {
    TOWN.Ticker.add((dt, elapsed) => {
      if (seaTime) seaTime.value = elapsed;
    }, 'island-sea', { always: true });
  }

  /* ------------------------------------------------------------
     10 · build + stats
     ------------------------------------------------------------ */
  Island.stats = function () {
    const g = Island.terrainMesh ? Island.terrainMesh.geometry : null;
    return {
      tris: g ? (g.index ? g.index.count / 3 : g.attributes.position.count / 3) : 0,
      verts: g ? g.attributes.position.count : 0,
      materials: (Island.terrainMesh ? 1 : 0) + (Island.seaMesh ? 1 : 0),
      landFraction: Island._landFraction || 0,
      zoneFraction: Island._zoneFraction || null,
      streamLinePts: Island.streamLine.length,
      islandRadius: R_ISLAND,
    };
  };

  Island.build = function (scene, opts) {
    opts = opts || {};
    if (Island.root && Island.root.parent) Island.root.parent.remove(Island.root);

    bakeHeightTex();

    const q = (TOWN.Env && TOWN.Env.quality) || 'high';
    const res = opts.resolution || (q === 'low' ? 2.4 : q === 'mid' ? 1.6 : 1.0);

    const terrain = buildTerrain(res);
    const sea = buildSea();

    const root = TOWN.group('island');
    root.add(terrain);
    root.add(sea);

    const target = scene || (TOWN.Stage && TOWN.Stage.scene);
    if (target) target.add(root);

    Island.root = root;
    Island.terrainMesh = terrain;

    // 九层台地分布统计（QA 框 [-104,104]）
    let landN = 0, totalN = 0;
    const zoneN = {};
    for (const z of Terrace.zones) zoneN[z.id] = 0;
    const S = 64;
    for (let iy = 0; iy <= S; iy++) {
      const z = -104 + (208 / S) * iy;
      for (let ix = 0; ix <= S; ix++) {
        const x = -104 + (208 / S) * ix;
        const s = terrainAt(x, z, _s);
        totalN++;
        if (s.land) { landN++; zoneN[s.zoneId] = (zoneN[s.zoneId] || 0) + 1; }
      }
    }
    Island._landFraction = landN / totalN;
    Island._zoneFraction = zoneN;

    return root;
  };

  console.log('[TOWN] island ready · radius ' + R_ISLAND + ' · 9 terraces');
})(window);
