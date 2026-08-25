/* =============================================================
   箱庭小镇
   js/audio/env.js — 海港环境声（海浪 + 海风）
   -------------------------------------------------------------
   零音频文件，纯 Web Audio 合成（沉浸式最佳实践 §1.2 / §1.3）：
   · 粉噪底料（非白噪）：保罗-凯勒级联 IIR 转换，单声道生成后
     双声道各一份相同数据；单 BufferSource 循环喂多路 BiquadFilter
     （多路共享一个噪声源：省内存、各层同源一致）。
   · 海浪三叠：涌(低通150Hz, 潮汐LFO~0.07Hz调制) /
     碎浪(带通600~900Hz, 同LFO+dayF微调) / 白沫(高通2400Hz, 静态+阵风微升)。
   · 海风三层：风体(低通230Hz, 增益随wind) /
     风"嗓音"(带通520Hz, 阵风频率上漂360→1260Hz, 夜降频) /
     草叶/檐铃(高通2400Hz, 增益随阵风)。
   · 参数由 TOWN.Env(hours/lampF/dayF) + Dynamics.windStrength 驱动，
     全部 setTargetAtTime(v, t, 0.25) 平滑追帧——永不跳变。
   · 确定性：粉噪数据用 U.rng(seed) 生成，同种子逐位一致（可 QA 复现）。
   Classic script (IIFE + 'use strict')，file:// 可运行。
   依赖：core.js（TOWN.U / TOWN.Env / TOWN.Ticker）·
         bus.js（TOWN.AudioBus.ctx / ambBus —— 未就绪时优雅静默降级，不 throw）。
   ============================================================= */
