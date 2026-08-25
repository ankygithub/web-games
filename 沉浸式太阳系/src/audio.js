// 程序化音频引擎（最佳实践 · 第一部分）：
// 粉噪底料 + 分层滤波环境声 + 五声音阶 mood 生成式音乐 + 程序化卷积混响 + 事件音效限流
// 纯 Web Audio 合成，零音频资源；用户手势后创建 AudioContext

// mood 表：每颗天体一套（root 音高 / 五声音阶 / 明暗 / pad 厚度 / 拨弦间隔）
const MOODS = {
  space:   { root: 40, scale: [0, 3, 7, 10],     bright: 900,  pad: 0.15, every: [4.5, 9.0], oct: -12, drone: 0.03 },
  sun:     { root: 36, scale: [0, 3, 7, 10],    bright: 700,  pad: 0.16, every: [4.0, 8.0], oct: -12, drone: 0.075 },
  mercury: { root: 60, scale: [0, 3, 5, 7, 10], bright: 1300, pad: 0.12, every: [1.3, 2.5], oct: 0, drone: 0.03 },
  venus:   { root: 58, scale: [0, 2, 4, 7, 9],  bright: 1800, pad: 0.22, every: [2.6, 5.0], oct: 0, drone: 0.04 },
  earth:   { root: 52, scale: [0, 2, 4, 7, 9],  bright: 2600, pad: 0.24, every: [3.4, 6.5], oct: 0, drone: 0.045 },
  mars:    { root: 50, scale: [0, 3, 5, 7, 10], bright: 1100, pad: 0.16, every: [2.2, 4.6], oct: -12, drone: 0.05 },
  jupiter: { root: 38, scale: [0, 3, 7, 10],    bright: 900,  pad: 0.30, every: [5.0, 9.0], oct: -12, drone: 0.09 },
  saturn:  { root: 55, scale: [0, 2, 5, 7, 10], bright: 2400, pad: 0.20, every: [3.8, 7.0], oct: 0, drone: 0.035 },
  uranus:  { root: 57, scale: [0, 3, 7, 10, 14], bright: 1500, pad: 0.14, every: [4.5, 8.5], oct: -12, drone: 0.03 },
  neptune: { root: 45, scale: [0, 3, 5, 8, 10], bright: 1000, pad: 0.26, every: [5.5, 10],  oct: -12, drone: 0.05 },
};

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.started = false;
    this.mood = 'space';
    this.nextPad = 0;
    this.nextNote = 0;
    this.cooldowns = {};
    this.vol = { master: 0.8, music: 0.85, amb: 0.4 };
    this.muted = false;
  }

  // 用户手势后调用：创建并启动音频上下文
  ensure() {
    if (!this.ctx) this.create();
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.started = true;
  }

  create() {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;

    // master -> compressor -> destination
    const master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 22; comp.ratio.value = 3.2;
    comp.attack.value = 0.02; comp.release.value = 0.35;
    master.connect(comp); comp.connect(ctx.destination);
    this.master = master;
    // master 1.5s 淡入（消启动爆音）
    const now = ctx.currentTime;
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(this.muted ? 0.0001 : this.vol.master, now + 1.5);

    // 总线
    const musicBus = ctx.createGain(); musicBus.gain.value = this.vol.music; musicBus.connect(master);
    const ambBus = ctx.createGain(); ambBus.gain.value = this.vol.amb; ambBus.connect(master);
    const sfxBus = ctx.createGain(); sfxBus.gain.value = 1; sfxBus.connect(master);
    this.musicBus = musicBus; this.ambBus = ambBus; this.sfxBus = sfxBus;

    // 卷积混响（程序化 IR，独立 send）
    const convolver = ctx.createConvolver();
    convolver.buffer = this.makeIR();
    const wet = ctx.createGain(); wet.gain.value = 0.9; convolver.connect(wet); wet.connect(master);
    this.wet = wet;
    // 音乐干声为主（send 减小，保清晰度）；环境只带一点尾巴
    this.musicSend = ctx.createGain(); this.musicSend.gain.value = 0.3; this.musicSend.connect(convolver);
    this.ambSend = ctx.createGain(); this.ambSend.gain.value = 0.15; this.ambSend.connect(convolver);
    this.sfxSend = ctx.createGain(); this.sfxSend.gain.value = 0.3; this.sfxSend.connect(convolver);

    // 深空环境声：一路粉噪 -> 分层滤波
    const noise = ctx.createBufferSource();
    noise.buffer = this.makePink();
    noise.loop = true;
    const split = ctx.createGain();
    noise.connect(split);
    this.noiseSource = noise;

    // 低频宇宙嗡鸣（身体感，压低 + LFO 呼吸，避免静态轰鸣）
    this.ambLow = this.makeFilterBranch(split, 'lowpass', 110, 0.16, ambBus);
    // 中频"风"的嗓音（更柔）
    this.ambMid = this.makeFilterBranch(split, 'bandpass', 620, 0.07, ambBus);
    // 高频星尘闪烁（若有若无）
    this.ambHigh = this.makeFilterBranch(split, 'highpass', 3400, 0.03, ambBus);
    // 极低 sub drone（正弦，托底不用吵）
    const sub = ctx.createOscillator();
    sub.type = 'sine'; sub.frequency.value = 34;
    const subG = ctx.createGain(); subG.gain.value = 0.035;
    sub.connect(subG); subG.connect(ambBus);
    sub.start();
    // 环境声 LFO：缓慢起伏，让"深空"活起来而不是一成不变的噪音
    const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 0.045;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.05;   // 低频带 ±0.05
    lfo.connect(lfoGain); lfoGain.connect(this.ambLow.g.gain);
    lfo.start();
    const lfo2 = ctx.createOscillator(); lfo2.type = 'sine'; lfo2.frequency.value = 0.08;
    const lfo2Gain = ctx.createGain(); lfo2Gain.gain.value = 0.025; // 中频带 ±0.025
    lfo2.connect(lfo2Gain); lfo2Gain.connect(this.ambMid.g.gain);
    lfo2.start();

    noise.start();

    // 生成式音乐
    this.moodObj = MOODS[this.mood];
    this.nextPad = now + 0.2;
    this.nextNote = now + 0.5;
    this.applyDrone(now);
  }

  // 分层滤波分支：同一噪声源 -> BiquadFilter -> gain -> 目标总线
  makeFilterBranch(src, type, freq, gain, bus) {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = 0.8;
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(f); f.connect(g); g.connect(bus);
    return { f, g };
  }

  // 程序化混响 IR：3.2s 指数衰减噪声 + 前 80ms 早期反射增强
  makeIR() {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * 3.2);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, 2.6);
        const sparkle = i < ctx.sampleRate * 0.08 ? 1.6 : 1.0;
        d[i] = (Math.random() * 2 - 1) * env * sparkle;
      }
    }
    return buf;
  }

  // 粉噪（一键级联公式，双声道各自生成）
  makePink() {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + w * 0.0990460;
        b1 = 0.96300 * b1 + w * 0.2965164;
        b2 = 0.57000 * b2 + w * 1.0526913;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.28;
      }
    }
    return buf;
  }

  // ---------- mood 切换（交叉淡入：旧 pad 自然收尾，新参数接管） ----------
  setMood(id) {
    if (!this.ctx || !this.started) { this.mood = id; return; }
    if (id === this.mood) return;
    this.mood = id;
    this.moodObj = MOODS[id];
    this.applyDrone(this.ctx.currentTime);
  }

  applyDrone(t) {
    const ctx = this.ctx;
    const m = this.moodObj;
    const freq = midi(m.root - 24);
    if (!this.drone) {
      const o = ctx.createOscillator(); o.type = 'sine';
      const g = ctx.createGain(); g.gain.value = m.drone;
      o.connect(g); g.connect(this.musicBus);
      o.start();
      this.drone = { o, g };
    }
    const d = this.drone;
    d.o.frequency.setTargetAtTime(freq, t, 1.0);
    d.o.detune.setTargetAtTime(-4, t, 1.0);
    d.g.gain.setTargetAtTime(m.drone, t, 1.0);
  }

  // ---------- 每帧调度（lookahead 预排） ----------
  tick() {
    if (!this.ctx || !this.started) return;
    const ctx = this.ctx;
    if (ctx.state !== 'running') return;
    const look = ctx.currentTime + 1.2;
    while (this.nextPad < look) {
      const dur = this.schedulePad(this.nextPad);
      this.nextPad += dur * 0.72;   // 前后重叠 72%，永不中断
    }
    while (this.nextNote < look) {
      this.scheduleNote(this.nextNote);
      this.nextNote += this.randInterval();
    }
  }

  randInterval() {
    const m = this.moodObj;
    return m.every[0] + Math.random() * (m.every[1] - m.every[0]);
  }

  // Pad（和弦垫）：根音 + 随机两音 + 高八度，每音双失谐振荡器，低通按 bright
  schedulePad(t) {
    const ctx = this.ctx;
    const m = this.moodObj;
    const notes = [0];
    const sc = m.scale;
    // 取两个不重复的 scale 音
    const a = pick(sc), b = pick(sc.filter(v => v !== a));
    notes.push(a, b, 12);
    const dur = 9 + Math.random() * 5;

    const bus = ctx.createGain();
    // 提高 pad 峰值，让音乐成为前景（m.pad 是强度因子，乘 1.6 放大）
    const peak = m.pad * 1.6;
    bus.gain.setValueAtTime(0.0001, t);
    bus.gain.exponentialRampToValueAtTime(peak, t + 2.2);
    bus.gain.setValueAtTime(peak, t + dur - 2.2);
    bus.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = m.bright;
    bus.connect(lp); lp.connect(this.musicBus); lp.connect(this.musicSend);

    for (const semi of notes) {
      const f = midi(m.root + semi + (m.oct || 0));
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator();
        o.type = Math.random() < 0.5 ? 'sine' : 'triangle';
        o.frequency.value = f;
        o.detune.value = det;
        const g = ctx.createGain(); g.gain.value = 0.24;
        o.connect(g); g.connect(bus);
        o.start(t);
        o.stop(t + dur + 0.2);
      }
    }
    return dur;
  }

  // 拨弦（旋律点）：稀疏、立体声摆位、主音 + 高八度泛音
  scheduleNote(t) {
    const ctx = this.ctx;
    const m = this.moodObj;
    const semi = pick(m.scale);
    const f = midi(m.root + semi);
    const dur = 1.5 + Math.random() * 2.2;
    const pan = ctx.createStereoPanner();
    pan.pan.value = (Math.random() * 2 - 1) * 0.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.15, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    pan.connect(g); g.connect(this.musicBus); g.connect(this.musicSend);

    const o = ctx.createOscillator();
    o.type = 'sine'; o.frequency.value = f;
    o.connect(pan); o.start(t); o.stop(t + dur + 0.1);

    // 高八度泛音轻叠
    const o2 = ctx.createOscillator();
    o2.type = 'sine'; o2.frequency.value = f * 2;
    const g2 = ctx.createGain(); g2.gain.value = 0.45;
    o2.connect(g2); g2.connect(pan); o2.start(t); o2.stop(t + dur + 0.1);
  }

  // ---------- 事件音效（限流） ----------
  event(id) {
    if (!this.ctx || !this.started) return;
    const now = this.ctx.currentTime;
    const cd = { lock: 0.7, sun: 1.1, belt: 0.6, cruise: 0.8 }[id] || 0.5;
    if (this.cooldowns[id] && now - this.cooldowns[id] < cd) return;
    this.cooldowns[id] = now;
    const m = this.moodObj;
    switch (id) {
      case 'lock': {
        // 锁定星球：一声高八度铃（音阶内）
        const f = midi(m.root + 12 + pick(m.scale));
        this.blip(f, 0.0001, 0.08, 1.4, 'sine', 0.5);
        break;
      }
      case 'sun': {
        // 靠近太阳：低频警示
        this.blip(58, 0.0001, 0.12, 1.6, 'sawtooth', 0.25);
        break;
      }
      case 'belt': {
        // 穿越行星带：短促咔哒
        this.blip(900, 0.0001, 0.03, 0.2, 'square', 0.08);
        break;
      }
      case 'cruise': {
        this.blip(midi(m.root + 7), 0.0001, 0.06, 1.0, 'sine', 0.3);
        break;
      }
    }
  }

  blip(freq, t0, peak, dur, type, level) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = type; o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t + t0);
    g.gain.exponentialRampToValueAtTime(level, t + t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + t0 + dur);
    o.connect(g); g.connect(this.sfxBus); g.connect(this.sfxSend);
    o.start(t + t0); o.stop(t + t0 + dur + 0.1);
  }

  // ---------- 音量 / 静音 ----------
  setVol(kind, v) {
    this.vol[kind] = v;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const target = this.muted ? 0.0001 : v;
    if (kind === 'master') this.master.gain.setTargetAtTime(target, t, 0.1);
    if (kind === 'music') this.musicBus.gain.setTargetAtTime(target, t, 0.1);
    if (kind === 'amb') this.ambBus.gain.setTargetAtTime(target, t, 0.1);
  }
  setMuted(m) {
    this.muted = m;
    if (this.ctx) {
      const t = this.ctx.currentTime;
      this.master.gain.setTargetAtTime(m ? 0.0001 : this.vol.master, t, 0.08);
    }
  }
}

function midi(n) { return 440 * Math.pow(2, (n - 69) / 12); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
