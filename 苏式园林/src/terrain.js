// ============================================================================
// terrain.js —— 地形：整体起伏 + 中心主池池底 + 园路 + 花街铺地（南入口拼花）。
// 用一张大 BufferGeometry（高度在 JS 里按值噪声烘焙），片元着色器负责
// 草坪/泥土/园路/花街铺地的材质混合，全部静态。
// 导出 groundHeight(x,z) 供相机/植物对地使用（水池内返回安全池底深度）。
// 颜色全部引用共享 uniform（uLawnA/uPath/uStone…），随四时/昼夜/天气自动变色。
// ============================================================================
import * as THREE from 'three';
import { WORLD, PATHS } from './config.js';
import { U, GLSL_NOISE, GLSL_WIND, GLSL_LIGHT, GLSL_FOG, pick } from './uniforms.js';

const POOL = WORLD.pool;

/* ------------------------------------------------------------- 值噪声（JS） */

function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}
function fbm(x, z) {
  return vnoise(x, z) * 0.5
    + vnoise(x * 2.13 + 7.7, z * 2.13 + 3.1) * 0.25
    + vnoise(x * 4.31 + 2.3, z * 4.31 + 11.7) * 0.125;
}
function smooth(a, b, t) {
  t = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** 完整地形高度：微起伏 ±0.4m + 池底碗状下挖（中心 -1.7）+ 池缘岸线微抬 +0.25 */
function fullHeight(x, z) {
  let y = (fbm(x * 0.022, z * 0.022) - 0.42) * 1.1;
  const dx = (x - POOL.x) / POOL.rx, dz = (z - POOL.z) / POOL.rz;
  const d = Math.sqrt(dx * dx + dz * dz);
  // 池内下挖：中心最深 -1.7，靠近池边渐变为 0
  const inPool = 1.0 - smooth(0.55, 1.0, d);
  y -= 1.7 * inPool * inPool;
  // 池缘外一圈岸线微抬 +0.25（只在池外）
  const ring = smooth(1.0, 1.06, d) - smooth(1.16, 1.28, d);
  y += 0.25 * ring;
  return y;
}

/** 供相机/植物对地使用：水池内返回安全池底深度（-1.5），池外返回完整地形高 */
export function groundHeight(x, z) {
  const dx = (x - POOL.x) / POOL.rx, dz = (z - POOL.z) / POOL.rz;
  if (dx * dx + dz * dz < 1.0) return -1.5;
  return fullHeight(x, z);
}

/* ------------------------------------------------------- 园路距离场数据 */
// 把 config.PATHS 折线拆成线段数组，供片元着色器算点到折线的最小距离。
const segs = [];
PATHS.forEach((p, pi) => {
  for (let i = 0; i < p.pts.length - 1; i++) {
    const a = p.pts[i], b = p.pts[i + 1];
    segs.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], w: p.w, main: pi === 0 ? 1 : 0 });
  }
});
const MAX_PATH = 16;

