// ============================================================================
// 苏园 · 四时 —— 全局配置（单一事实来源）
// 世界单位 = 1 米。所有子系统（场景/灯光/天空/水面/植物/音频/后处理）都从这里读数。
// ============================================================================

export const WORLD = {
  near: 0.5,
  far: 1600,
  fov: 47, // 收窄视野 → 画面更"满"、细节可见（参考页为密集近景构图）
  // 园林整体边界（围合）
  boundMin: [-74, -76],
  boundMax: [74, 84],
  // 中心主池（椭圆，rx/rz 半径）
  pool: { x: 0, z: -2, rx: 27, rz: 40 },
  waterLevel: 0.0, // 水面高度（假山/岸线参考）
};

// ---------------------------------------------------------------------------
// 8 个景点区（观景位已拉近 35~45%，让画面被主体填满）
// ---------------------------------------------------------------------------
export const ZONES = [
  {
    id: 1, name: '门庭花街', icon: '🚪', pos: [0, 2, 60],
    cam: [0, 3.6, 67.5], desc: '照壁 · 花街铺地 · 迎客松',
  },
  {
    id: 2, name: '假山迷踪', icon: '⛰️', pos: [-32, 2, 24],
    cam: [-38.5, 3.6, 27], desc: '太湖石 · 隧道 · 月洞门',
  },
  {
    id: 3, name: '荷风四面', icon: '🪷', pos: [0, 0.6, -4],
    cam: [3, 3.0, 2.5], desc: '中心池 · 水心亭 · 锦鲤',
  },
  {
    id: 4, name: '水榭长廊', icon: '🏮', pos: [36, 2, 2],
    cam: [39.6, 3.8, 5.5], desc: '临水水榭 · 曲廊 · 漏窗',
  },
  {
    id: 5, name: '竹影听雨', icon: '🎋', pos: [-36, 2.5, -32],
    cam: [-40, 7, -29.5], desc: '竹林 · 听雨轩 · 石径',
  },
  {
    id: 6, name: '石舫烟波', icon: '🛶', pos: [-6, 2, 30],
    cam: [-4.4, 3.8, 33.6], desc: '石舫 · 九曲桥 · 垂柳',
  },
  {
    id: 7, name: '松风琴台', icon: '🪕', pos: [-36, 2.5, -58],
    cam: [-40.6, 8, -55], desc: '松林 · 琴台 · 半亭',
  },
  {
    id: 8, name: '月门借景', icon: '🏯', pos: [30, 2.5, -56],
    cam: [30, 7, -49], desc: '月洞门 · 漏窗 · 园外塔',
  },
];

// ---------------------------------------------------------------------------
// 四时 / 昼夜 / 天气 定义
// ---------------------------------------------------------------------------
export const SEASON_NAMES = ['春', '夏', '秋', '冬'];
export const TIME_NAMES = ['晨', '昼', '昏', '夜'];
export const WEATHER_NAMES = ['晴', '烟雨'];

// 四时四时刻对应的连续时间值（0=拂晓 0.5=黄昏 1=次日拂晓）
export const TIME_KEY = [0.10, 0.36, 0.55, 0.78];

// ---------------------------------------------------------------------------
// 四时基调（每季一套：植被调色板 / 花色 / 天空倾向 / 音频 mood 基底）
// ---------------------------------------------------------------------------
export const SEASON_BASE = [
  // 春
  {
    ground: ['#7fbf5e', '#5fa54a', '#3f8038', '#6a6a42', '#a8b4b0', '#a8b2b0'],
    foliage: ['#6fb64a', '#a8d968', '#8fc85a', '#4f8a3c', '#3f6a32', '#8a6b46'],
    flowers: { peach: '#f7a8c8', lotus: '#f2c9d8', osmanthus: '#f6e6a8', plum: '#f7eef2', crab: '#ef7f9c', blossom: '#f3c2d6' },
    flowerBloom: 0.55, // 桃/海棠盛开，荷未开
    skyTint: [1.0, 1.02, 1.06], sunTint: '#ffe3b0',
    waterColor: '#4aa092',
    moodBase: 'spring', noteDensity: 0.9,
  },
  // 夏
  {
    ground: ['#5fae4c', '#3f903a', '#2e7a2c', '#5f6b40', '#9aa8b0', '#aab4bc'],
    foliage: ['#3f9a3a', '#86d05a', '#58ad46', '#35852c', '#2f6b2e', '#7a5a36'],
    flowers: { peach: '#e8e0d6', lotus: '#f3a8c8', osmanthus: '#d8d3b8', plum: '#e5e0da', crab: '#c8849a', blossom: '#e0c4c8' },
    flowerBloom: 0.8, // 荷盛开
    skyTint: [1.0, 1.0, 1.08], sunTint: '#ffe8c0',
    waterColor: '#3f8ea8',
    moodBase: 'summer', noteDensity: 1.0,
  },
  // 秋
  {
    ground: ['#b39b5e', '#8f7638', '#5f4a24', '#7a5c30', '#a6a89a', '#a29c90'],
    foliage: ['#c08a3a', '#e0a94f', '#a76f2e', '#7a5a28', '#5c4420', '#8a6b42'],
    flowers: { peach: '#e8dcc4', lotus: '#e8c8b8', osmanthus: '#f2cf6e', plum: '#efe4d8', crab: '#c8683a', blossom: '#e8b48a' },
    flowerBloom: 0.7, // 桂盛开
    skyTint: [1.06, 1.0, 0.96], sunTint: '#ffd9a0',
    waterColor: '#5f8f96',
    moodBase: 'autumn', noteDensity: 0.85,
  },
  // 冬
  {
    ground: ['#9aa3a8', '#7c878d', '#57646a', '#5f5850', '#b8c0c6', '#a2abb2'],
    foliage: ['#5f6a5f', '#8a948a', '#6b756b', '#4f5a50', '#3c463c', '#5f5442'],
    flowers: { peach: '#e0dcd4', lotus: '#d8d4cc', osmanthus: '#e8e0c8', plum: '#f5e6ec', crab: '#c89aa8', blossom: '#e2d2dc' },
    flowerBloom: 0.5, // 梅开
    skyTint: [0.98, 1.0, 1.08], sunTint: '#ffe9d4',
    waterColor: '#5f7076',
    moodBase: 'winter', noteDensity: 0.7,
  },
];

