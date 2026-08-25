// ============================================================================
// audio.js —— 中式生成式音乐 + 园林环境声景（纯 Web Audio，零音频文件）。
// 参考《沉浸式Web体验最佳实践》音频配方：粉噪底料 / 分层滤波 / 五声 mood 表 /
// lookahead 时间线预排 / 程序卷积混响。mood 随 四时×昼夜×天气 自动变化。
// ============================================================================

let AC = null;            // AudioContext（用户手势后才创建）
let master, comp, musicBus, ambBus, reverb, analyser = null;

const S = {
  volume: 0.8, music: 0.7, ambience: 0.8, muted: false, started: false,
  moodKey: '', notes: 0, // notes: 已排程音符计数（验证音乐确实在生成）
};

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------
function pinkNoiseBuffer(len) {
  const buf = AC.createBuffer(2, len, AC.sampleRate);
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

function makeIR(len) {
  // 程序卷积混响：3.2s 指数衰减 + 前 80ms 早期反射增强（廊下余音）
  const buf = AC.createBuffer(2, len, AC.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.pow(1 - t, 2.6);
      const sparkle = i < AC.sampleRate * 0.08 ? 1.6 : 1.0;
      d[i] = (Math.random() * 2 - 1) * env * sparkle;
    }
  }
  return buf;
}

const SCALE_MAJ = [0, 2, 4, 7, 9, 12]; // 宫商角徵羽 + 高八度
const SEASON_ROOT = [196.0, 220.0, 174.61, 146.83]; // 春G3 夏A3 秋F3 冬D3
const TIME_BRIGHT = [1500, 1800, 1250, 950];        // 晨/昼/昏/夜 pad 低通
const TIME_PLUCK = [[2.5, 5.0], [2.0, 4.5], [3.5, 7.0], [5.0, 10.0]]; // 拨弦间隔
const LEAD_BY_TIME = ['guzheng', 'guzheng', 'xiao', 'guqin'];

// ---------------------------------------------------------------------------
// mood 表计算（每帧从 ENV/L 推导，任何变化都平滑追帧）
// ---------------------------------------------------------------------------
function nearestTime(ENV) {
  const keys = [0.10, 0.36, 0.55, 0.78];
  let bi = 1, bd = 9;
  for (let i = 0; i < keys.length; i++) {
    const d = Math.abs(keys[i] - ENV.time);
    if (d < bd) { bd = d; bi = i; }
  }
  return bi;
}

function currentMood(ENV, L) {
  // 视觉主导季节：过渡中 season+blend，过渡完成即 season
  let sEff = ENV.season;
  if (ENV.seasonBlend < 1) sEff += ENV.seasonBlend;
  const season = Math.max(0, Math.min(3, Math.round(sEff) % 4));
  const tp = nearestTime(ENV);
  const pl = TIME_PLUCK[tp];
  return {
    season, tp,
    root: SEASON_ROOT[season],
    scale: SCALE_MAJ,
    bright: TIME_BRIGHT[tp],
    plMin: pl[0], plMax: pl[1],
    lead: LEAD_BY_TIME[tp],
    noteDensity: (L && L.noteDensity != null ? L.noteDensity : 0.85),
    weather: L ? L.weather : ENV.weather,
  };
}

function moodKeyOf(m) { return m.season + '|' + m.tp + '|' + m.lead; }

// ---------------------------------------------------------------------------
// 乐器：Pad / 拨弦(Karplus-Strong) / 箫 / 磬·木鱼
// ---------------------------------------------------------------------------
function node(ctor, opts) {
  const n = AC[ctor](opts);
  return n;
}

