// ============================================================================
// textures.js —— 程序化 Canvas 纹理工厂（一次性生成、全场景复用）。
// 消除"单色塑料感"：为建筑/石作/铺地提供砖缝、瓦垄、木纹、石理、粉墙、卵石等细节。
// 全部确定性随机（mulberry32），256~512px，RepeatWrapping + sRGB，mipmap。
// ============================================================================
import * as THREE from 'three';

// 确定性随机
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function toTexture(canvas, repeat = 1) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

// 纹理基色（粉墙黛瓦朱柱木石 —— 建筑固定配色）
const C = {
  tile: [76, 84, 94],        // 黛瓦（青灰，随建筑色板提亮）
  brick: [232, 230, 222],    // 砖墙（偏白）
  wood: [110, 78, 50],       // 木
  stone: [168, 168, 172],    // 石
  plaster: [240, 237, 228],  // 粉墙
};

/* ------------------------------------------------------------ 黛瓦（瓦垄纹理） */
// 横向瓦垄（沟槽沿 Y 上下），每垄高光 + 阴影，横向瓦行虚线分割
function makeTile() {
  const N = 256;
  const c = makeCanvas(N);
  const g = c.getContext('2d');
  const rng = mulberry32(11);
  g.fillStyle = `rgb(${C.tile[0]},${C.tile[1]},${C.tile[2]})`;
  g.fillRect(0, 0, N, N);
  // 瓦垄：竖向沟槽（每 12px 一垄），左缘高光右缘阴影
  const groove = 12;
  for (let x = 0; x < N; x += groove) {
    // 垄底（略深）
    g.fillStyle = `rgba(20,22,26,${0.5 + rng() * 0.2})`;
    g.fillRect(x, 0, groove, N);
    // 高光缘（左）
    g.fillStyle = 'rgba(120,132,142,0.35)';
    g.fillRect(x + 1, 0, 2, N);
    // 阴影缘（右）
    g.fillStyle = 'rgba(8,9,11,0.5)';
    g.fillRect(x + groove - 2, 0, 2, N);
  }
  // 横向瓦行：细微的亮线（每 20px），模拟瓦片搭接
  for (let y = 0; y < N; y += 20) {
    g.fillStyle = 'rgba(30,34,38,0.35)';
    g.fillRect(0, y + (rng() < 0.5 ? 0 : 2), N, 1);
  }
  // 斑驳
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `rgba(${Math.floor(rng() * 40) + 20},${Math.floor(rng() * 44) + 22},${Math.floor(rng() * 48) + 26},0.10)`;
    g.fillRect(rng() * N, rng() * N, 4 + rng() * 12, 2 + rng() * 5);
  }
  return toTexture(c, 1);
}

/* ------------------------------------------------------------ 砖墙（错缝） */
function makeBrick() {
  const N = 256;
  const c = makeCanvas(N);
  const g = c.getContext('2d');
  const rng = mulberry32(22);
  const bw = 32, bh = 16;
  g.fillStyle = `rgb(${C.brick[0]},${C.brick[1]},${C.brick[2]})`;
  g.fillRect(0, 0, N, N);
  for (let row = 0; row * bh < N; row++) {
    const y = row * bh;
    const off = (row % 2) * (bw / 2);
    for (let x = -bw; x < N + bw; x += bw) {
      const px = x + off;
      const shade = 0.85 + rng() * 0.3;
      g.fillStyle = `rgba(${Math.floor(200 * shade)},${Math.floor(198 * shade)},${Math.floor(192 * shade)},1)`;
      g.fillRect(px + 1, y + 1, bw - 2, bh - 2);
      // 砖面斑驳
      g.fillStyle = `rgba(120,115,105,${0.08 + rng() * 0.1})`;
      g.fillRect(px + 2 + rng() * 6, y + 2 + rng() * 4, 4 + rng() * 8, 3 + rng() * 4);
    }
  }
  // 整体污渍
  for (let i = 0; i < 30; i++) {
    g.fillStyle = `rgba(120,112,96,${0.04 + rng() * 0.06})`;
    g.beginPath();
    g.arc(rng() * N, rng() * N, 10 + rng() * 30, 0, Math.PI * 2);
    g.fill();
  }
  return toTexture(c, 2);
}

