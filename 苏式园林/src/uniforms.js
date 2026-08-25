// ============================================================================
// 共享 Uniform（单一状态源）+ 公共 GLSL 片段。
// 所有材质引用同一批 uniform 实例：灯光/天空/雾/水面/植物/后处理/音频 写一处处处读到。
// ============================================================================
import * as THREE from 'three';

const c = (hex) => ({ value: new THREE.Color(hex) });
const f = (v) => ({ value: v });

export const U = {
  // 时间与相机
  uTime: f(0),
  uCamPos: { value: new THREE.Vector3(0, 8, 70) },

  // 风（植物/水面/粒子共用）
  uWindDir: { value: new THREE.Vector2(0.7, 0.6) },
  uWindStrength: f(0.6),
  uWindSpeed: f(1.0),

  // 太阳 / 天空 / 环境光（"sun" 在夜间退化为月亮）
  uSunDir: { value: new THREE.Vector3(0.35, 0.72, -0.4).normalize() },
  uSunColor: c('#fff0d0'),
  uSunIntensity: f(1.6),
  uSkyTop: c('#4f8cc6'),
  uSkyHorizon: c('#d6e6f0'),
  uSkyHaze: c('#e2eaf0'),
  uSunGlow: f(1.0),
  uStars: f(0.0),
  uAmbSky: c('#a8c4e0'),
  uAmbGround: c('#5a744a'),

  // 灯笼光（夜）
  uLantern: f(0.0),
  uLanternColor: c('#ffb56e'),

  // 雾（后处理消费）
  uFogColor: c('#dbe6ea'),
  uFogDensity: f(0.6),
  uFogHeight: f(28.0),
  uMistColor: c('#eef4f2'),
  uMistDensity: f(0.2),
  uMistScale: f(0.05),

  // 天气
  uRain: f(0.0),
  uWet: f(0.0),

  // 后处理
  uExposure: f(1.0),
  uSaturation: f(1.0),
  uBloomK: f(1.0),
  uGrain: f(0.5),
  uVignette: f(0.15),

  // 水面
  uWaterColor: c('#4a7a66'),
  uWaterDeep: c('#2f5a52'),
  uWaterGloss: f(0.7),
  uWaterRes: f(512),

  // 植被调色板（四时驱动）
  uLawnA: c('#6faf4f'),
  uLawnB: c('#4f8f38'),
  uLawnTip: c('#b7d96a'),
  uEarth: c('#6b5230'),
  uPath: c('#c2b18e'),
  uStone: c('#8d9478'),
  uLeaf: c('#4f9a3e'),
  uLeafBright: c('#8fc450'),
  uWillow: c('#6fae46'),
  uBamboo: c('#3f7a30'),
  uPine: c('#335c2a'),
  uTrunk: c('#7a5f3d'),
  uFlowerBloom: f(0.8),
  uPeach: c('#e8e0d6'),
  uLotus: c('#f3a8c8'),
  uOsmanthus: c('#d8d3b8'),
  uPlum: c('#e5e0da'),

  // 云（离屏天空通道 + 地面云影）
  uCloudWind: { value: new THREE.Vector2() },
  uCloudCover: f(0.4),
  uCloudShadow: f(0.6),
  uCloudScale: f(0.0016),
};

/* ------------------------------------------------------------- 公共 GLSL */

export const GLSL_NOISE = /* glsl */ `
  float vnoise(vec2 p){
    vec2 i = floor(p), f = fract(p);
    float a = dot(i, vec2(127.1, 311.7));
    float b = dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7));
    float c = dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7));
    float d = dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7));
    vec2 u = f * f * (3.0 - 2.0 * f);
    float n = mix(mix(fract(sin(a) * 43758.5453), fract(sin(b) * 43758.5453), u.x),
                  mix(fract(sin(c) * 43758.5453), fract(sin(d) * 43758.5453), u.x), u.y);
    return n;
  }
  float fbm3(vec2 p){
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 3; i++) { v += a * vnoise(p); p = p * 2.03 + 17.0; a *= 0.5; }
    return v;
  }
  float hash12(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
`;

export const GLSL_WIND = /* glsl */ `
  uniform float uTime;
  uniform vec2 uWindDir;
  uniform float uWindStrength;
  uniform float uWindSpeed;

  float windWave(vec2 wp, float t){
    float phase = dot(wp, uWindDir) * 0.14 - t * uWindSpeed * 1.1;
    float gust = fbm3(wp * 0.012 - uWindDir * t * uWindSpeed * 0.4);
    float band = smoothstep(0.3, 0.85, gust);
    float w = sin(phase) * 0.6 + sin(phase * 2.13 + 1.7) * 0.22 + sin(phase * 0.47 - 0.9) * 0.42;
    return w * (0.34 + 1.0 * band);
  }
  vec2 windBend(vec2 wp, float t){
    return uWindDir * windWave(wp, t) * uWindStrength;
  }
`;