function schedulePad(t, m) {
  S.notes++;
  // 3 音（根/随机两音/高八度）× 每音两个失谐 ±6 音分振荡器，正弦/三角混合，低通按 bright
  const dur = 9 + Math.random() * 5;
  const notes = [0];
  while (notes.length < 3) {
    const s = m.scale[Math.floor(Math.random() * m.scale.length)];
    if (notes.indexOf(s) < 0) notes.push(s);
  }
  for (const semi of notes) {
    const f = m.root * Math.pow(2, semi / 12);
    for (const det of [-6, 6]) {
      const o = node('createOscillator');
      o.type = Math.random() < 0.5 ? 'sine' : 'triangle';
      o.frequency.value = f * Math.pow(2, det / 1200);
      const g = node('createGain');
      const gv = 0.028 * m.noteDensity;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gv, t + 1.6);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      const lp = node('createBiquadFilter');
      lp.type = 'lowpass'; lp.frequency.value = m.bright; lp.Q.value = 0.7;
      const pan = node('createStereoPanner'); pan.pan.value = Math.random() * 0.5 - 0.25;
      o.connect(lp); lp.connect(g); g.connect(pan); pan.connect(musicBus);
      o.start(t); o.stop(t + dur + 0.3);
    }
  }
}

function schedulePluck(t, m) {
  S.notes++;
  // 古筝/古琴拨弦：Karplus-Strong 弦模型 + 立体声摆位
  const semi = m.scale[Math.floor(Math.random() * m.scale.length)];
  const oct = m.lead === 'guqin' ? -12 : 0;
  const f = m.root * Math.pow(2, (semi + oct) / 12);
  const dur = m.lead === 'guqin' ? 2.6 + Math.random() * 1.2 : 0.9 + Math.random() * 0.7;
  const len = Math.max(2, Math.floor(AC.sampleRate / f));
  const buf = AC.createBuffer(1, len, AC.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.55;
  const src = node('createBufferSource'); src.buffer = buf;
  const lp = node('createBiquadFilter'); lp.type = 'lowpass';
  lp.frequency.value = f * (m.lead === 'guqin' ? 1.6 : 2.4); lp.Q.value = 1.1;
  const g = node('createGain');
  const peak = 0.16 * m.noteDensity;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const pan = node('createStereoPanner'); pan.pan.value = Math.random() * 1.2 - 0.6;
  const send = node('createGain'); send.gain.value = 0.5;
  src.connect(lp); lp.connect(g); g.connect(pan); pan.connect(musicBus);
  g.connect(send); send.connect(reverb);
  src.start(t); src.stop(t + dur + 0.15);
}

function scheduleLead(t, m) {
  S.notes++;
  // 箫/笛：正弦 + 谐波 + 颤音 + 呼吸噪声（昏/雨主奏）
  const semi = m.scale[Math.floor(Math.random() * m.scale.length)];
  const f = m.root * Math.pow(2, semi / 12) * 2;
  const dur = 3.2 + Math.random() * 2.6;
  const g = node('createGain');
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.10 * m.noteDensity, t + 0.35);
  g.gain.linearRampToValueAtTime(0.10 * m.noteDensity, t + dur - 0.5);
  g.gain.linearRampToValueAtTime(0.0001, t + dur);
  const lp = node('createBiquadFilter'); lp.type = 'lowpass'; lp.frequency.value = m.bright * 1.3;
  const vib = node('createOscillator'); vib.frequency.value = 5.4;
  const vibG = node('createGain'); vibG.gain.value = f * 0.018;
  vib.connect(vibG); vibG.connect(lp.frequency); vib.start(t);
  const o = node('createOscillator'); o.type = 'sine'; o.frequency.value = f;
  const o2 = node('createOscillator'); o2.type = 'sine'; o2.frequency.value = f * 2;
  const g2 = node('createGain'); g2.gain.value = 0.18;
  const o3 = node('createOscillator'); o3.type = 'sine'; o3.frequency.value = f * 3;
  const g3 = node('createGain'); g3.gain.value = 0.06;
  const pan = node('createStereoPanner'); pan.pan.value = Math.random() * 0.4 - 0.2;
  const send = node('createGain'); send.gain.value = 0.65;
  o.connect(lp); o2.connect(g2); g2.connect(lp); o3.connect(g3); g3.connect(lp);
  lp.connect(g); g.connect(pan); pan.connect(musicBus); g.connect(send); send.connect(reverb);
  o.start(t); o2.start(t); o3.start(t); o.stop(t + dur + 0.2); o2.stop(t + dur + 0.2); o3.stop(t + dur + 0.2);
}

