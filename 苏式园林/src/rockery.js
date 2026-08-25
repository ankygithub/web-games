// ============================================================================
// rockery.js —— 山石：太湖石（瘦/皱抽象）、假山群 + 隧道、月洞门（框景）、
// 点景石、石桌凳、石拱桥 + 九曲桥。全部 MeshStandardMaterial（吃真实灯光），
// 静态后 matrixAutoUpdate=false。假山高度可被相机观察到即可，不必精确碰撞。
// ============================================================================
import * as THREE from 'three';
import { WORLD, PATHS } from './config.js';
import { getTextures } from './textures.js';
import { groundHeight } from './terrain.js';

const POOL = WORLD.pool;

/* ------------------------------------------------------------- 工具：RNG */

// mulberry32：确定性伪随机（同一 seed 每次布局一致）
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 石质材质：灰白冷色（0x9aa0a6 ~ 0xb8bcc2），粗糙磨砂，吃真实灯光
function stoneMat(rng) {
  const c = new THREE.Color().setHex(0x9aa0a6).lerp(new THREE.Color(0xb8bcc2), rng());
  return new THREE.MeshStandardMaterial({ color: c, roughness: 0.92, metalness: 0.04, flatShading: true });
}

// 模块级画质（init 时写入）：太湖石细分预算（config 的 rockSeg: 6/8/10/12）
let SEG = 8;
// 程序化石理纹理（init 时从 getTextures() 惰性获取，避免模块加载期触碰 document）
let STONE_TEX = null;

// 太湖石材质：苔藓顶点色 + 石理纹理，粗糙磨砂吃光（clone 纹理以免污染共享）
function rockMat() {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.95,
    metalness: 0.04,
  });
  const tex = STONE_TEX || getTextures().stone;
  if (tex) {
    const t = tex.clone();
    t.repeat.set(2, 2);
    t.needsUpdate = true;
    m.map = t;
    m.needsUpdate = true;
  }
  return m;
}

// 给 mesh 顶部加重苔绿（隧道岩柱等需要明显苔顶）
function mossCap(mesh) {
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const col = geo.attributes.color;
  if (!pos || !col) return;
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) maxY = Math.max(maxY, pos.getY(i));
  const moss = new THREE.Color(0x3f6a2e);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const w = THREE.MathUtils.smoothstep(maxY - 0.9, maxY, y);
    if (w <= 0) continue;
    c.fromBufferAttribute(col, i).lerp(moss, w * 0.7);
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}

// 池畔石：贴近水面处加深水渍线（底部第二顶点色段再压暗、微偏蓝灰）
function waterStain(mesh) {
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const col = geo.attributes.color;
  if (!pos || !col) return;
  const stain = new THREE.Color(0x1e2c36); // 深蓝灰水渍
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const w = THREE.MathUtils.smoothstep(0.15, -0.85, y); // 越低越强
    if (w <= 0) continue;
    c.fromBufferAttribute(col, i).lerp(stain, w * 0.85);
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}

/**
 * 太湖石：icosahedron 顶点按多频方向性噪声扰动（瘦/皱抽象）+ 蚀洞凹陷（透）
 * + 上窄下宽轮廓；苔藓渐变顶点色（顶部/向阳绿、主体灰白、底部深灰兼水渍）。
 * 返回单个 Mesh，用方调用方自行摆位置/缩放/旋转。
 */
