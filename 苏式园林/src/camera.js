// ============================================================================
// camera.js —— 轨道相机 + 飞抵动画。
// 左键拖拽绕 target 旋转（球坐标 θ/φ）、滚轮缩放（distance 6..120）、
// 右键拖拽在视线平面平移 target；全部带阻尼缓动（lerp 系数 1-exp(-dt*k)）。
// 防穿地：target.y 不低于 groundHeight+0.8（池内 groundHeight 返回 -1.5，
// 用 max(…, -1.2) 允许目标贴近水面），相机位置 y 不低于 target.y+1。
//
// 输入约定（与 tour.js 协商一致）：
//   · 相机模块持有全部指针/滚轮输入；若输入发生时 world.tour.active，
//     先调用 world.tour.exit() 退出巡游、恢复用户控制，再接管输入。
//   · tour 模块开启时调用 world.camera.setUserControl(false)，关闭时恢复 true；
//     巡游期间相机位置/朝向由 tour 通过 world.camera.setView(pos, look) 写入。
// ============================================================================
import * as THREE from 'three';
import { ZONES } from './config.js';

const UP = new THREE.Vector3(0, 1, 0);
const DAMP = 9.0;            // 阻尼系数（越大越跟手）
const MIN_D = 6, MAX_D = 120; // 缩放距离范围
const ROT_SENS = 0.005;      // 旋转灵敏度 (rad/px)
const PAN_SENS = 0.0016;     // 平移灵敏度（相对当前距离）
const FLY_DUR = 2.2;         // 飞抵时长 (s)

let ctxRef = null;
let camera = null;           // THREE.PerspectiveCamera（main.js 传入）
let groundHeight = null;     // terrain.groundHeight(x,z)，池内返回 -1.5

// 轨道状态：goal* 为期望值（用户输入即时改），* 为当前值（缓动追赶）
const st = {
  user: true,                // 用户控制开关（飞抵/巡游期间关闭）
  flying: false,             // 是否在飞抵动画中
  flight: null,              // 飞行参数
  goalTheta: 0, goalPhi: 1.2, goalRadius: 40,
  theta: 0, phi: 1.2, radius: 40,
  target: new THREE.Vector3(0, 1, 40),       // 当前焦点（缓动）
  targetGoal: new THREE.Vector3(0, 1, 40),   // 焦点目标（输入/平移改）
  dragging: false, panning: false,
  lastX: 0, lastY: 0,
};

const _v = new THREE.Vector3();
const _sp = new THREE.Spherical();

/* ------------------------------------------------------- 数学辅助 */

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// 从当前相机位置/焦点重建球坐标状态（巡游/飞抵结束后平滑接回轨道）
function syncFromCamera() {
  _v.subVectors(camera.position, st.target);
  st.radius = st.goalRadius = _v.length();
  _sp.setFromVector3(_v);
  st.phi = st.goalPhi = _sp.phi;
  st.theta = st.goalTheta = _sp.theta;
}

// 焦点对地约束：池内允许贴近水面（≥ -1.2），池外保持在地面之上 0.8
function clampTarget() {
  const x = st.target.x, z = st.target.z;
  const gh = groundHeight ? groundHeight(x, z) : -1.2;
  const minY = Math.max(gh + 0.8, -1.2);
  if (st.target.y < minY) {
    st.target.y = minY;
    if (st.targetGoal.y < minY) st.targetGoal.y = minY;
  }
}

/* ------------------------------------------------------- 输入监听 */

function onPointerDown(e) {
  if (st.flying) return;
  // 巡游中用户开始操作 → 先退出巡游（tour.exit 会恢复用户控制）
  const w = ctxRef.world;
  if (w.tour && w.tour.active && w.tour.exit) w.tour.exit();
  if (!st.user) return;
  st.dragging = true;
  st.panning = (e.button === 2);
  st.lastX = e.clientX; st.lastY = e.clientY;
  e.currentTarget.setPointerCapture(e.pointerId);
}

function onPointerMove(e) {
  if (!st.dragging || st.flying || !st.user) return;
  const dx = e.clientX - st.lastX, dy = e.clientY - st.lastY;
  st.lastX = e.clientX; st.lastY = e.clientY;
  if (st.panning) {
    // 右键：视线平面平移 target（按相机右/上向量）
    camera.updateMatrixWorld();
    const right = _v.setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const s = st.radius * PAN_SENS;
    st.targetGoal.addScaledVector(right, -dx * s);
    st.targetGoal.addScaledVector(up, dy * s);
  } else {
    // 左键：旋转（球坐标 θ 方位角 / φ 极角）
    st.goalTheta -= dx * ROT_SENS;
    st.goalPhi = clamp(st.goalPhi - dy * ROT_SENS, 0.12, Math.PI - 0.12);
  }
}

function onPointerUp() {
  st.dragging = false; st.panning = false;
}

function onWheel(e) {
  if (st.flying) return;
  const w = ctxRef.world;
  if (w.tour && w.tour.active && w.tour.exit) w.tour.exit(); // 滚轮也退出巡游
  if (!st.user) return;
  e.preventDefault();
  st.goalRadius = clamp(st.goalRadius * Math.exp(e.deltaY * 0.0011), MIN_D, MAX_D);
}

/* ------------------------------------------------------- 飞抵动画 */

