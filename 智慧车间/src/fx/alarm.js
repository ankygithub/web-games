// WS.Alarm：告警特效（红色光柱 + 脉冲）
(function (WS) {
  'use strict';
  const T = THREE;
  const Alarm = {
    beams: new Map(),
    build(scene) {
      for (const node of WS.Layout.line) {
        const beam = new T.Mesh(
          new T.CylinderGeometry(0.45, 0.45, 7, 12, 1, true),
          new T.MeshBasicMaterial({ color: 0xff5d5d, transparent: true, opacity: 0.5, side: T.DoubleSide, depthWrite: false })
        );
        beam.visible = false;
        beam.renderOrder = 5;
        scene.add(beam);
        Alarm.beams.set(node.id, beam);
      }
    },
    update(t) {
      for (const [id, beam] of Alarm.beams) {
        const st = WS.Sim.getStation(id);
        const on = st && (st.status === 'fault' || st.status === 'alarm');
        beam.visible = !!on;
        if (on) {
          const n = WS.Layout.line[WS.Layout.stationIndex[id]];
          beam.position.set(n.pos[0], 3.6, n.pos[2]);
          beam.material.opacity = 0.42 + 0.25 * Math.sin(t * 5);
        }
      }
    },
    probe() { return { asserts: { beams: Alarm.beams.size === WS.Layout.line.length } }; },
  };
  WS.Alarm = Alarm;
})(window.WS = window.WS || {});
