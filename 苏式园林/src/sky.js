// ============================================================================
// sky.js —— 天空穹顶 + 日月辉光 + 夜星辰 + 程序化飘云。
// 全部颜色/强度引用共享 uniform（uSkyTop/uSkyHorizon/uSkyHaze/uSunDir/uSunColor/
// uSunIntensity/uSunGlow/uStars/uFogColor…），随四时×昼夜×天气自动联动（look.js 每帧写入）。
// 云片为高空半透明平面，fbm 遮罩做云形，随 uCloudWind 缓慢漂移（本模块是云的唯一实现者，
// 负责每帧推进 uCloudWind，供地面云影等其余消费方复用）。
// ============================================================================
import * as THREE from 'three';
import { U, GLSL_NOISE, pick } from './uniforms.js';

// 云片数量按画质档（对应 config.cloudSteps：ultra 54 → 14 片 … low 18 → 6 片）
const CLOUD_COUNT = { low: 6, medium: 9, high: 11, ultra: 14 };

// 回绕工具：把 v 限到 [a,b] 区间循环
function wrap(v, a, b) {
  const s = b - a;
  return a + ((((v - a) % s) + s) % s);
}

/* ------------------------------------------------------------ 天空穹顶 */
const SKY_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSkyHaze;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uFogColor;
  uniform vec3 uCamPos;
  uniform float uSunIntensity;
  uniform float uSunGlow;
  uniform float uStars;
  uniform float uTime;
  varying vec3 vWorldPos;
  ${GLSL_NOISE}
  void main() {
    vec3 rd = normalize(vWorldPos - uCamPos);
    float h = rd.y;
    vec3 sd = normalize(uSunDir);
    float d = max(dot(rd, sd), 0.0);
    // uStars 兼作"夜色"信号（夜=1 昼=0，昏=0.15）
    float night = clamp(uStars, 0.0, 1.0);
    float day = 1.0 - night;

    // ---- 1. 瑞利-米氏近似基底：天顶偏蓝紫 → 地平线暖白 ----
    vec3 col = mix(uSkyHorizon, uSkyTop, pow(clamp(h, 0.0, 1.0), 0.4));
    // 天顶偏蓝紫（瑞利散射的微紫倾向，随季节 skyTop 相对增强）
    col = mix(col, col * vec3(1.05, 0.90, 1.16), pow(clamp(h, 0.0, 1.0), 0.4) * 0.30);

    // 地平线暖白，随太阳方位（米氏前向散射：朝太阳的地平更暖更亮）
    vec3 rdXZ = vec3(rd.x, 0.0, rd.z);
    vec3 sdXZ = vec3(sd.x, 0.0, sd.z);
    float az = dot(rdXZ, sdXZ) / (length(rdXZ) * length(sdXZ) + 1e-5);
    float azSide = clamp(az * 0.5 + 0.5, 0.0, 1.0);   // 朝向太阳方位 → 1
    float hz = pow(clamp(1.0 - h, 0.0, 1.0), 2.2);    // 地平线窄带权重
    col += uSunColor * (0.05 + 0.10 * uSunGlow) * hz * (0.35 + 0.65 * azSide) * day;

    // ---- 2. 晨昏红霞：太阳贴近地平线（uSunDir.y 小）时叠暖橙 ----
    float lowSun = smoothstep(0.30, 0.02, sd.y);
    col += uSunColor * lowSun * (0.30 + 0.60 * uSunGlow) * hz * (0.30 + 0.70 * azSide);

    // ---- 3. 天底微暗（地平线下略微沉暗） ----
    col *= 1.0 - smoothstep(-0.6, -0.03, h) * 0.16;

    // 地平线下自然沉入远雾（保留）
    col = mix(col, uSkyHaze, smoothstep(0.0, -0.22, h));
    col = mix(col, uFogColor, smoothstep(-0.10, -0.5, h));

    // ---- 4. 太阳/月亮：大范围米氏光晕 + 柔和辉光 + 盘心 ----
    vec3 sunc = uSunColor * uSunIntensity;
    col += sunc * pow(d, 3.0) * (0.08 + 0.32 * uSunGlow);                                     // 大范围大气光晕
    col += sunc * (pow(d, 12.0) * 0.65 + pow(d, 80.0) * 0.45) * (0.22 + 0.70 * uSunGlow);     // 柔和辉光（指数调低 → 更柔更大）
    col += sunc * pow(d, 5.0) * night * 0.42;                                                 // 夜间月亮冷白光晕（uStars 判夜）
    col += sunc * pow(d, 700.0) * 2.0;                                                        // 日/月盘锐利盘心

    // ---- 5. 星辰（仅夜间 uStars>0，天顶为主、微闪、避开日月）----
    vec3 gp = floor(rd * 130.0);
    float s1 = hash12(gp.xy);
    float s2 = hash12(gp.yz);
    float st = min(s1, s2);
    float tw = 0.6 + 0.4 * sin(uTime * 1.8 + st * 137.0);   // 微闪
    float star = step(0.988, st) * tw;
    float starMask = uStars * smoothstep(0.05, 0.20, h) * (1.0 - smoothstep(0.985, 0.998, d));
    col += vec3(0.68, 0.76, 1.0) * star * starMask * 1.7;

    gl_FragColor = vec4(col, 1.0);
  }
