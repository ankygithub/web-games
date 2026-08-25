// ============================================================================
// architecture.js —— 江南建筑：水心亭 / 水榭 / 石舫 / 长廊 / 照壁 / 北墙漏窗月洞门 / 借景塔
// 全部 MeshStandardMaterial + 真实灯光（吃 lighting.js 的太阳/环境光/灯笼）；
// 风格统一：粉墙黛瓦朱柱。静态物体摆完后 matrixAutoUpdate=false（阴影照常开启）。
// ============================================================================
import * as THREE from 'three';
import { getTextures } from './textures.js';

// ------------------------------------------------------------- 建筑固定配色
// 建筑为硬质构造，不随季节变色（四时变色交给植被的 shared uniform）。
const C_WALL = 0xf2efe6;    // 粉墙
const C_TILE = 0x4a525c;    // 黛瓦（青灰带光感）
const C_PILLAR = 0xc12f26;  // 朱红柱（鲜红）
const C_WOOD = 0x8a4a32;    // 梁枋栗壳色（苏州木作，替代单一棕 0x6b4a32）
const C_WOOD_DARK = 0x4a3428; // 窗棂/直棂深褐
const C_WOOD_RED = 0xa0522d;  // 挂落/美人靠赭红
const C_CAIHUA = 0x3f7f6a;    // 苏式彩画青绿
const C_GOLD = 0xc8a24a;      // 描金 / 匾额金字
const C_BLACK = 0x1c1a18;     // 匾额黑底
const C_STONE = 0xcbc4b6;   // 石作 / 台基
const C_DOOR = 0x7a1f18;    // 朱漆门扉（略深于柱）

// 共享材质（多个网格复用同一实例，省显存；side=DoubleSide 容忍屋顶法线朝向误差）
const M = {
  wall:   new THREE.MeshStandardMaterial({ color: C_WALL,   roughness: 0.92, metalness: 0.0 }),
  tile:   new THREE.MeshStandardMaterial({ color: C_TILE,   roughness: 0.55, metalness: 0.06, side: THREE.DoubleSide }),
  pillar: new THREE.MeshStandardMaterial({ color: C_PILLAR, roughness: 0.4, metalness: 0.05, emissive: 0x2a0a00, emissiveIntensity: 0.28 }), // 鲜红 + 微量自发光防暗光吞色
  wood:   new THREE.MeshStandardMaterial({ color: C_WOOD,   roughness: 0.7,  metalness: 0.0 }),       // 梁枋栗壳
  woodDark: new THREE.MeshStandardMaterial({ color: C_WOOD_DARK, roughness: 0.8, metalness: 0.0 }),   // 窗棂/直棂
  woodRed: new THREE.MeshStandardMaterial({ color: C_WOOD_RED, roughness: 0.65, metalness: 0.0 }),    // 挂落/美人靠
  caihua: new THREE.MeshStandardMaterial({ color: C_CAIHUA, roughness: 0.5, metalness: 0.05 }),       // 苏式彩画（檐下青绿）
  gold:   new THREE.MeshStandardMaterial({ color: C_GOLD,   roughness: 0.4, metalness: 0.5 }),        // 描金/金字
  black:  new THREE.MeshStandardMaterial({ color: C_BLACK,  roughness: 0.5, metalness: 0.1 }),        // 匾额黑底
  stone:  new THREE.MeshStandardMaterial({ color: C_STONE,  roughness: 0.9,  metalness: 0.0 }),
  door:   new THREE.MeshStandardMaterial({ color: C_DOOR,   roughness: 0.45, metalness: 0.08 }),
  window: new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.6, transparent: true, opacity: 0.45, depthWrite: false }),
  brick:  new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.92, metalness: 0.0 }), // 砖墙（照壁，init 接入 brick 纹理）
};

// 长廊柱位收集（buildCorridor 时填充，供 plants 加藤蔓/檐下垂挂复用）
const corridorPillars = [];
export function getCorridorPillars() { return corridorPillars; }

// ------------------------------------------------------------- 共享几何（省内存）
const G = {
  pillar: new THREE.CylinderGeometry(0.10, 0.13, 3.4, 8),  // 亭柱
  pillar2: new THREE.CylinderGeometry(0.11, 0.12, 3.6, 8), // 榭柱
  thin:   new THREE.CylinderGeometry(0.05, 0.06, 3.2, 6),  // 舫/廊细柱
  col:    new THREE.CylinderGeometry(0.07, 0.09, 2.9, 8),  // 廊柱
};

// ------------------------------------------------------------- 通用工具
function mesh(geo, mat, x, y, z, cast = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

// 静态冻结：本地矩阵固化 + 关闭视锥剔除（阴影与渲染不受影响）
function freeze(root) {
  root.traverse((o) => {
    o.updateMatrix();
    o.matrixAutoUpdate = false;
    o.frustumCulled = false;
  });
}

// ------------------------------------------------------------- 构件实例化辅助
// 点阵实例：list 每项 [x,y,z]（纯平移）或 [x,y,z,qx,qy,qz,qw]（平移+旋转）。
// 用 InstancedMesh 承载重复小构件（柱础/桩/窗棂/斗拱/瓦垄等），1 个 mesh = N 个实例。
const _ONE = new THREE.Vector3(1, 1, 1);
const _Q = new THREE.Quaternion();
const _M4 = new THREE.Matrix4();
function instMeshes(g, geo, mat, list, cast = true) {
  const im = new THREE.InstancedMesh(geo, mat, list.length);
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e.length >= 7) {
      _Q.set(e[3], e[4], e[5], e[6]);
      _M4.compose(new THREE.Vector3(e[0], e[1], e[2]), _Q, _ONE);
    } else {
      _M4.makeTranslation(e[0], e[1], e[2]);
    }
    im.setMatrixAt(i, _M4);
  }
  im.instanceMatrix.needsUpdate = true;
  im.castShadow = cast;
  im.receiveShadow = true;
  g.add(im);
  return im;
}
// 两点间细杆实例（正脊/垂脊/戗脊/斜撑/直棂）：segs = [x1,y1,z1, x2,y2,z2, ...]
function instRods(g, mat, segs, r = 0.06, cast = true) {
  const geo = new THREE.CylinderGeometry(r, r, 1, 6); // 单位长细杆，按长度缩放（带 UV）
  const im = new THREE.InstancedMesh(geo, mat, segs.length);
  const up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3(), mid = new THREE.Vector3();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    d.set(s[3] - s[0], s[4] - s[1], s[5] - s[2]);
    const len = d.length();
    if (len < 1e-6) continue;
    _Q.setFromUnitVectors(up, d.normalize());
    mid.set((s[0] + s[3]) / 2, (s[1] + s[4]) / 2, (s[2] + s[5]) / 2);
    _ONE.set(1, len, 1);
    _M4.compose(mid, _Q, _ONE);
    im.setMatrixAt(i, _M4);
  }
  _ONE.set(1, 1, 1);
  im.instanceMatrix.needsUpdate = true;
  im.castShadow = cast;
  im.receiveShadow = true;
  g.add(im);
  return im;
}

