// 程序化贴图工厂（最佳实践 · 零美术资源）：所有行星地表 / 云层 / 光环 / 光晕 / 星点均为 Canvas 生成
// 使用可复现的种子噪声，同一星球每次生成的脸一致

import * as THREE from 'three';

// ---------- 种子随机数（mulberry32） ----------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 值噪声 + fbm ----------
export function makeNoise(rand) {
  const perm = new Uint8Array(512);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = perm[i]; perm[i] = perm[j]; perm[j] = t;
  }
  for (let i = 0; i < 256; i++) perm[256 + i] = perm[i];
  const fade = t => t * t * (3 - 2 * t);
  function grad(h, x, y) {
    const hh = h & 7;
    const u = hh < 4 ? x : y, v = hh < 4 ? y : x;
    return ((hh & 1) ? -u : u) + ((hh & 2) ? -v : v);
  }
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const X = xi & 255, Y = yi & 255;
    const xf = x - xi, yf = y - yi;
    const u = fade(xf), v = fade(yf);
    const aa = perm[perm[X] + Y], ab = perm[perm[X] + Y + 1];
    const ba = perm[perm[X + 1] + Y], bb = perm[perm[X + 1] + Y + 1];
    const x1 = grad(aa, xf, yf), x2 = grad(ba, xf - 1, yf);
    const y1 = grad(ab, xf, yf - 1), y2 = grad(bb, xf - 1, yf - 1);
    const ix1 = x1 + (x2 - x1) * u, ix2 = y1 + (y2 - y1) * u;
    return (ix1 + (ix2 - ix1) * v) * 0.5 + 0.5;
  }
  return noise;
}

export function fbm(noise, x, y, oct, gain = 0.5, lac = 2.0) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += noise(x * freq, y * freq) * amp;
    norm += amp;
    amp *= gain; freq *= lac;
  }
  return sum / norm;
}

