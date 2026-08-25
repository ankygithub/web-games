// ============================================================================
// weather.js —— 烟雨天气：环绕玩家的雨粒子 + 池面絮状薄雾。
//   · 雨：uRain 驱动可见度与透明度，60×40×60 盒永远裹着相机，每帧下落 + 风横向偏移；
//   · 池面雾：低矮半透明平面，fbm 絮状 alpha，uMistDensity/uMistColor 共享引用自动驱动
//     （look.js 每帧写入，夜晚/烟雨自动更浓，无需逐帧改 opacity）。
// 全部几何轻量、静态或环绕相机，不影响性能。颜色/强度一律走 U uniform。
// ============================================================================
import * as THREE from 'three';
import { WORLD } from './config.js';
import { U, GLSL_NOISE, pick } from './uniforms.js';

const RAIN_BOX = { half: 30, top: 16, bottom: -20 }; // 环绕盒：x/z ±30、y 上下
const RAIN_SPEED = 30;   // 下落速度 m/s
const RAIN_WIND = 14;    // 风横向偏移速度 m/s

/* ------------------------------------------------------------ 雨丝纹理 */
// 程序化生成：垂直细雨丝（中段亮、两端软边透明）
function makeRainTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 64, 64);
  const grad = g.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.82, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(30, 0, 4, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/* ------------------------------------------------------------ 池面薄雾 */
const MIST_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const MIST_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uMistColor;
  uniform float uMistDensity;
  uniform float uTime;
  uniform vec2 uOffset;
  uniform float uScale;
  varying vec2 vUv;
  ${GLSL_NOISE}
  void main() {
    // 絮状雾形：fbm 噪声 + 缓慢流动
    vec2 p = vUv * uScale + uOffset;
    p += vec2(uTime * 0.012, uTime * 0.008);
    float n = fbm3(p);
    float shape = smoothstep(0.34, 0.72, n);
    // 四边软边淡出 + 密度随 uMistDensity
    vec2 e = smoothstep(0.0, 0.18, vUv) * (1.0 - smoothstep(0.80, 1.0, vUv));
    float alpha = shape * e.x * e.y * 0.5 * clamp(uMistDensity, 0.0, 1.0);
    vec3 col = uMistColor * (0.85 + 0.35 * shape);
    gl_FragColor = vec4(col, alpha);
  }
`;

let _ctx = null;
let rainMesh = null;
let rainPos = null;
let rainCount = 0;

/* ------------------------------------------------------------ 模块入口 */
export function init(ctx) {
  _ctx = ctx;
  const q = ctx.quality.params;
  const cam = ctx.camera;

  // ---- 雨粒子（Points，短线段纹理；数量 = 2000 × particleMul）----
  rainCount = Math.max(1, Math.round(2000 * (q.particleMul || 1)));
  rainPos = new Float32Array(rainCount * 3);
  for (let i = 0; i < rainCount; i++) {
    rainPos[i * 3] = (Math.random() * 2 - 1) * RAIN_BOX.half;
    rainPos[i * 3 + 1] = RAIN_BOX.bottom + Math.random() * (RAIN_BOX.top - RAIN_BOX.bottom);
    rainPos[i * 3 + 2] = (Math.random() * 2 - 1) * RAIN_BOX.half;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.PointsMaterial({
    map: makeRainTexture(),
    color: 0x9fb4c4,
    size: ctx.quality.key === 'low' ? 0.16 : 0.2,   // 雨丝长度随画质
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  rainMesh = new THREE.Points(rainGeo, rainMat);
  rainMesh.frustumCulled = false;
  rainMesh.visible = false;
  rainMesh.position.set(cam.position.x, cam.position.y, cam.position.z);
  ctx.scene.add(rainMesh);

  // ---- 池面薄雾（2~3 片低矮半透明平面，y ≈ waterLevel + 0.4）----
  const mistDefs = [
    { x: 0, z: WORLD.pool.z, sx: 92, sz: 134, off: [3.1, 7.7], sc: 7 },
    { x: -16, z: 12, sx: 70, sz: 92, off: [11.3, 2.9], sc: 9 },
    { x: 18, z: -14, sx: 70, sz: 92, off: [5.7, 13.1], sc: 9 },
  ];
  const mistGeo = new THREE.PlaneGeometry(1, 1);
  for (const d of mistDefs) {
    const mat = new THREE.ShaderMaterial({
      uniforms: Object.assign(pick('fog', 'time'), {
        uOffset: { value: new THREE.Vector2(d.off[0], d.off[1]) },
        uScale: { value: d.sc },
      }),
      vertexShader: MIST_VERT,
      fragmentShader: MIST_FRAG,
      transparent: true,
      depthWrite: false,
    });
    const m = new THREE.Mesh(mistGeo, mat);
    m.position.set(d.x, WORLD.waterLevel + 0.4, d.z);
    m.rotation.x = -Math.PI / 2;   // 平铺
    m.scale.set(d.sx, d.sz, 1);
    m.renderOrder = 6;             // 雾画在水面之上
    m.frustumCulled = false;
    ctx.scene.add(m);
  }
}

export function update(dt) {
  // ---- 雨：uRain 驱动可见 + 下落 + 风偏移，环绕相机 ----
  const rain = U.uRain.value;
  if (rainMesh) {
    rainMesh.visible = rain > 0.01;
    rainMesh.material.opacity = rain * 0.85;
    if (rainMesh.visible) {
      const cam = _ctx.camera;
      rainMesh.position.set(cam.position.x, cam.position.y, cam.position.z);
      const w = U.uWindDir.value;
      for (let i = 0; i < rainCount; i++) {
        rainPos[i * 3] += w.x * RAIN_WIND * dt;      // 风横向偏移
        rainPos[i * 3 + 2] += w.y * RAIN_WIND * dt;
        rainPos[i * 3 + 1] -= RAIN_SPEED * dt;       // 下落
        if (rainPos[i * 3 + 1] < RAIN_BOX.bottom) {  // 落到底 → 回顶并随机横向
          rainPos[i * 3 + 1] = RAIN_BOX.top;
          rainPos[i * 3] = (Math.random() * 2 - 1) * RAIN_BOX.half;
          rainPos[i * 3 + 2] = (Math.random() * 2 - 1) * RAIN_BOX.half;
        }
      }
      rainMesh.geometry.attributes.position.needsUpdate = true;
    }
  }
  // 池面雾：uMistDensity/uMistColor 为共享 uniform 引用，由 look 每帧写入自动淡入淡出
}
