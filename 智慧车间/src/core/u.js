// WS.U：数学与确定性随机工具
(function (WS) {
  'use strict';
  const U = {
    clamp(x, a, b) { return x < a ? a : (x > b ? b : x); },
    lerp(a, b, t) { return a + (b - a) * t; },
    // mulberry32：确定性 PRNG
    rand01(seed) {
      let t = (seed += 0x6D2B79F5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    // 返回可连续调用的确定性随机函数
    makeRng(seed) {
      let s = seed >>> 0;
      return () => U.rand01(s++);
    },
    smoothstep(a, b, x) {
      const t = U.clamp((x - a) / (b - a), 0, 1);
      return t * t * (3 - 2 * t);
    },
  };
  WS.U = U;
})(window.WS = window.WS || {});
