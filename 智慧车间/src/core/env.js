// WS.Env：共享状态（单一事实来源）
(function (WS) {
  'use strict';
  const params = new URLSearchParams(location.search);
  const Env = {
    seed: Number(params.get('seed') || '20260825'),
    quality: params.get('q') || 'auto',
    paused: params.get('paused') === '1',
    time: 0,          // 累计秒（暂停时冻结）
    started: false,
  };
  function setPaused(v) {
    Env.paused = !!v;
    document.getElementById('hud') && (document.getElementById('hud').dataset.paused = Env.paused ? '1' : '0');
  }
  WS.Env = Env;
  WS.setPaused = setPaused;
})(window.WS = window.WS || {});
