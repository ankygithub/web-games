// WS.HUD：顶部数据看板（HTML overlay）
(function (WS) {
  'use strict';
  const HUD = {
    el: null, els: {},
    build(container) {
      const el = document.createElement('div');
      el.className = 'ws-hud';
      el.innerHTML =
        '<div class="ws-hud-title">智慧车间 · 生产流程可视化</div>' +
        '<div class="ws-hud-metrics">' +
        '<div><span>OEE</span><b data-k="oee">--</b></div>' +
        '<div><span>产量</span><b data-k="prod">--</b></div>' +
        '<div><span>节拍</span><b data-k="cyc">--</b></div>' +
        '<div><span>WIP</span><b data-k="wip">--</b></div>' +
        '<div><span>告警</span><b data-k="alarm">--</b></div>' +
        '</div>' +
        '<div class="ws-hud-alarms" data-k="alarms"></div>' +
        '<div class="ws-hud-hint">左键环绕 · 滚轮缩放 · 右键平移 · 点击设备看详情 · 空格暂停</div>';
      container.appendChild(el);
      HUD.el = el;
      HUD.els = {
        oee: el.querySelector('[data-k=oee]'),
        prod: el.querySelector('[data-k=prod]'),
        cyc: el.querySelector('[data-k=cyc]'),
        wip: el.querySelector('[data-k=wip]'),
        alarm: el.querySelector('[data-k=alarm]'),
        alarms: el.querySelector('[data-k=alarms]'),
      };
    },
    update() {
      const m = WS.Sim.metrics;
      HUD.els.oee.textContent = (m.oee * 100).toFixed(1) + '%';
      HUD.els.prod.textContent = Math.round(m.production);
      HUD.els.cyc.textContent = m.cycleAvg ? m.cycleAvg.toFixed(1) + 's' : '--';
      HUD.els.wip.textContent = m.wip;
      HUD.els.alarm.textContent = WS.Sim.alarms.length;
      const last = WS.Sim.alarms[WS.Sim.alarms.length - 1];
      HUD.els.alarms.textContent = WS.Env.paused ? '⏸ 已暂停' : (last ? '最近：' + last.msg : '');
    },
    probe() { return { asserts: { built: !!HUD.el } }; },
  };
  WS.HUD = HUD;
})(window.WS = window.WS || {});
