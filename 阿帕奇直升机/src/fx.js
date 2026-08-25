// 特效系统：爆炸火花 / 烟柱 / 冲击波环 / 曳光弹 / 炮口闪光
// 全部使用对象池，避免高频 GC
import * as THREE from 'three';

const MAX_SPARKS = 700;
const MAX_SMOKE = 80;
const MAX_TRACERS = 90;
const MAX_RINGS = 14;

export class FX {
  constructor(scene) {
    this.scene = scene;

    // ---- 火花（Points，顶点色） ----
    this.sparks = new Float32Array(MAX_SPARKS * 3);
    this.sparkCol = new Float32Array(MAX_SPARKS * 3);
    this.sparkData = []; // { pos:Vector3, vel:Vector3, life, max, grav, col:number }
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparks, 3));
    this.sparkGeo.setAttribute('color', new THREE.BufferAttribute(this.sparkCol, 3));
    this.sparkMat = new THREE.PointsMaterial({ size: 0.55, vertexColors: true, transparent: true,
      opacity: 1, depthWrite: false, sizeAttenuation: true });
    this.sparkPts = new THREE.Points(this.sparkGeo, this.sparkMat);
    this.sparkPts.frustumCulled = false;
    scene.add(this.sparkPts);

    // ---- 烟（球池） ----
    this.smoke = [];
    const smokeGeo = new THREE.SphereGeometry(1, 8, 6);
    this.smokeMat = new THREE.MeshBasicMaterial({ color: 0x3a3a3c, transparent: true, opacity: 0, depthWrite: false });
    for (let i = 0; i < MAX_SMOKE; i++) {
      const m = new THREE.Mesh(smokeGeo, this.smokeMat.clone());
      m.visible = false;
      scene.add(m);
      this.smoke.push({ mesh: m, pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, max: 1, scale: 1, grow: 1 });
    }
    this.smokeIdx = 0;

    // ---- 曳光弹（拉伸盒池） ----
    this.tracers = [];
    const tracerGeo = new THREE.BoxGeometry(0.1, 0.1, 1);
    for (let i = 0; i < MAX_TRACERS; i++) {
      const m = new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0 }));
      m.visible = false;
      scene.add(m);
      this.tracers.push({ mesh: m, life: 0, max: 1, len: 1 });
    }
    this.tracerIdx = 0;

    // ---- 冲击波环（圆环池） ----
    this.rings = [];
    const ringGeo = new THREE.RingGeometry(0.7, 1, 24);
    for (let i = 0; i < MAX_RINGS; i++) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffb45a, transparent: true,
        opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
      m.visible = false;
      m.rotation.x = -Math.PI / 2;
      scene.add(m);
      this.rings.push({ mesh: m, life: 0, max: 1 });
    }
    this.ringIdx = 0;

    // ---- 爆炸闪光灯（复用一个点光源） ----
    this.flash = new THREE.PointLight(0xffa44a, 0, 60, 2);
    this.flash.visible = false;
    scene.add(this.flash);
  }

  // 记录 N 个火花（环形缓冲）
  addSpark(pos, vel, colorHex, count) {
    const c = new THREE.Color(colorHex);
    for (let i = 0; i < count; i++) {
      const s = this.sparkData.length >= MAX_SPARKS ? this.sparkData[0] : { pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, max: 1, grav: 0, col: c.clone() };
      if (this.sparkData.length < MAX_SPARKS) this.sparkData.push(s);
      s.pos.copy(pos);
      s.vel.set(
        vel.x * (0.5 + Math.random() * 0.9),
        vel.y * (0.5 + Math.random() * 0.9),
        vel.z * (0.5 + Math.random() * 0.9)
      );
      s.grav = 9;
      s.max = s.life = 0.4 + Math.random() * 0.5;
      s.col.copy(c);
    }
  }

  // 爆炸：火花 + 烟 + 冲击波 + 闪光
  explode(pos, scale = 1, ground = false) {
    // 火花
    const base = 22 * scale;
    for (let i = 0; i < base; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).normalize();
      const speed = (6 + Math.random() * 14) * scale;
      this.addSpark(pos, dir.multiplyScalar(speed), i % 3 === 0 ? 0xffc36a : 0xff7a2f, 1);
    }
    // 烟
    for (let i = 0; i < 6 * scale; i++) {
      const s = this.smoke[this.smokeIdx];
      this.smokeIdx = (this.smokeIdx + 1) % MAX_SMOKE;
      s.pos.set(pos.x + (Math.random() - 0.5) * scale, pos.y + (Math.random() - 0.3) * scale, pos.z + (Math.random() - 0.5) * scale);
      s.vel.set((Math.random() - 0.5) * 3, 4 + Math.random() * 5, (Math.random() - 0.5) * 3);
      s.max = s.life = 0.8 + Math.random() * 0.7;
      s.scale = scale * (1 + Math.random());
      s.grow = scale * (1.6 + Math.random() * 1.4);
    }
    // 冲击波环
    const r = this.rings[this.ringIdx];
    this.ringIdx = (this.ringIdx + 1) % MAX_RINGS;
    r.mesh.visible = true;
    r.mesh.position.copy(pos);
    r.mesh.scale.setScalar(0.2 * scale);
    r.max = r.life = 0.4;
    // 闪光
    this.flash.visible = true;
    this.flash.position.copy(pos);
    this.flash.intensity = 220 * scale;
    // 地面爆炸：留焦痕不需要，简单跳过
    return this.flash;
  }

  // 命中火花（小规模）
  hitSpark(pos, normal) {
    const dir = new THREE.Vector3(normal.x || 0, 1, normal.z || 0).normalize();
    this.addSpark(pos, dir.multiplyScalar(6), 0xffd27a, 3);
  }

  // 曳光弹
  tracer(from, to, color = 0xffd9a0) {
    const t = this.tracers[this.tracerIdx];
    this.tracerIdx = (this.tracerIdx + 1) % MAX_TRACERS;
    t.mesh.visible = true;
    t.mesh.material.color.setHex(color);
    const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
    t.mesh.position.copy(mid);
    const d = to.clone().sub(from);
    const len = d.length();
    t.mesh.scale.set(0.5, 0.5, len);
    t.mesh.lookAt(to);
    t.len = len;
    t.max = t.life = 0.09;
  }

  update(dt) {
    // 火花
    let n = 0;
    for (let i = 0; i < this.sparkData.length; i++) {
      const s = this.sparkData[i];
      if (s.life <= 0) continue;
      s.life -= dt;
      s.vel.y -= s.grav * dt;
      s.pos.addScaledVector(s.vel, dt);
      const t = s.life / s.max;
      this.sparks[n * 3] = s.pos.x;
      this.sparks[n * 3 + 1] = s.pos.y;
      this.sparks[n * 3 + 2] = s.pos.z;
      this.sparkCol[n * 3] = s.col.r * t;
      this.sparkCol[n * 3 + 1] = s.col.g * t;
      this.sparkCol[n * 3 + 2] = s.col.b * t;
      n++;
    }
    this.sparkGeo.setDrawRange(0, n);
    this.sparkGeo.attributes.position.needsUpdate = true;
    this.sparkGeo.attributes.color.needsUpdate = true;

    // 烟
    for (const s of this.smoke) {
      if (s.life <= 0) { if (s.mesh.visible) s.mesh.visible = false; continue; }
      s.life -= dt;
      s.pos.addScaledVector(s.vel, dt);
      s.mesh.position.copy(s.pos);
      const t = s.life / s.max;
      const sc = s.scale + (1 - t) * s.grow;
      s.mesh.scale.setScalar(Math.max(0.01, sc));
      s.mesh.material.opacity = t * 0.45;
    }

    // 曳光
    for (const t of this.tracers) {
      if (t.life <= 0) { if (t.mesh.visible) t.mesh.visible = false; continue; }
      t.life -= dt;
      t.mesh.material.opacity = Math.max(0, t.life / t.max);
    }

    // 冲击波环
    for (const r of this.rings) {
      if (r.life <= 0) { if (r.mesh.visible) r.mesh.visible = false; continue; }
      r.life -= dt;
      const t = 1 - r.life / r.max;
      r.mesh.scale.setScalar(0.2 + t * 8);
      r.mesh.material.opacity = (1 - t) * 0.8;
    }

    // 闪光灯衰减
    if (this.flash.visible) {
      this.flash.intensity *= Math.pow(0.02, dt);
      if (this.flash.intensity < 2) this.flash.visible = false;
    }
  }
}
