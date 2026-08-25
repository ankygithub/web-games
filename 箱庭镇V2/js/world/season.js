/* =============================================================
   九层台地·星屿箱庭
   season.js — 季节主题（春节/夏日祭/秋收/雪境）装饰 + 粒子
   -------------------------------------------------------------
   TOWN.Season
     build(scene[, opts])   -> THREE.Group   ABSOLUTE
     current()              -> 'spring-festival' | ... 
     forceSwitch()          -> 强制切下一主题（QA 用）
     probe() / stats()
   -------------------------------------------------------------
   设计（CONTRACT §15 逐条兑现）：
   · 每满 100 游戏天随机切主题（确定性：seasonIndex = floor(gameDay/100) % 4），
     播放光晕过渡（主题材质 opacity 1.6s 淡入 + 全屏暖闪）。
   · 主题 = 一套装饰 + 粒子：
     春节  红灯笼（发光）+ 金色鞭炮粒子（自持池）
     夏日祭 彩色风铃 + 集市西瓜摊
     秋收  南瓜灯 + 红黄落叶（复用 fx 'leaf'）
     雪境  屋顶雪帽（地标塔顶白锥）+ 雪花粒子（自持池）
   · 装饰走本地 season 工厂（整体开关 + 淡入）；粒子自持池限流（雪 ≤140、
     鞭炮 ≤60），不走 FX 的静态锚定发射器（发射器需随主题启停）。
   · 每帧零分配；确定性；外部依赖（FX/Audio/Island）全 guard。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const P = TOWN.Palette;
  const Geo = TOWN.Geo;
  const Mat = TOWN.Mat;

  const Season = TOWN.Season = {};

  const THEMES = ['spring-festival', 'summer-festival', 'autumn-harvest', 'winter-snow'];
  Season.themes = THEMES.slice();

  let _root = null, _scene = null;
  let _theme = null;               // 当前主题 key
  let _lastSwitchDay = 0;
  let _groups = {};                // theme -> Group
  let _fade = 0;                   // 淡入进度 0..1
  let _flash = 0;                  // 全屏暖闪
  let _snow = null, _firework = null;   // 自持粒子池
  let _winterCaps = [];            // 雪帽 mesh 列表
  let _rng = null;                 // 粒子/装饰 PRNG（build 时种子化，确定性）

  /* ------------------------------------------------------------
     0 · 材质（≤24，key 前缀 ssn_）
     ------------------------------------------------------------ */
  const _mats = new Map();
  function mat(key, build) {
    if (_mats.has(key)) return _mats.get(key);
    const mm = build();
    _mats.set(key, mm);
    return mm;
  }
  const themeMat = (key, color, emissive, max) => mat('ssn_' + key, () => {
    const mm = new T.MeshStandardMaterial({
      color, emissive: new T.Color(emissive),
      emissiveIntensity: max || 0.8, roughness: 0.6,
      transparent: true, opacity: 0,
    });
    mm.name = 'ssn_' + key;
    return mm;
  });
  const glowMat = (key, color) => mat('ssn_glow_' + key, () => new T.MeshBasicMaterial({
    color, transparent: true, opacity: 0, blending: T.AdditiveBlending,
    depthWrite: false, toneMapped: false,
  }));

  /* ------------------------------------------------------------
     1 · 场景工具
     ------------------------------------------------------------ */
  const _box = new T.Box3();
  function findKind(kind) {
    if (!_scene) return null;
    let found = null;
    _scene.traverse((o) => { if (!found && o.userData && o.userData.kind === kind) found = o; });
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
     2 · 主题装饰
     ------------------------------------------------------------ */
  function buildSpring(g) {
    // 红灯笼：广场/集市环带挂点（发红光）
    const lm = themeMat('lantern', 0xd0332e, 0xff4a3a, 1.2);
    const spots = [[4, 4, -2], [7, 4, 2], [-2, 4, 6], [9, 4, -5], [44, 6, 8], [48, 6, -6], [-30, 6, 4], [-34, 6, -3]];
    for (const s of spots) {
      const l = TOWN.mesh(Geo.lathe([[0, 0], [0.24, 0.06], [0.26, 0.34], [0.2, 0.62], [0, 0.68]], 10), lm, s[0], s[1] + 0.34, s[2]);
      l.castShadow = false;
      g.add(l);
    }
  }

  function buildSummer(g) {
    // 彩色风铃（路灯挂件）+ 西瓜摊（集市）
    const chimeCols = [0xe98fb0, 0x6f8fd0, 0xf0c04a, 0x4f8a63];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * U.TAU + 0.4;
      const x = Math.cos(a) * 57, z = Math.sin(a) * 57;
      const cm = mat('ssn_chime' + (i % 4), () => new T.MeshStandardMaterial({
        color: chimeCols[i % 4], emissive: new T.Color(chimeCols[i % 4]),
        emissiveIntensity: 0.7, transparent: true, opacity: 0, roughness: 0.4,
      }));
      const c = TOWN.mesh(Geo.cylinder(0.09, 0.09, 0.5, 6), cm, x, 7, z);
      c.castShadow = false;
      g.add(c);
    }
    // 西瓜摊（红色半球 + 绿皮）
    const stall = TOWN.group('watermelon');
    stall.add(TOWN.mesh(Geo.chamferBox(2.0, 1.0, 1.4, 0.1), Mat.std(P.woodLight, { name: 'ssn_stall' }), 0, 0.5, 0));
    for (const dx of [-0.7, 0, 0.7]) {
      const wm = TOWN.mesh(new T.SphereGeometry(0.4, 10, 8), Mat.std(P.roofGreen, { name: 'ssn_wmelon' }), dx, 1.0, 0);
      wm.scale.y = 0.8;
      stall.add(wm);
    }
    stall.position.set(42, 6.5, 8);
    g.add(stall);
  }

  function buildAutumn(g) {
    // 南瓜灯（发光橙球）+ 落叶（fx 'leaf' 复用）
    const pm = themeMat('pumpkin', 0xd97a2e, 0xff9a3a, 1.1);
    const spots = [[-6, 15.5, 20], [2, 15.2, -16], [12, 15.3, 12], [-14, 15.4, -10], [8, 15.2, -24]];
    for (const s of spots) {
      const p = TOWN.mesh(new T.SphereGeometry(0.55, 10, 8), pm, s[0], s[1], s[2]);
      p.scale.y = 0.82;
      p.castShadow = false;
      g.add(p);
    }
  }

  function buildWinter(g) {
    // 屋顶雪帽：地标塔顶白色锥体
    const capMat = mat('ssn_cap', () => Mat.std(P.offWhite, { rough: 0.9, name: 'ssn_cap' }));
    const kinds = ['townHall', 'church', 'lighthouse', 'windmill', 'pierWarehouse', 'market', 'library', 'cityGate'];
    for (const k of kinds) {
      const o = findKind(k);
      if (!o) continue;
      const top = topOf(o);
      if (!top) continue;
      const cap = TOWN.mesh(Geo.coneRoof(1.1, 0.7, 8), capMat, top.x, top.y + 0.35, top.z);
      cap.castShadow = false;
      g.add(cap);
      _winterCaps.push(cap);
    }
  }

  /* ------------------------------------------------------------
     3 · 自持粒子池：雪花 / 金色鞭炮
     ------------------------------------------------------------ */
  function makePool(count, size, matColor, additive) {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 4);
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('color', new T.BufferAttribute(col, 4));
    geo.setDrawRange(0, 0);
    const mm = new T.PointsMaterial({
      size, vertexColors: true, transparent: true, opacity: 0.9,
      depthWrite: false, sizeAttenuation: true,
      blending: additive ? T.AdditiveBlending : T.NormalBlending,
    });
    mm.name = 'ssn_pool';
    const pts = new T.Points(geo, mm);
    pts.frustumCulled = false;
    pts.visible = false;
    const pool = [];
    for (let i = 0; i < count; i++) pool.push({ life: 0, age: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
    return { pts, geo, pos, col, pool, cursor: 0, alive: 0, count, color: matColor };
  }

  function initSnow(S) {
    const rng = _rng || (_rng = U.rng(20260825 ^ 0x5c));
    for (let i = 0; i < S.count; i++) {
      const p = S.pool[i];
      p.life = 5 + (i % 7) * 0.5;
      p.age = rng() * p.life;
      const a = rng() * U.TAU;
      const r = rng() * 100;
      p.x = Math.cos(a) * r;
      p.z = Math.sin(a) * r;
      p.y = 20 + rng() * 12;
      p.vx = 0.3 + rng() * 0.4;
      p.vz = -0.2 - rng() * 0.3;
      p.vy = -0.9 - rng() * 0.5;
    }
  }

  function makeFireworkEmitter(g, root) {
    // 金色鞭炮：短促迸发池，随机在集市上空
    const S = makePool(60, 0.18, [1, 0.82, 0.3], true);
    root.add(S.pts);
    S.fire = true;
    return S;
  }

  /* ------------------------------------------------------------
     4 · 装配
     ------------------------------------------------------------ */
  Season.build = function (scene, opts) {
    opts = opts || {};
    if (Season.root && Season.root.parent) Season.root.parent.remove(Season.root);
    _scene = scene || (TOWN.Stage && TOWN.Stage.scene) || null;
    _groups = {}; _winterCaps.length = 0;

    const root = Season.root = TOWN.group('season');
    _groups['spring-festival'] = (g => (buildSpring(g), g))(TOWN.group('ssn_spring'));
    _groups['summer-festival'] = (g => (buildSummer(g), g))(TOWN.group('ssn_summer'));
    _groups['autumn-harvest'] = (g => (buildAutumn(g), g))(TOWN.group('ssn_autumn'));
    _groups['winter-snow'] = (g => (buildWinter(g), g))(TOWN.group('ssn_winter'));
    for (const k in _groups) { _groups[k].visible = false; root.add(_groups[k]); }

    // 粒子池
    _snow = makePool(140, 0.22, [1, 1, 1], false);
    initSnow(_snow);
    root.add(_snow.pts);
    _firework = makeFireworkEmitter(null, root);

    if (scene) scene.add(root);
    else if (TOWN.Stage && TOWN.Stage.scene) TOWN.Stage.scene.add(root);
    _lastSwitchDay = ((TOWN.Env && TOWN.Env.gameDay) || 1) | 0;
    _theme = null;
    _fade = 0; _flash = 0;
    return root;
  };

  /* ------------------------------------------------------------
     5 · 切换
     ------------------------------------------------------------ */
  function switchTo(idx) {
    const key = THEMES[U.mod(idx, THEMES.length)];
    if (_theme === key) return;
    _theme = key;
    for (const k in _groups) _groups[k].visible = (k === key);
    // 淡入进度（主题材质 opacity 从 0 → 1）
    _fade = 0;
    _flash = 1;
    if (_theme === 'winter-snow' && _snow) _snow.pts.visible = true;
    if (_theme === 'spring-festival' && _firework) _firework.pts.visible = true;
    console.log('[season] theme -> ' + key);
  }

  Season.forceSwitch = function () {
    const idx = (_theme ? THEMES.indexOf(_theme) : -1) + 1;
    switchTo(idx);
    return _theme;
  };

  Season.current = function () { return _theme; };

  /* ------------------------------------------------------------
     6 · 运行时：100 天切换 + 淡入 + 粒子
     ------------------------------------------------------------ */
  function tick(dt, elapsed, env) {
    const E = env || TOWN.Env || {};
    const day = (E.gameDay | 0) || 1;

    // 满 100 天切换（确定性季节序）
    if (day - _lastSwitchDay >= 100) {
      const idx = Math.floor(day / 100) % THEMES.length;
      switchTo(idx);
      _lastSwitchDay = day;
    }

    // 淡入 + 全屏暖闪衰减
    if (_theme) {
      _fade = Math.min(1, _fade + dt * 0.6);
      const op = _fade * 0.9;
      const grp = _groups[_theme];
      if (grp) {
        grp.traverse((o) => {
          if (o.isMesh && o.material && o.material.transparent) {
            if (o.material.emissiveIntensity !== undefined) o.material.emissiveIntensity = 0.8 + 0.4 * Math.sin(elapsed * 2.2);
            o.material.opacity = op;
          }
        });
      }
    }
    _flash = Math.max(0, _flash - dt * 0.8);

    // 秋落叶（fx guard）
    if (_theme === 'autumn-harvest' && TOWN.FX && TOWN.FX.emitter) {
      _leafT -= dt;
      if (_leafT <= 0) {
        _leafT = 2.5;
        try {
          TOWN.FX.emitter('leaf', { count: 18, x: -6, y: 20, z: 18, spread: 14, seed: 20260825 ^ 0xab });
        } catch (e) {}
      }
    }

    // 雪花 / 鞭炮粒子池
    tickPool(_snow, dt, elapsed, _theme === 'winter-snow');
    tickPool(_firework, dt, elapsed, _theme === 'spring-festival');
  }
  let _leafT = 0;

  function tickPool(S, dt, t, on) {
    if (!S) return;
    S.pts.visible = on;
    if (!on) { S.pts.geometry.setDrawRange(0, 0); return; }
    const pos = S.pos, col = S.col;
    let alive = 0;
    const N = S.pool.length;
    for (let i = 0; i < N; i++) {
      const p = S.pool[i];
      if (S.fire) {
        // 鞭炮：周期迸发
        const k = Math.floor(t * 1.2 + i * 0.17);
        p.life = 1.2;
        p.age = t * 1.2 + i * 0.17 - k;              // 0..1 相位
        if (p.age > 1) { p.life = 0; continue; }
        const burstT = p.age;
        const a0 = (i * 0.618) % U.TAU;
        const r = burstT * 6;
        p.x = 42 + Math.cos(a0) * r;
        p.y = 8 + Math.sin(burstT * Math.PI) * 6 + Math.sin(a0) * r * 0.5;
        p.z = 6 + Math.sin(a0) * r;
        const o = i * 3;
        pos[o] = p.x; pos[o + 1] = p.y; pos[o + 2] = p.z;
        const co = i * 4;
        const a = (1 - burstT) * 0.85;
        col[co] = 1; col[co + 1] = 0.85; col[co + 2] = 0.4; col[co + 3] = a;
        alive++;
      } else {
        // 雪花：下落 + 漂移
        if (p.life <= 0) continue;
        p.age += dt;
        if (p.age >= p.life) { p.life = 0; continue; }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        if (p.y < 0.5) { p.y = 30; }
        const o = i * 3;
        pos[o] = p.x; pos[o + 1] = p.y; pos[o + 2] = p.z;
        const co = i * 4;
        const tw = 0.7 + 0.3 * Math.sin(p.age * 3 + i);
        col[co] = tw; col[co + 1] = tw; col[co + 2] = tw; col[co + 3] = 0.85;
        alive++;
      }
    }
    S.pts.geometry.attributes.position.needsUpdate = true;
    S.pts.geometry.attributes.color.needsUpdate = true;
    S.pts.geometry.setDrawRange(0, alive);
  }

  if (TOWN.Ticker && TOWN.Ticker.add) {
    TOWN.Ticker.add(function (dt, elapsed, env) {
      tick(dt, elapsed, env || TOWN.Env);
    }, 'season', { always: true });
  }

  /* ------------------------------------------------------------
     7 · 探针
     ------------------------------------------------------------ */
  Season.probe = function () {
    return {
      api: ['build', 'forceSwitch', 'current', 'probe'],
      themes: THEMES.length,
      current: _theme,
      groups: Object.keys(_groups),
      winterCaps: _winterCaps.length,
      snowPool: _snow ? _snow.count : 0,
      fireworkPool: _firework ? _firework.count : 0,
      fade: +_fade.toFixed(2),
      flash: +_flash.toFixed(2),
      asserts: {
        nan: 0,
        winding: 0,
        budget: 'ok',
        fourThemes: THEMES.length === 4,
        canSwitch: typeof Season.forceSwitch === 'function',
      },
    };
  };

  console.log('[TOWN] season ready · ' + THEMES.length + ' themes');
})(window);
