// 输入层：鼠标拖拽 / 滚轮 / WASD / 点击拾取 / 触屏（单指旋转·双指缩放·点选）
// 只收集输入写入共享状态，由 camera.js 消费；拾取结果通过回调上抛

import * as THREE from 'three';

export function createInput(camera, dom, callbacks) {
  const state = {
    dragX: 0, dragY: 0, dragging: false,
    wheel: 0,
    moveX: 0, moveY: 0,       // WASD / 方向键
    pinch: 0,                 // 累计缩放
    pinchPrev: 0,
    downX: 0, downY: 0, downT: 0,
  };
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pointers = new Map();
  const pickables = callbacks.pickables;
  let enabled = false;        // 标题点击后才启用

  // ---- 鼠标 / 指针 ----
  dom.addEventListener('pointerdown', (e) => {
    if (!enabled) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      state.dragging = true;
      state.downX = e.clientX; state.downY = e.clientY; state.downT = performance.now();
    }
  });
  dom.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1 && state.dragging) {
      state.dragX += e.movementX || 0;
      state.dragY += e.movementY || 0;
    }
    if (pointers.size === 2) {
      const pts = [...pointers.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (state.pinchPrev) state.pinch += (state.pinchPrev - d) * 0.01;
      state.pinchPrev = d;
    }
  });
  const up = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      state.dragging = false;
      state.pinchPrev = 0;
      const dx = e.clientX - state.downX, dy = e.clientY - state.downY;
      if (Math.hypot(dx, dy) < 8 && performance.now() - state.downT < 400) {
        pick(e.clientX, e.clientY);
      }
    }
  };
  dom.addEventListener('pointerup', up);
  dom.addEventListener('pointercancel', up);

  dom.addEventListener('wheel', (e) => {
    if (!enabled) return;
    e.preventDefault();
    state.wheel += e.deltaY;
  }, { passive: false });

  // ---- 键盘 ----
  const keys = {};
  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'Escape') callbacks.onEsc && callbacks.onEsc();
    if (e.code === 'KeyH') callbacks.onTogglePanel && callbacks.onTogglePanel();
    if (e.code === 'KeyM') callbacks.onMute && callbacks.onMute();
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });

  dom.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---- 拾取 ----
  function pick(clientX, clientY) {
    ndc.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    if (hits.length) {
      const id = hits[0].object.userData.bodyId;
      if (id) callbacks.onPick && callbacks.onPick(id);
    }
  }

  // ---- 每帧 ----
  function update(dt) {
    state.moveX = (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0) - (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0);
    state.moveY = (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) - (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
  }

  function enable() { enabled = true; }
  function isEnabled() { return enabled; }

  return { state, update, enable, isEnabled };
}