// 攒尖顶的挑檐环：内圈 rIn / 外圈 rOut，角点抬高 lift 形成上翘飞檐（带 UV）
function eaveRing(sides, rIn, rOut, y, lift) {
  const N = sides * 2;
  const pos = new Float32Array(N * 2 * 3);
  const uv = new Float32Array(N * 2 * 2);
  const idx = new Uint32Array(N * 6);
  let o = 0, uo = 0;
  for (let i = 0; i < N; i++) {
    const ang = (i / N) * Math.PI * 2;
    const corner = (i % 2 === 0);
    const rI = corner ? rIn * 1.03 : rIn * 0.99;
    const rO = corner ? rOut : rOut * 0.985;
    const lf = corner ? lift : 0;
    const u = ang / (Math.PI * 2);
    pos[o++] = Math.cos(ang) * rI; pos[o++] = y; pos[o++] = Math.sin(ang) * rI;
    uv[uo++] = u; uv[uo++] = 0;
    pos[o++] = Math.cos(ang) * rO; pos[o++] = y + lf; pos[o++] = Math.sin(ang) * rO;
    uv[uo++] = u; uv[uo++] = 1;
  }
  let k = 0;
  for (let i = 0; i < N; i++) {
    const a = i, b = (i + 1) % N;
    const ia = a * 2, ib = b * 2;
    idx[k++] = ia; idx[k++] = ib; idx[k++] = ib + 1;
    idx[k++] = ia; idx[k++] = ib + 1; idx[k++] = ia + 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}

// 歇山/硬山简化屋顶：两坡 + 山墙三角，檐口四角上翘（lift 控制飞檐）
function gableRoof(w, d, eave, rise, lift, seg = 8) {
  const hw = w / 2, hd = d / 2, yE = 0, yR = rise;
  const X = [];
  for (let i = 0; i <= seg; i++) X.push(-(hw + eave) + (2 * (hw + eave)) * (i / seg));
  const pos = [], uv = [], idx = [];
  const slices = X.map((x) => {
    const t = Math.abs(x) / (hw + eave);
    const ey = yE + lift * t * t;          // 端部翘起
    return [[x, ey, hd + eave], [x, ey, -hd - eave], [x, yR, 0]];
  });
  const push = (v) => {
    pos.push(v[0], v[1], v[2]);
    uv.push((v[0] + hw + eave) / (2 * (hw + eave)), (v[2] + hd + eave) / (2 * (hd + eave)));
  };
  const quad = (a, b, c, d) => {
    const i = pos.length / 3;
    push(a); push(b); push(c); push(d);
    idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  const tri = (a, b, c) => {
    const i = pos.length / 3;
    push(a); push(b); push(c);
    idx.push(i, i + 1, i + 2);
  };
  for (let i = 0; i < seg; i++) {
    const a = slices[i], b = slices[i + 1];
    quad(a[0], a[2], b[2], b[0]);   // 前坡
    quad(b[1], b[2], a[2], a[1]);   // 后坡
  }
  tri(slices[0][0], slices[0][1], slices[0][2]);      // 左山墙
  tri(slices[seg][1], slices[seg][0], slices[seg][2]); // 右山墙
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// 攒尖顶（锥面屋顶）：六/四角 + 翘角 + 微凹檐口。返回带 UV 的平直三角面几何。
function hipRoof(sides, rE, yE, lift, apexH) {
  const pos = [], nor = [], uv = [];
  const apex = [0, yE + apexH, 0];
  const base = Math.PI / sides;
  const addTri = (p0, p1, p2, u0, u1, u2) => {
    const b = pos.length / 3;
    pos.push(...p0, ...p1, ...p2);
    uv.push(...u0, ...u1, ...u2);
    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
    const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (let i = 0; i < 3; i++) nor.push(nx, ny, nz);
  };
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + base;
    const b = ((i + 1) / sides) * Math.PI * 2 + base;
    const A = [Math.cos(a) * rE, yE + lift, Math.sin(a) * rE];
    const B = [Math.cos(b) * rE, yE + lift, Math.sin(b) * rE];
    const mAng = (a + b) / 2;
    const M = [Math.cos(mAng) * rE * 0.97, yE, Math.sin(mAng) * rE * 0.97];
    addTri(A, M, apex, [0, 0], [0.5, 0], [0.5, 1]);
    addTri(M, B, apex, [0.5, 0], [1, 0], [0.5, 1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// ------------------------------------------------------------- 灯笼（emissive 留 0，lighting.js 按 uLantern 点亮）
const lanterns = [];
function addLantern(g, x, y, z) {
  const l = new THREE.Mesh(
    new THREE.SphereGeometry(0.15, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xffb56e, emissive: 0xffb56e, emissiveIntensity: 0 })
  );
  l.position.set(x, y, z);
  l.userData.isLantern = true;
  l.castShadow = false;
  g.add(l);
  lanterns.push(l);
}
export function getLanterns() { return lanterns; }

// ------------------------------------------------------------- ① 水心亭（岛中六角攒尖亭，构件化重构）
function buildWaterPavilion(g) {
  const sides = 6, base = Math.PI / sides;
  // 池中小岛（土石丘，顶约 +0.8）
  g.add(mesh(new THREE.CylinderGeometry(4.0, 5.4, 1.5, 20), M.stone, 0, 0.75, 0));
  g.add(mesh(new THREE.CylinderGeometry(3.3, 4.0, 0.5, 20), M.wall, 0, 1.65, 0)); // 岛边石坎
  // 三级台基（须弥座简化，收分）
  const tiers = [[3.45, 3.7, 0.36, 1.94], [3.12, 3.45, 0.3, 2.27], [2.96, 3.12, 0.22, 2.53]];
  for (const [rT, rB, h, y] of tiers) {
    const t = mesh(new THREE.CylinderGeometry(rT, rB, h, 6), M.stone, 0, y + h / 2, 0);
    t.rotation.y = base;
    g.add(t);
  }
  const deckY = 2.64; // 亭面高度
  // 柱础 + 朱柱（六根）
  const colR = 2.6, colH = 3.6;
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + base;
    const x = Math.cos(a) * colR, z = Math.sin(a) * colR;
    g.add(mesh(new THREE.CylinderGeometry(0.2, 0.28, 0.18, 10), M.stone, x, deckY + 0.06, z)); // 柱础
    const col = mesh(new THREE.CylinderGeometry(0.11, 0.14, colH, 8), M.pillar, x, deckY + 0.2 + colH / 2, z);
    col.castShadow = true;
    g.add(col);
  }
  const colTop = deckY + 0.2 + colH; // 柱顶
  // 梁枋环（柱顶下）—— 苏式彩画青绿
  const beamRing = new THREE.Mesh(new THREE.TorusGeometry(colR * 0.98, 0.07, 6, 24), M.caihua);
  beamRing.rotation.x = Math.PI / 2;
  beamRing.position.y = colTop - 0.2;
  beamRing.castShadow = true;
  g.add(beamRing);
  // —— 双层重檐六角亭：下层大檐 + 中层平台 + 收进上层柱 + 上层小攒尖 ——
  const roofY = colTop - 0.12;                       // 下层檐口 ≈6.32
  // 下层大檐（攒尖到中层平台，顶 ≈7.47）
  g.add(mesh(hipRoof(6, 3.35, roofY, 0.38, 1.15), M.tile, 0, 0, 0));
  // 下层挑檐环（瓦下承托，带翘角）
  g.add(mesh(eaveRing(6, 2.95, 3.4, roofY - 0.05, 0.32), M.tile, 0, 0, 0));
  // 中层平台（腰檐收边木沿）
  const deckY2 = roofY + 1.15;                       // ≈7.47
  const platform = mesh(new THREE.CylinderGeometry(1.5, 1.85, 0.16, 12, 1, true), M.wood, 0, deckY2 - 0.08, 0);
  platform.material.side = THREE.DoubleSide;
  g.add(platform);
  // 上层柱（收进半径 1.8）+ 柱础
  const colR2 = 1.8, colH2 = 1.7;
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + base;
    const x = Math.cos(a) * colR2, z = Math.sin(a) * colR2;
    g.add(mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.1, 8), M.stone, x, deckY2 + 0.04, z));
    g.add(mesh(new THREE.CylinderGeometry(0.08, 0.1, colH2, 8), M.pillar, x, deckY2 + 0.14 + colH2 / 2, z));
  }
  const colTop2 = deckY2 + 0.14 + colH2;             // 上层柱顶 ≈9.31
  // 上层梁环（彩画青绿）
  const beamRing2 = mesh(new THREE.TorusGeometry(colR2 * 0.98, 0.05, 6, 20), M.caihua, 0, colTop2 - 0.1, 0);
  beamRing2.rotation.x = Math.PI / 2;
  g.add(beamRing2);
  // 上层小攒尖顶（瓦垄 + 翘角）
  const roofY2 = colTop2 - 0.08;                     // ≈9.23
  g.add(mesh(hipRoof(6, 2.0, roofY2, 0.22, 1.55), M.tile, 0, 0, 0));   // 上层顶 ≈10.78
  g.add(mesh(eaveRing(6, 1.7, 2.05, roofY2 - 0.04, 0.2), M.tile, 0, 0, 0));
  // 宝顶
  g.add(mesh(new THREE.SphereGeometry(0.22, 10, 8), M.tile, 0, roofY2 + 1.55 + 0.22, 0));
  g.add(mesh(new THREE.ConeGeometry(0.12, 0.45, 8), M.tile, 0, roofY2 + 1.55 + 0.55, 0));
  // 上层矮栏（美人靠收边，镂空圆筒）—— 赭红
  const upBench = mesh(new THREE.CylinderGeometry(1.85, 1.85, 0.4, 12, 1, true), M.woodRed, 0, deckY2 + 0.72, 0);
  upBench.material.side = THREE.DoubleSide;
  g.add(upBench);
  // 美人靠（环凳 + 靠背）—— 赭红
  const bench = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 2.55, 0.16, 20, 1, true), M.woodRed);
  bench.position.y = deckY + 0.5;
  bench.material.side = THREE.DoubleSide;
  bench.castShadow = true;
  g.add(bench);
  const back = new THREE.Mesh(new THREE.CylinderGeometry(2.75, 2.75, 0.5, 20, 1, true), M.woodRed);
  back.position.y = deckY + 0.82;
  back.material.side = THREE.DoubleSide;
  back.castShadow = true;
  g.add(back);
  // 匾额（朝南）：黑底金字
  g.add(mesh(new THREE.BoxGeometry(1.5, 0.42, 0.06), M.black, 0, deckY + 2.15, colR * 0.96));
  g.add(mesh(new THREE.BoxGeometry(0.95, 0.13, 0.02), M.gold, 0, deckY + 2.15, colR * 0.96 + 0.035)); // 金字条
  // 灯笼（悬于檐下）
  addLantern(g, 1.9, colTop - 0.55, 1.6);
}

