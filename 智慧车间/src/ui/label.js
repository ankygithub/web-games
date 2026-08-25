// WS.Label：设备铭牌（HTML 投影定位）
(function (WS) {
  'use strict';
  const T = THREE;
  const Label = {
    els: new Map(),
    build(container) {
      for (const node of WS.Layout.line) {
        const el = document.createElement('div');
        el.className = 'ws-label';
        el.innerHTML = '<span class="ws-label-dot"></span><span class="ws-label-text"></span>';
        container.appendChild(el);
        Label.els.set(node.id, el);
      }
    },
    update(camera) {
      const v = new T.Vector3();
      for (const [id, el] of Label.els) {
        const n = WS.Layout.line[WS.Layout.stationIndex[id]];
        const st = WS.Sim.getStation(id);
        v.set(n.pos[0], n.pos[1] + 3.7, n.pos[2]).project(camera);
        if (v.z > 1) { el.style.display = 'none'; continue; }
        const col = WS.Sim.statusColor(st ? st.status : 'idle');
        const hex = '#' + col.toString(16).padStart(6, '0');
        el.style.display = 'flex';
        el.style.left = ((v.x + 1) / 2 * 100).toFixed(2) + '%';
        el.style.top = ((-v.y + 1) / 2 * 100).toFixed(2) + '%';
        el.querySelector('.ws-label-dot').style.background = hex;
        el.querySelector('.ws-label-text').textContent = (st ? st.name : n.name) + ' · ' + (st ? st.status : 'idle');
      }
    },
    probe() { return { asserts: { built: Label.els.size === WS.Layout.line.length } }; },
  };
  WS.Label = Label;
})(window.WS = window.WS || {});
