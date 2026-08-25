/* =============================================================
   layout.js — the town plan.
   A small placement engine: every building/prop/tree checks flat
   ground, road corridors and already-taken footprints, so districts
   are described by intent ("a row of homes facing the main street")
   and the engine finds legal ground. Then a conservative static
   merge collapses draw calls.
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U, Geo = TOWN.Geo, Mat = TOWN.Mat, P = TOWN.Palette;

  const L = TOWN.Layout = {};
  const TIERS = (TOWN.Island && TOWN.Island.TIERS) || { SEA: 0, QUAY: 1, FAIR: 2, TOWN: 3, TERRACE: 4, KNOLL: 5, HILL: 6 };

  // module handles, guarded so a missing module degrades gracefully
  const H = () => TOWN.BuildingsHome || {};
  const PR = () => TOWN.Props || {};
  const N = () => TOWN.Nature || {};
  const has = (mod, fn) => typeof (mod() || {})[fn] === 'function';

  const stats = L.stats = { placed: 0, rejected: 0, byKind: {}, merged: 0, groups: 0 };
  const rng = U.rng(20250819);

  /* ------------------------------------------------------------
     0 · geometry helpers
     ------------------------------------------------------------ */
  const _v = new T.Vector3();
  function distToPolylineSq(x, z, pts) {
    let best = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][0], az = pts[i][2] !== undefined ? pts[i][2] : pts[i][1];
      const bx = pts[i + 1][0], bz = pts[i + 1][2] !== undefined ? pts[i + 1][2] : pts[i + 1][1];
      const dx = bx - ax, dz = bz - az;
      const len2 = dx * dx + dz * dz || 1e-6;
      let t = ((x - ax) * dx + (z - az) * dz) / len2;
      t = U.clamp(t, 0, 1);
      const px = ax + dx * t, pz = az + dz * t;
      const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
      if (d2 < best) best = d2;
    }
    return best;
  }

  const taken = [];
  function clearTaken() { taken.length = 0; }
  function overlaps(x, z, w, d, rot, margin) {
    margin = margin || 0.2;
    const hw = (w / 2) + margin, hd = (d / 2) + margin;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const cx = Math.abs(cos * hw) + Math.abs(sin * hd);
    const cz = Math.abs(sin * hw) + Math.abs(cos * hd);
    for (const o of taken) {
      const ox = Math.abs(x - o.x), oz = Math.abs(z - o.z);
      if (ox < (o.cx + cx) && oz < (o.cz + cz)) return true;
    }
    return false;
  }
  function take(x, z, w, d, rot) {
    const hw = w / 2, hd = d / 2;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    taken.push({ x, z, cx: Math.abs(cos * hw) + Math.abs(sin * hd), cz: Math.abs(sin * hw) + Math.abs(cos * hd) });
  }

  function groundY(x, z) {
    const s = TOWN.Island && TOWN.Island.sample ? TOWN.Island.sample(x, z) : null;
    if (s && isFinite(s.y) && s.land) return s.y;
    return 0;
  }

  /** true when the point is not on/next to a road surface. */
  function roadClear(x, z, margin) {
    const roads = TOWN.Roads;
    if (!roads || !roads.corridors) return true;
    margin = margin || 2.5;
    for (const c of roads.corridors) {
      if (!c.pts || c.pts.length < 2) continue;
      const r = (c.roadHalf !== undefined ? c.roadHalf : c.halfW) + margin;
      if (distToPolylineSq(x, z, c.pts) < r * r) return false;
    }
    return true;
  }

  /** nearest corridor tangent (dx,dz) + distance, so infill can align rows
      with the street grid instead of random rotations. */
  function nearestRoadInfo(x, z) {
    const roads = TOWN.Roads;
    if (!roads || !roads.corridors) return null;
    let best = Infinity, info = null;
    for (const c of roads.corridors) {
      if (!c.pts || c.pts.length < 3) continue;
      for (let i = 0; i < c.pts.length - 1; i++) {
        const a = c.pts[i], b = c.pts[i + 1];
        const ax = a[0], az = a[2] !== undefined ? a[2] : a[1];
        const bx = b[0], bz = b[2] !== undefined ? b[2] : b[1];
        const dx = bx - ax, dz = bz - az;
        const len2 = dx * dx + dz * dz || 1e-6;
        let t = ((x - ax) * dx + (z - az) * dz) / len2;
        t = U.clamp(t, 0, 1);
        const px = ax + dx * t, pz = az + dz * t;
        const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d2 < best) { best = d2; info = { dx, dz, d: Math.sqrt(d2) }; }
      }
    }
    return info;
  }

  /* ------------------------------------------------------------
     1 · PLACEMENT
     ------------------------------------------------------------ */

  /** place one asset factory result on legal ground near (x,z). */
  function placeAsset(group, x, z, w, d, rot, opts) {
    const y = groundY(x, z);
    if (y <= 0.01 && (TOWN.Island && TOWN.Island.sample)) return null;
    group.position.set(x, y, z);
    if (rot !== undefined) group.rotation.y = rot;
    stats.placed++;
    const kind = (group.userData && group.userData.kind) || '?';
    stats.byKind[kind] = (stats.byKind[kind] || 0) + 1;
    return group;
  }

  /** try to place a footprint on land near anchor, within corridor tier. */
  function placeOnTier(anchor, tier, w, d, opts, margin) {
    opts = opts || {};
    const s = TOWN.Island && TOWN.Island.sample ? TOWN.Island.sample(anchor[0], anchor[2]) : null;
    if (s && s.land && s.tier === tier) {
      if (overlaps(anchor[0], anchor[2], w, d, opts.rot || 0, margin)) { stats.rejected++; return null; }
      const grp = opts.factory();
      const placed = placeAsset(grp, anchor[0], anchor[2], w, d, opts.rot, opts);
      if (placed) take(anchor[0], anchor[2], w, d, opts.rot || 0);
      return placed;
    }
    stats.rejected++;
    return null;
  }

  /* ------------------------------------------------------------
     2 · HOMES — zone-based rows facing streets + per-tier infill.
        Each road carries a zone tag (roads.js) so the town reads as
        districts: dense shops on the main street, roomier villas on
        the terraces, light stalls on the fair, sparse crofts on the
        hill — and the central hilltop stays green.
     ------------------------------------------------------------ */
  const HOME_BY_TIER = {
    [TIERS.QUAY]: ['boathouse', 'cottage', 'shed'],
    [TIERS.FAIR]: ['cafe', 'cottage', 'townhouse', 'greenhouse'],
    [TIERS.TOWN]: ['townhouse', 'rowTerrace', 'cafe', 'apartment', 'cottage', 'hotel'],
    [TIERS.TERRACE]: ['villa', 'cottage', 'townhouse'],
    [TIERS.KNOLL]: ['cottage', 'villa', 'shed'],
  };

  /** 分区建房池（按街道 zone） */
  const ZONE_HOME = {
    main: ['townhouse', 'rowTerrace', 'cafe', 'apartment', 'hotel', 'cottage'],
    town: ['townhouse', 'cottage', 'cafe', 'apartment'],
    harbour: ['boathouse', 'shed', 'cottage', 'townhouse'],
    fair: ['cafe', 'boathouse', 'greenhouse', 'cottage'],
    terrace: ['villa', 'townhouse', 'cottage', 'greenhouse'],
    hill: ['cottage', 'shed', 'tower_house', 'villa'],
  };
  /** 分区前街带：密度(gap) / 基础退缩(setback) / 是否双侧 */
  const ZONE_FRONTIER = {
    main: { gap: 4.8, setback: 1.2, both: true },
    town: { gap: 7.0, setback: 1.6, both: true },
    harbour: { gap: 11, setback: 2.0, both: true },
    fair: { gap: 12, setback: 2.6, both: false },
    terrace: { gap: 6.0, setback: 2.2, both: true },
    hill: { gap: 14, setback: 2.6, both: false },
  };
  /** 分区街区填充：TOWN 密、TERRACE 别墅带、FAIR 摊、KNOLL 稀疏；HILL 留绿 */
  const TIER_INFILL = {
    [TIERS.TOWN]: { pool: ['townhouse', 'cafe', 'rowTerrace', 'apartment', 'cottage'], step: 3.6, maxSpread: 1.18 },
    [TIERS.TERRACE]: { pool: ['villa', 'townhouse', 'cottage', 'greenhouse'], step: 4.8, maxSpread: 1.3 },
    [TIERS.FAIR]: { pool: ['cafe', 'boathouse', 'greenhouse', 'shed'], step: 8.0, maxSpread: 1.3 },
    [TIERS.KNOLL]: { pool: ['cottage', 'villa', 'shed'], step: 9.0, maxSpread: 1.4 },
  };

  /** build one home on legal ground; validates footprint + flatness + overlap. */
  function placeHomeAt(root, r, x, z, tier, rot, pool, maxSpread) {
    if (!has(H, 'group')) return false;
    pool = pool || HOME_BY_TIER[tier] || ['cottage'];
    maxSpread = maxSpread || 1.18;
    const kind = pool[r.int(0, pool.length - 1)];
    let grp = null;
    try { grp = H().group(kind, { seed: r.int(1, 99999999) }); } catch (e) { return false; }
    if (!grp) return false;
    const fp = (grp.userData && grp.userData.footprint) || { w: 5.5, d: 5.2 };
    const sc = 0.82, w = fp.w * sc, d = fp.d * sc;
    if (overlaps(x, z, w, d, rot, 0.5)) { stats.rejected++; return false; }
    const fs = TOWN.Island && TOWN.Island.flatSpot ? TOWN.Island.flatSpot(x, z, w + 0.4, d + 0.4, rot) : null;
    if (!fs || !fs.ok || fs.spread > maxSpread) { stats.rejected++; return false; }
    const s = TOWN.Island.sample(x, z);
    if (s && !s.land) { stats.rejected++; return false; }
    grp.scale.setScalar(sc);
    grp.position.set(x, fs.y, z);
    grp.rotation.y = rot;
    root.add(grp);
    take(x, z, w, d, rot);
    stats.placed++;
    stats.byKind[kind] = (stats.byKind[kind] || 0) + 1;
    return true;
  }

  function placeHomes(root) {
    const roads = TOWN.Roads;
    const r = U.rng(20250819);

    // Pass A — frontage rows facing each street, density from the zone.
    // Each slot scans several offsets outward from the road edge and places
    // at the first flat spot, so streets fill up even where the terrace is
    // narrow; wide plateaus naturally grow a second row behind the first.
    if (roads && roads.corridors) {
      for (const c of roads.corridors) {
        if (!c.pts || c.pts.length < 6 || c.halfW < 1) continue;
        const zone = c.zone || 'town';
        const cfg = ZONE_FRONTIER[zone] || ZONE_FRONTIER.town;
        const pool = ZONE_HOME[zone] || ZONE_HOME.town;
        const total = polylineLen(c.pts);
        let along = 4, i = 0;
        while (along < total - 4) {
          const p = pointAlong(c.pts, along);
          const sides = cfg.both ? [1, -1] : [1];
          for (const side of sides) {
            const offsets = [
              c.halfW + cfg.setback,
              c.halfW + cfg.setback + 3.4,
              c.halfW + cfg.setback + 7.0,
            ];
            for (const off of offsets) {
              const x = p.x + (-p.dz) * off * side;
              const z = p.z + (p.dx) * off * side;
              const s = TOWN.Island && TOWN.Island.sample ? TOWN.Island.sample(x, z) : null;
              if (!s || !s.land) continue;
              const rot = Math.atan2(-p.dz, p.dx) + (side > 0 ? 0 : Math.PI);
              if (placeHomeAt(root, r, x, z, s.tier, rot, pool)) break;   // placed → next slot
            }
          }
          along += cfg.gap + r.range(-1.5, 1.5);
          i++;
        }
      }
    }

    // Pass B — per-tier infill: dense town grid, roomier villas on the
    // terraces, light stalls on the fair. The central hill stays green.
    for (const inf of Object.values(TIER_INFILL)) {
      const step = inf.step;
      for (let gx = -50; gx <= 50; gx += step) {
        for (let gz = -50; gz <= 50; gz += step) {
          const x = gx + r.range(-1.6, 1.6);
          const z = gz + r.range(-1.6, 1.6);
          const s = TOWN.Island && TOWN.Island.sample ? TOWN.Island.sample(x, z) : null;
          if (!s || !s.land) continue;
          if (!(s.tier in TIER_INFILL)) continue;      // 只在有填充配置的台地上建
          if (!roadClear(x, z)) continue;              // keep buildings off the streets
          // align rows to the street grid (or face outward to the sea)
          let rot;
          const ri = nearestRoadInfo(x, z);
          if (ri && ri.d < 30) rot = Math.atan2(-ri.dz, ri.dx) + r.range(-0.12, 0.12);
          else rot = Math.atan2(z, x) + Math.PI / 2 + r.range(-0.12, 0.12);
          placeHomeAt(root, r, x, z, s.tier, rot, inf.pool, inf.maxSpread);
        }
      }
    }
  }

  /* ------------------------------------------------------------
     3 · PROPS — lamps along streets, plaza furniture, harbour kit
     ------------------------------------------------------------ */
  function placeProps(root) {
    const roads = TOWN.Roads;
    const r = U.rng(90210);
    // street lamps along every real corridor
    if (roads && roads.corridors && has(PR, 'lamp')) {
      for (const c of roads.corridors) {
        if (!c.pts || c.pts.length < 6 || c.halfW < 1) continue;
        const total = polylineLen(c.pts);
        let along = 8;
        let i = 0;
        while (along < total - 6) {
          const p = pointAlong(c.pts, along);
          const side = (i % 2 === 0) ? 1 : -1;
          const x = p.x + -p.dz * (c.halfW + 0.6) * side;
          const z = p.z + p.dx * (c.halfW + 0.6) * side;
          const s = TOWN.Island && TOWN.Island.sample ? TOWN.Island.sample(x, z) : null;
          if (s && s.land && s.y > 0.2) {
            try {
              const lamp = PR().lamp({ seed: r.int(1, 99999), h: 4.2 });
              lamp.position.set(x, s.y, z);
              lamp.rotation.y = r.range(0, U.TAU);
              root.add(lamp);
              stats.placed++;
            } catch (e) { /* skip */ }
          }
          along += 14 + r.range(-2, 2);
          i++;
        }
      }
    }
    // plaza furniture (if a plaza exists)
    if (roads && roads.PLAZA && has(PR, 'bench') && has(PR, 'fountain')) {
      const pl = roads.PLAZA;
      const y = groundY(pl.x, pl.z);
      if (y > 0.2) {
        try {
          const f = PR().fountain({ seed: r.int(1, 9999), r: 1.5 });
          f.position.set(pl.x, y, pl.z);
          root.add(f);
          stats.placed++;
        } catch (e) { /* skip */ }
        for (let a = 0; a < 4; a++) {
          const ang = (a / 4) * U.TAU;
          try {
            const b = PR().bench({ seed: r.int(1, 9999) });
            b.position.set(pl.x + Math.cos(ang) * 5.5, groundY(pl.x + Math.cos(ang) * 5.5, pl.z + Math.sin(ang) * 5.5), pl.z + Math.sin(ang) * 5.5);
            b.rotation.y = ang + Math.PI / 2;
            root.add(b);
            stats.placed++;
          } catch (e) { /* skip */ }
        }
      }
    }
    // a few market stalls on the fair tier
    if (has(PR, 'marketStall')) {
      for (let i = 0; i < 5; i++) {
        const x = r.range(20, 44), z = r.range(-16, 10);
        const s = TOWN.Island && TOWN.Island.sample ? TOWN.Island.sample(x, z) : null;
        if (s && s.land && s.tier === TIERS.FAIR) {
          try {
            const st = PR().marketStall({ seed: r.int(1, 99999) });
            st.position.set(x, s.y, z);
            st.rotation.y = r.range(0, U.TAU);
            root.add(st);
            stats.placed++;
          } catch (e) { /* skip */ }
        }
      }
    }
  }

  /* ------------------------------------------------------------
     4 · GREEN — street trees along corridors + copses
     ------------------------------------------------------------ */
  function placeGreen(root) {
    const roads = TOWN.Roads;
    const r = U.rng(314159);
    const swayList = [];
    if (roads && roads.corridors && has(N, 'group')) {
      for (const c of roads.corridors) {
        if (!c.pts || c.pts.length < 6 || c.halfW < 1) continue;
        const total = polylineLen(c.pts);
        let along = 6;
        let i = 0;
        while (along < total - 5) {
          const p = pointAlong(c.pts, along);
          const side = (i % 2 === 0) ? 1 : -1;
          const x = p.x + -p.dz * (c.halfW + 1.6) * side;
          const z = p.z + p.dx * (c.halfW + 1.6) * side;
          const s = TOWN.Island && TOWN.Island.sample ? TOWN.Island.sample(x, z) : null;
          if (s && s.land && s.y > 0.2) {
            const kind = r.chance(0.6) ? 'treeBroad' : r.pick(['treePine', 'treeBirch', 'treeAutumn', 'treeCherry']);
            if (!has(N, 'group')) break;
            try {
              const tree = N().group(kind, { seed: r.int(1, 99999), scale: r.range(0.8, 1.1) });
              tree.position.set(x, s.y, z);
              tree.rotation.y = r.range(0, U.TAU);
              root.add(tree);
              if (has(N, 'sway')) swayList.push(tree);
              stats.placed++;
            } catch (e) { /* skip */ }
          }
          along += 9 + r.range(-1.5, 1.5);
          i++;
        }
      }
    }
    // copses filling empty ground on each tier
    if (has(N, 'group')) {
      const spots = [
        [-38, -10, 5], [-30, -28, 6], [-42, 16, 5], [-24, 14, 5],
        [-12, -36, 6], [6, -34, 5], [20, -34, 5], [34, -20, 5],
        [46, -8, 4], [46, 8, 4], [-20, -18, 4], [12, -26, 5],
      ];
      for (const [cx, cz, n] of spots) {
        for (let i = 0; i < n; i++) {
          const x = cx + r.range(-6, 6), z = cz + r.range(-6, 6);
          const s = TOWN.Island && TOWN.Island.sample ? TOWN.Island.sample(x, z) : null;
          if (!s || !s.land || s.y < 0.2) continue;
          const kind = r.chance(0.5) ? 'treeBroad' : r.pick(['treePine', 'treeBirch', 'treeAutumn', 'treeCherry']);
          try {
            const tree = N().group(kind, { seed: r.int(1, 99999), scale: r.range(0.9, 1.2) });
            tree.position.set(x, s.y, z);
            tree.rotation.y = r.range(0, U.TAU);
            root.add(tree);
            if (has(N, 'sway')) swayList.push(tree);
            stats.placed++;
          } catch (e) { /* skip */ }
        }
      }
    }
    // register sway on a shared ticker
    if (has(N, 'sway') && swayList.length) {
      for (let i = 0; i < swayList.length; i += 3) {
        try { N().sway(swayList[i], { amount: 0.05, speed: 1, seed: i }); } catch (e) { /* skip */ }
      }
    }
  }

  /* ------------------------------------------------------------
     5 · STATIC MERGE — collapse static meshes per material
     ------------------------------------------------------------ */
  function mergeStatic(root) {
    const groups = [];
    root.traverse((o) => {
      if (!o.isGroup) return;
      const meshes = [];
      o.traverse((m) => {
        if (!m.isMesh) return;
        if (m.isInstancedMesh) return;
        if (m.userData && m.userData.dynamic) return;
        if (!m.geometry || !m.geometry.attributes.position) return;
        meshes.push(m);
      });
      if (meshes.length > 4) groups.push({ root: o, meshes });
    });
    let merged = 0;
    for (const g of groups) {
      // bucket by material
      const buckets = new Map();
      for (const m of g.meshes) {
        const key = m.material ? m.material.uuid : 'x';
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(m);
      }
      for (const [key, list] of buckets) {
        if (list.length < 2) continue;
        const mat = list[0].material;
        if (mat && mat.transparent) continue;      // keep transparent sorted
        if (mat && mat.map && mat.map.image && mat.map.wrapS === T.RepeatWrapping) continue; // tiled surfaces stay
        const geos = [];
        const parent = list[0].parent;
        const worldMats = list.map((m) => m.matrixWorld.clone());
        try {
          for (let i = 0; i < list.length; i++) {
            const geo = list[i].geometry;
            list[i].updateMatrixWorld();
            geos.push(geo.clone().applyMatrix4(worldMats[i]));
          }
          const mergedGeo = Geo.mergeGeometries(geos);
          if (!mergedGeo) continue;
          const mergedMesh = new T.Mesh(mergedGeo, mat);
          mergedMesh.matrixAutoUpdate = false;
          mergedMesh.position.set(0, 0, 0);
          mergedMesh.rotation.set(0, 0, 0);
          mergedMesh.scale.set(1, 1, 1);
          mergedMesh.updateMatrix();
          mergedMesh.castShadow = mat ? mat.castShadow !== false : true;
          for (const m of list) {
            m.visible = false;
            if (m.parent) m.parent.remove(m);
          }
          (parent || g.root).add(mergedMesh);
          merged++;
        } catch (e) {
          // leave the originals untouched on failure
        }
      }
    }
    stats.merged = merged;
    // prune hidden leftovers
    root.traverse((o) => {
      if (o.isMesh && o.parent && !o.visible && !o.geometry.attributes.position.count) o.parent.remove(o);
    });
  }

  /* ------------------------------------------------------------
     polyline helpers
     ------------------------------------------------------------ */
  function polylineLen(pts) {
    let len = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      len += Math.hypot(b[0] - a[0], (b[2] !== undefined ? b[2] : b[1]) - (a[2] !== undefined ? a[2] : a[1]));
    }
    return len;
  }
  function pointAlong(pts, dist) {
    let acc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const seg = Math.hypot(b[0] - a[0], (b[2] !== undefined ? b[2] : b[1]) - (a[2] !== undefined ? a[2] : a[1]));
      if (acc + seg >= dist || i === pts.length - 2) {
        const t = seg > 0 ? (dist - acc) / seg : 0;
        const dx = b[0] - a[0], dz = (b[2] !== undefined ? b[2] : b[1]) - (a[2] !== undefined ? a[2] : a[1]);
        return { x: a[0] + dx * t, z: (a[2] !== undefined ? a[2] : a[1]) + dz * t, dx, dz };
      }
      acc += seg;
    }
    return { x: pts[0][0], z: pts[0][2] !== undefined ? pts[0][2] : pts[0][1], dx: 0, dz: 0 };
  }

  /* ------------------------------------------------------------
     MAIN
     ------------------------------------------------------------ */
  L.build = function (scene, opts) {
    opts = opts || {};
    clearTaken();
    stats.placed = 0; stats.rejected = 0; stats.byKind = {}; stats.merged = 0;
    const root = L.root = TOWN.group('layout');
    if (scene) scene.add(root);

    // 1 · landmarks (civic provides its own curated findSpot)
    if (TOWN.BuildingsCivic && TOWN.BuildingsCivic.build) {
      try { TOWN.BuildingsCivic.build(root, { seed: opts.seed || 20250819 }); }
      catch (e) { console.error('[layout] civic failed', e); }
    }
    // 2 · homes along corridors
    placeHomes(root);
    // 3 · props (lamps / plaza / stalls)
    placeProps(root);
    // 4 · greenery
    placeGreen(root);
    // 5 · optional static merge
    if (opts.merge !== false) {
      try { mergeStatic(root); } catch (e) { console.error('[layout] merge failed', e); }
    }
    stats.groups = root.children.length;
    console.log('[TOWN] layout placed ' + stats.placed + ' assets · merged ' + stats.merged);
    return root;
  };

  L.stats = stats;
  L.distToPolylineSq = distToPolylineSq;

  console.log('[TOWN] layout ready');
})(window);