export function buildRock(rng, seed) {
  // rockSeg 是"细分预算"而非 icosahedron detail（detail 是 20*4^n 个面，8 档即百万级）。
  // 映射成低模 detail（1~3），配 flatShading 呈现棱角分明的瘦皱太湖石风格。
  const detail = Math.max(1, Math.min(3, Math.round((SEG - 4) / 2)));
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  // 瘦：XZ 方向压扁（太湖石多修长），每块石随机
  const thinX = 0.5 + rng() * 0.4;
  const thinZ = 0.55 + rng() * 0.4;

  // 蚀洞（透）：1~3 个随机朝向的孔心，靠近孔心的顶点沿径向向内收缩成凹陷，
  // 呈现"透孔"观感（凹陷 + 内凹即可，不必真打通网格）
  const nHoles = 1 + Math.floor(rng() * 3);
  const holes = [];
  for (let h = 0; h < nHoles; h++) {
    const d = new THREE.Vector3(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1).normalize();
    holes.push({
      x: d.x, y: d.y, z: d.z,
      rad: 0.16 + rng() * 0.22,   // 孔角半径（弧度）
      depth: 0.32 + rng() * 0.34, // 蚀入强度（越大越"透"）
    });
  }
  // 向阳面（苔藓偏绿朝向）随 seed 变化，避免每块石同一方向
  const sun = new THREE.Vector3(Math.cos(seed), 0.45, Math.sin(seed)).normalize();

  // 苔藓渐变三基色（Color 构造自动转线性工作空间，与 material.color 一致）
  const baseC = new THREE.Color(0x9aa0a6); // 主体灰白
  const darkC = new THREE.Color(0x24262a); // 底部深灰（兼水渍）
  const mossC = new THREE.Color(0x4f7038); // 苔绿
  const col = new THREE.Color();
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    v.normalize();
    const ang = Math.atan2(v.z, v.x);
    const lat = Math.asin(THREE.MathUtils.clamp(v.y, -1, 1));

    // 多频方向性褶皱：低→高频叠加（×23 基础上加 ×47/×89 高频弱分量）
    let n = Math.sin(ang * 5.3 + seed * 2.7) * Math.sin(lat * 3.1 + seed * 1.3)
          + 0.55 * Math.sin(ang * 11.7 - seed * 1.9) * Math.sin(lat * 7.3 + seed * 4.1)
          + 0.30 * Math.sin(ang * 23.1 + seed * 0.7) * Math.sin(lat * 17.9 - seed * 2.3)
          + 0.17 * Math.sin(ang * 47.3 + seed * 3.1) * Math.sin(lat * 41.7 - seed * 5.1)
          + 0.07 * Math.sin(ang * 89.1 - seed * 1.1) * Math.sin(lat * 83.3 + seed * 6.3);
    // 尖锐棱脊：abs(sin) 在过零点形成 V 形沟/脊，配 flatShading 呈嶙峋折面
    n += 0.22 * (Math.abs(Math.sin(ang * 7.3 + seed * 0.9)) - 0.5) * (1 - Math.abs(lat) * 0.5);
    n /= 2.20;

    // 蚀洞：孔心附近沿径向向内收缩（cavity 记录蚀入量用于内壁压暗）
    let r = 1.0 + n * 0.55;
    let cavity = 0;
    for (const h of holes) {
      const cosA = v.x * h.x + v.y * h.y + v.z * h.z;
      const a = Math.acos(THREE.MathUtils.clamp(cosA, -1, 1));
      const edge = 1 - THREE.MathUtils.smoothstep(h.rad, h.rad * 1.7, a); // 孔内=1 孔外=0
      const pull = edge * edge * h.depth;
      r -= pull;
      cavity = Math.max(cavity, pull);
    }
    r = Math.max(r, 0.28); // 保底：防过深反转/NaN

    // 上窄下宽：底部外扩、顶部内收（只压水平分量，保持瘦长竖向）
    const latT = lat / (Math.PI / 2); // -1(底)..1(顶)
    const taper = 1 - 0.20 * latT;

    v.multiplyScalar(r);
    v.x *= thinX * taper;
    v.z *= thinZ * taper;
    pos.setXYZ(i, v.x, v.y, v.z);

    // 苔藓渐变顶点色：顶部/向阳面绿、主体灰白、底部深灰（水渍用第二色段）
    const h01 = THREE.MathUtils.clamp(v.y * 0.5 + 0.5, 0, 1);
    const facing = Math.max(0, v.dot(sun));
    const mossW = THREE.MathUtils.clamp(
      THREE.MathUtils.smoothstep(0.52, 1.0, h01) * 0.9 + facing * 0.35, 0, 1);
    const darkW = THREE.MathUtils.clamp(THREE.MathUtils.smoothstep(0.45, 0.0, h01), 0, 1);
    col.copy(baseC).lerp(darkC, darkW * 0.92).lerp(mossC, mossW * 0.85);
    if (cavity > 0.02) col.multiplyScalar(1 - cavity * 0.4); // 蚀洞内壁压暗，显"透"
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, rockMat());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** 往 group 里摆一块石：位置/随机旋转/缩放 */
function addRock(group, rng, seed, x, y, z, sx, sy, sz) {
  const mesh = buildRock(rng, seed);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  mesh.rotation.set(rng() * 0.6 - 0.3, rng() * Math.PI * 2, rng() * 0.6 - 0.3);
  group.add(mesh);
  return mesh;
}