// ---------------------------------------------------------------------------
// 昼夜基调（每时刻一套：光照 / 天空 / 雾 / 灯笼 / 星空 / 音频 mood 时间层）
// ---------------------------------------------------------------------------
export const TIME_BASE = [
  // 晨（拂晓薄雾，鸟鸣初起）
  {
    sunDir: [0.55, 0.22, -0.45], sunIntensity: 1.25,
    sunColor: '#ffd9a8', ambSky: '#9fb6cf', ambGround: '#5a6a4a',
    skyTop: '#7f9fc4', skyHorizon: '#e8c9a0', skyHaze: '#e6d9c4',
    fogColor: '#e4dcc8', fogDensity: 0.9, fogHeight: 34, mistColor: '#f0e9dc', mistDensity: 0.7,
    exposure: 1.02, saturation: 1.0, bloomK: 1.0, grain: 0.55,
    stars: 0.0, lantern: 0.1, firefly: 0.0,
    waterGloss: 0.5, cloudCover: 0.42, cloudShadow: 0.5,
    moodTime: 'dawn', bird: 1.0, cicada: 0.0, cricket: 0.0,
  },
  // 昼（顶光，蝉鸣，荷风）——强太阳+高饱和，形体对比鲜明
  {
    sunDir: [0.35, 0.72, -0.4], sunIntensity: 2.35,
    sunColor: '#fff2d6', ambSky: '#a8c4e0', ambGround: '#465a3c',
    skyTop: '#3f82c2', skyHorizon: '#d2e6f2', skyHaze: '#e0eaf0',
    fogColor: '#d8e4ea', fogDensity: 0.42, fogHeight: 26, mistColor: '#eef4f2', mistDensity: 0.12,
    exposure: 1.2, saturation: 1.25, bloomK: 1.05, grain: 0.4,
    stars: 0.0, lantern: 0.0, firefly: 0.0,
    waterGloss: 0.75, cloudCover: 0.35, cloudShadow: 0.6,
    moodTime: 'day', bird: 0.35, cicada: 1.0, cricket: 0.0,
  },
  // 昏（金色侧光，箫声起，灯笼渐亮）
  {
    sunDir: [-0.62, 0.2, -0.38], sunIntensity: 1.1,
    sunColor: '#ffb56e', ambSky: '#b98cb0', ambGround: '#6a4a3c',
    skyTop: '#5f6fa8', skyHorizon: '#f2a06a', skyHaze: '#e8a878',
    fogColor: '#e0a878', fogDensity: 0.6, fogHeight: 30, mistColor: '#f0c090', mistDensity: 0.3,
    exposure: 0.98, saturation: 1.1, bloomK: 1.25, grain: 0.5,
    stars: 0.15, lantern: 0.55, firefly: 0.2,
    waterGloss: 0.9, cloudCover: 0.5, cloudShadow: 0.55,
    moodTime: 'dusk', bird: 0.25, cicada: 0.2, cricket: 0.3,
  },
  // 夜（月光，灯笼，萤火，虫鸣，星空）
  {
    sunDir: [0.45, 0.35, -0.6], sunIntensity: 0.42,
    sunColor: '#8ea8d8', ambSky: '#2a3a5a', ambGround: '#2a2f3a',
    skyTop: '#0e1c34', skyHorizon: '#2a3c56', skyHaze: '#31445e',
    fogColor: '#233348', fogDensity: 0.5, fogHeight: 30, mistColor: '#3a4a5e', mistDensity: 0.5,
    exposure: 0.85, saturation: 0.9, bloomK: 1.5, grain: 0.7,
    stars: 1.0, lantern: 1.0, firefly: 1.0,
    waterGloss: 1.0, cloudCover: 0.3, cloudShadow: 0.3,
    moodTime: 'night', bird: 0.0, cicada: 0.0, cricket: 1.0,
  },
];

