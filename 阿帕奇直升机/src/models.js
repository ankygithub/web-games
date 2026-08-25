// 程序化建模：阿帕奇 / 敌机 / 坦克 / 武装直升机 BOSS / 地物
// 约定：模型局部 +Z 为机头方向，+Y 为上方；场景中旋转 y 即可朝向移动方向
import * as THREE from 'three';

// ---------- 共享材质 ----------
const M = {
  olive:      new THREE.MeshStandardMaterial({ color: 0x4a5c37, roughness: 0.85 }),
  oliveDark:  new THREE.MeshStandardMaterial({ color: 0x39482b, roughness: 0.9 }),
  oliveMid:   new THREE.MeshStandardMaterial({ color: 0x55693f, roughness: 0.8 }),
  canopy:     new THREE.MeshStandardMaterial({ color: 0x1c2b35, roughness: 0.15, metalness: 0.6 }),
  gun:        new THREE.MeshStandardMaterial({ color: 0x26282b, roughness: 0.5, metalness: 0.7 }),
  rubber:     new THREE.MeshStandardMaterial({ color: 0x14151a, roughness: 0.95 }),
  red:        new THREE.MeshStandardMaterial({ color: 0x8e2f2b, roughness: 0.6 }),
  enemyGray:  new THREE.MeshStandardMaterial({ color: 0x6d7278, roughness: 0.7 }),
  enemyRed:   new THREE.MeshStandardMaterial({ color: 0xa43a34, roughness: 0.6 }),
  tankGreen:  new THREE.MeshStandardMaterial({ color: 0x5a6b3a, roughness: 0.85 }),
  tankDark:   new THREE.MeshStandardMaterial({ color: 0x454f2e, roughness: 0.9 }),
  tan:        new THREE.MeshStandardMaterial({ color: 0x9a8b68, roughness: 0.9 }),
  wood:       new THREE.MeshStandardMaterial({ color: 0x7a5a32, roughness: 0.9 }),
  concrete:   new THREE.MeshStandardMaterial({ color: 0x8b8b84, roughness: 0.9 }),
  metal:      new THREE.MeshStandardMaterial({ color: 0x7a7d80, roughness: 0.6, metalness: 0.5 }),
  black:      new THREE.MeshStandardMaterial({ color: 0x202127, roughness: 0.7 }),
  hullRed:    new THREE.MeshStandardMaterial({ color: 0x6e2622, roughness: 0.7 }),
  rotor:      new THREE.MeshStandardMaterial({ color: 0x20242b, roughness: 0.5, metalness: 0.6 }),
  nightGlass: new THREE.MeshStandardMaterial({ color: 0x131a20, roughness: 0.1, metalness: 0.8 }),
};

