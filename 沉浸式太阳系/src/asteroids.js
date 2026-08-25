// 小行星带：实例化碎石（火星-木星间），整组缓慢公转

import * as THREE from 'three';
import { mulberry32 } from './surfaces.js';
import { ASTEROIDS } from './config.js';

export function createAsteroids(scene, q) {
  const { inner, outer, ySpread } = ASTEROIDS;
  const n = q.asteroids;
  const geo = new THREE.DodecahedronGeometry(0.30, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0x9a8b7f, roughness: 1, metalness: 0 });
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  const m = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const scl = new THREE.Vector3();
  const p = new THREE.Vector3();
  const rand = mulberry32(20240501);
  for (let i = 0; i < n; i++) {
    const r = inner + rand() * (outer - inner);
    const a = rand() * Math.PI * 2;
    const y = (rand() - 0.5) * ySpread * 2;
    p.set(Math.cos(a) * r, y, Math.sin(a) * r);
    eul.set(rand() * 6.283, rand() * 6.283, rand() * 6.283);
    quat.setFromEuler(eul);
    const s = 0.5 + Math.pow(rand(), 2.4) * 1.6;
    scl.set(s, s * (0.7 + rand() * 0.6), s);
    m.compose(p, quat, scl);
    mesh.setMatrixAt(i, m);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  scene.add(mesh);

  return {
    update(dt) {
      // 整组缓慢公转，近似差分自转
      mesh.rotation.y += dt * 0.012;
    },
  };
}