// 烟雨天气对整套 Look 的叠加偏移（weather 0→1 线性混合）
export const WEATHER_RAIN = {
  sunIntensity: -0.9, sunColor: '#c8d2dc', skyTop: '#6a7884', skyHorizon: '#9aa6ae', skyHaze: '#aab4ba',
  ambSky: '#7a8894', ambGround: '#4a5448', fogColor: '#9aa6ae', fogDensity: +1.1, fogHeight: +14,
  mistDensity: +0.8, exposure: -0.16, saturation: -0.06, grain: +0.15, cloudCover: +0.55,
  waterGloss: +0.2, bird: -0.5, cicada: -1.0, cricket: -0.4, moodTime: 'rain', noteDensity: -0.25,
  lantern: +0.2,
};

// ---------------------------------------------------------------------------
// 画质档
// ---------------------------------------------------------------------------
export const QUALITY = {
  low: {
    label: '轻烟', resScale: 0.72, shadows: false, postfx: true,
    treeMul: 0.5, flowerMul: 0.5, bambooMul: 0.55, grassMul: 0.3, rockSeg: 6, waterRes: 128,
    dofTaps: 8, bloomMips: 4, cloudSteps: 18, particleMul: 0.4, maxAniso: 2,
  },
  medium: {
    label: '轻风', resScale: 0.9, shadows: true, postfx: true,
    treeMul: 0.8, flowerMul: 0.8, bambooMul: 0.8, grassMul: 0.6, rockSeg: 8, waterRes: 256,
    dofTaps: 12, bloomMips: 5, cloudSteps: 28, particleMul: 0.7, maxAniso: 4,
  },
  high: {
    label: '盛景', resScale: 1.0, shadows: true, postfx: true,
    treeMul: 1.0, flowerMul: 1.0, bambooMul: 1.0, grassMul: 1.0, rockSeg: 10, waterRes: 512,
    dofTaps: 16, bloomMips: 5, cloudSteps: 40, particleMul: 1.0, maxAniso: 8,
  },
  ultra: {
    label: '梦境', resScale: 1.15, shadows: true, postfx: true,
    treeMul: 1.3, flowerMul: 1.3, bambooMul: 1.2, grassMul: 1.3, rockSeg: 12, waterRes: 1024,
    dofTaps: 22, bloomMips: 5, cloudSteps: 54, particleMul: 1.3, maxAniso: 8,
  },
};

export const DEFAULTS = {
  quality: 'high', adaptive: true, labels: true, tour: false,
  season: 1, timePreset: 2, weather: 0,
  volume: 0.8, music: 0.7, ambience: 0.8, muted: false,
  autoCycle: false, // 是否自动流转时刻
};

export function detectQuality() {
  const dpr = window.devicePixelRatio || 1;
  const px = window.innerWidth * window.innerHeight * dpr * dpr;
  const mem = navigator.deviceMemory || 8;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  if (mobile) return 'low';
  if (px > 4.2e6 || mem <= 4) return 'medium';
  return 'high';
}

// ---------------------------------------------------------------------------
// 园路（花街铺地走向）：一组折线路径，terrain.js 用来贴铺地、tour.js 用来巡游
// ---------------------------------------------------------------------------
export const PATHS = [
  // 主轴：南门 → 池南岸 → 石舫 → 环池西岸 → 水心亭桥
  { pts: [[0, 62], [0, 46], [-6, 34], [-16, 10], [-20, -10]], w: 3.2 },
  // 环池东岸 → 水榭
  { pts: [[18, 6], [34, 4]], w: 2.6 },
  // 西支：假山 → 竹林 → 松风琴台
  { pts: [[-22, 26], [-32, 4], [-34, -20], [-34, -46]], w: 2.2 },
  // 东北：水榭 → 北墙月门
  { pts: [[34, 4], [30, -30], [30, -52]], w: 2.4 },
  // 南岸东侧 → 东
  { pts: [[10, 28], [22, 26]], w: 2.0 },
];

// ---------------------------------------------------------------------------
// 调试：URL 参数覆盖（?q=&season=&time=&weather=&tour=）
// ---------------------------------------------------------------------------
export function urlParams() {
  const p = new URLSearchParams(location.search);
  const out = {};
  if (p.has('q')) out.quality = p.get('q');
  if (p.has('season')) out.season = clampI(+p.get('season'), 0, 3);
  if (p.has('time')) out.timePreset = clampI(+p.get('time'), 0, 3);
  if (p.has('weather')) out.weather = +p.get('weather') === 1 ? 1 : 0;
  if (p.has('tour')) out.tour = p.get('tour') === '1';
  return out;
}

function clampI(v, a, b) { return Math.max(a, Math.min(b, v)); }
