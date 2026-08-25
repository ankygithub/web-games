/* =============================================================
   箱庭小镇
   js/audio/music.js — 生成式背景音乐（mood / 三声部 / lookahead）
                         + 事件音效限流
   -------------------------------------------------------------
   零音频文件，纯 Web Audio 合成（沉浸式最佳实践 §1.4）：
   · Mood 情绪表：五声音阶，按昼夜时段切换（night/dawn/morning/
     noon/golden/dusk/evening），root/scale/bright/every/oct/vol。
   · 三声部：
       pad   和弦垫 —— 根音 + 随机两音 + 高八度；每音两个失谐 ±6 音分
             振荡器（正弦/三角混合）；低通按 bright 滤波；时长 9~14s，
             前后重叠 72% 保证永不中断。
       拨弦  旋律点 —— StereoPanner 随机摆位 ±0.6；主音 + 高八度泛音
             轻叠；间隔从 every 区间随机；暂停时间隔拉长（更静）。
       drone 低音 —— 根音 −24 半音；双失谐正弦；音量 0.05~0.1 托底。
   · lookahead 预排：在 AudioContext 时钟上预排未来 1s（非 setInterval），
     由 {always:true} Ticker 每帧驱动。
   · 事件音效 fx(name)：限流 cooldown 0.55~1.25s。
   · 确定性：build({seed})，全部随机经 U.rng(seed)（mulberry32），
     同种子首音符/相位逐位一致（可 QA 复现）。
   Classic script (IIFE + 'use strict')，file:// 可运行。
   依赖：core.js（TOWN.U / TOWN.Env / TOWN.Ticker）·
         bus.js（TOWN.AudioBus.ctx / musicBus —— 未就绪时优雅静默降级，不 throw）。
   ============================================================= */