function schedulePerc(t, m) {
  S.notes++;
  // 磬（高频非谐波长衰减）或 木鱼（短促敲击），限流间隔由 noteDensity 稀释
  if (Math.random() > m.noteDensity) return;
  const isQing = Math.random() < 0.4;
  if (isQing) {
    const f = m.root * 4;
    const o = node('createOscillator'); o.type = 'sine'; o.frequency.value = f;
    const o2 = node('createOscillator'); o.type = 'sine'; o.frequency.value = f * 2.76;
    const g2 = node('createGain'); g2.gain.value = 0.22;
    const g = node('createGain');
    const dur = 2.4 + Math.random() * 1.6;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.045, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const pan = node('createStereoPanner'); pan.pan.value = Math.random() * 1.2 - 0.6;
    const send = node('createGain'); send.gain.value = 0.7;
    o.connect(g); o2.connect(g2); g2.connect(g);
    g.connect(pan); pan.connect(musicBus); g.connect(send); send.connect(reverb);
    o.start(t); o2.start(t); o.stop(t + dur + 0.2); o2.stop(t + dur + 0.2);
  } else {
    // 木鱼
    const o = node('createOscillator'); o.type = 'sine'; o.frequency.value = 660 + Math.random() * 120;
    const g = node('createGain');
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.11, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    const bp = node('createBiquadFilter'); bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 6;
    o.connect(bp); bp.connect(g); g.connect(musicBus);
    o.start(t); o.stop(t + 0.2);
  }
}

// ---------------------------------------------------------------------------
// 环境声（粉噪分层 + 生物声）
// ---------------------------------------------------------------------------
let amb = null;

function buildAmbient() {
  const noise = node('createBufferSource');
  noise.buffer = pinkNoiseBuffer(Math.floor(AC.sampleRate * 2.5));
  noise.loop = true;
  const dry = node('createGain'); dry.gain.value = 1;

  const mk = (type, freq, Q, g) => {
    const f = node('createBiquadFilter'); f.type = type; f.frequency.value = freq; f.Q.value = Q || 1;
    const gn = node('createGain'); gn.gain.value = g;
    return { f, gn };
  };

  // 池水：低通(涌) + 带通(涟漪)
  const waterA = mk('lowpass', 150, 0.7, 0.0);
  const waterB = mk('bandpass', 700, 0.8, 0.0);
  // 竹林风：带通(嗓音) + 高通(叶嘶)
  const windA = mk('bandpass', 520, 1.2, 0.0);
  const windB = mk('highpass', 2400, 0.7, 0.0);
  // 雨：带通(雨点) + 低通(落土)
  const rainA = mk('bandpass', 1850, 0.9, 0.0);
  const rainB = mk('lowpass', 420, 0.7, 0.0);

  noise.connect(dry);
  for (const a of [waterA, waterB, windA, windB, rainA, rainB]) {
    dry.connect(a.f); a.f.connect(a.gn); a.gn.connect(ambBus);
  }
  noise.start();

  // 生物声发生器
  const bio = { bird: null, cricket: null, cicada: null, nextBird: 0, nextCri: 0 };
  // 蝉：高频持续音 + 慢调幅（夏昼）
  const cicadaO = node('createOscillator'); cicadaO.type = 'sine'; cicadaO.frequency.value = 4000;
  const cicadaAM = node('createOscillator'); cicadaAM.type = 'sine'; cicadaAM.frequency.value = 0.4;
  const cicadaGain = node('createGain'); cicadaGain.gain.value = 0.0;
  const cicadaLvl = node('createGain'); cicadaLvl.gain.value = 0.0;
  cicadaAM.connect(cicadaGain.gain);
  cicadaO.connect(cicadaGain); cicadaGain.connect(cicadaLvl); cicadaLvl.connect(ambBus);
  cicadaO.start(); cicadaAM.start();

  amb = {
    waterA, waterB, windA, windB, rainA, rainB,
    cicadaLvl, cicadaGain,
    bio, noise, dry,
  };
}

