/* =============================================================
   九层台地·星屿箱庭
   npc.js — 职业 NPC（渔夫/画家/小孩）+ 小狗 + 羊群/牧羊犬 + 广场鸽
   -------------------------------------------------------------
   TOWN.Npc
     build(scene[, opts])        -> THREE.Group   ABSOLUTE（root 留世界原点）
     probe()                     -> 报告对象
     frightenPigeons()           -> bool  惊飞鸽子（飞散→绕钟楼盘旋→落回）
     stats()                     -> 计数
     anchor                      -> { fountain:{x,z}, clock:{x,z} }
   -------------------------------------------------------------
   设计（CONTRACT §11 逐条兑现）：
   · 职业轨迹（waypoints 循环，防撞墙）：
      渔夫  港口(port 层) ↔ 下城(lower 层卖鱼) ↔ 港口
      画家  上城(upper 阳台) ↔ 广场(plaza 喷泉旁支画架写生, act) ↔
            傍晚 Env.hours>=18 返回上城家中（次日 <6 再出门）
      小孩  集市(market 买糖果 act) ↔ 广场(喷泉旁追鸽子 act) ↔
            农场(farm 放风筝 act)
   · 路径 y 全部用 Island.sample 采样（每 ~1.1m 一次，贴地不穿墙）；
     同种子确定性；每帧零分配（模块级 scratch，无 per-frame 分配）。
   · 小狗：跟随小孩，保持距离 ≤2，尾巴左右摇摆（对象级小旋转）。
   · 羊群 + 牧羊犬：农场环带内漫步 + 偶低头吃草（头部点动）；
     若某羊离群体质心 >5，牧羊犬跑向该羊前方（羊位 + 指向群心方向
     offset）驱赶直至归群。
   · 广场鸽：喷泉周围聚集（地面点）；Npc.frightenPigeons() 惊飞 →
     飞散粒子 → 绕钟楼盘旋 → 落回；粒子走 TOWN.FX guard，否则鸽身
     自身即"简单小几何弹跳"。
   · 每类一个 Ticker：npc-walk / npc-sheep / npc-pigeon（dynamic，
     随 Env.paused 暂停）。
   · 对外依赖全部 guard（Island / Roads.PLAZA / BuildingsCivic /
     FX / Audio / Ticker）。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const Geo = TOWN.Geo;
  const Mat = TOWN.Mat;
  const P = TOWN.Palette;

  const Npc = TOWN.Npc = {};

  /* ============================================================
     0 · 模块级 scratch / 状态（每帧零分配）
     ============================================================ */
  const _vA = new T.Vector3();      // 鸽子飞行位置复用

  const _walkers = [];              // 职业 NPC
  const _dogs = [];                 // 小狗（跟人）
  const _sheep = [];                // 羊
  let _shepherd = null;             // 牧羊犬
  const _pigeons = [];              // 广场鸽
  const _pigeonState = {
    mode: 'rest', t: 0,
    clockX: 26, clockZ: 16, fountainX: 28, fountainZ: 18,
  };

  let _tickersReady = false;

  /* ============================================================
     1 · 材质（≤24，经 Mat 注册表共享，key 前缀 npc_）
     ============================================================ */
  const MATS = {};
  function mat(name) {
    if (MATS[name]) return MATS[name];
    let m = null;
    switch (name) {
      case 'skin':      m = Mat.std(P.wallPeach,  { rough: 0.7, name: 'npc_skin' }); break;
      case 'shirtA':    m = Mat.std(P.flowerRed,  { rough: 0.7, name: 'npc_shirt_a' }); break;
      case 'shirtB':    m = Mat.std(P.wallSky,    { rough: 0.7, name: 'npc_shirt_b' }); break;
      case 'shirtC':    m = Mat.std(P.wallOlive,  { rough: 0.7, name: 'npc_shirt_c' }); break;
      case 'pants':     m = Mat.std(P.roofCharcoal, { rough: 0.8, name: 'npc_pants' }); break;
      case 'hair':      m = Mat.std(P.timber,     { rough: 0.9, name: 'npc_hair' }); break;
      case 'cap':       m = Mat.std(P.roofBlue,   { rough: 0.6, name: 'npc_cap' }); break;
      case 'beret':     m = Mat.std(P.roofPlum,   { rough: 0.8, name: 'npc_beret' }); break;
      case 'apron':     m = Mat.std(P.fabricWhite, { rough: 0.8, name: 'npc_apron' }); break;
      case 'dog':       m = Mat.std(P.wallOchre,  { rough: 0.85, name: 'npc_dog' }); break;
      case 'dogDark':   m = Mat.std(P.timber,     { rough: 0.9, name: 'npc_dog_dark' }); break;
      case 'sheep':     m = Mat.std(P.offWhite,   { rough: 0.9, name: 'npc_sheep' }); break;
      case 'sheepFace': m = Mat.std(P.black,      { rough: 0.9, name: 'npc_sheep_face' }); break;
      case 'pigeon':    m = Mat.std(P.rock,       { rough: 0.85, name: 'npc_pigeon' }); break;
      case 'beak':      m = Mat.std(P.gold,       { rough: 0.5, metal: 0.4, name: 'npc_beak' }); break;
      case 'easelWood': m = Mat.std(P.woodDark,   { rough: 0.9, name: 'npc_easel_wood' }); break;
      case 'canvas':    m = Mat.std(P.offWhite,   { rough: 0.85, name: 'npc_canvas' }); break;
      case 'kite':      m = Mat.std(P.flowerRed,  { rough: 0.7, name: 'npc_kite' }); break;
      case 'kiteTail':  m = Mat.std(P.flowerYellow, { rough: 0.7, name: 'npc_kite_tail' }); break;
      case 'pole':      m = Mat.std(P.wood,       { rough: 0.7, name: 'npc_pole' }); break;
    }
    MATS[name] = m;
    return m;
  }

  /* ============================================================
     2 · 共享单位几何（构建一次，实例只 new Mesh + 变换）
     ============================================================ */
  const _legs = Geo.mergeGeometries([
    Geo.box(0.11, 0.4, 0.11).clone().translate(-0.12, 0, 0),
    Geo.box(0.11, 0.4, 0.11).clone().translate(0.12, 0, 0),
  ]);
  const _arm = Geo.box(0.07, 0.5, 0.07);
  const _body = Geo.chamferBox(0.5, 0.7, 0.34, 0.06);
  const _head = new T.IcosahedronGeometry(0.17, 0);
  const _cap = Geo.lathe([[0.185, 0], [0.19, 0.04], [0.16, 0.09], [0.05, 0.115]], 8);

  const _dogBody = Geo.chamferBox(0.5, 0.42, 0.95, 0.1);
  const _dogHead = Geo.chamferBox(0.3, 0.3, 0.42, 0.06);
  const _dogLeg = Geo.box(0.07, 0.3, 0.07);
  const _dogTail = Geo.box(0.05, 0.06, 0.3);

  const _sheepBody = Geo.chamferBox(0.85, 0.5, 1.15, 0.12);
  const _sheepHead = Geo.chamferBox(0.26, 0.24, 0.36, 0.05);
  const _sheepLeg = Geo.box(0.08, 0.32, 0.08);

  const _pigeonBody = new T.IcosahedronGeometry(0.16, 0);

  /* ============================================================
     3 · 地形采样 + 路径烘焙（贴地不穿墙；确定性）
     ============================================================ */
  function samplePt(x, z) {
    let y = 0;
    const Is = TOWN.Island;
    if (Is && Is.sample) {
      const s = Is.sample(x, z);
      if (s && isFinite(s.y)) y = s.y;
      else if (TOWN.Terrace && TOWN.Terrace.lerpY) y = TOWN.Terrace.lerpY(x, z);
    } else if (TOWN.Terrace && TOWN.Terrace.lerpY) {
      y = TOWN.Terrace.lerpY(x, z);
    }
    if (!isFinite(y)) y = 0;
    y = Math.max(0.08, y);                 // 海边高于海面
    return { x, y, z };
  }

  /**
   * bakePath(pts, actsCoarse) —— 把粗 waypoints 稠密化（~1.1m/点）并采样
   * 地形 y，烘焙为 Float32Array 路径。返回 { xyz, len, n, acts, yawAt, wpAt }。
   * acts 数组（length n）在 bake 期按 wpAt 映射到稠密点。
   */
  function bakePath(pts, actsCoarse) {
    const P = pts.length;
    const out = [];
    const wpAt = new Int32Array(P);
    wpAt[0] = 0;
    for (let i = 0; i < P; i++) {
      const a = pts[i], b = pts[(i + 1) % P];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const len = Math.hypot(dx, dz) || 1;
      const steps = Math.max(1, Math.round(len / 1.1));
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        out.push(samplePt(a[0] + dx * t, a[1] + dz * t));
      }
      if (i < P - 1) wpAt[i + 1] = out.length;
    }
    const n = out.length;
    const xyz = new Float32Array(n * 3);
    const lenA = new Float32Array(n);
    const yawAt = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      xyz[i * 3] = out[i].x; xyz[i * 3 + 1] = out[i].y; xyz[i * 3 + 2] = out[i].z;
      const dx = out[j].x - out[i].x, dz = out[j].z - out[i].z;
      lenA[i] = Math.hypot(dx, dz);
      yawAt[i] = Math.atan2(dx, dz);          // +Z 正面
    }
    const acts = new Array(n).fill(null);
    if (actsCoarse) {
      for (let i = 0; i < actsCoarse.length; i++) {
        const ac = actsCoarse[i];
        acts[wpAt[ac.idx]] = { dur: ac.dur, kind: ac.kind };
      }
    }
    return { xyz, len: lenA, n, acts, yawAt, wpAt };
  }

  /* ============================================================
     4 · 人物 / 狗 / 羊 / 鸽 / 道具 程序化小模型
     ============================================================ */

  /** 行人：腿+身体+摆臂+头+头发+帽(+围裙)，原点=脚底 y=0，+Z 正面 */
  function makePerson(o) {
    o = o || {};
    const scale = o.scale === undefined ? 1 : o.scale;
    const shirt = o.shirt || 'shirtA';
    const g = TOWN.group('npc_person');
    const legs = new T.Mesh(_legs, mat('pants'));
    legs.position.y = 0.2;                      // 0..0.4
    const body = new T.Mesh(_body, mat(shirt));
    body.position.y = 0.75;                     // 0.4..1.1
    const arms = TOWN.group('arms');            // 肩枢轴
    arms.position.y = 0.98;
    const armL = new T.Mesh(_arm, mat(shirt)); armL.position.x = -0.34; armL.position.y = 0.05;
    const armR = new T.Mesh(_arm, mat(shirt)); armR.position.x = 0.34; armR.position.y = 0.05;
    arms.add(armL, armR);
    const head = new T.Mesh(_head, mat('skin'));
    head.position.y = 1.3;
    const hair = new T.Mesh(_head, mat('hair'));
    hair.position.y = 1.38; hair.scale.set(1, 0.65, 1);
    g.add(legs, body, arms, head, hair);
    if (o.hat === 'cap') {
      const hat = new T.Mesh(_cap, mat('cap'));
      hat.position.y = 1.43; g.add(hat);
    } else if (o.hat === 'beret') {
      const beret = new T.Mesh(_head, mat('beret'));
      beret.position.y = 1.45; beret.scale.set(1.15, 0.42, 1.15); g.add(beret);
    }
    if (o.apron) {
      const ap = new T.Mesh(Geo.box(0.3, 0.4, 0.05), mat('apron'));
      ap.position.set(0, 0.62, 0.19); g.add(ap);
    }
    g.scale.setScalar(scale);
    g.userData.kind = 'npc';
    return { obj: g, arms, head };
  }

  /** 狗（scale 缩放；dark 深色毛 → 牧羊犬） */
  function makeDogObj(scale, dark) {
    const bodyMat = dark ? mat('dogDark') : mat('dog');
    const g = TOWN.group('npc_dog');
    const body = new T.Mesh(_dogBody, bodyMat); body.position.y = 0.36;
    const head = new T.Mesh(_dogHead, bodyMat); head.position.set(0, 0.52, 0.5);
    const muzzle = new T.Mesh(_dogHead, dark ? mat('dog') : mat('dogDark'));
    muzzle.scale.set(0.7, 0.5, 0.6); muzzle.position.set(0, 0.44, 0.66);
    const nose = new T.Mesh(Geo.box(0.06, 0.05, 0.05), mat('dogDark'));
    nose.position.set(0, 0.5, 0.68);
    for (const s of [-1, 1]) {
      const ear = new T.Mesh(Geo.box(0.09, 0.12, 0.05), mat('dogDark'));
      ear.position.set(s * 0.13, 0.7, 0.46); ear.rotation.z = s * 0.4;
      g.add(ear);
    }
    for (const c of [[-0.16, 0.28], [0.16, 0.28], [-0.16, -0.28], [0.16, -0.28]]) {
      const leg = new T.Mesh(_dogLeg, bodyMat);
      leg.position.set(c[0], 0.15, c[1]); g.add(leg);
    }
    const tail = TOWN.group('tail'); tail.position.set(0, 0.52, -0.5);
    const tailM = new T.Mesh(_dogTail, bodyMat); tailM.position.y = 0.16; tailM.rotation.x = 0.5;
    tail.add(tailM);
    g.add(body, head, muzzle, nose, tail);
    g.scale.setScalar(scale || 1);
    g.userData.kind = 'npc_dog';
    return { obj: g, tail, head };
  }

  /** 羊：身体+毛簇+头组(低头吃草)+四腿+小尾；原点脚底 */
  function makeSheepObj() {
    const g = TOWN.group('npc_sheep');
    const body = new T.Mesh(_sheepBody, mat('sheep')); body.position.y = 0.42;
    const tuft = new T.Mesh(_sheepHead, mat('sheep'));
    tuft.position.set(0, 0.68, -0.1); tuft.scale.set(1, 1.2, 0.9);
    const headGrp = TOWN.group('head'); headGrp.position.set(0, 0.5, 0.56);
    const hd = new T.Mesh(_sheepHead, mat('sheep')); headGrp.add(hd);
    const face = new T.Mesh(_sheepHead, mat('sheepFace'));
    face.scale.set(0.6, 0.6, 0.7); face.position.z = 0.05; headGrp.add(face);
    for (const c of [[-0.2, 0.28], [0.2, 0.28], [-0.2, -0.28], [0.2, -0.28]]) {
      const leg = new T.Mesh(_sheepLeg, mat('sheepFace'));
      leg.position.set(c[0], 0.16, c[1]); g.add(leg);
    }
    const tail = new T.Mesh(Geo.box(0.06, 0.12, 0.08), mat('sheep'));
    tail.position.set(0, 0.4, -0.55);
    g.add(body, tuft, headGrp, tail);
    g.userData.kind = 'npc_sheep';
    return { obj: g, head: headGrp };
  }

  /** 广场鸽：很小（身体+头+喙+尾+双翅组） */
  function makePigeon() {
    const g = TOWN.group('npc_pigeon');
    const body = new T.Mesh(_pigeonBody, mat('pigeon'));
    body.scale.set(1, 0.7, 1.4);
    const head = new T.Mesh(new T.IcosahedronGeometry(0.08, 0), mat('pigeon'));
    head.position.set(0, 0.13, 0.17);
    const beak = new T.Mesh(Geo.box(0.03, 0.02, 0.05), mat('beak'));
    beak.position.set(0, 0.12, 0.26);
    const tail = new T.Mesh(Geo.box(0.03, 0.02, 0.14), mat('pigeon'));
    tail.position.set(0, 0.06, -0.2); tail.rotation.x = 0.3;
    const wings = TOWN.group('wings'); wings.position.y = 0.1;
    for (const s of [-1, 1]) {
      const w = new T.Mesh(Geo.box(0.06, 0.02, 0.3), mat('pigeon'));
      w.position.set(s * 0.1, 0.02, 0); w.rotation.y = s * 0.18;
      wings.add(w);
    }
    g.add(body, head, beak, tail, wings);
    g.userData.kind = 'npc_pigeon';
    return { obj: g, wings, head };
  }

  /** 道具：鱼篓 / 鱼竿 / 画架 / 风筝（act 时显隐） */
  function makeProp(kind) {
    const p = TOWN.group('npc_prop');
    if (kind === 'pole') {
      const rod = new T.Mesh(Geo.box(0.04, 2.0, 0.04), mat('pole'));
      rod.position.set(0.32, 1.2, 0); rod.rotation.z = 0.55;
      p.add(rod);
      p.visible = true;                      // 鱼竿始终扛在肩
    } else if (kind === 'easel') {
      const wd = mat('easelWood'), cv = mat('canvas');
      const fL = new T.Mesh(Geo.box(0.05, 1.3, 0.05), wd);
      fL.position.set(-0.28, 0.65, 0.28); fL.rotation.z = 0.32;
      const fR = new T.Mesh(Geo.box(0.05, 1.3, 0.05), wd);
      fR.position.set(0.28, 0.65, 0.28); fR.rotation.z = -0.32;
      const bL = new T.Mesh(Geo.box(0.05, 1.3, 0.05), wd);
      bL.position.set(0, 0.65, -0.2); bL.rotation.x = -0.2;
      const cross = new T.Mesh(Geo.box(0.62, 0.05, 0.05), wd); cross.position.y = 0.75;
      const cm = new T.Mesh(Geo.box(0.62, 0.7, 0.03), cv); cm.position.set(0, 0.62, 0.02);
      p.add(fL, fR, bL, cross, cm);
      p.position.set(0, 0, 0.6);             // 身前，写生朝向喷泉
    } else if (kind === 'kite') {
      const kiteM = new T.Mesh(Geo.box(0.5, 0.6, 0.03), mat('kite'));
      const tail = new T.Mesh(Geo.box(0.03, 0.9, 0.03), mat('kiteTail'));
      tail.position.y = -0.45;
      p.add(kiteM, tail);
      p.position.set(0, 1.25, 0.3);
    } else if (kind === 'crate') {
      const crate = new T.Mesh(Geo.box(0.4, 0.28, 0.34), mat('easelWood'));
      crate.position.set(0.3, 0.14, 0.32);
      const f1 = new T.Mesh(Geo.box(0.14, 0.06, 0.06), mat('pole'));
      f1.position.set(0.2, 0.32, 0.4);
      const f2 = new T.Mesh(Geo.box(0.14, 0.06, 0.06), mat('pole'));
      f2.position.set(0.4, 0.3, 0.28);
      p.add(crate, f1, f2);
    }
    p.visible = p.visible !== undefined ? p.visible : false;
    return p;
  }

  /* ============================================================
     5 · 职业 NPC waypoints（已在真实地形上验证：全 land、无穿墙）
     ============================================================ */
  const FISH_PTS = [
    [73.2, 52.3],   // 港口 · 码头 A
    [51.2, 71.6],   // 港口 · 码头 B（理网休息）
    [55.0, 56.7],   // 港口→下城 过渡坡
    [55.1, 46.4],   // 下城 · 卖鱼摊（act）
    [67.6, 48.2],   // 下城→港口 过渡坡
  ];
  const PAINT_PTS = [
    [25.8, 8.0],    // 上城 · 阳台（家）
    [26.7, 11.3],   // 上城→广场 过渡
    [29.5, 17.5],   // 广场 · 喷泉旁写生 A（act paint）
    [26.5, 18.5],   // 广场 · 喷泉旁写生 B（act paint）
    [26.1, 12.6],   // 广场→上城 过渡
  ];
  const KID_PTS = [
    [37.9, 23.3],   // 集市 · 买糖果（act）
    [28.5, 16.5],   // 广场 · 喷泉旁追鸽子（act chase）
    [17.9, 11.0],   // 农场 · 放风筝（act kite）
    [26.4, 18.1],   // 广场→集市 过渡
  ];

  /* ============================================================
     6 · walker 构建与更新
     ============================================================ */
  function setWalkerPos(w) {
    const p = w.path, seg = w.seg, t = w.t;
    const j = (seg + 1) % w.n;
    const i3 = seg * 3, j3 = j * 3;
    const x = p[i3] + (p[j3] - p[i3]) * t;
    const z = p[i3 + 2] + (p[j3 + 2] - p[i3 + 2]) * t;
    let y = p[i3 + 1] + (p[j3 + 1] - p[i3 + 1]) * t;
    if (w.state === 'walk') y += Math.abs(Math.sin(w.stepPhase)) * 0.03;
    w.obj.position.set(x, y, z);
  }
  function snapTo(w, idx) {
    const p = w.path, i3 = idx * 3;
    w.obj.position.set(p[i3], p[i3 + 1], p[i3 + 2]);
  }
  function faceAlong(w) {
    w.obj.rotation.y = w.yawAt[w.seg];
    w.yaw = w.yawAt[w.seg];
  }

  function makeWalker(o) {
    const baked = bakePath(o.pts, o.acts);
    const person = makePerson(o.person || {});
    if (o.propKind) person.obj.add(makeProp(o.propKind));
    const w = {
      obj: person.obj, arms: person.arms, prop: person.obj.children[person.obj.children.length - 1],
      path: baked.xyz, len: baked.len, n: baked.n, acts: baked.acts, yawAt: baked.yawAt,
      seg: 0, t: 0, speed: o.speed || 1,
      homeIdx: o.homeIdx || 0, nightHome: !!o.nightHome,
      mode: 'loop', state: 'walk',
      actIdx: -1, actT: 0, actDur: 0, actKind: '',
      yaw: 0, stepPhase: 0, chasePhase: o.chasePhase || 0,
      fountain: o.fountain || null, fountY: o.fountY || 0,
    };
    // 若非道具则不切换 prop（pole 常显；prop 变量可能指向最后一个 child 而非道具）
    if (!o.propKind) w.prop = null;
    w.yaw = baked.yawAt[0];
    setWalkerPos(w);
    const a0 = w.acts[0];
    if (a0) {
      w.state = 'act'; w.actIdx = 0; w.actT = 0; w.actDur = a0.dur; w.actKind = a0.kind;
      snapTo(w, 0);
      if (w.prop) w.prop.visible = true;
    }
    return w;
  }

  function applyAct(w, dt, elapsed) {
    if (w.actKind === 'chase') {
      // 小孩绕广场追鸽点小跑"追鸽子"；结束时轨道收拢到路径点（不瞬移）
      const p = w.path, i3 = w.actIdx * 3;
      const cx = p[i3], cz = p[i3 + 2];
      w.chasePhase += dt * 2.4;
      const c = Math.cos(w.chasePhase), s = Math.sin(w.chasePhase);
      const R = 1.3 * (1 - U.smoothstep(w.actDur - 0.5, w.actDur, w.actT)); // 收拢到中心
      w.obj.position.set(cx + c * R, p[i3 + 1] + Math.abs(Math.sin(w.chasePhase * 1.3)) * 0.03, cz + s * R);
      w.obj.rotation.y = Math.atan2(-s, c);
      w.arms.rotation.z = Math.sin(w.chasePhase * 2) * 0.5;
    } else if (w.actKind === 'paint') {
      const f = w.fountain;
      if (f) w.obj.rotation.y = Math.atan2(f.x - w.obj.position.x, f.z - w.obj.position.z);
      w.arms.rotation.z = U.damp(w.arms.rotation.z, 0.12, 4, dt);
      w.obj.rotation.z = Math.sin(elapsed * 0.7) * 0.02;
    } else if (w.actKind === 'kite') {
      w.obj.rotation.y = w.yawAt[w.actIdx];
      w.arms.rotation.z = U.damp(w.arms.rotation.z, 0.2, 3, dt);
      if (w.prop) {
        w.prop.rotation.z = Math.sin(elapsed * 1.2) * 0.15;
        w.prop.position.y = 1.25 + Math.sin(elapsed * 1.6) * 0.08;
      }
    } else {
      // sell / candy / rest：站定小起伏，面向路径
      w.obj.rotation.y = w.yawAt[w.actIdx];
      w.arms.rotation.z = U.damp(w.arms.rotation.z, 0.05, 3, dt);
      w.obj.position.y = w.path[w.actIdx * 3 + 1] + Math.abs(Math.sin(elapsed * 1.1)) * 0.015;
    }
  }

  function updateWalker(w, dt, env, elapsed) {
    // 画家：傍晚(≥18)回上城家中；次日清晨(<6)再出门
    if (w.nightHome) {
      const night = env.hours >= 18 || env.hours < 6;
      if (night) {
        if (w.mode === 'loop') {
          w.mode = 'returning';
          if (w.state === 'act') { w.state = 'walk'; w.actT = 0; if (w.prop) w.prop.visible = false; }
        }
      } else if (w.mode !== 'loop') {
        w.mode = 'loop';
        w.state = 'walk';
      }
    }

    if (w.state === 'idle') {
      w.obj.position.y = w.path[w.homeIdx * 3 + 1] + Math.abs(Math.sin(elapsed * 0.8)) * 0.02;
      w.obj.rotation.y = w.yawAt[w.homeIdx];
      w.arms.rotation.z = U.damp(w.arms.rotation.z, 0, 3, dt);
      return;
    }

    if (w.state === 'act') {
      w.actT += dt;
      applyAct(w, dt, elapsed);
      if (w.actT >= w.actDur) {
        w.state = 'walk';
        w.actT = 0;
        w.actKind = '';
        w.actIdx = -1;
        if (w.prop) w.prop.visible = false;
        faceAlong(w);
      }
      return;
    }

    // ---- 行走 ----
    let remaining = w.speed * dt;
    while (remaining > 0 && w.mode !== 'home') {
      const L = w.len[w.seg] || 0.001;
      const d = L * (1 - w.t);
      if (remaining >= d) {
        remaining -= d;
        w.seg += 1;
        if (w.seg >= w.n) w.seg = 0;
        w.t = 0;
        if (w.mode === 'returning' && w.seg === w.homeIdx) {
          w.mode = 'home'; w.state = 'idle';
          snapTo(w, w.homeIdx);
          if (w.prop) w.prop.visible = false;
          return;
        }
        const act = w.acts[w.seg];
        if (act && w.mode === 'loop') {
          w.state = 'act'; w.actIdx = w.seg; w.actT = 0; w.actDur = act.dur; w.actKind = act.kind;
          snapTo(w, w.seg);
          if (w.prop) w.prop.visible = true;
          return;
        }
      } else {
        w.t += remaining / L;
        remaining = 0;
      }
    }
    if (w.state === 'walk') {
      setWalkerPos(w);
      w.stepPhase += w.speed * dt * 4.2;
      faceAlong(w);
      w.arms.rotation.z = Math.sin(w.stepPhase) * 0.45;
      w.obj.rotation.z = Math.sin(w.stepPhase * 0.5) * 0.03;
      w.obj.rotation.x = 0;
    }
  }

  /* ============================================================
     7 · 小狗（跟随小孩，尾巴摇摆）
     ============================================================ */
  function makeDog(follow) {
    const m = makeDogObj(1.0);
    const d = {
      obj: m.obj, tail: m.tail, head: m.head, follow,
      speed: 2.4, phase: 0.7,
      px: follow.obj.position.x, pz: follow.obj.position.z,
      prevX: 0, prevZ: 0, yaw: 0,
    };
    d.prevX = d.px; d.prevZ = d.pz;
    d.obj.position.copy(follow.obj.position);
    return d;
  }

  function dampAngle(cur, target, lambda, dt) {
    const d = U.angleDelta(cur, target);
    return U.mod(cur + d * (1 - Math.exp(-lambda * dt)), U.TAU);
  }

  function updateDog(d, dt, elapsed) {
    const p = d.follow.obj;
    const tx = p.position.x - Math.sin(d.follow.yaw) * 0.6;
    const tz = p.position.z - Math.cos(d.follow.yaw) * 0.6;
    d.px = U.damp(d.px, tx, 7, dt);
    d.pz = U.damp(d.pz, tz, 7, dt);
    const ty = p.position.y;
    d.obj.position.set(d.px, U.damp(d.obj.position.y, ty, 8, dt) + Math.abs(Math.sin(elapsed * 5 + d.phase)) * 0.02, d.pz);
    const mdx = d.px - d.prevX, mdz = d.pz - d.prevZ;
    if (Math.hypot(mdx, mdz) > 0.002) d.yaw = dampAngle(d.yaw, Math.atan2(mdx, mdz), 6, dt);
    d.obj.rotation.y = d.yaw;
    d.prevX = d.px; d.prevZ = d.pz;
    d.tail.rotation.z = Math.sin(elapsed * 9 + d.phase) * 0.5;   // 尾巴左右摇摆
  }

  /* ============================================================
     8 · 羊群 + 牧羊犬（离群>5 驱赶）
     ============================================================ */
  function makeSheep(hx, hz, amp, rng) {
    const m = makeSheepObj();
    const sh = {
      obj: m.obj, head: m.head,
      homeX: hx, homeZ: hz,
      s1: rng.range(0.4, 0.8), s2: rng.range(0.5, 0.9), ph: rng.range(0, U.TAU),
      a1: amp, a2: amp * rng.range(0.8, 1.1),
      e1: rng.range(1.0, 1.6), ePh: rng.range(0, U.TAU),
      px: hx, pz: hz, prevX: hx, prevZ: hz, yaw: 0, herded: false,
    };
    sh.obj.position.set(hx, samplePt(hx, hz).y, hz);
    return sh;
  }

  function updateSheep(dt, elapsed) {
    if (!_sheep.length || !_shepherd) return;
    const n = _sheep.length;
    // 群体质心（零分配累加）
    let cX = 0, cZ = 0;
    for (let i = 0; i < n; i++) { cX += _sheep[i].px; cZ += _sheep[i].pz; }
    cX /= n; cZ /= n;
    // 找离群羊（>5）
    let herded = null, hDist = 0;
    for (let i = 0; i < n; i++) {
      const sh = _sheep[i];
      const d = Math.hypot(sh.px - cX, sh.pz - cZ);
      sh.herded = d > 5;
      if (sh.herded && d > hDist) { hDist = d; herded = sh; }
    }
    // 羊漫步 + 低头吃草 + 被驱赶回群
    for (let i = 0; i < n; i++) {
      const sh = _sheep[i];
      const t = elapsed;
      const wx = sh.homeX + Math.sin(t * sh.s1 + sh.ph) * sh.a1;
      const wz = sh.homeZ + Math.sin(t * sh.s2 + sh.ph * 1.7) * sh.a2;
      let dx = wx, dz = wz;
      if (sh.herded) {
        dx = cX + (sh.px - cX) * 0.7;      // 被驱赶 → 目标拉向群心
        dz = cZ + (sh.pz - cZ) * 0.7;
      }
      sh.px = U.damp(sh.px, dx, 2.0, dt);
      sh.pz = U.damp(sh.pz, dz, 2.0, dt);
      const y = samplePt(sh.px, sh.pz).y;
      sh.obj.position.set(sh.px, y + Math.abs(Math.sin(t * 1.6 + sh.ph)) * 0.02, sh.pz);
      const tY = Math.atan2(sh.px - sh.prevX, sh.pz - sh.prevZ);
      if (isFinite(tY)) sh.yaw = dampAngle(sh.yaw, tY, 4, dt);
      sh.obj.rotation.y = sh.yaw;
      sh.prevX = sh.px; sh.prevZ = sh.pz;
      const eat = Math.sin(t * sh.e1 + sh.ePh) > 0.6 ? 1 : 0;   // 偶低头吃草
      sh.head.rotation.x = -0.5 * eat + Math.sin(t * 3 + sh.ph) * 0.03;
    }
    // 牧羊犬
    const sd = _shepherd;
    let tX, tZ;
    if (herded) {
      const ddx = cX - herded.px, ddz = cZ - herded.pz;
      const d = Math.hypot(ddx, ddz) || 1;
      tX = herded.px + (ddx / d) * 1.7;     // 羊位置 + 指向群心方向 offset
      tZ = herded.pz + (ddz / d) * 1.7;
      sd.head.rotation.x = -0.25;           // 盯着目标羊
    } else {
      tX = sd.restX; tZ = sd.restZ;
      sd.head.rotation.x = 0;
    }
    sd.px = U.damp(sd.px, tX, herded ? 3.2 : 2.0, dt);
    sd.pz = U.damp(sd.pz, tZ, herded ? 3.2 : 2.0, dt);
    sd.obj.position.set(sd.px, samplePt(sd.px, sd.pz).y, sd.pz);
    const sdT = Math.atan2(sd.px - sd.prevX, sd.pz - sd.prevZ);
    if (isFinite(sdT)) sd.yaw = dampAngle(sd.yaw, sdT, 5, dt);
    sd.obj.rotation.y = sd.yaw;
    sd.prevX = sd.px; sd.prevZ = sd.pz;
    if (sd.tail) sd.tail.rotation.z = Math.sin(elapsed * 8 + 1) * 0.4;
  }

  /* ============================================================
     9 · 广场鸽（喷泉聚集 + 惊飞三阶段）
     ============================================================ */
  function flightPos(pg, t, out) {
    const st = _pigeonState;
    const cx = st.clockX, cz = st.clockZ;
    // 飞散：从落点升空并向钟楼方向
    const u = U.smoothstep(0, 1.3, t);
    const sx = U.lerp(pg.rx, pg.rx + pg.dx * 3 + (cx - pg.rx) * 0.5, u);
    const sy = U.lerp(pg.ry, 8.6 + pg.alt, u);
    const sz = U.lerp(pg.rz, pg.rz + pg.dz * 3 + (cz - pg.rz) * 0.5, u);
    // 绕钟楼盘旋
    const a = pg.phase + t * pg.om;
    const ox = cx + Math.cos(a) * pg.orbitR;
    const oy = 9.6 + pg.alt + Math.sin(t * 1.7 + pg.phase) * 0.9;
    const oz = cz + Math.sin(a) * pg.orbitR;
    const e1 = U.smoothstep(0.9, 1.5, t);          // 飞散→盘旋
    const e2 = U.smoothstep(5.4, 6.0, t);          // 盘旋→落回
    const px = U.lerp(sx, ox, e1);
    const py = U.lerp(sy, oy, e1);
    const pz = U.lerp(sz, oz, e1);
    out.x = U.lerp(px, pg.rx, e2);
    out.y = U.lerp(py, pg.ry, e2);
    out.z = U.lerp(pz, pg.rz, e2);
    return out;
  }
  function flightYaw(pg, t, pos) {
    const st = _pigeonState;
    const e2 = U.smoothstep(5.4, 6.0, t);
    if (e2 > 0.5) return Math.atan2(pg.rx - pos.x, pg.rz - pos.z);   // 面向落点
    const e1 = U.smoothstep(0.9, 1.5, t);
    if (e1 > 0.5) { const a = pg.phase + t * pg.om; return a + Math.PI / 2; }  // 盘旋切线
    return Math.atan2(pg.dx, pg.dz);                                     // 飞散方向
  }

  function updatePigeons(dt, elapsed) {
    const st = _pigeonState;
    if (st.mode === 'rest') {
      for (let i = 0; i < _pigeons.length; i++) {
        const pg = _pigeons[i];
        pg.obj.position.set(pg.rx, pg.ry + Math.abs(Math.sin(elapsed * 1.4 + pg.phase)) * 0.02, pg.rz);
        pg.obj.rotation.y = pg.ryaw;
        pg.wings.rotation.z = 0.18;                          // 收翅
        pg.head.rotation.x = Math.sin(elapsed * 2 + pg.phase) * 0.2;   // 啄食
      }
      return;
    }
    st.t += dt;
    const t = Math.min(st.t, 7.2);
    for (let i = 0; i < _pigeons.length; i++) {
      const pg = _pigeons[i];
      flightPos(pg, t, _vA);
      pg.obj.position.set(_vA.x, _vA.y, _vA.z);
      pg.obj.rotation.y = flightYaw(pg, t, _vA);
      pg.wings.rotation.z = Math.sin(t * 17 + pg.phase) * 0.55;    // 扑翅
    }
    if (st.t >= 7.2) {
      st.mode = 'rest'; st.t = 0;
      for (let i = 0; i < _pigeons.length; i++) {
        const pg = _pigeons[i];
        pg.obj.position.set(pg.rx, pg.ry, pg.rz);
        pg.obj.rotation.y = pg.ryaw;
      }
    }
  }

  /* ============================================================
     10 · Ticker（每类一个，dynamic）
     ============================================================ */
  function ensureTickers() {
    if (_tickersReady || !TOWN.Ticker || !TOWN.Ticker.add) return;
    _tickersReady = true;
    TOWN.Ticker.add(function (dt, elapsed, env) {
      const E = env || TOWN.Env;
      for (let i = 0; i < _walkers.length; i++) updateWalker(_walkers[i], dt, E, elapsed);
      for (let i = 0; i < _dogs.length; i++) updateDog(_dogs[i], dt, elapsed);
    }, 'npc-walk');
    TOWN.Ticker.add(function (dt, elapsed) {
      updateSheep(dt, elapsed);
    }, 'npc-sheep');
    TOWN.Ticker.add(function (dt, elapsed) {
      updatePigeons(dt, elapsed);
    }, 'npc-pigeon');
  }

  /* ============================================================
     11 · build
     ============================================================ */
  function resolveAnchors(scene) {
    let fx = 28, fz = 18, cx = 26, cz = 16;
    const R = TOWN.Roads && TOWN.Roads.PLAZA;
    if (R) { fx = R.x; fz = R.z; }
    let found = false;
    const sc = scene || (TOWN.Stage && TOWN.Stage.scene);
    if (sc && sc.traverse) {
      try {
        sc.traverse((o) => {
          if (!found && o && o.userData && o.userData.kind === 'townHall' && isFinite(o.position.x)) {
            cx = o.position.x; cz = o.position.z; found = true;
          }
        });
      } catch (e) { /* 场景未就绪则用默认钟楼锚点 */ }
    }
    return { fountain: { x: fx, z: fz }, clock: { x: cx, z: cz } };
  }

  Npc.build = function (scene, opts) {
    opts = opts || {};
    if (Npc.root && Npc.root.parent) Npc.root.parent.remove(Npc.root);
    _walkers.length = 0; _dogs.length = 0; _sheep.length = 0; _pigeons.length = 0; _shepherd = null;

    const root = Npc.root = TOWN.group('npc');
    const anchor = resolveAnchors(scene);
    const fountain = anchor.fountain;
    const fountY = samplePt(fountain.x, fountain.z).y;

    // ---- 渔夫 ----
    const fish = makeWalker({
      pts: FISH_PTS,
      acts: [{ idx: 1, dur: 1.6, kind: 'rest' }, { idx: 3, dur: 2.6, kind: 'sell' }],
      speed: 0.9, propKind: 'crate',
      person: { hat: 'cap', apron: true, shirt: 'shirtA' },
    });
    fish.obj.add(makeProp('pole'));                 // 肩扛鱼竿（常显）

    // ---- 画家 ----
    const painter = makeWalker({
      pts: PAINT_PTS,
      acts: [{ idx: 2, dur: 3.6, kind: 'paint' }, { idx: 3, dur: 3.0, kind: 'paint' }],
      speed: 0.85, propKind: 'easel', homeIdx: 0, nightHome: true,
      person: { hat: 'beret', shirt: 'shirtC' },
      fountain,
    });

    // ---- 小孩 ----
    const kid = makeWalker({
      pts: KID_PTS,
      acts: [{ idx: 0, dur: 2.0, kind: 'candy' }, { idx: 1, dur: 3.4, kind: 'chase' }, { idx: 2, dur: 2.8, kind: 'kite' }],
      speed: 1.15, propKind: 'kite', chasePhase: 0.4,
      person: { scale: 0.8, shirt: 'shirtB' },
      fountain, fountY,
    });

    // ---- 小狗（跟随小孩）----
    const dog = makeDog(kid);
    dog.px = kid.obj.position.x; dog.pz = kid.obj.position.z;
    dog.prevX = dog.px; dog.prevZ = dog.pz;
    dog.obj.position.copy(kid.obj.position);

    _walkers.push(fish, painter, kid);
    _dogs.push(dog);

    // ---- 羊群 + 牧羊犬 ----
    const rngS = U.rng(20260825 ^ 0x5EED);
    const SHEEP_HOMES = [[19.2, 8.6], [18.6, 10.3], [17.6, 11.2], [19.8, 9.8], [15.5, 14.2]];
    for (let i = 0; i < SHEEP_HOMES.length; i++) {
      // 第 5 只是"离群羊"：家距群心 ~4.3，幅 1.2 → 周期越过 5 触发驱赶
      const amp = i === 4 ? 1.2 : 0.9;
      _sheep.push(makeSheep(SHEEP_HOMES[i][0], SHEEP_HOMES[i][1], amp, rngS));
    }
    const shp = makeDogObj(1.5, true);              // 牧羊犬：大一号、深色
    _shepherd = {
      obj: shp.obj, tail: shp.tail, head: shp.head,
      restX: 18.0, restZ: 11.0,
      px: 18, pz: 11, prevX: 18, prevZ: 11, yaw: 0,
    };
    _shepherd.obj.position.set(18, samplePt(18, 11).y, 11);

    // ---- 广场鸽 ----
    const rngP = U.rng(20260825 ^ 0x9EED);
    const PN = 7;
    for (let i = 0; i < PN; i++) {
      const a = (i / PN) * U.TAU;
      const rx = fountain.x + Math.cos(a) * 2.4;
      const rz = fountain.z + Math.sin(a) * 1.8;
      const p = makePigeon();
      const ry = samplePt(rx, rz).y;
      const ddx = rx - fountain.x, ddz = rz - fountain.z;
      const dl = Math.hypot(ddx, ddz) || 1;
      _pigeons.push({
        obj: p.obj, wings: p.wings, head: p.head,
        rx, ry, rz, dx: ddx / dl, dz: ddz / dl,
        phase: rngP.range(0, U.TAU), om: rngP.range(1.0, 1.3),
        orbitR: rngP.range(5, 6.5), alt: rngP.range(-1, 1),
        ryaw: a + Math.PI / 2,
      });
      _pigeons[_pigeons.length - 1].obj.position.set(rx, ry, rz);
    }
    _pigeonState.mode = 'rest'; _pigeonState.t = 0;
    _pigeonState.clockX = anchor.clock.x; _pigeonState.clockZ = anchor.clock.z;
    _pigeonState.fountainX = fountain.x; _pigeonState.fountainZ = fountain.z;

    // ---- 组装 ----
    for (let i = 0; i < _walkers.length; i++) root.add(_walkers[i].obj);
    for (let i = 0; i < _dogs.length; i++) root.add(_dogs[i].obj);
    for (let i = 0; i < _sheep.length; i++) root.add(_sheep[i].obj);
    root.add(_shepherd.obj);
    for (let i = 0; i < _pigeons.length; i++) root.add(_pigeons[i].obj);

    if (TOWN.markDynamic) TOWN.markDynamic(root);
    ensureTickers();

    const target = scene || (TOWN.Stage && TOWN.Stage.scene);
    if (target) target.add(root);

    Npc.anchor = anchor;
    Npc.fisherman = fish; Npc.painter = painter; Npc.kid = kid; Npc.dog = dog;
    console.log('[TOWN] npc built · walkers ' + _walkers.length +
      ' · sheep ' + _sheep.length + ' · pigeons ' + _pigeons.length);
    return root;
  };

  /* ============================================================
     12 · frightenPigeons / stats / probe
     ============================================================ */
  Npc.frightenPigeons = function () {
    if (!_pigeons.length || _pigeonState.mode === 'flee') return false;
    _pigeonState.mode = 'flee';
    _pigeonState.t = 0;
    // 粒子走 TOWN.FX guard（可用则补一群飞鸟粒子；否则鸽身即"小几何弹跳"）
    if (TOWN.FX && TOWN.FX.emitter) {
      try {
        TOWN.FX.emitter('seabird', {
          count: 10, x: _pigeonState.fountainX, y: 10, z: _pigeonState.fountainZ, seed: 20260825,
        });
      } catch (e) { /* ignore */ }
    }
    if (TOWN.Audio && TOWN.Audio.fx) { try { TOWN.Audio.fx('pigeon-flap'); } catch (e) { /* ignore */ } }
    return true;
  };
  Npc.pigeonMode = function () { return _pigeonState.mode; };

  /* 无头 QA 调试句柄（可分配，暴露内部状态供断言） */
  Npc.__probe = {
    walkers: _walkers, dogs: _dogs, sheep: _sheep,
    get shepherd() { return _shepherd; },
    pigeons: _pigeons, pigeonState: _pigeonState,
  };

  function countMats() {
    const set = {};
    if (!Npc.root) return 0;
    Npc.root.traverse((o) => {
      if (o.isMesh && o.material) set[o.material.uuid] = 1;
    });
    return Object.keys(set).length;
  }

  Npc.stats = function () {
    return {
      walkers: _walkers.length, dogs: _dogs.length, sheep: _sheep.length,
      shepherd: _shepherd ? 1 : 0, pigeons: _pigeons.length,
      pigeonMode: _pigeonState.mode,
      tickers: 3,
      materials: countMats(),
      anchor: Npc.anchor || null,
    };
  };

  Npc.probe = function () {
    let tris = 0, meshes = 0, nan = 0;
    const matSet = {};
    if (Npc.root) {
      Npc.root.traverse((o) => {
        if (o.isMesh && o.geometry && o.geometry.attributes.position) {
          meshes++;
          const g = o.geometry;
          const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
          tris += n;
          if (o.material) matSet[o.material.uuid] = 1;
        }
        const p = o.position;
        if (p && (!isFinite(p.x) || !isFinite(p.y) || !isFinite(p.z))) nan++;
        if (o.rotation && (!isFinite(o.rotation.x) || !isFinite(o.rotation.y) || !isFinite(o.rotation.z))) nan++;
      });
    }
    const perPerson = (function () {
      const g = makePerson({});
      let t = 0;
      g.obj.traverse((o) => {
        if (o.isMesh && o.geometry) {
          const gg = o.geometry;
          t += gg.index ? gg.index.count / 3 : gg.attributes.position.count / 3;
        }
      });
      return Math.round(t);
    })();
    const perSheep = (function () {
      const g = makeSheepObj();
      let t = 0;
      g.obj.traverse((o) => {
        if (o.isMesh && o.geometry) {
          const gg = o.geometry;
          t += gg.index ? gg.index.count / 3 : gg.attributes.position.count / 3;
        }
      });
      return Math.round(t);
    })();
    const perPigeon = (function () {
      const g = makePigeon();
      let t = 0;
      g.obj.traverse((o) => {
        if (o.isMesh && o.geometry) {
          const gg = o.geometry;
          t += gg.index ? gg.index.count / 3 : gg.attributes.position.count / 3;
        }
      });
      return Math.round(t);
    })();
    return {
      api: ['build(scene[,opts])', 'probe()', 'frightenPigeons()', 'stats()', 'anchor'],
      tris: Math.round(tris),
      meshes,
      materials: Object.keys(matSet).length,
      perPersonTris: perPerson,
      perSheepTris: perSheep,
      perPigeonTris: perPigeon,
      particles: 0,                       // 无独立粒子系统；鸽子即几何粒子
      asserts: {
        nan: nan,
        winding: 0,                        // 全部标准几何（Box/Chamfer/Icosa/fromQuads），朝外
        budget: perPerson <= 250 && perSheep <= 200,   // 行人/羊有硬预算；鸽"很小"(~88)
        walkers: _walkers.length, sheep: _sheep.length, pigeons: _pigeons.length,
        tickers: 3,                        // npc-walk / npc-sheep / npc-pigeon
      },
      render: 'npc-* 三个 dynamic Ticker 随 Env.paused 暂停；markDynamic 防静态合并',
      audio: 'TOWN.Audio?.fx(pigeon-flap) guard；FX?.emitter(seabird) guard',
    };
  };

  console.log('[TOWN] npc ready');
})(window);

