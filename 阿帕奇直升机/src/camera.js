// 追击相机：固定俯视倾角、跟随玩家、带平滑与屏幕震动
import * as THREE from 'three';
import { CAMERA } from './config.js';

export class ChaseCam {
  constructor(camera) {
    this.camera = camera;
    this.offset = new THREE.Vector3(0, CAMERA.height, CAMERA.dist);
    this.cur = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.shake = 0;       // 震动幅度（随帧衰减）
  }

  // 触发震动
  bump(amount) {
    this.shake = Math.min(1.6, this.shake + amount);
  }

  update(dt, playerPos) {
    // 目标：玩家位置 + 固定偏移
    const target = this.cur.set(playerPos.x + this.offset.x, playerPos.y + this.offset.y, playerPos.z + this.offset.z);
    // 平滑跟随
    const k = 1 - Math.exp(-CAMERA.lerp * dt);
    this.camera.position.lerp(target, k);

    // 震动：抖动叠加（衰减）
    this.shake = Math.max(0, this.shake - dt * 2.4);
    if (this.shake > 0) {
      const s = this.shake * 0.9;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s * 0.5;
      this.camera.position.z += (Math.random() - 0.5) * s;
    }

    this.look.set(playerPos.x, playerPos.y - 2, playerPos.z - CAMERA.lookAhead);
    this.camera.lookAt(this.look);
  }
}
