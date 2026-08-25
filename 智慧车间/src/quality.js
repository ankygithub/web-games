// WS.Quality：质量档（low/medium/high）+ URL 覆盖
(function (WS) {
  'use strict';
  const T = THREE;
  const Quality = {
    level: 'high',
    resScale: 1,
    shadows: true,
    bloom: true,
    apply(renderer) {
      const q = WS.Env.quality;
      Quality.level = (q === 'low' || q === 'medium' || q === 'high') ? q : Quality.detect();
      const cfg = {
        low: { resScale: 0.7, shadows: false, bloom: false },
        medium: { resScale: 0.85, shadows: true, bloom: true },
        high: { resScale: 1.0, shadows: true, bloom: true },
      }[Quality.level];
      Quality.resScale = cfg.resScale;
      Quality.shadows = cfg.shadows;
      Quality.bloom = cfg.bloom;
      renderer.shadowMap.enabled = Quality.shadows;
      renderer.shadowMap.type = T.PCFSoftShadowMap;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * Quality.resScale);
      return Quality;
    },
    detect() {
      const px = (window.screen.width * window.screen.height) * (window.devicePixelRatio || 1);
      return px > 4200000 ? 'high' : 'medium';
    },
  };
  WS.Quality = Quality;
})(window.WS = window.WS || {});