/* ------------------------------------------------------------- 几何判断 */

function inPool(x, z) {
  const dx = (x - POOL.x) / POOL.rx, dz = (z - POOL.z) / POOL.rz;
  return dx * dx + dz * dz < 1.0;
}

// 点到园路折线的最小距离（避开路径中央放置点景石）
function distToPaths(x, z) {
  let best = Infinity;
  for (const p of PATHS) {
    for (let i = 0; i < p.pts.length - 1; i++) {
      const a = p.pts[i], b = p.pts[i + 1];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const len2 = dx * dx + dz * dz || 1e-6;
      let t = ((x - a[0]) * dx + (z - a[1]) * dz) / len2;
      t = Math.max(0, Math.min(1, t));
      const px = a[0] + dx * t, pz = a[1] + dz * t;
      best = Math.min(best, Math.hypot(x - px, z - pz));
    }
  }
  return best;
}

/* ------------------------------------------------------------ 假山群 + 隧道 */

function buildMountain(rng) {
  const g = new THREE.Group();
  const seed = 3.7;
  const baseX = -32, baseZ = 24;                     // group 世界位（假山迷踪区）
  // 贴地中心高：相对坐标(lx,lz)处地面高度 + 半高*0.9（底部微埋，杜绝悬浮）
  const gy = (lx, lz, sy) => groundHeight(baseX + lx, baseZ + lz) + sy * 0.45;

  // 主峰堆叠 4 层（总高收敛约 6m，敦实）：底层贴地，上层架在底层顶并重叠
  let y = gy(0, 0, 3.2);
  addRock(g, rng, seed, 0, y, 0, 4.4, 3.2, 3.6);
  let top = y + 3.2 * 0.5;
  y = top - 0.5;
  addRock(g, rng, seed + 1.3, -0.8, y, 0.6, 3.0, 2.6, 2.6);
  top = y + 2.6 * 0.5;
  y = top - 0.45;
  addRock(g, rng, seed + 2.1, 0.4, y, -0.5, 2.0, 2.0, 1.8);
  top = y + 2.0 * 0.5;
  y = top - 0.35;
  addRock(g, rng, seed + 3.0, -0.2, y, 0.2, 1.3, 1.4, 1.2);

  // 侧峰（贴地）
  addRock(g, rng, seed + 4.0, 3.4, gy(3.4, -2.0, 3.6), -2.0, 2.6, 3.6, 2.4);
  addRock(g, rng, seed + 5.0, -3.6, gy(-3.6, 1.8, 2.8), 1.8, 2.2, 2.8, 2.0);

  // 山脚散石（贴地）
  addRock(g, rng, seed + 6.0, 1.8, gy(1.8, 2.6, 1.0), 2.6, 1.4, 1.0, 1.2);
  addRock(g, rng, seed + 7.0, -2.0, gy(-2.0, -2.4, 0.9), -2.4, 1.2, 0.9, 1.0);

  // 隧道：两侧竖岩 + 顶部横板形成拱洞（岩柱贴地、横板架柱顶）
  const tg = new THREE.Group();
  tg.position.set(-5.5, 0, -3.5);                     // 隧道世界位 = (-37.5, 20.5)
  const tgy = (lx, lz, sy) => groundHeight(baseX - 5.5 + lx, baseZ - 3.5 + lz) + sy * 0.45;
  const pL = addRock(tg, rng, seed + 8.0, -2.4, tgy(-2.4, 0, 3.8), 0, 1.7, 3.8, 1.5);
  const pR = addRock(tg, rng, seed + 9.0, 2.4, tgy(2.4, 0, 3.6), 0, 1.7, 3.6, 1.5);
  mossCap(pL); // 两侧岩柱苔绿顶（位置不变）
  mossCap(pR);
  // 横板：架在两柱顶之上（重叠覆盖柱顶）
  const capY = Math.max(pL.position.y + pL.scale.y * 0.5, pR.position.y + pR.scale.y * 0.5) - 0.3;
  addRock(tg, rng, seed + 10.0, 0, capY, 0, 4.6, 1.3, 1.9);
  g.add(tg);

  g.position.set(-32, 0, 24); // zone2 假山迷踪
  return g;
}

