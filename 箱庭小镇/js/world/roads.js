/* =============================================================
   roads.js — streets, the square, tram rails, bridges and piers.

   Roads are ribbons that follow the island's height model, so they
   run flat across the plateaux and climb the graded ramp corridors
   between terraces. Each road carries kerbs and pavements, which is
   what makes the town read as *built* rather than painted on.

   Also publishes:
     · Roads.routes       — closed paths for the dynamics module
                             (cars, the tram, boats, crowds)
     · Roads.corridors    — {pts,halfW} bands the layout engine keeps
                             clear of buildings
     · Roads.sampleHeight — road-surface height at (x,z), including
                             bridge decks; falls back to the terrain
   ============================================================= */
(function (global) {
  'use strict';
  const T = global.THREE;
  const TOWN = global.TOWN;
  const U = TOWN.U, Geo = TOWN.Geo, Mat = TOWN.Mat, P = TOWN.Palette, Tex = TOWN.Tex;

  const Roads = TOWN.Roads = {};

  /* ------------------------------------------------------------
     Island access — roads lay on the terrain. Guarded so the file
     can still load if island.js has not run yet.
     ------------------------------------------------------------ */
  function heightAt(x, z) {
    const Is = TOWN.Island;
    if (Is) {
      if (Is.heightAt) return Is.heightAt(x, z);
      const s = Is.sample && Is.sample(x, z);
      if (s && isFinite(s.y)) return s.y;
    }
    return 0;
  }
  function ramps() {
    const Is = TOWN.Island;
    return (Is && Is.RAMPS) ? Is.RAMPS : [];
  }
  /** z coordinate of a control point that may be [x,z] or [x,y,z] */
  function ptZ(p) { return p.length === 3 ? p[2] : p[1]; }

  /** full terrain sample (unlike heightAt, keeps land/tier), guarded */
  function terrainSample(x, z) {
    const Is = TOWN.Island;
    return (Is && Is.sample) ? Is.sample(x, z) : null;
  }

  /* ============================================================
     Procedural surface textures — cheap, tileable, cached under
     road_* keys so no other module can re-tint them.
     ============================================================ */
  function cobbleTex() {
    return Tex.canvas('road_cobble', 256, 256, (g, w, h) => {
      g.fillStyle = '#8d867c';
      g.fillRect(0, 0, w, h);
      const r = U.rng(7);
      for (let row = 0; row < 16; row++) {
        const y = (row + 0.5) * (h / 16);
        const off = (row % 2) * 8 + r() * 4;
        for (let col = -1; col < 17; col++) {
          const x = off + col * (w / 16) + r.range(-1.6, 1.6);
          const sw = w / 16 - r.range(1.5, 3.2);
          const sh = h / 16 - r.range(1.8, 3.4);
          const l = 118 + r.range(-26, 30);
          g.fillStyle = 'rgb(' + Math.round(l * 1.06) + ',' + Math.round(l * 1.01) + ',' + Math.round(l * 0.93) + ')';
          g.beginPath();
          const yy = y + Math.sin(col * 0.5 + row) * 1.2;
          if (g.roundRect) { g.roundRect(x, yy - sh / 2, sw, sh, 2.5); g.fill(); }
          else { g.fillRect(x, yy - sh / 2, sw, sh); }
        }
      }
      g.globalAlpha = 0.18;
      g.fillStyle = '#5d574f';
      for (let i = 0; i < 900; i++) g.fillRect(r() * w, r() * h, r.range(1, 3), r.range(1, 3));
      g.globalAlpha = 1;
    }, { wrap: true });
  }

  function asphaltTex() {
    return Tex.canvas('road_asphalt', 256, 256, (g, w, h) => {
      g.fillStyle = '#5f5f65';
      g.fillRect(0, 0, w, h);
      const r = U.rng(31);
      for (let i = 0; i < 5200; i++) {
        const l = 88 + r.range(-26, 34);
        g.fillStyle = 'rgba(' + Math.round(l) + ',' + Math.round(l) + ',' + Math.round(l * 1.06) + ',0.5)';
        g.fillRect(r() * w, r() * h, r.range(1, 3.4), r.range(1, 3.4));
      }
      // dashed centre line running along V
      g.fillStyle = 'rgba(232,226,196,0.82)';
      for (let i = 0; i < 4; i++) g.fillRect(w / 2 - 3, i * 64 + 12, 6, 40);
    }, { wrap: true });
  }

  function dirtTex() {
    return Tex.canvas('road_dirt', 256, 256, (g, w, h) => {
      g.fillStyle = '#9d8460';
      g.fillRect(0, 0, w, h);
      const r = U.rng(53);
      for (let i = 0; i < 4200; i++) {
        const l = 150 + r.range(-40, 30);
        g.fillStyle = 'rgba(' + Math.round(l) + ',' + Math.round(l * 0.86) + ',' + Math.round(l * 0.64) + ',0.55)';
        g.fillRect(r() * w, r() * h, r.range(1, 4), r.range(1, 4));
      }
      // wheel ruts along V
      g.fillStyle = 'rgba(120,98,70,0.30)';
      g.fillRect(w * 0.28, 0, 16, h);
      g.fillRect(w * 0.62, 0, 16, h);
    }, { wrap: true });
  }

  /** paving slabs for the pavements (walkways) */
  function paveTex() {
    return Tex.canvas('road_pave', 256, 256, (g, w, h) => {
      g.fillStyle = '#c9bfa8';
      g.fillRect(0, 0, w, h);
      const r = U.rng(13);
      const cell = 64;
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < 4; i++) {
          const l = 186 + r.range(-16, 18);
          g.fillStyle = 'rgb(' + Math.round(l * 1.01) + ',' + Math.round(l * 0.98) + ',' + Math.round(l * 0.9) + ')';
          g.fillRect(i * cell + 3, j * cell + 3, cell - 6, cell - 6);
          g.fillStyle = 'rgba(120,110,90,0.16)';
          g.fillRect(i * cell + 3, j * cell + 3, 6, 6);
        }
      }
      g.globalAlpha = 0.12;
      g.fillStyle = '#8a8070';
      for (let i = 0; i < 500; i++) g.fillRect(r() * w, r() * h, r.range(1, 3), r.range(1, 3));
      g.globalAlpha = 1;
    }, { wrap: true });
  }

  function plazaTex() {
    return Tex.canvas('road_plaza', 512, 512, (g, w, h) => {
      const cx = w / 2, cy = h / 2;
      g.fillStyle = '#b3aa9a';
      g.fillRect(0, 0, w, h);
      const r = U.rng(11);
      // concentric fan of setts
      for (let ring = 22; ring > 0; ring--) {
        const rad = (ring / 22) * w * 0.72;
        const seg = Math.max(8, Math.round(ring * 4.2));
        for (let i = 0; i < seg; i++) {
          const a0 = (i / seg) * Math.PI * 2 + ring * 0.11;
          const a1 = ((i + 0.86) / seg) * Math.PI * 2 + ring * 0.11;
          const rin = rad - w * 0.030;
          const l = 176 + r.range(-30, 24) + (ring % 3) * 5;
          g.fillStyle = 'rgb(' + Math.round(l) + ',' + Math.round(l * 0.965) + ',' + Math.round(l * 0.885) + ')';
          g.beginPath();
          g.arc(cx, cy, rad, a0, a1);
          g.arc(cx, cy, rin, a1, a0, true);
          g.closePath();
          g.fill();
        }
      }
      // pale banding + a compass rose at the centre
      g.strokeStyle = 'rgba(238,231,212,0.85)';
      g.lineWidth = 5;
      for (const rr of [0.30, 0.50, 0.71]) {
        g.beginPath(); g.arc(cx, cy, w * rr, 0, Math.PI * 2); g.stroke();
      }
      g.fillStyle = 'rgba(226,216,192,0.95)';
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const long = i % 2 === 0 ? w * 0.20 : w * 0.115;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * long, cy + Math.sin(a) * long);
        g.lineTo(cx + Math.cos(a + 0.20) * w * 0.035, cy + Math.sin(a + 0.20) * w * 0.035);
        g.lineTo(cx + Math.cos(a - 0.20) * w * 0.035, cy + Math.sin(a - 0.20) * w * 0.035);
        g.closePath(); g.fill();
      }
      g.fillStyle = '#9a9080';
      g.beginPath(); g.arc(cx, cy, w * 0.028, 0, Math.PI * 2); g.fill();
      // scattered wear
      g.globalAlpha = 0.10;
      g.fillStyle = '#6f665a';
      for (let i = 0; i < 700; i++) g.fillRect(r() * w, r() * h, r.range(2, 6), r.range(2, 6));
      g.globalAlpha = 1;
    });
  }

  /* ============================================================
     Path helpers
     ============================================================ */
  function pathLength(pts) {
    let s = 0;
    for (let i = 1; i < pts.length; i++) {
      s += Math.hypot(pts[i][0] - pts[i - 1][0], ptZ(pts[i]) - ptZ(pts[i - 1]));
    }
    return s;
  }

  /** shrink (d>0) or expand (d<0) a loop toward/away from its centroid */
  function offsetLoop(pts, d) {
    let cx = 0, cz = 0;
    for (const p of pts) { cx += p[0]; cz += ptZ(p); }
    cx /= pts.length; cz /= pts.length;
    const three = pts[0].length === 3;
    return pts.map((p) => {
      const z = ptZ(p);
      const dx = p[0] - cx, dz = z - cz;
      const l = Math.hypot(dx, dz) || 1;
      const nx = p[0] - (dx / l) * d;
      const nz = z - (dz / l) * d;
      return three ? [nx, p[1], nz] : [nx, nz];
    });
  }
  Roads.offsetLoop = offsetLoop;

  /** CCW (x right, z up) rounded-rectangle plan for prism()/layout */
  function roundRectPlan(w, d, r, seg) {
    r = Math.min(r || 1, Math.min(w, d) * 0.5);
    seg = seg || 4;
    const hw = w / 2, hd = d / 2;
    const corners = [
      { x: -hw + r, z: -hd + r, a0: Math.PI * 1.5, a1: Math.PI * 2 },
      { x: hw - r, z: -hd + r, a0: 0, a1: Math.PI * 0.5 },
      { x: hw - r, z: hd - r, a0: Math.PI * 0.5, a1: Math.PI },
      { x: -hw + r, z: hd - r, a0: Math.PI, a1: Math.PI * 1.5 },
    ];
    const pts = [];
    for (const c of corners) {
      for (let i = 0; i <= seg; i++) {
        const a = c.a0 + ((c.a1 - c.a0) * i) / seg;
        pts.push([c.x + Math.cos(a) * r, c.z + Math.sin(a) * r]);
      }
    }
    return pts;
  }

  /* ============================================================
     Ribbons — up-facing strips with u across / v along (metres).
     Winding is deliberately (+Y): the first triangle of a flat
     ribbon points up, so road surfaces read from the camera above.
     ============================================================ */
  function ribbonQuads(left, right, opts) {
    opts = opts || {};
    const n = left.length;
    const along = [0];
    for (let i = 1; i < n; i++) {
      along.push(along[i - 1] + Math.hypot(left[i][0] - left[i - 1][0], left[i][2] - left[i - 1][2]));
    }
    const tile = opts.tile || 4;
    const pos = [], uv = [];
    const push = (v, u, vv) => { pos.push(v[0], v[1], v[2]); uv.push(u, vv); };
    for (let i = 0; i < n - 1; i++) {
      const v0 = along[i] / tile, v1 = along[i + 1] / tile;
      push(right[i], 1, v0); push(left[i], 0, v0); push(left[i + 1], 0, v1);
      push(right[i], 1, v0); push(left[i + 1], 0, v1); push(right[i + 1], 1, v1);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  }

  function roadRibbon(pts3, width, opts) {
    opts = opts || {};
    const n = pts3.length;
    const left = [], right = [];
    for (let i = 0; i < n; i++) {
      const p = pts3[i];
      const a = pts3[Math.max(0, i - 1)], b = pts3[Math.min(n - 1, i + 1)];
      let dx = b[0] - a[0], dz = b[2] - a[2];
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const w = width / 2;
      left.push([p[0] - dz * w, p[1], p[2] + dx * w]);
      right.push([p[0] + dz * w, p[1], p[2] - dx * w]);
    }
    return ribbonQuads(left, right, opts);
  }

  /** vertical strip (use with a DoubleSide material): base pts up to +h */
  function verticalRibbon(pts, h) {
    const n = pts.length;
    const pos = [];
    for (let i = 0; i < n - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      pos.push(a[0], a[1], a[2], a[0], a[1] + h, a[2], b[0], b[1] + h, b[2]);
      pos.push(a[0], a[1], a[2], b[0], b[1] + h, b[2], b[0], b[1], b[2]);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  }

  /** round tube along a 3D path (railings); use with DoubleSide */
  function tubePath(pts, r, seg) {
    seg = seg || 5;
    const n = pts.length;
    const verts = [], quads = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      const ref = Math.abs(dy) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      let ux = dy * ref[2] - dz * ref[1];
      let uy = dz * ref[0] - dx * ref[2];
      let uz = dx * ref[1] - dy * ref[0];
      const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
      const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
      for (let s = 0; s < seg; s++) {
        const ang = (s / seg) * U.TAU;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        verts.push([
          p[0] + (ux * ca + vx * sa) * r,
          p[1] + (uy * ca + vy * sa) * r,
          p[2] + (uz * ca + vz * sa) * r,
        ]);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      for (let s = 0; s < seg; s++) {
        const s2 = (s + 1) % seg;
        quads.push([i * seg + s, i * seg + s2, (i + 1) * seg + s2, (i + 1) * seg + s]);
      }
    }
    return Geo.fromQuads(verts, quads);
  }

  /**
   * Densify a control polyline and drop it onto the terrain.
   * Points may be [x,z] (terrain-sampled) or [x,y,z] (explicit height,
   * e.g. a bridge deck); a mix of both is allowed and interpolated
   * smoothly by the CatmullRom spline.
   */
  function groundPath(pts, opts) {
    opts = opts || {};
    const closed = !!opts.closed;
    const lift = opts.lift === undefined ? 0.075 : opts.lift;
    const mixed = pts.some((p) => p.length === 3);
    const ctrl = pts.map((p) => (p.length === 3
      ? [p[0], p[1], p[2]]
      : [p[0], mixed ? heightAt(p[0], p[1]) : 0, p[1]]));
    const samples = opts.samples || Math.max(24, Math.round(pathLength(pts) / 1.4));
    const curve = new T.CatmullRomCurve3(
      ctrl.map((p) => new T.Vector3(p[0], p[1], p[2])),
      closed !== false, 'catmullrom', 0.5);
    const v = new T.Vector3();
    const out = [];
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      curve.getPointAt(t, v);
      if (mixed) out.push([v.x, v.y + lift, v.z]);
      else out.push([v.x, heightAt(v.x, v.z) + lift, v.z]);
    }
    return { pts: out, curve };
  }

  /**
   * Trace a terrain tier band into a ring of [x,z] points.
   * bandRoad(tier, opts) -> [[x,z], ...]
   * opts: { a0, a1, place(0 靠海岸 → 1 靠中心), samples, step }
   * At each angle the tier occupies one contiguous radial range; the road
   * is placed at lerp(rOuter, rInner, place). Angles where the tier is
   * absent (a bay cutting through the band) are bridged by linear
   * interpolation, so the road stays one clean loop.
   */
  function bandRoad(tier, opts) {
    opts = opts || {};
    const a0 = opts.a0 === undefined ? 0 : opts.a0;
    const a1 = opts.a1 === undefined ? U.TAU : opts.a1;
    const n = opts.samples || 56;
    const place = opts.place === undefined ? 0.5 : opts.place;
    const step = opts.step || 0.6;
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * (i / n);
      const ca = Math.cos(a), sa = Math.sin(a);
      let rMin = null, rMax = null;
      for (let r = 1; r <= 62; r += step) {
        const s = terrainSample(ca * r, sa * r);
        if (s && s.land && s.tier === tier) {
          if (rMin === null) rMin = r;
          rMax = r;
        }
      }
      pts.push(rMin !== null ? [ca * U.lerp(rMax, rMin, place), sa * U.lerp(rMax, rMin, place)] : null);
    }
    // bridge null gaps between the nearest valid points
    for (let i = 0; i < pts.length; i++) {
      if (pts[i]) continue;
      let pv = i, nv = i;
      while (pv > 0 && !pts[pv]) pv--;
      while (nv < pts.length - 1 && !pts[nv]) nv++;
      const A = pts[pv], B = pts[nv];
      if (A && B) {
        const t = (i - pv) / (nv - pv || 1);
        pts[i] = [U.lerp(A[0], B[0], t), U.lerp(A[1], B[1], t)];
      } else if (A) pts[i] = [A[0], A[1]];
      else if (B) pts[i] = [B[0], B[1]];
      else pts[i] = [0, 0];
    }
    return pts;
  }

  /** InstancedMesh helper over the current Geo.instanced signature */
  function instancedList(geo, mat, items, seed, opts) {
    opts = opts || {};
    const res = Geo.instanced({
      geo, mat, count: items.length, seed: seed || 7,
      place(i, m4, rng, p, e, s) {
        const it = items[i];
        p.set(it.p[0], it.p[1], it.p[2]);
        e.set(it.rx || 0, it.ry || 0, it.rz || 0);
        if (it.s) s.set(it.s[0], it.s[1], it.s[2]); else s.set(1, 1, 1);
      },
    });
    const mesh = res.mesh;
    if (opts.castShadow === false) mesh.castShadow = false;
    return mesh;
  }

  /* ============================================================
     The network — roads follow the island's own layout (quays,
     plateaux, ramp corridors) so they read as built, not painted.
     ============================================================ */
  const BRIDGE_DECK = 3.5;

  const NET = [
    // --- east cross street: main street → fairground shelf
    { name: 'eastSt', w: 4.0, kind: 'asphalt', walk: 0.8, zone: 'town',
      pts: [[28, 18], [32, 12], [36, 4], [36, -6], [32, -16]] },
    // --- west cross street: main street → terrace quarter
    { name: 'westSt', w: 3.8, kind: 'cobble', walk: 0.7, zone: 'town',
      pts: [[-24, 20], [-30, 14], [-36, 6], [-38, -4], [-34, -14], [-28, -22]] },
    // --- harbour ring; explicit y for the trestle deck over the bay mouth
    { name: 'quayRing', w: 4.8, kind: 'stone', walk: 1.0, zone: 'harbour', closed: true,
      pts: [
        [3.5, 16], [4.6, 23], [5.6, 31],
        [7.6, 36, 2.2], [12, 37.6, 3.1], [18, 38.2, BRIDGE_DECK],
        [24, 38.2, BRIDGE_DECK], [29, 37.4, 3.1], [31.8, 36, 2.2],
        [34.4, 31], [34.4, 23], [32, 17.6], [24, 16.8], [14, 16.4], [7, 16.2],
      ] },
    // --- fairground shelf
    { name: 'fairSt', w: 4.5, kind: 'asphalt', walk: 0.95, zone: 'fair', closed: true,
      pts: [[31, -15], [38, -13], [44.5, -7], [44.5, 1], [40, 6], [34, 4], [34, -4], [33, -10]] },
    // --- windmill track up the hill
    { name: 'knollTrack', w: 3.2, kind: 'dirt', walk: 0, zone: 'hill',
      pts: [[7, -36], [12, -33], [16, -34], [18, -37]] },
    // --- beach track along the west shore
    { name: 'beachTrack', w: 3.0, kind: 'dirt', walk: 0, zone: 'harbour',
      pts: [[-34, 19], [-38, 25], [-34, 31], [-26, 35]] },
  ];

  // fallbacks used only if island.js has not loaded yet
  const FALLBACK_MAIN = [[-32, 12], [-24, 20], [-14, 27], [-2, 31], [10, 30], [20, 25],
    [28, 18], [34, 10], [37, 0], [36, -10], [34, -16], [28, -18], [20, -18], [14, -22],
    [8, -28], [0, -32], [-8, -32], [-16, -28], [-24, -26], [-32, -20], [-36, -14], [-37, -2], [-35, 8]];
  const FALLBACK_TERRACE = [[-24, -2], [-28, -8], [-34, -14], [-38, -10], [-38, -2], [-32, 2]];

  // the island's graded ramp corridors become real streets
  const RAMP_ROADS = {
    toQuay: { w: 4.8, kind: 'stone', walk: 0.95 },
    toFair: { w: 4.5, kind: 'asphalt', walk: 0.85 },
    toTerrace: { w: 4.6, kind: 'cobble', walk: 0.95 },
  };

  /** the main square — snapped onto the main street in build() */
  let PLAZA = { x: 26, z: 14, w: 9.6, d: 7.6, rot: 0.05 };
  Roads.PLAZA = PLAZA;

  /* ============================================================
     Surfaces
     ============================================================ */
  const surfaces = {};
  function surfaceMat(kind) {
    if (surfaces[kind]) return surfaces[kind];
    let m;
    if (kind === 'cobble') m = Mat.std(0xd8d2c6, { map: cobbleTex(), rough: 0.88, name: 'roadCobble' });
    else if (kind === 'asphalt') m = Mat.std(0xccccd4, { map: asphaltTex(), rough: 0.82, name: 'roadAsphalt' });
    else if (kind === 'dirt') m = Mat.std(0xd6c3a2, { map: dirtTex(), rough: 0.95, name: 'roadDirt' });
    else m = Mat.std(P.stone, { map: cobbleTex(), rough: 0.86, name: 'roadStone' });
    surfaces[kind] = m;
    return m;
  }

  Roads.corridors = [];

  function buildRoad(spec, grp) {
    const gp = groundPath(spec.pts, { closed: spec.closed, lift: 0.075 });
    const geo = roadRibbon(gp.pts, spec.w, { tile: spec.kind === 'asphalt' ? 6 : 3.2 });
    const m = new T.Mesh(geo, surfaceMat(spec.kind));
    m.receiveShadow = true;
    m.name = 'road_' + spec.name;
    grp.add(m);

    // curbs + pavements make the street read as built
    if (spec.walk > 0) {
      const kerbMat = Mat.std(P.concrete, { rough: 0.8, side: T.DoubleSide, name: 'kerb' });
      const walkMat = Mat.std(P.stoneWarm, { map: paveTex(), rough: 0.86, name: 'pavement' });
      const n = gp.pts.length;
      for (const side of [-1, 1]) {
        const inner = [], outer = [], kerbBase = [];
        for (let i = 0; i < n; i++) {
          const p = gp.pts[i];
          const a = gp.pts[Math.max(0, i - 1)], b = gp.pts[Math.min(n - 1, i + 1)];
          let dx = b[0] - a[0], dz = b[2] - a[2];
          const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
          const nx = -dz * side, nz = dx * side;
          inner.push([p[0] + nx * (spec.w / 2 - 0.05), p[1] + 0.14, p[2] + nz * (spec.w / 2 - 0.05)]);
          outer.push([p[0] + nx * (spec.w / 2 + spec.walk), p[1] + 0.15, p[2] + nz * (spec.w / 2 + spec.walk)]);
          kerbBase.push([p[0] + nx * (spec.w / 2 - 0.02), p[1], p[2] + nz * (spec.w / 2 - 0.02)]);
        }
        // pavement slab (up-facing) + kerb face (vertical, double-sided)
        const pm = new T.Mesh(ribbonQuads(inner, outer, { tile: 2.4 }), walkMat);
        pm.receiveShadow = true;
        grp.add(pm);
        const km = new T.Mesh(verticalRibbon(kerbBase, 0.16), kerbMat);
        km.receiveShadow = true;
        grp.add(km);
      }
    }
    Roads.corridors.push({
      pts: gp.pts,
      halfW: spec.w / 2 + spec.walk + 0.4,
      roadHalf: spec.w / 2 + spec.walk,
      name: spec.name,
      tier: gp.pts[0][1],
      zone: spec.zone || 'town',
    });
    return gp;
  }

  /* ---- the main square ------------------------------------- */
  function buildPlaza(grp) {
    const y = heightAt(PLAZA.x, PLAZA.z);
    const plan = roundRectPlan(PLAZA.w, PLAZA.d, 3.2, 5);
    const geo = Geo.prism(plan, 0.16);
    // planar UVs so the fan texture maps across the whole square
    const pos = geo.attributes.position, uvA = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      uvA.setXY(i, (pos.getX(i) / PLAZA.w) + 0.5, (pos.getZ(i) / PLAZA.d) + 0.5);
    }
    uvA.needsUpdate = true;
    const m = new T.Mesh(geo, Mat.std(0xfdfbf6, { map: plazaTex(), rough: 0.86, name: 'plaza' }));
    m.position.set(PLAZA.x, y - 0.02, PLAZA.z);
    m.rotation.y = PLAZA.rot;
    m.receiveShadow = true;
    grp.add(m);

    // a raised kerb ring around it
    const ringPlan = roundRectPlan(PLAZA.w + 0.5, PLAZA.d + 0.5, 3.4, 5);
    const ring = new T.Mesh(Geo.prism(ringPlan, 0.2), Mat.std(P.stoneWarm, { rough: 0.84, name: 'plazaKerb' }));
    ring.position.set(PLAZA.x, y - 0.1, PLAZA.z);
    ring.rotation.y = PLAZA.rot;
    ring.receiveShadow = true;
    grp.add(ring);

    Roads.plazaY = y + 0.16;
    Roads.corridors.push({ pts: [[PLAZA.x, y, PLAZA.z]], halfW: 0, roadHalf: 0, name: 'plaza', tier: y });
    return { x: PLAZA.x, z: PLAZA.z, y: y + 0.16 };
  }

  /* ---- tram rails (town circuit) --------------------------- */
  function buildRails(grp, loopPts) {
    const gp = groundPath(loopPts, { closed: true, lift: 0.10 });
    const railMat = Mat.std(P.metalDark, { rough: 0.45, metal: 0.65, name: 'rail' });
    const sleeperMat = Mat.std(P.woodDark, { rough: 0.9, name: 'sleeper' });
    const gauge = 1.22;
    const n = gp.pts.length;
    for (const side of [-1, 1]) {
      const line = [];
      for (let i = 0; i < n; i++) {
        const p = gp.pts[i];
        const a = gp.pts[(i - 1 + n) % n], b = gp.pts[(i + 1) % n];
        let dx = b[0] - a[0], dz = b[2] - a[2];
        const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        line.push([p[0] - dz * (gauge / 2) * side, p[1] + 0.055, p[2] + dx * (gauge / 2) * side]);
      }
      line.push(line[0]);
      const rm = new T.Mesh(roadRibbon(line, 0.13, { tile: 4 }), railMat);
      rm.receiveShadow = true; rm.castShadow = true;
      grp.add(rm);
    }
    // sleepers (instanced)
    const trs = [];
    for (let i = 0; i < gp.pts.length; i += 3) {
      const p = gp.pts[i];
      const b = gp.pts[(i + 1) % gp.pts.length];
      trs.push({ p: [p[0], p[1] - 0.01, p[2]], ry: Math.atan2(b[0] - p[0], b[2] - p[2]) });
    }
    grp.add(instancedList(Geo.box(2.2, 0.11, 0.3), sleeperMat, trs, 9, { castShadow: false }));
    Roads.tramPath = gp.pts;
    return gp;
  }

  /* ============================================================
     Bridges & piers
     ============================================================ */
  /** stone arched bridge — origin at deck centre, spanning along X */
  function archBridge(opts) {
    opts = opts || {};
    const span = opts.span || 10, width = opts.width || 6;
    const arches = opts.arches || 1, rise = opts.rise || 1.5;
    const deckT = 0.42, pierW = (span / arches) * 0.16;
    const g = TOWN.group('bridge');
    const stone = Mat.std(opts.color || P.stone, { rough: 0.87, flat: true, name: 'bridgeStone' });
    const cope = Mat.std(P.stoneWarm, { rough: 0.82, name: 'bridgeCope' });

    const aw = span / arches;
    const archR = (aw - pierW * 2) * 0.5;
    for (let i = 0; i < arches; i++) {
      const cx = -span / 2 + aw * (i + 0.5);
      // spandrel walls with an arched opening, one per side
      const wall = Geo.archWall(aw, rise + deckT + 0.7, 0.34, archR);
      for (const side of [-1, 1]) {
        const m = new T.Mesh(wall, stone);
        m.position.set(cx, -rise - 0.1, side * (width / 2 - 0.17));
        m.castShadow = true; m.receiveShadow = true;
        g.add(m);
      }
      // barrel vault under the deck
      const vw = aw - pierW * 2;
      const vault = new T.Mesh(Geo.barrelRoof(width - 0.4, vw, vw * 0.5, 9), stone);
      vault.rotation.y = Math.PI / 2;
      vault.position.set(cx, -rise - 0.3, 0);
      vault.castShadow = true; vault.receiveShadow = true;
      g.add(vault);
    }
    // piers down to the water
    for (let i = 0; i <= arches; i++) {
      const cx = -span / 2 + aw * i;
      const ph = opts.pierDrop || 3.2;
      const pier = new T.Mesh(Geo.taperBox(pierW * 1.7, ph, width + 0.2, 1.0), stone);
      pier.position.set(cx, -rise - 0.4 - ph / 2, 0);
      pier.castShadow = true; pier.receiveShadow = true;
      g.add(pier);
    }
    // deck + parapets
    const deck = new T.Mesh(Geo.chamferBox(span + 0.6, deckT, width, 0.1), cope);
    deck.position.y = -deckT / 2;
    deck.receiveShadow = true; deck.castShadow = true;
    g.add(deck);
    for (const side of [-1, 1]) {
      const par = new T.Mesh(Geo.chamferBox(span + 0.6, 0.72, 0.36, 0.07), stone);
      par.position.set(0, 0.36, side * (width / 2 - 0.18));
      par.castShadow = true; par.receiveShadow = true;
      g.add(par);
      const cap = new T.Mesh(Geo.box(span + 0.8, 0.13, 0.5), cope);
      cap.position.set(0, 0.78, side * (width / 2 - 0.18));
      cap.castShadow = true;
      g.add(cap);
    }
    return g;
  }
  Roads.archBridge = archBridge;

  /** timber trestle bridge — for the harbour-mouth crossing */
  function timberBridge(opts) {
    opts = opts || {};
    const span = opts.span || 24, width = opts.width || 6.4, drop = opts.drop || 4.2;
    const rise = opts.rise === undefined ? 0 : opts.rise;
    const g = TOWN.group('trestle');
    const wood = Mat.std(P.woodDark, { rough: 0.9, flat: true, name: 'trestleWood' });
    const wood2 = Mat.std(P.wood, { rough: 0.88, name: 'trestleDeck' });
    const rail = Mat.std(P.wood, { rough: 0.9, side: T.DoubleSide, name: 'trestleRail' });
    const stone = Mat.std(P.stoneDark, { rough: 0.88, flat: true, name: 'trestlePier' });

    const bays = Math.max(3, Math.round(span / 5));
    for (let i = 0; i <= bays; i++) {
      const t = i / bays;
      const cx = -span / 2 + span * t;
      const hump = Math.sin(t * Math.PI) * rise;
      // trestle frame: two splayed legs + cross braces
      for (const side of [-1, 1]) {
        const legH = drop + hump;
        const leg = new T.Mesh(Geo.taperBox(0.42, legH, 0.42, 0.7), wood);
        leg.position.set(cx, -0.35 + hump - legH / 2, side * (width / 2 - 0.55));
        leg.rotation.z = side * 0.055;
        leg.castShadow = true; leg.receiveShadow = true;
        g.add(leg);
      }
      const brace = new T.Mesh(Geo.box(width - 0.7, 0.22, 0.22), wood);
      brace.position.set(cx, -1.7 + hump, 0);
      brace.castShadow = true;
      g.add(brace);
      const brace2 = new T.Mesh(Geo.box(width - 0.7, 0.2, 0.2), wood);
      brace2.position.set(cx, -3.1 + hump, 0);
      brace2.castShadow = true;
      g.add(brace2);
      if (i === 0 || i === bays) {
        const ph = drop + 1.2;
        const pier = new T.Mesh(Geo.taperBox(1.5, ph, width + 0.5, 1.0), stone);
        pier.position.set(cx, -0.4 + hump - ph / 2, 0);
        pier.castShadow = true; pier.receiveShadow = true;
        g.add(pier);
      }
    }
    // deck planks (instanced), following the hump
    const planks = [];
    const nP = Math.round(span / 0.46);
    for (let i = 0; i < nP; i++) {
      const t = (i + 0.5) / nP;
      planks.push({ p: [-span / 2 + span * t, Math.sin(t * Math.PI) * rise - 0.09, 0] });
    }
    g.add(instancedList(Geo.box(0.4, 0.18, width), wood2, planks, 21));
    // stringers
    for (const side of [-1, 1]) {
      const str = new T.Mesh(Geo.box(span, 0.3, 0.3), wood);
      str.position.set(0, -0.34, side * (width / 2 - 0.4));
      str.castShadow = true;
      g.add(str);
    }
    // railings
    for (const side of [-1, 1]) {
      const posts = [];
      const nR = Math.round(span / 1.7);
      for (let i = 0; i <= nR; i++) {
        const t = i / nR;
        posts.push({ p: [-span / 2 + span * t, Math.sin(t * Math.PI) * rise, side * (width / 2 - 0.22)] });
      }
      g.add(instancedList(
        Geo.lathe([[0.07, 0], [0.09, 0.1], [0.07, 0.95], [0.1, 1.05], [0.05, 1.15]], 6),
        wood, posts, 23));
      // handrail as a slightly humped tube
      const railPts = [];
      const nRl = 20;
      for (let i = 0; i <= nRl; i++) {
        const t = i / nRl;
        railPts.push([-span / 2 + span * t, Math.sin(t * Math.PI) * rise + 1.02, side * (width / 2 - 0.22)]);
      }
      const rm = new T.Mesh(tubePath(railPts, 0.06, 5), rail);
      rm.castShadow = true;
      g.add(rm);
    }
    return g;
  }
  Roads.timberBridge = timberBridge;

  /** timber pier / jetty — deck at y=0, piles reaching down */
  function pier(opts) {
    opts = opts || {};
    const len = opts.len || 11, width = opts.width || 3.2;
    const g = TOWN.group('pier');
    const wood = Mat.std(P.wood, { rough: 0.9, name: 'pierDeck' });
    const post = Mat.std(P.woodDark, { rough: 0.92, flat: true, name: 'pierPost' });
    // deck planks running across
    const planks = [];
    const n = Math.round(len / 0.44);
    for (let i = 0; i < n; i++) {
      planks.push({ p: [0, 0, -len / 2 + (i + 0.5) * (len / n)], s: [1, 1, 0.92 + (i % 3) * 0.04] });
    }
    g.add(instancedList(Geo.box(width, 0.16, 0.4), wood, planks, 5));
    // bearers
    for (const side of [-1, 1]) {
      const b = new T.Mesh(Geo.box(0.24, 0.26, len), post);
      b.position.set(side * (width / 2 - 0.25), -0.2, 0);
      b.castShadow = true;
      g.add(b);
    }
    // piles down into the water
    const piles = [];
    const rows = Math.max(2, Math.round(len / 2.6));
    for (let i = 0; i <= rows; i++) {
      const z = -len / 2 + (len * i) / rows;
      for (const side of [-1, 1]) {
        piles.push({ p: [side * (width / 2 - 0.2), -1.9, z], rz: 0.03 * side, s: [1, 1 + (i % 2) * 0.12, 1] });
      }
    }
    g.add(instancedList(Geo.lathe([[0.16, 0], [0.19, 0.4], [0.17, 3.6], [0.2, 3.9]], 6), post, piles, 6));
    return g;
  }
  Roads.pier = pier;

  /* ============================================================
     Static merge — collapse the direct, identity-transform road
     meshes into one mesh per material to keep draw calls low.
     Bridges/piers keep their group transforms and stay separate.
     ============================================================ */
  function mergeStatic(root) {
    const byMat = new Map();
    for (const o of root.children) {
      if (!o.isMesh || !o.geometry || !o.material) continue;
      if (o.position.x || o.position.y || o.position.z ||
          o.rotation.x || o.rotation.y || o.rotation.z ||
          o.scale.x !== 1 || o.scale.y !== 1 || o.scale.z !== 1) continue;
      const key = o.material.uuid;
      if (!byMat.has(key)) byMat.set(key, []);
      byMat.get(key).push(o);
    }
    for (const [, list] of byMat) {
      if (list.length < 2) continue;
      const merged = Geo.mergeGeometries(list.map((m) => m.geometry));
      const first = list[0];
      const nm = new T.Mesh(merged, first.material);
      nm.name = 'mergedRoads';
      nm.castShadow = first.castShadow;
      nm.receiveShadow = first.receiveShadow;
      for (const m of list) { root.remove(m); m.geometry.dispose(); }
      root.add(nm);
    }
  }

  /* ============================================================
     Public sampling
     ============================================================ */
  /**
   * sampleHeight(x,z) — height of the road surface at (x,z).
   * Returns the interpolated road height (including bridge decks)
   * when the point lies inside a road band, otherwise the terrain
   * height. Never returns NaN.
   */
  Roads.sampleHeight = function (x, z) {
    let bestD = Infinity, bestY = null;
    for (const c of Roads.corridors) {
      const pts = c.pts;
      if (!pts || pts.length < 2) continue;
      const half = c.roadHalf !== undefined ? c.roadHalf : (c.halfW || 0);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const ex = b[0] - a[0], ez = b[2] - a[2];
        const l2 = ex * ex + ez * ez;
        let t = l2 > 1e-9 ? ((x - a[0]) * ex + (z - a[2]) * ez) / l2 : 0;
        t = t < 0 ? 0 : (t > 1 ? 1 : t);
        const dx = (x - a[0]) - ex * t, dz = (z - a[2]) - ez * t;
        const d = Math.hypot(dx, dz);
        if (d <= half + 0.25 && d < bestD) {
          bestD = d;
          bestY = U.lerp(a[1], b[1], t);
        }
      }
    }
    return bestY !== null ? bestY : heightAt(x, z);
  };

  /* ============================================================
     build()
     ============================================================ */
  Roads.build = function (scene) {
    const root = TOWN.group('roads');
    const t0 = performance.now();

    // ---- terrain-faithful main roads: trace the tier bands, so the
    //      high street truly follows the town plateau (not a hand-drawn
    //      ring that drifts onto the wrong terrace).
    const TI = (TOWN.Island && TOWN.Island.TIERS) || null;
    const mainPts = TI ? bandRoad(TI.TOWN, { place: 0.5, samples: 72 }) : FALLBACK_MAIN;
    buildRoad({ name: 'mainSt', w: 6.0, kind: 'cobble', walk: 1.5, zone: 'main', closed: true, pts: mainPts }, root);
    const terracePts = TI ? bandRoad(TI.TERRACE, { place: 0.5, samples: 56 }) : FALLBACK_TERRACE;
    buildRoad({ name: 'terraceSt', w: 4.0, kind: 'cobble', walk: 0.8, zone: 'terrace', closed: true, pts: terracePts }, root);

    for (const spec of NET) buildRoad(spec, root);
    for (const r of ramps()) {
      const cfg = RAMP_ROADS[r.name];
      if (!cfg) continue;
      buildRoad({ name: 'ramp_' + r.name, w: cfg.w, kind: cfg.kind, walk: cfg.walk, zone: 'town', pts: r.pts }, root);
    }

    // snap the main square onto the high street, facing the street tangent
    if (TI && mainPts && mainPts.length) {
      let bi = 0, bd = Infinity;
      const tx = 26, tz = 14;
      for (let i = 0; i < mainPts.length; i++) {
        const dx = mainPts[i][0] - tx, dz = mainPts[i][1] - tz;
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; bi = i; }
      }
      const n = mainPts.length;
      const a = mainPts[(bi + 1) % n], b = mainPts[(bi - 1 + n) % n];
      PLAZA.x = mainPts[bi][0];
      PLAZA.z = mainPts[bi][1];
      PLAZA.rot = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2;
    }
    const plaza = buildPlaza(root);

    // ---- tram loop: the town circuit, following the main street
    const townLoopCtrl = mainPts;
    const railLoop = offsetLoop(townLoopCtrl, 1.55);
    buildRails(root, railLoop);
    const carLoop = offsetLoop(townLoopCtrl, -1.5);

    // ---- bridges
    const bridges = [];
    // harbour-mouth trestle
    {
      const b = timberBridge({ span: 24.5, width: 6.4, drop: 4.6 });
      b.position.set(19.7, BRIDGE_DECK + 0.12, 37.7);
      b.rotation.y = -0.045;
      root.add(b);
      bridges.push({ kind: 'trestle', at: [19.7, BRIDGE_DECK, 37.7] });
    }
    // brook crossings on the terrace
    {
      const y = heightAt(-28.0, 6.5);
      const b = archBridge({ span: 6.4, width: 7.4, arches: 1, rise: 1.05, pierDrop: 1.9 });
      b.position.set(-28.0, y + 0.28, 6.5);
      b.rotation.y = 0.9;
      root.add(b);
      bridges.push({ kind: 'arch', at: [-28.0, y, 6.5] });
    }
    {
      const y = heightAt(-24.2, 10.6);
      const b = archBridge({ span: 5.6, width: 6.4, arches: 1, rise: 0.95, pierDrop: 1.7 });
      b.position.set(-24.2, y + 0.26, 10.6);
      b.rotation.y = 0.35;
      root.add(b);
      bridges.push({ kind: 'arch', at: [-24.2, y, 10.6] });
    }
    // terrace footbridge over the stream
    {
      const y = heightAt(-30.5, -3.0);
      const b = archBridge({ span: 4.6, width: 3.0, arches: 1, rise: 0.8, pierDrop: 1.4, color: P.stoneWarm });
      b.position.set(-30.5, y + 0.5, -3.0);
      b.rotation.y = 0.55;
      root.add(b);
      bridges.push({ kind: 'foot', at: [-30.5, y, -3.0] });
    }
    Roads.bridges = bridges;

    // ---- piers in the harbour
    const piers = [];
    {
      const p1 = pier({ len: 12, width: 3.4 });
      p1.position.set(11.5, 1.35, 27); p1.rotation.y = Math.PI / 2 + 0.05;
      root.add(p1); piers.push([11.5, 1.35, 27]);
    }
    {
      const p2 = pier({ len: 9, width: 3.0 });
      p2.position.set(17.5, 1.35, 21.5); p2.rotation.y = 0.03;
      root.add(p2); piers.push([17.5, 1.35, 21.5]);
    }
    {
      const p3 = pier({ len: 10, width: 2.8 });
      p3.position.set(28.5, 1.35, 28); p3.rotation.y = Math.PI / 2 - 0.06;
      root.add(p3); piers.push([28.5, 1.35, 28]);
    }
    // beach jetty on the west cove
    {
      const yb = heightAt(-46, 20);
      const p4 = pier({ len: 8, width: 2.4 });
      p4.position.set(-47.5, Math.max(0.9, yb + 0.9), 20); p4.rotation.y = Math.PI / 2;
      root.add(p4); piers.push([-47.5, 1.0, 20]);
    }
    Roads.piers = piers;

    // ---- routes published for the dynamics module
    const liftPath = (pts, dy) => pts.map((p) => [
      p[0],
      (p.length === 3 ? p[1] : heightAt(p[0], p[1])) + (dy || 0),
      ptZ(p),
    ]);
    const closeLoop = (l) => { l.push(l[0]); return l; };

    const quayRingPts = NET.find((n) => n.name === 'quayRing').pts;
    const fairPts = NET.find((n) => n.name === 'fairSt').pts;
    // terracePts is the band-generated terrace ring (declared above)

    Roads.routes = {
      // vehicles keep to the outer lane, the tram to the inner rails
      townLoop: closeLoop(liftPath(carLoop, 0.16)),
      tramLoop: closeLoop(liftPath(railLoop, 0.20)),
      quayLoop: groundPath(quayRingPts, { closed: true, lift: 0.16 }).pts,
      fairLoop: groundPath(fairPts, { closed: true, lift: 0.16 }).pts,
      terraceLoop: groundPath(terracePts, { closed: true, lift: 0.16 }).pts,

      // pedestrian circuits
      plazaWalk: closeLoop((function () {
        const pts = [];
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * U.TAU;
          pts.push([PLAZA.x + Math.cos(a) * 7.4, plaza.y + 0.06, PLAZA.z + Math.sin(a) * 4.6]);
        }
        return pts;
      })()),
      mainWalk: (function () {
        const gp = groundPath(mainPts, { lift: 0.24 });
        const out = [];
        const n = gp.pts.length;
        for (let i = 0; i < n; i++) {
          const p = gp.pts[i];
          const a = gp.pts[Math.max(0, i - 1)], b = gp.pts[Math.min(n - 1, i + 1)];
          let dx = b[0] - a[0], dz = b[2] - a[2];
          const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
          out.push([p[0] - dz * 4.1, p[1], p[2] + dx * 4.1]);
        }
        for (let i = n - 1; i >= 0; i--) {
          const p = gp.pts[i];
          const a = gp.pts[Math.max(0, i - 1)], b = gp.pts[Math.min(n - 1, i + 1)];
          let dx = b[0] - a[0], dz = b[2] - a[2];
          const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
          out.push([p[0] + dz * 4.1, p[1], p[2] - dx * 4.1]);
        }
        return out;
      })(),
      quayWalk: groundPath(quayRingPts, { closed: true, lift: 0.24 }).pts,
      terraceWalk: groundPath(offsetLoop(terracePts, 3.6), { closed: true, lift: 0.24 }).pts,

      // water
      bayBoats: [[17, 0, 45], [24, 0, 43], [27.5, 0, 34], [22, 0, 28], [14.5, 0, 30], [11, 0, 40]],
      openSea: [[62, 0, 38], [70, 0, 4], [58, 0, -32], [22, 0, -56], [-26, 0, -58],
        [-62, 0, -26], [-68, 0, 16], [-44, 0, 50], [4, 0, 62], [40, 0, 56]],
    };

    // collapse the street surfaces, kerbs, pavements and rails
    mergeStatic(root);

    if (scene) scene.add(root);
    Roads.root = root;
    Roads.buildMs = performance.now() - t0;
    Roads.stats = {
      corridors: Roads.corridors.length,
      routes: Object.keys(Roads.routes).length,
      bridges: bridges.length,
      piers: piers.length,
    };
    console.log('[TOWN] roads built in ' + Roads.buildMs.toFixed(0) + 'ms · ' +
      Roads.corridors.length + ' corridors · ' + Roads.stats.routes + ' routes');
    return root;
  };

  /* probe/debug handles (pure math, no DOM) */
  Roads._test = {
    roundRectPlan,
    offsetLoop,
    pathLength,
    bandRoad,
    ribbonSign(left, right) {
      // Y of the normal of the ribbon's first emitted triangle
      // (right[0], left[0], left[1]); > 0 means the ribbon faces up.
      const ax = right[0][0], az = right[0][2];
      const bx = left[0][0], bz = left[0][2];
      const cx = left[1][0], cz = left[1][2];
      return (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    },
  };

  console.log('[TOWN] roads ready');
})(window);