// ------------------------------------------------------------- ② 水榭（临水东岸，歇山顶，构件化）
function buildWatersidePavilion(g) {
  // 本地原点 (0,0,0)，组平移到 (34,0,2)；水面在西（-X）侧，东侧为陆
  const colH = 3.6, deck = 0.65; // 台面高
  // 石台基（两级层叠探入水边）+ 阶条石
  g.add(mesh(new THREE.BoxGeometry(15, 0.45, 7), M.stone, 0, 0.22, 0));
  g.add(mesh(new THREE.BoxGeometry(14.2, 0.2, 6.4), M.stone, 0, 0.54, 0));      // 二级台基（上收）
  g.add(mesh(new THREE.BoxGeometry(15, 0.12, 0.26), M.stone, 0, 0.5, 3.5));     // 阶条石（前后）
  g.add(mesh(new THREE.BoxGeometry(15, 0.12, 0.26), M.stone, 0, 0.5, -3.5));
  g.add(mesh(new THREE.BoxGeometry(0.26, 0.12, 7), M.stone, 7.5, 0.5, 0));      // 阶条石（左右）
  g.add(mesh(new THREE.BoxGeometry(0.26, 0.12, 7), M.stone, -7.5, 0.5, 0));
  // 临水桩基（台基西缘下短石柱，示意探水桩）
  instMeshes(g, new THREE.CylinderGeometry(0.14, 0.17, 0.9, 8), M.stone,
    [[-7.2, -0.2, -2.2], [-7.2, -0.2, 0], [-7.2, -0.2, 2.2]]);
  // 木平台
  g.add(mesh(new THREE.BoxGeometry(14, 0.18, 6.2), M.wood, 0, 0.56, 0));
  // 柱网（木色）前后两排 + 鼓形柱础
  const xs = [-6.4, -3.2, 0, 3.2, 6.4], zs = [-2.5, 2.5];
  const bases = [];
  for (const x of xs) for (const z of zs) {
    g.add(mesh(G.pillar2, M.wood, x, deck + colH / 2, z));
    bases.push([x, deck - 0.06, z]);
  }
  instMeshes(g, new THREE.CylinderGeometry(0.19, 0.26, 0.16, 8), M.stone, bases);
  // 额枋（檐下横梁连柱顶，前后两排）—— 苏式彩画青绿
  g.add(mesh(new THREE.BoxGeometry(13, 0.16, 0.16), M.caihua, 0, deck + colH - 0.24, 2.5));
  g.add(mesh(new THREE.BoxGeometry(13, 0.16, 0.16), M.caihua, 0, deck + colH - 0.24, -2.5));
  // 东侧后墙（白墙，西面临水开放）
  g.add(mesh(new THREE.BoxGeometry(14, 3.1, 0.36), M.wall, 6.5, 2.2, 0));
  // 棂格窗两扇（窗套深褐 + 半透明窗心 + 直棂深褐）
  for (const wx of [3.2, 9.8]) {
    g.add(mesh(new THREE.BoxGeometry(1.5, 1.5, 0.08), M.woodDark, wx, 2.3, 0.13));
    g.add(mesh(new THREE.BoxGeometry(1.16, 1.16, 0.05), M.window, wx, 2.3, 0.155));
  }
  instRods(g, M.woodDark, [
    [3.2 - 0.3, 1.72, 0.19, 3.2 - 0.3, 2.88, 0.19],
    [3.2 + 0.3, 1.72, 0.19, 3.2 + 0.3, 2.88, 0.19],
    [9.8 - 0.3, 1.72, 0.19, 9.8 - 0.3, 2.88, 0.19],
    [9.8 + 0.3, 1.72, 0.19, 9.8 + 0.3, 2.88, 0.19],
  ], 0.03);
  // 北/南短墙（半墙，西侧留空）
  g.add(mesh(new THREE.BoxGeometry(8.6, 2.2, 0.32), M.wall, 2.4, 1.2, 3.1));
  g.add(mesh(new THREE.BoxGeometry(8.6, 2.2, 0.32), M.wall, 2.4, 1.2, -3.1));
  // 歇山顶（脊沿 X，两坡 + 四角翘檐加强）
  const roofY = 4.28, rise = 2.1, lift = 0.42, hw = 7.7, hd = 3.3, ev = 0.7;
  const ry = roofY + rise, cy = roofY + lift, e = hw + ev;
  g.add(mesh(gableRoof(15.4, 6.6, ev, rise, lift, 10), M.tile, 0, roofY, 0));
  g.add(mesh(new THREE.BoxGeometry(15.4, 0.16, 0.16), M.tile, 0, ry - 0.02, 0)); // 正脊
  // 垂脊（端部坡面边脊）+ 戗脊（四角斜脊）—— 细杆实例
  instRods(g, M.tile, [
    [hw, ry - 0.1, 0.4, e - 0.05, cy + 0.05, hd + ev - 0.15],
    [hw, ry - 0.1, -0.4, e - 0.05, cy + 0.05, -(hd + ev - 0.15)],
    [-hw, ry - 0.1, 0.4, -(e - 0.05), cy + 0.05, hd + ev - 0.15],
    [-hw, ry - 0.1, -0.4, -(e - 0.05), cy + 0.05, -(hd + ev - 0.15)],
    [e - 0.1, cy + 0.08, hd + ev - 0.2, hw - 0.8, ry - 0.6, hd * 0.7],
    [e - 0.1, cy + 0.08, -(hd + ev - 0.2), hw - 0.8, ry - 0.6, -hd * 0.7],
    [-(e - 0.1), cy + 0.08, hd + ev - 0.2, -(hw - 0.8), ry - 0.6, hd * 0.7],
    [-(e - 0.1), cy + 0.08, -(hd + ev - 0.2), -(hw - 0.8), ry - 0.6, -hd * 0.7],
  ], 0.07);
  // 正脊两端吻兽（方座 + 宝球）
  g.add(mesh(new THREE.BoxGeometry(0.28, 0.3, 0.28), M.tile, 7.4, 6.5, 0));
  g.add(mesh(new THREE.BoxGeometry(0.28, 0.3, 0.28), M.tile, -7.4, 6.5, 0));
  instMeshes(g, new THREE.SphereGeometry(0.16, 10, 8), M.tile, [[7.4, 6.74, 0], [-7.4, 6.74, 0]]);
  // 山花板（两端山墙三角处装饰板）
  g.add(mesh(new THREE.BoxGeometry(0.14, 1.5, 3.2), M.wall, e - 0.15, 5.5, 0));
  g.add(mesh(new THREE.BoxGeometry(0.14, 1.5, 3.2), M.wall, -(e - 0.15), 5.5, 0));
  // 临水美人靠（西侧：坐凳 + 连续栏板 + 竖栏）—— 赭红
  g.add(mesh(new THREE.BoxGeometry(9, 0.5, 0.14), M.woodRed, -6.3, 0.85, 2.2));
  g.add(mesh(new THREE.BoxGeometry(9, 0.5, 0.14), M.woodRed, -6.3, 0.85, -2.2));
  g.add(mesh(new THREE.BoxGeometry(10, 0.1, 0.35), M.woodRed, -6.35, 0.72, 0));   // 坐凳面
  g.add(mesh(new THREE.BoxGeometry(10, 0.42, 0.1), M.woodRed, -6.35, 1.18, 0));   // 连续栏板
  instMeshes(g, new THREE.BoxGeometry(0.05, 0.5, 0.05), M.woodRed, [
    [-6.35, 1.18, -3], [-6.35, 1.18, -1.5], [-6.35, 1.18, 0], [-6.35, 1.18, 1.5], [-6.35, 1.18, 3],
  ]);
  // 灯笼
  addLantern(g, -5.8, 3.7, 0);
}

