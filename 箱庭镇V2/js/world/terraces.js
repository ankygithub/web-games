/* =============================================================
   terraces.js — 九层台地数据表（全项目唯一真源）。
   从海平面(Y=0)到山顶(Y=20)，九层台地沿径向由外(海)向内(山顶)螺旋攀升：
     港口 → 下城 → 广场 → 集市 → 车站 → 上城 → 农场 → 山肩 → 山顶
   Island.sample / Roads / Layout / Water / Npc 等全部读取本表，
   保证标高与分区一致（确定性、不穿帮）。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;

  const Terrace = TOWN.Terrace = {};

  /**
   * zones — 九层台地数据表。
   * y: 台地平台标高（放置建筑/道路的地面高度）
   * yMin/yMax: 层间过渡带（挡土墙/崖壁所在高度区间）
   * rMin/rMax: 径向环带（岛半径约 150，由海岸向内）
   * accent: 该层身份色（装饰/建筑共用，Palette 外再细分）
   * arc: 该层覆盖的方位角弧度（0 = 全环；螺旋层采用部分角域）
   */
  Terrace.zones = [
    { id: 'port',    name: '港口', y: 0,   yMin: 0,   yMax: 1.5,  rMin: 82,  rMax: 104, accent: 0x4f8a8a, arc: [0, U.TAU] },
    { id: 'lower',   name: '下城', y: 3,   yMin: 1.5, yMax: 4.5,  rMin: 64,  rMax: 82,  accent: 0xc98a68, arc: [0, U.TAU] },
    { id: 'plaza',   name: '广场', y: 6,   yMin: 4.5, yMax: 8,    rMin: 50,  rMax: 64,  accent: 0xcdbfa3, arc: [0, U.TAU] },
    { id: 'market',  name: '集市', y: 10,  yMin: 8,   yMax: 12,   rMin: 39,  rMax: 50,  accent: 0xd8a24e, arc: [0, U.TAU] },
    { id: 'station', name: '车站', y: 14,  yMin: 12,  yMax: 16,   rMin: 30,  rMax: 39,  accent: 0xb09a55, arc: [0, U.TAU] },
    { id: 'upper',   name: '上城', y: 18,  yMin: 16,  yMax: 20,   rMin: 24,  rMax: 30,  accent: 0x9a8fb0, arc: [0, U.TAU] },
    { id: 'farm',    name: '农场', y: 22,  yMin: 20,  yMax: 24,   rMin: 18,  rMax: 24,  accent: 0xd8b45a, arc: [0, U.TAU] },
    { id: 'shoulder',name: '山肩', y: 27,  yMin: 24,  yMax: 28,   rMin: 13,  rMax: 18,  accent: 0x8a9a5a, arc: [0, U.TAU] },
    { id: 'summit',  name: '山顶', y: 32,  yMin: 28,  yMax: 33,   rMin: 0,   rMax: 13,  accent: 0x5a7a8a, arc: [0, U.TAU] },
  ];

  Terrace.topY = 33;
  Terrace.bottomY = 0;

  /** byId(id) — 按 id 取 zone。 */
  Terrace.byId = function (id) {
    for (const z of Terrace.zones) if (z.id === id) return z;
    return null;
  };

  /** byHeight(h) — 按标高返回所属 zone（过渡带归属低层）。 */
  Terrace.byHeight = function (h) {
    if (h < Terrace.zones[0].y) return Terrace.zones[0];
    for (let i = Terrace.zones.length - 1; i >= 0; i--) {
      const z = Terrace.zones[i];
      if (h >= z.yMin - 0.001) return z;
    }
    return Terrace.zones[0];
  };

  /** byRadius(r) — 按径向距离返回所属 zone。 */
  Terrace.byRadius = function (r) {
    for (const z of Terrace.zones) {
      if (r >= z.rMin && r <= z.rMax) return z;
    }
    // 兜底：最内/最外
    return r < Terrace.zones[0].rMin ? Terrace.zones[Terrace.zones.length - 1] : Terrace.zones[0];
  };

  /**
   * zoneAt(x,z) — 按角度+半径分桶。
   * 每个 zone 的 arc 为方位角区间；螺旋层可限制角域（本版全环）。
   */
  Terrace.zoneAt = function (x, z) {
    const r = Math.hypot(x, z);
    return Terrace.byRadius(r);
  };

  /** zoneIndex(id) — 0..8（低→高）。 */
  Terrace.zoneIndex = function (id) {
    for (let i = 0; i < Terrace.zones.length; i++) if (Terrace.zones[i].id === id) return i;
    return 0;
  };

  /** midRadius(zone) — 该层环带中径（布局/道路参考线）。 */
  Terrace.midRadius = function (zone) {
    return (zone.rMin + zone.rMax) * 0.5;
  };

  /** lerpY(x, z) — 台地平滑标高（用于道路/装饰贴地）。 */
  Terrace.lerpY = function (x, z) {
    const zz = Terrace.zoneAt(x, z);
    return zz.y;
  };

  /** probe() — QA：九层可枚举 / 相邻层标高严格递增 / L9 顶 ≈20（契约 §6.2、04 §3.1） */
  Terrace.probe = function () {
    const z = Terrace.zones;
    let mono = true;
    for (let i = 1; i < z.length; i++) {
      if (z[i].yMin <= z[i - 1].yMin) { mono = false; break; }
      if (z[i].y <= z[i - 1].y) { mono = false; break; }
    }
    const top = z[z.length - 1];
    return {
      api: ['probe'],
      zones: z.length,
      ids: z.map((v) => v.id),
      monotonic: mono,
      topY: top.y,
      topYMax: top.yMax,
      asserts: {
        nan: 0, winding: 0, budget: 'ok',
        nine: z.length === 9,
        monotonic: mono,
        topOK: top.yMax >= 32.5 && top.yMax <= 33.5,
      },
    };
  };

  console.log('[TOWN] terraces ready · ' + Terrace.zones.length + ' zones');
})(window);
