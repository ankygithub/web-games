// ============================================================================
// fx.js —— 氛围粒子：锦鲤 / 萤火虫 / 花瓣落叶。
// 全部用 Points + ShaderMaterial，每帧在 JS 更新位置缓冲（CPU 驱动）。
// 数量受 quality.params.particleMul 控制；运行时画质/季节变化自动重建数量。
// 注意：init 时 ctx.L 尚未生成（main.js 在全部 init 后才 resolve look），
// 因此颜色一律在 update 里从 ctx.L 读取（THREE.Color 实例）。
// ============================================================================
import * as THREE from 'three';
import { WORLD } from './config.js';
import { U } from './uniforms.js';

const POOL = WORLD.pool;          // { x:0, z:-2, rx:27, rz:40 }
const WATER = WORLD.waterLevel;   // 水面高度 0

let ctxRef = null;
let groundHeight = null;

/* ================================================================ 锦鲤 */

let koiGroup = null;
const koiData = [];               // { group, tail, curve, t, speed, phase }

// 池内椭圆内随机点（水面下 0.3）
function randInPool() {
  const a = Math.random() * Math.PI * 2;
  const r = Math.sqrt(Math.random());
  return new THREE.Vector3(
    POOL.x + Math.cos(a) * POOL.rx * 0.82 * r,
    WATER - 0.3,
    POOL.z + Math.sin(a) * POOL.rz * 0.85 * r,
  );
}
// 单条锦鲤的漫游闭合曲线
function makeFishCurve() {
  const pts = [];
  for (let i = 0; i < 5; i++) pts.push(randInPool());
  return new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
}
// 锦鲤配色（橙白 / 红白 / 金）
const KOI_COLORS = [
  { body: 0xef7a3a, tail: 0xd95f28, fin: 0xc7501f, belly: 0xf2e6d0 },  // 橙白
  { body: 0xe23b33, tail: 0xc0302a, fin: 0xa82822, belly: 0xf2e6d0 },  // 红白
  { body: 0xf2b13a, tail: 0xd9982a, fin: 0xc0861f, belly: 0xf7e3b0 },  // 金
];
// 建造一条锦鲤：椭球身（更长更扁）+ 白肚 + 摆动尾鳍 + 背鳍
function makeFish(variant) {
  const v = KOI_COLORS[variant % KOI_COLORS.length];
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.SphereGeometry(0.26, 14, 10),
    new THREE.MeshLambertMaterial({ color: v.body, emissive: 0x2a1405 }),
  );
  body.scale.set(1.32, 0.52, 0.44);          // 更长更扁（旧 1 / 0.62 / 0.5）
  g.add(body);
  // 白肚（下腹浅色，鳞色更有层次）
  const belly = new THREE.Mesh(
    new THREE.SphereGeometry(0.26, 12, 8),
    new THREE.MeshLambertMaterial({ color: v.belly, emissive: 0x2a241a }),
  );
  belly.scale.set(1.1, 0.28, 0.4);
  belly.position.set(0.02, -0.1, 0);
  g.add(belly);
  const tail = new THREE.Mesh(
    new THREE.PlaneGeometry(0.4, 0.34),
    new THREE.MeshLambertMaterial({ color: v.tail, side: THREE.DoubleSide, emissive: 0x2a1405 }),
  );
  tail.position.set(-0.36, 0, 0);
  g.add(tail);
  const fin = new THREE.Mesh(
    new THREE.PlaneGeometry(0.12, 0.18),
    new THREE.MeshLambertMaterial({ color: v.fin, side: THREE.DoubleSide, emissive: 0x1f0f04 }),
  );
  fin.position.set(-0.02, 0.22, 0);
  g.add(fin);
  return { group: g, tail };
}
function rebuildKoi() {
  if (!koiGroup) return;
  while (koiGroup.children.length) koiGroup.remove(koiGroup.children[0]);
  koiData.length = 0;
  const pm = ctxRef.quality ? ctxRef.quality.params.particleMul : 1;
  const winter = (ctxRef.ENV.seasonTo === 3 || ctxRef.ENV.season === 3);
  let n = 4;
  if (pm < 0.6) n = 2;                       // 低配减到 2 条
  if (winter) n = Math.max(1, n >> 1);       // 冬季减半
  for (let i = 0; i < n; i++) {
    const f = makeFish(i);
    f.t = Math.random();
    f.speed = 0.9 + Math.random() * 0.7;     // m/s
    f.phase = Math.random() * Math.PI * 2;
    // 群聚：偶数索引与前一条共用同一路径，t 相位错开 0.5（一前一后）
    if (i > 0 && i % 2 === 1) {
      const mate = koiData[i - 1];
      f.curve = mate.curve;
      f.t = (mate.t + 0.5) % 1;
      f.speed = mate.speed;
    } else {
      f.curve = makeFishCurve();
    }
    koiGroup.add(f.group);
    koiData.push(f);
  }
}

