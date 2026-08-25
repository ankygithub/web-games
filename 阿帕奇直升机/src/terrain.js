// 场景环境：天空 / 地面贴图 / 战场地物散布 / 光照
import * as THREE from 'three';
import { WORLD } from './config.js';
import { buildProp } from './models.js';

// ---------- 程序化地面贴图（草/沙/道路网格） ----------
function makeGroundTexture() {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');

  // 基底：干燥沙土（与橄榄绿机体拉开对比）
  ctx.fillStyle = '#8f8763';
  ctx.fillRect(0, 0, size, size);

  // 大块草绿/沙斑
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * size, y = Math.random() * size;
    const r = 40 + Math.random() * 130;
    const g2 = ctx.createRadialGradient(x, y, 4, x, y, r);
    const tone = Math.random();
    g2.addColorStop(0, tone > 0.5 ? 'rgba(194,180,135,0.30)' : 'rgba(95,107,70,0.30)');
    g2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g2;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }

  // 细颗粒噪点（沙粒感）
  for (let i = 0; i < 9000; i++) {
    const x = Math.random() * size, y = Math.random() * size;
    const v = 70 + Math.random() * 60;
    ctx.fillStyle = `rgba(${v},${v - 4},${v - 26},0.30)`;
    ctx.fillRect(x, y, 2, 2);
  }

  // 道路网格（一条横向一条纵向的土路）
  ctx.fillStyle = 'rgba(178,162,110,0.85)';
  const road = 34;
  ctx.fillRect(0, size / 2 - road / 2, size, road);
  ctx.fillRect(size / 2 - road / 2, 0, road, size);
  // 车辙
  ctx.fillStyle = 'rgba(120,106,72,0.55)';
  for (let k = 0; k < 3; k++) {
    const o = (k - 1) * 7;
    ctx.fillRect(0, size / 2 + o, size, 3);
    ctx.fillRect(size / 2 + o, 0, 3, size);
  }
  // 道路十字口磨损
  ctx.fillStyle = 'rgba(140,124,84,0.55)';
  ctx.beginPath(); ctx.arc(size / 2, size / 2, 30, 0, Math.PI * 2); ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// ---------- 天空渐变背景 ----------
function makeSkyTexture() {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const ctx = c.getContext('2d');
  const grd = ctx.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0.0, '#a9c7e0');
  grd.addColorStop(0.45, '#cfe0ec');
  grd.addColorStop(0.72, '#dbe7ee');
  grd.addColorStop(1.0, '#c9d4c4');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------- 光照 ----------
function buildLights(scene) {
  const hemi = new THREE.HemisphereLight(0xdcebff, 0x5b6b3a, 0.85);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2dc, 2.4);
  sun.position.set(90, 150, 60);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -80; sun.shadow.camera.right = 80;
  sun.shadow.camera.top = 80; sun.shadow.camera.bottom = -80;
  sun.shadow.camera.near = 10; sun.shadow.camera.far = 400;
  scene.add(sun);
  scene.add(sun.target);
  return sun;
}

// ---------- 云朵（低模 billboard 群） ----------
function buildClouds(scene) {
  const group = new THREE.Group();
  const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.82 });
  for (let i = 0; i < 16; i++) {
    const cg = new THREE.Group();
    const puffs = 3 + (Math.random() * 3 | 0);
    for (let j = 0; j < puffs; j++) {
      const r = 4 + Math.random() * 7;
      const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), cloudMat);
      puff.position.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 8);
      puff.scale.y = 0.55;
      cg.add(puff);
    }
    cg.position.set((Math.random() - 0.5) * 620, 70 + Math.random() * 40, (Math.random() - 0.5) * 620);
    group.add(cg);
  }
  scene.add(group);
}

// ---------- 地物散布（避开中心出生区） ----------
const PROP_TYPES = ['oilTank', 'crate', 'sandbag', 'tree', 'bunker', 'barricade'];

function scatterProps(scene) {
  const group = new THREE.Group();
  const n = 46;
  for (let i = 0; i < n; i++) {
    const kind = PROP_TYPES[Math.random() * PROP_TYPES.length | 0];
    const p = buildProp(kind);
    const half = WORLD.size / 2 - 6;
    let x = (Math.random() * 2 - 1) * half;
    let z = (Math.random() * 2 - 1) * half;
    // 中心 36 单位范围内稀疏，保证出生区干净
    if (Math.abs(x) < 20 && Math.abs(z) < 20) {
      x = (x < 0 ? -1 : 1) * (24 + Math.random() * (half - 24));
      z = (z < 0 ? -1 : 1) * (24 + Math.random() * (half - 24));
    }
    p.position.set(x, 0, z);
    p.rotation.y = Math.random() * Math.PI * 2;
    const s = 0.8 + Math.random() * 0.9;
    p.scale.setScalar(s);
    group.add(p);
  }
  scene.add(group);
}

export function buildEnvironment(scene) {
  const sun = buildLights(scene);

  // 天空背景
  const skyTex = makeSkyTexture();
  scene.background = skyTex;
  scene.fog = new THREE.Fog(0xcfe0ec, 210, 560);

  // 地面
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD.size, WORLD.size),
    new THREE.MeshStandardMaterial({ map: makeGroundTexture(), roughness: 0.95 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // 边界警示带（限制飞行范围）
  const half = WORLD.size / 2;
  const edgeMat = new THREE.MeshBasicMaterial({ color: 0x8e2f2b, transparent: true, opacity: 0.5 });
  const edges = [
    new THREE.BoxGeometry(WORLD.size, 0.2, 1.2),
    new THREE.BoxGeometry(WORLD.size, 0.2, 1.2),
    new THREE.BoxGeometry(1.2, 0.2, WORLD.size),
    new THREE.BoxGeometry(1.2, 0.2, WORLD.size),
  ];
  const edgePos = [[0, 0.1, -half], [0, 0.1, half], [-half, 0.1, 0], [half, 0.1, 0]];
  edges.forEach((geo, i) => {
    const m = new THREE.Mesh(geo, edgeMat);
    m.position.set(...edgePos[i]);
    scene.add(m);
  });

  buildClouds(scene);
  scatterProps(scene);

  return { ground, sun };
}
