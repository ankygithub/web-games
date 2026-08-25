// WS.Board：中央看板大屏（CanvasTexture，低频刷新）
(function (WS) {
  'use strict';
  const T = THREE;
  const Board = {
    mesh: null, tex: null, _last: -1, _ctx: null,
    build(scene) {
      const canvas = document.createElement('canvas');
      canvas.width = 512; canvas.height = 256;
      const ctx = canvas.getContext('2d');
      Board._ctx = ctx;
      Board._draw(ctx, 0, 0, 0, 0, 0);
      const tex = new T.CanvasTexture(canvas);
      tex.anisotropy = 4;
      Board.tex = tex;
      const mesh = new T.Mesh(new T.PlaneGeometry(9, 4.5), new T.MeshBasicMaterial({ map: tex }));
      mesh.position.copy(new T.Vector3().fromArray(WS.Layout.board.pos));
      mesh.rotation.x = -0.55;
      Board.mesh = mesh;
      scene.add(mesh);
    },
    _draw(ctx, oee, prod, wip, alarms, msg) {
      const w = 512, h = 256;
      ctx.fillStyle = '#0b1520'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#2c9fd8'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, w - 4, h - 4);
      ctx.fillStyle = '#4dd8ff'; ctx.font = 'bold 30px "Microsoft YaHei", sans-serif';
      ctx.fillText('智慧车间 · 生产看板', 20, 46);
      ctx.fillStyle = '#dfe9f5'; ctx.font = '22px "Microsoft YaHei", sans-serif';
      ctx.fillText('OEE  ' + oee.toFixed(1) + '%', 20, 100);
      ctx.fillText('产量  ' + prod, 230, 100);
      ctx.fillText('WIP   ' + wip, 20, 150);
      ctx.fillText('告警  ' + alarms, 230, 150);
      ctx.fillStyle = '#ffb3b3'; ctx.font = '18px "Microsoft YaHei", sans-serif';
      ctx.fillText(msg || '', 20, 200);
    },
    update(t) {
      if (t - Board._last < 0.5) return;
      Board._last = t;
      const m = WS.Sim.metrics;
      const last = WS.Sim.alarms[WS.Sim.alarms.length - 1];
      Board._draw(Board._ctx, m.oee * 100, Math.round(m.production), m.wip, WS.Sim.alarms.length, last ? '最近：' + last.msg : '');
      Board.tex.needsUpdate = true;
    },
    probe() { return { asserts: { built: !!Board.mesh } }; },
  };
  WS.Board = Board;
})(window.WS = window.WS || {});