`;

/* ------------------------------------------------------------ 云片 */
const CLOUD_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CLOUD_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSkyHaze;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uCamPos;
  uniform float uSunIntensity;
  uniform float uCloudCover;
  uniform float uTime;
  uniform vec2 uCloudWind;
  uniform float uSeed;
  uniform float uScale;
  uniform float uAlpha;
  uniform float uFade;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  ${GLSL_NOISE}
  float fbm2(vec2 p){
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 2; i++) { v += a * vnoise(p); p = p * 2.03 + 17.0; a *= 0.5; }
    return v;
  }
  void main() {
    // fbm 云形 + 高频侵蚀（更强的侵蚀 → 边缘柔化、云絮感），采样随 uCloudWind 漂移
    vec2 p = vUv * uScale + vec2(uSeed, uSeed * 1.71);
    p += uCloudWind * 42.0;
    float n = fbm3(p);
    float erode = fbm2(p * 3.3 + 47.7);
    float shape = smoothstep(0.40, 0.80, n);
    shape *= smoothstep(0.42, 0.92, erode);
    shape = clamp(shape, 0.0, 1.0);
    // 密度：受 uCloudCover 整体缩放 + 远近分层（远云更淡）
    float alpha = shape * uAlpha * (0.30 + 0.85 * uCloudCover);
    alpha *= 1.0 - uFade * 0.55;

    // 体积感着色：顶亮底暗 + 太阳高度 + 云心厚亮；远云更趋雾色（空气透视）
    vec3 col = mix(uSkyHorizon, uSkyHaze, 0.42 + uFade * 0.45);
    vec3 rd = normalize(vWorldPos - uCamPos);
    float viewTilt = clamp(rd.y * 2.0, 0.0, 1.0);     // 仰视角度：越高=云顶越亮，越平=云底越暗
    float sunH = clamp(uSunDir.y * 1.4, 0.0, 1.0);    // 太阳越高云整体越亮
    float shade = (0.52 + 0.55 * viewTilt) * (0.62 + 0.38 * sunH) * (0.72 + 0.40 * shape);
    shade *= 0.86 + 0.24 * erode;                     // 侵蚀噪声做细碎明暗（体积感）
    col *= shade;
    // 朝向太阳的受光泛白
    col += uSunColor * uSunIntensity * 0.05 * shape * (0.35 + 0.65 * sunH);

    gl_FragColor = vec4(col, alpha);
  }
`;

let cloudGroup = null;
let cam = null;
const cloudOff = new THREE.Vector2();

/* ------------------------------------------------------------ 模块入口 */
export function init(ctx) {
  cam = ctx.camera;

  // 天空穹顶：大球体 BackSide，最先渲染、不写深度
  const skyMat = new THREE.ShaderMaterial({
    uniforms: Object.assign(pick('sky', 'time', 'fog')),
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), skyMat);
  skyMesh.renderOrder = -1;          // 先于一切渲染，让地形/建筑/云盖在其上
  skyMesh.frustumCulled = false;
  skyMesh.matrixAutoUpdate = false;
  skyMesh.updateMatrix();
  ctx.scene.add(skyMesh);

  // 程序化云片：高空半透明平面（数量按画质档）
  const count = CLOUD_COUNT[ctx.quality && ctx.quality.key] || 9;
  const planeGeo = new THREE.PlaneGeometry(1, 1);
  cloudGroup = new THREE.Group();
  cloudGroup.frustumCulled = false;
  for (let i = 0; i < count; i++) {
    const r = 420 + Math.random() * 480;              // 环绕相机半径 420~900
    const a = Math.random() * Math.PI * 2;
    const fade = (r - 420) / 480;                     // 远近分层：0=近 1=远
    const nearness = 1.0 - fade;
    const mat = new THREE.ShaderMaterial({
      uniforms: Object.assign(pick('cloud', ['uSkyHorizon', 'uSkyHaze', 'uSunDir', 'uSunColor', 'uSunIntensity', 'uCamPos']), {
        uSeed: { value: Math.random() * 100 },
        uScale: { value: 5.0 + Math.random() * 6.0 },   // 尺度随机范围调大，云形更丰富
        uAlpha: { value: 0.26 + nearness * 0.30 },      // 近云实、远云淡
        uFade: { value: fade },                         // 空气透视/远淡系数
      }),
      vertexShader: CLOUD_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: true,
      depthWrite: false,
    });
    const m = new THREE.Mesh(planeGeo, mat);
    m.position.set(Math.cos(a) * r, 150 + Math.random() * 150, Math.sin(a) * r);
    m.rotation.x = -Math.PI / 2;      // 平铺朝上
    m.scale.set(260 + Math.random() * 380, 260 + Math.random() * 380, 1);  // 尺寸范围调大
    cloudGroup.add(m);
  }
  ctx.scene.add(cloudGroup);
}

export function update(dt) {
  if (!cloudGroup) return;
  // 推进全局云风偏移（sky 是云的唯一实现者 → 写一处处处读到）
  const w = U.uWindDir.value;
  const k = 0.0048;                  // uCloudWind 每秒增量（云形 fbm 采样缓漂）
  cloudOff.x = wrap(cloudOff.x + w.x * k * dt, -240, 240);
  cloudOff.y = wrap(cloudOff.y + w.y * k * dt, -240, 240);
  U.uCloudWind.value.copy(cloudOff);
  // 云片整体环绕相机 + 缓慢漂移（回绕保证任何位置头顶都有云）
  cloudGroup.position.x = cam.position.x + cloudOff.x;
  cloudGroup.position.z = cam.position.z + cloudOff.y;
}