const _kp = new THREE.Vector3();
const _kt = new THREE.Vector3();
function updateKoi(dt) {
  if (koiData.length === 0) return;
  const t = U.uTime.value;
  for (const f of koiData) {
    f.t += dt * f.speed / f.curve.getLength();
    if (f.t > 1) f.t -= 1;
    f.curve.getPointAt(f.t, _kp);
    f.curve.getTangentAt(f.t, _kt);
    // 偶尔下潜/上浮（缓慢 sin 叠加，替代恒定 -0.3，保持在水面下）
    const dive = Math.sin(t * 0.35 + f.phase) * 0.12;
    f.group.position.set(_kp.x, _kp.y + dive, _kp.z);
    // +x 为鱼身长轴，朝向切线
    f.group.rotation.y = Math.atan2(-_kt.z, _kt.x);
    f.group.rotation.z = Math.sin(t * 1.2 + f.phase) * 0.08; // 身体微摆（更柔和，旧 0.05）
    f.tail.rotation.y = Math.sin(t * 4.5 + f.phase) * 0.7;   // 尾摆（更大幅更柔和，旧 6Hz/0.5）
  }
}

/* ================================================================ 萤火虫 */

const FF_MAX = 280;
let ffPoints = null, ffGeo = null, ffMat = null, ffCount = 0;
let ffAnchors = null; // 相机环绕盒内固定偏移 (x∈±30, y∈[1.5,17.5], z∈±30)

const FF_VS = /* glsl */ `
  attribute float aPhase;
  uniform float uTime;
  uniform float uSize;
  varying float vPhase;
  void main(){
    vPhase = aPhase;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize * (260.0 / max(-mv.z, 0.1));
    gl_Position = projectionMatrix * mv;
  }
`;
const FF_FS = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vPhase;
  void main(){
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    float a = smoothstep(0.5, 0.04, d);
    float br = 0.45 + 0.55 * (0.5 + 0.5 * sin(uTime * 2.2 + vPhase * 6.283));
    gl_FragColor = vec4(uColor, a * br * uOpacity);
  }