function box(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
function cyl(rt, rb, h, mat, x = 0, y = 0, z = 0, seg = 12) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
function add(group, mesh) { group.add(mesh); return mesh; }

// ---------- AH-64D 阿帕奇（玩家） ----------
// 返回 { group, refs:{ rotor, tailRotor, turret, mast, hub } }
export function buildApache() {
  const g = new THREE.Group();

  // 机身
  const fus = add(g, box(0.95, 0.85, 4.4, M.olive, 0, 0.15, 0));
  // 机鼻锥（向前 +Z）
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.48, 0.95, 8), M.olive);
  nose.rotation.x = -Math.PI / 2; nose.position.set(0, 0.15, 2.55); nose.castShadow = true;
  g.add(nose);
  // 尾梁
  add(g, box(0.34, 0.32, 2.6, M.olive, 0, 0.28, -3.2));
  // 垂尾 + 平尾（X 尾梁特征）
  const fin = add(g, box(0.05, 1.15, 0.85, M.oliveDark, 0, 0.95, -4.15));
  fin.rotation.z = 0.12;
  add(g, box(1.35, 0.05, 0.5, M.oliveDark, 0, 0.35, -4.1));
  // 串列座舱（前炮手/后驾驶员两块玻璃风挡）
  const cock = add(g, box(0.62, 0.5, 1.5, M.canopy, 0, 0.78, 1.15));
  cock.rotation.x = -0.14;
  add(g, box(0.6, 0.42, 0.55, M.nightGlass, 0, 0.62, 2.0));
  // 机鼻下方：M230 机炮塔（可俯仰）
  const turret = new THREE.Group();
  turret.position.set(0, -0.28, 1.35);
  g.add(turret);
  add(turret, box(0.5, 0.34, 0.5, M.oliveDark, 0, 0.02, 0.15));
  add(turret, box(0.1, 0.1, 1.5, M.gun, 0, -0.02, 1.1));
  // 短翼 + 挂架（地狱火/火箭巢）
  add(g, box(2.9, 0.1, 0.55, M.oliveDark, 0, 0.42, 0.4));
  for (const sx of [-1, 1]) {
    // 地狱火导弹挂架
    for (let i = 0; i < 2; i++) {
      add(g, cyl(0.07, 0.07, 1.1, M.gun, sx * 1.15, 0.42, 0.9 - i * 0.28));
    }
    // 火箭巢
    add(g, cyl(0.16, 0.16, 0.9, M.oliveDark, sx * 0.9, 0.3, 0.2, 8));
  }
  // 发动机舱 + 红外抑制排气（机身上方两侧）
  add(g, cyl(0.22, 0.22, 0.7, M.oliveDark, -0.42, 0.75, -1.5));
  add(g, cyl(0.22, 0.22, 0.7, M.oliveDark, 0.42, 0.75, -1.5));
  // 旋翼主轴（含长弓雷达罩，位于桨毂上方）
  add(g, cyl(0.08, 0.08, 1.0, M.gun, 0, 1.15, 0.1));
  const hub = add(g, cyl(0.18, 0.24, 0.16, M.black, 0, 1.6, 0.1));
  // 四叶主旋翼（旋转组）
  const rotor = new THREE.Group();
  rotor.position.set(0, 1.72, 0.1);
  g.add(rotor);
  const bladeGeo = new THREE.BoxGeometry(0.16, 0.035, 4.5);
  for (let i = 0; i < 4; i++) {
    const bl = new THREE.Mesh(bladeGeo, M.rotor);
    bl.position.set(0, 0, 2.25 - 0.05);
    bl.rotation.y = (i * Math.PI) / 2;
    bl.castShadow = true;
    rotor.add(bl);
  }
  // 尾桨（X 型跷跷板，绕尾梁轴向旋转）
  const tailRotor = new THREE.Group();
  tailRotor.position.set(0, 0.42, -4.55);
  g.add(tailRotor);
  const tailHub = add(tailRotor, cyl(0.1, 0.12, 0.12, M.black, 0, 0, 0, 6));
  const tGeo = new THREE.BoxGeometry(1.25, 0.04, 0.05);
  const t1 = new THREE.Mesh(tGeo, M.rotor); t1.rotation.z = 0; t1.position.y = 0; tailRotor.add(t1);
  const t2 = new THREE.Mesh(tGeo, M.rotor); t2.rotation.z = 0.9; tailRotor.add(t2);
  // 起落架滑橇
  for (const sx of [-0.55, 0.55]) {
    add(g, cyl(0.03, 0.03, 0.7, M.gun, sx, -0.28, 1.0));
    add(g, box(0.05, 0.06, 1.7, M.black, sx, -0.42, 0.7));
  }
  // 尾梁红色航行灯
  add(g, box(0.06, 0.06, 0.06, M.red, 0, 0.5, -4.8));

  return { group: g, refs: { rotor, tailRotor, turret, hub } };
}

// ---------- 小型敌机（空层） ----------
export function buildEnemyPlane() {
  const g = new THREE.Group();
  add(g, box(0.75, 0.62, 2.5, M.enemyGray, 0, 0.05, 0));
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.8, 8), M.enemyRed);
  nose.rotation.x = -Math.PI / 2; nose.position.set(0, 0.05, 1.55); nose.castShadow = true;
  g.add(nose);
  // 三角翼
  const wing = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.06, 1.3), M.enemyGray);
  wing.position.set(0, 0.1, 0.25); wing.castShadow = true;
  g.add(wing);
  // 垂尾
  add(g, box(0.05, 0.55, 0.5, M.enemyRed, 0, 0.5, -1.2));
  // 发动机喷口
  add(g, cyl(0.12, 0.16, 0.4, M.gun, 0, 0.05, -1.4, 8));
  // 机头灯（红色=敌对辨识）
  add(g, box(0.07, 0.07, 0.07, M.red, 0, 0.05, 1.95));
  return g;
}

// ---------- 地面坦克 ----------
// 返回 { group, refs:{ turret, barrel, wheels } }
export function buildTank() {
  const g = new THREE.Group();
  // 履带
  for (const sx of [-1.05, 1.05]) {
    add(g, box(0.62, 0.85, 2.7, M.tankDark, sx, 0.45, 0));
    // 负重轮（旋转动画）
    for (let i = 0; i < 3; i++) {
      add(g, cyl(0.26, 0.26, 0.55, M.rubber, sx, 0.45, -0.7 + i * 0.7, 10));
    }
  }
  // 车体
  add(g, box(1.5, 0.55, 2.5, M.tankGreen, 0, 0.95, 0));
  // 车首倾斜
  const sl = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.3, 0.5), M.tankGreen);
  sl.position.set(0, 1.0, 1.35); sl.rotation.x = -0.5; sl.castShadow = true;
  g.add(sl);
  // 炮塔（可旋转）
  const turret = new THREE.Group();
  turret.position.set(0, 1.35, 0);
  g.add(turret);
  add(turret, box(1.0, 0.5, 1.15, M.tankGreen, 0, 0.02, 0));
  const barrel = add(turret, box(0.09, 0.09, 1.5, M.tankDark, 0, 0.12, 1.1));
  add(turret, box(0.3, 0.12, 0.2, M.black, 0.45, 0.15, 0.5)); // 炮塔舱盖
  return { group: g, refs: { turret, barrel, wheels: [] } };
}

