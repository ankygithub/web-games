// WS.Mat：材质注册表（按 key 缓存共享，低 draw call）
(function (WS) {
  'use strict';
  const cache = new Map();
  function std(color, o) {
    o = o || {};
    const k = 'std|' + color + '|' + (o.rough !== undefined ? o.rough : 0.72) + '|' + (o.metal !== undefined ? o.metal : 0.15) + '|' + (!!o.flat);
    if (cache.has(k)) return cache.get(k);
    const m = new THREE.MeshStandardMaterial({
      color: color,
      roughness: o.rough !== undefined ? o.rough : 0.72,
      metalness: o.metal !== undefined ? o.metal : 0.15,
      flatShading: !!o.flat,
    });
    cache.set(k, m);
    return m;
  }
  function basic(color, o) {
    o = o || {};
    const k = 'basic|' + color + '|' + (o.opacity !== undefined ? o.opacity : 1);
    if (cache.has(k)) return cache.get(k);
    const m = new THREE.MeshBasicMaterial({
      color: color, transparent: !!o.transparent,
      opacity: o.opacity !== undefined ? o.opacity : 1,
    });
    cache.set(k, m);
    return m;
  }
  function clear() { cache.clear(); }
  WS.Mat = { std, basic, clear };
})(window.WS = window.WS || {});
