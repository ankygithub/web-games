// WS.Conveyor：传送带（视觉）+ 托盘物料流（确定性节拍）
(function (WS) {
  'use strict';
  const T = THREE;
  const Conveyor = {
    curve: null,
    pallets: [],
    group: null,
    build(scene) {
      Conveyor.curve = WS.Layout.buildCurves();
      const g = new T.Group();
      Conveyor.group = g;
      // 沿曲线铺设窄带（分段，方向对齐切线）
      const n = 60;
      const dir = new T.Vector3();
      const zAxis = new T.Vector3(0, 0, 1);
      let prev = Conveyor.curve.getPointAt(0);
      for (let i = 1; i <= n; i++) {
        const p = Conveyor.curve.getPointAt(i / n);
        const len = prev.distanceTo(p);
        const seg = new T.Mesh(
          new T.BoxGeometry(1.0, 0.14, len),
          WS.Mat.std(0x22334a, { rough: 0.85 })
        );
        seg.position.copy(prev).lerp(p, 0.5);
        seg.position.y += 0.08;
        dir.subVectors(p, prev).normalize();
        seg.quaternion.setFromUnitVectors(zAxis, dir);
        seg.castShadow = true;
        g.add(seg);
        prev.copy(p);
      }
      scene.add(g);
      // 托盘：初始沿全线均匀分布 + 每托盘确定性随机速度/驻留系数（打散成串）
      const palletCount = 6;
      for (let i = 0; i < palletCount; i++) {
        const pal = new T.Group();
        const tray = new T.Mesh(new T.BoxGeometry(0.9, 0.12, 0.7), WS.Mat.std(0x8a6a3b, { rough: 0.9 }));
        tray.position.y = 0.1; pal.add(tray);
        const load = new T.Mesh(new T.BoxGeometry(0.6, 0.4, 0.5), WS.Mat.std(0x6a7a52, { rough: 0.9 }));
        load.position.y = 0.36; pal.add(load);
        scene.add(pal);
        const rng = WS.U.makeRng((WS.Env.seed ^ (0x1000 + i * 7919)) >>> 0);
        const ni = Math.round(i * (WS.Layout.line.length - 1) / (palletCount - 1));
        Conveyor.pallets.push({
          obj: pal, _idx: i,
          nodeIdx: Math.min(ni, WS.Layout.line.length - 2), segT: 0,
          speed: 0.72 * (0.85 + 0.3 * rng()),
          dwellK: 0.5 + 0.5 * rng(),
          dwell: 0, arrived: false, h: 0.72,
        });
      }
    },
    reset() {
      for (const p of Conveyor.pallets) {
        p.nodeIdx = 0; p.segT = 0; p.dwell = 0; p.arrived = false; p.obj.visible = true;
      }
      for (const st of WS.Sim.stations) st.processing = false;
    },
    update(dt) {
      const L = WS.Layout.line.length;
      let wip = 0;
      for (const p of Conveyor.pallets) {
        const node = WS.Layout.line[p.nodeIdx];
        const st = WS.Sim.getStation(node.id);
        if (p.arrived) {
          // 仓库为源/汇：不驻留，直接放行
          if (node.kind === 'raw' || node.kind === 'fin') {
            p.arrived = false;
            if (p.nodeIdx >= L - 1) { p.nodeIdx = 0; p.segT = 0; }
            else { p.nodeIdx += 1; p.segT = 0; }
            continue;
          }
          // 在制：驻留在加工站的托盘计入 WIP
          wip++;
          // 加工/质检/装配站：运行才消耗驻留；故障则滞留（流程被阻断）
          if (st && st.status === 'run') {
            st.processing = true;
            p.dwell -= dt;
            if (p.dwell <= 0) {
              st.processing = false;
              p.arrived = false;
              p.nodeIdx = Math.min(L - 1, p.nodeIdx + 1);
              p.segT = 0;
            }
          }
          continue;
        }
        // 移动段（每段约 1.2~1.7s；托盘速度含个体差异，避免成串）
        p.segT += dt * p.speed;
        if (p.segT >= 1) {
          p.segT = 1;
          p.arrived = true;
          p.dwell = (st ? st.cycle * 0.8 : 0.8) * p.dwellK;
        }
        // 位置与朝向
        const u = WS.U.lerp(WS.Layout.nodeU[p.nodeIdx], WS.Layout.nodeU[Math.min(p.nodeIdx + 1, L - 1)], p.segT);
        const pt = Conveyor.curve.getPointAt(u);
        p.obj.position.set(pt.x, p.h, pt.z);
        const tan = Conveyor.curve.getTangentAt(u);
        p.obj.rotation.y = Math.atan2(tan.x, tan.z);
        wip++;
      }
      WS.Sim.metrics.wip = wip;
    },
    probe() {
      return { asserts: { pallets: Conveyor.pallets.length > 0, curve: !!Conveyor.curve, nodeU: WS.Layout.nodeU.length === WS.Layout.line.length } };
    },
  };
  WS.Conveyor = Conveyor;
})(window.WS = window.WS || {});
