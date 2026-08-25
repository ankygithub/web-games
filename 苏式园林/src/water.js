// ============================================================================
// water.js —— 主池水面：椭圆平面（略大于 pool 椭圆），自转 uv + 三层程序化波。
// 片元着色器：三层波（大波=世界空间低频行进波 / 中涟漪=原有三频噪声 / 细节细碎=高频
// 小波，有限差分 + 大波解析斜率合成法线）+ 菲涅尔反射（视角越平反射越强，天空色取
// uSkyHorizon 与 uMistColor 混合，雨时噪声打碎反射并压暗）+ 波光粼粼太阳/月亮高光
// （高频噪声调制，整块光斑碎成小亮点，uWaterGloss 控锐度）+ 远处天光反射带 +
// 深处 uWaterDeep / 浅处 uWaterColor + 岸边湿痕 + 夜灯笼暖色反光。
// 透明度 ~0.82 让池底（terrain）可见。颜色全部引用共享 uniform，随昼夜/天气变色。
// ============================================================================
import * as THREE from 'three';
import { WORLD } from './config.js';
import { U, GLSL_NOISE, pick } from './uniforms.js';

const POOL = WORLD.pool;
const WATER_Y = WORLD.waterLevel; // 0.0

/* ------------------------------------------------------------ 水面着色器 */
const WATER_VERT = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main(){
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    // 自转 uv：随时间缓转，让涟漪图案慢慢打旋
    float a = uTime * 0.04;
    float c = cos(a), s = sin(a);
    vUv = mat2(c, -s, s, c) * vUv;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uWaterColor;
  uniform vec3 uWaterDeep;
  uniform float uWaterGloss;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunIntensity;
  uniform vec3 uSkyHorizon;
  uniform vec3 uMistColor;
  uniform float uMistDensity;
  uniform vec3 uCamPos;
  uniform float uLantern;
  uniform vec3 uLanternColor;
  uniform float uRain;
  uniform float opacity;

  varying vec2 vUv;
  varying vec3 vWorldPos;

  ${GLSL_NOISE}

  // 池椭圆常量（与 config 的 WORLD.pool 保持一致，用于岸边湿痕计算）
  const vec2 POOL_C = vec2(${POOL.x.toFixed(2)}, ${POOL.z.toFixed(2)});
  const vec2 POOL_R = vec2(${POOL.rx.toFixed(2)}, ${POOL.rz.toFixed(2)});
  // uv→世界 尺度（CircleGeometry 半径 1，网格缩放 rx*1.08 / rz*1.08，uv 满 [0,1]）
  // 用于把大波的世界空间斜率换算成与 uv 有限差分同尺度的法线分量
  const float KX = 2.0 * ${(POOL.rx * 1.08).toFixed(2)};
  const float KZ = 2.0 * ${(POOL.rz * 1.08).toFixed(2)};

  // —— 三层波 ——
  // 中涟漪：原有三频噪声叠加，随 uTime 流动，uRain 时加强
  float midRipple(vec2 uv, float t){
    float n1 = vnoise(uv * 14.0 + vec2(t * 0.7, t * 0.5));
    float n2 = vnoise(uv * 26.0 - vec2(t * 1.1, t * 0.8) + 17.0);
    float n3 = vnoise(uv * 5.0 + vec2(t * 0.3, -t * 0.4) + 31.0);
    return n1 * 0.5 + n2 * 0.3 + n3 * 0.2;
  }
  // 细节细碎：高频小波（波长≈0.8~1.3m），让表面更"碎"、高光闪烁
  float detailRipple(vec2 uv, float t){
    float d1 = vnoise(uv * 44.0 + vec2(t * 1.5, -t * 1.3) + 71.0);
    float d2 = vnoise(uv * 66.0 - vec2(t * 2.2, t * 1.8) + 97.0);
    return d1 * 0.6 + d2 * 0.4;
  }
  // 大波：世界空间低频行进波（波长≈8m），随 uTime 缓慢行进；返回世界空间斜率 dh/d(xz)（米制）
  vec2 bigWaveGrad(vec2 wp, float t){
    float w1 = wp.x * 0.8 + wp.z * 0.35 - t * 0.45;
    float w2 = wp.x * -0.45 + wp.z * 0.62 + t * 0.32 + 2.0;
    return 0.18 * vec2(
      0.62 * 0.8 * cos(w1) + 0.38 * -0.45 * cos(w2),
      0.62 * 0.35 * cos(w1) + 0.38 * 0.62 * cos(w2)
    );
  }

  void main(){
    float t = uTime;
    float e = 0.12;
    // 法线换算系数：与下方有限差分 (hL-hR)*2.2 在 /2e 同尺度
    const float NORM_K = 2.2 * 2.0 * 0.12;

    // —— 中涟漪 + 细节细碎：uv 空间有限差分求法线（fbm 微扰细节强弱，高光不"一块块"）——
    float rainAmp = 0.5 + uRain * 1.8;
    float micro = 0.6 + 0.8 * fbm3(vUv * 6.0 + 13.0);
    float detAmp = (0.10 + uRain * 0.35) * micro;
    float hC = midRipple(vUv, t) * rainAmp + detailRipple(vUv, t) * detAmp;
    float hL = midRipple(vUv + vec2(e, 0.0), t) * rainAmp + detailRipple(vUv + vec2(e, 0.0), t) * detAmp;
    float hR = midRipple(vUv - vec2(e, 0.0), t) * rainAmp + detailRipple(vUv - vec2(e, 0.0), t) * detAmp;
    float hU = midRipple(vUv + vec2(0.0, e), t) * rainAmp + detailRipple(vUv + vec2(0.0, e), t) * detAmp;
    float hD = midRipple(vUv - vec2(0.0, e), t) * rainAmp + detailRipple(vUv - vec2(0.0, e), t) * detAmp;
    vec3 n = vec3((hL - hR) * 2.2, 1.0, (hU - hD) * 2.2);
    // 大波：解析斜率（世界米制）换算到 uv 法线尺度叠进法线 → 波-涟漪-细碎三层
    vec2 bG = bigWaveGrad(vWorldPos.xz, t);
    n.x += NORM_K * bG.x * KX;
    // z：uv.y 增大时 world.z 减小（旋转 -90° 平铺），故取负，与有限差分 z 分量方向一致
    n.z += -NORM_K * bG.y * KZ;
    n = normalize(n);

    vec3 rd = normalize(vWorldPos - uCamPos);
    // 菲涅尔：视角越平（rd.y 越小）反射越强
    float f = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 5.0);

    // 岸边湿痕：到池椭圆边缘的归一化距离，靠岸一圈叠加深色 + 反射增强
    // 椭圆内 r<1，池缘 r≈1，水面外伸（r>1）渐隐；smoothstep 均匀过渡 + 轻微噪声破开硬缘
    vec2 dP = vWorldPos.xz - POOL_C;
    float ell = length(dP / POOL_R);
    float wet = smoothstep(0.90, 0.97, ell);
    wet *= 1.0 - smoothstep(1.0, 1.06, ell);
    wet *= 0.8 + 0.2 * vnoise(vWorldPos.xz * 0.6);

    // 天空反射色：uSkyHorizon 与 uMistColor 混合（rd.y 低→反射更强、更贴地平线）
    // 减少近白 uMistColor 权重，让反射更贴天空蓝，避免水面过曝成白
    vec3 skyRefl = mix(uSkyHorizon, uMistColor, smoothstep(0.3, 0.95, rd.y) * 0.6);
    // 雨时反射破碎：噪声调制明暗（碎） + 整体压暗（reflAmt）
    float rainBrk = 0.35 + 0.65 * vnoise(vUv * 18.0 + vec2(t * 0.9, -t * 0.7) + 11.0);
    float reflAmt = mix(1.0, 0.5, uRain);
    skyRefl *= mix(1.0, rainBrk, uRain);

    // 深处 uWaterDeep / 浅处 uWaterColor；岸边水浅见底，颜色向深色靠拢
    vec3 wcol = mix(uWaterDeep, uWaterColor, 0.55 + 0.45 * vnoise(vUv * 4.0 + 5.0));
    wcol = mix(wcol, uWaterDeep, wet * 0.45);
    // 岸边湿区反射更明显（反射占比降至 0.35：让水自身青蓝色主导，不再过曝成白）
    float refMix = clamp(f, 0.0, 1.0) * 0.35 + wet * 0.22;
    vec3 col = mix(wcol, skyRefl, clamp(refMix * reflAmt, 0.0, 0.95));

    // 太阳/月亮高光（锐度由 uWaterGloss 控制；岸边湿区更亮更锐）
    vec3 refl = reflect(rd, n);
    float gloss = uWaterGloss + wet * 0.6;
    float spec = pow(max(dot(refl, normalize(uSunDir)), 0.0), 22.0 + gloss * 90.0);
    // 波光粼粼：高频噪声调制高光，整块光斑碎成无数小亮点
    float glint = 0.5 + 0.8 * vnoise(vUv * 70.0 + vec2(t * 2.2, t * 1.7) + 41.0);
    float glint2 = 0.5 + 0.5 * vnoise(vUv * 30.0 - vec2(t * 1.2, t * 1.6) + 23.0);
    spec *= glint * glint2;
    col += uSunColor * uSunIntensity * spec * (0.18 + gloss * 0.5);

    // 远处天光反射带：1~2 道柔和亮带（随波游动），打破水面单调；雨时被打散
    vec2 bandDir = normalize(vec2(0.55, 0.8));
    float band = 0.5 + 0.5 * sin(dot(vWorldPos.xz, bandDir) * 0.30 + t * 0.12);
    band = band * band;
    band *= mix(1.0, 0.35 + 0.65 * vnoise(vWorldPos.xz * 0.7 + t * 0.5), uRain);
    col += uSkyHorizon * band * (0.03 + gloss * 0.04) * (1.0 - wet * 0.5);

    // 夜灯笼暖色反光
    float lamp = pow(max(dot(refl, vec3(0.0, 1.0, 0.0)), 0.0), 8.0);
    col += uLanternColor * uLantern * lamp * 0.4;

    // 水面薄雾（融入环境）
    float dist = distance(uCamPos, vWorldPos);
    col = mix(col, uMistColor, clamp(uMistDensity * (1.0 - exp(-dist * 0.008)), 0.0, 0.55));

    // 防止水面过曝成白：Reinhard 软压缩 + 微偏蓝，让水呈青蓝、与草地绿分离
    col = col / (col + vec3(0.55));
    col = clamp(col + vec3(0.0, 0.01, 0.05), 0.0, 1.0);

    gl_FragColor = vec4(col, opacity);
  }
`;

/* ------------------------------------------------------------ 模块入口 */
export function init(ctx) {
  // 水面细分按画质 waterRes 取值（cap 512，避免过细）
  const seg = Math.min(Math.max(Math.round(ctx.quality.params.waterRes || 256), 96), 512);
  const geo = new THREE.CircleGeometry(1, seg);

  const uniforms = Object.assign(pick('water'), {
    uSkyHorizon: U.uSkyHorizon,
    uMistColor: U.uMistColor,
    uMistDensity: U.uMistDensity,
    opacity: { value: 0.94 }, // 更不透明，池底青蓝几乎不透、水色主体显现（原 0.9）
  });
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    transparent: true,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  // 椭圆平面：x 半径 rx*1.08、z 半径 rz*1.08（先旋转 -90° 平铺，再非均匀缩放）
  mesh.rotation.x = -Math.PI / 2;
  mesh.scale.set(POOL.rx * 1.08, POOL.rz * 1.08, 1);
  mesh.position.y = WATER_Y;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  ctx.scene.add(mesh);
}

// 无额外逻辑（uTime 全局更新）
export function update() {}
