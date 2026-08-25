// 全局配置：太阳 + 8 大行星数据表（艺术化压缩比例，教育信息保留真实值）
// 单一事实来源：行星属性 / 视觉参数 / 音频 mood / HUD 文案都从这里取

export const SUN = {
  id: 'sun',
  name: '太阳',
  en: 'Sun',
  radius: 6.5,            // 视觉半径（艺术化）
  color: 0xffd9a0,        // 表面基色
  glow: 0xffb45e,         // 光晕色
  mood: 'sun',
  moodName: '熔核轰鸣',
  real: {
    diameter: '1,392,700 km',
    temp: '表面约 5,500°C',
    desc: '太阳系唯一的恒星，占全系总质量的 99.86%，以核聚变驱动整个星系。',
  },
};

// 轨道半径决定宏观层布局（太阳 radius 6.5，行星轨道依次外推）
export const PLANETS = [
  {
    id: 'mercury', name: '水星', en: 'Mercury',
    radius: 0.6, orbit: 15, om: 4.0, spin: 0.6, tilt: 0.03,
    color: 0x9a8b7f, surface: 'rock',
    atmo: 0, clouds: 0, rings: 0, moons: 0,
    mood: 'mercury', moodName: '干裂回响',
    real: { diameter: '4,879 km', dist: '0.39 AU', temp: '-173 ~ 427°C',
            atmo: '几乎无', feature: '环形山密布 · 昼夜温差极大' },
  },
  {
    id: 'venus', name: '金星', en: 'Venus',
    radius: 1.0, orbit: 19, om: 3.0, spin: 0.2, tilt: 2.6,
    color: 0xe6c078, surface: 'venus',
    atmo: 1.28, clouds: 1.16, rings: 0, moons: 0, cloudReverse: true,
    mood: 'venus', moodName: '炽雾低语',
    real: { diameter: '12,104 km', dist: '0.72 AU', temp: '约 462°C',
            atmo: 'CO₂ 浓密大气', feature: '温室效应极强 · 自转方向相反' },
  },
  {
    id: 'earth', name: '地球', en: 'Earth',
    radius: 1.05, orbit: 25, om: 2.2, spin: 1.0, tilt: 0.41,
    color: 0x3a7bd5, surface: 'earth',
    atmo: 1.16, clouds: 1.09, rings: 0, moons: 1,
    mood: 'earth', moodName: '青蓝摇篮',
    real: { diameter: '12,742 km', dist: '1.00 AU', temp: '平均 15°C',
            atmo: 'N₂/O₂ 大气', feature: '液态海洋与生命 · 唯一已知宜居星球' },
  },
  {
    id: 'mars', name: '火星', en: 'Mars',
    radius: 0.8, orbit: 30, om: 1.8, spin: 0.95, tilt: 0.44,
    color: 0xc2573f, surface: 'mars',
    atmo: 1.12, clouds: 0, rings: 0, moons: 0,
    mood: 'mars', moodName: '红沙孤风',
    real: { diameter: '6,779 km', dist: '1.52 AU', temp: '约 -63°C',
            atmo: '稀薄 CO₂', feature: '极冠与火山 · 奥林帕斯山为太阳系最高峰' },
  },
  {
    id: 'jupiter', name: '木星', en: 'Jupiter',
    radius: 3.2, orbit: 40, om: 1.0, spin: 2.4, tilt: 0.05,
    color: 0xd8b48a, surface: 'jupiter',
    atmo: 0, clouds: 1.04, rings: 0, moons: 4,
    mood: 'jupiter', moodName: '巨兽雷鸣',
    real: { diameter: '139,820 km', dist: '5.20 AU', temp: '约 -110°C',
            atmo: 'H₂/He 大气', feature: '大红斑风暴 · 伽利略四卫星' },
  },
  {
    id: 'saturn', name: '土星', en: 'Saturn',
    radius: 2.6, orbit: 52, om: 0.75, spin: 2.0, tilt: 0.47,
    color: 0xe3cf9a, surface: 'saturn',
    atmo: 0, clouds: 0, rings: 1, moons: 0,
    mood: 'saturn', moodName: '环上吟唱',
    real: { diameter: '116,460 km', dist: '9.54 AU', temp: '约 -140°C',
            atmo: 'H₂/He 大气', feature: '壮观的环系 · 卡西尼缝' },
  },
  {
    id: 'uranus', name: '天王星', en: 'Uranus',
    radius: 1.7, orbit: 62, om: 0.5, spin: 0.8, tilt: 1.71,
    color: 0x9fd6d8, surface: 'uranus',
    atmo: 1.14, clouds: 0, rings: 2, moons: 0,
    mood: 'uranus', moodName: '冰蓝漂移',
    real: { diameter: '50,724 km', dist: '19.8 AU', temp: '约 -195°C',
            atmo: 'H₂/He/CH₄', feature: '自转轴几乎躺倒（≈98°）' },
  },
  {
    id: 'neptune', name: '海王星', en: 'Neptune',
    radius: 1.65, orbit: 72, om: 0.38, spin: 1.5, tilt: 0.49,
    color: 0x3a6bd8, surface: 'neptune',
    atmo: 1.12, clouds: 0, rings: 0, moons: 0,
    mood: 'neptune', moodName: '深渊涌动',
    real: { diameter: '49,244 km', dist: '30.1 AU', temp: '约 -200°C',
            atmo: 'H₂/He/CH₄', feature: '太阳系最强风暴 · 海卫一大暗斑' },
  },
];

// 小行星带（火星-木星之间）
export const ASTEROIDS = { inner: 33, outer: 38, count: 2600, ySpread: 1.6 };

// 相机 / 场景参数
export const CAMERA = {
  fov: 55, near: 0.1, far: 2000,
  // 初始视角与聚焦展示位都在朝阳面（太阳光来自 +x+y+z，theta=0.6/phi=1.15 见受光面）
  home: { target: [0, 6, 0], radius: 46, theta: 0.6, phi: 1.15 },
  present: { theta: 0.6, phi: 1.15 },       // 聚焦时的"朝阳展示角"
  minRadius: 1.2, maxRadius: 150,         // 宏观缩放范围
  minPlanetRadius: 1.6,                   // 星球聚焦时最近缩放（× 星球半径）
  approachDist: 3.0,                      // 聚焦时相机距离（× 星球半径）
  orbitSlow: 0.06,                        // 空闲自动缓摆速度
  bounds: 130,                            // 飞出边界回弹半径
};

export const SCENE = {
  bg: 0x03060a,
  starRadius: 560, farStars: 2600, nearStars: 700, dust: 420,
  ambient: 0.16, sunIntensity: 2.6,
  orbitLineAlpha: 0.06,
};

// 轨道颜色（导航点 + 信息卡主题）
export const DOT_COLORS = {
  sun: 0xffcf8e, mercury: 0x9a8b7f, venus: 0xe6c078, earth: 0x5aa7e8,
  mars: 0xc2573f, jupiter: 0xd8b48a, saturn: 0xe3cf9a, uranus: 0x9fd6d8, neptune: 0x5a7bd8,
};

export const QUALITY_KEYS = ['low', 'medium', 'high'];

export const PLANET_BY_ID = Object.fromEntries(PLANETS.map(p => [p.id, p]));
export const ALL_BODIES = [SUN, ...PLANETS];
export const BODY_BY_ID = Object.fromEntries(ALL_BODIES.map(b => [b.id, b]));