/* ------------------------------------------------------------ 月洞门（框景） */

/** 白墙 + 圆环门洞（环 = Torus 细管），可移动复用 */
export function buildMoonGate() {
  const g = new THREE.Group();
  const wall = new THREE.MeshStandardMaterial({ color: 0xefe8dc, roughness: 0.95, side: THREE.DoubleSide });
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.7, metalness: 0.1 });

  const wallW = 6.6, wallH = 5.0, thick = 0.45;
  const holeR = 1.5, holeY = 2.2; // 圆洞中心

  // 左右墙板（中间留圆洞）
  const sideW = (wallW / 2) - holeR - 0.1;
  const left = new THREE.Mesh(new THREE.BoxGeometry(sideW, wallH, thick), wall);
  left.position.set(-(wallW / 2 + sideW) / 2, wallH / 2, 0);
  const right = left.clone();
  right.position.x = -left.position.x;
  // 顶部墙板
  const topH = wallH - (holeY + holeR);
  const top = new THREE.Mesh(new THREE.BoxGeometry(wallW, topH, thick), wall);
  top.position.set(0, wallH - topH / 2, 0);
  // 门槛
  const base = new THREE.Mesh(new THREE.BoxGeometry(wallW, 0.4, thick + 0.2), wall);
  base.position.set(0, 0.2, 0);
  // 圆环门洞
  const ring = new THREE.Mesh(new THREE.TorusGeometry(holeR, 0.12, 10, 44), ringMat);
  ring.position.set(0, holeY, 0);

  g.add(left, right, top, base, ring);
  return g;
}

/* ------------------------------------------------------------ 点景石散布 */

function scatterRocks(rng) {
  const g = new THREE.Group();
  const seed = 91.0;

  // 沿园路两侧（偏移垂直方向，避开路心与池内）
  for (const p of PATHS) {
    const pts = p.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(segLen / 7));
      for (let k = 0; k < n; k++) {
        const t = (k + rng()) / n;
        const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
        const side = rng() < 0.5 ? -1 : 1;
        const off = 2.4 + rng() * 2.6;
        const dx = -(b[1] - a[1]), dz = (b[0] - a[0]);
        const len = Math.hypot(dx, dz) || 1;
        const px = x + dx / len * off * side, pz = z + dz / len * off * side;
        if (inPool(px, pz)) continue;
        if (distToPaths(px, pz) < 1.8) continue;
        const s = 0.5 + rng() * 0.9;
        const sy = s * (0.9 + rng() * 0.8);
        addRock(g, rng, seed + k * 7 + i * 13, px, groundHeight(px, pz) + sy * 0.45, pz, s, sy, s);
      }
    }
  }

  // 池畔一圈点景石（贴池缘外）
  for (let i = 0; i < 18; i++) {
    const a = rng() * Math.PI * 2;
    const r = 1.06 + rng() * 0.16;
    const px = POOL.x + Math.cos(a) * POOL.rx * r;
    const pz = POOL.z + Math.sin(a) * POOL.rz * r;
    if (distToPaths(px, pz) < 1.6) continue;
    const s = 0.6 + rng() * 1.1;
    const sy = s * (0.8 + rng() * 0.9);
    const rock = addRock(g, rng, seed + 200 + i * 3, px, groundHeight(px, pz) + sy * 0.45, pz, s, sy, s);
    waterStain(rock); // 池畔水渍线（贴近水面底部深色）
  }

  // zone7 琴台旁散石
  for (let i = 0; i < 5; i++) {
    const a = rng() * Math.PI * 2;
    const rr = 3 + rng() * 4;
    const px = -36 + Math.cos(a) * rr, pz = -58 + Math.sin(a) * rr;
    if (inPool(px, pz)) continue;
    if (distToPaths(px, pz) < 1.6) continue;
    const s = 0.5 + rng() * 0.9;
    const sy = s * (0.8 + rng() * 0.8);
    addRock(g, rng, seed + 300 + i * 5, px, groundHeight(px, pz) + sy * 0.45, pz, s, sy, s);
  }

  return g;
}

