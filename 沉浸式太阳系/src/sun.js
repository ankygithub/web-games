// 太阳：程序化表面 + 光晕 + 呼吸律动（全场景唯一光源）

import * as THREE from 'three';
import { fbm, makeGlowTexture, makeNoise, mulberry32 } from './surfaces.js';
import { SUN } from './config.js';

export function createSun(scene) {
  const group = new THREE.Group();
  const R = SUN.radius;

  // ---- 核心表面（程序化米粒组织 + 黑子） ----
  const tex = makeSunTexture();
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(R * 0.94, 64, 48),
    new THREE.MeshBasicMaterial({ map: tex })
  );
  group.add(core);

  // ---- 内层炽白光晕 ----
  const inner = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeGlowTexture('rgba(255,244,214,1)', 'rgba(255,190,110,0)'),
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  }));
  inner.scale.setScalar(R * 1.6);
  group.add(inner);

  // ---- 外层日冕 ----
  const corona = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeGlowTexture('rgba(255,214,160,.85)', 'rgba(255,120,40,0)'),
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  }));
  corona.scale.setScalar(R * 2.8);
  group.add(corona);

  // ---- 太阳点光源（辅助，主光照用 DirectionalLight 由 main 创建） ----
  const pl = new THREE.PointLight(0xffd9a0, 1.6, 0, 2);
  pl.position.set(0, 0, 0);
  group.add(pl);

  scene.add(group);

  return {
    group,
    update(t) {
      core.rotation.y = t * 0.03;
      const pulse = 1 + Math.sin(t * 0.5) * 0.04;
      corona.scale.setScalar(R * 2.8 * pulse);
      inner.scale.setScalar(R * 1.6 * (1 + Math.sin(t * 1.1) * 0.03));
    },
  };
}

// 太阳表面：亮黄橙 fbm + 亮粒 + 黑子
function makeSunTexture() {
  const size = 256;
  const rand = mulberry32(7);
  const noise = makeNoise(rand);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const n = fbm(noise, u * 6, v * 6, 4);
      const gran = fbm(noise, u * 26 + 4, v * 26 + 4, 2);
      const t = n * 0.82 + gran * 0.18;
      // 色温渐变：中心亮白、边缘暖橙
      const r = 255;
      const g = 205 + t * 42;
      const b = 130 + t * 90;
      const o = (y * size + x) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // 黑子
  for (let i = 0; i < 7; i++) {
    const cx = rand() * size, cy = rand() * size;
    const r = 6 + rand() * 14;
    const g2 = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
    g2.addColorStop(0, 'rgba(120,50,10,.85)');
    g2.addColorStop(1, 'rgba(120,50,10,0)');
    ctx.fillStyle = g2;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
