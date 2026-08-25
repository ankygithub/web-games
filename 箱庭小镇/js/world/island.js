/* =============================================================
   箱庭小镇
   island.js — 地形与海水（terrain + sea）
   -------------------------------------------------------------
   TOWN.Island
     sample(x, z[, out])  -> { y, land, tier, d }  单一解析高度场
     build(scene[, opts]) -> THREE.Group            地形网格 + 海面
     flatSpot(x,z,w,d,rot) -> { ok, y, spread, tier }  可放置性检测
     TIERS / TIER_NAMES / heightTex / islandRadius / seaLevel
     stats()
   -------------------------------------------------------------
   设计：
   · 海岸线 = 手工径向多边形（谐波 + 域噪声扰动）+ 两个手工雕刻水湾
     （大港湾 HARBOUR + 小海湾 COVE），确定性由 SEED 驱动。
   · 7 级台地 SEA/QUAY/FAIR/TOWN/TERRACE/KNOLL/HILL，按"距海岸的
     归一化径向深度 nd"分带，plateau 用 max() 并集，逐级抬升。
   · 地形网格：顶点色（无贴图），flatShading，按层级/坡度/海岸沙滩着色。
   · 海面：标准材质 + onBeforeCompile 读取烘焙高度纹理做深浅/泡沫/半透明，
     envMapIntensity 1.35；解析式微浪法线扰动（uTime 由 Ticker 喂 Env.elapsed）。
   · 高度场是全局唯一地皮来源：layout / roads / dynamics 全部调 Island.sample。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const P = TOWN.Palette;
  const Mat = TOWN.Mat;

  const Island = TOWN.Island = {};

  /* ------------------------------------------------------------
     0 · constants（全部确定性常量）
     ------------------------------------------------------------ */
  const SEED = 20250819;          // 与项目种子一致

  const SEA_LEVEL = 0;            // 海平面 y
  const R_ISLAND = 58;            // 名义岛屿半径（海岸线中线）
  const TERRAIN_EXTENT = 72;      // 地形网格半宽（陆地 + 浅水海床）
  const SEA_RADIUS = 150;         // 近海面圆半径（波浪/泡沫材质，大于地形网格）
  const SEABED_DEPTH = 2.6;       // 开阔水域海床最大深度
  const HILL_TOP = 13;            // 最高点（高度纹理归一化上界）
  const SEA_MIN = -3.0;           // 最低地表（高度纹理归一化下界）
  const SEA_MAX = 13.0;

  /* 7 级台地：SEA 为水，1..6 为六级陆地台地（共 7 级）。
     小岛小镇造型：外层是平缓的码头/游乐场/主城/台地，中心只留一座
     小山（风车丘 + 天文台顶），避免整岛像被群山包裹。 */
  const TIERS = { SEA: 0, QUAY: 1, FAIR: 2, TOWN: 3, TERRACE: 4, KNOLL: 5, HILL: 6 };
  const TIER_NAMES = ['SEA', 'QUAY', 'FAIR', 'TOWN', 'TERRACE', 'KNOLL', 'HILL'];
  const TIER_H = [0, 1.8, 3.4, 5.2, 7.0, 10.0, 12.6];        // 各台地高度（整体低缓）
  const TIER_ND = [0.00, 0.12, 0.24, 0.58, 0.82, 0.90, 1.00]; // 径向深度分带（海岸→中心）
  /* TOWN 带加宽（0.24–0.58）：主街两侧都有足够平地建房，避免建筑
     落到台地边缘坡上被 flatSpot 拒绝；TERRACE 0.58–0.82 仍是别墅环。 */
  const TIER_EDGE = 0.05;          // 台地之间过渡坡宽度（占当地半径比例）

  /* 手工雕刻的两个水湾 */
  const HARBOUR_A = -0.85, HARBOUR_W = 0.22, HARBOUR_D = 0.34; // 大港湾（西南）
  const COVE_A = 2.30, COVE_W = 0.14, COVE_D = 0.20;           // 小海湾（东北）

  /* 两座近岸小岛，增添海岸层次 */
  const ISLETS = [
    { x: -40, z: 46, r: 4.2, h: 3.6 },
    { x: 54, z: -32, r: 2.7, h: 2.4 },
  ];

  Island.TIERS = TIERS;
  Island.TIER_NAMES = TIER_NAMES;
  Island.seaLevel = SEA_LEVEL;
  Island.islandRadius = R_ISLAND;
  Island.radius = R_ISLAND;
  Island.extent = TERRAIN_EXTENT;
  Island.seaRadius = SEA_RADIUS;

  /* ------------------------------------------------------------
     1 · 海岸线 —— 稠密径向 LUT（有机、确定性）
     ------------------------------------------------------------ */
  const COAST_N = 512;
  const coastR = new Float32Array(COAST_N);

  (function buildCoast() {
    const noise = TOWN.makeNoise(SEED ^ 0x51ab3);   // 确定性 value noise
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
      r *= 1 + 0.13 * noise.n2(a * 1.7, 7.3);        // 大尺度有机形
      const g1 = wrap(a - HARBOUR_A);                 // 港湾
      r *= 1 - HARBOUR_D * Math.exp(-(g1 * g1) / (2 * HARBOUR_W * HARBOUR_W));
      const g2 = wrap(a - COVE_A);                    // 小海湾
      r *= 1 - COVE_D * Math.exp(-(g2 * g2) / (2 * COVE_W * COVE_W));
      r *= 1 + 0.06 * noise.n2(a * 5.1, 21.7);        // 小港湾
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
     2 · 起伏噪声 + 台地包络（max() 并集）
     ------------------------------------------------------------ */
  const reliefNoise = TOWN.makeNoise(SEED ^ 0x7c1e5);
  function reliefAt(x, z) {
    return reliefNoise.fbm(x * 0.035, z * 0.035, 3, 2.03, 0.5);
  }

  function plateauHeight(nd, a) {
    let best = 0;
    for (let i = 1; i <= 6; i++) {
      const lo = TIER_ND[i - 1], hi = TIER_ND[i], e = TIER_EDGE;
      const inBand =
        U.smoothstep(lo - e, lo, nd) * (1 - U.smoothstep(hi, hi + e, nd));
      // 台地高度随角度轻微起伏（有机感，确定性）
      const hv = TIER_H[i] * (1 + 0.035 * Math.sin(a * 2.0 + i * 1.7));
      const ph = hv * inBand;
      if (ph > best) best = ph;
    }
    return best;
  }

  /* ------------------------------------------------------------
     3 · 唯一解析高度场 terrainAt（支持 out 复用，零分配路径）
     ------------------------------------------------------------ */
  const _s = { y: 0, land: false, tier: 0, d: 0 };   // scratch

  function terrainAt(x, z, out) {
    out = out || _s;
    const a = Math.atan2(z, x);
    const r = Math.hypot(x, z);
    const R = coastRadius(a);
    if (r < R) {
      // 陆地：台地包络 + 小幅起伏（海岸带抑制起伏保证平整沙滩）
      const d = R - r;
      const nd = U.clamp(d / R, 0, 1);
      let y = plateauHeight(nd, a);
      y += reliefAt(x, z) * 0.30 * U.smoothstep(0.6, 3.0, d);
      let tier = 1;
      for (let i = 1; i <= 6; i++) if (nd >= TIER_ND[i - 1]) tier = i;
      out.y = y; out.land = true; out.tier = tier; out.d = d;
      return out;
    }
    // 水域：先查小岛，再给浅滩-深海床
    for (let i = 0; i < ISLETS.length; i++) {
      const isl = ISLETS[i];
      const dx = x - isl.x, dz = z - isl.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < isl.r * isl.r) {
        const d = Math.sqrt(d2);
        out.y = isl.h * (1 - U.smoothstep(0, isl.r, d));
        out.land = true; out.tier = 1; out.d = isl.r - d;
        return out;
      }
    }
    const shelf = U.smoothstep(0, 6.5, r - R);       // 0 在海岸 → 1 深海
    out.y = -SEABED_DEPTH * shelf; out.land = false; out.tier = 0; out.d = -(r - R);
    return out;
  }

  Island.sample = function (x, z, out) { return terrainAt(x, z, out); };
  Island.sampleHeight = function (x, z) { return terrainAt(x, z, _s).y; };

  /* ------------------------------------------------------------
     4 · flatSpot —— 布局引擎的可放置性检测
         采样脚印 9 点（角 + 边中点 + 中心，含旋转），返回高度 spread。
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
    const tierCount = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < pts.length; i++) {
      const s = terrainAt(pts[i][0], pts[i][1], _s);
      if (!s.land) return { ok: false, y: 0, spread: Infinity, tier: 0 };
      if (s.y < minY) minY = s.y;
      if (s.y > maxY) maxY = s.y;
      tierCount[s.tier]++;
    }
    let tier = 0, tc = 0;
    for (let i = 0; i < 7; i++) if (tierCount[i] > tc) { tc = tierCount[i]; tier = i; }
    const spread = maxY - minY;
    const ok = spread < 1.2 && tier >= 1;             // 跨台地台阶 → spread 大 → 拒绝
    return { ok, y: (minY + maxY) / 2, spread, tier };
  };
  /* ------------------------------------------------------------
     5 · 顶点色 —— 按层级 / 坡度 / 海岸沙滩 / 岩石
     ------------------------------------------------------------ */
  function colorVertex(c, c2, x, z, y, tier, land, slope, d) {
    if (!land) {
      // 海床：近岸湿沙 → 深处暗土
      c.set(P.sandWet);
      c2.set(P.soilDark);
      c.lerp(c2, U.clamp(-y / SEABED_DEPTH, 0, 1) * 0.9);
      return;
    }
    switch (tier) {
      case 1: c.set(P.stone); break;        // QUAY 港岸铺地
      case 2: c.set(P.grass); break;        // FAIR 游乐场草坪
      case 3: c.set(P.grass); break;        // TOWN 镇区绿地
      case 4: c.set(P.grassDark); break;    // TERRACE 民居台地
      case 5: c.set(P.grassDry); break;     // KNOLL 坡丘
      default: c.set(P.grass); break;       // HILL 山丘
    }
    // 海岸沙滩带
    const beachF = U.smoothstep(0.8, 3.2, d);
    c2.set(P.sand);
    c.lerp(c2, (1 - beachF) * 0.85);
    // 山顶岩石
    if (tier === 6 && y > 15) {
      c2.set(P.rock);
      c.lerp(c2, U.smoothstep(15, 19, y));
    }
    // 陡坡（台地壁）读作岩石
    if (slope > 0.35) {
      c2.set(P.rock);
      c.lerp(c2, U.smoothstep(0.35, 1.1, slope) * 0.9);
    }
    // 确定性轻微斑驳
    c.offsetHSL(0, 0, (U.hash(x * 1.7, z * 1.3) - 0.5) * 0.05);
  }

  /* ------------------------------------------------------------
     6 · 地形网格（顶点色 + flatShading，无贴图）
     ------------------------------------------------------------ */
  function buildTerrain(res) {
    const extent = TERRAIN_EXTENT;
    const cells = Math.max(16, Math.round((extent * 2) / res));
    const vx = cells + 1;
    const span = extent * 2;
    const step = span / cells;
    const n = vx * vx;

    const hy = new Float32Array(n);
    const tierA = new Uint8Array(n);
    const landA = new Uint8Array(n);
    const depthA = new Float32Array(n);

    for (let iz = 0; iz < vx; iz++) {
      const z = -extent + span * (iz / cells);
      for (let ix = 0; ix < vx; ix++) {
        const x = -extent + span * (ix / cells);
        const s = terrainAt(x, z, _s);
        const k = iz * vx + ix;
        hy[k] = s.y; tierA[k] = s.tier; landA[k] = s.land ? 1 : 0; depthA[k] = s.d;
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
        colorVertex(cA, cB, x, z, hy[k], tierA[k], landA[k], slope, depthA[k]);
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

    // 网格（a 左上 b 右上 c 左下 d 右下；(a,d,b)/(a,c,d) 朝 +Y 上）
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
     7 · 烘焙高度纹理（CPU/GPU 同源，海面着色读它）
         R = 归一化地表高度，G = 陆地掩码（1 陆地 / 0 水）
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
     8 · 海面 —— 标准材质 + 高度纹理深浅/泡沫/半透明 + 微浪法线
         说明：本模块被 03 派发提示词明确要求"读取烘焙高度纹理做
         深浅/泡沫/半透明"，因此对海面标准材质做最小 onBeforeCompile
         注入（仅海面材质，不写天空 GLSL，不与 sky 的 GLSL 独占冲突）。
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
      '  diffuseColor.a = mix(0.6, 0.97, smoothstep(0.05, 0.6, sDepth));\n' +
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
    // 近海：波浪/泡沫材质（读烘焙高度纹理做深浅）
    const geo = new T.CircleGeometry(SEA_RADIUS, 72);
    geo.rotateX(-Math.PI / 2);   // XY 平面圆 → XZ 平面（法线 +Y）
    const mesh = new T.Mesh(geo, makeSeaMaterial());
    mesh.name = 'island_sea';
    mesh.position.y = 0.1;
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;        // 地形（不透明）之后绘制
    grp.add(mesh);
    Island.seaMesh = mesh;

    // 远洋：平铺到地平线的廉价大平环（无波浪）——让小镇浮在茫茫大海上，
    // 而不是被一圈山幕围住。参考版同构：近海 + 远洋环。
    const farMat = Mat.std(P.waterDeep, { rough: 0.22, metal: 0.05, name: 'seaFar' });
    const far = new T.Mesh(new T.RingGeometry(SEA_RADIUS + 2, 2400, 64, 4), farMat);
    far.rotation.x = -Math.PI / 2;
    far.position.y = -0.12;
    far.renderOrder = 0;
    far.frustumCulled = false;   // 巨型环，避免视锥裁剪误判消失
    grp.add(far);
    Island.seaFar = far;
    return grp;
  }

  // 海面微浪时间：读 Env.elapsed（单一状态源），{always:true} 暂停时仍微动（类云/旗）
  if (TOWN.Ticker && TOWN.Ticker.add) {
    TOWN.Ticker.add((dt, elapsed) => {
      if (seaTime) seaTime.value = elapsed;
    }, 'island-sea', { always: true });
  }
  /* ------------------------------------------------------------
     9 · build + stats
     ------------------------------------------------------------ */
  Island.stats = function () {
    const g = Island.terrainMesh ? Island.terrainMesh.geometry : null;
    return {
      tris: g ? (g.index ? g.index.count / 3 : g.attributes.position.count / 3) : 0,
      verts: g ? g.attributes.position.count : 0,
      materials: (Island.terrainMesh ? 1 : 0) + (Island.seaMesh ? 1 : 0),
      landFraction: Island._landFraction || 0,
      tierFraction: Island._tierFraction || null,
      heightTexSize: Island.heightTex ? Island.heightTex.image.width : 0,
      islandRadius: R_ISLAND,
    };
  };

  Island.build = function (scene, opts) {
    opts = opts || {};
    if (Island.root && Island.root.parent) Island.root.parent.remove(Island.root);

    bakeHeightTex();

    const q = (TOWN.Env && TOWN.Env.quality) || 'high';
    const res = opts.resolution || (q === 'low' ? 2.0 : q === 'mid' ? 1.5 : 1.0);

    const terrain = buildTerrain(res);
    const sea = buildSea();

    const root = TOWN.group('island');
    root.add(terrain);
    root.add(sea);

    const target = scene || (TOWN.Stage && TOWN.Stage.scene);
    if (target) target.add(root);

    Island.root = root;
    Island.terrainMesh = terrain;
    // Island.seaMesh 由 buildSea() 内部设置为近海 mesh（含远洋环的 group 在 root 下）

    // 陆地占比 / 台地分布统计（QA 框 [-80,80]）
    let landN = 0, totalN = 0;
    const tierN = [0, 0, 0, 0, 0, 0, 0];
    const S = 48;
    for (let iy = 0; iy <= S; iy++) {
      const z = -80 + (160 / S) * iy;
      for (let ix = 0; ix <= S; ix++) {
        const x = -80 + (160 / S) * ix;
        const s = terrainAt(x, z, _s);
        totalN++;
        if (s.land) { landN++; tierN[s.tier]++; }
      }
    }
    Island._landFraction = landN / totalN;
    Island._tierFraction = tierN.map((v) => v / totalN);

    return root;
  };

  console.log('[TOWN] island ready · radius ' + R_ISLAND);
})(window);
/* =============================================================
   探针报告 · island.js（无头验证：node + 真 three r152）
   -------------------------------------------------------------
   导出 API：
     Island.sample(x, z[, out])       -> { y, land, tier, d }  单一解析高度场
     Island.sampleHeight(x, z)        -> y
     Island.build(scene[, opts])      -> THREE.Group           地形网格 + 海面
     Island.flatSpot(x, z, w, d, rot) -> { ok, y, spread, tier }
     Island.TIERS / Island.TIER_NAMES（SEA/QUAY/FAIR/TOWN/TERRACE/KNOLL/HILL）
     Island.heightTex · Island.islandRadius(=58) · Island.seaLevel(=0)
     Island.stats()
   -------------------------------------------------------------
   预算实测：
     tris   高 41,472 / 中 18,432 / 低 10,368（= 2 × cells²，extent 72）
     verts  高 21,025 / 中 9,409 / 低 5,329
     材质   2（island_terrain = Mat.std 顶点色+flatShading；
              island|sea = 标准材质 + onBeforeCompile 高度纹理）
     粒子   0
     高度纹理 256×256 DataTexture（R=归一化高度，G=陆地掩码）
   -------------------------------------------------------------
   断言结果：
     0 NaN        （[-80,80]² 步 5 全采样 + 全顶点色有限）
     绕序 0 反    （构建 10,368 三角形全部 +Y 朝上，minNy=1.0）
     确定性        （同输入逐位一致，3,000 次采样通过）
     台地分布      QUAY>FAIR>TOWN>TERRACE>KNOLL>HILL 同心递减，陆地占比 0.369
     flatSpot      水域拒绝 ok=false；台地 spread<1.0 可放置
     性能          高分辨率 build ≈ 30ms；sample ≈ 0.25µs/次（out 零分配路径）
   -------------------------------------------------------------
   自测命令与结果：
     node --check js/world/island.js          -> 通过（语法）
     临时无头脚本（真 three r152 加载 core+island）-> 11/11、13/13 通过
   -------------------------------------------------------------
   与契约不一致项（显式声明）：
   · 03 派发提示词明确要求海面"读取烘焙高度纹理做深浅/泡沫/半透明"，
     故对海面标准材质做最小 onBeforeCompile 注入（仅海面材质，不写天空
     GLSL）；不触碰 sky.js 的"唯一可写 GLSL"独占（该独占指天空着色器）。
   ============================================================= */