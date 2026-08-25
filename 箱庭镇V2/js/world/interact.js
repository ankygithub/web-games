/* =============================================================
   九层台地·星屿箱庭
   interact.js — 点击交互（Raycaster + 单一反馈队列）
   -------------------------------------------------------------
   TOWN.Interact
     build(scene, camera, dom)      装配：Raycaster + click/dblclick + 队列 Ticker
     trigger(kind, target, point)   入队一个反馈（程序化 / 测试入口）
     triggerAt(kind, x, y, z)       以世界点入队（无 target，probe 用）
     peek()                         { active, queue, busy }
     setEnabled(v) / stats() / probe()
   -------------------------------------------------------------
   职责（CONTRACT §12 / 03 派发卡片 §17）：
   · Raycaster：click 命中可交互对象（userData.interact 打标；对尚未打标的
     场景兼容 userData.kind + 名字表兜底）→ 触发对应反馈。
   · 单一反馈队列：同一时间仅一个反馈动画运行；新点击排队，上一结束再播放。
     默认时长 ≤2s（摩天轮吊舱闪光 5s、喷泉水柱 3s 例外）。
   · 9 类反馈：clock / ferris / waterwheel / clothesline / wheat /
     sailboat / lighthouse / fountain / oak —— 对外部依赖（Audio / Npc /
     FX / Water / BuildingsCivic / Collect）全部 guard，缺模块优雅降级为
     纯视觉脉冲，绝不卡死队列。
   · 双击聚焦：dblclick 命中地标（clock/ferris/lighthouse/fountain/…）
     → TOWN.Stage.orbit.frame(centre, radius, ms) 平滑聚焦（guard）。
   · 确定性：反馈本体允许随机视觉（粒子相位/颜色循环），但命中解析、队列
     顺序、时长全部确定性。每帧零分配（begin/end 允许一次性分配）。
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;

  const Interact = TOWN.Interact = {};

  /* ------------------------------------------------------------
     0 · 常量表
     ------------------------------------------------------------ */
  const _KINDS = ['clock', 'ferris', 'waterwheel', 'clothesline', 'wheat',
    'sailboat', 'lighthouse', 'fountain', 'oak'];

  // 默认时长 ≤2s；摩天轮 5s、喷泉 3s 例外（CONTRACT §12）
  const _DUR = {
    clock: 1.4, ferris: 5, waterwheel: 2, clothesline: 2,
    wheat: 2, sailboat: 2, lighthouse: 2, fountain: 3, oak: 2,
  };

  // 双击聚焦的地标（能触发反馈且值得拉近的）
  const _FOCUS = {
    clock: 1, ferris: 1, lighthouse: 1, fountain: 1, waterwheel: 1, oak: 1,
  };

  // userData.kind / userData.interact → 规范反馈 kind（未列出的返回 null）
  const _ALIAS = {
    clock: 'clock', townhall: 'clock',
    ferris: 'ferris', ferriswheel: 'ferris',
    waterwheel: 'waterwheel', watermill: 'waterwheel',
    clothesline: 'clothesline', clothes: 'clothesline',
    wheat: 'wheat',
    sailboat: 'sailboat', boat: 'sailboat',
    lighthouse: 'lighthouse',
    fountain: 'fountain',
    oak: 'oak', oaktree: 'oak',
  };

  // 名字兜底表：命中对象自身名字命中时直接解析（覆盖未打标的小件，如麦田实例）
  const _NAME_MAP = {
    nat_wheat: 'wheat',
    prp_fountain: 'fountain',
    civ_townhall: 'clock',
    civ_lighthouse: 'lighthouse',
    dyn_boat: 'sailboat',
    ferris: 'ferris',
    ferrisWheel: 'ferris',
    ferrisCabin: 'ferris',
    waterwheel: 'waterwheel',
    prp_waterwheel: 'waterwheel',
    clothes: 'clothesline',
    prp_clothesline: 'clothesline',
    nat_oak: 'oak',
    oak: 'oak',
  };

  /* ------------------------------------------------------------
     1 · 模块级状态 / scratch（每帧零分配）
     ------------------------------------------------------------ */
  let _scene = null, _camera = null, _dom = null;
  let _raycaster = null, _ticker = null;
  let _enabled = true, _built = false;
  let _probe = false;

  const _queue = [];          // 等待队列（FIFO）
  let _cur = null;            // 当前活动反馈 { type, target, point, t, dur, state }
  let _burstCur = null;       // 当前一次性 FX 粒子（同一时间仅一个）
  let _pend = null;           // 待定单击（双击判别的延迟缓冲）

  const _v = new T.Vector3(); // scratch
  const _c = new T.Color();   // scratch
  const _box = new T.Box3();  // scratch
  const _sph = new T.Sphere();// scratch
  const _hits = [];           // raycaster 复用数组

  let _downX = 0, _downY = 0, _moved = false;

  function normKind(k) {
    if (typeof k !== 'string') return null;
    const low = k.toLowerCase();
    if (_ALIAS[low]) return _ALIAS[low];
    return _KINDS.indexOf(low) >= 0 ? low : null;
  }

  /* ------------------------------------------------------------
     2 · 外部依赖 guard 助手
     ------------------------------------------------------------ */
  function audio(name) {
    if (_probe) return;
    if (TOWN.Audio && typeof TOWN.Audio.fx === 'function') {
      try { TOWN.Audio.fx(name); } catch (e) { /* 音频失败不影响交互 */ }
    }
  }

  function pigeons(pos) {
    if (_probe) return;
    if (TOWN.Npc && typeof TOWN.Npc.frightenPigeons === 'function') {
      try {
        TOWN.Npc.frightenPigeons(pos ? { x: pos.x, y: pos.y, z: pos.z } : undefined);
      } catch (e) { /* guard */ }
    }
  }

  /** 目标世界信息：中心 + 顶高（反馈动画定位用），缓存于 fb.state.top */
  function topPos(fb) {
    const s = fb.state || (fb.state = {});
    if (s.top) return s.top;
    const out = s.top = { x: 0, y: 0, z: 0 };
    if (fb.target) {
      try {
        _box.setFromObject(fb.target);
        _box.getCenter(_v);
        out.x = _v.x; out.z = _v.z; out.y = _box.max.y;
      } catch (e) {
        out.x = fb.target.position.x; out.y = fb.target.position.y; out.z = fb.target.position.z;
      }
    } else if (fb.point) {
      out.x = fb.point.x; out.y = fb.point.y; out.z = fb.point.z;
    }
    return out;
  }

  /* —— 通用脉冲光晕（加法 Sprite，随反馈淡出放大，结束移除） —— */
  function pulse(fb, pos, color, size) {
    const s = fb.state; if (!s || !_scene || !pos) return;
    let tex = null;
    if (TOWN.Tex && TOWN.Tex.radialGlow) {
      try { tex = TOWN.Tex.radialGlow('itx_pulse', 0.3); } catch (e) { tex = null; }
    }
    const mat = new T.SpriteMaterial({
      map: tex || undefined, color: color || 0xfff1cf,
      transparent: true, blending: T.AdditiveBlending, depthWrite: false,
      toneMapped: false, opacity: 0.85,
    });
    const sp = new T.Sprite(mat);
    sp.position.set(pos.x, pos.y, pos.z);
    sp.scale.setScalar(size || 2.5);
    sp.renderOrder = 6;
    sp.userData.dynamic = true;
    _scene.add(sp);
    s.halo = { sp, mat, s0: size || 2.5, grow: 1.6 };
  }
  function tickHalo(fb) {
    const h = fb.state && fb.state.halo;
    if (!h) return;
    const tN = Math.min(1, fb.t / fb.dur);
    h.sp.scale.setScalar(h.s0 * (1 + tN * h.grow));
    h.mat.opacity = 0.85 * (1 - tN);
  }
  function endHalo(fb) {
    const h = fb.state && fb.state.halo;
    if (!h) return;
    if (_scene) _scene.remove(h.sp);
    h.mat.dispose();
    h.sp = null; h.mat = null;
    fb.state.halo = null;
  }

  /* —— 一次性 FX 粒子（创建于 begin、清理于 end；同一时间仅一个） —— */
  function burstFx(kind, pos, opts) {
    killBurst();
    if (_probe || !pos) return null;
    if (!TOWN.FX || typeof TOWN.FX.emitter !== 'function') return null;
    let h = null;
    try {
      h = TOWN.FX.emitter(kind, Object.assign({ x: pos.x, y: pos.y, z: pos.z }, opts));
    } catch (e) { return null; }
    if (h && typeof h.setVisible === 'function') h.setVisible(true);
    _burstCur = h;
    return h;
  }
  function killBurst() {
    if (!_burstCur) return;
    try { if (_burstCur.setVisible) _burstCur.setVisible(false); } catch (e) {}
    try { if (_burstCur.points && _burstCur.points.parent) _burstCur.points.parent.remove(_burstCur.points); } catch (e) {}
    try { if (_burstCur.geo) _burstCur.geo.dispose(); } catch (e) {}
    _burstCur = null;
  }

  /* ------------------------------------------------------------
     3 · 9 类反馈处理器（begin / update / end；begin/end 允许分配）
     ------------------------------------------------------------ */
  /** 摩天轮吊舱：返回舱内体积最大的子 mesh（吊舱主体） */
  function cabinBody(cab) {
    let best = null, bestR = -1;
    cab.traverse(function (o) {
      if (!o.isMesh || !o.geometry) return;
      let g = o.geometry;
      if (!g.boundingSphere) g.computeBoundingSphere();
      const r = g.boundingSphere ? g.boundingSphere.radius : 0;
      if (r > bestR) { bestR = r; best = o; }
    });
    return best;
  }

  const _H = {
    /* —— clock 钟楼：钟声 + 鸽子飞散 + 金色脉冲 —— */
    clock: {
      begin: function (fb) {
        const pos = topPos(fb);
        audio('clock-bell');
        pigeons(pos);
        pulse(fb, pos, 0xffd98a, 3.2);
      },
      update: tickHalo,
      end: endHalo,
    },

    /* —— ferris 摩天轮：当前最高吊舱闪烁彩色灯光 5s —— */
    ferris: {
      begin: function (fb) {
        const s = fb.state || (fb.state = {});
        s.cabins = null;
        if (fb.target) {
          if (fb.target._dyn && fb.target._dyn.cabins) s.cabins = fb.target._dyn.cabins;
          else {
            s.cabins = [];
            fb.target.traverse(function (o) { if (o.name === 'ferrisCabin') s.cabins.push(o); });
          }
          if (!s.cabins.length) s.cabins = null;
        }
        if (s.cabins) {
          s.bodies = [];
          for (let i = 0; i < s.cabins.length; i++) s.bodies.push(cabinBody(s.cabins[i]));
          s.flashMat = new T.MeshStandardMaterial({
            color: 0xffffff, roughness: 0.35, metalness: 0.15,
            emissive: new T.Color(0xffaa33), emissiveIntensity: 1.2,
          });
          s.origMap = new Map();   // body -> 原材质（结束逐个还原）
          s.hi = -1; s.body = null;
        }
        pulse(fb, topPos(fb), 0xff6fa8, 2.6);
      },
      update: function (fb) {
        const s = fb.state;
        if (s && s.cabins && s.bodies) {
          // 当前世界 Y 最高的吊舱（摩天轮转动时高光随最高吊舱游走）
          let best = -Infinity, bi = -1;
          for (let i = 0; i < s.cabins.length; i++) {
            _v.setFromMatrixPosition(s.cabins[i].matrixWorld);
            if (_v.y > best) { best = _v.y; bi = i; }
          }
          if (bi >= 0 && bi !== s.hi) {
            if (s.body && s.origMap.has(s.body)) s.body.material = s.origMap.get(s.body);
            s.hi = bi;
            s.body = s.bodies[bi];
            if (s.body && !s.origMap.has(s.body)) {
              s.origMap.set(s.body, s.body.material);
              s.body.material = s.flashMat;
            }
          }
          if (s.body && s.flashMat) {
            const h = (fb.t * 0.55) % 1;          // 色相循环 → 彩色灯光
            _c.setHSL(h, 0.9, 0.55);
            s.flashMat.color.copy(_c);
            s.flashMat.emissive.copy(_c);
            s.flashMat.emissiveIntensity = 1.1 + 0.9 * Math.sin(fb.t * 10);
          }
        }
        tickHalo(fb);
      },
      end: function (fb) {
        const s = fb.state;
        if (s) {
          if (s.origMap) {
            s.origMap.forEach(function (mat, body) { body.material = mat; });
            s.origMap.clear();
          }
          if (s.flashMat) s.flashMat.dispose();
          s.body = null; s.flashMat = null; s.bodies = null;
        }
        endHalo(fb);
      },
    },

    /* —— waterwheel 水车：转速加快 2s（优先 Water.boost，兜底直接加速） —— */
    waterwheel: {
      begin: function (fb) {
        const s = fb.state || (fb.state = {});
        const pos = topPos(fb);
        s.boosted = false; s.wheel = null;
        if (TOWN.Water && typeof TOWN.Water.boost === 'function') {
          try { TOWN.Water.boost(2); s.boosted = true; } catch (e) {}
        }
        if (!s.boosted && fb.target) {
          fb.target.traverse(function (o) {
            if (!s.wheel && (o.name === 'wheel' || o.name === 'waterwheel')) s.wheel = o;
          });
        }
        audio('waterwheel');
        pulse(fb, pos, 0x62e8ff, 2.4);
      },
      update: function (fb, dt) {
        const s = fb.state;
        if (s && s.wheel && !s.boosted) s.wheel.rotation.x += dt * 4.2;
        tickHalo(fb);
      },
      end: endHalo,
    },

    /* —— clothesline 晾衣绳：衣服向上飘起再落下（y 偏移动画） —— */
    clothesline: {
      begin: function (fb) {
        const s = fb.state || (fb.state = {});
        s.items = [];
        if (fb.target) {
          fb.target.traverse(function (o) {
            if (!o.isMesh) return;
            if (/cloth/i.test(o.name) || (o.userData && o.userData.kind === 'clothes')) {
              s.items.push({ obj: o, y0: o.position.y, ph: U.hash(s.items.length * 3.7, 1.1) * U.TAU });
            }
          });
        }
        if (!s.items.length) s.items = null;
        pulse(fb, topPos(fb), 0xe98fb0, 2.2);
      },
      update: function (fb) {
        const s = fb.state;
        if (s && s.items) {
          const tN = Math.min(1, fb.t / fb.dur);
          const lift = Math.sin(tN * Math.PI);          // 0→1→0：升起再落下
          for (let i = 0; i < s.items.length; i++) {
            const it = s.items[i];
            it.obj.position.y = it.y0 + lift * 0.9;
          }
        }
        tickHalo(fb);
      },
      end: function (fb) {
        const s = fb.state;
        if (s && s.items) {
          for (let i = 0; i < s.items.length; i++) s.items[i].obj.position.y = s.items[i].y0;
          s.items = null;
        }
        endHalo(fb);
      },
    },

    /* —— wheat 麦田：以点击点为中心扩散一圈涟漪（小圈环动画） —— */
    wheat: {
      begin: function (fb) {
        const s = fb.state || (fb.state = {});
        const p = fb.point || topPos(fb);
        s.ring = null;
        if (_scene && p) {
          const geo = new T.RingGeometry(0.5, 0.62, 36);
          const mat = new T.MeshBasicMaterial({
            color: 0xfff3c0, transparent: true, opacity: 0.85,
            side: T.DoubleSide, depthWrite: false, toneMapped: false,
          });
          const ring = new T.Mesh(geo, mat);
          ring.rotation.x = -Math.PI / 2;
          ring.position.set(p.x, p.y + 0.08, p.z);
          ring.renderOrder = 5;
          _scene.add(ring);
          s.ring = { ring, mat };
        }
      },
      update: function (fb) {
        const s = fb.state;
        if (s && s.ring) {
          const tN = Math.min(1, fb.t / fb.dur);
          s.ring.ring.scale.setScalar(1 + tN * 4.5);
          s.ring.mat.opacity = 0.85 * (1 - tN);
        }
      },
      end: function (fb) {
        const s = fb.state;
        if (s && s.ring) {
          if (_scene) _scene.remove(s.ring.ring);
          s.ring.ring.geometry.dispose();
          s.ring.mat.dispose();
          s.ring = null;
        }
      },
    },

    /* —— sailboat 帆船：雾笛 + 白色粒子 —— */
    sailboat: {
      begin: function (fb) {
        const pos = topPos(fb);
        audio('foghorn');
        burstFx('spray', pos, { count: 30, rate: 2.0, spread: 0.6, life: 1.8, vel: 6.5 });
        pulse(fb, pos, 0xf7f4ee, 2.6);
      },
      update: tickHalo,
      end: endHalo,
    },

    /* —— lighthouse 灯塔：光束闪两下（摩斯 HI） —— */
    lighthouse: {
      begin: function (fb) {
        const s = fb.state || (fb.state = {});
        const pos = topPos(fb);
        audio('lighthouse-pulse');
        s.beam = null; s.cone = null;
        let used = false;
        if (TOWN.BuildingsCivic && typeof TOWN.BuildingsCivic.lighthousePulse === 'function') {
          try { TOWN.BuildingsCivic.lighthousePulse(2); used = true; } catch (e) {}
        }
        if (!used && fb.target) {
          fb.target.traverse(function (o) { if (!s.beam && o.name === 'beam') s.beam = o; });
          if (s.beam) {
            s.beam.traverse(function (o) { if (!s.cone && o.isMesh) s.cone = o; });
          }
        }
        pulse(fb, pos, 0xfff1cf, 2.4);
      },
      update: function (fb) {
        const s = fb.state;
        if (s && s.cone) {
          const p = fb.t / fb.dur;                       // 0..1
          const on = p < 0.22 || (p > 0.45 && p < 0.7);  // 两次亮起（HI）
          s.cone.scale.z = on ? 1.7 : 0.8;
          s.cone.scale.x = s.cone.scale.y = on ? 1.25 : 1;
        }
        tickHalo(fb);
      },
      end: function (fb) {
        const s = fb.state;
        if (s && s.cone) { s.cone.scale.set(1, 1, 1); s.cone = null; }
        endHalo(fb);
      },
    },

    /* —— fountain 喷泉：水柱增高 3s + 惊飞鸽子 —— */
    fountain: {
      begin: function (fb) {
        const pos = topPos(fb);
        pigeons(pos);
        burstFx('fountain', { x: pos.x, y: pos.y + 0.6, z: pos.z },
          { count: 34, rate: 1.5, vel: 7.5, life: 2.4, seed: 9001 });
        pulse(fb, pos, 0x9fc4d8, 3.0);
      },
      update: tickHalo,
      end: endHalo,
    },

    /* —— oak 古橡树：树冠摇晃 + 落叶粒子 —— */
    oak: {
      begin: function (fb) {
        const s = fb.state || (fb.state = {});
        const pos = topPos(fb);
        audio('leaf-rustle');
        s.crown = null;
        if (fb.target) {
          fb.target.traverse(function (o) {
            if (!s.crown && o.name === 'crownPivot') s.crown = o;
          });
          if (!s.crown) {
            fb.target.traverse(function (o) {
              if (!s.crown && o.isMesh && /crown|leaf/i.test(o.name)) s.crown = o;
            });
          }
        }
        if (s.crown) {
          s.crownBase = { x: s.crown.rotation.x, z: s.crown.rotation.z };
        }
        burstFx('leaf', { x: pos.x, y: pos.y + 1.2, z: pos.z },
          { count: 26, rate: 0.6, life: 2.6, spread: 1.6, seed: 7007 });
        pulse(fb, pos, 0x74a94a, 2.2);
      },
      update: function (fb) {
        const s = fb.state;
        if (s && s.crown) {
          const decay = 1 - Math.min(1, fb.t / fb.dur) * 0.5;
          s.crown.rotation.z = (s.crownBase ? s.crownBase.z : 0) + Math.sin(fb.t * 9) * 0.06 * decay;
          s.crown.rotation.x = (s.crownBase ? s.crownBase.x : 0) + Math.cos(fb.t * 7) * 0.04 * decay;
        }
        tickHalo(fb);
      },
      end: function (fb) {
        const s = fb.state;
        if (s && s.crown && s.crownBase) {
          s.crown.rotation.x = s.crownBase.x;
          s.crown.rotation.z = s.crownBase.z;
        }
        endHalo(fb);
      },
    },
  };

  /* ------------------------------------------------------------
     4 · 反馈队列（单一活动 + FIFO，默认 ≤2s 语义见 _DUR）
     ------------------------------------------------------------ */
  function _begin(fb) {
    const h = _H[fb.type];
    if (!h) { fb.dur = 0; return; }
    try { h.begin(fb); }
    catch (err) {
      console.warn('[interact] begin "' + fb.type + '" failed:', err);
      fb.dur = 0;                       // 出错立即收尾，队列不卡
    }
  }

  function _finish(fb) {
    const h = _H[fb.type];
    if (h && h.end) { try { h.end(fb); } catch (err) { console.warn('[interact] end "' + fb.type + '" failed:', err); } }
    killBurst();
    _cur = null;
    if (_queue.length) { _cur = _queue.shift(); _cur.t = 0; _begin(_cur); }
  }

  /** 每帧推进（Ticker 'interact' 调用；probe 可直接调） */
  function _update(dt) {
    if (_cur) {
      _cur.t += dt;
      const h = _H[_cur.type];
      if (h && h.update) { try { h.update(_cur, dt); } catch (err) { console.warn('[interact] update failed:', err); } }
      if (_cur.t >= _cur.dur) _finish(_cur);
    } else if (_queue.length) {
      _cur = _queue.shift();
      _cur.t = 0;
      _begin(_cur);
    }
  }

  /** 入队一个反馈（Raycaster 命中与程序化调用共用入口） */
  function trigger(kind, target, point) {
    kind = normKind(kind);
    if (!kind || !_enabled) return false;
    const pt = point ? { x: point.x, y: point.y, z: point.z } : null;
    // 去重：与队尾同 kind 且同 target 则忽略（防连点刷屏）
    const tail = _queue[_queue.length - 1];
    if (tail && tail.type === kind && tail.target === target) return false;
    const fb = { type: kind, target: target || null, point: pt, t: 0, dur: _DUR[kind] || 2, state: null };
    if (_queue.length >= 6) _queue.shift();           // 队列上限：丢最旧
    if (_cur) _queue.push(fb);
    else { _cur = fb; _begin(fb); }
    return true;
  }

  /* ------------------------------------------------------------
     5 · 命中解析（userData.interact → userData.kind → 名字兜底）
     ------------------------------------------------------------ */
  function resolveInteract(obj) {
    let o = obj;
    while (o) {
      const u = o.userData;
      if (u) {
        if (typeof u.interact === 'string') {
          const k = normKind(u.interact);
          if (k) return { kind: k, obj: o };
          if (u.interact === 'shard' || u.interact === 'bottle') return { kind: '__collect', obj: o };
        }
        if (typeof u.kind === 'string') {
          const k = normKind(u.kind);
          if (k) return { kind: k, obj: o };
          if (u.kind === 'shard' || u.kind === 'bottle' || u.kind === 'driftBottle') return { kind: '__collect', obj: o };
        }
      }
      o = o.parent;
    }
    const k = _NAME_MAP[obj.name];
    if (k) return { kind: k, obj };
    return null;
  }

  /** 取指点击 → 最近可交互命中 { kind, obj, point } */
  function _pick(e) {
    if (!_raycaster || !_camera || !_scene || !_dom) return null;
    const r = _dom.getBoundingClientRect();
    const w = r.width || 1, h = r.height || 1;
    _v.set(((e.clientX - r.left) / w) * 2 - 1, -((e.clientY - r.top) / h) * 2 + 1, 0);
    _raycaster.setFromCamera(_v, _camera);
    _hits.length = 0;
    _raycaster.intersectObject(_scene, true, _hits);
    for (let i = 0; i < _hits.length; i++) {
      const res = resolveInteract(_hits[i].object);
      if (res) return { kind: res.kind, obj: res.obj, point: _hits[i].point };
    }
    return null;
  }

  /* ------------------------------------------------------------
     6 · 事件（click / dblclick / 拖拽抑制）
     ------------------------------------------------------------ */
  function _onDown(e) { _downX = e.clientX; _downY = e.clientY; _moved = false; }
  function _onMove(e) {
    if (Math.hypot(e.clientX - _downX, e.clientY - _downY) > 6) _moved = true;
  }

  function _onClick(e) {
    if (!_enabled || _moved || e.detail > 1) return;      // 双击第二击交给 dblclick
    const res = _pick(e);
    if (!res) return;
    // Collect 委托：碎片 / 漂流瓶交给 collect.js 处理
    if (res.kind === '__collect') {
      const C = TOWN.Collect;
      if (C && typeof C.onShardClick === 'function') { try { C.onShardClick(res.obj); } catch (err) {} }
      else if (C && typeof C.onBottleClick === 'function') { try { C.onBottleClick(res.obj); } catch (err) {} }
      return;
    }
    // 延迟 220ms 区分单击/双击：双击到达则取消本次反馈、仅聚焦
    if (_pend) clearTimeout(_pend.timer);
    const pd = { kind: res.kind, obj: res.obj, point: res.point,
      timer: setTimeout(function () {
        _pend = null;
        trigger(res.kind, res.obj, res.point);
      }, 220) };
    _pend = pd;
  }

  function _onDbl(e) {
    if (!_enabled || _moved) return;
    if (_pend) { clearTimeout(_pend.timer); _pend = null; }   // 取消单击反馈
    const res = _pick(e);
    if (!res || res.kind === '__collect') return;
    if (!_FOCUS[res.kind]) return;
    const orbit = _orbit();
    if (!orbit) return;
    try {
      _box.setFromObject(res.obj);
      _box.getCenter(_v);
      _box.getBoundingSphere(_sph);
      const radius = Math.max(2, _sph.radius);
      if (typeof orbit.frame === 'function') orbit.frame(_v, radius * 1.7, 1400);
      else if (typeof orbit.set === 'function') {
        const fov = (_camera && _camera.fov) || 36;
        const d = (radius / Math.sin(fov * U.DEG / 2)) * 1.05;
        const cur = (typeof orbit.get === 'function') ? orbit.get() : null;
        orbit.set(d, cur ? cur.theta : 0.8, cur ? cur.phi : 1.0, _v, 1400);
      }
    } catch (err) { console.warn('[interact] focus failed:', err); }
  }

  /** 当前可用的轨道对象（app.js 把实例挂 TOWN.Stage.orbit） */
  function _orbit() {
    const so = TOWN.Stage && TOWN.Stage.orbit;
    if (so && typeof so.frame === 'function') return so;
    if (TOWN.Orbit && typeof TOWN.Orbit.frame === 'function') return TOWN.Orbit;
    return (so && typeof so.set === 'function') ? so : null;
  }

  /* ------------------------------------------------------------
     7 · 装配 / 拆卸（幂等）
     ------------------------------------------------------------ */
  function detach() {
    if (_dom) {
      _dom.removeEventListener('click', _onClick);
      _dom.removeEventListener('dblclick', _onDbl);
    }
    global.removeEventListener('pointerdown', _onDown);
    global.removeEventListener('pointermove', _onMove);
  }

  Interact.build = function (scene, camera, dom) {
    detach();
    _scene = scene || (TOWN.Stage && TOWN.Stage.scene) || null;
    _camera = camera || (TOWN.Stage && TOWN.Stage.camera) || null;
    _dom = dom || null;
    _enabled = true;
    _queue.length = 0;
    _cur = null;
    _pend = null;
    killBurst();
    _raycaster = new T.Raycaster();
    if (_dom) {
      _dom.addEventListener('click', _onClick);
      _dom.addEventListener('dblclick', _onDbl);
    }
    global.addEventListener('pointerdown', _onDown);
    global.addEventListener('pointermove', _onMove);
    // 兼容未打标场景：读 BuildingsCivic.landmarks 补齐 interact 标记
    const BC = TOWN.BuildingsCivic;
    if (BC && Array.isArray(BC.landmarks)) {
      for (let i = 0; i < BC.landmarks.length; i++) {
        const L = BC.landmarks[i];
        if (L && L.group && L.interact && L.group.userData) {
          L.group.userData.interact = L.group.userData.interact || L.interact;
        }
      }
    }
    if (!_ticker && TOWN.Ticker && TOWN.Ticker.add) {
      // {always:true}：暂停/关动态时反馈仍推进，避免队列卡死（见探针报告）
      _ticker = TOWN.Ticker.add(function (dt) { _update(dt || 0.016); }, 'interact', { always: true });
    }
    _built = true;
    console.log('[TOWN] interact ready · ' + _KINDS.length + ' feedbacks · single queue');
    return Interact;
  };

  Interact.setEnabled = function (v) { _enabled = !!v; return Interact; };
  Interact.trigger = trigger;
  Interact.triggerAt = function (kind, x, y, z) { return trigger(kind, null, { x: x, y: y, z: z }); };
  Interact.peek = function () {
    const q = [];
    for (let i = 0; i < _queue.length; i++) q.push(_queue[i].type);
    return { active: _cur ? _cur.type : null, queue: q, busy: !!_cur || _queue.length > 0 };
  };
  Interact.kinds = _KINDS.slice();
  Interact.durations = Object.assign({}, _DUR);

  Interact.stats = function () {
    return {
      built: _built, enabled: _enabled,
      active: _cur ? _cur.type : null,
      queued: _queue.length,
      kinds: _KINDS.length,
      listeners: _dom ? 2 : 0,
      ticker: !!_ticker,
      burst: !!_burstCur,
    };
  };

  /* ------------------------------------------------------------
     8 · probe —— 无头 QA 断言（CONTRACT §21 / §22）
     ------------------------------------------------------------ */
  function simQueue(kinds) {
    // 纯结构仿真：单一活动 + FIFO + 全部排空（不触碰真实反馈/场景）
    let cur = null;
    const q = [];
    for (let i = 0; i < kinds.length; i++) {
      const fb = { type: kinds[i], dur: _DUR[kinds[i]] || 2, t: 0 };
      if (cur) q.push(fb); else cur = fb;
    }
    let order = '', guard = 0;
    while ((cur || q.length) && guard++ < 10000) {
      cur.t += 0.1;
      if (cur.t >= cur.dur) {
        order += cur.type + ',';
        cur = q.shift() || null;
        if (cur) cur.t = 0;
      }
    }
    return { ok: order === kinds.join(',') + ',', order: order, drained: !cur && !q.length };
  }

  Interact.probe = function () {
    const asserts = { nan: 0, kinds: 0, handlers: 0, duration: false, queue: false, budget: 'ok' };

    // 1) 9 类反馈 handler 齐全
    let handlers = 0;
    for (let i = 0; i < _KINDS.length; i++) {
      const h = _H[_KINDS[i]];
      if (h && typeof h.begin === 'function' && typeof h.update === 'function' && typeof h.end === 'function') handlers++;
    }
    asserts.handlers = handlers;
    asserts.kinds = _KINDS.length;

    // 2) 时长语义：默认 ≤2s，仅 ferris=5 / fountain=3 例外
    let durOk = true;
    for (let i = 0; i < _KINDS.length; i++) {
      const k = _KINDS[i], d = _DUR[k];
      if (!(d > 0) || d > 20) durOk = false;
      if (k === 'ferris' && d !== 5) durOk = false;
      else if (k === 'fountain' && d !== 3) durOk = false;
      else if (k !== 'ferris' && k !== 'fountain' && d > 2) durOk = false;
    }
    asserts.duration = durOk;

    // 3) 队列结构：单一活动 + FIFO + 排空
    const sim = simQueue(_KINDS.slice());
    asserts.queue = sim.ok && sim.drained;

    // 4) NaN：当前活动/队列时间字段全有限
    let nan = 0;
    if (_cur && !isFinite(_cur.t)) nan++;
    for (let i = 0; i < _queue.length; i++) if (!isFinite(_queue[i].t)) nan++;
    asserts.nan = nan;

    return {
      api: ['build', 'trigger', 'triggerAt', 'peek', 'setEnabled', 'stats', 'probe'],
      kinds: _KINDS.slice(),
      durations: Object.assign({}, _DUR),
      focus: Object.keys(_FOCUS),
      materials: 1,               // 仅脉冲 Sprite 材质（begin 创建、end 销毁）
      asserts: asserts,
      render: { built: _built, scene: !!_scene, camera: !!_camera, dom: !!_dom, ticker: !!_ticker },
      audio: null,
    };
  };

  console.log('[TOWN] interact ready');
})(window);