/* ------------------------------------------------------------ 石桌凳（zone7） */

export function buildTableSet(rng) {
  const g = new THREE.Group();
  const mat = stoneMat(rng);
  // 石桌：桌面盘 + 石柱 + 底座
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.8, 0.12, 14), mat);
  top.position.y = 0.82;
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.76, 10), mat);
  pillar.position.y = 0.42;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 0.1, 12), mat);
  base.position.y = 0.06;
  g.add(top, pillar, base);
  // 石凳 2~4 个围桌
  const n = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rng() * 0.5;
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.34, 10), mat);
    seat.position.set(Math.cos(a) * 1.25, 0.2, Math.sin(a) * 1.25);
    g.add(seat);
  }
  g.position.set(-36, 0, -58);
  g.rotation.y = rng() * Math.PI * 2;
  return g;
}

/* ------------------------------------------------------------ 石拱桥 */

// 石作材质：复用 stoneMat 基色 + 程序化石理纹理（clone 以免污染共享纹理）
function stoneTex(rng, repeat) {
  const m = stoneMat(rng);
  if (STONE_TEX) {
    const t = STONE_TEX.clone();
    t.repeat.set(repeat, repeat);
    t.needsUpdate = true;
    m.map = t;
    m.needsUpdate = true;
  }
  return m;
}

// 栏板：细长矩形薄板，中部镂空圆孔（ExtrudeGeometry + Shape 打孔，真实透空）
function hollowPanel(length, height, thickness, holeR) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(length, 0);
  s.lineTo(length, height);
  s.lineTo(0, height);
  s.closePath();
  const hole = new THREE.Path();
  hole.absarc(length / 2, height / 2, holeR, 0, Math.PI * 2, true);
  s.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false, curveSegments: 24 });
  geo.translate(-length / 2, -height / 2, -thickness / 2); // 居中，位置即面板中心
  return geo;
}

