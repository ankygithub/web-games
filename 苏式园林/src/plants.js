// ============================================================================
// plants.js —— 四时植被：柳 / 竹 / 松 / 荷 / 桂 / 梅 / 桃海棠 / 低层花境矮灌。
// 枝叶统一用自定义风 ShaderMaterial（GLSL_NOISE+GLSL_WIND+GLSL_LIGHT）：
//   顶点风摆（windBend 按世界坐标相位、随高度幅度），片元 wrap 漫反射 + 逆光半透明。
// 颜色一律引用 U 的 uniform 实例（uLeaf/uWillow/uBamboo/uPine/uWaterColor/uPeach/uLotus/
// uOsmanthus/uPlum/uFlowerBloom 等），四时由 look.js 驱动自动变色，绝不写死季节色。
// 数量受 quality.params.treeMul / flowerMul / bambooMul 控制。
// ============================================================================
import * as THREE from 'three';
import { WORLD } from './config.js';
import { U, pick, GLSL_NOISE, GLSL_WIND, GLSL_LIGHT } from './uniforms.js';
import { getQuality } from './quality.js';
import { getCorridorPillars } from './architecture.js';

// ------------------------------------------------------------- 共享风叶片材质
const LEAF_VS = /* glsl */ `
  ${GLSL_NOISE}
  ${GLSL_WIND}
  uniform float uHeight;     // 相对 uBaseY 的参考高度
  uniform float uBaseY;      // 根部世界高度
  uniform float uStrength;   // 单棵树风强系数
  uniform float uInvert;     // 1=垂枝：自由端摆幅大
  varying vec3 vW;
  varying vec3 vN;
  varying vec2 vUv;
  void main(){
    vec4 w; vec3 n;
    #ifdef USE_INSTANCING
      w = modelMatrix * instanceMatrix * vec4(position, 1.0);
      n = normalize(mat3(modelMatrix * instanceMatrix) * normal);
    #else
      w = modelMatrix * vec4(position, 1.0);
      n = normalize(mat3(modelMatrix) * normal);
    #endif
    float h = clamp((w.y - uBaseY) / max(uHeight, 0.001), 0.0, 1.0);
    if (uInvert > 0.5) h = 1.0 - h;
    vec2 bend = windBend(w.xz, uTime) * uStrength * (0.2 + 0.8 * h);
    w.x += bend.x; w.z += bend.y;
    vW = w.xyz; vN = n; vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const LEAF_FS = /* glsl */ `
  ${GLSL_LIGHT}
  uniform vec3 uColor;       // 叶/花基色（U 引用，四时自动变色）
  uniform vec3 uBright;      // 亮部色
  uniform float uBloom;      // 全局开花度（U.uFlowerBloom 引用）
  uniform float uBacklight;  // 逆光半透明强度
  uniform float uMode;       // 0=不透明叶 1=荷浮叶(随bloom透明) 2=平面花点(uv圆裁) 3=实心花瓣(随bloom)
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
    // 背光提亮：逆光叶片像纸灯笼
    float back = pow(clamp(dot(-vDir, l), 0.0, 1.0), 3.0) * uBacklight * (0.35 + 0.65 * (1.0 - facing));
    vec3 base;
    if (uMode > 2.5) { base = uColor; }
    else { base = mix(uColor, uBright, diff * 0.5 + uBloom * 0.18); }
    vec3 col = sunShade(n, base, 0.5);
    col += base * uSunColor * uSunIntensity * back * 0.85;
    float alpha = 1.0;
    if (uMode > 1.5) {
      vec2 p = vUv - 0.5;
      float d = length(p * vec2(1.35, 1.0));
      float petal = smoothstep(0.5, 0.4, d);
      float bloom = smoothstep(0.28, 0.72, uBloom);
      if (uMode > 2.5) alpha = bloom;          // 实心花苞/花瓣：花量随 uFlowerBloom
      else alpha = petal * bloom;              // 平面花点：圆裁 + 花量
    } else if (uMode > 0.5) {
      alpha = mix(0.16, 0.92, uBloom);         // 荷浮叶：夏浓冬隐
    }
    gl_FragColor = vec4(col, alpha);
  }
