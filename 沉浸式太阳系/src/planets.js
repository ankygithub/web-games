// 行星系统：8 大行星（程序化表面 / 大气辉光 / 云层 / 光环 / 卫星）+ 轨道线
// 单一状态源：所有行星位置 / 自转 / 卫星轨道在本模块 update 中推进

import * as THREE from 'three';
import { PLANETS, DOT_COLORS } from './config.js';
import { makeSurfaceTexture, makeCloudTexture, makeRingTexture } from './surfaces.js';

const ORBIT_BASE = 0.045;   // 公转角速度基准（om=1 时）
const SPIN_BASE = 0.12;     // 自转角速度基准（spin=1 时）

// 大气 Fresnel 辉光着色器（加色混合 + 背光调制）
const ATMO_VERT = `
  varying vec3 vN; varying vec3 vView;
  void main() {
    vN = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const ATMO_FRAG = `
  uniform vec3 uColor; uniform float uIntensity; uniform vec3 uSunDir;
  varying vec3 vN; varying vec3 vView;
  void main() {
    vec3 n = normalize(vN);
    float rim = pow(1.0 - max(dot(n, normalize(vView)), 0.0), 2.6);
    float sun = 0.55 + 0.55 * max(dot(n, normalize(uSunDir)), 0.0);
    float a = rim * uIntensity * sun;
    gl_FragColor = vec4(uColor, a * 0.9);
  }
`;

export function createPlanets(scene, q) {
  const system = new THREE.Group();
  scene.add(system);
  const pickables = [];
  const planets = [];
  const orbitLines = [];

  // 轨道线（宏观层参考）
  for (const def of PLANETS) {
    const pts = [];
    const seg = 128;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * def.orbit, 0, Math.sin(a) * def.orbit));
    }
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x9db6d8, transparent: true, opacity: 0.10 }));
    system.add(line);
    orbitLines.push(line);
  }

  for (const def of PLANETS) {
    planets.push(createPlanet(system, def, pickables));
  }

  // 统一更新：公转 / 自转 / 卫星轨道
  function update(dt, t) {
    for (const p of planets) {
      const def = p.def;
      p.orbitAngle += dt * ORBIT_BASE * def.om;
      const a = p.orbitAngle;
      p.group.position.set(Math.cos(a) * def.orbit, 0, Math.sin(a) * def.orbit);

      p.body.rotation.y += dt * SPIN_BASE * def.spin;
      if (p.cloudsMesh) {
        const dir = def.cloudReverse ? -1 : 1;
        p.cloudsMesh.rotation.y += dt * SPIN_BASE * def.spin * 0.55 * dir;
      }
      if (p.atmoMat) p.atmoMat.uniforms.uTime.value = t;
      for (const mo of p.moons) {
        mo.angle += dt * mo.speed;
        const x = Math.cos(mo.angle) * mo.orbitR;
        const z = Math.sin(mo.angle) * mo.orbitR;
        mo.mesh.position.set(x, 0, z);
        mo.mesh.rotation.y += dt * 0.6;
      }
    }
  }

  return { system, planets, pickables, update, orbitLines };
}

// 构建单颗行星（含倾斜组 / 大气 / 云 / 光环 / 卫星）
function createPlanet(system, def, pickables) {
  const R = def.radius;
  const group = new THREE.Group();
  system.add(group);

  // 倾斜层：自转轴倾角
  const tilt = new THREE.Group();
  tilt.rotation.z = def.tilt;
  group.add(tilt);

  // ---- 本体 ----
  const surfaceTex = makeSurfaceTexture(def, 512, hash(def.id));
  const body = new THREE.Mesh(
    new THREE.SphereGeometry(R, 64, 48),
    new THREE.MeshStandardMaterial({ map: surfaceTex, roughness: 0.96, metalness: 0 })
  );
  tilt.add(body);
  body.userData.bodyId = def.id;
  pickables.push(body);

  // ---- 大气辉光 ----
  let atmoMat = null;
  if (def.atmo) {
    atmoMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(atmoColor(def.id)) },
        uIntensity: { value: def.atmo * 0.55 },
        uSunDir: { value: new THREE.Vector3(0, 0, 1) },
        uTime: { value: 0 },
      },
      vertexShader: ATMO_VERT,
      fragmentShader: ATMO_FRAG,
      transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
    });
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(R * 1.06, 48, 32), atmoMat);
    tilt.add(atmo);
  }

  // ---- 云层 ----
  let cloudsMesh = null;
  if (def.clouds) {
    const cloudTex = makeCloudTexture(512, hash(def.id) + 3, def.id === 'venus' ? 0.34 : 0.5);
    cloudsMesh = new THREE.Mesh(
      new THREE.SphereGeometry(R * def.clouds, 48, 32),
      new THREE.MeshStandardMaterial({
        map: cloudTex, transparent: true, depthWrite: false, roughness: 1,
        opacity: def.id === 'venus' ? 0.95 : 0.92,
      })
    );
    tilt.add(cloudsMesh);
  }

  // ---- 光环 ----
  let ringsMesh = null;
  if (def.rings) {
    const ringTex = makeRingTexture(def);
    const inner = R * (def.id === 'saturn' ? 1.28 : 1.45);
    const outer = R * (def.id === 'saturn' ? 2.35 : 2.0);
    const geo = new THREE.RingGeometry(inner, outer, 128, 1);
    geo.rotateX(-Math.PI / 2);
    ringsMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      map: ringTex, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    tilt.add(ringsMesh);
  }

  // ---- 卫星 ----
  const moons = [];
  if (def.moons) {
    const moonDefs = moonSpecs(def.id);
    for (const ms of moonDefs) {
      const mTex = makeSurfaceTexture({ surface: 'moon' }, 128, hash(ms.name));
      const mm = new THREE.Mesh(
        new THREE.SphereGeometry(ms.radius, 24, 18),
        new THREE.MeshStandardMaterial({ map: mTex, roughness: 1 })
      );
      tilt.add(mm);
      moons.push({ mesh: mm, orbitR: ms.orbitR, speed: ms.speed, angle: ms.angle });
      pickables.push(mm);
    }
  }

  // 轨道线颜色按行星主题（导航点一致）
  const p = {
    def, group, body, atmoMat, cloudsMesh, ringsMesh, moons,
    orbitAngle: Math.random() * Math.PI * 2,
    dotColor: DOT_COLORS[def.id],
  };
  return p;
}

// 卫星规格
function moonSpecs(id) {
  const mk = (name, radius, orbitR, speed, angle) => ({ name, radius, orbitR, speed, angle });
  if (id === 'earth') return [mk('moon', 0.26, 3.4, 0.5, 0.8)];
  if (id === 'jupiter') return [
    mk('io', 0.055, 1.45, 0.9, 0.2),
    mk('europa', 0.05, 1.75, 0.72, 1.6),
    mk('ganymede', 0.08, 2.1, 0.55, 3.1),
    mk('callisto', 0.075, 2.45, 0.42, 4.6),
  ];
  return [];
}

// 大气辉光颜色
function atmoColor(id) {
  switch (id) {
    case 'earth': return 0x6fb6ff;
    case 'venus': return 0xffd27a;
    case 'mars': return 0xffb08a;
    case 'uranus': return 0xaee4e6;
    case 'neptune': return 0x7fb0ff;
    default: return 0xbfd9ff;
  }
}

// 稳定的字符串散列（同一星球每次同种）
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