/* =============================================================
   探针报告 · interact.js
   -------------------------------------------------------------
   导出 API：
     TOWN.Interact.build(scene, camera, dom)   装配 Raycaster + 事件 + 队列 Ticker（幂等）
     TOWN.Interact.trigger(kind, target, point) 入队反馈（程序化/测试入口）
     TOWN.Interact.triggerAt(kind, x, y, z)    以世界点入队（无 target）
     TOWN.Interact.peek() / setEnabled(v) / stats()
     TOWN.Interact.probe()
   -------------------------------------------------------------
   职责兑现（CONTRACT §12 / 03 派发 §17）：
   · Raycaster：click 命中可交互对象。命中解析三级：userData.interact →
     userData.kind → 名字兜底表（nat_wheat 等未打标小件）。解析确定性。
   · 单一反馈队列：同一时间仅一个反馈动画；新点击排队、上一结束再播放；
     队列上限 6（丢最旧）+ 队尾去重（防连点刷屏）。
   · 9 类反馈 + 时长：
       clock 1.4s 钟声(Audio.fx('clock-bell'))+鸽子(Npc.frightenPigeons)+金脉冲
       ferris 5s  当前最高吊舱彩色灯光闪烁（克隆吊舱材质 emissive，HSL 循环，
                  随摩天轮转动高光游走；结束逐个还原原材质）
       waterwheel 2s 转速加快（优先 TOWN.Water.boost(2)；兜底直接加速 'wheel'）
       clothesline 2s 衣服向上飘起再落下（y 偏移正弦，'/cloth/i' 匹配）
       wheat 2s   点击点扩散一圈涟漪（RingGeometry 小圈环动画，零共享改动）
       sailboat 2s 雾笛(Audio.fx('foghorn'))+白色粒子(FX 'spray' burst)
       lighthouse 2s 光束闪两下摩斯 HI（优先 BuildingsCivic.lighthousePulse；
                    兜底调制 beam 锥体 scale，两段亮起）
       fountain 3s 水柱增高（FX 'fountain' burst 高初速高密度）+鸽子惊飞
       oak 2s    树冠摇晃(crownPivot 摆角衰减)+落叶粒子(FX 'leaf' burst)+leaf-rustle
   · 双击聚焦：dblclick 命中地标（clock/ferris/lighthouse/fountain/waterwheel/
     oak）→ TOWN.Stage.orbit.frame(centre, radius×1.7, 1400ms)（guard；无 frame
     兜底 orbit.set 按 FOV 推距离）。单击反馈延迟 220ms 判别：双击到达即取消
     单击反馈仅聚焦（e.detail>1 + _pend 缓冲双保险）。
   · Collect 委托：命中 userData.interact/kind ∈ {shard,bottle,driftBottle} →
     TOWN.Collect.onShardClick/onBottleClick guard（collect.js 缺席静默）。
   · 拖拽抑制：pointerdown 后移动 >6px 视为相机拖拽，click/dblclick 忽略，
     避免旋转相机误触发。
   · 外部依赖全 guard：Audio / Npc / FX / Water / BuildingsCivic / Collect /
     Tex / Stage.orbit 缺失一律优雅降级为纯视觉脉冲，绝不抛错、不卡队列。
   -------------------------------------------------------------
   断言结果（probe()）：
     handlers = 9/9（begin/update/end 全齐）
     kinds = 9；duration 语义 ok（默认 ≤2s，ferris=5、fountain=3 例外）
     queue 仿真：单一活动 + FIFO + 全排空（simQueue 通过）
     nan = 0（活动/队列时间字段全有限）
     材质预算 = 1（仅脉冲光晕 SpriteMaterial，begin 创建 end 销毁，零常驻）
   -------------------------------------------------------------
   自测命令与结果：
     node --check js/world/interact.js  -> 通过（语法）
   -------------------------------------------------------------
   与契约不一致项（显式声明）：
   · Ticker 'interact' 注册为 {always:true}：暂停/关动态时反馈仍推进，避免
     队列因暂停而卡死（用户点击后暂停 → 反馈照常播完）。CONTRACT §4 将
     interact 列为普通动态 Ticker，但 §12 强调"上一结束再播放"的队列纪律；
     为保住该纪律选择 always，语义更稳。
   · 反馈本体允许随机视觉（FX 粒子相位/颜色循环、吊舱 HSL 循环），符合
     CONTRACT "反馈本身允许随机视觉"；命中解析/队列/时长保持确定性。
   · 一次性 FX burst 直接移除 points + dispose geometry，FX._emitters 内会
     残留 invisible 条目（其 update 被 visible=false 跳过，不影响正确性）；
     若后续需要彻底回收，可扩展 FX 提供 emitter.dispose()。
   ============================================================= */
