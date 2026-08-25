// WS.Detail：点击设备详情卡 + 相机聚焦
(function (WS) {
  'use strict';
  const T = THREE;
  const Detail = {
    el: null, current: null,
    build(container) {
      const el = document.createElement('div');
      el.className = 'ws-detail';
      el.style.display = 'none';
      el.innerHTML = '<div class="ws-detail-close">×</div><div class="ws-detail-body"></div>';
      el.querySelector('.ws-detail-close').onclick = () => Detail.hide();
      container.appendChild(el);
      Detail.el = el;
    },
    show(id) {
      const st = WS.Sim.getStation(id);
      if (!st) return;
      Detail.current = id;
      const n = WS.Layout.line[WS.Layout.stationIndex[id]];
      const col = WS.Sim.statusColor(st.status);
      const hex = '#' + col.toString(16).padStart(6, '0');
      const lastAlarm = WS.Sim.alarms.filter(a => a.id === id).slice(-1)[0];
      Detail.el.querySelector('.ws-detail-body').innerHTML =
        '<div class="ws-detail-title"><span class="ws-dot" style="background:' + hex + '"></span>' + n.name + '</div>' +
        '<div class="ws-detail-rows">' +
        '<div><span>状态</span><b>' + st.status + '</b></div>' +
        '<div><span>工序</span><b>' + n.kind + '</b></div>' +
        '<div><span>节拍</span><b>' + st.cycle.toFixed(1) + 's</b></div>' +
        '<div><span>周期进度</span><b>' + (st._cycleProg * 100).toFixed(0) + '%</b></div>' +
        '<div><span>最近告警</span><b>' + (lastAlarm ? lastAlarm.msg : '无') + '</b></div>' +
        '</div>';
      Detail.el.style.display = 'block';
      WS.Controls.frame(new T.Vector3(n.pos[0], 1.5, n.pos[2]), 7);
    },
    hide() {
      Detail.current = null;
      Detail.el.style.display = 'none';
    },
    probe() { return { asserts: { built: !!Detail.el } }; },
  };
  WS.Detail = Detail;
})(window.WS = window.WS || {});