`;

function leafMat(colorU, brightU, opts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...pick('wind', 'light'),
      uColor: colorU,
      uBright: brightU,
      uHeight: { value: opts.height ?? 6 },
      uBaseY: { value: opts.baseY ?? 0 },
      uStrength: { value: opts.strength ?? 1 },
      uInvert: { value: opts.invert ? 1 : 0 },
      uBacklight: { value: opts.backlight ?? 0.8 },
      uBloom: U.uFlowerBloom,
      uMode: { value: opts.mode ?? 0 },
    },
    vertexShader: LEAF_VS,
    fragmentShader: LEAF_FS,
    side: THREE.DoubleSide,
    transparent: !!opts.transparent,
    depthWrite: !opts.transparent,
  });
}

// 树干统一用 MeshStandardMaterial，颜色共享 U.uTrunk 实例（四时自动变色）
const trunkMat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.0 });
trunkMat.color = U.uTrunk.value;

// ------------------------------------------------------------- 通用工具
// 可复现随机（布局稳定，不同画质不跳动）
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mergeGeoms(geoms) {
  let vcnt = 0, icnt = 0;
  for (const g of geoms) { vcnt += g.attributes.position.count; if (g.index) icnt += g.index.count; }
  const pos = new Float32Array(vcnt * 3), nor = new Float32Array(vcnt * 3), uv = new Float32Array(vcnt * 2);
  const idx = icnt ? new Uint32Array(icnt) : null;
  let vo = 0, io = 0;
  for (const g of geoms) {
    const p = g.attributes.position.array, n = g.attributes.normal.array, u = g.attributes.uv.array;
    const c = g.attributes.position.count;
    for (let i = 0; i < c; i++) {
      pos[(vo + i) * 3] = p[i * 3]; pos[(vo + i) * 3 + 1] = p[i * 3 + 1]; pos[(vo + i) * 3 + 2] = p[i * 3 + 2];
      nor[(vo + i) * 3] = n[i * 3]; nor[(vo + i) * 3 + 1] = n[i * 3 + 1]; nor[(vo + i) * 3 + 2] = n[i * 3 + 2];
      uv[(vo + i) * 2] = u[i * 2]; uv[(vo + i) * 2 + 1] = u[i * 2 + 1];
    }
    if (g.index && idx) { const gi = g.index.array; for (let k = 0; k < gi.length; k++) idx[io++] = gi[k] + vo; }
    vo += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (idx) out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

// 单叶片（菱形叶：尾窄首尖）
function leafBlade(w, h) {
  const g = new THREE.BufferGeometry();
  const p = new Float32Array([-w, 0, 0, 0, h, 0, w, 0, 0, 0, -h * 0.15, 0]);
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 0.5, 1, 1, 0, 0.5, -0.15]), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  return g;
}

// 双十字花片（平面花点，片元 uv 圆裁成花瓣）
function crossPlane(size) {
  const a = new THREE.PlaneGeometry(size, size);
  const b = a.clone(); b.rotateY(Math.PI / 2);
  return mergeGeoms([a, b]);
}

// 三次贝塞尔采样折线
function bezierCurve(p0, p1, p2, p3, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push(new THREE.Vector3(
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
      u * u * u * p0[2] + 3 * u * u * t * p1[2] + 3 * u * t * t * p2[2] + t * t * t * p3[2],
    ));
  }
  return pts;
}

// 窄条带（垂柳枝）：沿折线、宽渐收的三角带
function ribbonGeo(pts, w0, w1) {
  const pos = [], uv = [], idx = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const w = w0 + (w1 - w0) * t;
    const dir = i < n - 1 ? pts[i + 1].clone().sub(pts[i]) : pts[i].clone().sub(pts[i - 1]);
    const horiz = new THREE.Vector3(-dir.z, 0, dir.x).normalize(); // 条带横向（水平）
    pos.push(pts[i].x + horiz.x * w, pts[i].y, pts[i].z + horiz.z * w);
    pos.push(pts[i].x - horiz.x * w, pts[i].y, pts[i].z - horiz.z * w);
    uv.push(0, t, 1, t);
    if (i > 0) {
      const k = (i - 1) * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// 填充 InstancedMesh（spots: [x,z][]）
function makeInst(geo, mat, spots, opts = {}) {
  const n = Math.max(1, spots.length);
  const inst = new THREE.InstancedMesh(geo, mat, n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
  const rng = opts.rng || Math.random;
  const sy = opts.sy ?? 1;
  spots.forEach((sp, i) => {
    const x = Array.isArray(sp) ? sp[0] : sp.x;
    const z = Array.isArray(sp) ? sp[1] : sp.z;
    p.set(x, opts.y ?? 0, z);
    e.set((rng() - 0.5) * (opts.leanY ?? 0.25), rng() * Math.PI * 2, (rng() - 0.5) * (opts.leanZ ?? 0.25));
    q.setFromEuler(e);
    const sc = opts.scale ? opts.scale(rng) : 1;
    s.set(sc, sc * sy, sc);
    m.compose(p, q, s);
    inst.setMatrixAt(i, m);
  });
  // 无采样点时把唯一实例缩成 0，避免在原点画出一个实体
  if (spots.length === 0) {
    s.set(0, 0, 0);
    m.compose(new THREE.Vector3(), new THREE.Quaternion(), s);
    inst.setMatrixAt(0, m);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}

function inPool(x, z) {
  const pl = WORLD.pool;
  const dx = (x - pl.x) / pl.rx, dz = (z - pl.z) / pl.rz;
  return dx * dx + dz * dz < 1;
}
function outOfBound(x, z) {
  const [bx0, bz0] = WORLD.boundMin, [bx1, bz1] = WORLD.boundMax;
  return x < bx0 + 4 || x > bx1 - 4 || z < bz0 + 6 || z > bz1 - 6;
}

// 静态冻结（只固化矩阵，保留视锥剔除以省绘制）
function freezeMat(root) {
  root.traverse((o) => { o.updateMatrix(); o.matrixAutoUpdate = false; });
}

// ------------------------------------------------------------- ① 垂柳（分形垂枝 + 叶簇）
function willowTree(seed, rng) {
  const g = new THREE.Group();
  const h = 4.2 + rng() * 1.6;
  // 主干略增粗 + 轻微扭向
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.35, h * 0.75, 7), trunkMat);
  trunk.position.y = h * 0.375;
  trunk.rotation.y = rng() * Math.PI * 0.6;
  trunk.rotation.x = (rng() - 0.5) * 0.06;
  trunk.rotation.z = (rng() - 0.5) * 0.06;
  trunk.castShadow = true;
  g.add(trunk);
  // 垂条材质（uInvert=1 自由端摆幅大；风摆由共享 uniform 驱动）
  const mat = leafMat(U.uWillow, U.uLeafBright, { height: h, baseY: 0, strength: 1.15, invert: 1, mode: 0, transparent: false, backlight: 0.7 });
  const spots = [];                 // 叶簇摆放（x, y, z）
  const nB = 3 + Math.floor(rng() * 3);      // 3~5 条主垂枝
  for (let i = 0; i < nB; i++) {
    const a = rng() * Math.PI * 2;
    const br = 0.5 + rng() * 0.9;
    const droop = 2.0 + rng() * 1.6;
    const topY = h * 0.85;
    const c = Math.cos(a), sn = Math.sin(a);
    // 主垂枝（贝塞尔窄条带，末端垂；比旧版稍细）
    const pts = bezierCurve(
      [c * br, topY, sn * br],
      [c * (br + 1.1), h * 0.6, sn * (br + 1.1)],
      [c * (br + 0.8), topY - droop * 0.5, sn * (br + 0.8)],
      [c * (br + 0.35), topY - droop, sn * (br + 0.35)],
      9,
    );
    const ribbon = new THREE.Mesh(ribbonGeo(pts, 0.085, 0.022), mat);
    ribbon.castShadow = false;
    g.add(ribbon);
    // 二级细枝：从主枝中段分出 2~3 条（细条带，侧偏垂落）
    const nSub = 2 + Math.floor(rng() * 2);
    for (let s = 0; s < nSub; s++) {
      const si = 3 + Math.floor(rng() * 4);   // 中段起点
      const base = pts[si];                    // THREE.Vector3
      const bArr = [base.x, base.y, base.z];
      const subLen = droop * (0.4 + rng() * 0.35);
      const bendA = a + (rng() - 0.5) * 1.5;  // 侧偏角
      const end = [
        bArr[0] + Math.cos(bendA) * subLen * 0.28,
        bArr[1] - subLen,
        bArr[2] + Math.sin(bendA) * subLen * 0.28,
      ];
      const mid = [
        (bArr[0] + end[0]) / 2 + (rng() - 0.5) * 0.22,
        (bArr[1] + end[1]) / 2,
        (bArr[2] + end[2]) / 2 + (rng() - 0.5) * 0.22,
      ];
      const subPts = bezierCurve(bArr, mid, mid, end, 5);
      const sub = new THREE.Mesh(ribbonGeo(subPts, 0.042, 0.012), mat);
      sub.castShadow = false;
      g.add(sub);
      // 二级枝上的小叶簇
      const nLeaf = 6 + Math.floor(rng() * 7);
      for (let l = 0; l < nLeaf; l++) {
        const p = subPts[Math.floor((0.1 + rng() * 0.8) * (subPts.length - 1))];
        spots.push([p.x + (rng() - 0.5) * 0.16, p.y - 0.04 - rng() * 0.08, p.z + (rng() - 0.5) * 0.16]);
      }
    }
    // 主枝上的叶簇（更多，8~14 片/枝）
    const nLeaf = 20 + Math.floor(rng() * 15);
    for (let l = 0; l < nLeaf; l++) {
      const p = pts[Math.floor((0.06 + rng() * 0.86) * (pts.length - 1))];
      spots.push([p.x + (rng() - 0.5) * 0.2, p.y - 0.03 - rng() * 0.06, p.z + (rng() - 0.5) * 0.2]);
    }
  }
  // 叶簇 InstancedMesh（细叶片沿垂枝分布，叶尖朝下悬挂；uInvert=1 摆幅大，无需 JS 每帧动）
  if (spots.length > 0) {
    const leafGeo = leafBlade(0.05, 0.34);
    const inst = new THREE.InstancedMesh(leafGeo, mat, spots.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
    spots.forEach((sp, i) => {
      const sc = 0.7 + rng() * 0.6;
      p.set(sp[0], sp[1], sp[2]);
      e.set((rng() - 0.5) * 0.5, rng() * Math.PI * 2, Math.PI + (rng() - 0.5) * 0.9); // 叶尖朝下悬挂
      q.setFromEuler(e);
      s.set(sc, sc, sc);
      m.compose(p, q, s);
      inst.setMatrixAt(i, m);
    });
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    g.add(inst);
  }
  return g;
}

// ------------------------------------------------------------- ② 竹（成林 + 点缀丛）
// 竹梢弯垂参数（单位高）：顶部 1/4 起弯、末端略垂；buildBamboo 与 bambooUnitGeo 共用
const BAMBOO_BEND = 0.14, BAMBOO_DROOP = 0.06, BAMBOO_BEND_START = 0.76;
function bambooBendU(u) {
  const b = Math.max(0, (u - BAMBOO_BEND_START) / (1 - BAMBOO_BEND_START));
  return b * b;
}
// 单位高竹竿：直下 3/4 + 梢头弯垂 + 沿竿竹节环（节环略鼓）+ 梢头收尖成尖
function bambooUnitGeo() {
  const SEG = 16, RAD = 6;
  const nodeUs = [0.12, 0.26, 0.4, 0.54, 0.68];     // 竹节位置（间距带节环）
  const radius = (u) => {
    let r = 0.085 + (0.052 - 0.085) * u;            // 基部 0.085 → 梢 0.052
    if (u > 0.88) r *= (1 - u) / 0.12;              // 梢头收尖到 0
    for (const nu of nodeUs) {
      const d = Math.abs(u - nu);
      if (d < 0.045) r += 0.02 * (1 - d / 0.045);   // 竹节环略鼓
    }
    return r;
  };
  // 中心线（梢段在 XY 面内弯垂，z 恒 0）
  const ctr = [], rad = [];
  for (let i = 0; i <= SEG; i++) {
    const u = i / SEG, b = bambooBendU(u);
    ctr.push([BAMBOO_BEND * b, u - BAMBOO_DROOP * b, 0]);
    rad.push(radius(u));
  }
  // 沿中心线堆圆环截面（管体）：法向取“垂直中心线(XY 面) + Z 轴”两基
  const pos = [], nor = [], uv = [], idx = [], rings = [];
  for (let i = 0; i <= SEG; i++) {
    const c = ctr[i];
    const p0 = ctr[Math.max(0, i - 1)], p1 = ctr[Math.min(SEG, i + 1)];
    const tx = p1[0] - p0[0], ty = p1[1] - p0[1];
    const tl = Math.hypot(tx, ty) || 1;
    const ux = -ty / tl, uy = tx / tl;
    const rr = rad[i];
    const ring = [];
    for (let k = 0; k <= RAD; k++) {
      const a = (k / RAD) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const nx = ux * sa, ny = uy * sa, nz = ca;
      pos.push(c[0] + nx * rr, c[1] + ny * rr, c[2] + nz * rr);
      nor.push(nx, ny, nz);
      uv.push(k / RAD, i / SEG);
      ring.push(pos.length / 3 - 1);
    }
    rings.push(ring);
  }
  for (let i = 0; i < SEG; i++) {
    const A = rings[i], B = rings[i + 1];
    for (let k = 0; k < RAD; k++) {
      idx.push(A[k], B[k], A[k + 1]);
      idx.push(A[k + 1], B[k], B[k + 1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
function bambooLeafClusterGeo() {
  const blade = leafBlade(0.07, 0.55);
  const parts = [];
  const n = 7;                                     // 每簇 7 片细叶（6~8 范围）
  for (let i = 0; i < n; i++) {
    const b = blade.clone();
    b.rotateZ(0.4 + (i % 2) * 0.18);               // 交错外倾上翘（叶朝向各异感）
    b.translate(0, 0.32, 0);
    b.rotateY((i / n) * Math.PI * 2 + 0.3);
    parts.push(b);
  }
  return mergeGeoms(parts);
}
function buildBamboo(ctx) {
  const P = ctx.quality.params, mul = P.bambooMul;
  const rng = mulberry32(1234);
  const g = new THREE.Group();
  const mat = leafMat(U.uBamboo, U.uLeafBright, { height: 8, baseY: 0, strength: 0.95, mode: 0, transparent: false, backlight: 0.5 });
  // 主竹丛（zone5 竹影听雨）
  const spots = [];
  const mainCount = Math.round(46 * mul);
  for (let i = 0; i < mainCount; i++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 9;
    spots.push([-36 + Math.cos(a) * r, -32 + Math.sin(a) * r]);
  }
  // 角落点缀小丛
  const clumps = [[-20, -14], [-44, -38], [-52, -30], [-28, -46], [12, -42], [-14, -56], [-48, -50], [-8, -20]];
  for (const [cx, cz] of clumps) {
    const n = Math.round((4 + rng() * 5) * mul);
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2, r = rng() * 2.3;
      spots.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  }
  // 竹竿（instanced，单位高几何 × 每棵高度；随机朝向使弯梢方向各异）
  const culmGeo = bambooUnitGeo();
  const culms = new THREE.InstancedMesh(culmGeo, mat, spots.length);
  culms.castShadow = true;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
  const heights = [], qs = [];
  spots.forEach((sp, i) => {
    const h = 4.2 + rng() * 3.4;
    heights.push(h);
    e.set((rng() - 0.5) * 0.13, rng() * Math.PI * 2, (rng() - 0.5) * 0.13); // 微倾 + 随机朝向
    q.setFromEuler(e);
    qs.push(q.clone());
    s.set(1, h, 1);
    p.set(sp[0], 0, sp[1]);
    m.compose(p, q, s);
    culms.setMatrixAt(i, m);
  });
  culms.instanceMatrix.needsUpdate = true;
  culms.computeBoundingSphere();
  g.add(culms);
  // 竹叶簇 3D 分布：顶部 1/4 高度内沿竿 3~4 簇，每簇 7 片细叶，朝向各异；下部仅留竹节
  const leafGeo = bambooLeafClusterGeo();
  const clusterSpots = [];   // {x,y,z,ry,tx,tz,sc}
  for (let i = 0; i < spots.length; i++) {
    const h = heights[i], qi = qs[i];
    const nC = 3 + Math.floor(rng() * 2);          // 3~4 簇
    for (let c = 0; c < nC; c++) {
      const u = 0.8 + rng() * 0.18;                // 顶部 1/4 内
      const b = bambooBendU(u);
      const lv = new THREE.Vector3(BAMBOO_BEND * b * h, (u - BAMBOO_DROOP * b) * h, 0).applyQuaternion(qi);
      clusterSpots.push({
        x: spots[i][0] + lv.x, y: lv.y, z: spots[i][1] + lv.z,
        ry: rng() * Math.PI * 2, tx: (rng() - 0.5) * 0.6, tz: (rng() - 0.5) * 0.6,
        sc: 0.85 + rng() * 0.4,
      });
    }
  }
  const leaves = new THREE.InstancedMesh(leafGeo, mat, clusterSpots.length);
  clusterSpots.forEach((c, i) => {
    e.set(c.tx, c.ry, c.tz);
    q.setFromEuler(e);
    s.set(c.sc, c.sc, c.sc);
    p.set(c.x, c.y, c.z);
    m.compose(p, q, s);
    leaves.setMatrixAt(i, m);
  });
  leaves.instanceMatrix.needsUpdate = true;
  leaves.computeBoundingSphere();
  g.add(leaves);
  return g;
}

// ------------------------------------------------------------- ③ 松（针叶簇环 + 扭干）
// 针叶簇（3 片细长针叶：宽 0.12 × 长 0.72，竖直扇面内散开；实例沿径向翻向外）
function pineNeedleClusterGeo() {
  const needle = leafBlade(0.06, 0.72);
  const parts = [];
  for (let k = 0; k < 3; k++) {
    const n = needle.clone();
    n.rotateZ((k - 1) * 0.24);    // 竖直面内散开（上翘/下压）
    n.rotateY((k - 1) * 0.6);     // 水平面内小角度散开
    parts.push(n);
  }
  return mergeGeoms(parts);
}
// 扭向松干：多段短圆柱逐段绕 Y 微旋 + 微偏移（螺旋纹理）
function pineTrunkGeo(rng, h) {
  const N = 7, parts = [];
  const rBase = 0.4, rTop = 0.15, H = h * 0.72;
  const twist = 0.55 + rng() * 0.4;   // 总扭转角
  let a = rng() * Math.PI * 2;
  for (let i = 0; i < N; i++) {
    const t0 = i / N, t1 = (i + 1) / N;
    const seg = new THREE.CylinderGeometry(
      rBase + (rTop - rBase) * t1, rBase + (rTop - rBase) * t0, H / N, 7);
    a += twist / N;
    seg.rotateY(a);
    seg.translate(Math.sin(i * 1.7) * 0.05, H * (t0 + 0.5 / N), 0);
    parts.push(seg);
  }
  return mergeGeoms(parts);
}
function pineTree(seed, rng, lean) {
  const g = new THREE.Group();
  const h = 6 + rng() * 4;
  const trunk = new THREE.Mesh(pineTrunkGeo(rng, h), trunkMat);
  trunk.castShadow = true;
  g.add(trunk);
  const mat = leafMat(U.uPine, U.uLeafBright, { height: h, baseY: 0, strength: 0.7, mode: 0, transparent: false, backlight: 0.5 });
  // 针叶环：细长针叶簇沿锥面 8~10 簇/环 × 2 环/层 × 3~4 层叠放
  const needleGeo = pineNeedleClusterGeo();
  const layers = 4 + Math.floor(rng() * 2);
  const UP = new THREE.Vector3(0, 1, 0);
  const clusterData = [];   // {x,y,z,dx,dy,dz,sc}
  for (let i = 0; i < layers; i++) {
    const t = 0.5 + 0.46 * (i / layers);
    const r = 1.85 - i * 0.42;
    for (let j = 0; j < 2; j++) {                 // 每层上下两环叠放
      const tj = t - 0.06 + j * 0.12;
      const rj = r * (1 - j * 0.16);
      const nCl = 8 + Math.floor(rng() * 3);      // 8~10 簇
      const aOff = rng() * Math.PI * 2;
      for (let k = 0; k < nCl; k++) {
        const a = (k / nCl) * Math.PI * 2 + aOff;
        const dir = new THREE.Vector3(Math.cos(a), -0.42 - rng() * 0.3, Math.sin(a)).normalize();
        clusterData.push({
          x: Math.cos(a) * rj, y: h * tj, z: Math.sin(a) * rj,
          dx: dir.x, dy: dir.y, dz: dir.z, sc: 0.9 + rng() * 0.35,
        });
      }
    }
  }
  // 梢部小簇（竖直朝上收尖）
  clusterData.push({ x: 0, y: h * 0.97, z: 0, dx: 0, dy: 1, dz: 0, sc: 0.85 });
  const needles = new THREE.InstancedMesh(needleGeo, mat, clusterData.length);
  needles.castShadow = true;
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const q = new THREE.Quaternion(), spin = new THREE.Quaternion();
  clusterData.forEach((c, i) => {
    p.set(c.x, c.y, c.z);
    const dir = new THREE.Vector3(c.dx, c.dy, c.dz);
    q.setFromUnitVectors(UP, dir);
    spin.setFromAxisAngle(dir, rng() * Math.PI * 2);
    q.multiply(spin);
    s.set(c.sc, c.sc, c.sc);
    m.compose(p, q, s);
    needles.setMatrixAt(i, m);
  });
  needles.instanceMatrix.needsUpdate = true;
  needles.computeBoundingSphere();
  g.add(needles);
  if (lean) { g.rotation.z = lean; g.rotation.x = lean * 0.5; }
  return g;
}

// ------------------------------------------------------------- ④ 荷（池中）
// 缺口荷叶：极坐标扇形网格，挖 V 形缺口（外宽内尖，径向楔形切口）+ 边缘微翘
function lotusLeafGeo(radius = 0.85) {
  const seg = 22, ring = 3;
  const notchCenter = Math.PI * 1.15;  // 缺口方位（靠实例旋转错开）
  const notchHalf = 0.42;              // 缺口半宽（弧度：外缘宽、近心尖 → V 形）
  const pos = [], uv = [], idx = [];
  pos.push(0, 0, 0); uv.push(0.5, 0.5); // r=0 中心点
  // 所有环共用同一角度集合（缺口一致 → 行间四边形直接三角化，切口干净）
  const angles = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const d = Math.atan2(Math.sin(a - notchCenter), Math.cos(a - notchCenter));
    if (Math.abs(d) < notchHalf) continue;   // 挖掉缺口
    angles.push(a);
  }
  const rows = [];
  for (let r = 1; r <= ring; r++) {
    const rr = (r / ring) * radius;
    const list = [];
    for (const a of angles) {
      const d = Math.atan2(Math.sin(a - notchCenter), Math.cos(a - notchCenter));
      // 边缘微翘：越靠外/越远离缺口越高；缺口两沿保持低平
      const lift = (r === ring ? 0.025 : 0) + (r / ring) * Math.pow(Math.abs(d) / Math.PI, 2) * 0.11;
      pos.push(Math.cos(a) * rr, lift, Math.sin(a) * rr);
      uv.push(0.5 + Math.cos(a) * (rr / radius) * 0.5, 0.5 + Math.sin(a) * (rr / radius) * 0.5);
      list.push(pos.length / 3 - 1);
    }
    rows.push(list);
  }
  // 中心扇（跳过缺口跨缝的收尾三角形 → 留下真正的楔形缺口）
  const first = rows[0];
  for (let i = 0; i < first.length - 1; i++) idx.push(0, first[i], first[i + 1]);
  // 行间四边形（两两成三角）
  for (let r = 0; r < ring - 1; r++) {
    const A = rows[r], B = rows[r + 1];
    for (let i = 0; i < A.length - 1; i++) {
      idx.push(A[i], B[i], A[i + 1]);
      idx.push(A[i + 1], B[i], B[i + 1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// 放射叶脉：几根细长条带略高于叶面（并入同一几何，随实例旋转）
function lotusVeinGeo(radius = 0.85) {
  const veins = [];
  const nV = 5;
  for (let i = 0; i < nV; i++) {
    const a = (i / nV) * Math.PI * 2 + 0.45;
    const r0 = 0.1 * radius, r1 = 0.74 * radius;
    const w = 0.018, y = 0.014;
    const dx = Math.cos(a), dz = Math.sin(a), nx = -dz, nz = dx;
    const p = new Float32Array([
      dx * r0 + nx * w, y, dz * r0 + nz * w,
      dx * r1 + nx * w, y, dz * r1 + nz * w,
      dx * r1 - nx * w, y, dz * r1 - nz * w,
      dx * r0 - nx * w, y, dz * r0 - nz * w,
    ]);
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    gg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    gg.setIndex([0, 1, 2, 0, 2, 3]);
    gg.computeVertexNormals();
    veins.push(gg);
  }
  return veins;
}
// 卷叶（嫩叶）：半开筒状
function lotusRollGeo() {
  const g = new THREE.CylinderGeometry(0.11, 0.15, 0.62, 8, 1, true, 0, Math.PI * 1.35);
  g.translate(0, 0.31, 0);
  g.computeVertexNormals();
  return g;
}
// 荷花——花苞（花瓣收拢成尖蕾）
function lotusBudGeo() {
  const parts = [];
  const n = 5;
  for (let i = 0; i < n; i++) {
    const p = new THREE.ConeGeometry(0.06, 0.3, 5);
    p.rotateZ(0.35); p.rotateY((i / n) * Math.PI * 2 + 0.3); p.translate(0, 0.3, 0);
    parts.push(p);
  }
  return mergeGeoms(parts);
}
// 荷花——半开（外层瓣张开 + 内层收拢）
function lotusHalfGeo() {
  const parts = [];
  const n = 6;
  for (let i = 0; i < n; i++) {
    const p = new THREE.ConeGeometry(0.07, 0.34, 5);
    p.rotateZ(0.85); p.rotateY((i / n) * Math.PI * 2); p.translate(0, 0.18, 0);
    parts.push(p);
  }
  const inner = new THREE.ConeGeometry(0.06, 0.24, 5); inner.translate(0, 0.26, 0);
  parts.push(inner);
  return mergeGeoms(parts);
}
// 荷花——盛开（花瓣展开更多 + 中央露莲蓬位）
function lotusFullGeo() {
  const parts = [];
  const n = 8;
  for (let i = 0; i < n; i++) {
    const p = new THREE.ConeGeometry(0.08, 0.36, 5);
    p.rotateZ(1.18); p.rotateY((i / n) * Math.PI * 2); p.translate(0, 0.08, 0);
    parts.push(p);
  }
  const n2 = 6;
  for (let i = 0; i < n2; i++) {
    const p = new THREE.ConeGeometry(0.05, 0.2, 5);
    p.rotateZ(0.55); p.rotateY((i / n2) * Math.PI * 2 + 0.25); p.translate(0, 0.2, 0);
    parts.push(p);
  }
  return mergeGeoms(parts);
}
// 莲蓬：小圆盘 + 莲子点（单独材质，季节色随 U.uWaterColor 驱动）
function lotusPodGeo() {
  const parts = [];
  const disc = new THREE.CylinderGeometry(0.06, 0.075, 0.03, 8); disc.translate(0, 0.015, 0);
  parts.push(disc);
  const seed = new THREE.SphereGeometry(0.012, 5, 4);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const s = seed.clone();
    s.translate(Math.cos(a) * 0.035, 0.035, Math.sin(a) * 0.035);
    parts.push(s);
  }
  return mergeGeoms(parts);
}
function buildLotus(ctx) {
  const rng = mulberry32(77);
  const pl = WORLD.pool;
  const g = new THREE.Group();
  // 采样池内椭圆点（避开岛与石舫）——浮叶 42 → 80，加密
  const pts = [];
  const nearIsland = (x, z) => (x - 6) * (x - 6) + (z + 10) * (z + 10) < 7 * 7;
  const nearBoat = (x, z) => (x + 6) * (x + 6) + (z - 28) * (z - 28) < 6 * 6;
  let guard = 0;
  while (pts.length < 80 && guard++ < 1600) {   // 浮叶 30 → 42
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng());
    const x = pl.x + Math.cos(a) * r * pl.rx * 0.92;
    const z = pl.z + Math.sin(a) * r * pl.rz * 0.92;
    if (nearIsland(x, z) || nearBoat(x, z)) continue;
    pts.push([x, z]);
  }
  // 浮叶（缺口荷叶 + 放射叶脉，随 uFlowerBloom 明暗）
  const leafGeo = mergeGeoms([lotusLeafGeo(0.85), ...lotusVeinGeo(0.85)]);
  const leafMatL = leafMat(U.uWaterColor, U.uWaterColor, { height: 1.4, baseY: 0, strength: 0.35, mode: 1, transparent: true, backlight: 0.3 });
  const leaves = makeInst(leafGeo, leafMatL, pts, { rng, y: 0.02, scale: (r) => 0.6 + r * 0.9, sy: 1 });
  g.add(leaves);
  // 卷叶（嫩叶）：池面零星几片半开筒状
  const rollGeo = lotusRollGeo();
  const rollMatL = leafMat(U.uWaterColor, U.uWaterColor, { height: 1.2, baseY: 0, strength: 0.5, mode: 1, transparent: true, backlight: 0.4 });
  const rollPts = pts.slice(12, 22);
  const rolls = makeInst(rollGeo, rollMatL, rollPts, { rng, y: 0.02, scale: (r) => 0.8 + r * 0.6, sy: 0.85, leanY: 0.7, leanZ: 0.7 });
  g.add(rolls);
  // 立叶（锥形伞叶）
  const standGeo = new THREE.ConeGeometry(0.55, 0.9, 8); standGeo.rotateX(Math.PI);
  const standMat = leafMat(U.uWaterColor, U.uWaterColor, { height: 1.2, baseY: 0, strength: 0.5, mode: 0, transparent: false, backlight: 0.5 });
  const standPts = pts.slice(0, 12);
  const stands = makeInst(standGeo, standMat, standPts, { rng, y: 0.28, scale: (r) => 0.8 + r * 0.5, sy: 1 });
  g.add(stands);
  // 荷花（花苞/半开/盛开 随机分配，随 uFlowerBloom；盛开配莲蓬）
  const petalMatL = leafMat(U.uLotus, U.uLotus, { height: 1, baseY: 0, strength: 0.3, mode: 3, transparent: true, backlight: 0.4 });
  const podMatL = leafMat(U.uWaterColor, U.uWaterColor, { height: 1, baseY: 0, strength: 0.3, mode: 3, transparent: true, backlight: 0.4 });
  const fpts = pts.slice(22, 54);      // 荷花 14 → 32（避开立叶0-12/卷叶12-22）
  const budPts = [], halfPts = [], fullPts = [];
  for (const sp of fpts) {
    const r = rng();
    if (r < 0.3) budPts.push(sp);
    else if (r < 0.65) halfPts.push(sp);
    else fullPts.push(sp);
  }
  if (budPts.length) g.add(makeInst(lotusBudGeo(), petalMatL, budPts, { rng, y: 0.06, scale: (r) => 0.8 + r * 0.5, sy: 1 }));
  if (halfPts.length) g.add(makeInst(lotusHalfGeo(), petalMatL, halfPts, { rng, y: 0.06, scale: (r) => 0.8 + r * 0.5, sy: 1 }));
  if (fullPts.length) {
    g.add(makeInst(lotusFullGeo(), petalMatL, fullPts, { rng, y: 0.06, scale: (r) => 0.8 + r * 0.5, sy: 1 }));
    g.add(makeInst(lotusPodGeo(), podMatL, fullPts, { rng, y: 0.2, scale: (r) => (0.8 + r * 0.5) * 0.8, sy: 1 }));
  }
  return g;
}

// ------------------------------------------------------------- ⑤ 花树（桂/梅/桃海棠）：圆冠 + 花点
function floweringTree(seed, rng, flowerU, canopyU) {
  const g = new THREE.Group();
  const h = 3.2 + rng() * 1.5;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.22, h * 0.7, 6), trunkMat);
  trunk.position.y = h * 0.35;
  trunk.castShadow = true;
  g.add(trunk);
  const canopyR = 2.2 + rng() * 0.8;
  const canopyMat = leafMat(canopyU, U.uLeafBright, { height: h, baseY: 0, strength: 0.8, mode: 0, transparent: false, backlight: 0.4 });
  // 圆冠：高细分 icosahedron + 顶点噪声微扰 → 蓬松冠形
  const canGeo = new THREE.IcosahedronGeometry(canopyR, 2);
  {
    const pos = canGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const rl = Math.sqrt(x * x + y * y + z * z) || 1;
      const bump = 1 + (rng() - 0.5) * 0.3;         // 顶点噪声微扰
      pos.setXYZ(i, (x / rl) * canopyR * bump, (y / rl) * canopyR * bump, (z / rl) * canopyR * bump);
    }
    pos.needsUpdate = true;
    canGeo.computeVertexNormals();
  }
  const canopy = new THREE.Mesh(canGeo, canopyMat);
  canopy.position.y = h * 0.72;
  canopy.scale.y = 0.85;
  canopy.castShadow = true;
  g.add(canopy);
  // 花点（instanced 十字花片，数量 40~70 随 flowerMul，贴近冠面 0.85~1.05×冠半径，花量随 uFlowerBloom）
  const flowerMul = getQuality().params.flowerMul;
  const dots = Math.max(8, Math.round((90 + Math.floor(rng() * 71)) * flowerMul));
  const dotGeo = crossPlane(0.17);
  const dotMat = leafMat(flowerU, flowerU, { height: h, baseY: 0, strength: 0.1, mode: 2, transparent: true, backlight: 0.35 });
  const inst = new THREE.InstancedMesh(dotGeo, dotMat, dots);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
  for (let i = 0; i < dots; i++) {
    const a = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    const r = canopyR * (0.85 + rng() * 0.2);        // 贴近冠面
    p.set(Math.cos(a) * Math.sin(phi) * r, h * 0.72 + Math.cos(phi) * r * 0.85, Math.sin(a) * Math.sin(phi) * r);
    e.set(rng() * Math.PI, rng() * Math.PI, 0);
    q.setFromEuler(e);
    s.set(1, 1, 1);
    m.compose(p, q, s);
    inst.setMatrixAt(i, m);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  g.add(inst);
  return g;
}

// ------------------------------------------------------------- ⑥ 低层花境 + 矮灌
function buildGroundFlowers(ctx) {
  const P = ctx.quality.params;
  const rng = mulberry32(2024);
  const season = Math.max(0, Math.min(3, Math.round(ctx.ENV.season)));
  // 主色按当前季节取一种花的 uniform 引用（仍随四时插值变色）
  const flowerU = [U.uPeach, U.uPeach, U.uOsmanthus, U.uPlum][season];
  const g = new THREE.Group();
  // 散布锚点：沿园路 + 建筑/景点前
  const pathAnchors = [
    [0, 56], [0, 48], [0, 40], [0, 36], [8, 28], [16, 20], [24, 12], [30, 6],
    [-8, 30], [-14, 24], [-22, 26], [-32, 18], [-34, 8], [-34, -20], [-34, -44],
    [10, 30], [18, 26], [24, 22],
  ];
  const frontAnchors = [
    [6, -6], [-4, 30], [30, 2], [36, 8], [0, 62], [24, 14], [-30, -50], [-38, -56],
    [16, 40], [14, -30], [12, -58], [20, -60],
  ];
  const all = pathAnchors.concat(frontAnchors);
  // 花境点阵（花量随 flowerMul）
  const nFlower = Math.round(900 * P.flowerMul);
  const fSpots = [];
  for (const [ax, az] of all) {
    const k = 6 + Math.floor(rng() * 9);
    for (let i = 0; i < k; i++) {
      const x = ax + (rng() - 0.5) * 6.5, z = az + (rng() - 0.5) * 6.5;
      if (inPool(x, z) || outOfBound(x, z)) continue;
      fSpots.push([x, z]);
      if (fSpots.length >= nFlower) break;
    }
    if (fSpots.length >= nFlower) break;
  }
  if (fSpots.length < 4) fSpots.push([4, 40], [6, 46], [-2, 38], [12, 34]); // 兜底（避免空实例漂在原点）
  const flowerMat = leafMat(flowerU, flowerU, { height: 1.2, baseY: 0, strength: 0.15, mode: 2, transparent: true, backlight: 0.4 });
  const flowers = makeInst(crossPlane(0.32), flowerMat, fSpots, { rng, y: 0.07, scale: (r) => 0.6 + r * 1.0, sy: 1, leanY: 0.5 });
  g.add(flowers);
  // 矮灌（灌丛点阵）
  const nShrub = Math.round(110 * P.flowerMul);
  const sSpots = [];
  for (const [ax, az] of all) {
    if (rng() < 0.55) continue;
    const x = ax + (rng() - 0.5) * 5, z = az + (rng() - 0.5) * 5;
    if (inPool(x, z) || outOfBound(x, z)) continue;
    sSpots.push([x, z]);
    if (sSpots.length >= nShrub) break;
  }
  const shrubMat = leafMat(U.uLeaf, U.uLeafBright, { height: 1.8, baseY: 0, strength: 0.5, mode: 0, transparent: false, backlight: 0.35 });
  const shrubs = makeInst(new THREE.IcosahedronGeometry(0.85, 1), shrubMat, sSpots, { rng, y: 0.2, scale: (r) => 0.55 + r * 0.8, sy: 0.8, leanY: 0.2 });
  g.add(shrubs);
  return g;
}

// ------------------------------------------------------------- ⑦ 廊檐藤蔓（凌霄/紫藤）
// 沿长廊两排柱攀爬的藤条 + 垂挂叶簇，给单调廊顶加绿色点缀。
// 柱位由 architecture.getCorridorPillars() 提供；颜色引用 U 共享 uniform（四时变色）。
function buildCorridorVines(ctx) {
  const P = ctx.quality.params;
  const mul = P.flowerMul ?? 1.0;
  if (mul <= 0) return null;
  const rng = mulberry32(20260828);
  const pillars = getCorridorPillars();
  if (!pillars.length) return null;
  const g = new THREE.Group();
  const mat = leafMat(U.uWillow, U.uLeafBright, { height: 2.8, baseY: 0, strength: 0.7, invert: 1, mode: 0, transparent: false, backlight: 0.6 });
  const spots = [];   // 叶簇 {x,y,z,sc}
  const nKeep = Math.max(1, Math.round(pillars.length * mul));
  for (let i = 0; i < nKeep; i++) {
    const [x, z] = pillars[i];
    const topY = 2.9 + rng() * 0.4;
    // 每根柱 2~3 条攀垂藤条（ribbon 弯垂）
    const nV = 2 + Math.floor(rng() * 2);
    for (let v = 0; v < nV; v++) {
      const a = rng() * Math.PI * 2;
      const out = 0.22 + rng() * 0.28;
      const drop = 1.0 + rng() * 1.1;
      const pts = bezierCurve(
        [x + Math.cos(a) * out * 0.4, topY - 0.1, z + Math.sin(a) * out * 0.4],
        [x + Math.cos(a) * out * 1.5, topY - drop * 0.35, z + Math.sin(a) * out * 1.5],
        [x + Math.cos(a) * out * 1.3, topY - drop * 0.7, z + Math.sin(a) * out * 1.3],
        [x + Math.cos(a) * out * 0.6, topY - drop, z + Math.sin(a) * out * 0.6],
        7,
      );
      const ribbon = new THREE.Mesh(ribbonGeo(pts, 0.045, 0.012), mat);
      ribbon.castShadow = false;
      g.add(ribbon);
      const nLeaf = 5 + Math.floor(rng() * 5);
      for (let l = 0; l < nLeaf; l++) {
        const q = pts[Math.floor((0.12 + rng() * 0.78) * (pts.length - 1))];
        spots.push([q.x + (rng() - 0.5) * 0.18, q.y - 0.03, q.z + (rng() - 0.5) * 0.18, 0.7 + rng() * 0.6]);
      }
    }
    // 柱基一丛
    const nBase = 3 + Math.floor(rng() * 3);
    for (let l = 0; l < nBase; l++) {
      const a = rng() * Math.PI * 2;
      const r = 0.12 + rng() * 0.15;
      spots.push([x + Math.cos(a) * r, 0.4 + rng() * 0.6, z + Math.sin(a) * r, 0.6 + rng() * 0.5]);
    }
  }
  // 叶簇 InstancedMesh（叶尖朝下悬挂）
  if (spots.length > 0) {
    const leafGeo = leafBlade(0.05, 0.3);
    const inst = new THREE.InstancedMesh(leafGeo, mat, spots.length);
    const mm = new THREE.Matrix4(), qq = new THREE.Quaternion(), ee = new THREE.Euler(),
          pp = new THREE.Vector3(), ss = new THREE.Vector3();
    spots.forEach((sp, i) => {
      pp.set(sp[0], sp[1], sp[2]);
      ee.set((rng() - 0.5) * 0.5, rng() * Math.PI * 2, Math.PI + (rng() - 0.5) * 0.9);
      qq.setFromEuler(ee);
      ss.set(sp[3], sp[3], sp[3]);
      mm.compose(pp, qq, ss);
      inst.setMatrixAt(i, mm);
    });
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    g.add(inst);
  }
  return g;
}

// ------------------------------------------------------------- init
export function init(ctx) {
  const scene = ctx.scene;
  const rng = mulberry32(99);
  const add = (o) => { scene.add(o); freezeMat(o); };

  // 垂柳（池岸 + 石舫旁）
  for (const [x, z] of [[-16, -6], [0, -38], [-8, -40], [-6, 26], [2, 24], [10, 30], [-22, -10]]) {
    const t = willowTree(rng() * 1000, rng);
    t.position.set(x, 0, z);
    add(t);
  }
  // 竹（成林 + 点缀）
  add(buildBamboo(ctx));
  // 松（zone7 松风琴台 + 入口迎客松）
  for (const [x, z, lean] of [[-34, -56, 0], [-40, -60, 0], [-30, -63, 0.06], [-42, -53, 0]]) {
    const t = pineTree(rng() * 1000, rng, lean);
    t.position.set(x, 0, z);
    add(t);
  }
  {
    const t = pineTree(777, rng, 0.12);   // 迎客松：略倾迎客
    t.position.set(0, 0, 58);
    add(t);
  }
  // 桂（金桂，zone4/zone7 附近）
  for (const [x, z] of [[28, 12], [24, 18], [20, 10], [-30, -50], [-36, -56], [36, 14]]) {
    const t = floweringTree(rng() * 1000, rng, U.uOsmanthus, U.uLeaf);
    t.position.set(x, 0, z);
    add(t);
  }
  // 梅（zone8 墙角 / zone7，冬花白粉点）
  for (const [x, z] of [[12, -60], [20, -62], [-30, -52]]) {
    const t = floweringTree(rng() * 1000, rng, U.uPlum, U.uLeaf);
    t.position.set(x, 0, z);
    add(t);
  }
  // 桃/海棠（沿园路与建筑旁，春花）
  for (const [x, z] of [[6, 50], [14, 40], [26, 6], [16, 24], [-4, 20], [40, 0]]) {
    const t = floweringTree(rng() * 1000, rng, U.uPeach, U.uLeaf);
    t.position.set(x, 0, z);
    add(t);
  }
  // 荷（池中）
  add(buildLotus(ctx));
  // 低层花境 + 矮灌
  add(buildGroundFlowers(ctx));
  // 廊檐藤蔓（绿意点缀长廊顶）
  const vines = buildCorridorVines(ctx);
  if (vines) add(vines);
}

export function update(_dt) { /* 风摆/花量都在 shader 里由共享 uniform 驱动，无需逐帧 JS 更新 */ }