/* ------------------------------------------------------------ 木纹（顺纹 + 节疤） */
function makeWood() {
  const N = 256;
  const c = makeCanvas(N);
  const g = c.getContext('2d');
  const rng = mulberry32(33);
  g.fillStyle = `rgb(${C.wood[0]},${C.wood[1]},${C.wood[2]})`;
  g.fillRect(0, 0, N, N);
  // 竖向纹理条纹
  for (let x = 0; x < N; x += 3) {
    const v = 0.8 + rng() * 0.5;
    g.fillStyle = `rgba(${Math.floor(60 * v)},${Math.floor(42 * v)},${Math.floor(26 * v)},${0.25 + rng() * 0.2})`;
    g.fillRect(x, 0, 2, N);
  }
  // 柔化
  g.globalAlpha = 0.18;
  g.fillStyle = `rgb(${C.wood[0]},${C.wood[1]},${C.wood[2]})`;
  g.fillRect(0, 0, N, N);
  g.globalAlpha = 1;
  // 节疤
  for (let i = 0; i < 8; i++) {
    const cx = rng() * N, cy = rng() * N;
    for (let r = 14; r > 0; r -= 3) {
      g.strokeStyle = `rgba(70,48,28,${0.3 + (14 - r) * 0.03})`;
      g.lineWidth = 2;
      g.beginPath();
      g.ellipse(cx, cy, r, r * 1.6, 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = 'rgba(52,36,22,0.7)';
    g.beginPath();
    g.ellipse(cx, cy, 3, 5, 0, 0, Math.PI * 2);
    g.fill();
  }
  return toTexture(c, 1);
}

/* ------------------------------------------------------------ 石理（噪声 + 裂纹） */
function makeStone() {
  const N = 256;
  const c = makeCanvas(N);
  const g = c.getContext('2d');
  const rng = mulberry32(44);
  g.fillStyle = `rgb(${C.stone[0]},${C.stone[1]},${C.stone[2]})`;
  g.fillRect(0, 0, N, N);
  // 噪声斑
  for (let i = 0; i < 2000; i++) {
    const v = 0.85 + rng() * 0.3;
    g.fillStyle = `rgba(${Math.floor(150 * v)},${Math.floor(150 * v)},${Math.floor(156 * v)},0.15)`;
    g.fillRect(rng() * N, rng() * N, 2, 2);
  }
  // 裂纹（几条随机折线）
  for (let i = 0; i < 6; i++) {
    let x = rng() * N, y = rng() * N;
    g.strokeStyle = `rgba(70,70,76,${0.3 + rng() * 0.3})`;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (rng() - 0.5) * 60; y += (rng() - 0.5) * 60;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // 苔斑（下缘）
  const grad = g.createLinearGradient(0, N * 0.7, 0, N);
  grad.addColorStop(0, 'rgba(70,110,70,0)');
  grad.addColorStop(1, 'rgba(70,110,70,0.28)');
  g.fillStyle = grad;
  g.fillRect(0, 0, N, N);
  return toTexture(c, 1);
}

/* ------------------------------------------------------------ 粉墙（微污渍 + 疏影） */
function makePlaster() {
  const N = 256;
  const c = makeCanvas(N);
  const g = c.getContext('2d');
  const rng = mulberry32(55);
  g.fillStyle = `rgb(${C.plaster[0]},${C.plaster[1]},${C.plaster[2]})`;
  g.fillRect(0, 0, N, N);
  // 极淡噪点（质感）
  for (let i = 0; i < 1200; i++) {
    const v = 0.9 + rng() * 0.2;
    g.fillStyle = `rgba(${Math.floor(210 * v)},${Math.floor(206 * v)},${Math.floor(196 * v)},0.10)`;
    g.fillRect(rng() * N, rng() * N, 2, 2);
  }
  // 底部潮斑
  const grad = g.createLinearGradient(0, N * 0.72, 0, N);
  grad.addColorStop(0, 'rgba(150,142,128,0)');
  grad.addColorStop(1, 'rgba(150,142,128,0.16)');
  g.fillStyle = grad;
  g.fillRect(0, 0, N, N);
  return toTexture(c, 1);
}

/* ------------------------------------------------------------ 铺地（卵石/石板） */
function makePaving() {
  const N = 256;
  const c = makeCanvas(N);
  const g = c.getContext('2d');
  const rng = mulberry32(66);
  g.fillStyle = `rgb(${C.stone[0]},${C.stone[1]},${C.stone[2]})`;
  g.fillRect(0, 0, N, N);
  // 卵石：大小不一椭圆石 + 缝隙
  const cells = 6;
  const cs = N / cells;
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      const cx = (i + 0.5) * cs, cy = (j + 0.5) * cs;
      const rx = cs * 0.4 * (0.7 + rng() * 0.4);
      const ry = cs * 0.4 * (0.7 + rng() * 0.4);
      const v = 0.85 + rng() * 0.3;
      g.fillStyle = `rgb(${Math.floor(150 * v)},${Math.floor(150 * v)},${Math.floor(156 * v)})`;
      g.beginPath();
      g.ellipse(cx, cy, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
      g.fill();
      // 石面斑
      g.fillStyle = `rgba(100,100,108,${0.15 + rng() * 0.15})`;
      g.beginPath();
      g.ellipse(cx + rng() * 4, cy + rng() * 4, rx * 0.4, ry * 0.4, rng() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
  }
  // 缝隙描线
  g.strokeStyle = 'rgba(60,60,66,0.7)';
  g.lineWidth = 1.5;
  for (let i = 1; i < cells; i++) {
    g.beginPath(); g.moveTo(i * cs, 0); g.lineTo(i * cs, N); g.stroke();
    g.beginPath(); g.moveTo(0, i * cs); g.lineTo(N, i * cs); g.stroke();
  }
  return toTexture(c, 2);
}

// 惰性缓存
let _T = null;
export function getTextures() {
  if (!_T) {
    _T = {
      tile: makeTile(),
      brick: makeBrick(),
      wood: makeWood(),
      stone: makeStone(),
      plaster: makePlaster(),
      paving: makePaving(),
    };
  }
  return _T;
}
