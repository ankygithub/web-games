// WS.Floor：厂房地面 / 网格 / 分区
(function (WS) {
  'use strict';
  const T = THREE;
  const Floor = {
    group: null,
    build() {
      const g = new T.Group();
      const L = WS.Layout.floor;
      const ground = new T.Mesh(
        new T.PlaneGeometry(L.w, L.d),
        WS.Mat.std(L.bg, { rough: 0.95, metal: 0 })
      );
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      g.add(ground);
      // 网格线（内置 GridHelper）
      const grid = new T.GridHelper(L.w, Math.round(L.w / L.grid), 0x2c4a6b, 0x22344a);
      grid.position.y = 0.03;
      g.add(grid);
      // 中央通道分区线（X 向两条淡色线，示意工位带/仓储带）
      for (const z of [-10, 10]) {
        const line = new T.Mesh(
          new T.BoxGeometry(L.w, 0.02, 0.12),
          WS.Mat.basic(0x2c6e9e, { transparent: true, opacity: 0.5 })
        );
        line.position.set(0, 0.05, z);
        g.add(line);
      }
      Floor.group = g;
      return g;
    },
    probe() { return { asserts: { built: !!Floor.group } }; },
  };
  WS.Floor = Floor;
})(window.WS = window.WS || {});
