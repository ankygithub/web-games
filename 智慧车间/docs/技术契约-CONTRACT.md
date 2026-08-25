# 智慧车间 · 技术契约（CONTRACT）

> 版本：v1.0（2026-08-25）｜上游：设计文档 v1.0
> 本文档定义"怎么做"：工程形态、模块边界、数据契约、代码约定。

---

## 1. 引擎与工程形态

| 项 | 取值 |
|---|---|
| 渲染引擎 | Three.js r152（WebGL2），`T.REVISION === 152` |
| 引入方式 | 本地 `vendor/three.min.js` 经典 `<script>`（非 ES Module） |
| 全局命名空间 | `WS.*`（每文件一个领域模块） |
| 数学/随机 | `WS.U`（clamp/lerp/rng/mulberry32） |
| 材质 | `WS.Mat` 注册表 key 缓存共享 |
| 共享状态 | `WS.Uniforms` 单实例 + `WS.Env` |
| 帧循环 | `renderer.setAnimationLoop` + `WS.Ticker`（`{always}` 分层） |

## 2. 目录结构

```
智慧车间/
├─ index.html            # script 顺序 = 依赖 DAG
├─ server.mjs            # Node 零依赖静态服务器（默认 8017，PORT 可覆盖）
├─ 启动.bat              # 一键启动 + 打开浏览器
├─ vendor/three.min.js   # 本地 r152
├─ src/
│  ├─ main.js            # 引导：renderer/scene/cam/loop
│  ├─ core/
│  │  ├─ geo.js          # 几何工具（合并/实例化）
│  │  ├─ mat.js          # 材质注册表
│  │  └─ ticker.js       # 分级 Ticker
│  ├─ data/
│  │  ├─ layout.js       # LAYOUT 数据表（唯一真源）
│  │  └─ sim.js          # 确定性模拟器（状态机/指标/告警）
│  ├─ world/
│  │  ├─ floor.js        # 厂房地面/分区/网格
│  │  ├─ stations.js     # 各工位装配（消费 layout）+ 状态灯 + 机械臂动画（原 robots.js 并入此模块）
│  │  ├─ conveyor.js     # 传送带 + 托盘物料流
│  │  ├─ agv.js          # AGV 巡线
│  │  └─ board.js        # 看板大屏
│  ├─ ui/
│  │  ├─ hud.js          # 中央看板 HTML overlay
│  │  ├─ detail.js       # 点击详情卡
│  │  └─ label.js        # 设备铭牌
│  ├─ fx/
│  │  ├─ postfx.js       # 泛光/ACES/雾
│  │  └─ alarm.js        # 告警粒子/光柱
│  ├─ controls.js        # OrbitControls 风格环绕控制 + 聚焦
│  ├─ quality.js         # 质量档 + URL 参数 + 调试句柄
│  └─ tests/qa.py        # 无头 QA（Python Playwright，--round 1|2）
└─ docs/                 # 全部文档 + 系统示意图.svg
```

## 3. 模块依赖 DAG（加载顺序）

```
geo → mat → ticker → layout → sim
      → floor → stations → robots → conveyor → agv → board
      → controls → postfx → alarm → hud → detail → label → main
```

> ⚠️ r152 陷阱：所有跨模块引用**运行时惰性读 `WS.Y`**，加载期不要 `const X = WS.Y` 捕获未加载依赖。

## 4. 核心数据契约

### 4.1 `LAYOUT`（layout.js，唯一真源）

```js
WS.Layout = {
  floor: { w: 60, d: 40, gridColor: 0x1b2430, zoneColors: {...} },
  line:  [ { id, kind, pos:[x,y,z], rot, next } ... ],   // 7 工位
  conveyor: [ { from, to, controlPts:[[x,z]...] } ... ],
  agvPath:  [ [x,z] ... ],
  board:  { pos:[x,y,z], size:[w,h] },
  shift:  { period: 120 },
}
```

### 4.2 设备状态机（sim.js）

```
状态：idle | run | fault | alarm | offline
灯色：run=绿  idle=黄  fault=红  alarm=红闪  offline=灰
接口：WS.Sim.setup(seed); WS.Sim.tick(dt, t); WS.Sim.metrics; WS.Sim.getStation(id)
```

### 4.3 每设备 `userData`

```js
{ id:'cnc1', kind:'cnc', name:'数控加工中心 #1', station:true }
// 点击拾取：Raycaster → resolve(userData) → 详情卡
```

## 5. 代码约定

- 命名有意义避免缩写；中文注释解释**为什么**而非做什么
- 确定性随机只用 `WS.U.rng(seed)`（mulberry32），禁止裸 `Math.random()`
- 静态物体 `matrixAutoUpdate=false`；动态件（Points/InstancedMesh/移动件）`frustumCulled=false`
- 几何旋转用 `geo.rotateX/Y/Z`（r152 无 `geo.rotation`）
- 材质一律走 `WS.Mat.std(color, opts)` 注册表
- 每模块文件末尾附 `probe()`：返回 `{ asserts:{...}, budget, summary }`

## 6. 调试与可观测性

- `window.__ws = { renderer, scene, cam, sim, setPaused, capture, ... }`
- `renderer.debug.onShaderError` 捕获 GLSL 错误并显示在页面
- URL 参数：`?seed=` `?q=low|medium|high` `?paused=1`