// ---------- 通用：生成 CanvasTexture ----------
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function toTexture(c, opts = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 地表纹理统一入口：根据 surface 类型分派
export function makeSurfaceTexture(def, size = 512, seed = 1234) {
  switch (def.surface) {
    case 'rock': return toTexture(rockSurface(size, seed), {});
    case 'venus': return toTexture(venusSurface(size, seed));
    case 'earth': return toTexture(earthSurface(size, seed));
    case 'mars': return toTexture(marsSurface(size, seed));
    case 'jupiter': return toTexture(jupiterSurface(size, seed));
    case 'saturn': return toTexture(saturnSurface(size, seed));
    case 'uranus': return toTexture(uranusSurface(size, seed));
    case 'neptune': return toTexture(neptuneSurface(size, seed));
    case 'moon': return toTexture(moonSurface(size, seed));
    default: return toTexture(rockSurface(size, seed));
  }
}

// ---------- 岩石类（水星 / 月球）：基底噪声 + 陨石坑 ----------
function rockSurface(size, seed, baseColors = [0x7a6f66, 0x9a8b7f, 0xb0a396]) {
  const rand = mulberry32(seed);
  const noise = makeNoise(rand);
  const c = makeCanvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const cols = baseColors.map(h => [h >> 16 & 255, h >> 8 & 255, h & 255]);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const n = fbm(noise, u * 4, v * 4, 5);
      const n2 = fbm(noise, u * 12 + 7, v * 12 + 7, 3);
      const t = n * 0.75 + n2 * 0.25;
      // 三色插值
      const i = t * 2, i0 = Math.min(2, Math.floor(i));
      const i1 = Math.min(2, i0 + 1), f = Math.min(1, i - i0);
      const r = cols[i0][0] + (cols[i1][0] - cols[i0][0]) * f;
      const g = cols[i0][1] + (cols[i1][1] - cols[i0][1]) * f;
      const b = cols[i0][2] + (cols[i1][2] - cols[i0][2]) * f;
      const o = (y * size + x) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // 陨石坑：暗坑 + 亮环
  const craters = Math.floor(size * size * 0.0009) + 30;
  for (let i = 0; i < craters; i++) {
    const cx = rand() * size, cy = rand() * size;
    const r = 2 + rand() * rand() * size * 0.035;
    const g2 = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
    g2.addColorStop(0, 'rgba(20,16,12,.95)');
    g2.addColorStop(0.7, 'rgba(40,34,28,.7)');
    g2.addColorStop(0.85, 'rgba(120,108,96,.35)');
    g2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g2;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(220,208,192,.22)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  }
  return c;
}

function moonSurface(size, seed) {
  return rockSurface(size, seed, [0x8d8d92, 0xa8a8ae, 0xbdbcc2]);
}

// ---------- 金星：硫磺漩涡云 ----------
function venusSurface(size, seed) {
  const rand = mulberry32(seed);
  const noise = makeNoise(rand);
  const c = makeCanvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      // 拉伸横向频率形成条带 + 扰流
      const sw = fbm(noise, u * 6 + v * 2, v * 6, 5);
      const det = fbm(noise, u * 16 + v * 8, v * 16, 3);
      const t = sw * 0.7 + det * 0.3;
      let r = 190 + t * 50, g = 150 + t * 50, b = 80 + t * 30;
      const o = (y * size + x) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------- 地球：海洋深度 + 大陆 + 植被 + 极冰 ----------
function earthSurface(size, seed) {
  const rand = mulberry32(seed);
  const noise = makeNoise(rand);
  const c = makeCanvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  // 大陆造型：粗 fbm + 细 fbm 混合
  for (let y = 0; y < size; y++) {
    const lat = (y / size - 0.5) * 2;           // -1..1
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const cont = fbm(noise, u * 2.2 + 3.1, v * 2.2 - 1.7, 5, 0.52);
      const detail = fbm(noise, u * 9 + 8.4, v * 9 - 4.2, 3, 0.5);
      const land = cont * 0.72 + detail * 0.28;
      let r, g, b;
      const pole = Math.abs(lat) > 0.62 ? 0.55 : 0;   // 极地
      if (pole) {
        const w = smooth(0.5, 0.9, land);
        r = 236 - w * 30; g = 244 - w * 24; b = 252 - w * 12;
      } else if (land > 0.52) {
        // 大陆：低地绿 → 高地棕 → 山地灰
        const h = smooth(0.52, 0.82, land);
        const veg = smooth(0.62, 0.92, 1 - detail);
        r = 74 + h * 96 + (1 - veg) * 40;
        g = 118 + h * 60 + (1 - veg) * 20;
        b = 52 + h * 40;
        // 干燥带：纬度上更红
        const dry = Math.max(0, 1 - Math.abs(lat) * 1.4) * smooth(0.4, 0.75, land);
        r += dry * 55; g -= dry * 12; b -= dry * 18;
      } else {
        // 海洋：深度越深越暗
        const depth = 1 - smooth(0.30, 0.52, land);
        r = 18 + depth * 16; g = 60 + depth * 62; b = 122 + depth * 96;
      }
      const o = (y * size + x) * 4;
      img.data[o] = clamp255(r); img.data[o + 1] = clamp255(g); img.data[o + 2] = clamp255(b); img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------- 火星：红沙 + 暗斑 + 极冠 ----------
function marsSurface(size, seed) {
  const rand = mulberry32(seed);
  const noise = makeNoise(rand);
  const c = makeCanvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const lat = (y / size - 0.5) * 2;
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const n = fbm(noise, u * 3 + 1, v * 3, 5);
      const det = fbm(noise, u * 12 + 5, v * 12, 3);
      const t = n * 0.7 + det * 0.3;
      let r = 150 + t * 70, g = 78 + t * 40, b = 52 + t * 26;
      const pole = Math.abs(lat) > 0.66 ? smooth(0.66, 0.9, Math.abs(lat)) : 0;
      if (pole) { r = 235 - pole * 20; g = 238 - pole * 18; b = 244 - pole * 10; }
      const o = (y * size + x) * 4;
      img.data[o] = clamp255(r); img.data[o + 1] = clamp255(g); img.data[o + 2] = clamp255(b); img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------- 木星：水平云带 + 湍流 + 大红斑 ----------
function jupiterSurface(size, seed) {
  const rand = mulberry32(seed);
  const noise = makeNoise(rand);
  const c = makeCanvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const palette = [[0xd8b48a], [0xc9a076], [0xe6d3ae], [0xa97c52], [0xf0e2c0], [0xb98a5e]];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      // 横向压缩 → 带状；湍流让带子起伏
      const band = v * 5.2 + fbm(noise, u * 2.4, v * 2.4, 3) * 0.14;
      const bandI = band % 1;
      const idx = Math.floor(band) % palette.length;
      const next = (idx + 1) % palette.length;
      const p0 = palette[idx][0], p1 = palette[next][0];
      const wob = fbm(noise, u * 9 + 3, v * 9 + 1, 3);
      let r = ((p0 >> 16 & 255) * (1 - bandI) + (p1 >> 16 & 255) * bandI) * (0.92 + wob * 0.16);
      let g = ((p0 >> 8 & 255) * (1 - bandI) + (p1 >> 8 & 255) * bandI) * (0.92 + wob * 0.16);
      let b = ((p0 & 255) * (1 - bandI) + (p1 & 255) * bandI) * (0.92 + wob * 0.16);
      const o = (y * size + x) * 4;
      img.data[o] = clamp255(r); img.data[o + 1] = clamp255(g); img.data[o + 2] = clamp255(b); img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // 大红斑：椭圆涡旋（叠加加深 + 红色）
  const spot = ctx.createRadialGradient(size * 0.68, size * 0.5, size * 0.005, size * 0.68, size * 0.5, size * 0.09);
  spot.addColorStop(0, 'rgba(168,60,40,.9)');
  spot.addColorStop(0.75, 'rgba(150,70,48,.55)');
  spot.addColorStop(1, 'rgba(150,70,48,0)');
  ctx.save();
  ctx.translate(size * 0.68, size * 0.5);
  ctx.scale(1.6, 1);
  ctx.translate(-size * 0.68, -size * 0.5);
  ctx.fillStyle = spot;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();
  return c;
}

// ---------- 土星：柔和金色条带 ----------
function saturnSurface(size, seed) {
  const rand = mulberry32(seed);
  const noise = makeNoise(rand);
  const c = makeCanvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const band = v * 3.6 + fbm(noise, u * 2, v * 2, 3) * 0.1;
      const bandI = band % 1;
      const wob = fbm(noise, u * 8, v * 8, 3);
      let r = 220 - bandI * 26 + wob * 12;
      let g = 198 - bandI * 28 + wob * 10;
      let b = 150 - bandI * 22 + wob * 6;
      const o = (y * size + x) * 4;
      img.data[o] = clamp255(r); img.data[o + 1] = clamp255(g); img.data[o + 2] = clamp255(b); img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------- 天王星：平滑冰青 ----------
function uranusSurface(size, seed) {
  const rand = mulberry32(seed);
  const noise = makeNoise(rand);
  const c = makeCanvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const n = fbm(noise, u * 1.6 + 2, v * 1.6, 4);
      const det = fbm(noise, u * 6, v * 6, 2) * 0.15;
      const t = Math.min(1, Math.max(0, n + det));
      // 冰青色：高饱和青，抵消暖光源的"洗色"
      let r = 118 + t * 30, g = 214 + t * 16, b = 236 + t * 8;
      const o = (y * size + x) * 4;
      img.data[o] = clamp255(r); img.data[o + 1] = clamp255(g); img.data[o + 2] = clamp255(b); img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------- 海王星：深蓝 + 暗斑 ----------
function neptuneSurface(size, seed) {
  const rand = mulberry32(seed);
  const noise = makeNoise(rand);
  const c = makeCanvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const band = v * 3.4 + fbm(noise, u * 2.6, v * 2.6, 3) * 0.12;
      const wob = fbm(noise, u * 10, v * 10, 3);
      const bandI = band % 1;
      let r = 22 - bandI * 8 + wob * 8;
      let g = 64 - bandI * 14 + wob * 12;
      let b = 200 - bandI * 26 + wob * 14;
      const o = (y * size + x) * 4;
      img.data[o] = clamp255(r); img.data[o + 1] = clamp255(g); img.data[o + 2] = clamp255(b); img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // 大暗斑
  const spot = ctx.createRadialGradient(size * 0.3, size * 0.42, size * 0.005, size * 0.3, size * 0.42, size * 0.07);
  spot.addColorStop(0, 'rgba(8,16,48,.9)');
  spot.addColorStop(0.8, 'rgba(8,16,48,.4)');
  spot.addColorStop(1, 'rgba(8,16,48,0)');
  ctx.save();
  ctx.translate(size * 0.3, size * 0.42);
  ctx.scale(2, 1);
  ctx.translate(-size * 0.3, -size * 0.42);
  ctx.fillStyle = spot;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();
  return c;
}

// ---------- 云层：白色 fbm 斑点（带 alpha） ----------
export function makeCloudTexture(size = 512, seed = 99, density = 0.5) {
  const rand = mulberry32(seed);
  const noise = makeNoise(rand);
  const c = makeCanvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const n = fbm(noise, u * 3.2, v * 3.2, 5);
      const det = fbm(noise, u * 9 + 2, v * 9 + 2, 3);
      const t = n * 0.7 + det * 0.3;
      const a = smooth(density, density + 0.3, t);
      const o = (y * size + x) * 4;
      img.data[o] = 255; img.data[o + 1] = 255; img.data[o + 2] = 255;
      img.data[o + 3] = a * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = toTexture(c);
  tex.transparent = true;
  return tex;
}

// ---------- 光环纹理：径向条纹（土星卡西尼缝 / 天王星细环） ----------
export function makeRingTexture(def, w = 1024, h = 16, seed = 7) {
  const rand = mulberry32(seed);
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const isSaturn = def.id === 'saturn';
  for (let x = 0; x < w; x++) {
    const t = x / w;
    // 环密度：内侧亮、外侧渐暗，叠加颗粒
    let a = 0;
    if (isSaturn) {
      a = smooth(0.0, 0.08, t) * (1 - smooth(0.9, 1, t)) * 0.95;
      // 卡西尼缝
      a *= 1 - smooth(0.44, 0.5, t) * smooth(0.62, 0.56, t);
      // 环内细缝
      a *= 1 - smooth(0.16, 0.185, t) * smooth(0.22, 0.195, t);
      a *= 0.7 + 0.3 * fbm(noiseOf(rand), t * 24, 0.5, 3);
    } else {
      a = smooth(0.0, 0.1, t) * (1 - smooth(0.6, 1, t)) * 0.6;
      a *= 0.6 + 0.4 * fbm(noiseOf(rand), t * 18, 0.3, 2);
    }
    for (let y = 0; y < h; y++) {
      const o = (y * w + x) * 4;
      // 环略带米金色
      img.data[o] = 225; img.data[o + 1] = 205; img.data[o + 2] = 168;
      img.data[o + 3] = a * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function noiseOf(rand) { return makeNoise(rand); }

// ---------- 径向光晕（太阳 / 星点） ----------
export function makeGlowTexture(inner = 'rgba(255,214,160,1)', outer = 'rgba(255,140,50,0)') {
  const s = 256, c = makeCanvas(s, s), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.35, 'rgba(255,190,110,.55)');
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(c);
}

export function makeStarTexture() {
  const s = 32, c = makeCanvas(s, s), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.3, 'rgba(255,255,255,.8)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- 工具 ----------
function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }
