// WS.Sim：确定性模拟器（状态机 / 指标 / 告警）
(function (WS) {
  'use strict';
  const COLORS = {
    run: 0x37d67a, idle: 0xffc14d, fault: 0xff5d5d, alarm: 0xff5d5d, offline: 0x7f8ea3,
  };
  const Sim = {
    seed: WS.Env.seed,
    stations: [],
    alarms: [],
    metrics: { production: 0, cycleAvg: 0, oee: 1, wip: 0, faultTime: 0 },
    _simT: 0,
    _rng: null,
    setup(seed) {
      Sim.seed = seed >>> 0;
      Sim._simT = 0;
      Sim.alarms.length = 0;
      Sim.metrics = { production: 0, cycleAvg: 0, oee: 1, wip: 0, faultTime: 0 };
      Sim.stations = WS.Layout.line.map(n => ({
        id: n.id, kind: n.kind, name: n.name, cycle: n.cycle,
        status: (n.kind === 'raw' || n.kind === 'fin') ? 'idle' : 'run',
        processing: false,
        _cycleProg: 0,
        _faultT: 0, _nextFaultAt: Infinity, _faultCount: 0, _alarm: false,
      }));
      // 故障计划：独立种子保证与主 RNG 解耦，且逐位可复现
      const rng = WS.U.makeRng((seed ^ 0x9e37) >>> 0);
      for (const st of Sim.stations) {
        st._nextFaultAt = 14 + rng() * 40;
        st._faultDur = 3 + rng() * 5;
        st._alarm = rng() < 0.25;
      }
      Sim._rng = WS.U.makeRng(seed >>> 0);
    },
    reset() { Sim.setup(Sim.seed); },
    tick(dt) {
      if (dt <= 0) return;
      Sim._simT += dt;
      WS.Env.time = Sim._simT;
      const simT = Sim._simT;
      let runFrac = 0, total = Sim.stations.length;
      for (const st of Sim.stations) {
        // 故障调度：按计划时刻进入故障/告警
        if (st._faultCount < 6 && simT >= st._nextFaultAt && st.status === 'run') {
          st.status = st._alarm ? 'alarm' : 'fault';
          st._faultT = st._faultDur;
          st._faultCount++;
          Sim.alarms.push({ t: simT, id: st.id, msg: (st._alarm ? '严重告警' : '故障') + '：' + st.name });
          st._nextFaultAt = simT + st._faultDur + (18 + Sim._rng() * 40);
        }
        if (st.status === 'fault' || st.status === 'alarm') {
          st._faultT -= dt;
          if (st._faultT <= 0) st.status = 'run';
          continue;
        }
        if (st.status === 'run') {
          if (st.processing) {
            st._cycleProg += dt / st.cycle;
            if (st._cycleProg >= 1) {
              st._cycleProg = 0;
              Sim.metrics.production += 1;
            }
            runFrac++;
          }
        }
      }
      Sim.metrics.oee = total ? runFrac / total : 1;
      if (Sim.alarms.length > 40) Sim.alarms.splice(0, Sim.alarms.length - 40);
    },
    getStation(id) {
      const i = WS.Layout.stationIndex[id];
      return Sim.stations[i];
    },
    statusColor(status) { return COLORS[status] || COLORS.idle; },
    injectFault(id) {
      const st = Sim.getStation(id);
      if (st) {
        st.status = 'fault';
        st._faultT = 6;
        Sim.alarms.push({ t: Sim._simT, id: id, msg: '手动注入故障：' + st.name });
      }
    },
    probe() {
      return {
        asserts: {
          stationCount: Sim.stations.length === WS.Layout.line.length,
          noNaN: Sim.alarms.every(a => isFinite(a.t)) && Object.values(Sim.metrics).every(v => isFinite(v)),
        },
      };
    },
  };
  WS.Sim = Sim;
})(window.WS = window.WS || {});
