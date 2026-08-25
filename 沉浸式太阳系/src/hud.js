// DOM HUD：行星导航条 / 天体信息卡 / 设置面板（画质·影像·声音）/ 开场与统计
// 低干扰：导航条 + 单张信息卡 + 折叠设置面板（最佳实践 UI 分层）

import * as THREE from 'three';
import { ALL_BODIES, DOT_COLORS, QUALITY_KEYS } from './config.js';

export function createHUD(callbacks) {
  const $ = (id) => document.getElementById(id);
  const nav = $('nav');
  const card = $('card');
  const title = $('title');
  const boot = $('boot');
  const panel = $('panel');
  const fpsEl = $('fps');

  // ---------- 导航条 ----------
  ALL_BODIES.forEach((b) => {
    const dot = document.createElement('button');
    dot.className = 'dot';
    dot.dataset.id = b.id;
    const i = document.createElement('i');
    const c = new THREE.Color(DOT_COLORS[b.id] ?? 0xffffff);
    i.style.background = `rgb(${(c.r * 255) | 0},${(c.g * 255) | 0},${(c.b * 255) | 0})`;
    const s = document.createElement('span');
    s.textContent = b.name;
    dot.appendChild(i); dot.appendChild(s);
    dot.addEventListener('click', () => callbacks.onPick(b.id));
    nav.appendChild(dot);
  });

  const dots = nav.querySelectorAll('.dot');

  // ---------- 信息卡 ----------
  const cName = $('c-name'), cMood = $('c-mood'), cTable = $('c-table');

  function showCard(def) {
    cName.innerHTML = `${def.name}<small>${def.en.toUpperCase()}</small>`;
    cMood.textContent = '♪ ' + (def.moodName || '');
    const real = def.real || {};
    const rows = [
      ['直径', real.diameter || '—'],
      ['距太阳', real.dist || '—'],
      ['表面温度', real.temp || '—'],
      ['大气', real.atmo || '—'],
      ['特征', real.feature || '—'],
    ];
    cTable.innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
    card.classList.remove('hide');
  }
  function hideCard() { card.classList.add('hide'); }

  // ---------- 顶部导航高亮 ----------
  function setActive(id) {
    dots.forEach((d) => d.classList.toggle('on', d.dataset.id === id));
  }

  // ---------- 控制按钮 ----------
  const bCruise = $('b-cruise'), bSound = $('b-sound');
  bCruise.addEventListener('click', () => callbacks.onCruise());
  bSound.addEventListener('click', () => callbacks.onSoundToggle());
  $('b-gear2').addEventListener('click', togglePanel);
  $('gear').addEventListener('click', togglePanel);
  function togglePanel() { panel.classList.toggle('on'); }

  function setCruiseBtn(on) { bCruise.classList.toggle('on', on); bCruise.textContent = on ? '⏸' : '▶'; }
  function setSoundBtn(on) { bSound.classList.toggle('on', on); bSound.textContent = on ? '♪' : '×'; }

  // ---------- 开场 ----------
  function dismissTitle() {
    title.classList.add('gone');
    setTimeout(() => title.remove(), 1500);
  }
  title.addEventListener('click', () => {
    callbacks.onEnter();
    dismissTitle();
  });

  // ---------- 加载遮罩 ----------
  function dismissBoot() { boot.classList.add('gone'); setTimeout(() => boot.remove(), 1400); }

  // ---------- 设置面板 ----------
  const qchips = $('qchips');
  QUALITY_KEYS.forEach((q) => {
    const chip = document.createElement('button');
    chip.className = 'chip';
    chip.dataset.q = q;
    chip.textContent = q;
    chip.addEventListener('click', () => callbacks.onQuality(q));
    qchips.appendChild(chip);
  });
  function setQuality(q) {
    qchips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.q === q));
  }

  const togAdapt = $('tog-adapt');
  togAdapt.addEventListener('click', () => {
    togAdapt.classList.toggle('on');
    callbacks.onAdapt(togAdapt.classList.contains('on'));
  });
  function setAdapt(on) { togAdapt.classList.toggle('on', on); }

  // 滑杆绑定
  const binds = [
    ['s-res', 'v-res', 'onRes', 1.0],
    ['s-bloom', 'v-bloom', 'onBloom', 1.0],
    ['s-dof', 'v-dof', 'onDof', 1.0],
    ['s-exp', 'v-exp', 'onExp', 1.0],
    ['s-volume', 'v-volume', 'onVolumeMaster', 0.8],
    ['s-music', 'v-music', 'onVolumeMusic', 0.85],
    ['s-amb', 'v-amb', 'onVolumeAmb', 0.4],
  ];
  const sliderCbs = {};
  binds.forEach(([id, vid, cb, def]) => {
    const el = $(id), vEl = $(vid);
    el.value = def; vEl.textContent = def.toFixed(2);
    sliderCbs[cb] = (v) => { vEl.textContent = (+v).toFixed(2); };
    el.addEventListener('input', () => {
      sliderCbs[cb](el.value);
      callbacks[cb](parseFloat(el.value));
    });
  });
  // 回填持久化设置
  function setSliders(vals) {
    if (vals.res != null) { $('s-res').value = vals.res; sliderCbs.onRes(vals.res); }
    if (vals.volume != null) { $('s-volume').value = vals.volume; sliderCbs.onVolumeMaster(vals.volume); }
    if (vals.music != null) { $('s-music').value = vals.music; sliderCbs.onVolumeMusic(vals.music); }
    if (vals.amb != null) { $('s-amb').value = vals.amb; sliderCbs.onVolumeAmb(vals.amb); }
  }

  const togMute = $('tog-mute');
  togMute.addEventListener('click', () => {
    togMute.classList.toggle('on');
    callbacks.onMute(togMute.classList.contains('on'));
    setSoundBtn(!togMute.classList.contains('on'));
  });
  function setMute(on) { togMute.classList.toggle('on', on); setSoundBtn(!on); }

  // ---------- 状态 ----------
  const stats = $('stats');
  function setStats(fps, ms, calls, bodies) {
    stats.innerHTML =
      `FPS ${fps}<br>帧时 ${ms.toFixed(1)} ms<br>绘制 ${calls} 次<br>焦点 ${bodies || '宏观'}`;
  }
  let fpsTimer = 0;
  function fpsTick(now, fps, ms, calls, bodies) {
    if (now - fpsTimer > 500) {
      fpsTimer = now;
      fpsEl.textContent = `${fps} FPS · ${ms.toFixed(1)}ms`;
      setStats(fps, ms, calls, bodies);
    }
  }

  // 进入后显示 HUD
  function showHUD() { $('hud').classList.add('on'); $('hint').classList.remove('gone'); }

  return {
    showCard, hideCard, setActive, setCruiseBtn, setSoundBtn,
    setQuality, setAdapt, setMute, setSliders,
    dismissBoot, dismissTitle, showHUD, fpsTick, togglePanel,
  };
}