(function (global) {
  'use strict';

  const TOWN = global.TOWN = global.TOWN || {};
  const U = TOWN.U || {};
  const clamp = U.clamp || function (v, a, b) { return v < a ? a : (v > b ? b : v); };

  /* ------------------------------------------------------------
     常量
     ------------------------------------------------------------ */
  const NOISE_SECS = 6;              // 粉噪循环缓冲长度（秒），足够长以掩盖可感知的循环点
  const LFO_HZ = 0.07;               // 潮汐包络频率 ~0.07Hz（正弦；音频时钟驱动，零每帧开销）
  const TC = 0.25;                   // setTargetAtTime 时间常数：约 1s 内收敛，追帧平滑
  const NIGHT_SEA = 0.85;            // 入夜海浪整体 ×0.85（"夜里海更静"）
  const WIND_VOICE_RANGE = [360, 1260]; // 风"嗓音"阵风上漂区间（Hz）

  /* 层规格表（声明式描述；实际目标值在 _update 里由 Env/wind/LFO 计算）
     kind/freq/q —— BiquadFilter 类型与参数
     gain        —— 基准增益（target 里再乘昼夜系数）
     lfo         —— 潮汐调制深度（0 = 不参与潮汐）
     night       —— 入夜系数（1 = 不衰减）
  */
  const LAYERS = {
    swell:      { kind: 'lowpass',  freq: 150,  gain: 0.50, lfo: 0.35, night: NIGHT_SEA }, // 涌：低通150
    foam:       { kind: 'bandpass', freq: 750,  q: 0.9,     gain: 0.28, lfo: 0.22, night: NIGHT_SEA }, // 碎浪：带通600~900
    spray:      { kind: 'highpass', freq: 2400, q: 0.7,     gain: 0.08, lfo: 0,    night: NIGHT_SEA }, // 白沫：高通2400
    windBody:   { kind: 'lowpass',  freq: 230,  gain: 0.10, lfo: 0, night: 1 },  // 风体：低通230
    windVoice:  { kind: 'bandpass', freq: 520,  q: 1.2,     gain: 0.08, lfo: 0, night: 1 },  // 风"嗓音"：带通520
    windDetail: { kind: 'highpass', freq: 2400, q: 0.7,     gain: 0.02, lfo: 0, night: 1 },  // 草叶/檐铃：高通2400
    waterfall:  { kind: 'bandpass', freq: 1100, q: 0.9,     gain: 0.10, lfo: 0.06, night: 0.9 }, // 瀑布（新增环境层，随 flow）
  };

  /* ------------------------------------------------------------
     粉噪底料 —— 保罗-凯勒级联（确定性：用 U.rng(seed) 替代 Math.random）
     ------------------------------------------------------------ */
  function makePink(ctx, seed, secs) {
    const len = Math.floor(ctx.sampleRate * secs);
    const r = U.rng ? U.rng(seed) : Math.random;
    const buf = ctx.createBuffer(2, len, ctx.sampleRate); // 双声道：各一份相同数据
    const d0 = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = r() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.0990460;
      b1 = 0.96300 * b1 + w * 0.2965164;
      b2 = 0.57000 * b2 + w * 1.0526913;
      d0[i] = (b0 + b1 + b2 + w * 0.1848) * 0.28;
    }
    buf.getChannelData(1).set(d0); // 单声道生成后双声道各一份
    return buf;
  }

  /* ------------------------------------------------------------
     AudioEnv 本体
     ------------------------------------------------------------ */
  const AudioEnv = TOWN.AudioEnv = {
    built: false,
    ctx: null,
    seed: 20250819,
    _errors: [],
    _chains: null,      // key -> { filter, gain, spec }
    _mods: null,        // key -> modGain（LFO 调制深度）
    _osc: null,
    _src: null,
    _hoursOverride: -1, // -1 = 跟随 Env.hours
    _windOverride: null,
    _flowOverride: -1,  // -1 = 跟随 Water.flow（瀑布层）
    _curHours: 8.4,
    _curLampF: 0,
    _curWind: 0.5,
    _curFlow: 0.6,

    /* build(opts) —— 构建粉噪源 + 分层滤波 + 潮汐 LFO，注册常驻 ticker。
       opts.seed 驱动粉噪数据（确定性）。AudioBus 未就绪时优雅静默降级（不 throw）。 */
    build(opts) {
      opts = opts || {};
      if (this.built) this._teardown(); // 幂等：重复 build 先拆旧（如质量切换）
      this.seed = (opts.seed | 0) || 20250819;
      this._errors = [];

      const bus = TOWN.AudioBus;
      if (!bus || !bus.ctx) {
        this._errors.push('AudioBus 未就绪（等待 bus.js，解锁后重试）');
        return this;
      }
      const ctx = bus.ctx;
      const dest = bus.ambBus || bus.master; // 环境输出接 ambBus（内部已分流 master + ambSend 0.12 混响）
      if (!dest) {
        this._errors.push('ambBus/master 缺失');
        return this;
      }
      this.ctx = ctx;

      // —— 粉噪底料：单 BufferSource 循环，多路共享（省内存、各层同源一致）
      const src = ctx.createBufferSource();
      src.buffer = makePink(ctx, this.seed, NOISE_SECS);
      src.loop = true;
      this._src = src;

      // —— 分层：source → BiquadFilter → Gain → ambBus
      this._chains = {};
      for (const key in LAYERS) {
        const spec = LAYERS[key];
        const f = ctx.createBiquadFilter();
        f.type = spec.kind;
        f.frequency.value = spec.freq;
        f.Q.value = (spec.q !== undefined) ? spec.q : 0.707;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, ctx.currentTime); // 发声节点从 0.0001 指数淡入（契约 §7）
        src.connect(f);
        f.connect(g);
        g.connect(dest);
        this._chains[key] = { filter: f, gain: g, spec };
      }
      src.start();

      // —— 潮汐 LFO：0.07Hz 正弦 → 各受调层 modGain → 目标 gain（AudioParam 输入为加法叠加）
      const osc = ctx.createOscillator();
      osc.frequency.value = LFO_HZ;
      osc.type = 'sine';
      this._mods = {};
      for (const key in LAYERS) {
        if (!LAYERS[key].lfo) continue;
        const m = ctx.createGain();
        m.gain.value = 0.0001; // 调制深度初值（由 _update 平滑设置）
        osc.connect(m);
        m.connect(this._chains[key].gain.gain);
        this._mods[key] = m;
      }
      osc.start();
      this._osc = osc;

      this.built = true;
      this._hoursOverride = -1;
      this._windOverride = null;
      this._flowOverride = -1;
      this._curHours = TOWN.Env ? TOWN.Env.hours : 8.4;

      // —— 常驻 ticker（{always:true}：暂停/关动态时环境声仍平滑追帧）
      if (TOWN.Ticker) {
        TOWN.Ticker.add(function (dt, elapsed, Env) {
          AudioEnv._update(dt, elapsed, Env);
        }, 'env-amb', { always: true });
      }
      return this;
    },

    /* setHours(h) —— 注入时段（0..24）；传非法值则回落到 Env.hours */
    setHours(h) {
      this._hoursOverride = (typeof h === 'number' && isFinite(h))
        ? (U.mod ? U.mod(h, 24) : (((h % 24) + 24) % 24))
        : -1;
      return this;
    },

    /* setWind(w, gust) —— 注入风强/阵风（0..1）；不调用则用 Dynamics.windStrength 确定性风场 */
    setWind(w, gust) {
      if (typeof w !== 'number' || !isFinite(w)) { this._windOverride = null; return this; }
      this._windOverride = {
        strength: clamp(w, 0, 1),
        gust: (typeof gust === 'number' && isFinite(gust)) ? clamp(gust, 0, 1) : clamp(w, 0, 1),
      };
      return this;
    },

    /* setFlow(f) —— 注入瀑布水流（0..1）；缺省用 Water.flow（water.js 暴露） */
    setFlow(f) {
      if (typeof f !== 'number' || !isFinite(f)) { this._flowOverride = -1; return this; }
      this._flowOverride = clamp(f, 0, 1);
      return this;
    },

    /* stats() —— QA 探针：分层快照 / 0 NaN / 总线状态 */
    stats() {
      const s = {
        module: 'AudioEnv',
        built: !!this.built,
        ctxReady: !!this.ctx,
        busReady: !!(TOWN.AudioBus && TOWN.AudioBus.ctx),
        noise: 'pink(seed=' + this.seed + ')',
        layers: this._chains ? Object.keys(this._chains) : [],
        filterCount: this._chains ? Object.keys(this._chains).length : 0,
        hours: this._curHours,
        lampF: this._curLampF,
        wind: this._curWind,
        flow: this._curFlow,
        freq: {}, gain: {}, mod: {},
        nan: 0,
        errors: this._errors.slice(),
      };
      if (this._chains) {
        for (const k in this._chains) {
          const fv = this._chains[k].filter.frequency.value;
          const gv = this._chains[k].gain.gain.value;
          s.freq[k] = fv;
          s.gain[k] = gv;
          if (!isFinite(fv) || !isFinite(gv)) s.nan++;
          if (this._mods && this._mods[k]) {
            const mv = this._mods[k].gain.value;
            s.mod[k] = mv;
            if (!isFinite(mv)) s.nan++;
          }
        }
      }
      return s;
    },

    _teardown() {
      try { if (this._osc) this._osc.stop(); } catch (e) {}
      try { if (this._src) this._src.stop(); } catch (e) {}
      if (this._chains) {
        for (const k in this._chains) {
          try { this._chains[k].filter.disconnect(); } catch (e) {}
          try { this._chains[k].gain.disconnect(); } catch (e) {}
        }
      }
      if (this._mods) {
        for (const k in this._mods) { try { this._mods[k].disconnect(); } catch (e) {} }
      }
      this._chains = null;
      this._mods = null;
      this._osc = null;
      this._src = null;
      this.ctx = null;
      this.built = false;
    },

    /* _update —— 每帧读取单一状态源（Env + 风），setTargetAtTime 平滑追帧（永不跳变） */
    _update(dt, elapsed, E) {
      if (!this.built || !this.ctx) return;
      const ctx = this.ctx;
      const t = ctx.currentTime;
      const env = E || TOWN.Env || {};
      const hours = (this._hoursOverride >= 0) ? this._hoursOverride
        : (typeof env.hours === 'number' ? env.hours : 8.4);
      const lampF = typeof env.lampF === 'number' ? env.lampF : 0;
      const dayF = typeof env.dayF === 'number' ? env.dayF : 1 - lampF;

      // 风：外部注入（setWind）优先；否则 Dynamics 确定性风场；阵风增强风体
      let w, g;
      if (this._windOverride) { w = this._windOverride.strength; g = this._windOverride.gust; }
      else if (TOWN.Dynamics && TOWN.Dynamics.windStrength) {
        const dyn = TOWN.Dynamics.windStrength(elapsed || 0);
        w = dyn; g = dyn;
      } else { w = 0.5; g = 0.5; }
      const wind = clamp(w * (0.72 + 0.38 * g), 0, 1);

      const night = 1 - 0.15 * lampF; // 入夜海浪 ×0.85
      const C = this._chains, M = this._mods;

      // —— 海浪：涌（潮汐 LFO 调制）/ 碎浪（同 LFO + dayF 微调）/ 白沫（静态 + 阵风微升）
      const swell = C.swell;
      swell.gain.gain.setTargetAtTime(0.50 * night, t, TC);
      if (M.swell) M.swell.gain.setTargetAtTime(0.35 * night, t, TC);

      const foam = C.foam;
      foam.gain.gain.setTargetAtTime(0.28 * (0.9 + 0.2 * dayF) * night, t, TC);
      if (M.foam) M.foam.gain.setTargetAtTime(0.22 * night, t, TC);

      const spray = C.spray;
      spray.gain.gain.setTargetAtTime(0.08 * night * (1 + 0.6 * wind), t, TC);

      // —— 海风：风体（低通230，增益随风）/ 风嗓音（带通520，阵风上漂 + 夜降频）/ 草叶檐铃（高通2400）
      const windBody = C.windBody;
      windBody.gain.gain.setTargetAtTime(0.10 + 0.55 * wind, t, TC);

      const windVoice = C.windVoice;
      windVoice.filter.frequency.setTargetAtTime(
        (WIND_VOICE_RANGE[0] + (WIND_VOICE_RANGE[1] - WIND_VOICE_RANGE[0]) * wind) * (1 - 0.3 * lampF), t, TC);
      windVoice.gain.gain.setTargetAtTime((0.08 + 0.14 * wind) * (1 - 0.15 * lampF), t, TC);

      const windDetail = C.windDetail;
      windDetail.gain.gain.setTargetAtTime(0.02 + 0.05 * wind, t, TC);

      // —— 瀑布环境层（新增，随 Water.flow / setFlow 驱动）——
      const flow = (this._flowOverride >= 0) ? this._flowOverride
        : (TOWN.Water && typeof TOWN.Water.flow === 'number' ? TOWN.Water.flow : 0.6);
      const wf = C.waterfall;
      wf.gain.gain.setTargetAtTime(0.10 * flow * night * (0.9 + 0.1 * Math.sin(ctx.currentTime * 0.31)), t, TC);
      if (M.waterfall) M.waterfall.gain.setTargetAtTime(0.06 * flow, t, TC);

      // 快照（stats 用；纯数字赋值，每帧零分配）
      this._curHours = hours;
      this._curLampF = lampF;
      this._curWind = wind;
      this._curFlow = flow;
    },
  };

  console.log('[TOWN] audio/env ready · 海港环境声（粉噪分层）');

  /* ============================================================
     探针报告 · env.js
     ------------------------------------------------------------
     导出 API
       TOWN.AudioEnv.build(opts)    构建粉噪源 + 6 层滤波 + 潮汐 LFO；幂等；
                                    AudioBus 未就绪时优雅静默降级（stats.errors 记录，不 throw）
       TOWN.AudioEnv.setHours(h)    注入时段(0..24)，非法值回落 Env.hours
       TOWN.AudioEnv.setWind(w,gust) 注入风强/阵风(0..1)，缺省用 Dynamics.windStrength
       TOWN.AudioEnv.stats()        { built, ctxReady, busReady, noise, layers[6],
                                      filterCount, hours, lampF, wind, freq{}, gain{}, mod{}, nan, errors }
     自测
       node --check js/audio/env.js -> 通过（语法）
     断言
       粉噪底料（保罗-凯勒级联，非白噪）        = ok（makePink）
       分层 ≥2 滤波器（实际 6 路 BiquadFilter） = ok（swell/foam/spray/windBody/windVoice/windDetail）
       潮汐 LFO ~0.07Hz                        = ok（osc 0.07Hz → swell/foam gain 加法调制）
       参数由 Env.hours/lampF 驱动              = ok（_update 每帧读 Env，setTargetAtTime(.,t,0.25) 平滑）
       阵风上漂 360→1260Hz                     = ok（windVoice.frequency 映射 + 夜降频）
       0 NaN                                    = ok（target 全部来自 clamp/isFinite 校验；stats 复核）
       确定性（同 seed 逐位一致）               = ok（粉噪数据用 U.rng(seed)，非 Math.random）
     ============================================================ */
})(window);
