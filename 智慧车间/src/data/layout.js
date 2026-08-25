// WS.Layout：LAYOUT 数据表（唯一真源，驱动一切）
(function (WS) {
  'use strict';
  const T = THREE;
  const Layout = {
    floor: { w: 62, d: 40, grid: 4, bg: 0x141b26 },
    // 产线节点（serpentine：底边向右 → 右侧向下 → 顶边向左）
    line: [
      { id: 'raw',  kind: 'raw',  name: '原料仓',     pos: [-24, 0, 15], cycle: 2.2 },
      { id: 'load', kind: 'load', name: '上料机械臂', pos: [-13, 0, 15], cycle: 1.6 },
      { id: 'cnc1', kind: 'cnc',  name: '加工中心#1', pos: [0, 0, 15],   cycle: 2.6 },
      { id: 'cnc2', kind: 'cnc',  name: '加工中心#2', pos: [11, 0, 15],  cycle: 2.6 },
      { id: 'cnc3', kind: 'cnc',  name: '加工中心#3', pos: [22, 0, 15],  cycle: 2.6 },
      { id: 'qc',   kind: 'qc',   name: '质检台',     pos: [25, 0, 5],   cycle: 2.0 },
      { id: 'asm1', kind: 'asm',  name: '装配臂#1',   pos: [25, 0, -6],  cycle: 2.4 },
      { id: 'asm2', kind: 'asm',  name: '装配臂#2',   pos: [16, 0, -15], cycle: 2.4 },
      { id: 'pal',  kind: 'pal',  name: '码垛下线',   pos: [5, 0, -15],  cycle: 1.8 },
      { id: 'fin',  kind: 'fin',  name: '成品仓',     pos: [-8, 0, -15], cycle: 1.0 },
    ],
    agvLoop: [
      [-28, 0, 18], [-28, 0, -18], [28, 0, -18], [28, 0, 18],
    ],
    board: { pos: [0, 7.5, 0] },
    shift: { period: 120 },
    conveyor: null,   // 运行期构建
    nodeU: [],        // 各节点按弧长的曲线参数（0..1）
    stationIndex: {},
    // 由 line 顺序生成传送带曲线（raw->fin 全程）与节点弧长参数
    buildCurves() {
      const pts = Layout.line.map(n => new THREE.Vector3(n.pos[0], n.pos[1] + 0.5, n.pos[2]));
      Layout.conveyor = new T.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
      const n = Layout.line.length;
      Layout.nodeU = [];
      for (let i = 0; i < n; i++) {
        Layout.nodeU.push(Layout.conveyor.getUtoTmapping(i / (n - 1)));
      }
      return Layout.conveyor;
    },
  };
  Layout.line.forEach((n, i) => { Layout.stationIndex[n.id] = i; });
  WS.Layout = Layout;
})(window.WS = window.WS || {});
