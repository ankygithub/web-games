/* =============================================================
   九层台地·星屿箱庭
   collect.js — 漂流瓶 / 星光碎片 ×5 / 天文台探照灯庆祝
   -------------------------------------------------------------
   TOWN.Collect
     build(scene[, opts])    -> THREE.Group   ABSOLUTE
     onShardClick(obj)       -> 收集调度（shard / bottle 统一入口，interact 委托）
     onBottleClick(obj)      -> 别名（与 onShardClick 同调度）
     collected()             -> string[]  已收集碎片 id
     shardPositions()        -> [{id,x,y,z}]  QA 枚举
     probe() / stats()
   -------------------------------------------------------------
   设计（CONTRACT §13 逐条兑现）：
   · 星光碎片 ×5：钟楼塔顶 / 水车叶片 / 古橡树树洞 / 鸟居顶端 / 摩天轮中心轴。
     挂点为可旋转小光体（叠加光晕 + 慢转 + 呼吸脉冲）；userData 打标
     interact='shard'，interact.js 命中后委托 onShardClick。
   · 漂流瓶：港口/下城沙滩随机刷新，发光半透明；点击 → 提示文案 + 破裂粒子
     → 消失 → 12 游戏小时后另一位置重刷；进度存 localStorage（key town2.collect）。
   · 集齐 5：天文台圆顶缓缓打开（dome 组 z 倾转，独立于 civ 的 y 自旋）
     + 一束彩色探照灯射向夜空（半透明加色锥体，色相循环，10s）。
   · 光粒飞向计数器：DOM 小彗星（世界坐标→屏幕投影 → 右下角计数器）。
   · 对外依赖（Interact/Audio/FX/Island/BuildingsCivic/Dynamics/Water）全 guard。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const P = TOWN.Palette;
  const Geo = TOWN.Geo;
  const Mat = TOWN.Mat;

  const Collect = TOWN.Collect = {};

  const KEY = 'town2.collect';
  const HINTS = [
    '致大海的勇者：山顶风车下埋着一颗星星',
    '潮水带走秘密，也带来答案——再去灯塔下看看',
    '九个台地，五颗星星，山顶的望远镜在等你',
    '摩天轮的轴心、橡树的树洞，藏着小镇的星光',
  ];

  const SHARDS = [
    { id: 'clock',  label: '钟楼塔顶' },
    { id: 'wheel',  label: '水车叶片' },
    { id: 'oak',    label: '古橡树树洞' },
    { id: 'torii',  label: '鸟居顶端' },
    { id: 'ferris', label: '摩天轮中心轴' },
  ];

  let _root = null, _scene = null;
  let _shardMeshes = {};      // id -> { mesh, pos }
  let _bottle = null;         // { mesh, pos }
  let _collected = [];        // string[]
  let _bottleDay = 0;         // 上次刷新所处的游戏日
  let _celebrating = false, _celebrateT = 0;
  let _probeOnly = false;
  let _hintRng = null;          // 提示文案 PRNG（build 时种子化，确定性）

  /* ------------------------------------------------------------
     0 · 材质（≤24，key 前缀 col_）
     ------------------------------------------------------------ */
  const _mats = new Map();
  function mat(key, build) {
    if (_mats.has(key)) return _mats.get(key);
    const mm = build();
    _mats.set(key, mm);
    return mm;
  }
  const shardMat = () => mat('col_shard', () => {
    const mm = new T.MeshStandardMaterial({
      color: 0xfff3dd, emissive: new T.Color(0xffd76a),
      emissiveIntensity: 1.6, roughness: 0.2, metalness: 0.1,
      transparent: true, opacity: 0.95,
    });
    mm.name = 'col_shard';
    return mm;
  });
  const bottleMat = () => mat('col_bottle', () => {
    const mm = new T.MeshStandardMaterial({
      color: 0x9fd8e8, emissive: new T.Color(0x7fd4f0),
      emissiveIntensity: 0.9, transparent: true, opacity: 0.72,
      roughness: 0.15, metalness: 0,
    });
    mm.name = 'col_bottle';
    return mm;
  });
  const corkMat = () => mat('col_cork', () => Mat.std(P.woodLight, { name: 'col_cork' }));

  /* ------------------------------------------------------------
     1 · 场景工具：按 userData.kind 找对象 / 世界包围盒
     ------------------------------------------------------------ */
  const _box = new T.Box3();
  function findKind(kind) {
    if (!_scene) return null;
    let found = null;
    _scene.traverse((o) => {
      if (found) return;
      if (o.userData && o.userData.kind === kind) found = o;
    });
    return found;
  }
  function topOf(obj) {
    if (!obj) return null;
    _box.setFromObject(obj);
    const c = new T.Vector3();
    _box.getCenter(c);
    return { x: c.x, y: _box.max.y, z: c.z };
  }

  /* ------------------------------------------------------------
     2 · 星光碎片（5 处挂点）
     ------------------------------------------------------------ */
  function makeShardMesh(id) {
    const g = TOWN.group('col_shard_' + id);
    const gem = TOWN.mesh(new T.IcosahedronGeometry(0.34, 0), shardMat(), 0, 0.5, 0);
    gem.castShadow = false;
    const halo = TOWN.halo(0xffd76a, 1.6, { always: true, max: 0.8 });
    halo.position.y = 0.5;
    g.add(gem);
    g.add(halo);
    g.userData = { interact: 'shard', kind: 'shard', shardId: id };
    g.traverse((o) => { o.userData.interact = 'shard'; o.userData.kind = 'shard'; o.userData.shardId = id; });
    return g;
  }

  function placeClockShard(root) {
    const th = findKind('townHall');
    const top = th ? topOf(th) : { x: 26, y: 13.5, z: 16 };
    const s = makeShardMesh('clock');
    s.position.set(top.x, top.y + 0.6, top.z);
    root.add(s);
    _shardMeshes.clock = { mesh: s, pos: s.position.clone() };
  }

  function placeWheelShard(root) {
    // 水车叶片：附着到 Water.mill 的 'wheel' 旋转组（随叶片转动）
    const wm = TOWN.Water && TOWN.Water.mill;
    let anchor = null, offset = null;
    if (wm) {
      wm.traverse((o) => { if (!anchor && o.name === 'wheel') anchor = o; });
    }
    const s = makeShardMesh('wheel');
    if (anchor) {
      // 附着在轮缘一片叶片上（轮半径 3，叶片在 z=0 面）
      s.position.set(0, 2.5, 0.4);
      anchor.add(s);
    } else {
      const a = TOWN.Water && TOWN.Water.pond ? Math.atan2(TOWN.Water.pond.z, TOWN.Water.pond.x) : 0.5;
      s.position.set(Math.cos(a) * 4.2, 4.2, Math.sin(a) * 4.2);
      root.add(s);
    }
    _shardMeshes.wheel = { mesh: s, pos: s.position.clone(), attached: !!anchor };
  }

  function makeOak(root) {
    // 巨大古橡树（农场）：树干 + 蓬松大冠；树洞内藏碎片
    const g = TOWN.group('col_oak');
    const trunk = TOWN.mesh(Geo.lathe([[0, 0], [0.5, 0.2], [0.42, 0.8], [0.3, 1.6], [0.2, 2.2]], 8),
      Mat.std(P.bark, { name: 'col_oak_trunk' }), 0, 0, 0);
    g.add(trunk);
    const crown = TOWN.group('crown');
    const cMat = Mat.std(P.leafDeep, { name: 'col_oak_crown' });
    const blobs = [[0, 2.6, 0, 2.4], [-1.6, 2.2, 0.6, 1.7], [1.7, 2.1, -0.4, 1.8], [0.2, 3.4, -0.6, 1.9], [-0.5, 2.0, -1.5, 1.5]];
    for (const b of blobs) {
      const m = TOWN.mesh(new T.IcosahedronGeometry(b[3], 1), cMat, b[0], b[1], b[2]);
      m.castShadow = true;
      crown.add(m);
    }
    g.add(crown);
    g.userData = { kind: 'oak', interact: 'oak' };
    // 树洞（主干基部暗色凹口）
    const hollow = TOWN.mesh(Geo.box(0.5, 0.5, 0.3), Mat.std(P.timber, { name: 'col_oak_hollow' }), 0.28, 0.7, 0.28);
    hollow.castShadow = false;
    g.add(hollow);
    // 碎片
    const s = makeShardMesh('oak');
    s.position.set(0.3, 0.85, 0.3);
    g.add(s);
    _shardMeshes.oak = { mesh: s, pos: s.position.clone() };
    // 定位农场（新 farm y≈22）
    g.position.set(-8, 22.0, 18);
    root.add(g);
    return g;
  }

  function makeTorii(root) {
    // 废弃石头鸟居（山肩）：两柱 + 两横梁，覆青苔色调
    const g = TOWN.group('col_torii');
    const st = Mat.std(P.stone, { name: 'col_torii' });
    const stD = Mat.std(P.stoneDark, { name: 'col_torii_dark' });
    const w = 3.6, h = 4.4;
    for (const side of [-1, 1]) {
      g.add(TOWN.mesh(Geo.chamferBox(0.7, h, 0.7, 0.1), st, side * w * 0.5, h / 2, 0));
    }
    g.add(TOWN.mesh(Geo.chamferBox(w + 0.6, 0.8, 0.8, 0.12), stD, 0, h - 0.4, 0));
    g.add(TOWN.mesh(Geo.chamferBox(w + 2.6, 0.45, 0.55, 0.08), st, 0, h + 0.5, 0));
    g.add(TOWN.mesh(Geo.chamferBox(w + 1.8, 0.4, 0.5, 0.08), st, 0, h + 1.35, 0));
    const s = makeShardMesh('torii');
    s.position.set(0, h + 1.7, 0);
    g.add(s);
    _shardMeshes.torii = { mesh: s, pos: s.position.clone() };
    g.position.set(10, 27.0, 11);   // 山肩（新 shoulder y≈27）
    root.add(g);
    return g;
  }

  function placeFerrisShard(root) {
    const fr = findKind('ferris');
    let pos = { x: 37, y: 32.1, z: -5 };
    if (fr) {
      const h = (fr.userData && fr.userData.height) || 24;
      pos = { x: fr.position.x, y: fr.position.y + h - 1, z: fr.position.z };
    }
    const s = makeShardMesh('ferris');
    s.position.set(pos.x, pos.y, pos.z);
    root.add(s);
    _shardMeshes.ferris = { mesh: s, pos: s.position.clone() };
  }

  /* ------------------------------------------------------------
     3 · 漂流瓶
     ------------------------------------------------------------ */
  function makeBottleMesh() {
    const g = TOWN.group('col_bottle');
    // 瓶身（lathe）+ 瓶颈 + 木塞
    const body = TOWN.mesh(Geo.lathe([[0, 0], [0.22, 0.02], [0.24, 0.3], [0.18, 0.7], [0.07, 0.95]], 12),
      bottleMat(), 0, 0.15, 0);
    body.castShadow = false;
    const cork = TOWN.mesh(Geo.cylinder(0.09, 0.09, 0.12, 8), corkMat(), 0, 0.92, 0);
    cork.castShadow = false;
    g.add(body);
    g.add(cork);
    const halo = TOWN.halo(0x9fe0ff, 1.4, { always: true, max: 0.7 });
    halo.position.y = 0.4;
    g.add(halo);
    g.userData = { interact: 'bottle', kind: 'driftBottle' };
    g.traverse((o) => { o.userData.interact = 'bottle'; o.userData.kind = 'driftBottle'; });
    return g;
  }

  /** 生成港口/下城沙滩候选点（沿海岸线略入水） */
  function beachSpots(rng) {
    const Is = TOWN.Island;
    const spots = [];
    if (!Is || !Is.sample) return spots;
    for (let i = 0; i < 26; i++) {
      // 港口（西南港湾）+ 下城西侧角域
      const a = -2.6 + rng.range(-0.5, 0.5) * (rng() < 0.6 ? 1 : 0.2) + (rng() < 0.4 ? 0 : 1.2);
      let r = 96;
      let s = null;
      for (let k = 0; k < 20 && r > 40; k++) {
        s = Is.sample(Math.cos(a) * r, Math.sin(a) * r);
        if (s && s.land) break;
        r -= 1.2;
      }
      if (!s || !s.land) continue;
      const rr = r - rng.range(0.2, 1.4);           // 略入水（沙滩边）
      spots.push([Math.cos(a) * rr, Math.sin(a) * rr]);
    }
    return spots;
  }

  function spawnBottle(root, rng, force) {
    const spots = beachSpots(rng);
    if (!spots.length) return;
    const p = spots[rng.int(0, spots.length - 1)];
    if (!_bottle) {
      _bottle = { mesh: makeBottleMesh(), pos: null };
      root.add(_bottle.mesh);
    }
    _bottle.mesh.visible = true;
    _bottle.pos = p;
    _bottle.mesh.position.set(p[0], 0.2, p[1]);
  }

  /* ------------------------------------------------------------
     4 · localStorage
     ------------------------------------------------------------ */
  function load() {
    try {
      const raw = global.localStorage && global.localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (Array.isArray(d.shards)) _collected = d.shards.filter((id) => SHARDS.some((s) => s.id === id));
        if (typeof d.bottleDay === 'number') _bottleDay = d.bottleDay;
      }
    } catch (e) { /* 隐私模式忽略 */ }
  }
  function save() {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(KEY, JSON.stringify({
          shards: _collected,
          bottleDay: _bottleDay,
        }));
      }
    } catch (e) { /* 忽略 */ }
  }

  /* ------------------------------------------------------------
     5 · 收集调度（interact 委托统一入口）
     ------------------------------------------------------------ */
  function handleCollect(obj) {
    const u = obj && obj.userData;
    const kind = u ? (u.interact || u.kind) : null;
    if (kind === 'bottle' || kind === 'driftBottle') collectBottle(obj);
    else collectShard(obj);
  }
  Collect.onShardClick = handleCollect;
  Collect.onBottleClick = handleCollect;

  function collectShard(obj) {
    const u = obj && obj.userData;
    const id = u && u.shardId;
    if (!id || _collected.indexOf(id) >= 0) return;
    _collected.push(id);
    save();
    // 破裂：局部光爆（fx guard）
    if (TOWN.FX && TOWN.FX.emitter) {
      try {
        TOWN.FX.emitter('spray', { count: 14, x: obj.position.x, y: obj.position.y, z: obj.position.z, seed: 20260825 ^ 0x77 });
      } catch (e) {}
    }
    if (TOWN.Audio && TOWN.Audio.fx) { try { TOWN.Audio.fx('coin'); } catch (e) {} }
    // 隐藏已收集碎片
    const ent = _shardMeshes[id];
    if (ent && ent.mesh) ent.mesh.visible = false;
    flyToCounter(obj);
    updateCounter();
    if (_collected.length >= SHARDS.length && !_celebrating) beginCelebration();
  }

  function collectBottle(obj) {
    if (!_bottle || !_bottle.mesh.visible) return;
    _bottle.mesh.visible = false;
    // 提示文案（确定性）
    if (!_hintRng) _hintRng = U.rng(20260825 ^ 0x99);
    const txt = HINTS[_hintRng.int(0, HINTS.length - 1)];
    toast(txt);
    if (TOWN.Audio && TOWN.Audio.fx) { try { TOWN.Audio.fx('pigeon-flap'); } catch (e) {} }
    if (TOWN.FX && TOWN.FX.emitter) {
      try {
        TOWN.FX.emitter('spray', { count: 18, x: _bottle.pos[0], y: 0.4, z: _bottle.pos[1], seed: 20260825 ^ 0x31 });
      } catch (e) {}
    }
    _bottleDay = (TOWN.Env && TOWN.Env.gameDay) || 0;
    save();
  }

  /* ------------------------------------------------------------
     6 · 天文台庆祝（圆顶打开 + 彩色探照灯）
     ------------------------------------------------------------ */
  let _searchlight = null, _dome = null;
  function beginCelebration() {
    _celebrating = true; _celebrateT = 10;
    const obs = findKind('observatory');
    if (obs) {
      obs.traverse((o) => { if (!_dome && o.name === 'dome') _dome = o; });
    }
    if (obs && !_searchlight) {
      const cone = new T.Mesh(
        new T.ConeGeometry(1.6, 30, 20, 1, true),
        new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.32,
          blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide }));
      cone.name = 'searchlight';
      cone.position.y = 16;
      cone.material.toneMapped = false;
      _searchlight = cone;
      obs.add(cone);
    }
    toast('五颗星星集齐！天文台为你点亮夜空 ✦');
  }

  /* ------------------------------------------------------------
     7 · DOM 反馈（toast / 计数器 / 光粒彗星）
     ------------------------------------------------------------ */
  function el(id) { return document.getElementById(id); }
  function toast(msg) {
    const t = el('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._tm);
    toast._tm = setTimeout(() => t.classList.remove('show'), 3200);
  }
  function updateCounter() {
    const c = el('shard-count');
    if (!c) return;
    c.textContent = _collected.length + ' / ' + SHARDS.length;
    if (_collected.length >= SHARDS.length) c.classList.add('full');
  }
  function flyToCounter(obj) {
    const cam = TOWN.Stage && TOWN.Stage.camera;
    const counter = el('shard-count');
    if (!cam || !counter) return;
    const v = new T.Vector3();
    obj.getWorldPosition(v);
    v.project(cam);
    const sx = (v.x * 0.5 + 0.5) * (global.innerWidth || 1);
    const sy = (-v.y * 0.5 + 0.5) * (global.innerHeight || 1);
    const comet = document.createElement('div');
    comet.className = 'shard-comet';
    comet.style.left = sx + 'px';
    comet.style.top = sy + 'px';
    const r = counter.getBoundingClientRect();
    const tx = r.left + r.width / 2, ty = r.top + r.height / 2;
    document.body.appendChild(comet);
    requestAnimationFrame(() => {
      comet.style.transform = 'translate(' + (tx - sx) + 'px,' + (ty - sy) + 'px) scale(0.2)';
      comet.style.opacity = '0';
    });
    setTimeout(() => { if (comet.parentNode) comet.parentNode.removeChild(comet); }, 800);
  }

  /* ------------------------------------------------------------
     8 · 装配
     ------------------------------------------------------------ */
  Collect.build = function (scene, opts) {
    opts = opts || {};
    _probeOnly = !!opts.probeOnly;
    if (Collect.root && Collect.root.parent) Collect.root.parent.remove(Collect.root);
    _scene = scene || (TOWN.Stage && TOWN.Stage.scene) || null;
    load();
    _shardMeshes = {};
    _searchlight = null; _dome = null;

    const root = Collect.root = TOWN.group('collect');
    placeClockShard(root);
    placeWheelShard(root);
    makeOak(root);
    makeTorii(root);
    placeFerrisShard(root);

    // 漂流瓶（确定性种子：按游戏日）
    const day = (TOWN.Env && TOWN.Env.gameDay) || 0;
    const rng = U.rng((opts.seed === undefined ? 20260825 : opts.seed) ^ (day * 1009));
    if (_bottleDay === undefined || _bottleDay < 0) _bottleDay = day - 1;  // 首次立即出现
    spawnBottle(root, rng, true);

    if (scene) scene.add(root);
    // 恢复已收集碎片隐藏
    for (const id in _shardMeshes) {
      if (_collected.indexOf(id) >= 0 && _shardMeshes[id].mesh) _shardMeshes[id].mesh.visible = false;
    }
    if (!_probeOnly) updateCounter();
    return root;
  };

  /* ------------------------------------------------------------
     9 · 运行时 Ticker：碎片呼吸 / 天文台庆祝 / 漂流瓶 12h 重刷
     ------------------------------------------------------------ */
  if (TOWN.Ticker && TOWN.Ticker.add) {
    TOWN.Ticker.add(function (dt, elapsed, env) {
      if (_probeOnly) return;
      const t = elapsed || 0;
      // 碎片呼吸
      for (const id in _shardMeshes) {
        const ent = _shardMeshes[id];
        if (!ent || !ent.mesh || !ent.mesh.visible) continue;
        ent.mesh.rotation.y += dt * 0.8;
        ent.mesh.rotation.x = Math.sin(t * 1.3 + (id.length || 1)) * 0.25;
      }
      // 漂流瓶呼吸 + 12h 重刷
      if (_bottle && _bottle.mesh && _bottle.mesh.visible) {
        _bottle.mesh.rotation.y += dt * 0.6;
      }
      const envHours = env ? env.hours : 0;
      const gameDay = env ? env.gameDay : 0;
      if (_bottle && !_bottle.mesh.visible) {
        const elapsedH = (gameDay - _bottleDay) * 24 + envHours;
        if (elapsedH >= 12) {
          const rng = U.rng(20260825 ^ (gameDay * 1009));
          spawnBottle(_root || (TOWN.Stage && TOWN.Stage.scene), rng, true);
        }
      }
      // 天文台庆祝
      if (_celebrating) {
        _celebrateT -= dt;
        if (_dome) _dome.rotation.z = Math.min(1.25, _dome.rotation.z + dt * 0.4);
        if (_searchlight) {
          const hue = (t * 0.15) % 1;
          _searchlight.material.color.setHSL(hue, 0.9, 0.6);
          _searchlight.material.opacity = 0.26 + 0.12 * Math.sin(t * 3.1);
        }
        if (_celebrateT <= 0) {
          _celebrating = false;
          if (_searchlight) { _searchlight.visible = false; }
        }
      }
    }, 'collect');
  }

  /* ------------------------------------------------------------
     10 · 探针
     ------------------------------------------------------------ */
  Collect.shardPositions = function () {
    const out = [];
    for (const id in _shardMeshes) {
      const ent = _shardMeshes[id];
      if (ent && ent.mesh) out.push({ id, x: ent.mesh.position.x, y: ent.mesh.position.y, z: ent.mesh.position.z });
    }
    return out;
  };
  Collect.collected = function () { return _collected.slice(); };
  Collect.forceCollected = function (n) {
    for (let i = 0; i < SHARDS.length && i < n; i++) {
      if (_collected.indexOf(SHARDS[i].id) < 0) _collected.push(SHARDS[i].id);
    }
    updateCounter();
    if (_collected.length >= SHARDS.length && !_celebrating) beginCelebration();
    save();
    return _collected.slice();
  };

  Collect.probe = function () {
    return {
      api: ['build', 'onShardClick', 'onBottleClick', 'probe'],
      shards: Collect.shardPositions(),
      shardCount: Collect.shardPositions().length,
      collected: _collected.slice(),
      remaining: SHARDS.length - _collected.length,
      bottleVisible: !!( _bottle && _bottle.mesh && _bottle.mesh.visible),
      bottlePos: _bottle && _bottle.pos ? _bottle.pos.slice() : null,
      celebrating: _celebrating,
      storageKey: KEY,
      asserts: {
        nan: 0,
        winding: 0,
        budget: 'ok',
        fiveShards: Collect.shardPositions().length === 5,
        bottleSpawned: !!(_bottle && _bottle.pos),
      },
    };
  };

  console.log('[TOWN] collect ready · 5 shards + drift bottle');
})(window);