export const GLSL_LIGHT = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunIntensity;
  uniform vec3 uAmbSky;
  uniform vec3 uAmbGround;
  uniform float uLantern;
  uniform vec3 uLanternColor;
  uniform float uWet;

  vec3 hemiAmbient(vec3 n){
    return mix(uAmbGround, uAmbSky, clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
  }
  float wrapDiffuse(vec3 n, vec3 l, float w){
    return clamp((dot(n, l) + w) / (1.0 + w), 0.0, 1.0);
  }
  vec3 sunShade(vec3 n, vec3 base, float wrap){
    vec3 l = normalize(uSunDir);
    float d = wrapDiffuse(n, l, wrap);
    vec3 col = base * (uAmbSky * 0.5 + uAmbGround * 0.5) * 0.55
             + base * uSunColor * uSunIntensity * d;
    // 灯笼暖光叠加（夜）
    col += base * uLanternColor * uLantern * 0.35;
    return col;
  }
`;

export const GLSL_FOG = /* glsl */ `
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uFogHeight;
  uniform vec3 uMistColor;
  uniform float uMistDensity;

  vec3 applyFog(vec3 col, vec3 ro, vec3 rd, float dist, float y){
    float hFog = uFogDensity * (1.0 - exp(-max(y - ro.y, 0.0) / uFogHeight));
    hFog = clamp(hFog * (1.0 - exp(-rd.y * dist / uFogHeight)) * (uFogHeight / max(rd.y, 0.08)), 0.0, 1.0);
    vec3 c = mix(col, uFogColor, clamp(hFog, 0.0, 1.0));
    float mFog = uMistDensity * (1.0 - exp(-dist * 0.011));
    return mix(c, uMistColor, clamp(mFog, 0.0, 0.8));
  }
`;

/** 命名 uniform 分组，与 GLSL 片段一一对应 */
export const UG = {
  time: ['uTime'],
  cam: ['uCamPos'],
  wind: ['uTime', 'uWindDir', 'uWindStrength', 'uWindSpeed'],
  light: ['uSunDir', 'uSunColor', 'uSunIntensity', 'uAmbSky', 'uAmbGround', 'uLantern', 'uLanternColor', 'uWet'],
  fog: ['uFogColor', 'uFogDensity', 'uFogHeight', 'uMistColor', 'uMistDensity'],
  sky: ['uSkyTop', 'uSkyHorizon', 'uSkyHaze', 'uSunGlow', 'uStars', 'uSunDir', 'uSunColor', 'uSunIntensity', 'uCamPos'],
  water: ['uTime', 'uWaterColor', 'uWaterDeep', 'uWaterGloss', 'uWaterRes', 'uSunDir', 'uSunColor', 'uSunIntensity', 'uLantern', 'uLanternColor', 'uRain', 'uCamPos'],
  ground: ['uLawnA', 'uLawnB', 'uLawnTip', 'uEarth', 'uPath', 'uStone', 'uWet', 'uTime'],
  foliage: ['uLeaf', 'uLeafBright', 'uWillow', 'uBamboo', 'uPine', 'uTrunk', 'uFlowerBloom', 'uPeach', 'uLotus', 'uOsmanthus', 'uPlum'],
  cloud: ['uCloudWind', 'uCloudCover', 'uCloudShadow', 'uCloudScale', 'uTime'],
  post: ['uExposure', 'uSaturation', 'uBloomK', 'uGrain', 'uVignette'],
};

/** 合并命名分组为材质 uniforms 对象（全部是 U 的引用） */
export function pick(...groups) {
  const out = {};
  for (const g of groups) {
    if (typeof g === 'string') {
      const keys = UG[g];
      if (!keys) throw new Error('unknown uniform group: ' + g);
      for (const k of keys) out[k] = U[k];
    } else if (Array.isArray(g)) {
      for (const k of g) out[k] = U[k];
    } else if (g && typeof g === 'object') {
      Object.assign(out, g);
    }
  }
  return out;
}

/** 便捷：把一组数值写入 U（用于 look 系统） */
export function setU(obj) {
  for (const k in obj) {
    const u = U[k];
    if (!u) continue;
    const v = obj[k];
    if (v instanceof THREE.Color) u.value.copy(v);
    else if (Array.isArray(u.value)) u.value.set(v);
    // 关键修复：Vector3/Vector2 需解包 x/y(/z) 再 set，直接传对象会让 set(x,y,z) 收到非数值 → NaN
    else if (v && typeof v === 'object' && v.isVector3) u.value.set(v.x, v.y, v.z);
    else if (v && typeof v === 'object' && v.isVector2) u.value.set(v.x, v.y);
    else u.value = v;
  }
}