function chirpBird(t) {
  // 晨鸟：短促 FM 啁啾（2.5~4kHz，2~3 连音）
  const base = 2600 + Math.random() * 1400;
  const n = 2 + Math.floor(Math.random() * 2);
  let t0 = t;
  for (let i = 0; i < n; i++) {
    const o = node('createOscillator'); o.type = 'sine';
    const f0 = base * (0.9 + Math.random() * 0.25);
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(f0 * (1.5 + Math.random() * 0.5), t0 + 0.09);
    const g = node('createGain');
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.05, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
    const pan = node('createStereoPanner'); pan.pan.value = Math.random() * 1.6 - 0.8;
    o.connect(g); g.connect(pan); pan.connect(ambBus);
    o.start(t0); o.stop(t0 + 0.2);
    t0 += 0.16 + Math.random() * 0.1;
  }
}

function chirpCricket(t) {
  const o = node('createOscillator'); o.type = 'sine';
  const f = 2400 + Math.random() * 1600;
  o.frequency.value = f;
  const g = node('createGain');
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.03, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
  const pan = node('createStereoPanner'); pan.pan.value = Math.random() * 1.8 - 0.9;
  o.connect(g); g.connect(pan); pan.connect(ambBus);
  o.start(t); o.stop(t + 0.2);
}

// ---------------------------------------------------------------------------
// 对外接口
// ---------------------------------------------------------------------------
function ensure() {
  if (AC) return;
  AC = new (window.AudioContext || window.webkitAudioContext)();
  master = AC.createGain();
  master.gain.setValueAtTime(0.0001, AC.currentTime);
  master.gain.exponentialRampToValueAtTime(Math.max(S.volume, 0.001), AC.currentTime + 1.5);
  comp = AC.createDynamicsCompressor();
  comp.threshold.value = -14; comp.knee.value = 22; comp.ratio.value = 3.2;
  comp.attack.value = 0.02; comp.release.value = 0.35;
  // 分析器：插在 master 与 compressor 之间，供验证实际出声强度（RMS）
  analyser = AC.createAnalyser();
  analyser.fftSize = 1024;
  master.connect(analyser); analyser.connect(comp); comp.connect(AC.destination);

  musicBus = AC.createGain(); musicBus.gain.value = S.music;
  ambBus = AC.createGain(); ambBus.gain.value = S.ambience;
  musicBus.connect(master); ambBus.connect(master);

  reverb = AC.createConvolver();
  reverb.buffer = makeIR(Math.floor(AC.sampleRate * 3.2));
  const revG = AC.createGain(); revG.gain.value = 0.5;
  reverb.connect(revG); revG.connect(master);
  // 音乐 send 进混响（湿）；环境只带一点尾巴（干）
  const ambRev = AC.createGain(); ambRev.gain.value = 0.12;
  ambBus.connect(ambRev); ambRev.connect(reverb);

  buildAmbient();
  S.started = true;
}

export function unlock() {
  ensure();
  if (AC && AC.state === 'suspended') AC.resume();
}

export function toggleMute() {
  S.muted = !S.muted;
  if (master) master.gain.setTargetAtTime(S.muted ? 0.0001 : Math.max(S.volume, 0.001), AC.currentTime, 0.05);
  return S.muted;
}
export function setMuted(b) { S.muted = !!b; toggleMute(); }
export function setVolume(v) {
  S.volume = Math.max(0.001, v);
  if (master) master.gain.setTargetAtTime(S.muted ? 0.0001 : S.volume, AC.currentTime, 0.05);
}
export function setMusic(v) { S.music = Math.max(0.001, v); if (musicBus) musicBus.gain.setTargetAtTime(S.music, AC.currentTime, 0.05); }
export function setAmbience(v) { S.ambience = Math.max(0.001, v); if (ambBus) ambBus.gain.setTargetAtTime(S.ambience, AC.currentTime, 0.05); }

