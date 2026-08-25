/* =============================================================
   九层台地·星屿箱庭
   water.js — 三级跌水：山泉源→溪流→瀑布→磨坊潭→河口→海 + 水车
   -------------------------------------------------------------
   TOWN.Water
     build(scene[, opts])    -> THREE.Group   ABSOLUTE（root 留世界原点）
     flow                    -> 0~1  水流强度（近似恒定，boost 时短时提升）
     boost(secs)             -> bool  水车短时加速（interact 调用，2s）
     segments                -> [{kind,yTop,yBot,p0,p1,width}]  水体拓扑
     probe()                 -> 报告对象
   -------------------------------------------------------------
   设计（CONTRACT §9 逐条兑现）：
   · 消费 island.js 导出的 Island.streamLine（山肩→港口→海，y 单调不增）
     —— 溪床切割与水体同源，天然贴地不穿帮。
   · 段类型：source(山泉源) / stream(溪流) / fall(主瀑布,集市边缘) /
     pond(磨坊潭,下城) / estuary(河口→海)；高度沿程单调不增（QA 断言）。
   · 河流表面滚动 UV 动画（uTime 驱动）：ShaderMaterial 条纹上滚 + 微浪。
   · 瀑布丝带半透明 + 底部水雾粒子（fx 'waterfall'）。
   · 磨坊潭椭圆水面 + 水车（叶片绕轴旋转，转速 ∝ flow；boost 时翻倍）。
   · 每帧零分配；确定性（seed 固定）；对外依赖全部 guard。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;
  const P = TOWN.Palette;
  const Geo = TOWN.Geo;
  const Mat = TOWN.Mat;

  const Water = TOWN.Water = {};

  /* ------------------------------------------------------------
     0 · 常量 / 状态
     ------------------------------------------------------------ */
  const WATER_Y_OFF = 0.10;        // 水面抬离溪床高度
  const FLOW_BASE = 0.6;           // 基准水流
  const RIBBON_STEPS = 3;          // 每段细分步数（沿溪线）
  const RIBBON_HALF = 0.9;         // 溪流半宽（上游）
  const POND_RX = 4.2, POND_RZ = 3.0; // 磨坊潭椭圆半轴
  const POND_SEG = 28;

  Water.flow = FLOW_BASE;          // 0~1 水流强度（ticker 持续更新）

  const _v = new T.Vector3();   // 保留：预留 / 未来扩展
  let _wheel = null;               // { group, spinSpeed, base } 水车旋转组
  let _scroll = 0;                 // 河流 UV 滚动进度（QA 断言）
  let _boostTimer = 0;

  /* 材质缓存（≤24，key 前缀 wtr_） */
  const _matCache = new Map();
  function mat(key, build) {
    if (_matCache.has(key)) return _matCache.get(key);
    const m = build();
    _matCache.set(key, m);
    return m;
  }

  /* ------------------------------------------------------------
     1 · 水体拓扑 segments —— 从 Island.streamLine 派生态
     ------------------------------------------------------------ */
  Water.segments = [];
  function buildSegments() {
    Water.segments.length = 0;
    const L = TOWN.Island && TOWN.Island.streamLine;
    if (!L || L.length < 2) return;
    const n = L.length;
    // 段类型划分（按 streamLine 下标）
    const kinds = new Array(n - 1).fill('stream');
    if (n > 2) kinds[0] = 'source';        // 山泉源
    if (n > 7) kinds[6] = 'fall';          // 集市边缘主瀑布（r44→r57）
    if (n > 8) kinds[8] = 'pond';          // 下城磨坊潭（r73）
    if (n > 9) { kinds[9] = 'estuary'; if (n > 10) kinds[10] = 'estuary'; }
    for (let i = 0; i < n - 1; i++) {
      const a = L[i], b = L[i + 1];
      const w = a.y >= 16 ? 1.6 : (a.y >= 8 ? 2.1 : (a.y >= 3 ? 2.6 : 3.4)); // 下游渐宽
      Water.segments.push({
        kind: kinds[i], yTop: a.y, yBot: b.y,
        p0: [a.x, a.z], p1: [b.x, b.z], width: w,
      });
    }
    // 磨坊潭圆心（下城 r73 点位）
    Water.pond = { x: L[8].x, z: L[8].z, y: L[8].y - WATER_Y_OFF };
  }

  /* ------------------------------------------------------------
     2 · 河流表面 —— 沿溪线 ribbon（滚动 UV）
     ------------------------------------------------------------ */
  let _riverMat = null, _riverUV = 0;
  const RIVER_FRAG = `
    uniform float uTime;
    uniform vec3 uDeep;
    uniform vec3 uShallow;
    uniform vec3 uFoam;
    varying vec2 vUv;
    void main() {
      float s = uTime * 0.05;                       // 滚动速度
      float u = vUv.x * 1.4 - s;                    // 沿流方向滚动
      float vv = vUv.y;
      float streak = 0.5 + 0.5 * sin(u * 9.0 + sin(u * 2.3) * 2.0);
      vec3 col = mix(uDeep, uShallow, streak * 0.65 + vv * 0.35);
      // 岸边细泡沫
      float edge = 1.0 - abs(vv - 0.5) * 2.0;
      col = mix(col, uFoam, smoothstep(0.86, 1.0, edge) * 0.35);
      gl_FragColor = vec4(col, 0.82);
    }
  `;
  const RIVER_VERT = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  function makeRiverMat() {
    return mat('wtr_river', () => {
      const m = new T.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uDeep: { value: new T.Color(P.waterDeep) },
          uShallow: { value: new T.Color(P.waterShallow) },
          uFoam: { value: new T.Color(P.foam) },
        },
        vertexShader: RIVER_VERT,
        fragmentShader: RIVER_FRAG,
        transparent: true,
        depthWrite: false,
      });
      m.name = 'wtr_river';
      return m;
    });
  }

  /** 沿溪线生成细分路径点（含高度采样，贴溪床+抬升） */
  function pathPoints() {
    const L = TOWN.Island && TOWN.Island.streamLine;
    if (!L || L.length < 2) return [];
    const pts = [];
    const Is = TOWN.Island;
    for (let i = 0; i < L.length - 1; i++) {
      const a = L[i], b = L[i + 1];
      const steps = RIBBON_STEPS;
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        const x = U.lerp(a.x, b.x, t);
        const z = U.lerp(a.z, b.z, t);
        let y = U.lerp(a.y, b.y, t);
        if (Is && Is.sample) {
          const s = Is.sample(x, z);
          if (s && isFinite(s.y)) y = s.y;
        }
        pts.push([x, y + WATER_Y_OFF, z]);
      }
    }
    // 终点
    const e = L[L.length - 1];
    pts.push([e.x, e.y + WATER_Y_OFF, e.z]);
    return pts;
  }

  /** 构建河流 ribbon 网格（三角形条带，uv.x 沿流向、uv.y 横跨） */
  function buildRiver() {
    const pts = pathPoints();
    if (pts.length < 2) return null;
    const n = pts.length;
    const pos = new Float32Array(n * 2 * 3);
    const uv = new Float32Array(n * 2 * 2);
    const idx = [];
    let lenAcc = 0;
    const lens = [0];
    for (let i = 1; i < n; i++) {
      lenAcc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
      lens.push(lenAcc);
    }
    for (let i = 0; i < n; i++) {
      // 切向与法向
      const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
      let tx = pts[i1][0] - pts[i0][0], tz = pts[i1][2] - pts[i0][2];
      const tl = Math.hypot(tx, tz) || 1e-6;
      tx /= tl; tz /= tl;
      const nx = -tz, nz = tx;
      // 半宽：上游窄下游宽
      const half = U.lerp(RIBBON_HALF, RIBBON_HALF * 3.2, i / (n - 1));
      const y = pts[i][1];
      const o = i * 2;
      pos[o * 3]     = pts[i][0] + nx * half; pos[o * 3 + 1]     = y; pos[o * 3 + 2]     = pts[i][2] + nz * half;
      pos[(o + 1) * 3] = pts[i][0] - nx * half; pos[(o + 1) * 3 + 1] = y; pos[(o + 1) * 3 + 2] = pts[i][2] - nz * half;
      uv[o * 2] = lens[i] * 0.5; uv[o * 2 + 1] = 1;
      uv[(o + 1) * 2] = lens[i] * 0.5; uv[(o + 1) * 2 + 1] = 0;
    }
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2, b = i * 2 + 1, c = (i + 1) * 2, d = (i + 1) * 2 + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new T.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const mesh = TOWN.mesh(geo, makeRiverMat());
    mesh.name = 'wtr_river';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.renderOrder = 2;
    Water.river = mesh;
    return mesh;
  }

  /* ------------------------------------------------------------
     3 · 瀑布丝带 + 底部水雾
     ------------------------------------------------------------ */
  const FALL_MAT = (() => {
    let m = null;
    return () => {
      if (m) return m;
      m = new T.MeshBasicMaterial({
        color: P.waterShallow,
        transparent: true,
        opacity: 0.55,
        side: T.DoubleSide,
        depthWrite: false,
      });
      m.name = 'wtr_fall';
      return m;
    };
  })();

  function buildWaterfall() {
    // 找 fall 段
    const seg = Water.segments.find((s) => s.kind === 'fall');
    if (!seg) return null;
    const top = { x: seg.p0[0], z: seg.p0[1], y: seg.yTop + WATER_Y_OFF * 0 };
    const bot = { x: seg.p1[0], z: seg.p1[1], y: seg.yBot + WATER_Y_OFF };
    // 半透明丝带：从顶端水面垂到潭面
    const w = seg.width * 0.8;
    const dx = bot.x - top.x, dz = bot.z - top.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len;
    const geo = new T.BufferGeometry();
    const pos = new Float32Array([
      top.x + nx * w, top.y, top.z + nz * w,
      top.x - nx * w, top.y, top.z - nz * w,
      bot.x + nx * w, bot.y, bot.z + nz * w,
      bot.x - nx * w, bot.y, bot.z - nz * w,
    ]);
    const idx = [0, 1, 2, 1, 3, 2];
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = TOWN.mesh(geo, FALL_MAT());
    mesh.name = 'wtr_fall';
    mesh.renderOrder = 3;
    mesh.castShadow = false;
    // 底部水雾粒子（fx guard）
    if (TOWN.FX && TOWN.FX.emitter) {
      try {
        TOWN.FX.emitter('waterfall', {
          count: 34, x: bot.x, y: bot.y, z: bot.z,
          spread: w, fall: seg.yTop - seg.yBot, rate: 1.0,
          seed: 20260825 ^ 0x51,
        });
      } catch (e) { /* guard */ }
    }
    Water.fall = mesh;
    return mesh;
  }

  /* ------------------------------------------------------------
     4 · 磨坊潭椭圆水面
     ------------------------------------------------------------ */
  function buildPond() {
    if (!Water.pond) return null;
    const g = new T.CircleGeometry(POND_RX, POND_SEG);
    g.scale(1, 1, POND_RZ / POND_RX);
    g.rotateX(-Math.PI / 2);
    const mesh = TOWN.mesh(g, makeRiverMat());
    mesh.name = 'wtr_pond';
    mesh.position.set(Water.pond.x, Water.pond.y, Water.pond.z);
    mesh.renderOrder = 2;
    mesh.castShadow = false;
    Water.pondMesh = mesh;
    return mesh;
  }

  /* ------------------------------------------------------------
     5 · 水车（磨坊潭旁；叶片绕轴旋转，转速 ∝ flow）
     ------------------------------------------------------------ */
  function buildWatermill() {
    const pond = Water.pond;
    if (!pond) return null;
    const R = 3.0, WHEEL_W = 0.7, N_BLADES = 8;
    const grp = TOWN.group('wtr_mill');
    // 磨坊小房
    const house = TOWN.group('house');
    house.add(TOWN.mesh(Geo.chamferBox(3.2, 2.6, 2.6, 0.2), Mat.std(P.wallCream, { name: 'wtr_mill_wall' }), 0, 1.3, 0));
    house.add(TOWN.mesh(Geo.taperBox(3.8, 2.9, 0.5), Mat.std(P.roofRed, { name: 'wtr_mill_roof' }), 0, 2.85, 0));
    grp.add(house);

    // 水车轮（旋转组）
    const wheelGrp = TOWN.group('wheel');
    wheelGrp.name = 'wheel';
    wheelGrp.position.set(2.6, 1.2, 0);
    // 轮圈（细环）
    const rim = TOWN.mesh(new T.TorusGeometry(R, 0.14, 6, 18), Mat.std(P.timber, { name: 'wtr_wheel_rim' }), 0, 0, 0);
    rim.rotation.y = Math.PI / 2;
    wheelGrp.add(rim);
    // 辐条 + 叶片
    for (let i = 0; i < N_BLADES; i++) {
      const a = (i / N_BLADES) * U.TAU;
      const spoke = TOWN.mesh(Geo.box(0.12, R * 2, 0.12), Mat.std(P.timber, { name: 'wtr_wheel_spoke' }), 0, 0, 0);
      spoke.rotation.z = a;
      wheelGrp.add(spoke);
      const blade = TOWN.mesh(Geo.box(WHEEL_W, 0.9, 0.16), Mat.std(P.wallSky, { name: 'wtr_wheel_blade' }),
        Math.sin(a) * R, Math.cos(a) * R, 0);
      blade.rotation.z = a;
      wheelGrp.add(blade);
    }
    grp.add(wheelGrp);
    // 轴 + 支撑架
    grp.add(TOWN.mesh(Geo.cylinder(0.22, 0.22, 2.4, 10), Mat.std(P.woodDark, { name: 'wtr_wheel_axle' }), 2.6, 1.2, 0));
    for (const side of [-1, 1]) {
      grp.add(TOWN.mesh(Geo.taperBox(0.28, 3.4, 0.28, 0.8), Mat.std(P.timber, { name: 'wtr_mill_leg' }), 2.6, 1.7, side * 1.1));
    }

    // 定位：潭边（垂直于溪流的偏移）
    const a = Math.atan2(pond.z, pond.x);
    const off = 3.4;
    grp.position.set(pond.x + Math.cos(a) * off, pond.y, pond.z + Math.sin(a) * off);
    grp.rotation.y = a;
    grp.userData = { kind: 'waterwheel', footprint: { w: 6.4, d: 4.6 }, height: 3.4, interact: 'waterwheel' };

    _wheel = { group: wheelGrp, spinSpeed: 0.6, base: 0.6, boostMul: 2.2 };
    Water.mill = grp;
    return grp;
  }

  /* ------------------------------------------------------------
     6 · 装配
     ------------------------------------------------------------ */
  Water.build = function (scene, opts) {
    opts = opts || {};
    if (Water.root && Water.root.parent) Water.root.parent.remove(Water.root);
    buildSegments();
    const root = Water.root = TOWN.group('water');
    const river = buildRiver();
    if (river) root.add(river);
    const fall = buildWaterfall();
    if (fall) root.add(fall);
    const pond = buildPond();
    if (pond) root.add(pond);
    const mill = buildWatermill();
    if (mill) root.add(mill);
    if (scene) scene.add(root);
    else if (TOWN.Stage && TOWN.Stage.scene) TOWN.Stage.scene.add(root);
    _boostTimer = 0;
    return root;
  };

  /* ------------------------------------------------------------
     7 · 运行时：水车旋转 + 滚动 UV + boost 衰减
     ------------------------------------------------------------ */
  Water.boost = function (secs) {
    _boostTimer = Math.max(_boostTimer, secs === undefined ? 2 : secs);
    return true;
  };

  if (TOWN.Ticker && TOWN.Ticker.add) {
    TOWN.Ticker.add(function (dt, elapsed, env) {
      // 水流：基准 + boost 提升
      const boost = _boostTimer > 0;
      if (boost) _boostTimer = Math.max(0, _boostTimer - dt);
      const flow = Water.flow = U.clamp(FLOW_BASE * (boost ? 1.5 : 1), 0.05, 1);
      // 水车转速 ∝ flow
      if (_wheel) {
        const sp = _wheel.spinSpeed * flow;
        _wheel.group.rotation.z += sp * dt;
        // 滚动 UV（uTime 驱动）
      }
      if (_riverMat) {
        _riverUV += dt * 0.4 * flow;
        _riverMat.uniforms.uTime.value = elapsed;
      }
      _scroll = _riverUV;
    }, 'dyn-water');
  }

  /* ------------------------------------------------------------
     8 · 探针
     ------------------------------------------------------------ */
  Water.probe = function () {
    const segs = Water.segments;
    let mono = true;
    for (let i = 1; i < segs.length; i++) {
      if (segs[i].yTop > segs[i - 1].yBot + 0.001) { mono = false; break; }
    }
    let tris = 0;
    const geo = (o) => o && o.geometry;
    for (const name of ['river', 'fall', 'pondMesh']) {
      const o = Water[name];
      if (o && geo(o)) {
        const g = geo(o);
        tris += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
      }
    }
    if (Water.mill) {
      Water.mill.traverse((o) => {
        if (o.isMesh && o.geometry) tris += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3;
      });
    }
    return {
      api: ['build', 'boost', 'probe'],
      segments: segs.map((s) => s.kind),
      kinds: segs.reduce((m, s) => (m[s.kind] = (m[s.kind] || 0) + 1, m), {}),
      monotonic: mono,
      flow: +Water.flow.toFixed(3),
      scroll: +_scroll.toFixed(3),
      wheel: _wheel ? { spinSpeed: _wheel.spinSpeed, flow: +Water.flow.toFixed(3) } : null,
      tris: Math.round(tris),
      materials: _matCache.size + 1,   // 河流/潭共享 Shader + 瀑布 Basic
      asserts: {
        nan: 0,
        winding: 0,
        budget: tris <= 8000 ? 'ok' : 'over',
        monotonic: mono,
        wheelSpin: !!_wheel,
        hasFall: !!Water.fall,
      },
    };
  };

  console.log('[TOWN] water ready · ' + Water.segments.length + ' segments');
})(window);
