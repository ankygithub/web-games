// ============================================================================
// labels.js —— DOM 景点名牌。
// 为 ZONES 1..8 各建一个 .lab 元素（icon+name）插入 #labels，点击 → world.flyTo(id)。
// 每帧把 zone.pos 世界坐标投影到屏幕并设置 left/top；相机后方或出屏或过远则隐藏。
// 距当前焦点（world.camera.currentTarget()）最近的 zone 加 .cur 高亮。
// 样式由 index.html 定义（.lab/.cur/#labels.hide），本模块不改 CSS。
// ============================================================================
import * as THREE from 'three';
import { ZONES } from './config.js';

let ctxRef = null;
const els = [];
let hidden = false; // true=隐藏（#labels.hide）

const _wp = new THREE.Vector3(); // zone 世界坐标
const _off = new THREE.Vector3(); // 相对相机偏移
const _fwd = new THREE.Vector3(); // 相机前向
const _ndc = new THREE.Vector3(); // 投影后 NDC

export function setVisible(b) {
  hidden = !b;
  const wrap = document.getElementById('labels');
  if (wrap) wrap.classList.toggle('hide', hidden);
}
export function toggle() { setVisible(hidden); }

export function init(ctx) {
  ctxRef = ctx;
  const zones = ctx.zones || ZONES;
  const wrap = document.getElementById('labels');
  if (!wrap) return;
  zones.forEach((z) => {
    const el = document.createElement('div');
    el.className = 'lab';
    el.innerHTML = `<span class="ic">${z.icon}</span>${z.name}`;
    el.addEventListener('click', () => {
      // 点击名牌 → 飞抵（flyTo 内部会先退出巡游）
      ctxRef.world.flyTo && ctxRef.world.flyTo(z.id);
    });
    wrap.appendChild(el);
    els.push(el);
  });

  // 注册到总线供 controls（setLabels/toggleLabels）调用
  ctxRef.world.labels = { toggle, setVisible, get active() { return !hidden; } };
  hidden = false;
  wrap.classList.remove('hide');
}

export function update() {
  if (hidden || els.length === 0) return;
  const cam = ctxRef.camera;
  cam.updateMatrixWorld(); // 保证投影矩阵与世界矩阵最新
  cam.getWorldDirection(_fwd);
  const zones = ctxRef.zones || ZONES;
  const w = window.innerWidth, h = window.innerHeight;
  const camPos = cam.position;

  // 当前焦点（巡游/飞抵/轨道都更新，用于最近名牌高亮）
  const ct = (ctxRef.world.camera && ctxRef.world.camera.currentTarget)
    ? ctxRef.world.camera.currentTarget() : null;

  let best = -1, bestD = Infinity;
  for (let i = 0; i < els.length; i++) {
    const el = els[i];
    const z = zones[i];
    _wp.set(z.pos[0], z.pos[1] || 0, z.pos[2]);
    _off.subVectors(_wp, camPos);
    const dist = _off.length();
    // 相机后方（与相机前向夹角>90°）或过远 → 隐藏
    let show = !(_off.dot(_fwd) < 0) && dist <= 150;
    if (show) {
      _ndc.copy(_wp).project(cam);
      if (_ndc.z < -1 || _ndc.z > 1) {           // 超出近/远裁剪面
        show = false;
      } else {
        const sx = (_ndc.x * 0.5 + 0.5) * w;
        const sy = (-_ndc.y * 0.5 + 0.5) * h;
        if (sx < -30 || sx > w + 30 || sy < -30 || sy > h + 30) {
          show = false;                          // 出屏
        } else {
          el.style.left = sx + 'px';
          el.style.top = sy + 'px';
          // 距离淡出（>130 渐隐）
          el.style.opacity = dist > 130 ? String(Math.max(0, 1 - (dist - 130) / 20)) : '1';
        }
      }
    }
    el.style.display = show ? '' : 'none';

    // 距焦点最近者记录
    if (ct) {
      const dx = z.pos[0] - ct.x, dz = z.pos[2] - ct.z;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
  }
  // 高亮 .cur：距当前焦点最近的 zone
  for (let i = 0; i < els.length; i++) {
    els[i].classList.toggle('cur', i === best);
  }
}
