// WS.Main：引导与主循环
(function (WS) {
  'use strict';
  const T = THREE;

  function boot() {
    // —— 渲染器（AA 仅 high 档开启；软渲染环境开 AA 易触发 WebGL 上下文丢失）——
    const renderer = new T.WebGLRenderer({ antialias: WS.Env.quality === 'high', powerPreference: 'default' });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    document.getElementById('app').appendChild(renderer.domElement);

    WS.Quality.apply(renderer);
    // 着色器错误捕获（可观测性）
    renderer.debug.onShaderError = (gl, program, vs, fs) => {
      const info = (gl.getProgramInfoLog(program) || '').trim();
      const vsl = (gl.getShaderInfoLog(vs) || '').trim();
      const fsl = (gl.getShaderInfoLog(fs) || '').trim();
      const msg = 'shader: ' + info + ' | vs: ' + vsl + ' | fs: ' + fsl;
      window.__diag.errors.push(msg);
      if (window.showErr) window.showErr(msg);
      console.error(msg);
    };
    if (WS.Quality.bloom) {
      renderer.toneMapping = T.NoToneMapping;
      renderer.outputColorSpace = T.LinearSRGBColorSpace;
      WS.Post.build();
    } else {
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.outputColorSpace = T.SRGBColorSpace;
    }

    // —— 场景与相机 ——
    const scene = new T.Scene();
    scene.background = new T.Color(0x0a111a);
    scene.fog = new T.FogExp2(0x0d1330, 0.011);
    const camera = new T.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 400);
    camera.position.set(20, 18, 32);

    // —— 灯光 ——
    scene.add(new T.HemisphereLight(0x9fc4e8, 0x1a2230, 0.9));
    const sun = new T.DirectionalLight(0xffffff, 1.3);
    sun.position.set(24, 34, 18);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -40; sun.shadow.camera.right = 40;
    sun.shadow.camera.top = 40; sun.shadow.camera.bottom = -40;
    sun.shadow.camera.far = 120;
    scene.add(sun);
    scene.add(new T.AmbientLight(0x223044, 0.6));

    // —— 世界 ——
    scene.add(WS.Floor.build());
    WS.Stations.build(scene);
    WS.Conveyor.build(scene);
    WS.AGV.build(scene);
    WS.Board.build(scene);
    WS.Alarm.build(scene);

    // —— 交互与 UI ——
    WS.Controls.attach(camera, renderer.domElement);
    const hudEl = document.getElementById('hud');
    WS.Label.build(document.getElementById('labels'));
    WS.HUD.build(hudEl);
    WS.Detail.build(hudEl);

    // 点击拾取
    const ray = new T.Raycaster();
    const ndc = new T.Vector2();
    renderer.domElement.addEventListener('click', (e) => {
      ndc.x = (e.clientX / window.innerWidth) * 2 - 1;
      ndc.y = -(e.clientY / window.innerHeight) * 2 + 1;
      ray.setFromCamera(ndc, camera);
      const hits = ray.intersectObjects(scene.children, true);
      for (const h of hits) {
        let o = h.object;
        while (o) {
          if (o.userData && o.userData.station) { WS.Detail.show(o.userData.id); return; }
          o = o.parent;
        }
      }
      WS.Detail.hide();
    });

    // 键盘
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') { e.preventDefault(); WS.setPaused(!WS.Env.paused); }
      if (e.key === 'Escape') { WS.Detail.hide(); WS.Controls.reset(); }
    });

    // —— 初始化模拟 ——
    WS.Sim.setup(WS.Env.seed);
    WS.Conveyor.reset();

    // —— 调试句柄 ——
    window.__ws = {
      renderer, scene, camera, Env: WS.Env, Controls: WS.Controls,
      sim: WS.Sim, setPaused: WS.setPaused, injectFault: WS.Sim.injectFault,
      reset() { WS.Sim.reset(); WS.Conveyor.reset(); },
      quality: WS.Quality,
    };

    // —— 主循环（分级 Ticker）——
    WS.Ticker.add((dt) => WS.Sim.tick(dt), 'dynamic');
    WS.Ticker.add((dt) => WS.Conveyor.update(dt), 'dynamic');
    WS.Ticker.add((dt) => WS.AGV.update(dt), 'dynamic');
    WS.Ticker.add((dt, t) => WS.Stations.update(dt, t), 'dynamic');
    WS.Ticker.add((dt, t) => WS.Alarm.update(t), 'dynamic');
    WS.Ticker.add((dt, t) => WS.Board.update(t), 'dynamic');
    WS.Ticker.add((dt) => WS.Controls.update(dt), 'always');
    WS.Ticker.add(() => WS.Label.update(camera), 'always');
    WS.Ticker.add(() => WS.HUD.update(), 'always');

    let last = performance.now();
    renderer.setAnimationLoop(() => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!WS.Env.paused) WS.Env.time += dt;
      WS.Ticker.update(dt, WS.Env.time);
      if (WS.Post.enabled && WS.Post.quad) WS.Post.render(renderer, scene, camera);
      else renderer.render(scene, camera);
    });

    // —— 尺寸自适应 ——
    function onResize() {
      const w = window.innerWidth, h = window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (WS.Post.enabled && WS.Post.quad) WS.Post.resize(w, h);
    }
    window.addEventListener('resize', onResize);

    WS.Main.ready = true;
  }

  WS.Main = { boot, ready: false };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.WS = window.WS || {});
