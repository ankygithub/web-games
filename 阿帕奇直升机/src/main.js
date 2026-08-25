// 主入口：渲染器 / 场景 / 相机 / 游戏循环 / 状态机（菜单 → 战斗 → 暂停 → 结算）
import * as THREE from 'three';
import { buildEnvironment } from './terrain.js';
import { ChaseCam } from './camera.js';
import { FX } from './fx.js';
import { Game } from './sim.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { Sound } from './sound.js';

export function boot() {
  // ---------- 渲染器 ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.addEventListener('webglcontextlost', (e) => e.preventDefault(), false);
  document.getElementById('app').appendChild(renderer.domElement);

  // ---------- 场景 / 相机 / 系统 ----------
  const scene = new THREE.Scene();
  const env = buildEnvironment(scene);

  const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.5, 900);
  const cam = new ChaseCam(camera);
  const fx = new FX(scene);
  const input = new Input();
  const sound = new Sound();

  const project = (worldPos) => {
    const v = worldPos.clone().project(camera);
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
  };
  const hud = new Hud(project);
  const game = new Game(scene, input, fx, cam, hud, sound);

  let state = 'menu'; // menu | playing | paused | gameover

  // ---------- 状态切换 ----------
  function startGame() {
    sound.ensure();
    game.start();
    hud.hideMenu();
    hud.hidePause();
    hud.hideGameOver();
    state = 'playing';
  }
  function backToMenu() {
    game.reset();
    hud.hidePause();
    hud.hideGameOver();
    hud.showMenu();
    state = 'menu';
  }

  document.getElementById('btnStart').addEventListener('click', startGame);
  document.getElementById('btnRestart').addEventListener('click', startGame);
  document.getElementById('btnResume').addEventListener('click', () => { hud.hidePause(); state = 'playing'; });
  document.getElementById('btnQuit').addEventListener('click', backToMenu);
  document.getElementById('btnMenu').addEventListener('click', backToMenu);

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Enter' && (state === 'menu' || state === 'gameover')) startGame();
  });

  // 静音
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM') {
      const muted = input.toggleMute();
      sound.setMuted(muted);
      hud.toast(muted ? '已静音' : '声音已开启');
    }
  });

  // ---------- 自适应 ----------
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // ---------- 主循环 ----------
  let last = performance.now();
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    // 首次交互后启用声音
    if (input.anyKey) sound.ensure();

    // 暂停切换
    if (state === 'playing' && input.hit('pause')) {
      state = 'paused';
      hud.showPause();
    } else if (state === 'paused' && input.hit('pause')) {
      state = 'playing';
      hud.hidePause();
    }

    if (state === 'playing' || state === 'paused') {
      game.update(state === 'playing' ? dt : 0);
      cam.update(dt, game.player.pos);
      // 太阳阴影跟随玩家，保证阴影始终在视野内
      env.sun.target.position.copy(game.player.pos);
      env.sun.target.updateMatrixWorld();
      if (game.state === 'gameover') { state = 'gameover'; }
    } else if (state === 'menu' || state === 'gameover') {
      // 菜单环绕镜头
      const t = now * 0.00009;
      const r = 78;
      camera.position.set(Math.cos(t) * r, 36, Math.sin(t) * r);
      camera.lookAt(0, 8, 0);
    }

    fx.update(dt);
    hud.update(dt);
    renderer.render(scene, camera);
  });

  // 初始化相机对准
  camera.position.set(0, 46, 42);
  camera.lookAt(0, 0, 0);

  // 隐藏加载遮罩
  const bootEl = document.getElementById('boot');
  if (bootEl) { bootEl.classList.add('gone'); setTimeout(() => bootEl.remove(), 1700); }
  hud.showMenu();

  // 诊断钩子（便于自动化验证与调试）
  window.__game = game;
  window.__THREE = THREE;
}
