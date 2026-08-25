// 相机：场景状态机（自由漫游 / 星球聚焦 / 自动巡航）+ 电影感运镜
// 单一事实来源：相机球坐标围绕 target 旋转；聚焦星球时 target 平滑吸附到星球
// 同时驱动 DOF 对焦/光圈（最佳实践 3.6 相机四件套）

import * as THREE from 'three';
import { CAMERA, ALL_BODIES, BODY_BY_ID } from './config.js';
import { U, CamState } from './uniforms.js';

export function createCamera(camera, opts) {
  const bodyPos = opts.bodyPos;        // (id) -> Vector3 实时位置
  const onFocus = opts.onFocus || (() => {});
  const bodies = opts.bodies || ALL_BODIES;

  // 球坐标状态（带阻尼，保证运镜顺滑）
  const st = {
    target: new THREE.Vector3(...CAMERA.home.target),
    radius: CAMERA.home.radius,
    theta: CAMERA.home.theta,
    phi: CAMERA.home.phi,
  };
  const damp = { t: st.target.clone(), r: st.radius, th: st.theta, ph: st.phi };

  const S = {
    mode: 'free',          // free | orbit
    focusId: null,
    idle: 0,
    cruise: false,
    cruiseTimer: 0,
    cruiseIndex: 0,
    focusBody: null,       // 聚焦天体 def
    presenting: false,     // 自动对齐到展示位（平滑，不甩角）
    presentT: 0,
  };

  const _fwd = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);
  const _dir = new THREE.Vector3();

  function focusOn(id) {
    const def = BODY_BY_ID[id];
    if (!def) return;
    S.mode = 'orbit';
    S.focusId = id;
    S.focusBody = def;
    // 相机平滑自动对齐到"朝阳展示位"（受光面朝相机，电影感登场）
    S.presenting = true;
    S.presentT = 2.6;
    S.idle = 0;
    if (S.cruise) S.cruiseTimer = 6;
    onFocus(id);
  }

  function release() {
    if (S.mode === 'free') return;
    S.mode = 'free';
    S.focusId = null;
    S.focusBody = null;
    onFocus(null);
  }

  function setCruise(on) {
    S.cruise = on;
    S.cruiseTimer = 0.2;
    S.cruiseIndex = 0;
    if (on) focusOn(bodies[0].id);
    else if (S.mode === 'orbit' && S.cruise) release();
  }

  function update(dt, input) {
    const dragK = st.radius * 0.00010;
    const dragX = input.state.dragX, dragY = input.state.dragY;
    const wheel = input.state.wheel;
    const pinch = input.state.pinch;
    input.state.dragX = 0; input.state.dragY = 0;
    input.state.wheel = 0; input.state.pinch = 0;

    const dragUsed = Math.abs(dragX) + Math.abs(dragY) > 0.5 || Math.abs(wheel) > 1;
    if (dragUsed) S.presenting = false;   // 用户拖动即接管视角
    S.idle = dragUsed ? 0 : S.idle + dt;

    if (S.mode === 'orbit' && S.focusBody) {
      // 平滑自动对齐到展示位（受光面朝相机）
      if (S.presenting) {
        S.presentT -= dt;
        const sp = 1 - Math.pow(0.03, dt);
        st.theta += (CAMERA.present.theta - st.theta) * sp;
        st.phi += (CAMERA.present.phi - st.phi) * sp;
        if (S.presentT <= 0) S.presenting = false;
      }
      // 平滑吸附到星球实时位置
      const p = bodyPos(S.focusId);
      damp.t.lerp(p, 1 - Math.pow(0.001, dt));
      st.target.copy(damp.t);
      // 半径钳制在星球尺度
      const minR = S.focusBody.radius * CAMERA.minPlanetRadius;
      const maxR = S.focusBody.radius * 14;
      st.radius = Math.max(minR, Math.min(maxR, st.radius));
      // 空闲自动缓摆（轨道感）
      if (S.idle > 1.2) st.theta += dt * 0.10;
    } else {
      // 自由漫游：WASD 平移 target
      const moveSpeed = st.radius * 0.75;
      camera.getWorldDirection(_fwd);
      _right.crossVectors(_fwd, _up).normalize();
      _fwd.y = 0; _fwd.normalize();
      const mx = input.state.moveX, my = input.state.moveY;
      if (mx || my) {
        st.target.addScaledVector(_right, mx * moveSpeed * dt);
        st.target.addScaledVector(_fwd, my * moveSpeed * dt);
        S.idle = 0;
      }
      // 边界回弹
      const tl = st.target.length();
      if (tl > CAMERA.bounds) {
        st.target.multiplyScalar(CAMERA.bounds / tl);
      }
      // 空闲缓摆
      if (S.idle > 3 && !S.cruise) st.theta += dt * CAMERA.orbitSlow;
    }

    // 旋转 / 缩放
    st.theta -= dragX * dragK;
    st.phi -= dragY * dragK;
    st.phi = Math.max(0.12, Math.min(Math.PI - 0.12, st.phi));
    st.radius *= Math.exp(-wheel * 0.0011);
    st.radius *= Math.exp(pinch * 0.012);
    st.radius = Math.max(CAMERA.minRadius, Math.min(CAMERA.maxRadius, st.radius));

    // 阻尼逼近（电影感）
    const k = 1 - Math.pow(0.0018, dt);
    damp.r += (st.radius - damp.r) * k;
    damp.th += (st.theta - damp.th) * k;
    damp.ph += (st.phi - damp.ph) * k;

    // 计算相机位置
    const r = damp.r, th = damp.th, ph = damp.ph;
    _dir.set(
      r * Math.sin(ph) * Math.sin(th),
      r * Math.cos(ph),
      r * Math.sin(ph) * Math.cos(th)
    );
    camera.position.copy(st.target).add(_dir);
    camera.lookAt(st.target);

    // DOF 对焦 / 光圈（宏观无景深，聚焦特写开光圈出散景）
    const focusDist = r;
    U.uFocus.value = focusDist;
    U.uAperture.value = S.mode === 'orbit' ? 0.9 * U.uDof.value : 0;
    CamState.focusDist = focusDist;
    CamState.mode = S.mode;
    CamState.target = S.focusBody ? { id: S.focusId, radius: S.focusBody.radius } : null;

    // 巡航调度
    if (S.cruise) {
      S.cruiseTimer -= dt;
      if (S.cruiseTimer <= 0) {
        S.cruiseIndex = (S.cruiseIndex + 1) % bodies.length;
        focusOn(bodies[S.cruiseIndex].id);
        S.cruiseTimer = 7;
      }
    }
  }

  return { focusOn, release, setCruise, update, getState: () => S };
}
