// 游戏模拟层：玩家 / 敌人 AI / 子弹炸弹 / 碰撞 / 波次 / 计分 / 补给
// 状态与数据独立于渲染，模型仅作为“视图”由本层同步变换
import * as THREE from 'three';
import { WORLD, PLAYER, ENEMY, WAVES, PICKUP } from './config.js';
import { buildApache, buildEnemyPlane, buildTank, buildEnemyHeli } from './models.js';

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

export class Game {
  constructor(scene, input, fx, camera, hud, sound) {
    this.scene = scene;
    this.input = input;
    this.fx = fx;
    this.camera = camera;
    this.hud = hud;
    this.sound = sound;

    // 玩家视图
    const ap = buildApache();
    this.playerView = ap.group;
    this.playerView.rotation.order = 'YXZ';
    this.playerRefs = ap.refs;
    scene.add(this.playerView);

    // 玩家脚下接触阴影（增强与地面的层次/可读性）
    const sh = document.createElement('canvas');
    sh.width = sh.height = 128;
    const sctx = sh.getContext('2d');
    const grad = sctx.createRadialGradient(64, 64, 6, 64, 64, 64);
    grad.addColorStop(0, 'rgba(10,12,8,0.55)');
    grad.addColorStop(0.55, 'rgba(10,12,8,0.28)');
    grad.addColorStop(1, 'rgba(10,12,8,0)');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 128, 128);
    const shadowTex = new THREE.CanvasTexture(sh);
    this.playerShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
    );
    this.playerShadow.rotation.x = -Math.PI / 2;
    this.playerShadow.position.y = 0.08;
    scene.add(this.playerShadow);

    // 实体容器
    this.enemies = [];
    this.bullets = [];        // 玩家机炮弹
    this.enemyBullets = [];
    this.bombs = [];          // 玩家炸弹
    this.pickups = [];

    // 补给箱视图
    this.pickupGeo = new THREE.BoxGeometry(1, 1, 1);
    this.pickupBombMat = new THREE.MeshStandardMaterial({ color: 0x8e2f2b, emissive: 0x3a0d0b });
    this.pickupAmmoMat = new THREE.MeshStandardMaterial({ color: 0xc9a24b, emissive: 0x4a3a12 });
    this._supplyTimer = 0;

    this.reset();
  }

  // ---------- 重置 / 开局 ----------
  reset() {
    this.player = {
      pos: new THREE.Vector3(0, PLAYER.flyHeight, 0),
      vel: new THREE.Vector3(),
      yaw: 0,
      hp: PLAYER.maxHp,
      ammoCannon: PLAYER.cannonAmmo,
      ammoBomb: PLAYER.bombAmmo,
      cannonCd: 0, bombCd: 0,
      invuln: 0, alive: true,
    };
    this.score = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.lives = 3;
    this.wave = 0;
    this.state = 'idle';        // idle | playing | gameover
    this._nextLifeAt = WAVES.scoreForExtraLife;
    this._intermission = 0;
    this._pendingSpawns = [];
    this._spawnTimer = 0;
    this._clearBanner = 0;
    this._totalKills = 0;

    for (const e of this.enemies) this.scene.remove(e.view);
    for (const b of this.bullets) this.scene.remove(b.view);
    for (const b of this.enemyBullets) this.scene.remove(b.view);
    for (const b of this.bombs) this.scene.remove(b.view);
    for (const p of this.pickups) this.scene.remove(p.view);
    this.enemies.length = 0; this.bullets.length = 0; this.enemyBullets.length = 0;
    this.bombs.length = 0; this.pickups.length = 0;

    this.playerView.position.copy(this.player.pos);
    this.playerView.rotation.set(0, 0, 0);
    this.playerView.visible = true;
  }

  start() {
    this.reset();
    this.state = 'playing';
    this._beginWave(1);
  }

  // ---------- 波次 ----------
  _beginWave(n) {
    this.wave = n;
    this._pendingSpawns = [];
    const planes = Math.min(12, WAVES.planeBase + (n - 1) * WAVES.planeGrow);
    const tanks = Math.min(9, WAVES.tankBase + (n - 1) * WAVES.tankGrow);
    const aa = Math.min(4, 1 + n);
    for (let i = 0; i < planes; i++) this._pendingSpawns.push('plane');
    for (let i = 0; i < tanks; i++) this._pendingSpawns.push('tank');
    for (let i = 0; i < aa; i++) this._pendingSpawns.push('aa');
    if (n % WAVES.heliEvery === 0) this._pendingSpawns.push('heli');
    this._spawnTimer = 1.2;
    this._clearBanner = 0;
    this.hud.showWave(n);
    this.sound.wave();
  }

  _spawn(kind) {
    const half = WORLD.size / 2 - 4;
    if (kind === 'plane' || kind === 'heli') {
      const ang = Math.random() * Math.PI * 2;
      const pos = new THREE.Vector3(Math.cos(ang) * half, 0, Math.sin(ang) * half);
      this._addEnemy(kind, pos);
    } else {
      // 地面单位：远离玩家生成
      let pos;
      for (let i = 0; i < 20; i++) {
        const x = (Math.random() * 2 - 1) * (half - 10);
        const z = (Math.random() * 2 - 1) * (half - 10);
        if (Math.hypot(x - this.player.pos.x, z - this.player.pos.z) > 34) { pos = new THREE.Vector3(x, 0, z); break; }
      }
      if (!pos) pos = new THREE.Vector3((Math.random() * 2 - 1) * half, 0, (Math.random() * 2 - 1) * half);
      this._addEnemy(kind, pos);
    }
  }

  _addEnemy(kind, pos) {
    let view, refs, cfg;
    if (kind === 'plane') { const b = buildEnemyPlane(); view = b; cfg = ENEMY.plane; }
    else if (kind === 'tank') { const b = buildTank(); view = b.group; refs = b.refs; cfg = ENEMY.tank; }
    else if (kind === 'heli') { const b = buildEnemyHeli(); view = b.group; refs = b.refs; cfg = ENEMY.heli; }
    else { view = this._buildAA(); cfg = { hp: 22, fireRate: 2.4, bulletSpeed: 34, bulletDamage: 8, score: 150, detect: 90 }; }

    this.scene.add(view);
    const y = (kind === 'plane' || kind === 'heli') ? cfg.y : 0.9;
    const e = {
      kind, view, refs,
      pos: pos.clone(), vel: new THREE.Vector3(),
      hp: cfg.hp, maxHp: cfg.hp,
      fireCd: Math.random() * cfg.fireRate * 0.6,
      score: cfg.score,
      radius: kind === 'heli' ? 2.4 : kind === 'plane' ? 1.5 : kind === 'tank' ? 1.9 : 1.1,
      y, speed: cfg.speed, fireRate: cfg.fireRate,
      bulletSpeed: cfg.bulletSpeed, bulletDamage: cfg.bulletDamage,
      detect: cfg.detect, alive: true,
      orbitDir: Math.random() < 0.5 ? -1 : 1,
      dive: kind === 'plane' && Math.random() < 0.35,
    };
    view.position.set(pos.x, y, pos.z);
    view.rotation.y = Math.random() * Math.PI * 2;
    this.enemies.push(e);
  }

  _buildAA() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.6, 0.8), new THREE.MeshStandardMaterial({ color: 0x7a7f72, roughness: 0.9 }));
    body.position.y = 0.3; body.castShadow = true; g.add(body);
    const tur = new THREE.Group();
    tur.position.set(0, 0.85, 0); g.add(tur);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 1.4), new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.6 }));
    b.position.set(0, 0, 0.7); tur.add(b);
    g.userData.tur = tur;
    return g;
  }

  // ---------- 玩家移动 ----------
  _updatePlayer(dt) {
    const p = this.player;
    let ix = 0, iz = 0;
    if (this.input.down('up')) iz -= 1;
    if (this.input.down('down')) iz += 1;
    if (this.input.down('left')) ix -= 1;
    if (this.input.down('right')) ix += 1;
    if (ix || iz) { const l = Math.hypot(ix, iz); ix /= l; iz /= l; }

    const desired = tmpA.set(ix, 0, iz).multiplyScalar(PLAYER.speed);
    const k = 1 - Math.exp(-PLAYER.accel * dt);
    p.vel.lerp(desired, k);
    p.pos.addScaledVector(p.vel, dt);

    // 边界钳制
    const lim = WORLD.size / 2 - 5;
    p.pos.x = THREE.MathUtils.clamp(p.pos.x, -lim, lim);
    p.pos.z = THREE.MathUtils.clamp(p.pos.z, -lim, lim);
    p.pos.y = PLAYER.flyHeight;

    // 朝向移动方向 + 侧倾
    const sp = p.vel.length();
    if (sp > 1.2) {
      const targetYaw = Math.atan2(p.vel.x, p.vel.z);
      let dy = targetYaw - p.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      p.yaw += dy * Math.min(1, dt * 10);
      const right = tmpB.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
      const lateral = p.vel.dot(right);
      const bank = THREE.MathUtils.clamp(-lateral * 0.02, -0.55, 0.55);
      this.playerView.rotation.z += (bank - this.playerView.rotation.z) * Math.min(1, dt * 8);
    } else {
      this.playerView.rotation.z += (0 - this.playerView.rotation.z) * Math.min(1, dt * 6);
    }

    this.playerView.position.copy(p.pos);
    this.playerView.rotation.y = p.yaw;
    this.playerShadow.position.set(p.pos.x, 0.08, p.pos.z);

    // 旋翼动画
    this.playerRefs.rotor.rotation.y += dt * 26;
    this.playerRefs.tailRotor.rotation.z += dt * 60;

    // 无敌闪烁
    if (p.invuln > 0) {
      p.invuln -= dt;
      this.playerView.visible = Math.floor(performance.now() / 60) % 2 === 0;
      if (p.invuln <= 0) this.playerView.visible = true;
    }

    // 冷却
    if (p.cannonCd > 0) p.cannonCd -= dt;
    if (p.bombCd > 0) p.bombCd -= dt;
  }

  // ---------- 武器 ----------
  _fireCannon() {
    const p = this.player;
    const fwd = tmpA.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
    const muzzle = tmpB.copy(p.pos).addScaledVector(fwd, 3).add(new THREE.Vector3(0, -0.4, 0));
    this.bullets.push({
      pos: muzzle.clone(), vel: fwd.clone().multiplyScalar(PLAYER.cannonSpeed),
      life: 1.4, dmg: PLAYER.cannonDamage, r: 0.5, view: null,
    });
    this.fx.tracer(muzzle.clone(), muzzle.clone().addScaledVector(fwd, 7));
    this.sound.gun();
  }

  _dropBomb() {
    const p = this.player;
    // 炸弹下落可视化（深色小炸弹）
    const view = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.5, 0.5),
      new THREE.MeshStandardMaterial({ color: 0x2c3035, roughness: 0.7 })
    );
    view.position.copy(p.pos).add(new THREE.Vector3(0, -1.2, 0));
    this.scene.add(view);
    this.bombs.push({
      pos: view.position.clone(),
      vy: -16, dmg: PLAYER.bombDamage, r: PLAYER.bombRadius, dead: false, view,
    });
    this.sound.hit();
  }

  // ---------- 敌人 AI ----------
  _updateEnemies(dt) {
    const p = this.player;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.fireCd -= dt;

      if (e.kind === 'tank') {
        // 缓慢逼近玩家
        const toP = tmpA.set(p.pos.x - e.pos.x, 0, p.pos.z - e.pos.z);
        const d = toP.length();
        if (d > 6) {
          toP.normalize().multiplyScalar(e.speed * Math.min(1, (d - 6) / 20));
          e.vel.lerp(toP, 1 - Math.exp(-2 * dt));
          e.pos.addScaledVector(e.vel, dt);
          if (e.vel.length() > 0.4) e.view.rotation.y = Math.atan2(e.vel.x, e.vel.z);
        }
        // 炮塔瞄玩家
        e.refs.turret.rotation.y = Math.atan2(p.pos.x - e.pos.x, p.pos.z - e.pos.z);
        if (d < e.detect && e.fireCd <= 0) {
          e.fireCd = e.fireRate;
          this._enemyFire(e);
        }
      } else if (e.kind === 'aa') {
        e.view.userData.tur.rotation.y = Math.atan2(p.pos.x - e.pos.x, p.pos.z - e.pos.z);
        const d = Math.hypot(p.pos.x - e.pos.x, p.pos.z - e.pos.z);
        if (d < e.detect && e.fireCd <= 0) {
          e.fireCd = e.fireRate;
          this._enemyFire(e);
        }
      } else {
        // plane / heli：追击玩家（带轻微环绕，避免叠在一起）
        const toP = tmpA.set(p.pos.x - e.pos.x, 0, p.pos.z - e.pos.z);
        const d = toP.length();
        toP.normalize();
        // 侧向分量制造环绕
        const right = tmpB.set(-toP.z, 0, toP.x);
        const steer = tmpA.addScaledVector(right, e.orbitDir * 0.5).normalize();
        e.vel.lerp(steer.multiplyScalar(e.speed), 1 - Math.exp(-2.2 * dt));
        e.pos.addScaledVector(e.vel, dt);
        e.pos.y = e.y;
        e.view.rotation.y = Math.atan2(e.vel.x, e.vel.z);

        if (e.refs && e.refs.rotor) e.refs.rotor.rotation.y += dt * 22;
        if (e.refs && e.refs.tailRotor) e.refs.tailRotor.rotation.z += dt * 55;

        if (d < e.detect && e.fireCd <= 0) {
          e.fireCd = e.fireRate;
          this._enemyFire(e);
        }
        // 俯冲撞击（部分敌机）
        if (e.dive && d < 22) {
          e.vel.multiplyScalar(1 + dt * 1.5);
          e.pos.y = Math.max(e.y * 0.5, e.pos.y - dt * 8);
        } else {
          e.pos.y += (e.y - e.pos.y) * Math.min(1, dt * 3);
        }
      }
      e.view.position.copy(e.pos);
    }
  }

  _enemyFire(e) {
    const p = this.player;
    const from = tmpA.copy(e.pos).add(new THREE.Vector3(0, e.kind === 'plane' || e.kind === 'heli' ? -1 : 1.4, 0));
    const target = tmpB.copy(p.pos).add(new THREE.Vector3(0, e.kind === 'tank' || e.kind === 'aa' ? PLAYER.flyHeight * 0.5 : 0, 0));
    // 简单预测
    const dir = target.sub(from);
    const dist = dir.length();
    const tt = dist / e.bulletSpeed;
    dir.addScaledVector(p.vel, tt).normalize();
    this.enemyBullets.push({
      pos: from.clone(), vel: dir.multiplyScalar(e.bulletSpeed).clone(),
      life: 4, dmg: e.bulletDamage, r: 0.5, y: e.kind === 'tank' || e.kind === 'aa' ? 1.6 : e.y,
    });
  }

  // ---------- 子弹 / 炸弹 / 补给更新 ----------
  _updateBullets(dt) {
    const lim = WORLD.size / 2 + 20;
    for (const b of this.bullets) {
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;
      // 曳光：每帧画一段亮线
      const tip = tmpB.copy(b.pos).addScaledVector(b.vel, 0.06);
      this.fx.tracer(b.pos, tip, 0xffe0a0);
    }
    this.bullets = this.bullets.filter(b => b.life > 0 && Math.abs(b.pos.x) < lim && Math.abs(b.pos.z) < lim);

    for (const b of this.enemyBullets) {
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;
      const tip = tmpB.copy(b.pos).addScaledVector(b.vel, 0.09);
      this.fx.tracer(b.pos, tip, 0xff7a5a);
    }
    this.enemyBullets = this.enemyBullets.filter(b => b.life > 0 && Math.abs(b.pos.x) < lim && Math.abs(b.pos.z) < lim);
  }

  _updateBombs(dt) {
    for (const b of this.bombs) {
      if (b.dead) continue;
      b.pos.y += b.vy * dt;
      b.view.position.copy(b.pos);
      b.view.rotation.x += dt * 12;
      if (b.pos.y <= 0.5) {
        b.dead = true;
        this.scene.remove(b.view);
        // 地面爆炸：范围伤害地面单位
        this.fx.explode(b.pos, 1.7, true);
        this.sound.boom(true);
        this.camera.bump(0.5);
        for (const e of this.enemies) {
          if (!e.alive) continue;
          if (e.kind === 'tank' || e.kind === 'aa') {
            const d = Math.hypot(e.pos.x - b.pos.x, e.pos.z - b.pos.z);
            if (d < b.r + e.radius) this._damageEnemy(e, b.dmg);
          }
        }
      }
    }
    this.bombs = this.bombs.filter(b => !b.dead);
  }

  _updatePickups(dt) {
    // 定时空投补给
    this._supplyTimer -= dt;
    if (this._supplyTimer <= 0) {
      this._supplyTimer = 12;
      const ang = Math.random() * Math.PI * 2;
      const r = 14 + Math.random() * 22;
      this._spawnPickup(new THREE.Vector3(this.player.pos.x + Math.cos(ang) * r, 0, this.player.pos.z + Math.sin(ang) * r));
    }
    const p = this.player;
    for (const pk of this.pickups) {
      pk.ttl -= dt;
      if (pk.ttl <= 0) { this.scene.remove(pk.view); continue; }
      // 悬浮旋转
      pk.pos.y = 1.2 + Math.sin(performance.now() / 300 + pk.phase) * 0.4;
      pk.view.position.copy(pk.pos);
      pk.view.rotation.y += dt * 1.6;
      // 拾取
      if (Math.hypot(pk.pos.x - p.pos.x, pk.pos.z - p.pos.z) < 2.8) {
        this.scene.remove(pk.view);
        pk.ttl = -1;
        this.fx.hitSpark(pk.pos, new THREE.Vector3(0, 1, 0));
        if (pk.type === 'bomb') {
          p.ammoBomb = Math.min(PLAYER.bombMax, p.ammoBomb + 8);
          this.hud.toast('炸弹 +8');
        } else {
          p.ammoCannon = Math.min(PLAYER.cannonMax, p.ammoCannon + 150);
          this.hud.toast('机炮弹药 +150');
        }
        this.sound.pickup();
      }
    }
    this.pickups = this.pickups.filter(pk => pk.ttl > 0);
  }

  _spawnPickup(pos) {
    const type = Math.random() < PICKUP.bombChance ? 'bomb' : 'ammo';
    const mesh = new THREE.Mesh(this.pickupGeo, type === 'bomb' ? this.pickupBombMat : this.pickupAmmoMat);
    mesh.castShadow = true;
    mesh.position.set(pos.x, 1.2, pos.z);
    this.scene.add(mesh);
    this.pickups.push({ view: mesh, pos: pos.clone(), type, ttl: 20, alive: true, phase: Math.random() * 10, _removed: false });
  }

  // ---------- 碰撞 ----------
  _collide(dt) {
    const p = this.player;
    // 玩家机炮弹 vs 敌人
    for (const b of this.bullets) {
      if (b._dead) continue;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const dx = b.pos.x - e.pos.x, dz = b.pos.z - e.pos.z;
        const rr = b.r + e.radius;
        if (dx * dx + dz * dz < rr * rr) {
          b._dead = true;
          this.fx.hitSpark(b.pos, new THREE.Vector3(dx, 0, dz));
          this._damageEnemy(e, b.dmg);
          break;
        }
      }
    }
    this.bullets = this.bullets.filter(b => !b._dead);

    // 敌方子弹 vs 玩家
    const pr = 1.3;
    for (const b of this.enemyBullets) {
      if (b._dead) continue;
      const dx = b.pos.x - p.pos.x, dz = b.pos.z - p.pos.z;
      const rr = b.r + pr;
      if (dx * dx + dz * dz < rr * rr) {
        b._dead = true;
        this._damagePlayer(b.dmg, b.pos);
      }
    }
    this.enemyBullets = this.enemyBullets.filter(b => !b._dead);

    // 敌机撞击玩家
    if (p.invuln <= 0) {
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (e.kind === 'plane' || e.kind === 'heli') {
          const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z;
          const rr = e.radius + pr - 0.5;
          if (dx * dx + dz * dz < rr * rr) {
            this._damagePlayer(18, e.pos);
            this._damageEnemy(e, 999); // 撞击同归于尽
          }
        }
      }
    }
  }

  _damageEnemy(e, dmg) {
    if (!e.alive) return;
    e.hp -= dmg;
    if (e.hp <= 0) this._killEnemy(e);
  }

  _killEnemy(e) {
    e.alive = false;
    this.scene.remove(e.view);
    const isBoss = e.kind === 'heli';
    this.fx.explode(e.pos, isBoss ? 2.4 : e.kind === 'tank' ? 1.6 : 1.2, e.kind === 'tank' || e.kind === 'aa');
    this.sound.boom(isBoss);
    this.camera.bump(isBoss ? 0.9 : 0.25);

    // 连击计分
    this.combo++;
    this.comboTimer = 3.2;
    const mult = Math.min(5, 1 + Math.floor(this.combo / 4));
    const gained = e.score * mult;
    this.score += gained;
    this._totalKills++;
    this.hud.scorePop(e.pos, `+${gained}${mult > 1 ? ' x' + mult : ''}`, isBoss);

    // 奖励生命
    if (this.score >= this._nextLifeAt) {
      this._nextLifeAt += WAVES.scoreForExtraLife;
      this.lives++;
      this.sound.life();
      this.hud.toast('奖励一条命！');
    }

    // 掉落补给
    if (Math.random() < 0.32 && (e.kind === 'tank' || e.kind === 'plane' || e.kind === 'heli')) {
      this._spawnPickup(new THREE.Vector3(e.pos.x, 0, e.pos.z));
    }
  }

  _damagePlayer(dmg, fromPos) {
    const p = this.player;
    if (p.invuln > 0) return;
    p.hp -= dmg;
    this.sound.hurt();
    this.camera.bump(0.55);
    this.hud.flashDamage();
    this.fx.hitSpark(p.pos.clone().add(new THREE.Vector3(0, -1, 0)), new THREE.Vector3(0, 1, 0));
    if (p.hp <= 0) this._playerDie();
  }

  _playerDie() {
    const p = this.player;
    p.alive = false;
    this.lives--;
    this.fx.explode(p.pos, 2.6);
    this.sound.boom(true);
    this.camera.bump(1.4);
    this.playerView.visible = false;
    if (this.lives < 0) {
      this.state = 'gameover';
      this.sound.gameover();
      this.hud.showGameOver(this.score, this._totalKills, this.wave);
    } else {
      // 复活
      setTimeout(() => {
        p.hp = PLAYER.maxHp;
        p.pos.set(0, PLAYER.flyHeight, 0);
        p.vel.set(0, 0, 0);
        p.invuln = 2.5;
        p.alive = true;
        this.playerView.visible = true;
        this.hud.toast('直升机重新部署');
        this.camera.bump(0.6);
      }, 800);
    }
  }

  // ---------- 波次推进 ----------
  _updateWaves(dt) {
    if (this.state !== 'playing') return;
    if (this._intermission > 0) {
      this._intermission -= dt;
      if (this._intermission <= 0) this._beginWave(this.wave + 1);
      return;
    }
    // 生成队列
    if (this._pendingSpawns.length) {
      this._spawnTimer -= dt;
      if (this._spawnTimer <= 0) {
        this._spawn(this._pendingSpawns.shift());
        this._spawnTimer = WAVES.spawnInterval * (0.7 + Math.random() * 0.6);
      }
    }
    // 波次清空判定
    const anyAlive = this.enemies.some(e => e.alive);
    if (!anyAlive && !this._pendingSpawns.length && this._clearBanner === 0) {
      this._clearBanner = 1;
      this._intermission = 3.4;
      this.sound.wave();
      this.hud.toast(`第 ${this.wave} 波击退`);
    }
  }

  // ---------- 主更新 ----------
  update(dt) {
    if (this.state !== 'playing') return;
    dt = Math.min(dt, 0.05);
    this._updatePlayer(dt);
    this._fireWeapons(dt);
    this._updateEnemies(dt);
    this._updateBullets(dt);
    this._updateBombs(dt);
    this._updatePickups(dt);
    this._collide(dt);
    this._updateWaves(dt);

    // 连击计时
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0;
    }

    // HUD
    this.hud.setStats({
      hp: this.player.hp, maxHp: PLAYER.maxHp,
      cannon: this.player.ammoCannon, bomb: this.player.ammoBomb,
      score: this.score, combo: this.combo, comboMult: Math.min(5, 1 + Math.floor(this.combo / 4)),
      lives: Math.max(0, this.lives), wave: this.wave,
    });
  }

  _fireWeapons(dt) {
    const p = this.player;
    if (this.input.down('cannon') && p.cannonCd <= 0 && p.ammoCannon > 0 && p.alive) {
      p.cannonCd = PLAYER.cannonCooldown;
      p.ammoCannon--;
      this._fireCannon();
    }
    if (this.input.down('bomb') && p.bombCd <= 0 && p.ammoBomb > 0 && p.alive) {
      p.bombCd = PLAYER.bombCooldown;
      p.ammoBomb--;
      this._dropBomb();
    }
  }
}
