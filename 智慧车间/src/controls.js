// WS.Controls：相机环绕控制（旋转 / 缩放 / 平移 / 平滑聚焦）
(function (WS) {
  'use strict';
  const T = THREE;
  const Controls = {
    camera: null, dom: null,
    target: new T.Vector3(0, 1, 0),
    theta: 0.6, phi: 1.05, radius: 30,
    minPhi: 0.15, maxPhi: 1.45, minR: 6, maxR: 70,
    _drag: null, _focus: null,
    attach(camera, dom) {
      Controls.camera = camera;
      Controls.dom = dom;
      dom.addEventListener('pointerdown', onDown);
      dom.addEventListener('pointermove', onMove);
      dom.addEventListener('pointerup', onUp);
      dom.addEventListener('wheel', onWheel, { passive: false });
      dom.addEventListener('contextmenu', e => e.preventDefault());
    },
    update(dt) {
      if (Controls._focus) {
        const f = Controls._focus;
        Controls.target.lerp(f.target, Math.min(1, dt * 4));
        Controls.radius = WS.U.lerp(Controls.radius, f.radius, Math.min(1, dt * 4));
        if (Controls.target.distanceTo(f.target) < 0.15 && Math.abs(Controls.radius - f.radius) < 0.15) Controls._focus = null;
      }
      const c = Controls.camera;
      const sp = Math.sin(Controls.phi), cp = Math.cos(Controls.phi);
      c.position.set(
        Controls.target.x + Controls.radius * sp * Math.sin(Controls.theta),
        Controls.target.y + Controls.radius * cp,
        Controls.target.z + Controls.radius * sp * Math.cos(Controls.theta)
      );
      c.lookAt(Controls.target);
    },
    frame(pos, radius) {
      Controls._focus = { target: pos.clone(), radius: radius || 8 };
    },
    reset() {
      Controls.target.set(0, 1, 0);
      Controls.radius = 30; Controls.theta = 0.6; Controls.phi = 1.05;
      Controls._focus = null;
    },
    pan(dx, dy) {
      const c = Controls.camera;
      const fwd = new T.Vector3();
      c.getWorldDirection(fwd);
      const right = new T.Vector3().crossVectors(fwd, new T.Vector3(0, 1, 0)).normalize();
      const up = new T.Vector3(0, 1, 0);
      const s = Controls.radius * 0.0016;
      Controls.target.addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
    },
    probe() { return { asserts: { camera: !!Controls.camera } }; },
  };
  function onDown(e) {
    Controls._drag = { x: e.clientX, y: e.clientY, button: e.button };
    try { Controls.dom.setPointerCapture(e.pointerId); } catch (e) { /* noop */ }
  }
  function onMove(e) {
    if (!Controls._drag) return;
    const dx = e.clientX - Controls._drag.x;
    const dy = e.clientY - Controls._drag.y;
    if (Controls._drag.button === 0) {
      Controls.theta -= dx * 0.005;
      Controls.phi = WS.U.clamp(Controls.phi - dy * 0.005, Controls.minPhi, Controls.maxPhi);
    } else if (Controls._drag.button === 2) {
      Controls.pan(dx, dy);
    }
    Controls._drag.x = e.clientX;
    Controls._drag.y = e.clientY;
  }
  function onUp() { Controls._drag = null; }
  function onWheel(e) {
    e.preventDefault();
    Controls.radius = WS.U.clamp(Controls.radius * (1 + e.deltaY * 0.001), Controls.minR, Controls.maxR);
  }
  WS.Controls = Controls;
})(window.WS = window.WS || {});
