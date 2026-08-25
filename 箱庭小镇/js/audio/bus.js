/* =============================================================
   箱庭小镇
   audio/bus.js — AudioContext 唯一拥有者
                  master/compressor/reverb/send 总线拓扑 + 通用淡入淡出工具
   Classic script (no ES modules) so the page runs from file://

   拓扑（见 docs/05-音频方案.md §2 / CONTRACT §7）:
     musicBus ─┬─> master ─> compressor ─> destination
               └─> musicSend(0.55) ─┐
     ambBus  ─┬─> master            ├─> reverb(Convolver, 程序IR) ─> master(湿声)
              └─> ambSend(0.12) ────┘

   约定:
     · 全项目唯一 new AudioContext 处（其余模块只读 TOWN.AudioBus.ctx）
     · master 启动 1.5s 线性淡入，消除启动爆音
     · 所有发声节点从 0.0001 指数淡入，结束指数淡出后再 stop
     · 未 unlock（用户手势）前一切静默、不报错
   ============================================================= */
(function (global) {
  'use strict';

  const TOWN = global.TOWN = global.TOWN || {};
  const AC = global.AudioContext || global.webkitAudioContext;

  // ---- 私有状态（仅本模块可写，对外经 getter 只读） ----
  let ctx = null;
  let master = null;
  let compressor = null;
  let reverb = null;
  let musicBus = null;
  let ambBus = null;
  let musicSend = null;
  let ambSend = null;

  /* 程序卷积混响 IR：3.2s 指数衰减噪声 + 前 80ms 早期反射增强，
     双声道各生成一份（见 05-音频方案.md §5） */
  function makeImpulse(sampleRate, seconds) {
    const len = Math.max(1, Math.floor(sampleRate * seconds));
    const buf = ctx.createBuffer(2, len, sampleRate);
    const early = Math.floor(sampleRate * 0.08);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, 2.6);
        const sparkle = i < early ? 1.6 : 1.0;
        d[i] = (Math.random() * 2 - 1) * env * sparkle;
      }
    }
    return buf;
  }

  /* 构建总线拓扑；只在 unlock()（用户手势）后调用一次 */
  function build() {
    if (ctx) return ctx;
    ctx = new AC();

    // master → compressor → destination
    master = ctx.createGain();
    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;   // -14dB
    compressor.knee.value = 22;
    compressor.ratio.value = 3.2;
    compressor.attack.value = 0.02;
    compressor.release.value = 0.35;
    master.connect(compressor);
    compressor.connect(ctx.destination);

    // master 1.5s 线性淡入，消除启动爆音
    const t0 = ctx.currentTime;
    master.gain.setValueAtTime(0, t0);
    master.gain.linearRampToValueAtTime(1, t0 + 1.5);

    // 干声总线 → master
    musicBus = ctx.createGain();
    ambBus = ctx.createGain();
    musicBus.connect(master);
    ambBus.connect(master);

    // 湿声 send：音乐 0.55 泡在混响里，环境 0.12 只带一点尾巴
    musicSend = ctx.createGain();
    ambSend = ctx.createGain();
    musicSend.gain.value = 0.55;
    ambSend.gain.value = 0.12;
    musicBus.connect(musicSend);
    ambBus.connect(ambSend);

    // 程序 IR 卷积混响 → master（湿声回灌）
    reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(ctx.sampleRate, 3.2);
    reverb.normalize = true;
    musicSend.connect(reverb);
    ambSend.connect(reverb);
    reverb.connect(master);

    return ctx;
  }

  /* ------------------------------------------------------------
     TOWN.AudioBus — 对外句柄 + 通用音频工具
     ------------------------------------------------------------ */
  TOWN.AudioBus = {
    // ---- 只读节点引用（null 直到 unlock） ----
    get ctx() { return ctx; },
    get master() { return master; },
    get compressor() { return compressor; },
    get reverb() { return reverb; },
    get musicBus() { return musicBus; },
    get ambBus() { return ambBus; },
    get musicSend() { return musicSend; },
    get ambSend() { return ambSend; },

    /** 用户手势后调用：首次创建 AudioContext（唯一拥有者），随后 resume */
    unlock() {
      const c = build();
      if (c.state === 'suspended') c.resume();
      return c;
    },

    /** 页面隐藏 suspend / 恢复 resume（标签页切走不错拍） */
    suspend() { if (ctx && ctx.state === 'running') ctx.suspend(); },
    resume() { if (ctx && ctx.state === 'suspended') ctx.resume(); },

    /** setTargetAtTime 平滑追帧（永不跳变）；t = 时间常数，默认 0.25 */
    rampGain(node, v, t) {
      if (!ctx) return;   // 未解锁：静默，不报错
      node.gain.setTargetAtTime(v, ctx.currentTime, t === undefined ? 0.25 : t);
    },

    /** 从当前值/0.0001 指数淡入到 v（默认 1），返回完成时刻 */
    fadeIn(node, dur, v) {
      if (!ctx) return ctx ? ctx.currentTime : 0;
      const d = dur === undefined ? 0.05 : dur;
      const t0 = ctx.currentTime;
      node.gain.cancelScheduledValues(t0);
      node.gain.setValueAtTime(Math.max(0.0001, node.gain.value), t0);
      node.gain.exponentialRampToValueAtTime(v === undefined ? 1 : v, t0 + d);
      return t0 + d;
    },

    /** 指数淡出到 0.0001；传 source 则淡出结束后自动 stop。返回停止时刻 */
    fadeOut(node, dur, source) {
      if (!ctx) return 0;
      const d = dur === undefined ? 0.1 : dur;
      const t0 = ctx.currentTime;
      node.gain.cancelScheduledValues(t0);
      node.gain.setValueAtTime(Math.max(0.0001, node.gain.value), t0);
      node.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
      if (source && source.stop) source.stop(t0 + d + 0.02);
      return t0 + d;
    },
  };

  console.log('[TOWN] audio/bus ready (AudioContext lazily created on unlock)');
})(window);