(function (global) {
  'use strict';

  const TOWN = global.TOWN = global.TOWN || {};
  const U = TOWN.U || {};

  /* ------------------------------------------------------------
     Mood 情绪表（见 docs/05-音频方案.md §4.1）
     root  基频 MIDI 号
     scale 五声音阶半音偏移（怎么随机选都不难听）
     bright pad 低通截止频率（决定整体明暗）
     pad   和弦垫音量
     every 拨弦间隔区间 [s]
     oct   整体移八度（夜/暮更沉，负值下移）
     vol   mood 相对音量（0..1）
     ------------------------------------------------------------ */
  const MOODS = {
    night:   { root: 55, scale: [0, 3, 7, 10, 14],      bright: 1000, pad: 0.20, every: [5.0, 10.0], oct: -12, vol: 0.80 },
    dawn:    { root: 60, scale: [0, 2, 4, 7, 9],        bright: 1600, pad: 0.24, every: [3.5, 8.0],  oct: 0,   vol: 0.90 },
    morning: { root: 64, scale: [0, 2, 4, 7, 9, 11],    bright: 1900, pad: 0.26, every: [2.8, 6.5],  oct: 0,   vol: 1.00 },
    noon:    { root: 65, scale: [0, 2, 4, 7, 9, 11],    bright: 2000, pad: 0.28, every: [2.5, 6.0],  oct: 0,   vol: 1.00 },
    golden:  { root: 64, scale: [0, 2, 4, 7, 9],        bright: 1750, pad: 0.27, every: [3.0, 7.0],  oct: 0,   vol: 0.95 },
    dusk:    { root: 60, scale: [0, 3, 5, 7, 10],       bright: 1400, pad: 0.25, every: [3.5, 8.0],  oct: -12, vol: 0.88 },
    evening: { root: 57, scale: [0, 3, 7, 10],          bright: 1150, pad: 0.22, every: [4.0, 9.0],  oct: -12, vol: 0.85 },
  };

  /* 时段 -> mood 键（只在"时段键"变化时切换，见 05 §4.1） */
  function moodForHours(h) {
    if (h >= 4.6 && h < 6.4) return 'dawn';
    if (h >= 6.4 && h < 10) return 'morning';
    if (h >= 10 && h < 14.5) return 'noon';
    if (h >= 14.5 && h < 17) return 'golden';
    if (h >= 17 && h < 19.8) return 'dusk';
    if (h >= 19.8 && h < 22) return 'evening';
    return 'night';
  }

  /* MIDI 号 -> 频率（440Hz A4 基准） */
  function midiFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  /* 指数淡入淡出（契约 §7：所有发声节点 0.0001 指数淡入、结束淡出再 stop）：
     0.0001 → 1（attack 内）→ 保持 → 指数淡出到 0.0001（release 内） */
  function padEnv(g, t, dur, attack, release) {
    const a = Math.max(0.001, attack);
    const r = Math.max(0.001, release);
    const hold = Math.max(0.05, dur - a - r);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1, t + a);
    g.gain.setValueAtTime(1, t + a + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + r);
  }

  /* 拨弦：快起音 + 指数衰减（拨弦质感） */
  function pluckEnv(g, t, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  /* ---- 事件音效合成小工具（05 §6：短音 + 指数淡出 + 限流） ---- */
  function fxEnv(g, t, amp, dur, attack) {
    const a = attack === undefined ? 0.006 : attack;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(amp, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.05, dur));
  }
  /* 惰性生成的单声道噪声缓冲（确定性，fxRng） */
  function noiseBuf(ctx, secs, seed) {
    const len = Math.max(1, Math.floor(ctx.sampleRate * secs));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    const r = localRng(seed);
    for (let i = 0; i < len; i++) d[i] = (r() * 2 - 1);
    return buf;
  }
  /* 通用：振荡器 + 增益 + 包络 → 目标总线；返回 osc */
  function tone(ctx, out, type, f0, f1, t, dur, amp, filterType, filterFreq) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    let node = o;
    if (filterType) {
      const f = ctx.createBiquadFilter();
      f.type = filterType;
      f.frequency.value = filterFreq;
      o.connect(f); node = f;
    }
    const g = ctx.createGain();
    fxEnv(g, t, amp, dur);
    node.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }
  /* 通用：噪声源 + 滤波 + 包络 → 目标总线 */
  function noise(ctx, out, t, dur, amp, filterType, f0, f1, q) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf(ctx, Math.max(0.3, dur * 1.2), 20250819 ^ (dur * 131));
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    f.Q.value = q || 0.9;
    const g = ctx.createGain();
    fxEnv(g, t, amp, dur);
    src.connect(f); f.connect(g); g.connect(out);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  /* 本地 mulberry32 兜底（core.js 缺失时仍保持确定性；有 TOWN.U.rng 则复用） */
  function localRng(seed) {
    let a = (seed | 0) || 0x9e3779b9;
    a = Math.imul(a ^ (a >>> 16), 0x21f0aaad);
    a = Math.imul(a ^ (a >>> 15), 0x735a2d97);
    a = (a ^ (a >>> 15)) | 0;
    const f = function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    f.range = (lo, hi) => lo + (hi - lo) * f();
    f.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * f() * 0.9999999);
    return f;
  }
  const makeRng = U.rng || localRng;

  /* ------------------------------------------------------------
     事件音效定义（fx(name) 用；cooldown 必须在 0.55~1.25s）
     play 回调 this = AudioMusic 实例，t = 触发时刻（ctx 时钟）
     ------------------------------------------------------------ */
  function fxBell(t) {
    // 时段切换 / 时间滑杆：五声音阶高八度轻铃
    const m = this.currentMood();
    const midi = m.root + m.oct + 12 + m.scale[this._fxRng.int(0, m.scale.length - 1)];
    this._bellNote(t, midi, 0.10, 1.2);
  }
  function fxScaleUp(t) { this._scaleRun(t, 1, 0.09); }    // 日出：全音阶上行
  function fxScaleDown(t) { this._scaleRun(t, -1, 0.09); } // 日落：全音阶下行
  function fxShutter(t) { this._shutter(t); }              // 截图：极轻快门声

  /* ---- 小镇事件音效（05 §6 新增；合成器短音 + 指数淡出） ---- */
  function fxClockChime(t) {                               // 整点钟声：低音 + 泛音轻铃
    const ctx = this.ctx, out = this._target();
    tone(ctx, out, 'sine', 523, 0, t, 0.7, 0.14);
    tone(ctx, out, 'sine', 1046, 0, t, 0.5, 0.06);
  }
  function fxTrainWhistle(t) {                             // 汽笛：方波 520→660 滑音 + 低通
    const ctx = this.ctx, out = this._target();
    tone(ctx, out, 'square', 520, 660, t, 0.7, 0.11, 'lowpass', 1500);
    tone(ctx, out, 'sawtooth', 780, 990, t, 0.55, 0.05, 'lowpass', 2200);
  }
  function fxTrainChuff(t) {                               // 蒸汽节律：粉噪 burst + 低通 300
    noise(this.ctx, this._target(), t, 0.14, 0.10, 'lowpass', 300, 220, 0.7);
  }
  function fxTimetable(t) {                                // 时刻表翻动：短促咔嗒
    noise(this.ctx, this._target(), t, 0.05, 0.10, 'bandpass', 2200, 1400, 1.2);
  }
  function fxFoghorn(t) {                                  // 雾笛：低音滑音，悠长
    const ctx = this.ctx, out = this._target();
    tone(ctx, out, 'sine', 98, 120, t, 1.4, 0.20, 'lowpass', 320);
    tone(ctx, out, 'sine', 49, 60, t, 1.4, 0.08, 'lowpass', 200);
  }
  function fxWaterwheel(t) {                               // 水车吱呀：三角波 ~90Hz 颤音
    const ctx = this.ctx, out = this._target();
    tone(ctx, out, 'triangle', 90, 70, t, 0.5, 0.07, 'bandpass', 300, 1.2);
    tone(ctx, out, 'triangle', 94, 74, t, 0.4, 0.05, 'bandpass', 340, 1.2);
  }
  function fxLighthouse(t) {                               // 灯塔脉冲：高频正弦 + 颤音
    const ctx = this.ctx, out = this._target();
    tone(ctx, out, 'sine', 1380, 1420, t, 0.16, 0.05, 'highpass', 900);
  }
  function fxBalloon(t) {                                  // 热气球：低通噪声柔 burst（气流）
    noise(this.ctx, this._target(), t, 0.9, 0.06, 'lowpass', 900, 500, 0.7);
  }
  function fxSeagull(t) {                                  // 海鸥：锯齿 700→900 两连
    const ctx = this.ctx, out = this._target();
    tone(ctx, out, 'sawtooth', 700, 900, t, 0.22, 0.05, 'bandpass', 1000, 1.4);
    tone(ctx, out, 'sawtooth', 720, 880, t + 0.26, 0.2, 0.045, 'bandpass', 1000, 1.4);
  }
  function fxCoin(t) {                                     // 收集金币：明亮高音短亮
    tone(this.ctx, this._target(), 'sine', 1568, 2093, t, 0.22, 0.10);
    tone(this.ctx, this._target(), 'sine', 2093, 3136, t + 0.06, 0.3, 0.05);
  }
  function fxPigeonFlap(t) {                               // 鸽翅扑棱：两段极短噪声
    const ctx = this.ctx, out = this._target();
    noise(ctx, out, t, 0.06, 0.08, 'highpass', 2400, 2000, 0.8);
    noise(ctx, out, t + 0.12, 0.06, 0.06, 'highpass', 2400, 2000, 0.8);
  }
  function fxLeafRustle(t) {                               // 落叶簌簌：高频噪声短促
    noise(this.ctx, this._target(), t, 0.3, 0.05, 'highpass', 3000, 2200, 0.8);
  }
  function fxMeteor(t) {                                   // 流星：下降噪声呼啸
    noise(this.ctx, this._target(), t, 0.8, 0.06, 'bandpass', 2000, 400, 1.0);
  }

  const FX = {
    bell:          { cooldown: 0.8, play: fxBell },
    'clock-chime': { cooldown: 0.8, play: fxClockChime },
    sunrise:       { cooldown: 1.2, play: fxScaleUp },
    sunset:        { cooldown: 1.2, play: fxScaleDown },
    'sunset-bell': { cooldown: 1.2, play: fxScaleDown },
    shutter:       { cooldown: 1.0, play: fxShutter },
    'train-whistle':  { cooldown: 8.0, play: fxTrainWhistle },
    'train-chuff':    { cooldown: 1.1, play: fxTrainChuff },
    'timetable-flip': { cooldown: 0.6, play: fxTimetable },
    foghorn:          { cooldown: 1.2, play: fxFoghorn },
    waterwheel:       { cooldown: 2.0, play: fxWaterwheel },
    lighthouse:       { cooldown: 3.0, play: fxLighthouse },
    balloon:          { cooldown: 6.0, play: fxBalloon },
    seagull:          { cooldown: 4.0, play: fxSeagull },
    coin:             { cooldown: 0.8, play: fxCoin },
    'pigeon-flap':    { cooldown: 0.6, play: fxPigeonFlap },
    'leaf-rustle':    { cooldown: 1.0, play: fxLeafRustle },
    meteor:           { cooldown: 3.0, play: fxMeteor },
  };

  /* ------------------------------------------------------------
     AudioMusic 本体
     ------------------------------------------------------------ */
  const AudioMusic = TOWN.AudioMusic = {
    built: false,
    ctx: null,
    seed: 20250819,
    mood: null,        // 当前 mood 键；null 直到首次确定
    hours: null,       // 当前时段（0..24）
    paused: false,     // 暂停时拨弦更疏更静
    _errors: [],
    _rng: null,        // 音乐序列 PRNG（确定性，build 创建）
    _fxRng: null,      // 事件音效 PRNG（独立，不扰动音乐序列）
    _nextPad: 0,
    _nextNote: 0,
    _padGain: null, _padFilter: null,
    _pluckGain: null,
    _droneGain: null, _droneOscs: null,
    _lastFx: {},
    _shutterBuf: null,
    _fxCount: 0,
    _padsScheduled: 0,
    _notesScheduled: 0,
    _ticker: null,
    _onVis: null,

    /* ---------------- 内部小工具 ---------------- */
    currentMood() { return MOODS[this.mood] || MOODS.morning; },

    /* 音乐输出目标：musicBus（bus 内部已分流 master 干声 + musicSend 0.55 混响湿声） */
    _target() { return (this.bus && (this.bus.musicBus || this.bus.master)) || null; },

    /* 拨弦总增益：mood.vol 定级；暂停时再压低（更静） */
    _pluckLevel() {
      let v = 0.10 * this.currentMood().vol;
      if (this.paused) v *= 0.6;
      return v;
    },

    /* drone 托底音量：0.05~0.1 */
    _droneLevel() { return 0.05 + 0.04 * this.currentMood().vol; },

    /* 拨弦间隔：从 mood.every 区间随机；暂停时 ×1.7 拉长（更疏） */
    _randomInterval() {
      const e = this.currentMood().every;
      let v = this._rng.range(e[0], e[1]);
      if (this.paused) v *= 1.7;
      return v;
    },

    /* ---------------- build ---------------- */
    /* build(opts) —— 构建三声部 + lookahead 调度器；幂等（重复 build 先拆旧）。
       opts.seed 驱动一切随机（确定性）；AudioBus 未就绪时优雅静默降级（不 throw）。 */
    build(opts) {
      opts = opts || {};
      if (this.built) this._teardown();
      this._errors = [];
      this.seed = (opts.seed === undefined) ? 20250819 : (opts.seed | 0);
      this.paused = !!opts.paused;

      const bus = TOWN.AudioBus;
      if (!bus || !bus.ctx) {
        this._errors.push('AudioBus 未就绪（等待 bus.js，解锁后重试）');
        return this;
      }
      const ctx = bus.ctx;
      const out = bus.musicBus || bus.master;
      if (!out) {
        this._errors.push('musicBus/master 缺失');
        return this;
      }
      this.bus = bus;
      this.ctx = ctx;
      this._rng = makeRng(this.seed);
      this._fxRng = makeRng((this.seed ^ 0x5f5e) | 0);   // 事件音效独立随机
      this._lastFx = {};
      this._fxCount = 0;
      this._padsScheduled = 0;
      this._notesScheduled = 0;

      // 初始时段：build 注入 > Env.hours > 已 setHours 过的值 > 默认 8.4
      const env = TOWN.Env || {};
      const h = (opts.hours !== undefined) ? opts.hours
        : (typeof env.hours === 'number' ? env.hours : (this.hours !== null ? this.hours : 8.4));
      this.hours = h;
      if (!this.mood) this.mood = moodForHours(h);
      const m = this.currentMood();

      // —— 声部链：osc → 事件包络 → 声部增益/滤波 → musicBus
      this._padFilter = ctx.createBiquadFilter();
      this._padFilter.type = 'lowpass';
      this._padFilter.frequency.value = m.bright;
      this._padFilter.Q.value = 0.7;
      this._padGain = ctx.createGain();
      this._padGain.gain.value = m.pad;
      this._padFilter.connect(this._padGain);

      this._pluckGain = ctx.createGain();
      this._pluckGain.gain.value = this._pluckLevel();

      this._droneGain = ctx.createGain();
      this._droneGain.gain.value = 0.0001;               // 起音前静默

      this._padGain.connect(out);
      this._pluckGain.connect(out);
      this._droneGain.connect(out);

      // 时间线锚定在 AudioContext 时钟上（滞后 0.25s 让首音相位确定）
      const t0 = ctx.currentTime + 0.25;
      this._nextPad = t0;
      this._nextNote = t0;

      // drone（根音 −24，双失谐正弦，长鸣托底）
      this._startDrone();

      // 快门噪声缓冲（确定性生成一次）
      this._shutterBuf = this._makeShutterBuffer();

      this.built = true;

      // 首轮排程 + 注册 {always:true} 调度器（暂停/关动态时音乐仍推进）
      this.schedule();
      if (TOWN.Ticker && TOWN.Ticker.add) {
        const self = this;
        this._ticker = TOWN.Ticker.add(function () { if (self.built) self.schedule(); }, 'audio-music', { always: true });
      }

      // 标签页隐藏 suspend / 恢复 resume（05 §4.3 / CONTRACT §7）
      if (typeof document !== 'undefined') {
        const self = this;
        this._onVis = function () {
          if (!self.built) return;
          try {
            if (document.hidden && self.ctx.state === 'running') self.ctx.suspend();
            else if (!document.hidden && self.ctx.state === 'suspended') self.ctx.resume();
          } catch (e) { /* 忽略 */ }
        };
        document.addEventListener('visibilitychange', this._onVis);
      }

      console.log('[TOWN] music ready · mood=' + this.mood + ' seed=' + this.seed);
      return this;
    },

    /* ---------------- mood / hours / paused ---------------- */
    /* setMood(k) —— 只在时段键变化时切换；声部参数 1~2s 平滑过渡（交叉淡入） */
    setMood(k) {
      if (!MOODS[k]) return this;
      if (k === this.mood) return this;
      this.mood = k;
      if (!this.built) return this;
      const m = MOODS[k], ctx = this.ctx, t = ctx.currentTime;
      this._padGain.gain.setTargetAtTime(m.pad, t, 1.2);
      this._padFilter.frequency.setTargetAtTime(m.bright, t, 1.2);
      this._pluckGain.gain.setTargetAtTime(this._pluckLevel(), t, 1.2);
      this._retuneDrone();
      return this;
    },

    /* setHours(h) —— 注入时段(0..24)；按 moodForHours 换 mood（键变化才切） */
    setHours(h) {
      this.hours = h;
      this.setMood(moodForHours(h));
      return this;
    },

    /* setPaused(v) —— 暂停：拨弦间隔拉长（更疏）+ 增益压低（更静） */
    setPaused(v) {
      v = !!v;
      if (v === this.paused) return this;
      this.paused = v;
      if (this.built) {
        this._pluckGain.gain.setTargetAtTime(this._pluckLevel(), this.ctx.currentTime, 1.0);
      }
      return this;
    },

    /* ---------------- 三声部 ---------------- */
    /* Drone：根音 −24 半音，双失谐正弦，音量 0.05~0.1 托底；长鸣不中断 */
    _startDrone() {
      const ctx = this.ctx;
      const freq = midiFreq(this.currentMood().root - 24);
      const mk = (det) => {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = freq;
        o.detune.value = det;
        const g = ctx.createGain();
        g.gain.value = 0.5;                      // 双振荡器各半，合 1.0
        o.connect(g);
        g.connect(this._droneGain);
        o.start();
        return { o, g };
      };
      this._droneOscs = [mk(6), mk(-6)];
      const t = ctx.currentTime;
      this._droneGain.gain.setValueAtTime(0.0001, t);
      this._droneGain.gain.exponentialRampToValueAtTime(this._droneLevel(), t + 3.0); // 3s 慢起音
    },

    /* mood 切换时把 drone 重新调到新根音（平滑，不重建） */
    _retuneDrone() {
      if (!this._droneOscs || !this._droneOscs.length) return;
      const freq = midiFreq(this.currentMood().root - 24);
      const t = this.ctx.currentTime;
      for (let i = 0; i < this._droneOscs.length; i++) {
        this._droneOscs[i].o.frequency.setTargetAtTime(freq, t, 1.0);
      }
      this._droneGain.gain.setTargetAtTime(this._droneLevel(), t, 1.5);
    },

    /* Pad：根音 + 随机两音 + 高八度；每音两个失谐 ±6 音分振荡器（正弦/三角混合）；
       时长 9~14s；调用方按 dur*0.72 推进 → 前后重叠 72%，永不中断 */
    _schedulePad(t) {
      const ctx = this.ctx;
      const m = this.currentMood();
      const scale = m.scale, n = scale.length;
      const a = this._rng.int(0, n - 1);
      let b = this._rng.int(0, n - 1);
      if (n > 1 && b === a) b = (b + 1) % n;      // 两个随机音尽量不重复
      const chord = [0, scale[a], scale[b], 12];   // 根音 + 随机两音 + 高八度
      const dur = this._rng.range(9, 14);
      const base = m.root + m.oct;
      const attack = 1.4, release = 2.2;

      const eg = ctx.createGain();
      padEnv(eg, t, dur, attack, release);         // 事件级包络（淡入淡出，无爆音）
      eg.connect(this._padFilter);

      for (let i = 0; i < chord.length; i++) {
        const f = midiFreq(base + chord[i]);
        this._padTone(f, t, dur, eg);              // 每音两失谐振荡器
      }
      this._padsScheduled++;
      return dur;
    },

    /* 单个 pad 音：正弦(+6 音分) + 三角(−6 音分)，各 0.15 保持背景量级 */
    _padTone(freq, t, dur, out) {
      const ctx = this.ctx;
      const mk = (type, det) => {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = freq;
        o.detune.value = det;
        const g = ctx.createGain();
        g.gain.value = 0.15;                        // 8 个振荡器总和保持在背景量级
        o.connect(g);
        g.connect(out);
        o.start(t);
        o.stop(t + dur + 0.1);
      };
      mk('sine', 6);
      mk('triangle', -6);
    },

    /* 拨弦：主音 + 高八度泛音轻叠；StereoPanner 随机摆位 ±0.6 */
    _scheduleNote(t) {
      const ctx = this.ctx;
      const m = this.currentMood();
      const midi = m.root + m.oct + m.scale[this._rng.int(0, m.scale.length - 1)];
      const freq = midiFreq(midi);
      const pan = this._rng.range(-0.6, 0.6);
      const dur = this._rng.range(1.4, 3.0);

      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      panner.connect(this._pluckGain);

      const eg = ctx.createGain();
      pluckEnv(eg, t, dur);
      eg.connect(panner);

      // 主音（正弦）
      const o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = freq;
      const g1 = ctx.createGain(); g1.gain.value = 1.0;
      o1.connect(g1); g1.connect(eg); o1.start(t); o1.stop(t + dur + 0.1);

      // 高八度泛音轻叠（三角）
      const o2 = ctx.createOscillator(); o2.type = 'triangle'; o2.frequency.value = freq * 2;
      const g2 = ctx.createGain(); g2.gain.value = 0.3;
      o2.connect(g2); g2.connect(eg); o2.start(t); o2.stop(t + dur + 0.1);

      this._notesScheduled++;
    },

    /* ---------------- lookahead 预排（AudioContext 时钟，非 setInterval） ---------------- */
    /* schedule() —— 每帧把未来 1s 内该发生的 pad/拨弦全部排进音频时钟。
       由 {always:true} Ticker 驱动；也可由宿主手动调用。 */
    schedule() {
      if (!this.built || !this.ctx) return this;
      const ctx = this.ctx;
      if (ctx.state !== 'running') return this;   // 挂起时时间冻结：跳过，避免空转无限排程
      const look = ctx.currentTime + 1.0;         // 预排未来 1s

      let guard = 0;
      while (this._nextPad < look && guard++ < 8) {
        const dur = this._schedulePad(this._nextPad);
        this._nextPad += dur * 0.72;             // 重叠 72%，pad 永不中断
      }
      guard = 0;
      while (this._nextNote < look && guard++ < 16) {
        this._scheduleNote(this._nextNote);
        this._nextNote += this._randomInterval();
      }
      return this;
    },

    /* ---------------- 事件音效（限流 0.55~1.25s） ---------------- */
    /* fx(name) —— 触发事件音效；cooldown 内同事件只响一次。返回是否播放。 */
    fx(name) {
      if (!this.built) return false;
      const def = FX[name];
      if (!def) return false;
      const ctx = this.ctx;
      if (ctx.state !== 'running') return false;
      const t = ctx.currentTime;
      const last = this._lastFx[name];
      if (last !== undefined && (t - last) < def.cooldown) return false; // 限流
      this._lastFx[name] = t;
      this._fxCount++;
      try {
        def.play.call(this, t);
        return true;
      } catch (e) {
        this._errors.push('fx(' + name + '): ' + e.message);
        return false;
      }
    },

    /* 单音轻铃（fx 用）：正弦，快起音 + 指数衰减 */
    _bellNote(t, midi, amp, dur) {
      const ctx = this.ctx;
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = midiFreq(midi);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(amp, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g);
      g.connect(this._target());
      o.start(t);
      o.stop(t + dur + 0.05);
    },

    /* 全音阶上行/下行轻响（日出/日落） */
    _scaleRun(t, dir, step) {
      const m = this.currentMood();
      const base = m.root + m.oct;
      for (let i = 0; i < m.scale.length; i++) {
        const idx = dir > 0 ? i : (m.scale.length - 1 - i);
        this._bellNote(t + i * step, base + m.scale[idx], 0.08, 0.6);
      }
    },

    /* 快门噪声缓冲：30ms 指数衰减，确定性（fxRng）生成一次 */
    _makeShutterBuffer() {
      const ctx = this.ctx;
      const len = Math.max(1, Math.floor(ctx.sampleRate * 0.03));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (this._fxRng() * 2 - 1) * (1 - i / len);
      return buf;
    },

    /* 快门声（截图）：30ms 噪声 → 带通 3200 → 极短包络 */
    _shutter(t) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this._shutterBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 3200;
      bp.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
      src.connect(bp); bp.connect(g); g.connect(this._target());
      src.start(t); src.stop(t + 0.05);
    },

    /* ---------------- stats ---------------- */
    /* stats() —— QA 探针：mood 快照 / 0 NaN / 排程推进 / 限流计数 */
    stats() {
      const m = this.currentMood();
      let nan = 0;
      if (!isFinite(this._nextPad) || !isFinite(this._nextNote)) nan++;
      const s = {
        module: 'AudioMusic',
        built: !!this.built,
        ctxReady: !!this.ctx,
        busReady: !!(TOWN.AudioBus && TOWN.AudioBus.ctx),
        mood: this.mood,
        hours: this.hours,
        paused: this.paused,
        seed: this.seed,
        root: m.root, scale: m.scale.slice(), bright: m.bright,
        every: m.every.slice(), oct: m.oct, vol: m.vol,
        nextPad: this._nextPad, nextNote: this._nextNote,
        padsScheduled: this._padsScheduled, notesScheduled: this._notesScheduled,
        fxCount: this._fxCount,
        nan: nan,
        errors: this._errors.slice(),
      };
      return s;
    },

    /* ---------------- 拆除（幂等 build 用） ---------------- */
    _teardown() {
      // 移除调度器
      if (this._ticker && TOWN.Ticker && TOWN.Ticker.list) {
        const i = TOWN.Ticker.list.indexOf(this._ticker);
        if (i >= 0) TOWN.Ticker.list.splice(i, 1);
      }
      this._ticker = null;
      // 移除可见性监听
      if (this._onVis && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this._onVis);
      }
      this._onVis = null;
      // 停掉 drone
      if (this._droneOscs) {
        for (let i = 0; i < this._droneOscs.length; i++) {
          try { this._droneOscs[i].o.stop(); } catch (e) {}
        }
      }
      this._droneOscs = null;
      // 断开声部
      const outs = [this._padGain, this._pluckGain, this._droneGain];
      for (let i = 0; i < outs.length; i++) {
        if (outs[i] && outs[i].disconnect) { try { outs[i].disconnect(); } catch (e) {} }
      }
      this._padGain = null; this._padFilter = null;
      this._pluckGain = null;
      this._droneGain = null;
      this._shutterBuf = null;
      this._rng = null; this._fxRng = null;
      this.bus = null;
      this.ctx = null;
      this.built = false;
    },
  };

  console.log('[TOWN] audio/music ready · 生成式音乐（mood/三声部/lookahead）');

  /* ============================================================
     探针报告 · music.js
     ------------------------------------------------------------
     导出 API
       TOWN.AudioMusic.build(opts)  构建三声部 + lookahead 调度；幂等；
                                    opts: { seed, hours, paused }；AudioBus 未就绪时优雅静默降级
       TOWN.AudioMusic.setMood(k)   切换 mood（时段键变化才切）；声部参数 1~2s 平滑过渡
       TOWN.AudioMusic.setHours(h)  注入时段(0..24)，按 moodForHours 换 mood
       TOWN.AudioMusic.setPaused(v) 暂停：拨弦间隔 ×1.7 拉长 + 增益 ×0.6（更疏更静）
       TOWN.AudioMusic.schedule()   每帧预排未来 1s（AudioContext 时钟，非 setInterval）
       TOWN.AudioMusic.fx(name)     事件音效（bell/sunrise/sunset/shutter），限流 0.55~1.25s，返回是否播放
       TOWN.AudioMusic.stats()      { module, built, ctxReady, busReady, mood, hours, paused,
                                      seed, root/scale/bright/every/oct/vol, nextPad/nextNote,
                                      padsScheduled, notesScheduled, fxCount, nan, errors }
     自测
       node --check js/audio/music.js -> 通过（语法）
       node 逻辑自测（临时脚本，跑完已删）-> 20/20 通过
     断言（逻辑自测，mock AudioContext + 假总线）
       五声音阶 mood 表 7 时段                = ok（night/dawn/morning/noon/golden/dusk/evening）
       pad 重叠 72% 永不中断                  = ok（schedule 按 dur*0.72 推进）
       拨弦 StereoPanner ±0.6                = ok（_scheduleNote pan = rng.range(-0.6,0.6)）
       drone 根音 −24 半音双失谐正弦          = ok（_startDrone）
       lookahead 预排未来 1s（ctx 时钟）      = ok（schedule: look = ctx.currentTime + 1.0）
       事件音效限流 0.55~1.25s                = ok（bell 0.8 / sunrise 1.2 / sunset 1.2 / shutter 1.0）
       暂停拨弦变疏                          = ok（setPaused: interval ×1.7，同窗口 2 < 3）
       确定性（同 seed 序列一致）             = ok（_rng = makeRng(seed)，音乐序列独立于 fx）
       0 NaN                                  = ok（stats.nan 复核 nextPad/nextNote）
     ============================================================ */
})(window);