// ------------------------------------------------------------- ③ 石舫（池南岸，船头朝池，构件化）
function buildStoneBoat(g) {
  // 本地原点 (0,0,0)，组平移到 (-6,0,28)；船头朝 -Z（北，伸向池中）
  // 船体（白色石舷），吃水线 y=0
  g.add(mesh(new THREE.BoxGeometry(3.4, 0.95, 8.2), M.stone, 0, 0.48, 0.3));
  // 船头楔形（四棱台，尖端朝北伸向池中）
  const bow = mesh(new THREE.CylinderGeometry(0.15, 1.7, 1.3, 4), M.stone, 0, 0.5, -4.6);
  bow.rotation.y = Math.PI / 4;  // 棱朝前 → 尖首
  g.add(bow);
  // 船尾平台（后甲板）
  g.add(mesh(new THREE.BoxGeometry(3.4, 0.2, 1.6), M.stone, 0, 1.05, 4.3));
  // 舷栏（连续栏板）+ 竖栏
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.55, 8.0), M.stone, 1.72, 1.3, 0.3));
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.55, 8.0), M.stone, -1.72, 1.3, 0.3));
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.5, 1.3), M.stone, 1.72, 1.28, -3.9));
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.5, 1.3), M.stone, -1.72, 1.28, -3.9));
  instMeshes(g, new THREE.BoxGeometry(0.08, 0.5, 0.08), M.stone,
    [[1.72, 1.3, -3.4], [1.72, 1.3, -1.7], [1.72, 1.3, 0], [1.72, 1.3, 1.7], [1.72, 1.3, 3.4],
     [-1.72, 1.3, -3.4], [-1.72, 1.3, -1.7], [-1.72, 1.3, 0], [-1.72, 1.3, 1.7], [-1.72, 1.3, 3.4]]);
  // 舷窗（两侧小圆窗，木框 + 半透明圆片）
  for (const sx of [1.72, -1.72]) {
    g.add(mesh(new THREE.TorusGeometry(0.2, 0.035, 8, 16), M.stone, sx, 1.45, -0.5));
    const porthole = mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.03, 10), M.window, sx, 1.45, -0.5);
    porthole.rotation.x = Math.PI / 2; // 圆片朝舷外（Z）
    g.add(porthole);
  }
  // 船头桅杆 + 缆桩
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.08, 4.2, 8), M.wood, 0, 2.4, -4.4));
  instMeshes(g, new THREE.CylinderGeometry(0.1, 0.13, 0.5, 8), M.stone, [[-0.7, 0.75, -4.6], [0.7, 0.75, -4.6]]);
  // 船尾尾舵（简化板 + 转轴）
  g.add(mesh(new THREE.BoxGeometry(2.6, 0.55, 0.14), M.wood, 0, 0.75, 5.0));
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.7, 6), M.wood, 0, 0.75, 5.1));
  // 舱体（中后部，白墙）
  g.add(mesh(new THREE.BoxGeometry(2.9, 1.7, 2.6), M.wall, 0, 2.35, 0.9));
  // 舱顶（小歇山：脊饰 + 四角翘角）
  g.add(mesh(gableRoof(3.7, 3.4, 0.4, 0.85, 0.24, 6), M.tile, 0, 3.62, 0.9));
  g.add(mesh(new THREE.BoxGeometry(3.3, 0.12, 0.12), M.tile, 0, 3.62 + 0.85 - 0.02, 0.9)); // 正脊
  instRods(g, M.tile, [
    [2.2, 4.4, 1.1, 2.25, 3.95, 2.6],
    [2.2, 4.4, 0.7, 2.25, 3.95, -0.8],
    [-2.2, 4.4, 1.1, -2.25, 3.95, 2.6],
    [-2.2, 4.4, 0.7, -2.25, 3.95, -0.8],
  ], 0.05);
  instMeshes(g, new THREE.SphereGeometry(0.1, 8, 6), M.tile, [[1.7, 4.55, 0.9], [-1.7, 4.55, 0.9]]); // 吻兽
  // 前部顶棚（4 细柱 + 平顶）
  for (const [x, z] of [[-1.25, -1.9], [1.25, -1.9], [-1.25, -1.1], [1.25, -1.1]]) {
    const post = mesh(G.thin, M.wood, x, 2.55, z);
    post.scale.y = 0.6;   // 细柱压矮到棚顶高度
    g.add(post);
  }
  g.add(mesh(new THREE.BoxGeometry(3.2, 0.14, 2.9), M.tile, 0, 3.5, -1.5));
  // 舱门
  g.add(mesh(new THREE.BoxGeometry(1.2, 1.4, 0.1), M.door, 0, 2.2, 2.15));
  // 灯笼
  addLantern(g, 1.2, 3.5, -1.5);
}

