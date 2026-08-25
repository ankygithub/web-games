// WS.Ticker：分级 Ticker（always 层暂停仍走，dynamic 层随暂停冻结）
(function (WS) {
  'use strict';
  const layers = { always: [], dynamic: [] };
  function add(fn, mode) {
    layers[mode === 'always' ? 'always' : 'dynamic'].push(fn);
  }
  function update(dt, t, forced) {
    const runDyn = forced || !WS.Env.paused;
    for (const fn of layers.always) fn(dt, t);
    if (runDyn) for (const fn of layers.dynamic) fn(dt, t);
  }
  function clear() { layers.always.length = 0; layers.dynamic.length = 0; }
  WS.Ticker = { add, update, clear };
})(window.WS = window.WS || {});