// ---------- 武装直升机 BOSS ----------
export function buildEnemyHeli() {
  const g = new THREE.Group();
  add(g, box(1.1, 0.9, 4.8, M.hullRed, 0, 0.15, 0));
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.0, 8), M.hullRed);
  nose.rotation.x = -Math.PI / 2; nose.position.set(0, 0.15, 2.7); nose.castShadow = true;
  g.add(nose);
  add(g, box(0.4, 0.36, 2.4, M.hullRed, 0, 0.3, -3.2));
  add(g, box(0.05, 1.0, 0.9, M.black, 0, 0.85, -3.9));
  add(g, box(0.66, 0.5, 1.4, M.canopy, 0, 0.82, 1.2));
  add(g, box(3.0, 0.12, 0.6, M.black, 0, 0.45, 0.5));
  // 火箭巢
  for (const sx of [-1, 1]) add(g, cyl(0.18, 0.18, 1.0, M.gun, sx * 1.2, 0.42, 0.9, 8));
  // 机炮塔
  const turret = new THREE.Group();
  turret.position.set(0, -0.3, 1.4);
  g.add(turret);
  add(turret, box(0.5, 0.3, 0.5, M.black, 0, 0, 0.1));
  add(turret, box(0.09, 0.09, 1.3, M.gun, 0, 0, 1.0));
  // 主旋翼
  const rotor = new THREE.Group();
  rotor.position.set(0, 1.85, 0.1);
  g.add(rotor);
  const bg = new THREE.BoxGeometry(0.18, 0.04, 5.0);
  for (let i = 0; i < 3; i++) {
    const bl = new THREE.Mesh(bg, M.rotor);
    bl.position.set(0, 0, 2.5);
    bl.rotation.y = (i * Math.PI * 2) / 3;
    rotor.add(bl);
  }
  // 尾桨
  const tailRotor = new THREE.Group();
  tailRotor.position.set(0, 0.45, -4.4);
  g.add(tailRotor);
  const t = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.04, 0.06), M.rotor);
  tailRotor.add(t);
  return { group: g, refs: { rotor, tailRotor, turret } };
}

// ---------- 地物 ----------
export function buildProp(kind) {
  switch (kind) {
    case 'oilTank': {
      const g = new THREE.Group();
      const t = cyl(1.1, 1.1, 2.6, M.metal, 0, 1.3, 0, 16);
      g.add(t);
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(1.13, 1.13, 0.18, 16, 1, true), M.red);
      stripe.position.y = 1.2; g.add(stripe);
      return g;
    }
    case 'crate': {
      const g = new THREE.Group();
      g.add(box(0.85, 0.85, 0.85, M.wood));
      return g;
    }
    case 'sandbag': {
      const g = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.28, 0.34), M.tan);
        b.position.set(-0.4 + i * 0.4, 0.14 + (i % 2) * 0.2, 0);
        b.rotation.y = (i * 0.3); b.castShadow = true;
        g.add(b);
      }
      return g;
    }
    case 'tree': {
      const g = new THREE.Group();
      add(g, cyl(0.14, 0.2, 1.4, M.wood, 0, 0.7, 0, 6));
      add(g, new THREE.Mesh(new THREE.ConeGeometry(1.0, 1.9, 7), M.olive));
      g.children[1].position.y = 1.8; g.children[1].castShadow = true;
      return g;
    }
    case 'bunker': {
      const g = new THREE.Group();
      add(g, box(2.0, 1.1, 1.6, M.concrete, 0, 0.55, 0));
      add(g, box(1.4, 0.5, 0.4, M.black, 0, 0.85, 0.85));
      return g;
    }
    case 'barricade': {
      const g = new THREE.Group();
      add(g, box(1.5, 0.7, 0.25, M.concrete, 0, 0.35, 0));
      add(g, box(1.5, 0.12, 0.3, M.red, 0, 0.7, 0));
      return g;
    }
    default:
      return new THREE.Group();
  }
}