export function buildArchBridge(rng) {
  const g = new THREE.Group();
  const mat = stoneTex(rng, 3);     // 桥面石板（Box UV 0..1，多平铺显石缝）
  const balMat = stoneTex(rng, 1);  // 栏板/望柱/横栏/抱鼓石
  const archMat = stoneTex(rng, 1); // 拱券
  // 水心亭岛连接东岸：方向 (18,4)→(6,-6)
  const ax = 18, az = 4, bx = 6, bz = -6;
  const dirX = bx - ax, dirZ = bz - az;
  const len = Math.hypot(dirX, dirZ);
  const n = Math.max(10, Math.round(len / 1.3));  // 提高分段数，桥面弧线更平滑
  const rotY = Math.atan2(dirX, dirZ);            // 局部 Z 对齐桥向（修正朝向）
  const nx = -dirZ / len, nz = dirX / len;        // 垂直方向（沿用）
  const rotX = Math.atan2(-dirZ, dirX);           // 局部 X 对齐桥向（栏板用）
  const archH = 0.8;                              // 拱高略增
  const archY = (t) => 0.25 + Math.sin(t * Math.PI) * archH;

  // 桥面石板：独立石板 + 随 sin 弧线抬升
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = ax + dirX * t, z = az + dirZ * t;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.22, len / n + 0.04), mat);
    slab.position.set(x, archY(t), z);
    slab.rotation.y = rotY;
    slab.castShadow = true;
    slab.receiveShadow = true;
    g.add(slab);
  }

  // 两侧栏板式护栏：望柱 + 连续栏板（镂空圆孔）+ 顶部横栏，随拱起伏
  for (const side of [-1, 1]) {
    const ox = nx * side * 1.30, oz = nz * side * 1.30;
    // 望柱：每 2 段一柱，比散柱更疏朗古雅
    for (let i = 0; i <= n; i += 2) {
      const t = i / n;
      const x = ax + dirX * t, z = az + dirZ * t;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.68, 0.18), balMat);
      post.position.set(x + ox, archY(t) + 0.42, z + oz);
      post.castShadow = true;
      post.receiveShadow = true;
      g.add(post);
    }
    // 连续栏板：相邻望柱之间一块，中部镂空圆孔
    for (let i = 0; i < n; i += 2) {
      const t0 = i / n, t1 = Math.min((i + 2) / n, 1);
      const t = (t0 + t1) / 2;
      const x = ax + dirX * t, z = az + dirZ * t;
      const segLen = len * (t1 - t0);
      const panel = new THREE.Mesh(hollowPanel(segLen, 0.52, 0.1, 0.17), balMat);
      panel.position.set(x + ox, archY(t) + 0.44, z + oz);
      panel.rotation.y = rotX;
      panel.castShadow = true;
      panel.receiveShadow = true;
      g.add(panel);
    }
    // 顶部横栏：每段一根细长条，随拱平滑
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = ax + dirX * t, z = az + dirZ * t;
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.09, len / n + 0.04), balMat);
      rail.position.set(x + ox, archY(t) + 0.80, z + oz);
      rail.rotation.y = rotY;
      rail.castShadow = true;
      rail.receiveShadow = true;
      g.add(rail);
    }
  }

  // 拱券：桥下弧形石券（圆弧楔形石块排成拱），从两端近水面起拱到桥面下
  {
    const m = 18;              // 券石数量
    const bandW = 2.7;         // 券带宽度（略宽于桥面，露出券脸）
    const radTh = 0.55;        // 券石径向厚度
    const ySpr = 0.05;         // 起拱高度（近水面）
    const yCr = 0.90;          // 拱顶外缘高度（贴桥面下，留缝防 z-fight）
    const aHalf = len / 2;
    const s = yCr - ySpr;
    const R = (aHalf * aHalf + s * s) / (2 * s); // 外缘圆弧半径
    const Rm = R - radTh * 0.5;                  // 券石中心所在半径
    const yc = ySpr + s - R;                     // 拱心高度
    const th0 = Math.asin(Math.min(1, aHalf / R));
    const fx = dirX / len, fz = dirZ / len;      // 桥向单位向量
    const zAxis = new THREE.Vector3(nx, 0, nz);  // 券带方向（垂直桥向）
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    for (let k = 0; k <= m; k++) {
      const th = -th0 + (2 * th0) * (k / m);
      const u = Math.sin(th) * Rm;               // 沿桥向偏移
      const v = yc + Math.cos(th) * Rm;          // 高度
      // 径向单位向量（自拱心向外），券石沿此方向放置
      const rx = fx * Math.sin(th), ry = Math.cos(th), rz = fz * Math.sin(th);
      const xAxis = new THREE.Vector3(rx, ry, rz).normalize();
      const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
      const quat = new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis)
      );
      const vox = new THREE.Mesh(new THREE.BoxGeometry(radTh, 0.78, bandW), archMat);
      vox.position.set(mx + fx * u, v, mz + fz * u);
      vox.quaternion.copy(quat);
      vox.castShadow = true;
      vox.receiveShadow = true;
      g.add(vox);
    }
  }

  // 桥头抱鼓石：两端各一对小鼓石（竖立圆鼓）
  for (const [hx, hz] of [[ax, az], [bx, bz]]) {
    for (const side of [-1, 1]) {
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.5, 10), balMat);
      drum.position.set(hx + nx * side * 1.35, 0.3, hz + nz * side * 1.35);
      drum.rotation.y = rng() * Math.PI;
      drum.castShadow = true;
      drum.receiveShadow = true;
      g.add(drum);
    }
  }
  return g;
}