/* ------------------------------------------------------------ 地形网格 */
function buildGeometry(ctx) {
  const low = ctx.quality && ctx.quality.key === 'low';
  const nx = low ? 140 : 200;   // x 方向网格数
  const nz = low ? 160 : 220;   // z 方向网格数
  const x0 = -78, x1 = 78, z0 = -80, z1 = 86; // 覆盖全园并略出边

  const vCount = (nx + 1) * (nz + 1);
  const positions = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  const indices = new Uint32Array(nx * nz * 6);

  let v = 0;
  for (let iz = 0; iz <= nz; iz++) {
    const z = z0 + (z1 - z0) * (iz / nz);
    for (let ix = 0; ix <= nx; ix++) {
      const x = x0 + (x1 - x0) * (ix / nx);
      positions[v * 3] = x;
      positions[v * 3 + 1] = fullHeight(x, z);
      positions[v * 3 + 2] = z;
      uvs[v * 2] = ix / nx;
      uvs[v * 2 + 1] = iz / nz;
      v++;
    }
  }
  let t = 0;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const a = iz * (nx + 1) + ix, b = a + 1, c = a + (nx + 1), d = c + 1;
      indices[t++] = a; indices[t++] = c; indices[t++] = b;
      indices[t++] = b; indices[t++] = c; indices[t++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  return geo;
}

/* ------------------------------------------------------------ 地形着色器 */
const GROUND_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  void main(){
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const GROUND_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uCamPos;
  // 植被/地面调色板（来自 U，四时驱动）
  uniform vec3 uLawnA;
  uniform vec3 uLawnB;
  uniform vec3 uLawnTip;
  uniform vec3 uEarth;
  uniform vec3 uPath;
  uniform vec3 uStone;
  uniform vec4 uPathSegs[${MAX_PATH}];
  uniform float uPathW[${MAX_PATH}];
  uniform float uPathMain[${MAX_PATH}];
  uniform int uPathCount;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUv;

  ${GLSL_NOISE}
  ${GLSL_LIGHT}
  ${GLSL_FOG}

  void main(){
    vec2 wp = vWorldPos.xz;
    vec3 n = normalize(vNormal);
    if (n.y < 0.0) n = -n;

    // 基础草坪：uLawnA/uLawnB 噪声混合 + 草尖亮色点缀
    float lawnN = vnoise(wp * 0.045 + 3.1);
    vec3 col = mix(uLawnA, uLawnB, lawnN);
    col = mix(col, uLawnTip, smoothstep(0.62, 0.88, vnoise(wp * 0.09 + 7.7)) * 0.3);

    // 园路：点到各折线段最小距离 < 半宽 → uPath（软边）
    float pathMask = 0.0;
    float mainMask = 0.0;
    for (int i = 0; i < ${MAX_PATH}; i++) {
      if (i >= uPathCount) break;
      vec4 s = uPathSegs[i];
      vec2 p = wp - s.xy;
      vec2 dd = s.zw - s.xy;
      float len2 = dot(dd, dd);
      float t = len2 > 1e-6 ? clamp(dot(p, dd) / len2, 0.0, 1.0) : 0.0;
      float dist = length(p - dd * t);
      float hw = uPathW[i] * 0.5;
      float m = 1.0 - smoothstep(hw * 0.72, hw, dist);
      pathMask = max(pathMask, m);
      mainMask = max(mainMask, m * uPathMain[i]);
    }
    // 主轴再混一点 uStone 石板感（0.35→0.5：青石板冷灰更明确）
    vec3 pathCol = mix(uPath, uStone, mainMask * 0.5);
    col = mix(col, pathCol, pathMask);

    // 泥土：远离路径处零星斑块
    float dirt = step(0.62, fbm3(wp * 0.03 + 17.3)) * (1.0 - pathMask);
    col = mix(col, uEarth, dirt * 0.75);

    // 花街铺地：南入口 x∈[-12,12], z∈[56,66]，噪声拼花（uStone 与 uPath 交替）
    float fx = smoothstep(-12.0, -10.8, wp.x) * (1.0 - smoothstep(10.8, 12.0, wp.x));
    float fz = smoothstep(56.0, 57.2, wp.y) * (1.0 - smoothstep(64.8, 66.0, wp.y));
    float fp = fx * fz;
    vec2 g = floor(wp * 1.8);
    float alt = step(0.5, fract(g.x * 0.5 + g.y * 0.5 + 0.5 * vnoise(floor(g * 0.25))));
    float pat = vnoise(g * 0.9 + 5.1);
    float peb = step(0.42, vnoise(g * 1.7 + 9.3));
    vec3 pave = mix(uPath, uStone, alt);
    pave = mix(pave, uStone, pat * 0.45);
    pave = mix(pave, uPath, peb * 0.3);
    col = mix(col, pave, fp * (1.0 - pathMask * 0.6));

    // 微噪声明暗（草地质感）
    col *= 1.0 + (vnoise(wp * 0.6 + 2.9) - 0.5) * 0.09;

    // —— 中心池：池内改深青灰蓝池底（池心深、近岸浅），与草地绿彻底分离 ——
    // 原实现池内仍是草坪绿，半透明水面一盖即"绿色地面"。现按池椭圆覆盖为偏蓝池底。
    const vec2 POOL_C = vec2(${POOL.x.toFixed(2)}, ${POOL.z.toFixed(2)});
    const vec2 POOL_R = vec2(${POOL.rx.toFixed(2)}, ${POOL.rz.toFixed(2)});
    float pd = length((wp - POOL_C) / POOL_R);
    float inPool = 1.0 - smoothstep(0.88, 1.0, pd);           // 池内=1，池缘软过渡
    vec3 bed = mix(vec3(0.42, 0.55, 0.60), vec3(0.14, 0.28, 0.34), smoothstep(0.2, 1.0, pd));
    col = mix(col, bed, inPool);

    // 光照（GLSL_LIGHT：hemi + wrap 太阳 + 灯笼暖光）
    vec3 lit = sunShade(n, col, 0.5);
    // 池内压低强光：池底保持深青蓝（不过曝成白），近岸浅/池心深形成深浅层次，与草地绿分离
    lit = mix(lit, col * 1.15, inPool * 0.8);

    // 雨天湿滑高光
    vec3 rd = normalize(vWorldPos - uCamPos);
    vec3 refl = reflect(rd, n);
    float spec = pow(max(dot(refl, normalize(uSunDir)), 0.0), 48.0);
    lit += uSunColor * uSunIntensity * spec * uWet * 0.35;

    // 雾
    float dist = distance(uCamPos, vWorldPos);
    vec3 fin = applyFog(lit, uCamPos, rd, dist, vWorldPos.y);

    gl_FragColor = vec4(fin, 1.0);
  }
`;

function makeTerrainMaterial() {
  const pathSegs = new Array(MAX_PATH);
  const pathW = new Float32Array(MAX_PATH);
  const pathMain = new Float32Array(MAX_PATH);
  for (let i = 0; i < MAX_PATH; i++) {
    if (i < segs.length) {
      const s = segs[i];
      pathSegs[i] = new THREE.Vector4(s.ax, s.az, s.bx, s.bz);
      pathW[i] = s.w;
      pathMain[i] = s.main;
    } else {
      pathSegs[i] = new THREE.Vector4();
    }
  }
  const uniforms = Object.assign(pick('ground', 'light', 'fog'), {
    uCamPos: U.uCamPos,
    uPathSegs: { value: pathSegs },
    uPathW: { value: pathW },
    uPathMain: { value: pathMain },
    uPathCount: { value: segs.length },
  });
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: GROUND_VERT,
    fragmentShader: GROUND_FRAG,
  });
}

/* ------------------------------------------------------------ 附加几何
 * 给"平的"地面加真实几何：近景草叶（InstancedMesh 草条，随 U 风场摆动）、
 * 花街铺地立体卵石、园路路缘石。全部静态，数量随画质（grassMul / flowerMul）
 * 缩放，防止爆显存。颜色一律引用 U 的 uniform 实例，四时自动变色。
 * ------------------------------------------------------------ */

// 确定性随机（布局稳定，不同画质不跳动）
function mulberry32(a) {
  let s = a >>> 0;
  return function () {
    s |= 0; s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 池椭圆内
function inPool(x, z) {
  const dx = (x - POOL.x) / POOL.rx, dz = (z - POOL.z) / POOL.rz;
  return dx * dx + dz * dz < 1.0;
}
// 花街铺地矩形（与片元着色器拼花同区，软边内缘）
function onPaved(x, z) {
  return x > -12 && x < 12 && z > 56 && z < 66;
}
// 距任一园路折线 < 半宽 + margin
function nearPath(x, z, margin) {
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const dx = s.bx - s.ax, dz = s.bz - s.az;
    const len2 = dx * dx + dz * dz;
    let t = len2 > 1e-9 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = s.ax + dx * t, pz = s.az + dz * t;
    if (Math.hypot(x - px, z - pz) < s.w * 0.5 + margin) return true;
  }
  return false;
}
// 曲廊走向（南入口 → 池南岸 → 水榭），沿主园路且覆盖其上——草/路缘石需避开廊身
const CORRIDOR = [[0, 52], [0, 46], [0, 40], [0, 34], [8, 28], [16, 20], [24, 12], [28, 8], [33, 4]];
function nearCorridor(x, z, margin) {
  for (let i = 0; i < CORRIDOR.length - 1; i++) {
    const ax = CORRIDOR[i][0], az = CORRIDOR[i][1];
    const bx = CORRIDOR[i + 1][0], bz = CORRIDOR[i + 1][1];
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz;
    let t = len2 > 1e-9 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    if (Math.hypot(x - (ax + dx * t), z - (az + dz * t)) < margin) return true;
  }
  return false;
}
// 建筑基座（中心 + 半径）：草/卵石/路缘石不侵入
const BUILDING_AVOID = [
  [6, -10, 4],     // 水心亭（池中岛）
  [34, 2, 4],      // 水榭
  [-6, 28, 4],     // 石舫
  [0, 64, 3.5],    // 照壁
  [0, -64, 4],     // 北墙漏窗
  [30, -88, 7],    // 园外借景塔
];
function nearBuilding(x, z, extra = 0) {
  for (let i = 0; i < BUILDING_AVOID.length; i++) {
    const b = BUILDING_AVOID[i];
    const dx = x - b[0], dz = z - b[1], r = b[2] + extra;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}
// 草叶禁止落点：池内 / 铺地 / 园路中央 / 廊下 / 建筑基座
function notGrassable(x, z) {
  if (inPool(x, z)) return true;
  if (onPaved(x, z)) return true;
  if (nearPath(x, z, 0.25)) return true;
  if (nearCorridor(x, z, 1.7)) return true;
  if (nearBuilding(x, z, 1.0)) return true;
  return false;
}

// ------------------------------------------------------- 近景草叶
// 窄条带：基部 2 顶点 + 顶部尖点（4 段细分，宽渐收为 0），单位高度/宽度，
// 实例级 scale 定长宽；风摆以 vUv.y 作高度权重（根部几乎不动、尖部摆幅最大），
// 各实例不受地形起伏影响，共用一条 InstancedMesh。
function grassBladeGeo(seg = 4) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const w = 0.5 * (1 - t);
    pos.push(-w, t, 0, w, t, 0);
    uv.push(0, t, 1, t);
    if (i > 0) {
      const a = (i - 1) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const GRASS_VS = /* glsl */ `
  ${GLSL_NOISE}
  ${GLSL_WIND}
  uniform float uStrength;
  varying vec3 vW;
  varying vec3 vN;
  varying vec2 vUv;
  void main(){
    vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
    // vUv.y = 叶片高度权重：根部不动、尖部随 U 风场摆幅最大
    vec2 bend = windBend(w.xz, uTime) * uStrength * (0.12 + 0.88 * vUv.y);
    w.x += bend.x; w.z += bend.y;
    vW = w.xyz; vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
const GRASS_FS = /* glsl */ `
  ${GLSL_LIGHT}
  uniform vec3 uColor;
  uniform vec3 uBright;
  varying vec3 vW;
  varying vec3 vN;
  varying vec2 vUv;
  void main(){
    vec3 n = normalize(vN);
    n = gl_FrontFacing ? n : -n;
    vec3 vDir = normalize(cameraPosition - vW);
    vec3 l = normalize(uSunDir);
    float diff = wrapDiffuse(n, l, 0.5);
    float facing = clamp(dot(n, vDir), 0.0, 1.0);
    float back = pow(clamp(dot(-vDir, l), 0.0, 1.0), 3.0) * 0.7 * (0.35 + 0.65 * (1.0 - facing));
    vec3 base = mix(uColor, uBright, diff * 0.5);
    vec3 col = sunShade(n, base, 0.5);
    col += base * uSunColor * uSunIntensity * back * 0.85;
    gl_FragColor = vec4(col, 1.0);
  }
`;
// leafMat 同款风摆材质：uColor=uLawnB、uBright=uLawnTip、uMode=0、小风强
function makeGrassMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...pick('wind', 'light'),
      uColor: U.uLawnB,
      uBright: U.uLawnTip,
      uStrength: { value: 0.4 },
    },
    vertexShader: GRASS_VS,
    fragmentShader: GRASS_FS,
    side: THREE.DoubleSide,
  });
}