// ------------------------------------------------------------- ④ 长廊（南入口 → 池南岸 → 折东至水榭，构件化）
const corridorPts = [
  [0, 52], [0, 46], [0, 40], [0, 34],
  [8, 28], [16, 20], [24, 12], [28, 8], [33, 4],
];
function buildCorridor(g) {
  const bay = 2.8;        // 柱距
  const roofLen = 5.6;    // 每段屋顶 ~6m
  const cw = 2.6;         // 廊宽
  const hCol = 2.9, roofY = 3.0;
  const bases = [], ridgeSegs = [], guaPoints = [];
  corridorPillars.length = 0;   // 重置柱位收集（供藤蔓复用）
  // 沿折线逐段生成
  for (let i = 0; i < corridorPts.length - 1; i++) {
    const a = new THREE.Vector2(corridorPts[i][0], corridorPts[i][1]);
    const b = new THREE.Vector2(corridorPts[i + 1][0], corridorPts[i + 1][1]);
    const len = a.distanceTo(b);
    const dir = new THREE.Vector2().subVectors(b, a).normalize();
    // 柱（每段取起点，终点在最后补）+ 柱础 + 挂落位
    // 两排柱：沿廊法向（-dir.y, dir.x）偏移 ±(半宽-0.3)，中间留走道 —— 苏州长廊常规做法
    const off = cw / 2 - 0.3;
    const nCol = Math.max(1, Math.round(len / bay));
    for (let j = 0; j < nCol; j++) {
      const p = new THREE.Vector2().lerpVectors(a, b, j / nCol);
      for (const s of [-1, 1]) {
        const px = p.x - dir.y * off * s, pz = p.y + dir.x * off * s;
        g.add(mesh(new THREE.BoxGeometry(0.5, 0.14, 0.5), M.stone, px, 0.07, pz));
        g.add(mesh(G.col, M.pillar, px, 0.14 + hCol / 2, pz));
        bases.push([px, 0.14, pz]);
        corridorPillars.push([px, pz]);
      }
      if (j < nCol - 1) {
        for (const t of [0.33, 0.66]) {   // 每柱间 2 条挂落（檐下细垂条）
          const q = new THREE.Vector2().lerpVectors(a, b, (j + t) / nCol);
          guaPoints.push([q.x, 2.62, q.y]);
        }
      }
    }
    // 屋顶段 + 檐下横梁 + 正脊线（瓦垄贴图随 M.tile，gableRoof 已带 UV）
    const nRoof = Math.max(1, Math.round(len / roofLen));
    const ang = Math.atan2(-dir.y, dir.x);   // 使屋顶脊线沿行进方向
    for (let r = 0; r < nRoof; r++) {
      const p0 = new THREE.Vector2().lerpVectors(a, b, r / nRoof);
      const p1 = new THREE.Vector2().lerpVectors(a, b, (r + 1) / nRoof);
      const mid = new THREE.Vector2().lerpVectors(p0, p1, 0.5);
      const segLen = p0.distanceTo(p1);
      const beam = mesh(new THREE.BoxGeometry(segLen, 0.14, 0.22), M.caihua, mid.x, roofY - 0.18, mid.y); // 廊檐彩画横梁
      beam.rotation.y = ang;
      g.add(beam);
      const roof = mesh(gableRoof(segLen, cw, 0.4, 1.05, 0.16, 6), M.tile, mid.x, roofY, mid.y);
      roof.rotation.y = ang;
      g.add(roof);
      // 正脊细条（沿段方向）
      const hl = segLen / 2;
      ridgeSegs.push([mid.x - dir.x * hl, roofY + 1.05, mid.y - dir.y * hl,
                      mid.x + dir.x * hl, roofY + 1.05, mid.y + dir.y * hl]);
    }
  }
  // 终点柱（两排，方向取最后一段）
  const last = corridorPts[corridorPts.length - 1];
  const pv = corridorPts[corridorPts.length - 2];
  const dlx = last[0] - pv[0], dlz = last[1] - pv[1];
  const dll = Math.hypot(dlx, dlz) || 1;
  const ldirx = dlx / dll, ldirz = dlz / dll;
  const off2 = cw / 2 - 0.3;
  for (const s of [-1, 1]) {
    const px = last[0] - ldirz * off2 * s, pz = last[1] + ldirx * off2 * s;
    g.add(mesh(new THREE.BoxGeometry(0.5, 0.14, 0.5), M.stone, px, 0.07, pz));
    g.add(mesh(G.col, M.pillar, px, 0.14 + hCol / 2, pz));
    bases.push([px, 0.14, pz]);
    corridorPillars.push([px, pz]);
  }
  // 柱础 / 挂落 / 正脊线（实例化合并）
  instMeshes(g, new THREE.CylinderGeometry(0.12, 0.16, 0.14, 8), M.stone, bases);
  instMeshes(g, new THREE.BoxGeometry(0.05, 0.35, 0.05), M.woodRed, guaPoints); // 挂落赭红
  instRods(g, M.tile, ridgeSegs, 0.055);
  // 转折点：小四角攒尖顶（构件化 hipRoof，替代圆锥）
  const apexList = [];
  for (let i = 1; i < corridorPts.length - 1; i++) {
    const [x, z] = corridorPts[i];
    g.add(mesh(new THREE.BoxGeometry(0.5, 0.14, 0.5), M.stone, x, 0.07, z));
    g.add(mesh(hipRoof(4, 1.7, roofY + 0.05, 0.2, 1.2), M.tile, x, 0, z));
    apexList.push([x, roofY + 0.05 + 1.2 + 0.13, z]);
  }
  instMeshes(g, new THREE.SphereGeometry(0.13, 8, 6), M.tile, apexList); // 攒尖宝顶
}

// ------------------------------------------------------------- ⑤ 照壁（南入口影壁，构件化）
function buildScreenWall(g) {
  // 台基
  g.add(mesh(new THREE.BoxGeometry(6.4, 0.45, 1.4), M.stone, 0, 0.22, 0));
  // 墙身（砖墙纹理，砖缝感）
  g.add(mesh(new THREE.BoxGeometry(5.6, 3.3, 0.5), M.brick, 0, 2.1, 0));
  // 砖雕：外框 + 中心菱花 + 如意/蝙蝠 + 四角卷草
  g.add(mesh(new THREE.BoxGeometry(4.6, 2.6, 0.08), M.stone, 0, 2.1, 0.28));          // 外框
  const dia = mesh(new THREE.BoxGeometry(1.1, 1.1, 0.1), M.stone, 0, 2.1, 0.34);       // 中心菱形
  dia.rotation.z = Math.PI / 4;
  g.add(dia);
  g.add(mesh(new THREE.TorusGeometry(0.26, 0.05, 8, 20), M.stone, 0, 2.1, 0.38));      // 如意头（圆环）
  const wingL = mesh(new THREE.BoxGeometry(0.45, 0.24, 0.06), M.stone, -0.6, 2.15, 0.39); // 蝙蝠左翼
  wingL.rotation.z = 0.5; g.add(wingL);
  const wingR = mesh(new THREE.BoxGeometry(0.45, 0.24, 0.06), M.stone, 0.6, 2.15, 0.39);  // 蝙蝠右翼
  wingR.rotation.z = -0.5; g.add(wingR);
  // 四角卷草（小圆环）
  g.add(mesh(new THREE.TorusGeometry(0.16, 0.045, 8, 16), M.stone, 1.9, 3.2, 0.35));
  g.add(mesh(new THREE.TorusGeometry(0.16, 0.045, 8, 16), M.stone, -1.9, 3.2, 0.35));
  g.add(mesh(new THREE.TorusGeometry(0.16, 0.045, 8, 16), M.stone, 1.9, 1.0, 0.35));
  g.add(mesh(new THREE.TorusGeometry(0.16, 0.045, 8, 16), M.stone, -1.9, 1.0, 0.35));
  // 屋顶（硬山顶 + 翘檐）
  g.add(mesh(gableRoof(6.4, 1.9, 0.5, 1.0, 0.18, 8), M.tile, 0, 3.85, 0));
  // 正脊两端吻兽（方座 + 宝球）
  g.add(mesh(new THREE.BoxGeometry(0.3, 0.32, 0.3), M.tile, 3.0, 4.75, 0));
  g.add(mesh(new THREE.BoxGeometry(0.3, 0.32, 0.3), M.tile, -3.0, 4.75, 0));
  instMeshes(g, new THREE.SphereGeometry(0.14, 8, 6), M.tile, [[3.0, 4.98, 0], [-3.0, 4.98, 0]]);
}