`;

function buildFireflies(pm) {
  if (ffGeo) ffGeo.dispose();
  if (ffMat) ffMat.dispose();
  ffCount = Math.max(8, Math.round(120 * pm));
  ffAnchors = new Float32Array(ffCount * 3);
  const pos = new Float32Array(ffCount * 3);
  const phase = new Float32Array(ffCount);
  for (let i = 0; i < ffCount; i++) {
    ffAnchors[i * 3] = (Math.random() * 2 - 1) * 30;   // x ∈ [-30,30]
    ffAnchors[i * 3 + 1] = 1.5 + Math.random() * 16;   // y ∈ [1.5,17.5]
    ffAnchors[i * 3 + 2] = (Math.random() * 2 - 1) * 30;
    phase[i] = Math.random();
  }
  ffGeo = new THREE.BufferGeometry();
  ffGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  ffGeo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  ffGeo.setDrawRange(0, ffCount);
  ffMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: U.uTime,
      uSize: { value: 0.9 },
      uColor: { value: new THREE.Color('#e8ef7a') },
      uOpacity: { value: 0 },
    },
    vertexShader: FF_VS,
    fragmentShader: FF_FS,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  ffPoints = new THREE.Points(ffGeo, ffMat);
  ffPoints.frustumCulled = false;
  ctxRef.scene.add(ffPoints);
}

function updateFireflies(dt) {
  if (!ffPoints) return;
  const L = ctxRef.L;
  const fire = L ? (L.firefly || 0) : 0;
  // 呼吸明暗随夜晚强度（uOpacity 缓动，避免跳变）
  const target = fire > 0.3 ? 1 : Math.max(0, fire * 3.3);
  const k = 1 - Math.exp(-dt * 2.5);
  ffMat.uniforms.uOpacity.value += (target - ffMat.uniforms.uOpacity.value) * k;
  ffPoints.visible = fire > 0.02;
  if (!ffPoints.visible) return;

  const camPos = ctxRef.camera.position;
  const pos = ffGeo.attributes.position.array;
  const t = U.uTime.value;
  // 相机环绕盒：锚点 + 相机位置 + 缓慢飘动（始终围绕观者）
  for (let i = 0; i < ffCount; i++) {
    const i3 = i * 3;
    pos[i3] = camPos.x + ffAnchors[i3] + Math.sin(t * 0.3 + i) * 0.8;
    pos[i3 + 1] = camPos.y + ffAnchors[i3 + 1] + Math.sin(t * 0.5 + i * 1.7) * 0.6;
    pos[i3 + 2] = camPos.z + ffAnchors[i3 + 2] + Math.cos(t * 0.4 + i * 2.3) * 0.8;
  }
  ffGeo.attributes.position.needsUpdate = true;
}

/* ================================================================ 花瓣 / 落叶 */

const LEAF_MAX = 180;
let leafPoints = null, leafGeo = null, leafMat = null, leafCount = 0;
let leafPos = null, leafVel = null, leafSeed = null;
const _leafCol = new THREE.Color(); // 混合色 scratch

const LF_VS = /* glsl */ `
  uniform float uTime;
  uniform float uSize;
  attribute float aPhase;
  varying float vPhase;
  void main(){
    vPhase = aPhase;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize * (300.0 / max(-mv.z, 0.1));
    gl_Position = projectionMatrix * mv;
  }
`;
const LF_FS = /* glsl */ `
  precision highp float;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vPhase;
  void main(){
    vec2 p = gl_PointCoord - 0.5;
    p.x *= 1.35;                       // 略呈花瓣/叶片形
    float d = length(p);
    float a = smoothstep(0.5, 0.12, d);
    float tw = 0.75 + 0.25 * sin(vPhase * 6.283 + gl_PointCoord.x * 40.0); // 明暗微差
    gl_FragColor = vec4(uColor * (0.8 + 0.35 * tw), a * uOpacity);
  }
