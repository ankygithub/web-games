// WS.Geo：几何工具（便捷构造）
(function (WS) {
  'use strict';
  const T = THREE;
  const Geo = {
    box(w, h, d, mat) { return new T.Mesh(new T.BoxGeometry(w, h, d), mat); },
    cyl(rt, rb, h, mat, seg) { return new T.Mesh(new T.CylinderGeometry(rt, rb, h, seg || 16), mat); },
    sphere(r, mat, seg) { return new T.Mesh(new T.SphereGeometry(r, seg || 20, seg || 20), mat); },
  };
  WS.Geo = Geo;
})(window.WS = window.WS || {});
