// 阿帕奇追击战 · 全局配置与键位映射（action map）
// 所有可调参数集中在此，方便平衡性调整

export const WORLD = {
  size: 420,            // 战场边长（世界单位，X/Z 范围 ±size/2）
  groundY: 0,           // 地面高度
};

export const PLAYER = {
  maxHp: 100,           // 玩家生命上限
  speed: 34,            // 平飞速度（WSAD 平移，世界单位/秒）
  accel: 60,            // 加速手感（越大越跟手）
  bank: 0.55,           // 横滚倾斜强度（转向时机身滚转弧度）
  cannonCooldown: 0.09, // 机炮点射间隔（秒）
  cannonSpeed: 95,      // 机炮弹速度
  cannonDamage: 6,      // 机炮弹伤害
  cannonAmmo: 400,      // 机炮总弹药
  bombCooldown: 0.55,   // 炸弹投掷间隔（秒）
  bombDamage: 60,       // 炸弹伤害
  bombRadius: 7,        // 炸弹爆炸半径
  bombAmmo: 24,         // 炸弹初始数量
  bombMax: 40,          // 炸弹上限（补给）
  cannonMax: 900,       // 机炮上限（补给）
  flyHeight: 9,         // 直升机巡航高度（机体中心 Y）
};

export const CAMERA = {
  height: 30,           // 相机相对玩家高度
  dist: 26,             // 相机相对玩家水平距离（向后）
  lookAhead: 5,         // 相机注视点前移量
  lerp: 3.2,            // 跟随平滑系数
};

export const ENEMY = {
  // 小型敌机（空层）
  plane: {
    hp: 14,
    speed: 13,
    fireRate: 2.6,      // 开火间隔（秒）
    bulletSpeed: 30,
    bulletDamage: 7,
    score: 100,
    y: 14,              // 飞行高度
  },
  // 地面坦克
  tank: {
    hp: 40,
    speed: 5,
    fireRate: 3.4,
    bulletSpeed: 26,
    bulletDamage: 11,
    score: 250,
    detect: 90,         // 索敌/开火距离
  },
  // 武装直升机 BOSS
  heli: {
    hp: 140,
    speed: 11,
    fireRate: 1.3,
    bulletSpeed: 34,
    bulletDamage: 9,
    score: 1200,
    y: 13,
  },
};

export const WAVES = {
  // 每波：base 为基础数量，grow 为每波增量，plates 为出现概率表
  planeBase: 3,
  planeGrow: 1,
  tankBase: 2,
  tankGrow: 1,
  heliEvery: 5,         // 每 5 波出现武装直升机 BOSS
  spawnInterval: 2.2,   // 波内持续补充敌人的间隔（秒）
  intermission: 5,      // 波间休息（秒）
  scoreForExtraLife: 8000, // 每攒满多少分奖励一条命
};

export const PICKUP = {
  bombChance: 0.45,     // 击杀掉落补给类型：炸弹概率，其余为弹药
  respawn: 8,           // 补给自动刷新间隔（秒）
};

// 键位映射：物理按键 -> 动作名（输入层只产出动作，不直接改游戏）
export const KEYMAP = {
  KeyW: 'up',
  KeyS: 'down',
  KeyA: 'left',
  KeyD: 'right',
  KeyJ: 'cannon',
  KeyK: 'bomb',
  KeyP: 'pause',
  Escape: 'pause',
  KeyM: 'mute',
};