`;

// 花园范围内随机出生点（y 在上空）
function spawnLeaf(i) {
  const i3 = i * 3;
  leafPos[i3] = (Math.random() * 2 - 1) * 50;
  leafPos[i3 + 1] = 5 + Math.random() * 8;      // y ∈ [5,13]
  leafPos[i3 + 2] = (Math.random() * 2 - 1) * 56;
  leafVel[i3] = (Math.random() - 0.5) * 1.2;
  leafVel[i3 + 1] = 0.4 + Math.random() * 0.5;  // 初始略上漂再下落
  leafVel[i3 + 2] = (Math.random() - 0.5) * 1.2;
  leafSeed[i] = Math.random();
}

function buildLeaves(pm) {
  if (leafGeo) leafGeo.dispose();
  if (leafMat) leafMat.dispose();
  leafCount = Math.max(6, Math.round(60 * pm));
  leafPos = new Float32Array(LEAF_MAX * 3);
  leafVel = new Float32Array(LEAF_MAX * 3);
  leafSeed = new Float32Array(LEAF_MAX);
  for (let i = 0; i < LEAF_MAX; i++) spawnLeaf(i);
  const pos = new Float32Array(LEAF_MAX * 3);
  pos.set(leafPos);
  const phase = new Float32Array(LEAF_MAX);
  phase.set(leafSeed);
  leafGeo = new THREE.BufferGeometry();
  leafGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  leafGeo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  leafGeo.setDrawRange(0, leafCount);
  leafMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: U.uTime,
      uSize: { value: 0.55 },
      uColor: { value: new THREE.Color('#f7a8c8') },
      uOpacity: { value: 0 },
    },
    vertexShader: LF_VS,
    fragmentShader: LF_FS,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  leafPoints = new THREE.Points(leafGeo, leafMat);
  leafPoints.frustumCulled = false;
  ctxRef.scene.add(leafPoints);
}

// 连续季节值 0..3.999（季节过渡插值）
function continuousSeason() {
  const e = ctxRef.ENV;
  return e.season + (e.seasonTo - e.season) * (e.seasonBlend || 0);
}
function circDist(a, b) { const d = Math.abs(a - b); return Math.min(d, 4 - d); }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }

function updateLeaves(dt) {
  if (!leafPoints) return;
  const L = ctxRef.L;
  // 春花瓣 / 秋落叶 的可视强度（平滑过渡，0=隐藏）
  const s = continuousSeason();
  const springF = clamp01(1 - circDist(s, 0) / 0.55);
  const autumnF = clamp01(1 - circDist(s, 2) / 0.55);
  const vis = Math.max(springF, autumnF);
  const k = 1 - Math.exp(-dt * 2.5);
  const op = leafMat.uniforms.uOpacity.value;
  leafMat.uniforms.uOpacity.value = op + (vis - op) * k;
  leafPoints.visible = leafMat.uniforms.uOpacity.value > 0.02;
  if (leafPoints.visible && L) {
    // 颜色在桃花色与秋叶色之间按强度混合（春>秋用桃花，反之用落叶）
    const w = autumnF / (springF + autumnF + 1e-5);
    _leafCol.copy(L.flowers.peach).lerp(L.foliage[1], w);
    leafMat.uniforms.uColor.value.copy(_leafCol);
  }
  if (!leafPoints.visible) return;

  const wind = U.uWindDir.value, ws = U.uWindStrength.value;
  const t = U.uTime.value;
  const pos = leafGeo.attributes.position.array;
  for (let i = 0; i < leafCount; i++) {
    const i3 = i * 3;
    // 风（水平）+ 重力 + 阻尼，外加摇摆
    leafVel[i3] += wind.x * ws * 1.6 * dt;
    leafVel[i3 + 2] += wind.y * ws * 1.6 * dt;
    leafVel[i3 + 1] -= 2.2 * dt;
    leafVel[i3] *= (1 - dt * 0.3);
    leafVel[i3 + 2] *= (1 - dt * 0.3);
    leafPos[i3] += leafVel[i3] * dt;
    leafPos[i3 + 2] += leafVel[i3 + 2] * dt;
    leafPos[i3 + 1] += leafVel[i3 + 1] * dt;
    leafPos[i3] += Math.sin(t * 0.8 + leafSeed[i] * 6.283) * 0.3 * dt;
    // 遇地面（或水面/池底）重生
    const gh = groundHeight ? groundHeight(leafPos[i3], leafPos[i3 + 2]) : -1.2;
    if (leafPos[i3 + 1] <= Math.max(gh, -1.0)) spawnLeaf(i);
    pos[i3] = leafPos[i3];
    pos[i3 + 1] = leafPos[i3 + 1];
    pos[i3 + 2] = leafPos[i3 + 2];
  }
  leafGeo.attributes.position.needsUpdate = true;
}

/* ================================================================ 接触阴影（接地感） */

// 径向软影纹理：中心黑、边缘透明（假 AO/接触影）
function radialTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.5)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 给建筑/石作（常规 mesh）与树木（已知点位）铺接触影，消除"飘浮感"
function addContactShadows(ctx) {
  const tex = radialTex();
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.72 });
  const plane = new THREE.PlaneGeometry(1, 1);
  const mk = (x, z, w, y, opacity) => {
    // 大片淡接触影（竹林/假山）透明度与常规影不同 → 独立材质
    const m = (opacity != null && opacity !== mat.opacity) ? mat.clone() : mat;
    if (m !== mat) m.opacity = opacity;
    const p = new THREE.Mesh(plane, m);
    p.position.set(x, y, z);
    p.rotation.x = -Math.PI / 2;
    p.scale.set(w, w, 1);
    p.renderOrder = 4;
    p.frustumCulled = false;
    ctx.scene.add(p);
  };
  // 1) 常规大 mesh（建筑/石作/桌凳）：按包围盒计算接地影
  ctx.scene.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || !o.castShadow) return;
    if (o.geometry && o.geometry.type === 'TorusGeometry') return; // 梁枋/漏窗环等细件
    const box = new THREE.Box3().setFromObject(o);
    const size = box.getSize(new THREE.Vector3());
    if (size.x * size.z < 2.5) return; // 柱/栏杆/宝顶等太细跳过
    const cx = (box.min.x + box.max.x) / 2;
    const cz = (box.min.z + box.max.z) / 2;
    const gy = groundHeight ? groundHeight(cx, cz) : 0;
    if (gy <= -1.2 || gy > 2) return;  // 水面上/高处不铺
    mk(cx, cz, Math.max(size.x, size.z) * 0.5, gy + 0.03);
  });
  // 2) 树木（柳/松/迎客松）：按 plants.js 点位铺影
  const trees = [
    [-16, -6], [0, -38], [-8, -40], [-6, 26], [2, 24], [10, 30], [-22, -10],
    [-34, -56], [-40, -60], [-30, -63], [-42, -53], [0, 58],
  ];
  for (const [x, z] of trees) {
    const gy = groundHeight ? groundHeight(x, z) : 0;
    if (gy <= -1.2 || gy > 1) continue;
    mk(x, z, 3.2, gy + 0.03);
  }
  // 3) 竹林（zone5 竹影听雨，中心约 (-36,-32)）：铺 2~3 片较大淡影让竹丛"落地"
  const bamboo = [[-36, -32], [-40, -28], [-32, -36]];
  for (const [x, z] of bamboo) {
    const gy = groundHeight ? groundHeight(x, z) : 0;
    if (gy <= -1.2 || gy > 1) continue;
    mk(x, z, 18, gy + 0.03, 0.25);     // 半径 ~9m
  }
  // 4) 假山群（zone2 假山迷踪，中心约 (-32,24)）：铺一片大接触影
  const rgy = groundHeight ? groundHeight(-32, 24) : 0;
  if (rgy > -1.2 && rgy <= 1) mk(-32, 24, 18, rgy + 0.03, 0.3); // 半径 ~9m
}

/* ================================================================ 模块入口 */

let lastPm = -1, lastWinter = null;

export function init(ctx) {
  ctxRef = ctx;
  const t = ctx.world.mods['terrain'];
  if (t && typeof t.groundHeight === 'function') groundHeight = t.groundHeight;

  koiGroup = new THREE.Group();
  ctx.scene.add(koiGroup);
  rebuildKoi();

  const pm = ctx.quality ? ctx.quality.params.particleMul : 1;
  buildFireflies(pm);
  buildLeaves(pm);
  addContactShadows(ctx);
  lastPm = pm;
  lastWinter = (ctx.ENV.seasonTo === 3 || ctx.ENV.season === 3);
}

export function update(dt) {
  const pm = ctxRef.quality ? ctxRef.quality.params.particleMul : 1;
  const winter = (ctxRef.ENV.seasonTo === 3 || ctxRef.ENV.season === 3);
  // 画质/季节变化时重建粒子数量（懒检测，避免每帧重建）
  if (pm !== lastPm) {
    lastPm = pm;
    buildFireflies(pm);
    buildLeaves(pm);
    rebuildKoi();
  }
  if (winter !== lastWinter) {
    lastWinter = winter;
    rebuildKoi();
  }
  updateKoi(dt);
  updateFireflies(dt);
  updateLeaves(dt);
}
