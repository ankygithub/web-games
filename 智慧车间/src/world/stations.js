// WS.Stations：全部工位建模 + 状态灯 + 机械动画
(function (WS) {
  'use strict';
  const T = THREE;
  const Stations = {
    map: new Map(),   // id -> 工位 Group
    scene: null,
    build(scene) {
      Stations.scene = scene;
      const line = WS.Layout.line;
      for (const node of line) {
        const grp = Stations.buildOne(node);
        Stations.map.set(node.id, grp);
        scene.add(grp);
      }
    },
    buildOne(node) {
      const g = new T.Group();
      g.position.set(node.pos[0], 0, node.pos[2]);
      g.userData = { id: node.id, kind: node.kind, name: node.name, station: true, anim: null };
      // 底台
      const base = new T.Mesh(
        new T.BoxGeometry(5.2, 0.35, 3.4),
        WS.Mat.std(0x1d2b3d, { rough: 0.8, metal: 0.1 })
      );
      base.position.y = 0.175;
      base.receiveShadow = true;
      base.castShadow = true;
      g.add(base);
      // 各类型主体
      const fn = Stations['build_' + node.kind];
      if (fn) fn.call(Stations, g, node);
      // 状态灯柱 + 灯球（加大 + 光晕，保证远距离可见）
      const pole = new T.Mesh(
        new T.CylinderGeometry(0.06, 0.1, 0.9, 8),
        WS.Mat.std(0x222b38, { rough: 0.5, metal: 0.4 })
      );
      pole.position.set(1.9, 1.35, 0.6);
      const bulb = new T.Mesh(
        new T.SphereGeometry(0.32, 12, 12),
        new T.MeshBasicMaterial({ color: 0x37d67a })
      );
      bulb.position.set(1.9, 1.95, 0.6);
      const halo = new T.Mesh(
        new T.SphereGeometry(0.62, 12, 12),
        new T.MeshBasicMaterial({ color: 0x37d67a, transparent: true, opacity: 0.22 })
      );
      halo.position.set(1.9, 1.95, 0.6);
      g.add(pole, bulb, halo);
      g.userData.lamp = bulb;
      g.userData.halo = halo;
      return g;
    },
    // —— 各工位主体 ——
    build_raw(g) {
      const shed = new T.Mesh(new T.BoxGeometry(3.6, 2.4, 3), WS.Mat.std(0x2b3a52, { rough: 0.7 }));
      shed.position.y = 1.55; shed.castShadow = true; g.add(shed);
      const roof = new T.Mesh(new T.ConeGeometry(2.6, 1.1, 4), WS.Mat.std(0x3a4c66, { rough: 0.6, flat: true }));
      roof.rotation.y = Math.PI / 4; roof.position.y = 3.3; roof.castShadow = true; g.add(roof);
      for (let i = 0; i < 3; i++) {
        const box = new T.Mesh(new T.BoxGeometry(0.8, 0.8, 0.8), WS.Mat.std(0x8a6a3b, { rough: 0.9 }));
        box.position.set(-1.2 + i * 1.2, 0.4, 0);
        box.castShadow = true; g.add(box);
      }
    },
    build_load(g) {
      for (const z of [-1.1, 1.1]) {
        const post = new T.Mesh(new T.BoxGeometry(0.3, 3.4, 0.3), WS.Mat.std(0x2c4a6b, { metal: 0.4 }));
        post.position.set(-1.4, 1.7, z); post.castShadow = true; g.add(post);
      }
      const beam = new T.Mesh(new T.BoxGeometry(3.6, 0.3, 0.35), WS.Mat.std(0x2c4a6b, { metal: 0.4 }));
      beam.position.set(-1.4, 3.4, 0); beam.castShadow = true; g.add(beam);
      const slide = new T.Group();
      const arm = new T.Mesh(new T.BoxGeometry(0.28, 1.8, 0.28), WS.Mat.std(0x4a6a8f, { metal: 0.5 }));
      arm.position.y = -0.9; arm.castShadow = true; slide.add(arm);
      const grip = new T.Mesh(new T.BoxGeometry(0.5, 0.18, 0.5), WS.Mat.std(0x8fb8d9, { metal: 0.6 }));
      grip.position.y = -1.8; slide.add(grip);
      slide.position.set(-1.4, 3.2, 0);
      g.add(slide);
      g.userData.anim = { slide, baseY: 3.2, kind: 'gantry' };
    },
    build_cnc(g) {
      const body = new T.Mesh(new T.BoxGeometry(2.6, 2.1, 2.2), WS.Mat.std(0x2c3e56, { metal: 0.35 }));
      body.position.y = 1.4; body.castShadow = true; g.add(body);
      const door = new T.Mesh(new T.BoxGeometry(0.12, 1.5, 1.5), WS.Mat.std(0x3e5a78, { metal: 0.4, rough: 0.5 }));
      door.position.set(1.31, 1.8, 0); door.castShadow = true; g.add(door);
      const spindle = new T.Mesh(new T.CylinderGeometry(0.3, 0.3, 1.2, 16), WS.Mat.std(0x9fb2c8, { metal: 0.7 }));
      spindle.position.set(0, 1.25, 0); spindle.castShadow = true; g.add(spindle);
      g.userData.anim = { door, spindle, kind: 'cnc' };
    },
    build_qc(g) {
      const table = new T.Mesh(new T.BoxGeometry(2.6, 0.9, 1.8), WS.Mat.std(0x2c3e56, { metal: 0.3 }));
      table.position.y = 0.8; table.castShadow = true; g.add(table);
      const arm = new T.Mesh(new T.BoxGeometry(0.24, 1.4, 0.24), WS.Mat.std(0x4a6a8f, { metal: 0.5 }));
      arm.position.set(1.1, 1.75, 0); arm.castShadow = true; g.add(arm);
      const lens = new T.Mesh(new T.TorusGeometry(0.28, 0.08, 8, 20), WS.Mat.std(0x37d67a, { metal: 0.4 }));
      lens.position.set(1.1, 2.3, 0); lens.rotation.x = Math.PI / 2; g.add(lens);
      g.userData.anim = { arm, kind: 'qc' };
    },
    build_asm(g) {
      const base = new T.Mesh(new T.CylinderGeometry(0.7, 0.9, 0.8, 16), WS.Mat.std(0x3a4c66, { metal: 0.5 }));
      base.position.y = 0.75; base.castShadow = true; g.add(base);
      const shoulder = new T.Group(); shoulder.position.y = 1.15;
      const upper = new T.Mesh(new T.BoxGeometry(0.36, 1.2, 0.36), WS.Mat.std(0x2c9fd8, { metal: 0.5 }));
      upper.position.y = 0.6; upper.castShadow = true; shoulder.add(upper);
      const elbow = new T.Group(); elbow.position.y = 1.2;
      const fore = new T.Mesh(new T.BoxGeometry(0.3, 1.0, 0.3), WS.Mat.std(0x8fb8d9, { metal: 0.6 }));
      fore.position.y = 0.5; fore.castShadow = true; elbow.add(fore);
      const wrist = new T.Mesh(new T.BoxGeometry(0.3, 0.3, 0.3), WS.Mat.std(0x4a6a8f, { metal: 0.6 }));
      wrist.position.y = 1.05; elbow.add(wrist);
      shoulder.add(elbow);
      g.add(shoulder);
      g.userData.anim = { shoulder, elbow, baseR: 0, kind: 'asm' };
    },
    build_pal(g) {
      const plat = new T.Mesh(new T.BoxGeometry(3.0, 0.6, 2.6), WS.Mat.std(0x2c3e56, { metal: 0.35 }));
      plat.position.y = 0.65; plat.castShadow = true; g.add(plat);
      for (let i = 0; i < 3; i++) {
        const tray = new T.Mesh(new T.BoxGeometry(1.0, 0.15, 0.8), WS.Mat.std(0x8a6a3b, { rough: 0.9 }));
        tray.position.set(0, 1.2 + i * 0.28, 0); tray.castShadow = true; g.add(tray);
      }
    },
    build_fin(g) {
      const rack = new T.Mesh(new T.BoxGeometry(3.4, 2.6, 1.6), WS.Mat.std(0x2b3a52, { metal: 0.35 }));
      rack.position.y = 1.65; rack.castShadow = true; g.add(rack);
      for (let i = 0; i < 3; i++) {
        const s = new T.Mesh(new T.BoxGeometry(3.42, 0.08, 1.62), WS.Mat.std(0x3e5a78, { metal: 0.4 }));
        s.position.set(0, 0.95 + i * 0.8, 0); g.add(s);
      }
      for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) {
        const crate = new T.Mesh(new T.BoxGeometry(0.7, 0.5, 0.5), WS.Mat.std(0x6a7a52, { rough: 0.9 }));
        crate.position.set(-1.1 + c * 1.1, 1.35 + r * 0.85, 0); crate.castShadow = true; g.add(crate);
      }
    },
    // —— 每帧更新：状态灯 + 机械动画 ——
    update(dt, t) {
      for (const [id, grp] of Stations.map) {
        const st = WS.Sim.getStation(id);
        const status = st ? st.status : 'idle';
        const processing = st ? st.processing : false;
        const bulb = grp.userData.lamp;
        if (bulb) {
          const col = WS.Sim.statusColor(status);
          const flash = status === 'alarm' && ((t * 6) | 0) % 2 === 0;
          bulb.material.color.setHex(flash ? 0xffffff : col);
          const halo = grp.userData.halo;
          if (halo) halo.material.color.setHex(flash ? 0xffffff : col);
        }
        const a = grp.userData.anim;
        if (!a) continue;
        const run = processing || status === 'run';
        if (a.kind === 'gantry') {
          const phase = processing ? Math.abs(Math.sin(t * 2.0)) : 0;
          a.slide.position.y = a.baseY - 1.6 * phase;
        } else if (a.kind === 'cnc') {
          a.door.rotation.y = processing ? 0.9 : 0;
          a.spindle.rotation.y += dt * (run ? 3 : 0);
        } else if (a.kind === 'asm') {
          a.baseR += dt * (run ? 1.2 : 0);
          a.shoulder.rotation.y = a.baseR;
          const s = Math.sin(t * 2.2);
          a.shoulder.rotation.z = s * (processing ? 0.8 : 0.15);
          a.elbow.rotation.z = -s * (processing ? 1.1 : 0.2) - 0.4;
        } else if (a.kind === 'qc') {
          a.arm.rotation.z = Math.sin(t * 2.0) * (processing ? 0.6 : 0.1);
        }
      }
    },
    focus(id) {
      const grp = Stations.map.get(id);
      return grp ? grp.position.clone() : null;
    },
    probe() {
      return { asserts: { stationCount: Stations.map.size === WS.Layout.line.length } };
    },
  };
  WS.Stations = Stations;
})(window.WS = window.WS || {});
