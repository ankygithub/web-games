// 星空 / 银河带 / 星尘粒子（最佳实践 3.3 相机环绕粒子：星空跟随相机，永无尽头）

import * as THREE from 'three';
import { mulberry32 } from './surfaces.js';
import { SCENE } from './config.js';

// 星空：球壳上的点 + 银河带（倾斜圆盘）
export function createSky(scene, camera, q) {
  const rand = mulberry32(20260824);

  // ---- 星点数据 ----
  const far = q.farStars, bandCount = Math.floor(far * 0.45);
  const pos = new Float32Array(far * 3);
  const col = new Float32Array(far * 3);
  const siz = new Float32Array(far);
  const pha = new Float32Array(far);
  const R = SCENE.starRadius;
  const warm = new THREE.Color(0xffd9a8), cool = new THREE.Color(0xaac8ff), white = new THREE.Color(0xffffff);
  const tmp = new THREE.Color();

  for (let i = 0; i < far; i++) {
    // 银河带内：圆盘分布（倾斜），其余：均匀球面
    if (i < bandCount) {
      const r = Math.pow(rand(), 0.5) * R * 0.92;
      const a = rand() * Math.PI * 2;
      const y = (rand() - 0.5) * R * 0.10;
      pos[i * 3] = r * Math.cos(a);
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = r * Math.sin(a);
    } else {
      const z = rand() * 2 - 1;
      const a = rand() * Math.PI * 2;
      const rr = Math.sqrt(1 - z * z);
      pos[i * 3] = rr * Math.cos(a) * R;
      pos[i * 3 + 1] = z * R;
      pos[i * 3 + 2] = rr * Math.sin(a) * R;
    }
    const t = rand();
    tmp.copy(t < 0.55 ? white : t < 0.8 ? warm : cool);
    const dim = 0.55 + rand() * 0.45;
    col[i * 3] = tmp.r * dim; col[i * 3 + 1] = tmp.g * dim; col[i * 3 + 2] = tmp.b * dim;
    siz[i] = 0.6 + Math.pow(rand(), 2.2) * 2.4;
    pha[i] = rand();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(pha, 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPixelRatio: { value: 1 } },
    vertexShader: `
      attribute float aSize; attribute vec3 aColor; attribute float aPhase;
      uniform float uTime; uniform float uPixelRatio;
      varying vec3 vColor; varying float vTw;
      void main() {
        vColor = aColor;
        vTw = 0.72 + 0.28 * sin(uTime * (0.3 + aPhase * 0.9) + aPhase * 6.2831);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPixelRatio * (900.0 / -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      varying vec3 vColor; varying float vTw;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.02, d);
        gl_FragColor = vec4(vColor * vTw, a);
      }
    `,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });

  const stars = new THREE.Points(geo, mat);
  stars.frustumCulled = false;
  scene.add(stars);

  // ---- 星尘粒子（近距离，缓慢漂移） ----
  const dustN = q.dust;
  const dpos = new Float32Array(dustN * 3);
  for (let i = 0; i < dustN; i++) {
    const z = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const rr = Math.sqrt(1 - z * z);
    const r = 180 + rand() * 260;
    dpos[i * 3] = rr * Math.cos(a) * r;
    dpos[i * 3 + 1] = z * r;
    dpos[i * 3 + 2] = rr * Math.sin(a) * r;
  }
  const dgeo = new THREE.BufferGeometry();
  dgeo.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
  const dmat = new THREE.PointsMaterial({
    color: 0x9fc4e8, size: 2.4, map: starDot(), transparent: true,
    opacity: 0.14, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
  });
  const dust = new THREE.Points(dgeo, dmat);
  dust.frustumCulled = false;
  scene.add(dust);

  return {
    update(t) {
      mat.uniforms.uTime.value = t;
      // 星空跟随相机（无视差）；尘埃缓慢旋转（有视差）
      stars.position.copy(camera.position);
    },
  };
}

function starDot() {
  const s = 16, c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
