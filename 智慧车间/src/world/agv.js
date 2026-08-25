// WS.AGV：AGV 巡线补料（循环路径 + LED 光带）
(function (WS) {
  'use strict';
  const T = THREE;
  const AGV = {
    obj: null,
    path: null,
    u: 0,
    build(scene) {
      const pts = WS.Layout.agvLoop.map(p => new T.Vector3(p[0], 0.1, p[2]));
      AGV.path = new T.CatmullRomCurve3(pts, true, 'centripetal', 0.5);
      const g = new T.Group();
      const body = new T.Mesh(new T.BoxGeometry(1.2, 0.35, 0.8), WS.Mat.std(0x12314d, { metal: 0.4 }));
      body.position.y = 0.28; body.castShadow = true; g.add(body);
      const strip = new T.Mesh(new T.BoxGeometry(1.2, 0.06, 0.3), WS.Mat.basic(0x4dd8ff));
      strip.position.set(0, 0.04, -0.2); g.add(strip);
      const crate = new T.Mesh(new T.BoxGeometry(0.5, 0.35, 0.4), WS.Mat.std(0x8a6a3b, { rough: 0.9 }));
      crate.position.y = 0.63; crate.castShadow = true; g.add(crate);
      AGV.obj = g;
      scene.add(g);
      AGV.u = 0;
    },
    update(dt) {
      if (!AGV.obj) return;
      AGV.u = (AGV.u + dt * 0.035) % 1;
      const pt = AGV.path.getPointAt(AGV.u);
      AGV.obj.position.set(pt.x, 0, pt.z);
      const tan = AGV.path.getTangentAt(AGV.u);
      AGV.obj.rotation.y = Math.atan2(tan.x, tan.z);
    },
    probe() { return { asserts: { built: !!AGV.obj } }; },
  };
  WS.AGV = AGV;
})(window.WS = window.WS || {});