// id=0 全景鸟瞰；id=1..8 用 ZONES[id-1] 观景位/焦点
export function flyTo(id) {
  const w = ctxRef.world;
  if (w.tour && w.tour.active && w.tour.exit) w.tour.exit();
  const zones = ctxRef.zones || ZONES;
  const z = (id >= 1 && id <= 8) ? zones[id - 1] : null;
  const t1 = z
    ? new THREE.Vector3(z.pos[0], z.pos[1] || 0, z.pos[2])
    : new THREE.Vector3(0, 0, 8);
  const p1 = z
    ? new THREE.Vector3(z.cam[0], z.cam[1], z.cam[2])
    : new THREE.Vector3(0, 48, 66); // 全景鸟瞰
  // 目标落地约束（防穿地）
  const gh = groundHeight ? groundHeight(t1.x, t1.z) : -1.2;
  const minY = Math.max(gh + 0.8, -1.2);
  if (t1.y < minY) t1.y = minY;

  st.flying = true;
  st.flight = {
    t: 0, dur: FLY_DUR,
    p0: camera.position.clone(),
    t0: st.target.clone(),
    p1, t1,
  };
}

function stepFlight(dt) {
  const F = st.flight;
  F.t += dt / F.dur;
  const u = Math.min(1, F.t);
  const e = easeInOutCubic(u);
  // 二次贝塞尔：起点/终点 + 上抬控制点（飞越感）
  const mid = F.p0.clone().add(F.p1).multiplyScalar(0.5);
  mid.y += Math.min(24, 5 + F.p0.distanceTo(F.p1) * 0.09);
  const inv = 1 - e;
  const pos = F.p0.clone().multiplyScalar(inv * inv)
    .addScaledVector(mid, 2 * inv * e)
    .addScaledVector(F.p1, e * e);
  st.target.copy(F.t0).lerp(F.t1, e);
  camera.position.copy(pos);
  camera.lookAt(st.target);

  if (u >= 1) {
    st.flying = false; st.flight = null;
    st.target.copy(F.t1); st.targetGoal.copy(F.t1);
    camera.position.copy(F.p1);
    camera.lookAt(F.t1);
    syncFromCamera();
    setUserControl(true);
  }
}

/* ------------------------------------------------------- 对外接口 */

export function setUserControl(b) {
  st.user = !!b;
  if (st.user && !st.flying) syncFromCamera(); // 恢复时无缝接回轨道
}
export function currentTarget() { return st.target; }

// 供 tour.js 每帧写入相机位姿（同时更新内部焦点，退出巡游后无跳变）
export function setView(pos, look) {
  camera.position.copy(pos);
  st.target.copy(look);
  st.targetGoal.copy(look);
  camera.lookAt(look);
  syncFromCamera();
}

/* ------------------------------------------------------- 模块入口 */

export function init(ctx) {
  ctxRef = ctx;
  camera = ctx.camera;
  const t = ctx.world.mods['terrain'];
  if (t && typeof t.groundHeight === 'function') groundHeight = t.groundHeight;

  // 以 main.js 初始位姿建立轨道状态
  st.target.set(0, 1, 40);
  st.targetGoal.copy(st.target);
  syncFromCamera();

  // 输入挂到 canvas（名牌等 DOM 在 canvas 之上，不会触发拖拽）
  const el = ctx.renderer.domElement;
  el.addEventListener('pointerdown', onPointerDown);
  el.addEventListener('pointermove', onPointerMove);
  el.addEventListener('pointerup', onPointerUp);
  el.addEventListener('pointercancel', onPointerUp);
  el.addEventListener('wheel', onWheel, { passive: false });

  // 注册到总线：world.camera = THREE 相机，并附加控制方法（labels/tour 用）
  ctx.world.camera = camera;
  ctx.world.flyTo = flyTo;
  camera.setUserControl = setUserControl;
  camera.currentTarget = currentTarget;
  camera.setView = setView;
}

export function update(dt) {
  if (st.flying) stepFlight(dt);
  else if (st.user && !(ctxRef.world.tour && ctxRef.world.tour.active)) {
    // 阻尼缓动
    const k = 1 - Math.exp(-dt * DAMP);
    st.theta += (st.goalTheta - st.theta) * k;
    st.phi += (st.goalPhi - st.phi) * k;
    st.radius += (st.goalRadius - st.radius) * k;
    st.target.lerp(st.targetGoal, k);
    clampTarget();
    _sp.set(st.radius, st.phi, st.theta).makeSafe();
    camera.position.setFromSpherical(_sp).add(st.target);
    if (camera.position.y < st.target.y + 1) {
      camera.position.y = st.target.y + 1;
      st.radius = st.goalRadius = camera.position.distanceTo(st.target);
    }
    // 手持晃动（电影感：低频微晃，幅度随风，只有轨道控制时）
    const t = ctxRef.U.uTime.value;
    const amp = 0.02 + 0.025 * ctxRef.U.uWindStrength.value;
    camera.position.x += Math.sin(t * 1.3) * amp;
    camera.position.y += Math.sin(t * 2.1 + 1.7) * amp * 0.6;
    camera.position.z += Math.sin(t * 1.7 + 3.1) * amp;
    camera.lookAt(st.target.x + Math.sin(t * 1.1) * 0.02, st.target.y, st.target.z + Math.cos(t * 1.4) * 0.02);
  }
  // 巡游/飞抵时相机由对应模块直接写位姿；这里始终同步共享 uniform uCamPos
  ctxRef.U.uCamPos.value.copy(camera.position);
}
