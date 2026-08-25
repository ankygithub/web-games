/* =============================================================
   geo.js — geometry toolkit.
   The anti-cube arsenal: bevelled volumes, roofs, lathed towers,
   arches, stairs, railings + a geometry merger + instancing.
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U;

  const Geo = TOWN.Geo = {};

  /* ============================================================
     0 · low-level construction from explicit triangles
     ============================================================ */

  /**
   * fromQuads(verts, quads) — non-indexed BufferGeometry, outward-facing.
   * verts: [[x,y,z],...]; quads: [[a,b,c,d]] (ccw seen from above in xz)
   * or [[a,b,c]] triangles. Faces are emitted reversed so normals point out.
   */
  Geo.fromQuads = function (verts, quads) {
    const pos = [];
    const push = (i) => { const v = verts[i]; pos.push(v[0], v[1], v[2]); };
    for (const f of quads) {
      if (f.length === 4) { push(f[0]); push(f[2]); push(f[1]); push(f[0]); push(f[3]); push(f[2]); }
      else { push(f[0]); push(f[2]); push(f[1]); }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    // planar-ish uv from the two largest axes of each vertex normal
    const n = pos.length / 3;
    const uv = new Float32Array(n * 2);
    const nor = g.attributes.normal.array;
    for (let i = 0; i < n; i++) {
      const nx = Math.abs(nor[i * 3]), ny = Math.abs(nor[i * 3 + 1]), nz = Math.abs(nor[i * 3 + 2]);
      let u, v;
      if (ny >= nx && ny >= nz) { u = pos[i * 3]; v = pos[i * 3 + 2]; }
      else if (nx >= nz) { u = pos[i * 3 + 2]; v = pos[i * 3 + 1]; }
      else { u = pos[i * 3]; v = pos[i * 3 + 1]; }
      uv[i * 2] = u; uv[i * 2 + 1] = v;
    }
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    return g;
  };

  /* ============================================================
     1 · volumes
     ============================================================ */

  const boxCache = new Map();

  /** box(w,h,d) — cached plain box, origin at centre */
  Geo.box = function (w, h, d) {
    const k = 'b' + w.toFixed(3) + '_' + h.toFixed(3) + '_' + d.toFixed(3);
    if (boxCache.has(k)) return boxCache.get(k);
    const g = new T.BoxGeometry(w, h, d);
    boxCache.set(k, g);
    return g;
  };

    /**
   * _cappedSolid(plan, h, topScale) — closed tapered prism with proper caps.
   * plan: [[x,z],...] CCW seen from above; base at y=0, top at y=h
   * (top ring = plan x topScale). Origin at footprint centre, base on y=0.
   * Outward winding (signed volume positive): sides [base_i, base_{i+1},
   * top_{i+1}, top_i]; top cap = CCW fan (normal +Y), bottom cap = CW fan
   * (normal -Y); fromQuads reverses each into outward.
   */
  Geo._cappedSolid = function (plan, h, topScale) {
    topScale = topScale === undefined ? 1 : topScale;
    const n = plan.length;
    const v = [];
    for (let i = 0; i < n; i++) v.push([plan[i][0], 0, plan[i][1]]);
    for (let i = 0; i < n; i++) v.push([plan[i][0] * topScale, h, plan[i][1] * topScale]);
    const q = [];
    for (let i = 0; i < n; i++) {
      const a = i, b = (i + 1) % n;
      q.push([a, b, b + n, a + n]);            // 侧面
    }
    for (let i = 1; i < n - 1; i++) q.push([n, n + i, n + i + 1]); // 顶盖（+Y）
    for (let i = 1; i < n - 1; i++) q.push([0, i + 1, i]);         // 底盖（-Y）
    return Geo.fromQuads(v, q);
  };

  /**
   * chamferBox(w,h,d,c) — box with chamfered vertical edges.
   * Reads as a crafted volume rather than a raw cube.
   * Origin at centre. Closed (top+bottom) with outward winding.
   */
  Geo.chamferBox = function (w, h, d, c) {
    c = Math.min(c === undefined ? 0.08 : c, Math.min(w, d) * 0.4);
    const hw = w / 2, hd = d / 2;
    const plan = [
      [-hw + c, -hd], [hw - c, -hd], [hw, -hd + c], [hw, hd - c],
      [hw - c, hd], [-hw + c, hd], [-hw, hd - c], [-hw, -hd + c],
    ];
    const g = Geo._cappedSolid(plan, h, 1);
    g.translate(0, -h / 2, 0);
    return g;
  };

    /**
   * taperBox(w,h,d,t) — box that tapers toward the top (t = top fraction).
   * Origin at centre (bottom at -h/2). Good for towers / walls.
   */
  Geo.taperBox = function (w, h, d, t) {
    t = t === undefined ? 0.72 : t;
    const hw = w / 2, hd = d / 2;
    const plan = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
    const g = Geo._cappedSolid(plan, h, t);
    g.translate(0, -h / 2, 0);
    return g;
  };

  /**
   * prism(plan, h) — extrude a convex CCW 2D plan polygon (in xz) to height h,
   * origin at footprint centre on y=0 (extends 0..h upward).
   * plan: [[x,z],...] CCW seen from above, y=0 base.
   */
  Geo.prism = function (plan, h) {
    const n = plan.length;
    const v = [];
    for (let i = 0; i < n; i++) v.push([plan[i][0], 0, plan[i][1]]);
    for (let i = 0; i < n; i++) v.push([plan[i][0], h, plan[i][1]]);
    const q = [];
    for (let i = 0; i < n; i++) q.push([i, (i + 1) % n, (i + 1) % n + n, i + n]);
    const bot = [];
    for (let i = 0; i < n; i++) bot.push(i);
    const top = [];
    for (let i = 0; i < n; i++) top.push(i + n);
    q.push(top);       // reversed by fromQuads -> outward (up is outward on top)
    q.push(bot.reverse());
    return Geo.fromQuads(v, q);
  };

  /** cylinder(r0, r1, h, seg) — lathe-ish cone/cylinder from y=0 to h. */
  Geo.cylinder = function (r0, r1, h, seg) {
    seg = seg || 16;
    const v = [], q = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * U.TAU;
      v.push([Math.cos(a) * r0, 0, Math.sin(a) * r0]);
    }
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * U.TAU;
      v.push([Math.cos(a) * r1, h, Math.sin(a) * r1]);
    }
    for (let i = 0; i < seg; i++) q.push([i, (i + 1) % seg, (i + 1) % seg + seg, i + seg]);
    const bot = [];
    for (let i = 0; i < seg; i++) bot.push(i);
    const top = [];
    for (let i = 0; i < seg; i++) top.push(i + seg);
    q.push(top); q.push(bot.reverse());
    return Geo.fromQuads(v, q);
  };

  /** taperTower(r0, r1, h, seg) — tapered tower (alias of cylinder). */
  Geo.taperTower = function (r0, r1, h, seg) { return Geo.cylinder(r0, r1, h, seg); };

  /** lathe(profile, seg) — revolve a [[r,y],...] profile around Y (y from 0). */
  Geo.lathe = function (profile, seg) {
    seg = seg || 16;
    const v = [], q = [];
    const n = profile.length;
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * U.TAU;
      for (let j = 0; j < n; j++) {
        v.push([Math.cos(a) * profile[j][0], profile[j][1], Math.sin(a) * profile[j][0]]);
      }
    }
    for (let i = 0; i < seg; i++) {
      const ni = (i + 1) % seg;
      for (let j = 0; j < n - 1; j++) {
        const a = i * n + j, b = i * n + j + 1, c = ni * n + j + 1, d = ni * n + j;
        q.push([a, b, c, d]);
      }
    }
    return Geo.fromQuads(v, q);
  };

  /**
   * triangulate(poly) — ear-clip triangulation of a 2D polygon [[x,y],...]
   * (CCW, may be concave, no self-intersections). Returns [[i,j,k],...].
   */
  Geo.triangulate = function (poly) {
    const n = poly.length;
    const idx = poly.map((_, i) => i);
    const tris = [];
    const area = (a, b, c) =>
      (poly[b][0] - poly[a][0]) * (poly[c][1] - poly[a][1]) -
      (poly[b][1] - poly[a][1]) * (poly[c][0] - poly[a][0]);
    const inside = (p, a, b, c) => {
      // point-in-triangle via consistent sign
      const d1 = (p[0] - poly[b][0]) * (poly[a][1] - poly[b][1]) - (poly[a][0] - poly[b][0]) * (p[1] - poly[b][1]);
      const d2 = (p[0] - poly[c][0]) * (poly[b][1] - poly[c][1]) - (poly[b][0] - poly[c][0]) * (p[1] - poly[c][1]);
      const d3 = (p[0] - poly[a][0]) * (poly[c][1] - poly[a][1]) - (poly[c][0] - poly[a][0]) * (p[1] - poly[a][1]);
      const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
      const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
      return !(hasNeg && hasPos);
    };
    while (idx.length > 3) {
      let ear = -1;
      for (let i = 0; i < idx.length; i++) {
        const a = idx[(i - 1 + idx.length) % idx.length];
        const b = idx[i];
        const c = idx[(i + 1) % idx.length];
        if (area(a, b, c) >= 0) continue;          // reflex or collinear
        let ok = true;
        for (const j of idx) {
          if (j === a || j === b || j === c) continue;
          if (inside(poly[j], poly[a], poly[b], poly[c])) { ok = false; break; }
        }
        if (ok) { ear = i; break; }
      }
      if (ear < 0) break;                          // degenerate; give up gracefully
      const a = idx[(ear - 1 + idx.length) % idx.length];
      const b = idx[ear];
      const c = idx[(ear + 1) % idx.length];
      tris.push([a, b, c]);
      idx.splice(ear, 1);
    }
    if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
    return tris;
  };

  /**
   * archWall(w, h, thick, archR) — wall with a semicircular opening.
   * Cross-section polygon (with the arch opening) is ear-clipped and
   * extruded along z. Origin at footprint centre on y = 0.
   */
  Geo.archWall = function (w, h, thick, archR) {
    archR = archR === undefined ? w * 0.32 : Math.min(archR, w * 0.49, h * 0.5);
    const hw = w / 2, ht = thick / 2;
    // CCW outline: bottom from left foot, arc over the top to right foot,
    // then up the right side, across the top, down the left side.
    const poly = [];
    poly.push([-archR, 0]);
    const seg = 10;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI;               // PI (left foot) -> 0 (right foot) over the top
      poly.push([Math.cos(a) * archR, archR + Math.sin(a) * archR]);
    }
    poly.push([hw, 0], [hw, h], [-hw, h], [-hw, 0]);
    const tris = Geo.triangulate(poly);
    const verts = [], quads = [];
    const fz = ht, bz = -ht;
    // front + back faces (as triangles; fromQuads reverses for outward normal,
    // and repairOrientation is the safety net)
    for (const [a, b, c] of tris) {
      const fa = verts.length; verts.push([poly[a][0], poly[a][1], fz]);
      const fb = verts.length; verts.push([poly[b][0], poly[b][1], fz]);
      const fc = verts.length; verts.push([poly[c][0], poly[c][1], fz]);
      quads.push([fa, fb, fc]);
      const ba = verts.length; verts.push([poly[a][0], poly[a][1], bz]);
      const bb = verts.length; verts.push([poly[b][0], poly[b][1], bz]);
      const bc = verts.length; verts.push([poly[c][0], poly[c][1], bz]);
      quads.push([ba, bc, bb]);
    }
    // side walls bridging each polygon edge
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      const fa = verts.length; verts.push([poly[i][0], poly[i][1], fz]);
      const fb = verts.length; verts.push([poly[j][0], poly[j][1], fz]);
      const bb = verts.length; verts.push([poly[j][0], poly[j][1], bz]);
      const ba = verts.length; verts.push([poly[i][0], poly[i][1], bz]);
      quads.push([fa, fb, bb, ba]);
    }
    return Geo.fromQuads(verts, quads);
  };

  /** stairs(w, n, rise, run, depth) — simple staircase block. Origin at first step. */
  Geo.stairs = function (w, n, rise, run, depth) {
    const v = [], q = [];
    const off = n * rise;
    for (let i = 0; i <= n; i++) {
      const z = i * run;
      v.push([-w / 2, i * rise, z]); v.push([w / 2, i * rise, z]);
      v.push([-w / 2, i * rise + rise, z]); v.push([w / 2, i * rise + rise, z]);
      if (i === n) {
        v.push([-w / 2, i * rise, z + depth]); v.push([w / 2, i * rise, z + depth]);
      }
    }
    const pf = (a, b, c, d) => q.push([a, b, c, d]);
    const S = n + 1;
    for (let i = 0; i < n; i++) {
      const a = i * 4, b = i * 4 + 4;
      pf(a + 2, a, b, b + 2);       // tread top
      pf(b + 1, a + 1, a, b);       // riser front
    }
    // sides
    pf(0, 2, S * 4 - 1, S * 4 - 4); // left
    pf(1, S * 4 - 3, S * 4 - 2, 3); // right
    // back
    pf(S * 4 - 3, S * 4 - 1, S * 4, S * 4 - 2);
    return Geo.fromQuads(v, q);
  };

  /** railing(len, h, posts) — simple fence/railing bar. Origin centre, y=0 base. */
  Geo.railing = function (len, h, posts) {
    posts = posts || 3;
    const v = [], q = [];
    const hl = len / 2;
    v.push([-hl, 0, 0]); v.push([hl, 0, 0]);
    v.push([-hl, h, 0]); v.push([hl, h, 0]);
    for (let i = 0; i < posts; i++) {
      const x = -hl + (len / (posts - 1)) * i;
      v.push([x, 0, 0]); v.push([x, h, 0]);
      v.push([x, 0, 0.06]); v.push([x, h, 0.06]);
    }
    const pf = (a, b, c, d) => q.push([a, b, c, d]);
    pf(0, 1, 3, 2);      // top rail front
    pf(2, 3, 1, 0);      // (covered)
    for (let i = 0; i < posts; i++) {
      const b = 4 + i * 4;
      pf(b, b + 1, b + 3, b + 2); // post front
      pf(b + 2, b + 3, b + 1, b); // post back
      pf(b, b + 2, b + 3, b + 1); // post side
    }
    return Geo.fromQuads(v, q);
  };

  /* ============================================================
     2 · roofs — each returns geometry for a rectangular plan w×d,
         ridge along X by default, sitting with its base at y=0.
     ============================================================ */

  /** gableRoof(w, d, pitch) — gable (A-frame) roof along X. */
  Geo.gableRoof = function (w, d, pitch) {
    pitch = pitch === undefined ? 0.45 : pitch;
    const hw = w / 2, hd = d / 2, r = hw * pitch;
    const v = [
      [-hw, 0, -hd], [hw, 0, -hd], [hw, 0, hd], [-hw, 0, hd],
      [0, r, -hd], [0, r, hd],
    ];
    const q = [
      [4, 1, 0], [1, 4, 0],            // back gable (two tris)
      [5, 0, 3], [3, 0, 5],            // front gable
      [0, 2, 3], [0, 1, 2],            // underside (floor)
      [1, 5, 4], [1, 2, 5],            // right slope
      [2, 3, 5], [3, 0, 5],            // (dup) front slope
    ];
    return Geo.fromQuads(v, q);
  };

  /** shedRoof(w, d, pitch, highSide) — single slope; highSide = -1 or +1 along X. */
  Geo.shedRoof = function (w, d, pitch, highSide) {
    highSide = highSide || 1;
    const hw = w / 2, hd = d / 2, r = w * pitch;
    const hx = highSide > 0 ? hw : -hw;
    const lx = -hx;
    const v = [
      [lx, 0, -hd], [hx, r, -hd], [hx, r, hd], [lx, 0, hd],
      [lx, 0, -hd], [hx, r, -hd], [hx, r, hd], [lx, 0, hd],
    ];
    return Geo.fromQuads(v, [
      [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7],
      [3, 2, 1, 0], [4, 5, 6, 7],
    ]);
  };

  /** hippedRoof(w, d, pitch) — four-slope hip roof. */
  Geo.hippedRoof = function (w, d, pitch) {
    const hw = w / 2, hd = d / 2, r = (hw + hd) * pitch;
    const v = [
      [-hw, 0, -hd], [hw, 0, -hd], [hw, 0, hd], [-hw, 0, hd],
      [0, r, 0],
    ];
    const q = [
      [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4],
      [3, 2, 1, 0],
    ];
    return Geo.fromQuads(v, q);
  };

  /** coneRoof(d, h) — cone roof (circular plan of diameter d). */
  Geo.coneRoof = function (d, h, seg) {
    seg = seg || 12;
    const r = d / 2;
    const v = [[0, h, 0]];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * U.TAU;
      v.push([Math.cos(a) * r, 0, Math.sin(a) * r]);
    }
    const q = [];
    for (let i = 0; i < seg; i++) {
      q.push([0, (i % seg) + 1, ((i + 1) % seg) + 1]);
    }
    const bot = [];
    for (let i = 0; i < seg; i++) bot.push(i + 1);
    q.push(bot);
    return Geo.fromQuads(v, q);
  };

  /** barrelRoof(w, d, rise) — barrel vault along X. */
  Geo.barrelRoof = function (w, d, rise, seg) {
    seg = seg || 10;
    const hw = w / 2, hd = d / 2;
    const v = [], q = [];
    const profile = [];
    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      const a = Math.PI * t; // 0..PI
      profile.push([-hw + w * t, Math.sin(a) * rise]);
    }
    for (let s = 0; s < 2; s++) {
      const z = s === 0 ? -hd : hd;
      const base = v.length;
      for (let i = 0; i < profile.length; i++) {
        v.push([profile[i][0], profile[i][1], z]);
      }
      if (s === 1) { /* keep both for bridge */ }
    }
    const n = profile.length;
    for (let i = 0; i < n - 1; i++) {
      q.push([i, i + 1, n + i + 1, n + i]);
    }
    // end caps
    for (let i = 0; i < n - 1; i++) q.push([i, i + 1, n + i + 1, n + i]);
    return Geo.fromQuads(v, q);
  };

  /* ============================================================
     3 · merge / instancing
     ============================================================ */

  /** mergeGeometries(list) — static merge (positions+normals+uvs). */
  Geo.mergeGeometries = function (list) {
    const clean = list.filter(Boolean);
    if (!clean.length) return null;
    let vCount = 0, iCount = 0;
    for (const g of clean) {
      vCount += g.attributes.position.count;
      iCount += g.index ? g.index.count : g.attributes.position.count;
    }
    const pos = new Float32Array(vCount * 3);
    const nor = new Float32Array(vCount * 3);
    const uv = new Float32Array(vCount * 2);
    const idx = new (iCount > 65535 ? Uint32Array : Uint16Array)(iCount);
    let vo = 0, io = 0, mergedColor = false, col = null;
    for (const g of clean) {
      const p = g.attributes.position.array;
      const n = g.attributes.normal ? g.attributes.normal.array : null;
      const u = g.attributes.uv ? g.attributes.uv.array : null;
      const c = g.attributes.color ? g.attributes.color.array : null;
      const vn = g.attributes.position.count;
      pos.set(p, vo * 3);
      if (n) nor.set(n, vo * 3);
      else {
        for (let i = 0; i < vn * 3; i++) nor[vo * 3 + i] = 0;
      }
      if (u) uv.set(u, vo * 2);
      if (c && g.attributes.color) {
        // carry vertex colors if any input has them
        if (!mergedColor) { mergedColor = true; col = new Float32Array(vCount * 3); }
        col.set(c, vo * 3);
      }
      if (g.index) {
        const gi = g.index.array;
        for (let i = 0; i < gi.length; i++) idx[io + i] = gi[i] + vo;
        io += gi.length;
      } else {
        for (let i = 0; i < vn; i++) idx[io + i] = i + vo;
        io += vn;
      }
      vo += vn;
    }
    const out = new T.BufferGeometry();
    out.setAttribute('position', new T.BufferAttribute(pos, 3));
    out.setAttribute('normal', new T.BufferAttribute(nor, 3));
    out.setAttribute('uv', new T.BufferAttribute(uv, 2));
    if (mergedColor) out.setAttribute('color', new T.BufferAttribute(col, 3));
    out.setIndex(new T.BufferAttribute(idx, 1));
    out.computeVertexNormals();
    return out;
  };

  /**
   * instanced(opts) — InstancedMesh with per-instance random transform + color.
   * opts: { geo, mat, count, seed, place(fn(i, matrix, rng)), colors(bool), size(seed scale) }
   * Returns { mesh, colors: [Color,...] } — colors populated when opts.colors.
   */
  Geo.instanced = function (opts) {
    const count = opts.count || 1;
    const mesh = new T.InstancedMesh(opts.geo, opts.mat, count);
    mesh.instanceMatrix.setUsage(T.StaticDrawUsage);
    const rng = U.rng(opts.seed || 7);
    const m4 = new T.Matrix4();
    const q = new T.Quaternion();
    const e = new T.Euler();
    const s = new T.Vector3();
    const p = new T.Vector3();
    const cols = opts.colors ? [] : null;
    for (let i = 0; i < count; i++) {
      p.set(0, 0, 0); e.set(0, 0, 0); s.set(1, 1, 1);
      if (opts.place) opts.place(i, m4, rng, p, e, s);
      else {
        m4.identity();
      }
      q.setFromEuler(e);
      m4.compose(p, q, s);
      mesh.setMatrixAt(i, m4);
      if (cols) {
        const c = opts.colors(i, rng) || new T.Color(1, 1, 1);
        cols.push(c);
      }
    }
    if (cols) mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(cols.length * 3), 3);
    if (cols) for (let i = 0; i < cols.length; i++) mesh.setColorAt(i, cols[i]);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.userData.dynamic = false;
    return { mesh, colors: cols };
  };

  /** catmullPath(points, closed) — baked arc-length-uniform path tables. */
  Geo.catmullPath = function (points, closed) {
    const curve = new T.CatmullRomCurve3(points, closed !== false, 'catmullrom', 0.5);
    const samples = 256;
    const positions = new Float32Array((samples + 1) * 3);
    const yaw = new Float32Array(samples + 1);
    const curv = new Float32Array(samples + 1);
    const v = new T.Vector3(), t = new T.Vector3(), t2 = new T.Vector3();
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      curve.getPointAt(u, v);
      positions[i * 3] = v.x; positions[i * 3 + 1] = v.y; positions[i * 3 + 2] = v.z;
      curve.getTangentAt(u, t);
      yaw[i] = Math.atan2(t.x, t.z);
      if (i < samples) {
        curve.getTangentAt(Math.min(1, u + 0.01), t2);
      } else {
        curve.getTangentAt(0.99, t2);
      }
      curv[i] = t2.angleTo(t);
    }
    return { curve, positions, yaw, curv, samples, length: curve.getLength() };
  };

  /* ============================================================
     4 · orientation repair — safety net for inverted solids
     ============================================================ */
  Geo.repairOrientation = function (root) {
    let fixed = 0, checked = 0;
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry || !o.geometry.index) return;
      const g = o.geometry;
      const pos = g.attributes.position;
      const idx = g.index;
      // signed volume over a sample of triangles
      let vol = 0, n = Math.min(1000, idx.count);
      for (let i = 0; i < n; i += 3) {
        const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
        const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
        const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
        const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);
        vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx));
      }
      // negative signed volume => inward faces => flip
      if (vol < 0) {
        const ni = idx.array.slice();
        for (let i = 0; i < ni.length; i += 3) {
          const t = ni[i + 1]; ni[i + 1] = ni[i + 2]; ni[i + 2] = t;
        }
        g.setIndex(new T.BufferAttribute(ni, 1));
        g.computeVertexNormals();
        fixed++;
      }
      checked++;
    });
    return { fixed, checked };
  };

  console.log('[TOWN] geo ready');
})(window);
