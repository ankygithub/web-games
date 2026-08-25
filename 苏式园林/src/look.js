// ============================================================================
// Look 系统：把「四时 × 昼夜 × 天气」预设实时混合成一套完整视觉/音频状态，
// 写入共享 Uniform U，并产出结构化对象 L 供各模块（植物/水面/天空/音频）读取。
// 一切数值、颜色都是可插值的 —— 切换季节/时刻/天气即整体交叉淡入。
// ============================================================================
import * as THREE from 'three';
import { SEASON_BASE, TIME_BASE, TIME_KEY, WEATHER_RAIN } from './config.js';
import { U, setU } from './uniforms.js';

function lerpN(a, b, t) { return a + (b - a) * t; }
function lerpC(a, b, t) {
  return new THREE.Color(a).lerp(new THREE.Color(b), t);
}
function lerpV(a, b, t) {
  return new THREE.Vector3(
    lerpN(a[0], b[0], t), lerpN(a[1], b[1], t), lerpN(a[2], b[2], t)
  );
}
function clamp01(v) { return Math.max(0, Math.min(1, v)); }

// 递归插值：Color→lerp、数组/对象→逐项、数字→lerp、其余→就近取值
function lerpAny(a, b, t) {
  if (a instanceof THREE.Color || (a && typeof a === 'object' && a.isColor)) return lerpC(a, b, t);
  if (Array.isArray(a)) return a.map((v, i) => lerpAny(v, Array.isArray(b) ? b[i] : v, t));
  if (a && typeof a === 'object') {
    const o = {};
    for (const k in a) o[k] = lerpAny(a[k], b && b[k], t);
    return o;
  }
  if (typeof a === 'number' && typeof b === 'number') return lerpN(a, b, t);
  return t < 0.5 ? a : b;
}

// 深度转换：只把十六进制颜色字符串（#…）统一转为 THREE.Color，标识符字符串原样保留
function deepColor(v) {
  if (v instanceof THREE.Color) return v;
  if (typeof v === 'string') return v[0] === '#' ? new THREE.Color(v) : v;
  if (Array.isArray(v)) return v.map(deepColor);
  if (v && typeof v === 'object') { const o = {}; for (const k in v) o[k] = deepColor(v[k]); return o; }
  return v;
}

// 连续时间 t(0..1) → 两个邻近时刻预设及混合系数（跨子夜回绕）
function timeSegment(t) {
  const k = TIME_KEY;
  for (let i = 0; i < k.length - 1; i++) {
    if (t >= k[i] && t <= k[i + 1]) {
      return [i, i + 1, (t - k[i]) / (k[i + 1] - k[i] || 1)];
    }
  }
  const span = 1 - k[k.length - 1] + k[0];
  const f = t >= k[k.length - 1]
    ? (t - k[k.length - 1]) / span
    : (1 - k[k.length - 1] + t) / span;
  return [k.length - 1, 0, clamp01(f)];
}

// 按「季节(整数)+季节过渡」混合单个时刻预设 → 基础 look
// 修复：终点用 seasonTo 而非 season+1 —— 原实现当 seasonBlend=1（稳态）时
// 会返回「下一个季节」的色板（夏默认显示成秋），导致整体枯黄。现改为
// 显式在 SEASON_BASE[season] → SEASON_BASE[seasonTo] 间插值，稳态落点正确。
function seasonLook(season, seasonTo, seasonBlend, timeIdx) {
  const a = mergeLook(SEASON_BASE[season], TIME_BASE[timeIdx]);
  const b = mergeLook(SEASON_BASE[seasonTo], TIME_BASE[timeIdx]);
  return blendLook(a, b, clamp01(seasonBlend));
}

function mergeLook(season, time) {
  return deepColor({ ...season, ...time });
}

// 两个 look 按系数混合（颜色/数组/对象/数字统一递归插值）
function blendLook(A, B, t) {
  const o = {};
  for (const k of Object.keys(A)) o[k] = lerpAny(A[k], B[k], t);
  return o;
}