// ------------------------------------------------------------- ⑥ 北墙 + 漏窗 + 月洞门（zone8 月门借景）
// 墙从 x=6 到 x=54（本地坐标，组平移到 z=-64），中央月洞门，墙后远处借景塔
function buildLeakWindow(g, x, y, diamond) {
  const z = 0.3;            // 挂在墙内侧面
  // 半透明暗底（模拟镂空透光）
  g.add(mesh(new THREE.BoxGeometry(1.7, 1.7, 0.06), M.window, x, y, z - 0.04));
  if (diamond) {
    // 菱形花格：方框旋转 45° + 内圆环
    const frame = new THREE.Group();
    const t = 0.07, half = 0.72;
    frame.add(mesh(new THREE.BoxGeometry(1.44, t, t), M.wall, 0, half, z));
    frame.add(mesh(new THREE.BoxGeometry(1.44, t, t), M.wall, 0, -half, z));
    frame.add(mesh(new THREE.BoxGeometry(t, 1.44, t), M.wall, half, 0, z));
    frame.add(mesh(new THREE.BoxGeometry(t, 1.44, t), M.wall, -half, 0, z));
    frame.rotation.z = Math.PI / 4;
    frame.position.set(x, y, 0);
    g.add(frame);
    g.add(mesh(new THREE.TorusGeometry(0.34, 0.05, 8, 20), M.wall, x, y, z));
  } else {
    // 圆花格：圆环 + 放射辐条 + 内圈
    g.add(mesh(new THREE.TorusGeometry(0.68, 0.07, 8, 24), M.wall, x, y, z));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const bar = mesh(new THREE.BoxGeometry(0.72, 0.06, 0.06), M.wall, x, y, z);
      bar.rotation.z = a;
      g.add(bar);
    }
    g.add(mesh(new THREE.TorusGeometry(0.2, 0.05, 6, 16), M.wall, x, y, z));
  }
}
function buildNorthWall(g) {
  const h = 3.9, t = 0.55;
  // 中央月洞门：圆环外径 2.14，墙左右段与环相切
  const ringR = 1.8, tube = 0.34, ringC = 1.46;
  const xL = 30 - (ringR + tube), xR = 30 + (ringR + tube);   // 27.86 / 32.14
  const segs = [[6, xL], [xR, 54]];
  const ridgePts = [];
  const rotZ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)); // 圆筒转沿 X
  for (const [x0, x1] of segs) {
    const len = x1 - x0, cx = (x0 + x1) / 2;
    g.add(mesh(new THREE.BoxGeometry(len, h, t), M.wall, cx, h / 2, 0));
    // 墙顶压檐（黛瓦）+ 瓦垄圆管（非平直 Box，波浪压檐）
    g.add(mesh(new THREE.BoxGeometry(len, 0.22, 1.15), M.tile, cx, h + 0.06, 0));
    for (let x = x0 + 0.35; x < x1 - 0.2; x += 0.66) ridgePts.push([x, h + 0.17, 0]);
  }
  instMeshes(g, new THREE.CylinderGeometry(0.09, 0.09, 0.62, 8), M.tile,
    ridgePts.map(p => [p[0], p[1], p[2], rotZ.x, rotZ.y, rotZ.z, rotZ.w]));
  // 门洞上方压檐（圆环顶之上薄墙）
  g.add(mesh(new THREE.BoxGeometry(xR - xL, 0.22, t), M.wall, 30, h - 0.16, 0));
  // 月洞门大圆环（白墙门框）
  g.add(mesh(new THREE.TorusGeometry(ringR, tube, 12, 40), M.wall, 30, ringC, 0));
  // 门槛石 + 压边
  g.add(mesh(new THREE.BoxGeometry(3.9, 0.5, 0.7), M.stone, 30, 0.25, 0));
  g.add(mesh(new THREE.BoxGeometry(3.6, 0.14, 0.26), M.stone, 30, 0.53, 0.28));
  // 门簪（门上缘两枚圆钉，沿 Z 突出）—— 深褐
  const rotX = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
  instMeshes(g, new THREE.CylinderGeometry(0.13, 0.13, 0.18, 10), M.woodDark,
    [[29.55, 3.32, 0.34, rotX.x, rotX.y, rotX.z, rotX.w], [30.45, 3.32, 0.34, rotX.x, rotX.y, rotX.z, rotX.w]]);
  // 朱漆门扉半开（向园内 +Z 开启；铰链在各自外侧）
  const door = new THREE.BoxGeometry(0.98, 2.1, 0.1);
  const dl = new THREE.Group();
  const geoL = door.clone(); geoL.translate(0.49, 0, 0);            // 铰链在本地 x=0（左缘）
  const mL = new THREE.Mesh(geoL, M.door); mL.castShadow = true; dl.add(mL);
  dl.position.set(30 - 1.05, 1.55, 0.12); dl.rotation.y = -0.55;    // 半开（向园内 +Z 推开）
  g.add(dl);
  const dr = new THREE.Group();
  const geoR = door.clone(); geoR.translate(-0.49, 0, 0);           // 铰链在右缘
  const mR = new THREE.Mesh(geoR, M.door); mR.castShadow = true; dr.add(mR);
  dr.position.set(30 + 1.05, 1.55, 0.12); dr.rotation.y = 0.3;      // 半开（向园内 +Z 推开）
  g.add(dr);
  // 漏窗（左 3 + 右 2，圆/菱交替）+ 精致花格（冰裂纹 / 海棠角）
  const wins = [[10, false], [16, true], [22, false], [40, false], [48, true]];
  const iceSegs = [], cornerPts = [];
  for (const [wx, d] of wins) {
    buildLeakWindow(g, wx, 1.95, d);
    if (!d) {
      // 圆花格：圆内冰裂纹（几条折线细条）
      iceSegs.push([wx - 0.5, 1.88, 0.33, wx + 0.5, 2.02, 0.33]);
      iceSegs.push([wx - 0.4, 1.62, 0.33, wx + 0.1, 2.28, 0.33]);
      iceSegs.push([wx - 0.1, 2.28, 0.33, wx + 0.42, 1.6, 0.33]);
    } else {
      // 菱形格：海棠角（四角小圆点）
      cornerPts.push([wx - 0.51, 1.44, 0.32], [wx + 0.51, 1.44, 0.32], [wx - 0.51, 2.46, 0.32], [wx + 0.51, 2.46, 0.32]);
    }
  }
  instRods(g, M.wall, iceSegs, 0.03);
  instMeshes(g, new THREE.SphereGeometry(0.06, 8, 6), M.wall, cornerPts);
  // 灯笼（月门两侧各一盏）
  addLantern(g, 33.2, 2.6, 0.2);
  addLantern(g, 26.8, 2.6, 0.2);
}

// ------------------------------------------------------------- ⑦ 借景塔（园外小方塔，透过月门可见，构件化）
function buildPagoda(g) {
  // 基座
  g.add(mesh(new THREE.BoxGeometry(5.4, 0.6, 5.4), M.stone, 0, 0.3, 0));
  const stories = [
    { w: 3.6, h: 2.3 }, { w: 3.1, h: 2.1 }, { w: 2.7, h: 2.0 },
    { w: 2.3, h: 1.9 }, { w: 2.0, h: 1.8 },
  ];
  const doug = [], jiao = [], winPts = [];
  let y = 0.6;
  for (let si = 0; si < stories.length; si++) {
    const s = stories[si];
    const yTop = y + s.h, yc = y + s.h / 2, hw2 = s.w / 2;
    g.add(mesh(new THREE.BoxGeometry(s.w, s.h, s.w), M.wall, 0, yc, 0));
    // 平挑檐（黛瓦，四角微翘）
    g.add(mesh(new THREE.BoxGeometry(s.w + 1.1, 0.18, s.w + 1.1), M.tile, 0, yTop + 0.02, 0));
    // 檐下斗拱（每面 2 处简化木块）
    for (const sx of [-hw2 / 2, hw2 / 2]) {
      doug.push([sx, yTop - 0.06, hw2], [sx, yTop - 0.06, -hw2], [hw2, yTop - 0.06, sx], [-hw2, yTop - 0.06, sx]);
    }
    // 挑檐四角翘角（小圆珠）
    const eh = (s.w + 1.1) / 2;
    jiao.push([eh, yTop + 0.13, eh], [eh, yTop + 0.13, -eh], [-eh, yTop + 0.13, eh], [-eh, yTop + 0.13, -eh]);
    // 塔身窗洞（每层四面小窗，半透明方片）
    const face = hw2 + 0.02;
    if (si === 0) {          // 底层：正面为门，其余三面
      winPts.push([face, yc, 0], [-face, yc, 0], [0, yc, -face]);
    } else {
      winPts.push([face, yc, 0], [-face, yc, 0], [0, yc, face], [0, yc, -face]);
    }
    y += s.h;
  }
  // 斗拱 / 翘角 / 窗洞（实例化）—— 斗拱深褐
  instMeshes(g, new THREE.BoxGeometry(0.14, 0.13, 0.14), M.woodDark, doug);
  instMeshes(g, new THREE.SphereGeometry(0.09, 8, 6), M.tile, jiao);
  instMeshes(g, new THREE.BoxGeometry(0.5, 0.6, 0.04), M.window, winPts);
  // 顶层攒尖 + 塔刹（刹杆 + 相轮渐小圆盘 + 宝珠）
  const roof = mesh(new THREE.ConeGeometry(1.7, 1.5, 4), M.tile, 0, y + 0.7, 0);
  roof.rotation.y = Math.PI / 4;
  g.add(roof);
  g.add(mesh(new THREE.ConeGeometry(0.16, 0.6, 8), M.tile, 0, y + 1.8, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.1, 12), M.tile, 0, y + 1.5, 0));  // 相轮
  g.add(mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.1, 12), M.tile, 0, y + 1.66, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.1, 12), M.tile, 0, y + 1.82, 0));
  g.add(mesh(new THREE.SphereGeometry(0.13, 8, 6), M.tile, 0, y + 2.2, 0));
  // 底层正门（面向园内 +Z）+ 门框（侧柱 + 上横）—— 深褐
  g.add(mesh(new THREE.BoxGeometry(1.1, 1.7, 0.1), M.window, 0, 1.3, 1.86));
  g.add(mesh(new THREE.BoxGeometry(0.14, 1.9, 0.1), M.woodDark, -0.62, 1.3, 1.86));
  g.add(mesh(new THREE.BoxGeometry(0.14, 1.9, 0.1), M.woodDark, 0.62, 1.3, 1.86));
  g.add(mesh(new THREE.BoxGeometry(1.5, 0.14, 0.1), M.woodDark, 0, 2.28, 1.86));
}