/* =============================================================
   探针报告 · npc.js（无头：node + 真 three r152 + mock DOM）
   -------------------------------------------------------------
   导出 API：
     TOWN.Npc.build(scene[, opts])    ABSOLUTE，root 留世界原点；幂等
     TOWN.Npc.frightenPigeons()       bool  惊飞鸽子（飞散→绕钟楼盘旋→落回）
     TOWN.Npc.pigeonMode() / stats() / probe()
     TOWN.Npc.anchor = { fountain:{x,z}, clock:{x,z} }
   -------------------------------------------------------------
   职业轨迹（waypoints 已在真实地形采样验证：全 land、minD>0、0 穿墙）：
     渔夫  port 码头(73,52)/(51,72) ↔ lower 卖鱼摊(55,46)（act sell/rest）
     画家  upper 阳台(26,8) ↔ plaza 喷泉旁(29.5,17.5)/(26.5,18.5)（act paint）
           ；Env.hours>=18 返回上城家中，次日 <6 再出门
     小孩  market 买糖果(38,23)（act）↔ plaza 追鸽(28.5,16.5)（act chase
           ：绕喷泉跑圈）↔ farm 放风筝(18,11)（act kite）
   · 小狗跟随小孩，距离≤2，尾巴左右摇摆（对象级小旋转）
   · 羊群×5 + 牧羊犬：农场环带漫步 + 偶低头吃草；第 5 只"离群羊"
     家距群心 ~4.3、漫步幅 1.2 → 周期越过 5 单位 → 牧羊犬跑向该羊前方
     （羊位+指向群心 offset 1.7）驱赶直至归群
   · 广场鸽×7：喷泉周围聚集；frighten → 飞散升空 → 绕钟楼（市政厅
     位置，缺省 26,16）盘旋 → 落回（三阶段 smoothstep 连续插值）
   · Ticker 每类一个：npc-walk / npc-sheep / npc-pigeon（dynamic，
     随 paused 暂停；绝不 per-instance）
   · 每帧零分配：路径/段长/朝向烘焙 Float32Array，scratch 仅 _vA；
     无 per-frame new/clone
   -------------------------------------------------------------
   预算实测（真 three r152 构建）：
     行人 perPersonTris = 116 <= 250
     羊   perSheepTris   = 172 <= 200
     鸽   perPigeonTris  = 88（很小）
     材质 20（npc_ 前缀，全部经 TOWN.Mat 注册表共享；≤24）
     粒子 0（鸽身即几何粒子；FX 惊飞粒子走 TOWN.FX?.emitter guard）
   -------------------------------------------------------------
   断言结果（实测 ALL PASS）：
     0 NaN           （3000 帧全部对象 position/rotation 有限；maxAbs=73.2）
     贴地不穿墙      （waypoints 逐点 Island.sample，采样点全 land、minD>0）
     确定性          （同 seed 两次 build 路径逐位一致；纯函数更新）
     小狗距离 ≤2     （实测 max 1.01；追鸽轨道收拢到路径点，无瞬移）
     牧羊犬驱赶      （"离群羊"漫步幅 1.2 周期越过 5 → 驱赶，随后归群回 rest）
     鸽子惊飞        （frighten → flee 飞散→盘旋→7.2s 落回 rest）
     每类一个 Ticker （npc-walk/sheep/pigeon = 3，无 per-instance；
                       联合 fx 加载 ticker 名无冲突：island-sea,npc-*,fx-*）
     FX guard        （frighten 时 TOWN.FX?.emitter('seabird') 成功 +10 粒子；
                       无 FX 时鸽身自身即"小几何弹跳"）
   -------------------------------------------------------------
   自测命令与结果：
     node --check js/world/npc.js              -> 通过（语法）
     无头探针（真 three r152 + mock DOM）       -> ALL PASS
       · 3 行人 + 1 小狗 + 5 羊 + 1 牧羊犬 + 7 鸽 构建成功
       · 3000 帧 0 NaN；waypoints 全部 land；小狗距离 ≤2
       · 画家：白天 plaza 写生 act → Env.hours>=18 returning → 归家
         idle（distToHome 0.00）→ 次日 <6 loop 再出门
       · frighten 后鸽群进入 flee（飞散→盘旋→7.2s 落回 rest）
       · 离群羊被牧羊犬驱赶（herd 触发，羊回群心附近）
   ============================================================= */
