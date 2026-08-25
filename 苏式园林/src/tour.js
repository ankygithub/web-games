// ============================================================================
// tour.js —— 自动巡游。
// 用 8 区观景位 + 池畔/桥畔关键点构造闭合 CatmullRomCurve3，沿曲线匀速推进
// （约 140s 一圈），相机 lookAt 到曲线前方一点。
//
// 输入约定（与 camera.js 协商一致）：
//   · 巡游开启时调用 world.camera.setUserControl(false) 关闭轨道控制；
//     每帧通过 world.camera.setView(pos, look) 写入相机位姿（同时更新相机内部
//     焦点，退出巡游后轨道无缝接回，无跳变）；关闭时 setUserControl(true)。
//   · 用户在任意拖拽/滚轮输入时，由 camera.js 检测 world.tour.active 并调用
//     world.tour.exit() 自动退出巡游。
// ============================================================================
import * as THREE from 'three';
import { ZONES } from './config.js';

let ctxRef = null;
let curve = null;
let pathLen = 1;
let groundHeight = null;

const SPEED_RATE = 140; // 一圈时长 (s)
const st = { active: false, t: 0 };

const _pos = new THREE.Vector3();
const _look = new THREE.Vector3();

export function toggle() { st.active ? exit() : start(); }
export function exit() {
  if (!st.active) return;
  st.active = false;
  const cam = ctxRef.world.camera;
  if (cam && cam.setUserControl) cam.setUserControl(true); // 恢复轨道控制
}
export function getActive() { return st.active; }

function start() {
  st.active = true;
  st.t = 0;
  const cam = ctxRef.world.camera;
  if (cam && cam.setUserControl) cam.setUserControl(false); // 关闭用户控制
  // 从当前位置平滑进入路径最近点
  const p = ctxRef.camera.position;
  let best = 0, bd = Infinity;
  const _p = new THREE.Vector3();
  for (let i = 0; i <= 120; i++) {
    curve.getPointAt(i / 120, _p);
    const d = _p.distanceToSquared(p);
    if (d < bd) { bd = d; best = i / 120; }
  }
  st.t = best * pathLen;
}

export function init(ctx) {
  ctxRef = ctx;
  const t = ctx.world.mods['terrain'];
  if (t && typeof t.groundHeight === 'function') groundHeight = t.groundHeight;

  // 巡游路径：8 区观景位（按区序）+ 池畔/桥畔关键点，闭合平滑
  const zones = ctx.zones || ZONES;
  const pts = [];
  for (const z of zones) {
    pts.push(new THREE.Vector3(z.cam[0], z.cam[1], z.cam[2]));
  }
  pts.push(new THREE.Vector3(0, 3, 24));   // 池南岸·石舫畔
  pts.push(new THREE.Vector3(-18, 3, 6));  // 池西岸·水心亭桥畔
  pts.push(new THREE.Vector3(20, 3, -6));  // 池东岸·水榭廊畔
  curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.6);
  pathLen = curve.getLength();

  // 注册到总线
  ctxRef.world.tour = { toggle, exit, get active() { return st.active; } };
}

export function update(dt) {
  if (!st.active) return;
  st.t += dt * (pathLen / SPEED_RATE);
  if (st.t >= pathLen) st.t -= pathLen;
  const u = st.t / pathLen;
  curve.getPointAt(u, _pos);
  curve.getPointAt((u + 0.02) % 1, _look);

  // 防穿地：路径点 y 不低于地面 +1（池内 groundHeight 为 -1.5，安全）
  if (groundHeight) {
    const gh = groundHeight(_pos.x, _pos.z);
    if (_pos.y < gh + 1) _pos.y = gh + 1;
  }

  const cam = ctxRef.world.camera;
  if (cam && cam.setView) {
    cam.setView(_pos, _look); // 写入位姿 + 同步内部焦点（与轨道一致）
  } else {
    // 兜底：直接移动相机（不刷新轨道状态，退出时可能有一瞬复位）
    const c = ctxRef.camera;
    c.position.copy(_pos);
    c.lookAt(_look);
  }
}
