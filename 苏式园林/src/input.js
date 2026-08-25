// ============================================================================
// input.js —— 输入层：物理键 → 动作名。逻辑只读 world.controls，不直接改状态。
// ============================================================================
export function bind(ctx) {
  const w = ctx.world;

  const onKey = (e) => {
    const k = e.key;
    const c = w.controls;
    if (!c) return;
    if (k >= '1' && k <= '8') { c.flyToZone(+k); return; }
    switch (k) {
      case ' ': e.preventDefault(); c.nextTime(); break;
      case 's': case 'S': c.nextSeason(); break;
      case 'w': case 'W': c.toggleWeather(); break;
      case 'r': case 'R': c.toggleTour(); break;
      case 'l': case 'L': c.toggleLabels(); break;
      case 'm': case 'M': c.toggleMute(); break;
      case 'h': case 'H': { const wu = w.mods['ui']; wu && wu.toggleHidden(); break; }
      case '0': c.flyToZone(0); break; // 全景鸟瞰（约定 0 = 全景）
      case 'Escape': { const wu = w.mods['ui']; wu && wu.togglePanel(); break; }
    }
  };
  window.addEventListener('keydown', onKey);

  // 点击画面开启音频（自动播放策略）
  const enableAudio = () => {
    if (w.audio) { w.audio.unlock && w.audio.unlock(); }
    const snd = document.getElementById('snd');
    if (snd) snd.classList.add('gone');
    window.removeEventListener('pointerdown', enableAudio);
  };
  window.addEventListener('pointerdown', enableAudio);
}