// ------------------------------------------------------------- ⑧ 故事性陈设（烟火气）
// 8 区小型陈设：石狮 / 拴马桩 / 石灯 / 苔径石碑 / 抱鼓石 / 茶案 / 棋案 / 石盆花架 /
// 茶炉 / 石臼 / 竹篱 / 舫内小案 + 灯 / 缆绳环 / 垂钓石凳 / 古琴 / 香炉 / 花盆 / 石槽 / 太湖石点景。
// 全部小图元 + 共享 M 材质；世界坐标直挂场景根；静态冻结（matrixAutoUpdate=false 由 freeze 处理）。

// 石狮（蹲座 + 身 + 头球，鼻朝 +Z，调用方旋转朝向）——独立组便于整体转向
function buildLion(x, z, rotY) {
  const grp = new THREE.Group();
  grp.add(mesh(new THREE.BoxGeometry(1.0, 0.2, 1.3), M.stone, 0, 0.1, 0));        // 底座
  grp.add(mesh(new THREE.BoxGeometry(0.9, 0.28, 1.15), M.stone, 0, 0.34, 0));     // 蹲座
  grp.add(mesh(new THREE.BoxGeometry(0.62, 0.6, 0.85), M.stone, 0, 0.78, 0.05));  // 身
  grp.add(mesh(new THREE.SphereGeometry(0.28, 10, 8), M.stone, 0, 1.24, 0.15));   // 头
  grp.add(mesh(new THREE.SphereGeometry(0.07, 6, 5), M.stone, 0, 1.2, 0.42));     // 鼻（前伸）
  grp.position.set(x, 0, z);
  grp.rotation.y = rotY;
  return grp;
}

// 拴马桩：高石柱（基座 + 桩身 + 桩头 + 顶珠）
function buildHitchingPost(g, x, z) {
  g.add(mesh(new THREE.CylinderGeometry(0.34, 0.4, 0.12, 8), M.stone, x, 0.06, z));
  g.add(mesh(new THREE.CylinderGeometry(0.14, 0.18, 1.7, 8), M.stone, x, 0.94, z));
  g.add(mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.35, 8), M.stone, x, 1.9, z));
  g.add(mesh(new THREE.SphereGeometry(0.09, 8, 6), M.stone, x, 2.13, z));
}

// 石灯（底座 + 柱 + 灯室 + 顶盖 + 顶珠），y0 为落点地面高
function buildStoneLantern(g, x, y0, z, s = 1) {
  g.add(mesh(new THREE.CylinderGeometry(0.36 * s, 0.44 * s, 0.22 * s, 8), M.stone, x, y0 + 0.11 * s, z));
  g.add(mesh(new THREE.CylinderGeometry(0.09 * s, 0.13 * s, 0.55 * s, 6), M.stone, x, y0 + 0.5 * s, z));
  g.add(mesh(new THREE.BoxGeometry(0.34 * s, 0.4 * s, 0.34 * s), M.stone, x, y0 + 0.97 * s, z));
  g.add(mesh(new THREE.BoxGeometry(0.5 * s, 0.12 * s, 0.5 * s), M.stone, x, y0 + 1.24 * s, z));
  g.add(mesh(new THREE.ConeGeometry(0.28 * s, 0.15 * s, 4), M.stone, x, y0 + 1.38 * s, z));
}

// 苔径石碑：扁 Box 微倾
function buildStele(g, x, z, tilt) {
  g.add(mesh(new THREE.BoxGeometry(0.9, 0.12, 0.5), M.stone, x, 0.06, z));
  const slab = mesh(new THREE.BoxGeometry(0.16, 0.9, 0.5), M.stone, x, 0.56, z);
  slab.rotation.z = tilt;
  g.add(slab);
}

// 抱鼓石（洞口两侧竖立圆鼓）
function buildDrum(g, x, z, ry) {
  const d = mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.5, 10), M.stone, x, 0.28, z);
  d.rotation.y = ry;
  g.add(d);
}

// 茶案：小方桌 + 2 圆凳（wood），y0 为案面高度
function buildTeaTable(g, x, y0, z) {
  g.add(mesh(new THREE.BoxGeometry(0.72, 0.08, 0.72), M.wood, x, y0 + 0.04, z));
  g.add(mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.5, 8), M.wood, x, y0 - 0.27, z));
  g.add(mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.12, 10), M.wood, x + 0.55, y0 - 0.36, z));
  g.add(mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.12, 10), M.wood, x - 0.5, y0 - 0.36, z + 0.2));
}

// 棋案：矮案 + 棋盘面（stone），y0 为落地地板高
function buildChessTable(g, x, y0, z) {
  g.add(mesh(new THREE.BoxGeometry(0.9, 0.1, 0.9), M.wood, x, y0 + 0.05, z));
  g.add(mesh(new THREE.CylinderGeometry(0.13, 0.17, 0.5, 8), M.wood, x, y0 - 0.28, z));
  g.add(mesh(new THREE.BoxGeometry(0.7, 0.05, 0.7), M.stone, x, y0 + 0.12, z));
}

// 石盆花架：石盆（矮圆柱）+ 内花球
function buildFlowerBasin(g, x, z) {
  g.add(mesh(new THREE.CylinderGeometry(0.42, 0.52, 0.55, 10), M.stone, x, 0.28, z));
  g.add(mesh(new THREE.CylinderGeometry(0.46, 0.4, 0.06, 10), M.stone, x, 0.58, z));
  g.add(mesh(new THREE.SphereGeometry(0.24, 10, 8), M.pillar, x, 0.68, z));
}

// 茶炉：矮圆炉 + 提梁 + 炉口（含小茶壶）
function buildTeaStove(g, x, z) {
  g.add(mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.48, 10), M.stone, x, 0.24, z));
  g.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 10), M.tile, x, 0.52, z));
  g.add(mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.16, 8), M.tile, x, 0.42, z));
  const h = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.022, 6, 12, Math.PI), M.wood);
  h.position.set(x, 0.5, z);
  h.castShadow = true;
  g.add(h);
}

// 石臼：底座 + 臼体 + 臼沿 + 杵
function buildMortar(g, x, z) {
  g.add(mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.12, 10), M.stone, x, 0.06, z));
  g.add(mesh(new THREE.CylinderGeometry(0.32, 0.4, 0.4, 10), M.stone, x, 0.32, z));
  g.add(mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.06, 10), M.stone, x, 0.54, z));
  g.add(mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.65, 6), M.wood, x + 0.18, 0.62, z));
}

// 竹篱：一段竖杆 + 上下横杆（沿 X 方向，len 为段长）
function buildBambooFence(g, x, z, len) {
  const n = Math.max(2, Math.round(len / 0.85));
  const posts = [];
  for (let i = 0; i <= n; i++) posts.push([x - len / 2 + (len / n) * i, 0.5, z]);
  instMeshes(g, new THREE.CylinderGeometry(0.035, 0.042, 1.0, 6), M.wood, posts);
  instRods(g, M.wood, [
    [x - len / 2, 0.34, z, x + len / 2, 0.34, z],
    [x - len / 2, 0.72, z, x + len / 2, 0.72, z],
  ], 0.018);
}

// 舫内小案 + 案上灯，y0 为舫面高度
function buildBoatTable(g, x, y0, z) {
  g.add(mesh(new THREE.BoxGeometry(0.6, 0.07, 0.42), M.wood, x, y0 + 0.035, z));
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.38, 6), M.wood, x, y0 - 0.22, z));
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8), M.stone, x + 0.16, y0 + 0.12, z));
  g.add(mesh(new THREE.SphereGeometry(0.07, 8, 6), M.wall, x + 0.16, y0 + 0.23, z));
  g.add(mesh(new THREE.SphereGeometry(0.028, 6, 5), M.pillar, x + 0.16, y0 + 0.25, z));
}

// 缆绳环（缆桩顶平放环 + 绳结）
function buildRopeRing(g, x, y, z) {
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.028, 6, 14), M.wood);
  ring.position.set(x, y, z);
  ring.rotation.x = Math.PI / 2;
  ring.castShadow = true;
  g.add(ring);
  g.add(mesh(new THREE.SphereGeometry(0.03, 6, 5), M.wood, x, y + 0.03, z));
}

// 垂钓石凳：石凳 + 斜插鱼竿
function buildFishingStool(g, x, z) {
  g.add(mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.32, 10), M.stone, x, 0.18, z));
  g.add(mesh(new THREE.CylinderGeometry(0.15, 0.2, 0.16, 8), M.stone, x, 0.06, z));
  const rod = mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.7, 5), M.wood, x + 0.55, 0.8, z + 0.35);
  rod.rotation.z = 0.45;
  g.add(rod);
}

