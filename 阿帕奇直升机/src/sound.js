// 程序化音效（WebAudio 合成，无外部资源）
export class Sound {
  constructor() {
    this.ctx = null;
    this.master = null;
    this._noiseBuf = null;
  }

  // 首次用户交互后启用
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    // 预生成噪声缓冲
    const len = this.ctx.sampleRate * 1.5;
    this._noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this._noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  setMuted(m) {
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  }

  _noise(dur, vol, freq, type = 'lowpass') {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t); src.stop(t + dur);
  }

  _tone(freq, dur, vol, type = 'square', slide = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur);
  }

  gun() { this._noise(0.06, 0.16, 2600, 'bandpass'); this._tone(180, 0.05, 0.05, 'square', -60); }
  hit() { this._noise(0.05, 0.1, 1200, 'bandpass'); }
  boom(big = false) {
    this._noise(big ? 0.7 : 0.4, big ? 0.55 : 0.35, big ? 340 : 500, 'lowpass');
    this._tone(big ? 70 : 100, big ? 0.5 : 0.3, big ? 0.3 : 0.2, 'sine', -40);
  }
  hurt() { this._tone(140, 0.25, 0.22, 'sawtooth', -90); this._noise(0.25, 0.2, 600, 'lowpass'); }
  pickup() { this._tone(520, 0.08, 0.12, 'triangle'); setTimeout(() => this._tone(780, 0.1, 0.12, 'triangle'), 70); }
  wave() { this._tone(330, 0.12, 0.14, 'triangle'); setTimeout(() => this._tone(440, 0.12, 0.14, 'triangle'), 110); setTimeout(() => this._tone(550, 0.18, 0.14, 'triangle'), 220); }
  gameover() { [330, 262, 196, 131].forEach((f, i) => setTimeout(() => this._tone(f, 0.4, 0.16, 'sawtooth', -30), i * 180)); }
  life() { this._tone(660, 0.1, 0.14, 'triangle'); setTimeout(() => this._tone(880, 0.16, 0.14, 'triangle'), 90); }
}
