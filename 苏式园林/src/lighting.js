// ============================================================================
// lighting.js —— 真实灯光层：太阳/月亮平行光 + 环境半球光 + 灯笼点光。
// 所有颜色/强度/位置每帧从共享 uniform 同步（单一数据源，写一处处处读到）：
//   · 主光沿 uSunDir（夜间自动退化为冷月），色温/强度由 uSunColor/uSunIntensity 驱动；
//   · 环境光 uAmbSky / uAmbGround；
//   · 灯笼点光 uLantern / uLanternColor（夜晚点亮、白昼熄灭）。
// 灯笼位置优先取 architecture.getLanterns()（带 position 的网格），否则用园林固定点。
// ============================================================================
import * as THREE from 'three';
import { U } from './uniforms.js';

let _ctx = null;
let sun = null;
let hemi = null;
let fill = null;   // 弱填充光（背光面补亮，方向与太阳反向）
let rim = null;    // 顶部轮廓光（极弱暖白，给屋顶/树冠勾边）
const lanternLights = [];

// 回退点位：南入口照壁两侧 / 水心亭 / 水榭 / 石舫 / 长廊中段 / 北墙月洞门两侧
const FALLBACK_LANTERNS = [
  [-3.2, 4.6, 60], [3.2, 4.6, 60],        // 南入口照壁两侧
  [7.9, 5.3, -8.4],                        // 水心亭
  [28.2, 3.8, 2.0],                        // 水榭
  [-4.8, 3.6, 26.5],                       // 石舫
  [10, 4.0, 4],                            // 长廊中段
  [26.8, 2.8, -63.8], [33.2, 2.8, -63.8],  // 北墙月洞门两侧
];

// 解析灯笼世界坐标：优先 architecture.getLanterns()，否则固定点
function lanternPositions(ctx) {
  const arch = ctx.world && ctx.world.mods && ctx.world.mods.architecture;
  if (arch && typeof arch.getLanterns === 'function') {
    const list = arch.getLanterns();
    if (Array.isArray(list) && list.length >= 4) {
      return list.map((m) => m.getWorldPosition(new THREE.Vector3()));
    }
  }
  return FALLBACK_LANTERNS.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
}

/* ------------------------------------------------------------ 模块入口 */
export function init(ctx) {
  _ctx = ctx;
  const q = ctx.quality.params;

  // 主光源：太阳（夜间即月亮）
  sun = new THREE.DirectionalLight(0xffffff, 1.0);
  sun.position.copy(U.uSunDir.value).multiplyScalar(60);
  sun.castShadow = !!q.shadows;
  if (q.shadows) {
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -42;
    sun.shadow.camera.right = 42;
    sun.shadow.camera.top = 42;
    sun.shadow.camera.bottom = -42;        // 聚焦主游玩区（原 ±90 覆盖全园 → ±42，近处阴影精度更高）
    sun.shadow.camera.near = 5;
    sun.shadow.camera.far = 180;           // 太阳距 60，够用
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0006;             // 消自阴影麻点
    sun.shadow.normalBias = 0.03;          // PCFSoft + radius 下略抬，防软影麻点
    sun.shadow.radius = 3;                 // PCFSoft 软阴影半径（renderer 为 PCFSoftShadowMap），柔和感
  }
  sun.target.position.set(0, 0, 0);
  ctx.scene.add(sun);
  ctx.scene.add(sun.target);

  // 环境半球光
  hemi = new THREE.HemisphereLight(0xa8c4e0, 0x5a744a, 1.05); // 0.9 → 1.05，暗部更通透
  ctx.scene.add(hemi);

  // 弱填充光：与太阳反向，冷蓝灰，不开阴影 —— 消除背光面死黑（低档关阴影时仍保留）
  fill = new THREE.DirectionalLight(0x9fb4c8, 0.3);
  fill.position.copy(U.uSunDir.value).multiplyScalar(-30);
  fill.target.position.set(0, 0, 0);
  ctx.scene.add(fill);
  ctx.scene.add(fill.target);

  // 顶部轮廓光：极弱暖白、垂直向下，给屋顶/树冠勾边
  rim = new THREE.DirectionalLight(0xfff0dc, 0.12);
  rim.position.set(0, 60, 0);
  rim.target.position.set(0, 0, 0);
  ctx.scene.add(rim);
  ctx.scene.add(rim.target);

  // 灯笼点光（暖橙，夜晚点亮）
  for (const p of lanternPositions(ctx)) {
    const pl = new THREE.PointLight(0xffb56e, 0, 26, 2);   // distance 26 / decay 2
    pl.position.copy(p);
    ctx.scene.add(pl);
    lanternLights.push(pl);
  }
}

export function update() {
  if (!sun) return;
  // 太阳/月亮：位置沿 uSunDir（距离 60），色温/强度随 U（昼暖夜冷自动）
  sun.position.copy(U.uSunDir.value).multiplyScalar(60);
  sun.color.copy(U.uSunColor.value);
  sun.intensity = U.uSunIntensity.value;
  // 画质切档时同步阴影开关（与 quality.applyQuality 一致）
  sun.castShadow = !!(_ctx.quality.params.shadows);
  // 填充光：始终与太阳反向（背光面补亮；低档关阴影时也保留保证可读）
  fill.position.copy(U.uSunDir.value).multiplyScalar(-30);
  // 环境光
  hemi.color.copy(U.uAmbSky.value);
  hemi.groundColor.copy(U.uAmbGround.value);
  // 灯笼：uLantern 控制亮灭（夜亮昼熄），色温随 U
  const li = U.uLantern.value * 18;
  for (const pl of lanternLights) {
    pl.color.copy(U.uLanternColor.value);
    pl.intensity = li;
  }
}

// 供 fx 等其他模块复用灯笼点光位置
export function getLightPositions() {
  return lanternLights;
}