// 古琴：长扁琴体 + 岳山/龙龈 + 5 条弦，y0 为承面高度
function buildGuqin(g, x, y0, z) {
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.07, 1.25), M.wood, x, y0 + 0.035, z));
  g.add(mesh(new THREE.BoxGeometry(0.2, 0.06, 0.07), M.wood, x, y0 + 0.075, z - 0.58));
  g.add(mesh(new THREE.BoxGeometry(0.2, 0.06, 0.07), M.wood, x, y0 + 0.075, z + 0.58));
  for (let i = 0; i < 5; i++) {
    g.add(mesh(new THREE.BoxGeometry(0.013, 0.013, 1.16), M.wall, x - 0.05 + i * 0.025, y0 + 0.09, z));
  }
}

// 香炉：三足炉（底托 + 炉身 + 炉盖 + 三足），y0 为落点地面高
function buildIncenseBurner(g, x, y0, z) {
  g.add(mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.05, 10), M.stone, x, y0 + 0.025, z));
  g.add(mesh(new THREE.CylinderGeometry(0.18, 0.13, 0.24, 10), M.tile, x, y0 + 0.18, z));
  g.add(mesh(new THREE.ConeGeometry(0.13, 0.12, 10), M.tile, x, y0 + 0.35, z));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    g.add(mesh(new THREE.BoxGeometry(0.05, 0.09, 0.05), M.stone, x + Math.cos(a) * 0.13, y0 + 0.045, z + Math.sin(a) * 0.13));
  }
}

// 花盆：盆身 + 盆沿 + 花冠
function buildFlowerPot(g, x, z, s = 1) {
  g.add(mesh(new THREE.CylinderGeometry(0.22 * s, 0.16 * s, 0.3 * s, 10), M.stone, x, 0.15 * s, z));
  g.add(mesh(new THREE.CylinderGeometry(0.3 * s, 0.26 * s, 0.06 * s, 10), M.stone, x, 0.33 * s, z));
  g.add(mesh(new THREE.SphereGeometry(0.2 * s, 10, 8), M.pillar, x, 0.55 * s, z));
}

// 石槽：长凹槽（底 + 四壁），len 沿 X
function buildStoneTrough(g, x, z, len) {
  g.add(mesh(new THREE.BoxGeometry(len, 0.08, 0.5), M.stone, x, 0.04, z));
  g.add(mesh(new THREE.BoxGeometry(len, 0.28, 0.08), M.stone, x, 0.24, z - 0.25));
  g.add(mesh(new THREE.BoxGeometry(len, 0.28, 0.08), M.stone, x, 0.24, z + 0.25));
  g.add(mesh(new THREE.BoxGeometry(0.08, 0.28, 0.5), M.stone, x - len / 2, 0.24, z));
  g.add(mesh(new THREE.BoxGeometry(0.08, 0.28, 0.5), M.stone, x + len / 2, 0.24, z));
}

// 太湖石点景：瘦皱小石 + 基座 + 伴石
function buildViewStone(g, x, z) {
  const r = new THREE.Mesh(new THREE.IcosahedronGeometry(0.4, 1), M.stone);
  r.position.set(x, 0.32, z);
  r.scale.set(0.7, 1.15, 0.85);
  r.rotation.y = 0.6;
  r.castShadow = true;
  r.receiveShadow = true;
  g.add(r);
  g.add(mesh(new THREE.CylinderGeometry(0.34, 0.42, 0.1, 8), M.stone, x, 0.05, z));
  g.add(mesh(new THREE.SphereGeometry(0.07, 6, 5), M.stone, x + 0.32, 0.07, z + 0.26));
}

// 8 区陈设总装配（世界坐标直挂场景根，全部静态冻结）
function buildProps(scene) {
  const g = new THREE.Group();

  // ① 门庭花街：石狮 ×2（朝园路）+ 拴马桩 ×2 + 门内石灯
  g.add(buildLion(-2.6, 60.4, -Math.PI / 2));
  g.add(buildLion(2.6, 60.4, Math.PI / 2));
  buildHitchingPost(g, -4.6, 61.5);
  buildHitchingPost(g, 4.8, 60.6);
  buildStoneLantern(g, 3.4, 0, 62.8);

  // ② 假山迷踪：假山旁石灯 ×2 + 苔径石碑 + 洞口抱鼓石
  buildStoneLantern(g, -37, 0, 27.5);
  buildStoneLantern(g, -28.2, 0, 20.4);
  buildStele(g, -32.2, 29.6, 0.16);
  buildDrum(g, -35.2, 20.5, 0.2);
  buildDrum(g, -39.6, 20.5, -0.2);

  // ③ 荷风四面：水心亭茶案 + 池边石灯笼（岛基座台沿）
  buildTeaTable(g, 6, 2.64, -10);
  buildStoneLantern(g, 9.4, 2.0, -11.05, 0.9);

  // ④ 水榭长廊：水榭内棋案 + 廊旁石盆花架
  buildChessTable(g, 34, 0.65, 2);
  buildFlowerBasin(g, 39.6, 4.2);

  // ⑤ 竹影听雨：听雨轩前茶炉 + 石臼 + 竹篱 ×2
  buildTeaStove(g, -32.8, -35.4);
  buildMortar(g, -38.6, -31.4);
  buildBambooFence(g, -37.5, -35.2, 2.8);
  buildBambooFence(g, -38.2, -29.8, 2.8);

  // ⑥ 石舫烟波：舫内小案 + 灯 / 舫首缆绳环 ×2 / 池岸垂钓石凳
  buildBoatTable(g, -6, 0.98, 26.5);
  buildRopeRing(g, -6.7, 1.02, 23.4);
  buildRopeRing(g, -5.3, 1.02, 23.4);
  buildFishingStool(g, -20.5, 31.5);

  // ⑦ 松风琴台：石桌上古琴 + 香炉 + 松旁石灯
  buildGuqin(g, -36, 0.9, -58);
  buildIncenseBurner(g, -34.6, 0, -56.4);
  buildStoneLantern(g, -39.5, 0, -61.8);

  // ⑧ 月门借景：月门前花盆 ×2 + 墙根石槽 + 漏窗前太湖石
  buildFlowerPot(g, 27.6, -63.2, 1.05);
  buildFlowerPot(g, 32.4, -63.2, 1.0);
  buildStoneTrough(g, 40.5, -63.2, 2.2);
  buildViewStone(g, 48.2, -62.8);

  scene.add(g);
  freeze(g);
}

// ------------------------------------------------------------- init / update
export function init(ctx) {
  // 全区材质接入程序化纹理（消除单色塑料感）
  const T = getTextures();
  M.tile.map = T.tile; M.tile.needsUpdate = true;   // 黛瓦垄
  M.wood.map = T.wood; M.wood.needsUpdate = true;   // 木纹
  M.woodDark.map = T.wood; M.woodDark.needsUpdate = true; // 窗棂木纹
  M.woodRed.map = T.wood; M.woodRed.needsUpdate = true;   // 挂落/美人靠木纹
  M.stone.map = T.stone; M.stone.needsUpdate = true; // 石理
  M.wall.map = T.plaster; M.wall.needsUpdate = true; // 粉墙
  M.brick.map = T.brick; M.brick.needsUpdate = true;  // 砖墙（照壁砖缝）
  const scene = ctx.scene;
  const build = (fn, x, z) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    fn(g);
    scene.add(g);
    freeze(g);
  };
  build(buildWaterPavilion, 6, -10);          // 池中岛
  build(buildWatersidePavilion, 34, 2);       // 东岸临水
  build(buildStoneBoat, -6, 28);              // 池南岸
  build(buildCorridor, 0, 0);                 // 曲廊（组内已是世界坐标）
  build(buildScreenWall, 0, 64);              // 南入口照壁
  build(buildNorthWall, 0, -64);              // 北墙 + 漏窗 + 月洞门
  build(buildPagoda, 30, -88);                // 园外借景塔
  buildProps(scene);                          // ⑧ 8 区故事性陈设（烟火气）
}

export function update(_dt) { /* 建筑静止，无需逐帧更新 */ }