// 铺 5 片局部草区（园路两侧 / 草坪，主要游园动线附近），共约 1.2 万根随 grassMul 缩放
function buildGrass(ctx) {
  const P = ctx.quality.params;
  const mul = P.grassMul ?? 0.8;
  if (mul <= 0) return null;
  const rng = mulberry32(20260824);
  const patches = [
    { x: 14, z: 44, r: 14, n: 3600 },   // 南入口草坪（东侧）
    { x: 0, z: 56, r: 11, n: 2600 },    // 门庭花街近景（新增，补区1视角）
    { x: 0, z: 22, r: 12, n: 2800 },    // 池南岸步道草坪（新增，补荷风近景）
    { x: 26, z: 20, r: 12, n: 3200 },   // 东岸草坪（水榭前）
    { x: -18, z: 36, r: 13, n: 3400 },  // 西草坪（石舫/假山附近）
    { x: -30, z: -52, r: 12, n: 3000 }, // 松风琴台草坪
    { x: 30, z: -44, r: 12, n: 3000 },  // 北区月门草坪
  ];
  const nSum = patches.reduce((s, p) => s + p.n, 0);
  const budget = Math.round(nSum * mul);
  const spots = [];
  for (const p of patches) {
    const n = Math.round((p.n / nSum) * budget);
    let guard = 0, placed = 0;
    while (placed < n && guard < n * 8 + 60) {
      guard++;
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * p.r;
      const x = p.x + Math.cos(a) * r;
      const z = p.z + Math.sin(a) * r;
      if (notGrassable(x, z)) continue;
      spots.push([x, z]);
      placed++;
    }
  }
  if (spots.length < 4) return null; // 兜底：避免空实例漂在原点
  const geo = grassBladeGeo(4);
  const mat = makeGrassMaterial();
  const inst = new THREE.InstancedMesh(geo, mat, spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(),
        s = new THREE.Vector3(), p = new THREE.Vector3();
  spots.forEach((sp, i) => {
    const h = 0.15 + rng() * 0.35;      // 高 0.15~0.5m
    const w = 0.02 + rng() * 0.02;      // 宽 0.02~0.04m
    p.set(sp[0], groundHeight(sp[0], sp[1]) + 0.015, sp[1]);
    e.set((rng() - 0.5) * 0.55, rng() * Math.PI * 2, (rng() - 0.5) * 0.55); // 微倾 + 随机朝向
    q.setFromEuler(e);
    s.set(w, h, 1);
    m.compose(p, q, s);
    inst.setMatrixAt(i, m);
  });
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}

// ------------------------------------------------------- 花街铺地立体卵石
// 南入口 x∈[-12,12], z∈[56,66]（与着色器拼花同区），网格错落铺 instanced 小卵石
// （Icosahedron(0.05) 随机缩放 0.03~0.07、半埋入地面），留出主路走道、避开照壁。
// 数量随 quality.flowerMul 缩放；颜色取 uStone（灰白）基色 + 顶点色微差，四时自动。
function buildFlowerPebbles(ctx) {
  const P = ctx.quality.params;
  const mul = P.flowerMul ?? 1.0;
  const budget = Math.round(4200 * mul);
  if (budget <= 0) return null;
  const rng = mulberry32(20260825);
  const geo = new THREE.IcosahedronGeometry(0.05, 0);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
  mat.color = U.uStone.value;           // 共享引用 → 四时自动变色
  const inst = new THREE.InstancedMesh(geo, mat, budget);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(),
        s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  const step = 0.28;
  const nx = Math.ceil(22.8 / step), nz = Math.ceil(8.6 / step);
  let placed = 0, guard = 0;
  while (placed < budget && guard < budget * 24) {
    guard++;
    const gi = Math.floor(rng() * nx), gj = Math.floor(rng() * nz);
    // 网格错落：行错开半格 + 格内抖动
    const x = -11.4 + (gi + 0.5) * step + (rng() - 0.5) * step * 0.7 + (gj % 2) * step * 0.5;
    const z = 56.4 + (gj + 0.5) * step + (rng() - 0.5) * step * 0.7;
    if (x < -11.2 || x > 11.2 || z < 56.8 || z > 65.2) continue;
    if (nearPath(x, z, 0.15)) continue;   // 留出主路走道
    if (nearBuilding(x, z, 0)) continue;  // 避开照壁基座
    const sc = 0.6 + rng() * 0.8;         // 半径 0.03~0.07m
    p.set(x, groundHeight(x, z) + 0.01, z);
    e.set((rng() - 0.5) * 0.7, rng() * Math.PI * 2, (rng() - 0.5) * 0.7);
    q.setFromEuler(e);
    s.set(sc, sc * (0.7 + rng() * 0.6), sc); // 略压扁更像卵石
    m.compose(p, q, s);
    inst.setMatrixAt(placed, m);
    const k = 0.85 + rng() * 0.3;           // 顶点色微差
    c.setRGB(k, k, k);
    inst.setColorAt(placed, c);
    placed++;
  }
  if (placed < budget) {                    // 未填满的实例缩成 0，避免原点出实体
    s.set(0, 0, 0);
    m.compose(new THREE.Vector3(), new THREE.Quaternion(), s);
    for (let i = placed; i < budget; i++) inst.setMatrixAt(i, m);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}

// ------------------------------------------------------- 园路路缘石
// 沿 PATHS 两侧（法向偏移 半宽+0.28）铺低矮长条 Box，每 ~4m 一段、随机段长 1.2~2.1m，
// 增强路径感。避开池区 / 花街铺地 / 建筑基座 / 曲廊。数量随 quality.flowerMul 缩放。
function buildCurbs(ctx) {
  const P = ctx.quality.params;
  const mul = P.flowerMul ?? 1.0;
  if (mul <= 0) return null;
  const rng = mulberry32(20260826);
  const geo = new THREE.BoxGeometry(1, 0.12, 0.16);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  mat.color = U.uStone.value;
  const out = [];
  const step = 4.0;
  for (const s of segs) {
    const dx = s.bx - s.ax, dz = s.bz - s.az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    const nx = -dz / len, nz = dx / len;    // 左法向
    const off = s.w * 0.5 + 0.28;
    const nC = Math.max(1, Math.round(len / step));
    for (let i = 0; i < nC; i++) {
      const t = (i + 0.5) / nC;
      const cx = s.ax + dx * t, cz = s.az + dz * t;
      for (const side of [-1, 1]) {
        const x = cx + nx * off * side;
        const z = cz + nz * off * side;
        if (inPool(x, z)) continue;
        if (onPaved(x, z)) continue;         // 花街铺地内不放路缘石
        if (nearBuilding(x, z, 1.5)) continue;
        if (nearCorridor(x, z, 2.0)) continue; // 廊身/廊檐下不放
        out.push({ x, z, ry: Math.atan2(-dz, dx), len: 1.2 + rng() * 0.9 });
      }
    }
  }
  const count = Math.min(out.length, Math.max(0, Math.round(out.length * mul)));
  if (count < 4) return null;
  const inst = new THREE.InstancedMesh(geo, mat, count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(),
        s = new THREE.Vector3(), p = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const c = out[i];
    p.set(c.x, groundHeight(c.x, c.z) + 0.055, c.z); // 半埋入地面
    e.set(0, c.ry, 0);
    q.setFromEuler(e);
    s.set(c.len, 1, 1);
    m.compose(p, q, s);
    inst.setMatrixAt(i, m);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}

/* ------------------------------------------------------- 池缘驳岸
 * 沿池椭圆边缘的可辨识水岸：① 一圈低矮石坎（半浸水面）② 池岸太湖石点景
 * ③ 浅水踏步石 ④ 池缘卵石岸线。让"水池区域"一眼可辨（参考苏州园林驳岸）。
 * 数量随 quality.flowerMul 缩放；颜色引用 U.uStone 实例（四时自动）。
 */
function buildPoolEdge(ctx) {
  const P = ctx.quality.params;
  const mul = P.flowerMul ?? 1.0;
  if (mul <= 0) return null;
  const rng = mulberry32(20260827);
  const g = new THREE.Group();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(),
        s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();

  // ① 石坎带：沿池椭圆 r∈[0.96,1.05] 环带铺一圈低矮扁石（半浸水面）
  const stoneMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  stoneMat.color = U.uStone.value.clone().multiplyScalar(0.45);   // 暗化：防强光下过曝成白
  const nRock = Math.round(130 * mul);
  const rockGeo = new THREE.IcosahedronGeometry(0.16, 1);
  const rocks = new THREE.InstancedMesh(rockGeo, stoneMat, nRock);
  let placed = 0, guard = 0;
  while (placed < nRock && guard++ < nRock * 12) {
    const a = rng() * Math.PI * 2;
    const r = 0.96 + rng() * 0.09;
    const x = POOL.x + Math.cos(a) * r * POOL.rx;
    const z = POOL.z + Math.sin(a) * r * POOL.rz;
    if (nearBuilding(x, z, 1.2)) continue;          // 避开亭岛/石舫/水榭等占地
    p.set(x, 0.02 + rng() * 0.05, z);               // 半浸水面
    e.set((rng() - 0.5) * 1.4, rng() * Math.PI * 2, (rng() - 0.5) * 1.4);
    q.setFromEuler(e);
    s.set(0.45 + rng() * 0.7, 0.28 + rng() * 0.3, 0.45 + rng() * 0.7);
    m.compose(p, q, s);
    rocks.setMatrixAt(placed, m);
    const k = 0.78 + rng() * 0.4;
    c.setRGB(k, k, k);
    rocks.setColorAt(placed, c);
    placed++;
  }
  if (placed < nRock) {
    s.set(0, 0, 0);
    m.compose(new THREE.Vector3(), new THREE.Quaternion(), s);
    for (let i = placed; i < nRock; i++) rocks.setMatrixAt(i, m);
  }
  rocks.instanceMatrix.needsUpdate = true;
  if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
  rocks.computeBoundingSphere();
  g.add(rocks);

  // ② 池岸太湖石点景（瘦皱石，略高于水面，只放池岸外）
  const viewStones = [[14, -4], [22, -16], [36, 18], [-14, 30], [-30, 4], [-10, 20]];
  const tGeo = new THREE.IcosahedronGeometry(0.42, 1);
  for (const [x, z] of viewStones) {
    const dx = (x - POOL.x) / POOL.rx, dz = (z - POOL.z) / POOL.rz;
    if (Math.sqrt(dx * dx + dz * dz) < 1.04) continue;
    const gy = groundHeight(x, z);
    const stone = new THREE.Mesh(tGeo, stoneMat);
    stone.position.set(x, gy + 0.28, z);
    stone.scale.set(0.7, 1.15 + rng() * 0.4, 0.8);
    stone.rotation.y = rng() * Math.PI;
    stone.castShadow = true; stone.receiveShadow = true;
    g.add(stone);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 0.1, 8), stoneMat);
    base.position.set(x, gy + 0.05, z);
    base.receiveShadow = true;
    g.add(base);
  }

  // ③ 浅水踏步石（扁圆石半浸）
  const stepMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  stepMat.color = U.uStone.value.clone().multiplyScalar(0.45);   // 暗化防过曝
  for (const [x, z] of [[7, -1], [-5, 15], [15, -28]]) {
    const st = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.62, 0.14, 10), stepMat);
    st.position.set(x, 0.03, z);
    st.receiveShadow = true;
    g.add(st);
  }

  // ④ 池缘卵石岸线：r∈[1.0,1.14] 环带撒小卵石（半埋土）
  const nPeb = Math.round(320 * mul);
  const pebGeo = new THREE.IcosahedronGeometry(0.06, 0);
  const pebs = new THREE.InstancedMesh(pebGeo, stepMat, nPeb);
  placed = 0; guard = 0;
  while (placed < nPeb && guard++ < nPeb * 16) {
    const a = rng() * Math.PI * 2;
    const r = 1.0 + rng() * 0.14;
    const x = POOL.x + Math.cos(a) * r * POOL.rx;
    const z = POOL.z + Math.sin(a) * r * POOL.rz;
    if (nearBuilding(x, z, 0.8)) continue;
    const gy = groundHeight(x, z);
    p.set(x, gy + 0.015, z);
    e.set((rng() - 0.5) * 0.6, rng() * Math.PI * 2, (rng() - 0.5) * 0.6);
    q.setFromEuler(e);
    const sc = 0.6 + rng() * 1.0;
    s.set(sc, sc * (0.7 + rng() * 0.5), sc);
    m.compose(p, q, s);
    pebs.setMatrixAt(placed, m);
    placed++;
  }
  if (placed < nPeb) {
    s.set(0, 0, 0);
    m.compose(new THREE.Vector3(), new THREE.Quaternion(), s);
    for (let i = placed; i < nPeb; i++) pebs.setMatrixAt(i, m);
  }
  pebs.instanceMatrix.needsUpdate = true;
  pebs.computeBoundingSphere();
  g.add(pebs);

  return g;
}

/* ------------------------------------------------------------ 模块入口 */
export function init(ctx) {
  const geo = buildGeometry(ctx);
  const mat = makeTerrainMaterial();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  // 全部静态：烘焙后不再动变换
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  ctx.scene.add(mesh);

  // 附加几何：近景草叶 + 花街铺地立体卵石 + 园路路缘石（数量随画质缩放）
  const grass = buildGrass(ctx);
  if (grass) ctx.scene.add(grass);
  const pebbles = buildFlowerPebbles(ctx);
  if (pebbles) ctx.scene.add(pebbles);
  const curbs = buildCurbs(ctx);
  if (curbs) ctx.scene.add(curbs);
  // 池缘驳岸（石坎/太湖石/踏步石/卵石岸线，标定水池区域）
  const poolEdge = buildPoolEdge(ctx);
  if (poolEdge) ctx.scene.add(poolEdge);
}

// 无动态逻辑（uTime 等由全局统一更新）
export function update() {}
