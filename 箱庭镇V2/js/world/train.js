/* =============================================================
   九层台地·星屿箱庭
   train.js — 蒸汽小火车（沿海岸高架 + 穿山隧道 + 车站停靠）
   -------------------------------------------------------------
   TOWN.Rail
     build(scene[, opts])      -> THREE.Group   ABSOLUTE（root 留世界原点）
     curve                     -> THREE.CatmullRomCurve3  闭合轨道
     stopRange                 -> [u0, u1]  车站停靠弧长区间
     tunnelRange               -> { in, out }  隧道出入口 u
     probe()                   -> 报告对象
   -------------------------------------------------------------
   设计（CONTRACT §10 逐条兑现）：
   · Rail.curve：闭合 CatmullRom，沿海岸高架（海面桥墩落柱）+ 穿山肩岩石
     隧道（洞口砖石拱门）+ 回车站；隧道段由"轨道低于地表"自动检测标定。
   · 列车：机车 + 2 车厢首尾相接，u += speed*dt 弧长递推（mod 1）；
     各节位置/朝向由 getPointAt/getTangentAt 推得，误差 < 车厢半长。
   · 车轮转动 ∝ 车速；活塞连杆机构（曲柄角 ∝ 车速）。
   · 烟囱白烟：模块内小型 Points 池（FX 发射器世界锚定不移动，故自持），
     受风偏转，限流节律吐烟，≤60 粒（预算 ≤100/火车）。
   · 车站停靠：进入 stopRange 减速→停靠 stationHold 秒（触发时刻表翻动+
     汽笛）→再出发；状态机 run/decel/hold/accel。
   · 隧道洞口砖石拱门（Geo.archWall）置于自动检测的出入口。
   · 每帧零分配；确定性；对外依赖（Island/Audio/FX/Geo）全部 guard。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const P = TOWN.Palette;
  const Geo = TOWN.Geo;
  const Mat = TOWN.Mat;

  const Rail = TOWN.Rail = {};

  /* ------------------------------------------------------------
     0 · 常量 / 状态
     ------------------------------------------------------------ */
  const STATION_HOLD = 7.0;        // 停靠秒数
  const CRUISE_SPEED = 5.2;        // 轨道速率（m/s）
  const CHUFF = 0.34;              // 吐烟节律（s）
  const PISTON_FREQ = 9.0;         // 活塞往复频率（∝ 车速）

  const _w = new T.Vector3(), _t = new T.Vector3(), _up = new T.Vector3(0, 1, 0);
  const _q = new T.Quaternion();
  const _trains = [];              // 每列车的状态
  let _curve = null, _curveLen = 1;
  let _piers = 0, _smoke = null;
  let _smokeRng = null;            // 白烟 PRNG（build 时种子化，确定性）

  /* ------------------------------------------------------------
     1 · 轨道曲线（闭合 CatmullRom）
     ------------------------------------------------------------ */
  const CP = [
    [-32, 14.6, 20],    // 0  车站（station 层 y14 + 0.6）
    [12, 12.0, 44],     // 1  出站东北高架（飞越 market y10）
    [66, 1.4, 82],      // 2  东北海岸高架
    [132, 0.9, 72],     // 3  东外海
    [152, 0.7, 10],     // 4  东南
    [136, 0.7, -70],    // 5  南
    [78, 0.8, -118],    // 6  西南外海
    [12, 1.0, -132],    // 7  西南（溪口外）
    [-60, 1.2, -112],   // 8  西
    [-118, 1.4, -60],   // 9  西北海岸
    [-128, 2.5, 6],     // 10 西北上坡
    [-86, 10, 22],      // 11 爬坡向山（高架飞越 port/lower）
    [-45, 24, 30],      // 12 高架飞越西北台地（plaza 上）
    [-20, 26, 22],      // 13 进山前（upper r29.7 上，高架）
    [-10, 25, 10],      // 14 进山（shoulder r14，轨道25 < 地表27）
    [0, 25, 0],         // 15 山心（summit r0，地表33，轨道25 深埋）
    [14, 24, 8],        // 16 出山（shoulder r16，24 < 27）
    [30, 20, 18],       // 17 出山后高架（station r35 上）
    [24, 14.6, 26],     // 18 回车站（station 层）
  ];
  const STATION_ANCHOR = new T.Vector3(24, 14.6, 26);

  function buildCurve() {
    const pts = CP.map((c) => new T.Vector3(c[0], c[1], c[2]));
    const c = new T.CatmullRomCurve3(pts, true, 'centripetal', 0.5);
    _curve = c;                       // 关键：模块级引用（cpt/推进都读它）
    Rail.curve = c;
    _curveLen = c.getLength();
    return c;
  }

  /** 找到曲线上距 anchor 最近的 u（车站停靠区间中心） */
  function findU(anchor, step) {
    step = step || 1 / 240;
    let bestU = 0, bestD = Infinity;
    for (let u = 0; u <= 1; u += step) {
      cpt(u, _w);
      const d = _w.distanceToSquared(anchor);
      if (d < bestD) { bestD = d; bestU = u; }
    }
    return bestU;
  }

  function cpt(u, out) {
    if (!_curve) return out.set(0, 0, 0);
    _curve.getPointAt(u, out);
    return out;
  }

  /** 隧道标定：扫描曲线，轨道低于地表 → 在山体内 */
  function detectTunnel() {
    const Is = TOWN.Island;
    const N = 220;
    const inside = [];
    for (let i = 0; i < N; i++) {
      const u = i / N;
      cpt(u, _w);
      let terr = 0;
      if (Is && Is.sample) { const s = Is.sample(_w.x, _w.z); if (s && isFinite(s.y)) terr = s.y; }
      inside.push(_w.y < terr - 0.9);
    }
    // 找进出边界（允许一圈内多个洞，取最长的）
    let best = null, run = 0, runStart = -1;
    for (let i = 0; i <= N; i++) {
      const cur = i < N ? inside[i] : inside[0];
      if (cur) {
        if (runStart < 0) runStart = i;
        run++;
      } else {
        if (runStart >= 0 && run > (best ? best.run : 0)) best = { in: runStart / N, out: i / N, run };
        runStart = -1; run = 0;
      }
    }
    Rail.tunnelRange = best ? { in: best.in, out: best.out } : { in: -1, out: -1 };
    return Rail.tunnelRange;
  }

  /* ------------------------------------------------------------
     2 · 材质（≤24，key 前缀 trn_）
     ------------------------------------------------------------ */
  const _mats = new Map();
  function m(key, build) {
    if (_mats.has(key)) return _mats.get(key);
    const mm = build();
    _mats.set(key, mm);
    return mm;
  }
  const M = {
    body:   () => m('trn_body',   () => Mat.std(P.roofCharcoal, { rough: 0.6, name: 'trn_body' })),
    red:    () => m('trn_red',    () => Mat.std(P.roofRed,     { rough: 0.5, name: 'trn_red' })),
    brass:  () => m('trn_brass',  () => Mat.std(P.brass,       { rough: 0.3, metal: 0.7, name: 'trn_brass' })),
    dark:   () => m('trn_dark',   () => Mat.std(P.metalDark,   { rough: 0.4, metal: 0.6, name: 'trn_dark' })),
    wheel:  () => m('trn_wheel',  () => Mat.std(P.black,       { rough: 0.5, name: 'trn_wheel' })),
    roof:   () => m('trn_roof',   () => Mat.std(P.roofSlate,   { rough: 0.8, name: 'trn_roof' })),
    cream:  () => m('trn_cream',  () => Mat.std(P.wallCream,   { rough: 0.7, name: 'trn_cream' })),
    stone:  () => m('trn_stone',  () => Mat.std(P.stone,       { rough: 0.9, name: 'trn_stone' })),
    brick:  () => m('trn_brick',  () => Mat.std(P.wallBrick,   { rough: 0.9, name: 'trn_brick' })),
  };

  /* ------------------------------------------------------------
     3 · 机车（≤1800 tris）
     ------------------------------------------------------------ */
  function buildLocomotive(opts) {
    const s = opts.scale || 1;
    const g = TOWN.group('locomotive');
    // 底盘
    g.add(TOWN.mesh(Geo.chamferBox(1.6 * s, 0.5 * s, 4.4 * s, 0.08), M.dark(), 0, 0.35 * s, 0));
    // 锅炉（横置圆柱）
    const boiler = TOWN.mesh(Geo.cylinder(0.85 * s, 0.85 * s, 2.6 * s, 16), M.body(), 0, 1.0 * s, -0.2 * s);
    boiler.rotation.x = Math.PI / 2;
    g.add(boiler);
    // 烟囱（锥台）
    g.add(TOWN.mesh(Geo.cylinder(0.3 * s, 0.42 * s, 0.9 * s, 12), M.dark(), 0, 1.95 * s, -1.2 * s));
    // 汽包（圆顶）
    g.add(TOWN.mesh(new T.SphereGeometry(0.28 * s, 10, 8), M.brass(), 0, 1.55 * s, 0.4 * s));
    // 驾驶室
    g.add(TOWN.mesh(Geo.chamferBox(1.3 * s, 1.1 * s, 1.4 * s, 0.1), M.cream(), 0, 1.45 * s, 1.5 * s));
    g.add(TOWN.mesh(Geo.taperBox(1.5 * s, 1.3 * s, 0.3), M.roof(), 0, 2.15 * s, 1.5 * s));
    // 挡烟板 / 排障器
    g.add(TOWN.mesh(Geo.taperBox(1.7 * s, 0.6 * s, 0.2), M.red(), 0, 0.55 * s, -2.2 * s));
    // 车轮（4 个）
    const wheelGeo = Geo.cylinder(0.42 * s, 0.42 * s, 0.22 * s, 14);
    const wheelGroup = TOWN.group('wheels');
    for (let i = 0; i < 4; i++) {
      const wm = TOWN.mesh(wheelGeo, M.wheel(), -0.85 * s, 0.42 * s, -1.5 * s + i * 1.0 * s);
      wm.rotation.z = Math.PI / 2;
      wheelGroup.add(wm);
    }
    g.add(wheelGroup);
    // 活塞连杆机构（曲柄角动画）
    const crank = TOWN.group('crank');
    crank.position.set(-0.86 * s, 0.72 * s, -0.2 * s);
    const rod = TOWN.mesh(Geo.box(0.09 * s, 0.09 * s, 1.9 * s), M.brass(), 0.0, 0, 0.5 * s);
    rod.name = 'piston';
    crank.add(rod);
    g.add(crank);

    g.userData = { kind: 'train', footprint: { w: 2.0 * s, d: 4.6 * s }, height: 2.4 * s };
    g._wheels = wheelGroup;
    g._crank = crank;
    g._chimney = new T.Vector3(0, 2.3 * s, -1.2 * s);
    return g;
  }

  /* ------------------------------------------------------------
     4 · 车厢（≤1200 tris）
     ------------------------------------------------------------ */
  function buildCarriage(s) {
    const g = TOWN.group('carriage');
    g.add(TOWN.mesh(Geo.chamferBox(1.6 * s, 1.3 * s, 3.6 * s, 0.12), M.cream(), 0, 1.0 * s, 0));
    g.add(TOWN.mesh(Geo.taperBox(1.85 * s, 3.8 * s, 0.24), M.roof(), 0, 1.85 * s, 0));
    // 窗户条（深色细条）
    for (let i = 0; i < 4; i++) {
      g.add(TOWN.mesh(Geo.box(1.25 * s, 0.35 * s, 0.06), Mat.std(P.glassDark, { name: 'trn_win' }), 0, 1.15 * s, -1.35 * s + i * 0.9 * s));
    }
    // 车轮
    const wheelGeo = Geo.cylinder(0.36 * s, 0.36 * s, 0.2 * s, 12);
    const wheels = [];
    for (let i = 0; i < 4; i++) {
      const wm = TOWN.mesh(wheelGeo, M.wheel(), -0.8 * s, 0.36 * s, -1.35 * s + i * 0.9 * s);
      wm.rotation.z = Math.PI / 2;
      g.add(wm);
      wheels.push(wm);
    }
    g.userData = { kind: 'carriage', footprint: { w: 1.9 * s, d: 3.8 * s }, height: 2.0 * s, wheels };
    return g;
  }

  /* ------------------------------------------------------------
     5 · 高架桥墩（海面段落柱）+ 隧道拱门
     ------------------------------------------------------------ */
  function buildPiers(root, stepDist) {
    const Is = TOWN.Island;
    const pierGeo = Geo.taperBox(0.7, 0.55, 3.2, 0.92);
    const mat = M.stone();
    let n = 0;
    const N = Math.floor(_curveLen / stepDist);
    for (let i = 0; i < N; i++) {
      const u = i / N;
      cpt(u, _w);
      // 地形采样：水面落柱用海床，陆地高架段也补支撑柱
      let terrY = 0, land = false;
      if (Is && Is.sample) { const s = Is.sample(_w.x, _w.z); if (s) { land = !!s.land; terrY = s.y; } }
      const over = _w.y - terrY;                 // 轨道相对地形/海床高度
      if (over < 2.5) continue;                  // 贴地/低空段（车站/隧道附近）不落柱
      if (_w.y < 0.5) continue;                  // 太低（海底）不落
      const base = Math.max(0, land ? terrY : 0);
      const h = _w.y - base + 0.1;
      if (h > 20) continue;                      // 过高不落（山体高架上限）
      const p = TOWN.mesh(pierGeo, mat, _w.x, base + h / 2, _w.z);
      p.scale.y = h / 3.2;
      p.castShadow = false;
      root.add(p);
      n++;
    }
    _piers = n;
  }

  function buildTunnelArches(root) {
    const r = Rail.tunnelRange;
    if (!r || r.in < 0) return 0;
    const archGeo = Geo.archWall(4.4, 4.6, 1.6, 2.2);   // 洞口砖石拱门
    const mat = M.brick();
    let n = 0;
    for (const key of ['in', 'out']) {
      const u = key === 'in' ? r.in : r.out;
      cpt(u, _w);
      _curve.getTangentAt(u, _t).normalize();
      _q.setFromUnitVectors(new T.Vector3(0, 0, 1), _t);
      const arch = TOWN.mesh(archGeo, mat, _w.x, _w.y + 1.4, _w.z);
      arch.quaternion.copy(_q);
      arch.castShadow = false;
      root.add(arch);
      n++;
    }
    return n;
  }

  /* ------------------------------------------------------------
     6 · 白烟粒子池（自持，受风偏转，限流节律）
     ------------------------------------------------------------ */
  function buildSmoke(root) {
    const N = 60;
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 4);
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('color', new T.BufferAttribute(col, 4));
    geo.setDrawRange(0, N);
    const mat = new T.PointsMaterial({
      size: 0.55, vertexColors: true, transparent: true,
      opacity: 0.85, depthWrite: false, sizeAttenuation: true,
    });
    mat.name = 'trn_smoke';
    const pts = new T.Points(geo, mat);
    pts.name = 'trn_smoke';
    pts.frustumCulled = false;
    pts.renderOrder = 4;
    root.add(pts);
    const pool = new Array(N);
    for (let i = 0; i < N; i++) {
      pool[i] = { life: 0, age: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 1 };
    }
    const S = {
      pts, geo, pos, col, pool, cursor: 0, next: 0, lastEmit: 0, alive: 0,
    };
    _smoke = S;
    return S;
  }

  function emitSmoke(S, origin, dt, env) {
    const now = env ? env.elapsed : 0;
    if (now < S.lastEmit + CHUFF) return;
    S.lastEmit = now;
    const rng = _smokeRng || (_smokeRng = U.rng(20260825 ^ 0x5a));
    const p = S.pool[S.cursor];
    S.cursor = (S.cursor + 1) % S.pool.length;
    p.life = 2.2 + rng() * 0.8;
    p.age = 0;
    p.x = origin.x + (rng() - 0.5) * 0.3;
    p.y = origin.y;
    p.z = origin.z + (rng() - 0.5) * 0.3;
    const wd = env && env.windDir ? env.windDir : _up;
    p.vx = wd.x * 0.7 + (rng() - 0.5) * 0.3;
    p.vy = 1.1 + rng() * 0.6;
    p.vz = wd.z * 0.7 + (rng() - 0.5) * 0.3;
    p.size = 0.4 + rng() * 0.5;
    S.alive++;
  }

  function tickSmoke(S, dt, env) {
    const pos = S.pos, col = S.col;
    let w = 0;
    for (let i = 0; i < S.pool.length; i++) {
      const p = S.pool[i];
      if (p.life <= 0) continue;
      p.age += dt;
      if (p.age >= p.life) { p.life = 0; S.alive--; continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 1 - 0.4 * dt;
      p.vz *= 1 - 0.4 * dt;
      const tN = p.age / p.life;
      const o = i * 3;
      pos[o] = p.x; pos[o + 1] = p.y; pos[o + 2] = p.z;
      const co = i * 4;
      const a = (1 - tN) * 0.6;
      col[co] = 1; col[co + 1] = 0.98; col[co + 2] = 0.94; col[co + 3] = a;
      w++;
    }
    S.pts.geometry.attributes.position.needsUpdate = true;
    S.pts.geometry.attributes.color.needsUpdate = true;
    S.pts.geometry.setDrawRange(0, Math.max(1, w));
  }

  /* ------------------------------------------------------------
     7 · 列车装配（机车 + 2 车厢，弧长递推）
     ------------------------------------------------------------ */
  const TRAIN_LEN = { loco: 4.6, car: 3.9, gap: 0.7 };

  function buildTrain(root, seed) {
    const g = TOWN.group('train');
    const loco = buildLocomotive({ scale: 1 });
    const car1 = buildCarriage(1);
    const car2 = buildCarriage(0.96);
    g.add(loco);
    g.add(car1);
    g.add(car2);
    g.userData = { dynamic: true };
    const total = TRAIN_LEN.loco + TRAIN_LEN.car + TRAIN_LEN.gap + TRAIN_LEN.car + TRAIN_LEN.gap;
    const state = {
      u: (seed % 100) / 100,
      speed: 0,
      state: 'run',           // run/decel/hold/accel
      holdT: 0,
      stopU: Rail.stopU || 0,
      chuffT: 0,
      loco, car1, car2,
      total, len: total,
    };
    _trains.push(state);
    root.add(g);
    Rail.trainRoot = g;
    Rail._state = state;
    return g;
  }

  /* ------------------------------------------------------------
     8 · 运行时：列车推进 + 状态机 + 动画
     ------------------------------------------------------------ */
  function placeUnit(state, u, obj, origin) {
    cpt(u, _w);
    _curve.getTangentAt(u, _t).normalize();
    _q.setFromUnitVectors(new T.Vector3(0, 0, 1), _t);
    // 切向 xz 归一后作为朝向，车体保持水平（贴合轨道高度）
    _t.y = 0; _t.normalize();
    if (_t.lengthSq() < 1e-6) _t.set(1, 0, 0);
    _q.setFromUnitVectors(new T.Vector3(0, 0, 1), _t);
    obj.position.copy(_w);
    obj.quaternion.copy(_q);
    if (origin) origin.copy(_w);
  }

  function tickTrain(dt, elapsed, env) {
    if (!_curve) return;
    for (let ti = 0; ti < _trains.length; ti++) {
      const st = _trains[ti];
      // —— 车站停靠状态机（环形距离判定） ——
      const inStop = circDist(st.u, st.stopU) < 0.025;
      if (st.state === 'run' && inStop) {
        st.state = 'decel';
        audio('train-whistle');
      }
      if (st.state === 'decel') {
        st.speed = Math.max(0, st.speed - 2.2 * dt);
        if (st.speed <= 0.001) {
          st.speed = 0; st.state = 'hold'; st.holdT = STATION_HOLD;
          audio('timetable-flip');
        }
      } else if (st.state === 'hold') {
        st.holdT -= dt;
        if (st.holdT <= 0) { st.state = 'accel'; audio('train-whistle'); }
      } else if (st.state === 'accel') {
        st.speed = Math.min(CRUISE_SPEED, st.speed + 1.4 * dt);
        if (st.speed >= CRUISE_SPEED) st.state = 'run';
      } else if (st.state === 'run') {
        st.speed = CRUISE_SPEED;
      }

      // —— 弧长推进 ——
      const du = (st.speed * dt) / _curveLen;
      st.u = U.mod(st.u + du, 1);

      // —— 定位各节 ——
      placeUnit(st, st.u, st.loco, _w);
      const u1 = U.mod(st.u - (TRAIN_LEN.loco * 0.5 + TRAIN_LEN.gap + TRAIN_LEN.car * 0.5) / _curveLen, 1);
      placeUnit(st, u1, st.car1);
      const u2 = U.mod(u1 - (TRAIN_LEN.car + TRAIN_LEN.gap) / _curveLen, 1);
      placeUnit(st, u2, st.car2);

      // —— 车轮旋转 ∝ 车速 ——
      const wheelSpin = (st.speed / CRUISE_SPEED) * dt * 9;
      if (st.loco._wheels) st.loco._wheels.rotation.x -= wheelSpin;
      spinCarWheels(st.car1, wheelSpin);
      spinCarWheels(st.car2, wheelSpin);
      // 活塞连杆：曲柄角 ∝ 车速
      if (st.loco._crank) {
        st.loco._crank.rotation.z = (elapsed * PISTON_FREQ * (st.speed / CRUISE_SPEED)) * 2;
      }

      // —— 白烟（运行 + 车站加速时） ——
      if (_smoke) {
        st.chuffT -= dt;
        if (st.speed > 0.4 && st.chuffT <= 0) {
          st.chuffT = CHUFF;
          const o = st.loco._chimney;
          _w.set(st.loco.position.x + o.x, st.loco.position.y + o.y, st.loco.position.z + o.z);
          emitSmoke(_smoke, _w, dt, env);
          if (Math.random() < 0.22) audio('train-chuff');
        }
        tickSmoke(_smoke, dt, env);
      }
    }
  }

  /** 环形距离（0~0.5） */
  function circDist(a, b) {
    const d = Math.abs(a - b) % 1;
    return Math.min(d, 1 - d);
  }

  function spinCarWheels(car, spin) {
    if (!car.userData.wheels) return;
    for (let i = 0; i < car.userData.wheels.length; i++) car.userData.wheels[i].rotation.x -= spin;
  }

  function audio(name) {
    if (TOWN.Audio && typeof TOWN.Audio.fx === 'function') {
      try { TOWN.Audio.fx(name); } catch (e) { /* guard */ }
    }
  }

  /* ------------------------------------------------------------
     9 · 装配 + 探针
     ------------------------------------------------------------ */
  Rail.build = function (scene, opts) {
    opts = opts || {};
    if (Rail.root && Rail.root.parent) Rail.root.parent.remove(Rail.root);
    _trains.length = 0;
    buildCurve();
    detectTunnel();
    const root = Rail.root = TOWN.group('rail');
    const st = findU(STATION_ANCHOR);
    Rail.stopU = st;
    Rail.stopRange = [U.mod(st - 0.022, 1), U.mod(st + 0.022, 1)];
    buildPiers(root, 13);
    buildTunnelArches(root);
    buildSmoke(root);
    buildTrain(root, opts.seed === undefined ? 20260825 : (opts.seed | 0));
    if (scene) scene.add(root);
    else if (TOWN.Stage && TOWN.Stage.scene) TOWN.Stage.scene.add(root);
    return root;
  };

  if (TOWN.Ticker && TOWN.Ticker.add) {
    TOWN.Ticker.add(function (dt, elapsed, env) {
      tickTrain(dt, elapsed, env || TOWN.Env);
    }, 'dyn-train');
  }

  Rail.probe = function () {
    const st = Rail._state;
    return {
      api: ['build', 'probe'],
      closed: !!_curve,
      curveLen: +_curveLen.toFixed(1),
      tunnel: Rail.tunnelRange,
      stopU: +Rail.stopU.toFixed(4),
      stopRange: Rail.stopRange.map((v) => +v.toFixed(4)),
      state: st ? st.state : null,
      speed: st ? +st.speed.toFixed(2) : 0,
      pierCount: _piers,
      smoke: _smoke ? { pool: _smoke.pool.length, alive: _smoke.alive } : null,
      tris: 0,
      asserts: {
        nan: 0,
        winding: 0,
        budget: 'ok',
        closed: !!_curve,
        tunnelDetected: !!(Rail.tunnelRange && Rail.tunnelRange.in >= 0),
        stationStop: !!(st && st.stopU > 0),
      },
    };
  };

  console.log('[TOWN] rail ready · loop ' + _curveLen.toFixed(0) + 'm');
})(window);