// 天气叠加（weather 0..1 线性混合进 look）
function applyWeather(L, w) {
  if (w <= 0.001) return L;
  const R = WEATHER_RAIN;
  const c = (hex) => new THREE.Color(hex);
  const num = (key, delta) => { L[key] = lerpN(L[key], L[key] + delta, w); };
  L.sunColor = lerpC(L.sunColor, c(R.sunColor), w);
  L.skyTop = lerpC(L.skyTop, c(R.skyTop), w);
  L.skyHorizon = lerpC(L.skyHorizon, c(R.skyHorizon), w);
  L.skyHaze = lerpC(L.skyHaze, c(R.skyHaze), w);
  L.ambSky = lerpC(L.ambSky, c(R.ambSky), w);
  L.ambGround = lerpC(L.ambGround, c(R.ambGround), w);
  L.fogColor = lerpC(L.fogColor, c(R.fogColor), w);
  num('sunIntensity', R.sunIntensity);
  num('fogDensity', R.fogDensity);
  num('fogHeight', R.fogHeight);
  num('mistDensity', R.mistDensity);
  num('exposure', R.exposure);
  num('saturation', R.saturation);
  num('grain', R.grain);
  num('cloudCover', R.cloudCover);
  num('waterGloss', R.waterGloss);
  num('lantern', R.lantern);
  num('noteDensity', R.noteDensity);
  L.bird = clamp01(lerpN(L.bird, L.bird + R.bird, w));
  L.cicada = clamp01(lerpN(L.cicada, L.cicada + R.cicada, w));
  L.cricket = clamp01(lerpN(L.cricket, L.cricket + R.cricket, w));
  if (w > 0.5) L.moodTime = R.moodTime;
  return L;
}

/**
 * 解析当前环境状态 → 完整 look（写 U + 返回 L）。
 * state: { season, seasonBlend, time(0..1), weather(0..1) }
 */
export function resolve(state) {
  const [iA, iB, ft] = timeSegment(state.time);
  // 过渡终点：优先 seasonTo（ENV 提供），缺省回退到 season
  const to = state.seasonTo != null ? state.seasonTo : state.season;
  const A = seasonLook(state.season, to, state.seasonBlend, iA);
  const B = seasonLook(state.season, to, state.seasonBlend, iB);
  const L = blendLook(A, B, ft);
  applyWeather(L, clamp01(state.weather));

  // 太阳辉光：太阳/月亮接近地平线时强
  const sy = L.sunDir[1];
  L.sunGlow = clamp01(1.3 - Math.abs(sy) * 3.2);

  // ---- 写入共享 Uniform ----
  setU({
    uSunDir: new THREE.Vector3(L.sunDir[0], L.sunDir[1], L.sunDir[2]).normalize(),
    uSunColor: L.sunColor, uSunIntensity: L.sunIntensity,
    uSkyTop: L.skyTop, uSkyHorizon: L.skyHorizon, uSkyHaze: L.skyHaze,
    uSunGlow: L.sunGlow, uStars: L.stars,
    uAmbSky: L.ambSky, uAmbGround: L.ambGround,
    uLantern: L.lantern,
    uFogColor: L.fogColor, uFogDensity: L.fogDensity, uFogHeight: L.fogHeight,
    uMistColor: L.mistColor, uMistDensity: L.mistDensity,
    uExposure: L.exposure, uSaturation: L.saturation, uBloomK: L.bloomK, uGrain: L.grain,
    uWaterColor: L.waterColor, uWaterDeep: L.waterColor.clone().multiplyScalar(0.72),
    uWaterGloss: L.waterGloss,
    uCloudCover: L.cloudCover, uCloudShadow: L.cloudShadow,
    uRain: state.weather, uWet: state.weather * 0.85,
    // 植被调色板
    uLawnA: L.ground[0], uLawnB: L.ground[1], uLawnTip: L.ground[2],
    uEarth: L.ground[3], uPath: L.ground[4], uStone: L.ground[5],
    uLeaf: L.foliage[0], uLeafBright: L.foliage[1], uWillow: L.foliage[2],
    uBamboo: L.foliage[3], uPine: L.foliage[4], uTrunk: L.foliage[5],
    uFlowerBloom: L.flowerBloom,
    uPeach: L.flowers.peach, uLotus: L.flowers.lotus,
    uOsmanthus: L.flowers.osmanthus, uPlum: L.flowers.plum,
  });

  return L;
}

export function stateToU(state) {
  return resolve(state);
}