/* ------------------------------------------------------------ 九曲桥 */

export function buildZigBridge(rng) {
  const g = new THREE.Group();
  const mat = stoneTex(rng, 2);     // 石板（Box UV 0..1，平铺显石缝）
  const railMat = stoneTex(rng, 1); // 低栏 / 收边石
  // 池南岸 (10,28)→(-2,20) 折线，石板 + 低栏
  const pts = [[10, 28], [8.2, 25.6], [4.8, 27.4], [2.2, 25.2], [0.8, 21.8], [-2, 20]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    const rotY = Math.atan2(dx, dz); // 局部 Z 对齐桥向（修正朝向）
    const nx = -dz / len, nz = dx / len;
    // 独立石板铺面：板缝错开、宽度/长度微变、高度微差，更自然
    const steps = Math.max(2, Math.round(len / 1.6));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      // 偶数列整体微移错缝；宽度/长度/高度随机微变
      const jitter = (k % 2 === 0 ? rng() - 0.5 : 0) * 0.14;
      const tt = Math.max(0, Math.min(1, t + jitter / len));
      const w = 1.4 + (rng() - 0.5) * 0.28;   // 宽度微变
      const d = 1.1 + (rng() - 0.5) * 0.2;    // 板长微变
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w, 0.2, d), mat);
      slab.position.set(a[0] + dx * tt, 0.3 + (rng() - 0.5) * 0.06, a[1] + dz * tt);
      slab.rotation.y = rotY;
      slab.castShadow = true;
      slab.receiveShadow = true;
      g.add(slab);
    }
    // 低栏：每段 3~4 柱 + 连续上/下横栏
    const posts = 3 + (i % 2);
    for (const side of [-1, 1]) {
      const ox = nx * side * 0.85, oz = nz * side * 0.85;
      for (let k = 0; k <= posts; k++) {
        const t = k / posts;
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.5, 0.13), railMat);
        p.position.set(a[0] + dx * t + ox, 0.58, a[1] + dz * t + oz);
        p.castShadow = true;
        g.add(p);
      }
      for (const ry of [0.86, 0.66]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.08, len + 0.2), railMat);
        rail.position.set((a[0] + b[0]) / 2 + ox, ry, (a[1] + b[1]) / 2 + oz);
        rail.rotation.y = rotY;
        rail.castShadow = true;
        g.add(rail);
      }
    }
  }
  // 桥头收边石：两端各一块圆鼓收边石
  for (const [ex, ez] of [pts[0], pts[pts.length - 1]]) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), railMat);
    cap.position.set(ex, 0.42, ez);
    cap.scale.set(1, 0.6, 1);
    cap.castShadow = true;
    g.add(cap);
  }
  return g;
}

/* ------------------------------------------------------------ 模块入口 */

export function init(ctx) {
  SEG = Math.max(4, Math.min(ctx.quality.params.rockSeg || 8, 14));
  STONE_TEX = getTextures().stone; // 石理纹理（init 内惰性获取，避免模块期触碰 document）
  const rng = mulberry32(20240824);

  const group = new THREE.Group();
  group.add(buildMountain(rng));

  // 月洞门（框景）：立在假山群附近，面向山体/园路
  const gate = buildMoonGate();
  gate.position.set(-27, 0, 31);
  gate.rotation.y = Math.atan2(-32 - -27, 24 - 31); // 面向假山群方向
  group.add(gate);

  group.add(scatterRocks(rng));
  group.add(buildTableSet(rng));
  group.add(buildArchBridge(rng));
  group.add(buildZigBridge(rng));

  ctx.scene.add(group);
  freeze(group);
}

/** 静态化：全部子网格冻结矩阵 */
function freeze(obj) {
  obj.traverse((o) => {
    if (o.isMesh) {
      o.matrixAutoUpdate = false;
      o.updateMatrix();
    }
  });
}

// 无动态逻辑
export function update() {}