// ---------------------------------------------------------------------------
// 调度与更新
// ---------------------------------------------------------------------------
export function init(ctx) {
  ctx.world.audio = {
    unlock, toggleMute, setMuted, setVolume, setMusic, setAmbience,
    started: () => S.started,
    ctxState: () => (AC ? AC.state : 'none'),   // 调试/验证：AudioContext 状态
    notes: () => S.notes,                        // 调试/验证：已排程音符数
    level: () => {                               // 调试/验证：实际出声强度 RMS
      if (!analyser) return 0;
      const buf = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(buf);
      let s = 0;
      for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      return Math.sqrt(s / buf.length);
    },
    mood: () => S.moodKey,                       // 调试/对齐验证：当前音乐 mood
  };
}

export function update(dt, _t, _L) {
  if (!S.started) return;
  const tNow = AC.currentTime;
  const ENV = window.__game ? window.__game.ENV : null;
  if (!ENV) return;
  const L = window.__game && window.__game.world ? window.__game.world.L : null;

  const m = currentMood(ENV, L);
  const key = moodKeyOf(m);
  if (key !== S.moodKey) {
    S.moodKey = key;
    // 换 mood：重置音符节拍，mood 内部参数由各音色每次读取，无需额外操作
  }

  // lookahead 预排：未来 1s 内该发生的音全部排进 AudioContext 时钟
  const look = tNow + 1.0;
  if (!S.np) { S.np = tNow + 0.4; S.nq = tNow + 1.2; S.nl = tNow + 2.0; S.nk = tNow + 3.0; }
  while (S.np < look) { const d = 9 + Math.random() * 5; schedulePad(S.np, m); S.np += d * 0.72; }
  while (S.nq < look) { schedulePluck(S.nq, m); S.nq += m.plMin + Math.random() * (m.plMax - m.plMin); }
  if (m.lead === 'xiao' || m.lead === 'guzheng') {
    while (S.nl < look) { scheduleLead(S.nl, m); S.nl += 6 + Math.random() * 4; }
  }
  while (S.nk < look) { schedulePerc(S.nk, m); S.nk += 7 + Math.random() * 6; }

  // 环境声目标增益（由 L 的 bird/cicada/cricket + weather 驱动，平滑追帧）
  const now = AC.currentTime;
  const c = 0.6; // setTargetAtTime timeConstant
  const rain = (L && L.weather != null) ? L.weather : ENV.weather;
  const birdT = (L && L.bird != null) ? L.bird : 0;
  const cicadaT = (L && L.cicada != null) ? L.cicada : 0;
  const cricketT = (L && L.cricket != null) ? L.cricket : 0;

  if (amb) {
    const setG = (g, v) => g.gn.gain.setTargetAtTime(v, now, c);
    const baseWater = 0.045 + rain * 0.02;
    setG(amb.waterA, baseWater);
    setG(amb.waterB, 0.02 + rain * 0.04);
    setG(amb.windA, 0.05 + rain * 0.02);
    setG(amb.windB, 0.018);
    setG(amb.rainA, rain * 0.14);
    setG(amb.rainB, rain * 0.09);
    amb.cicadaLvl.gain.setTargetAtTime(cicadaT * 0.05, now, c);
    amb.cicadaGain.gain.setTargetAtTime(0.5 + 0.5 * Math.sin(now * 0.4), now, 0.3);

    // 鸟 / 虫：概率调度（限流）
    if (birdT > 0.05 && now > amb.bio.nextBird) {
      chirpBird(now);
      amb.bio.nextBird = now + 2.2 + (1 - birdT) * 6;
    }
    if (cricketT > 0.05 && now > amb.bio.nextCri) {
      chirpCricket(now);
      amb.bio.nextCri = now + 0.5 + (1 - cricketT) * 3;
    }
  }
}
