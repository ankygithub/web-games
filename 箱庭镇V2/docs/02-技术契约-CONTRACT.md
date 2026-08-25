# 02 · 技术契约（CONTRACT / L1）— 九层台地·星屿箱庭

> 本文是**所有模块 Agent 必须遵守的硬性约定**。开工前先读本文；任何模块与本文冲突时，以本文为准（或先提修改契约再改代码）。
> 本文在 V1（箱庭小镇）契约基础上演进，继承已验证条款（资产工厂、反立方体、材质纪律、Ticker、渲染工程、绕序、音频、预算），并新增 **时间 / NPC / 点击交互 / 收集 / 天气 / 季节 / 水系新拓扑 / 火车新特性** 专项契约。

## 0. 命名空间与模块边界

- 全局命名空间 `TOWN`（`window.TOWN`），经典 IIFE + `'use strict'`，**不使用 ES Module**（保持 `file://` 可运行）。
- 每个文件一个领域模块，只通过 `TOWN.*` 暴露接口；模块间不直接相互 require 源码，只读共享状态 `TOWN.Env` / `TOWN.Stage` / `TOWN.Palette` / `TOWN.Mat`。

| 模块 | 职责 | 独占权 |
|---|---|---|
| core.js | 命名空间/U(PRNG)/噪声/调色板/Mat 注册表/Tex/Env/Ticker/Stage/halo | 全局基础设施 |
| geo.js | 几何库（chamferBox/屋顶/lathe/楼梯/merge/挤出） | 几何原语 |
| controls.js | 轨道相机 + 机位/聚焦/环绕 | 输入处理 + 相机目标状态 |
| sky.js | 昼夜状态机 + 着色器穹顶 + 日月/云/PMREM + **星空/流星** | 唯一可写 GLSL 的模块 |
| island.js | 大岛高度场 + 海面 + 远处小岛 + `sample(x,z)` | 地形高度函数 |
| terraces.js | 九层台地规划：`zones` 数据表 + 挡土墙/崖壁/台阶 + `zoneAt(x,z)` | 台地分区决策 |
| water.js | 三级跌水：山泉源 + 溪流/瀑布/磨坊潭/河口 + 水车 + 水雾 | 流水系统 |
| roads.js | 街道/广场/桥 + 盘山环路 `routes` + 高架桥墩 | 路线数据 |
| nature.js | 植被（树冠摆动）+ 岩石 + 麦田（麦浪 Shader）+ 野花 + 青苔 | 植物与地形装饰 |
| props.js | 街道设施/市集/码头/花园 + 旗帜/晾衣绳/彩旗/遮阳伞（飘动） | 可动装饰 |
| buildings_home.js | 民居/商铺（窗、烟囱、阳台、常春藤挂点） | — |
| buildings_civic.js | 地标：市政厅+四面钟楼、车站、灯塔、山顶游乐场/旋转餐厅/天文台、鸟居 | 地标结构与可开合件 |
| train.js | 蒸汽小火车：轨道曲线 + 桥墩 + 机车/车厢 + 活塞 + 白烟 + 隧道 + 车站停靠 | 火车系统 |
| dynamics.js | 交通/帆船/热气球/海鸥/旋转件（风车/摩天轮/木马）+ 水车联动 | 机械运动 |
| **npc.js** | **职业 NPC（渔夫/画家/小孩）+ 小狗跟随 + 羊群/牧羊犬 + 广场鸽**（Waypoints） | NPC 行为逻辑 |
| **interact.js** | **点击交互**：Raycaster 命中表 + 单一反馈队列（≤2s） | 点击反馈调度 |
| **collect.js** | **漂流瓶 / 星光碎片 / 收集计数 / 天文台探照灯** | 收集进度状态 |
| **weather.js** | **丁达尔 / 低云带 / 晨雾 / 满月月光大道 / 彩虹** 事件调度 | 大气事件 |
| **season.js** | **季节主题**（春节/夏日祭/秋收/雪境）+ 装饰/粒子切换 | 季节状态 |
| fx.js | 粒子（烟/萤火/流星/瀑布水花/水母/波光/花瓣/鞭炮/雪花…） | 粒子 |
| layout.js | 放置引擎 + 分区规划（按 `Terrace.zones`） | 摆放决策 |
| audio/bus.js | 音频总线 + master + 混响 | **AudioContext 拥有者** |
| audio/env.js | 海港环境声（海浪/海风/瀑布）+ 距离衰减 | 环境声 |
| audio/music.js | 生成式音乐 + 事件音效（钟声/汽笛/雾笛/风铃…） | 音乐调度 |
| app.js | 集成 + UI（毛玻璃四角）+ 主循环 + QA 接口 | 统一装配与事件编排（controls 双击 / interact 点击由 app 装配时注册） |

## 1. 资产工厂统一签名（继承 V1）

```js
// f(opts) -> THREE.Group
//  · 原点 = 脚印中心，y=0 落地；+Z 正面
//  · userData：{ footprint:{w,d}, height, kind, interact?:'clock'|'ferris'|... }
//  · opts 全部默认值；opts.seed 驱动随机（U.rng(seed)），确定性
//  · 可交互对象在 userData.interact 打标（interact.js 读取）
TOWN.Props.bench = function (opts) { /* ... */ return group; };
```

- **绝对坐标工厂**（fx、dynamics 路由类、火车、水泉等）文档头声明 `ABSOLUTE`，返回 group 留世界原点，内部携带世界坐标。
- 几何缓存：同参数只构建一次几何，存入模块级 `Map`/`GC`。

## 2. 反立方体美学规则（继承 V1）

- 主体积禁止裸 BoxGeometry：用 `Geo.chamferBox / taperBox / prism / lathe / taperTower / archWall` 或顶点噪声变形。
- 裸 BoxGeometry 只允许细件：窗台、木板、栏杆、台阶、标牌、货箱、枕木、鱼箱、陶罐等。
- 植被同源：树干 lathe，树冠噪声变形球体/半球（蓬松云朵形）。

## 3. 材质 / 纹理纪律（继承 V1）

- 所有材质走 `TOWN.Mat` 注册表，按 key 缓存共享；每模块 ≤ **24 材质**（key 带模块前缀）。
- 窗户/灯：`Mat.window(group)` 8 组错峰（含永不亮组）、`Mat.lamp()`、`TOWN.halo()`。**禁止资产工厂 new 真实点光源**（全项目 **动态 PointLight ≤ 5**，仅灯塔/喷泉/天文台探照灯等允许注册进 `Stage.nightLights`）。
- 程序化纹理：`TOWN.Tex.canvas(key,w,h,draw,opts)` 缓存 CanvasTexture，anisotropy=4。
- **装饰颜色基调**：每层台地一个 accent 色（`Palette.zone[zoneId]`），静态装饰与建筑共用。

## 4. 动态系统（Ticker）纪律（继承 V1 + 扩充）

- 每类系统只注册一个 Ticker：`dyn-traffic / dyn-life / dyn-train / dyn-rides / dyn-water / dyn-wind / fx-* / npc-* / clock / lighthouse / interact / collect / weather / season`。
- **API 继承 V1**：`TOWN.Ticker.add(fn, name, opts)`（`name` 见上表）/ `clear()`；**不使用 `register`/`unregister`**（V1 无此 API，出错时置 `enabled=false` 而非注销）。
- Ticker 回调 `fn(dt, elapsed, Env)`；`{always:true}` 暂停/关动态仍运行（云漂移、旗帜、星空、**钟表指针、音乐调度**）。
- 动态子树 `TOWN.markDynamic()` 标记，静态合并器不烘焙。
- 每帧零分配：scratch 向量/颜色/矩阵放模块级。

### 4.1 时钟（新增，`clock` Ticker，always）
- 读 `Env.hours`：时针角 `hours/12*2π`、分针角 `(hours%1)*2π`；四钟面同角，刻度静态。

### 4.2 旋转件（`dyn-rides`）
- 风车叶片角速度 ∝ `Env.windStrength`；摩天轮吊舱恒速 + **吊舱自身旋转补偿保持垂直**；旋转木马恒速 + 木马上下正弦 + 顶棚彩色条纹圆锥。
- 旋转餐厅：圆顶缓慢自转。

### 4.3 灯塔（`lighthouse`，always）
- 仅 `lampF>0` 可见；光束锥体绕 Y 恒速旋转；`interact` 触发"闪两下 HI"期间叠加脉冲。

## 5. 时间系统契约（新增）

- **默认流速**：1× = **1 现实分钟 = 1 游戏小时**（即 1 秒 = 1/60 游戏小时）。
- 流速档：`暂停 / 0.5× / 1× / 5× / 20×`；`Env.speed` 单点写（app.js），其余模块只读。
- `Env.hours`（0~24）、`Env.dayF/nightF/duskF/lampF`（0~1 渐变）、**`Env.gameDay`（游戏天数，跨 0 点 +1）**、`Env.seasonDay`（距上次季节切换天数）。
- 播放/暂停（⏸/▶️）控制所有动态逻辑更新（`Env.paused`；`{always:true}` Ticker 不受暂停影响）。
- **入夜波次点亮**：`lampF` 上升时，按 `Terrace.zones` 顺序（港口→…→山顶）逐层延迟 **300ms** 点亮该层窗户/街灯；白昼反向熄灭。

## 6. 地形 / 台地契约（继承 + 更新）

### 6.1 `Island`
- 大岛高度场 `Island.sample(x,z) -> { h, isLand, zoneId, terraceY }`（CPU 唯一真源）。**地形函数单一事实来源**（最佳实践 §4.2-1）：同一样本函数同时驱动地形网格、建筑放置的 `flatSpot`、道路的 `bandRoad`、海水深浅/泡沫、布局引擎的平地检测——所有模块读同一函数，天然对齐、永不穿帮、同种子可复现。
- **小岛浮大海结构（最佳实践 §4.2-7）**：近海（波浪材质，半径 ~150）+ **远洋大平环**（150→2400，廉价无波浪）→ 海铺到地平线；天穹半径 ≥900，让远岛在天穹内；远处小岛 2~3 座（半径 500~900m，静态，用**分离的岛丘剪影**而非连续环，留海面空隙）。
- 帆船近海湾 2 艘 + 远海 1 艘。
- **海鸥**：群飞，空中呈 8 字形或圆弧形盘旋。

### 6.2 `Terrace.zones`（九层台地数据表，唯一真源）
```js
TOWN.Terrace.zones = [
  { id:'port',    name:'港口', yMin:0,   yMax:1.5,  ... },
  { id:'lower',   name:'下城', yMin:1.5, yMax:4,    ... },
  { id:'plaza',   name:'广场', yMin:4,   yMax:6.5,  ... },
  { id:'market',  name:'集市', yMin:6.5, yMax:9,    ... },
  { id:'station', name:'车站', yMin:9,   yMax:11.5, ... },
  { id:'upper',   name:'上城', yMin:11.5,yMax:14,   ... },
  { id:'farm',    name:'农场', yMin:14,  yMax:16.5, ... },
  { id:'shoulder',name:'山肩', yMin:16.5,yMax:18.5, ... },
  { id:'summit',  name:'山顶', yMin:18.5,yMax:20,   ... },
];
```
- `Terrace.zoneAt(x,z)` 按角度+半径分桶；`Island.sample` 与 zones **同源**（标高 = 所属台地 `yMax` + 层间挡土墙过渡）。
- 台地沿岛面**螺旋攀升**；层间之字形盘山公路 + 石阶（layout/roads 按相邻 zone 生成）。
- **溪床切割**：溪线折线常量 `Island.streamLine` 由 **`island.js`（批次 2）定义并导出**——`Island.sample` 在溪线附近直接返回溪床标高（切出台地缺口）；`water.js`（批次 3）**消费同一 `Island.streamLine`** 生成水体段。**禁止 water 定义溪线而 island 反向依赖**（违反批次 DAG）。

## 7. 布局引擎契约（新增，`layout.js` 独占，引用最佳实践 §4.2-3/4）

> 布局引擎负责将建筑、装饰、道具按"分区规则"摆放到台地上，是"小镇看起来是自然建造的"关键。

### 7.1 分区规划
- 按 `Terrace.zones` 各层的扇形区域 + `bandRoad` 沿台地带扫描生成环线（最佳实践 §4.2-2）：主街沿 TOWN 带、台地环沿 TERRACE 带，**街道自动贴合地形，不手摆坐标**。
- 民居对齐街道切线 ±7°（最佳实践 §4.2-10：不用随机旋转），沿街成排、层次分明。

### 7.2 自适应放置（最佳实践 §4.2-4）
- 前街带每个位置尝试 [路边+1.2, +4.6, +8.0] 三个退缩距离，取第一个平坦处落房。地形宽窄不一时天然排成"宽处两排、窄处一排"。
- 地标（钟楼/灯塔/摩天轮/风车/天文台/鸟居等）按**固定预设点位**放置，确保关键视觉锚点位置正确。

### 7.3 带原因的拒绝（最佳实践 §4.2-3）
- 布局引擎记录 `placed/rejected` 并按原因（踩坡/重叠/水路/离路太远/超出台地边界）统计。
- 密度调不上去时先看 rejected 分布定位瓶颈，而非盲目调间距。

### 7.4 动态装饰放置
- 每层台地 ≥3 种静态装饰物（鱼箱/陶罐/咖啡座/遮阳伞/长椅/煤油灯/花盆/稻草人/拖拉机/鸟居等），按 `zoneId` 匹配放置。

## 9. 水系契约（新增拓扑）

### 9.1 三段水体拓扑（按需求书 §3）
```
山泉源(山肩 Y=18) → 上段溪流(流经农场 Y15、上城 Y12)
  → 主瀑布(集市边缘 Y~6，底部水雾粒子)
  → 磨坊潭(下城 Y2，水车随流旋转)
  → 河口(港口 Y0) → 海
```
- `water.js` 输出 `W.segments[]`：每段 `{ kind:'source'|'stream'|'fall'|'pond'|'estuary', yTop, yBot, p0, p1, width }`；**高度沿程单调不增**（QA 断言）。水体段沿 `Island.streamLine`（island 定义、water 消费）生成，与溪床切割同源。
- 河流表面用**滚动 UV 动画**（`uTime` 驱动）；瀑布丝带半透明 + `fx` 水花粒子；磨坊潭椭圆水面 + 水车。

### 9.2 水车
- 叶片绕轴旋转，转速 ∝ 水流（`Water.flow`，近似恒定）；`interact` 触发 2s 加速。
- 磨坊潭/水车位于下城；水车叶片为星光碎片挂点之一（见 §13）。

## 10. 火车契约（继承 + 新增特性，`train.js` 独占）

### 10.1 轨道
- `Rail.curve`：闭合 CatmullRom，沿海岸高架爬升 + 穿山肩岩石隧道（洞口**砖石拱门**）+ 回车站。
- 高架段桥墩落柱于海面/坡地；`Rail.segments` 标记隧道段。
- **车站停靠**：`Rail.stopRange`（车站弧长区间）内机车减速 → 停靠 `stationHold` 秒（触发时刻表翻动 + 汽笛）→ 再出发。

### 10.2 列车
- 机车 + 2~3 车厢首尾相接；弧长 `s += speed*dt`（模 `loopLen`）；各节位置/朝向由 `getPointAt/getTangentAt` 推得。
- 车轮转动 ∝ 车速；**活塞连杆机构**动画（曲柄角 ∝ 车速）。
- 烟囱世界坐标喂 `fx` 白烟（限流，节律吐烟，粒子受风偏转）。
- 进/出隧道正常穿行（开口管）。

## 11. NPC 契约（新增，`npc.js` 独占）

- 所有 NPC 用**预设 Waypoints**（坐标序列，贴在道路/广场/码头平面上）移动，**防止撞墙**：每个 NPC 有 `path[]`、`target`、`speed`、`state`（`walk/act/return`）。
- 职业轨迹（至少实现）：
  - **渔夫**：港口 ↔ 下城（卖鱼）↔ 港口；
  - **画家**：上城阳台 ↔ 广场（支画架写生，act 态）↔ 傍晚（`Env.hours>=18`）返回；
  - **小孩**：集市（买糖果）↔ 广场（追鸽子）↔ 农场（放风筝）。
- **小狗**：跟随指定 NPC，保持距离 ≤2 单位，尾巴左右摇摆（对象级小旋转）。
- **羊群 + 牧羊犬**：羊在农场麦田内随机漫步 + 偶低头吃草（头部点动）；若某羊与群体质心距离 >5，牧羊犬沿向量**跑向该羊前方驱赶**（目标点 = 羊位置 + 指向群心方向 offset），直至归群。
- **广场鸽**：喷泉周围聚集（地面点）；玩家靠近（相机距离 <D）或点击喷泉/钟楼 → 惊飞粒子群 → 绕钟楼盘旋 → 落回。

## 12. 点击交互契约（新增，`interact.js` 独占）

- 用 `Raycaster`；命中可交互对象通过 `userData.interact` 标记（钟楼/摩天轮/水车/晾衣绳/麦田/帆船/灯塔/喷泉/古橡树/漂流瓶/碎片）。
- **单一反馈队列**：同一时间仅一个反馈动画运行；新点击排队，上一个结束后再播放；默认时长 ≤2s（摩天轮吊舱闪光 5s、喷泉水柱 3s 例外）。
- 反馈实现走 `TOWN.Audio.fx(...)` + `fx` 粒子 + 局部状态（如水车加速、麦田涟漪、灯塔闪"HI"两下）。
- 双击（相机聚焦）：`controls.js` 监听 dblclick，命中地标（钟楼/摩天轮/灯塔等）平滑聚焦。

## 13. 收集要素契约（新增，`collect.js` 独占）

- **漂流瓶**：`{ active, pos(港口/下城沙滩随机), hint 文案 }`；点击 → 破裂粒子 + UI 提示 → 消失；**12 游戏小时后**另一位置重刷（进度存 localStorage）。
- **星光碎片 ×5**：挂点 = 钟楼塔顶 / 水车叶片上 / 古橡树树洞 / 鸟居顶端 / 摩天轮中心轴；点击收集 → 光粒飞向**屏幕角落计数器**；`collected` 数组存 localStorage。
- **集齐 5**：天文台圆顶缓缓打开（开合件旋转）+ 一束**彩色探照灯**射向夜空（庆祝 10s）。
- 天文台圆顶开合：可开合件统一用 `Geo` 旋转铰接，`Season/Collect` 驱动角度。

## 14. 天气与大气事件契约（新增，`weather.js` 独占）

- 事件调度器 `Weather.schedule()`：基于 `Env.gameDay` 与随机概率（PRNG 种子化，确定性可复现）。
- 事件表：
  | 事件 | 触发 | 表现 |
  |---|---|---|
  | 丁达尔 | 每日常规：6:00-7:00 / 17:00-18:00 | 体积光柱（半透明锥体/雾片）斜射广场与集市 |
  | 低云带 | 每游戏日 20% 概率，持续 2h | 山肩 Y=18 环一圈半透明层积云片（云海悬浮） |
  | 晨雾 | 每 7 游戏日一次，持续 1h | Y<10 低层薄雾（雾密度局部提升） |
  | 满月月光大道 | 每 30 游戏日一次（当晚） | 海面半透明矩形平面，UV 滚动银光大道 |
  | 彩虹 | **雨后的清晨** 5% 概率，持续半日 | 瀑布↔港口 半透明彩色弧形网格/Sprite 带 |
- 每个事件有 `start/end`（游戏时间）+ `active`；切换用数值/颜色 **lerp 交叉淡入**（最佳实践 §3.7）。

## 15. 季节主题契约（新增，`season.js` 独占）

- 每满 **100 游戏天**（`Env.seasonDay>=100`）随机切主题，播放**简短光晕过渡**。
- 主题 = 一套装饰 + 粒子 + 材质覆盖：`spring-festival`(红灯笼+金色鞭炮粒子) / `summer-festival`(彩色风铃+西瓜摊) / `autumn-harvest`(南瓜灯+红黄落叶) / `winter-snow`(屋顶雪帽+雪花粒子)。
- 装饰走 `props/season` 工厂（可整体开关）；粒子走 `fx` 发射器（`Season.active` 驱动）。

## 16. 风系统契约（继承 + 明确）

- 单一来源 `Env.windStrength`（0~1，含阵风）由 wind 系统写，方向固定（海面→山顶，方位角 45°）。
- 消费方：nature（树冠顶点摆动/麦浪 Shader）、props（旗帜/晾衣绳/彩旗/遮阳伞）、buildings_civic（风车转速）、train（蒸汽偏转）、audio/env（风声）。
- 麦浪用顶点着色器（颜色深浅随摆动）；晾衣绳用悬链线 + 顶点摆动 + 衣角翻折。

## 17. 渲染与工程（继承 V1，引用最佳实践 §2 + §4.2）

- **单一状态源**：`Env`（hours/dayF/nightF/duskF/lampF/windStrength/gameDay/paused/season…）；**只有 sky.js / wind / app.js（时间）写，其余只读**。
- **共享 Uniform（最佳实践 §2.1）**：命名 `TOWN.Uniforms`（**不要用 `U`**——V1 的 `TOWN.U` 是数学/随机工具命名空间 `U.clamp/U.lerp/U.rng`，需保留，避免命名碰撞）。所有 uniform 只创建一次，材质引用同一实例：`TOWN.Uniforms.uTime, uSunDir, uWindStrength` 等；分组机制 `UG.light / UG.wind` 按需取用。GLSL 公共片段（噪声/光照/风场）做成 `GLSL_XXX` 常量字符串拼装，一处修改全局生效。
- **质量分级（最佳实践 §2.4）**：低/中/高 ≥6 维度（pixelRatio/阴影/粒子 drawRange/halo/云/音频）；核心动态（火车/灯塔/钟表/NPC 轨迹）不随画质关闭。首屏自动检测 + 运行时自适应（滚动 FPS 窗口，<38fps 降档，>55fps 升档，带冷却防抖）；URL 参数 `?q=low&w=sunset` 覆盖。
- **可观测性（最佳实践 §2.5）**：`window.__diag` + 页面内错误 + `renderer.debug.onShaderError` + `window.__town = { App, Sky, Island, Terrace, Water, Rail, Npc, Interact, Collect, Weather, Season, Audio, capture(), setHours(), setView() }`。
- **雾的选型（最佳实践 §4.2-6）**：用低密度指数雾 `FogExp2(0x0d1330, 0.0016)` 而非窄距离线性雾，避免"雾墙"效果，实现柔和大气透视。
- **渲染配置**：ACESFilmic + SRGB、PCFSoftShadowMap（太阳 2048²/月亮 1024²）、`useLegacyLights=true`、pixelRatio 上限 2、`renderer.info.autoReset=false`。
- **静态合并**：`Geo.mergeGeometries` 合并静态部分（保留 Sprite/InstancedMesh/动态标记）；半径 <0.62 关 castShadow；远景 LOD/视锥裁剪。
- **启动脚本**：`server.mjs`（零依赖，端口 8017，支持 PORT）+ `启动.bat`（ASCII-only）；页面 `file://` 可跑。

## 18. 绕序与几何审计（继承 V1）

- `Geo.fromQuads` 输出面朝外；提交前绕序审计（符号体积/径向朝外），0 内外面。
- 装配审计：放大包围盒不与兄弟接触 = 零件飞走；超出 footprint = 位置/朝向错。

## 19. 音频契约（继承 V1 §7 + 事件扩充）

- **AudioContext 唯一拥有者** `audio/bus.js`；总线拓扑固定（musicSend 0.55 / ambSend 0.12 → 程序 IR → master）。
- 所有发声节点 0.0001 指数淡入、结束指数淡出再 stop；**事件音效必须限流**（cooldown 0.55~1.25s）。
- 门面 `TOWN.Audio`：`unlock/setMuted/setMusicLevel/setAmbLevel/setHours/setQuality/fx(name, worldPos?)`（worldPos 做视点距离衰减）。
- 事件音效名称（见 05）：`clock-bell / train-whistle / train-chuff / timetable-flip / foghorn / waterwheel / waterfall(环境层) / lighthouse-pulse / coin / pigeon-flap / firework / wind-chime / leaf-rustle / meteor`。
- 确定性：音乐与事件接受种子。

## 20. 硬性预算（继承 V1 + 新增）

| 项 | 上限 |
|---|---|
| 每模块材质 | ≤ 24 |
| 道具：小件 ≤460 / 大件 ≤1210 tris | 按类 |
| 动态：car ≤600 / 帆船 ≤900 / 行人 ≤250 / 羊 ≤200 tris | 按类 |
| **火车：机车 ≤1800 / 车厢 ≤1200 / 桥墩合计 ≤6000 tris** | — |
| **台地挡土墙 + 崖壁合计** | ≤ 20000 tris（合并后） |
| **水系（溪流+瀑布+磨坊潭+水车）** | ≤ 8000 tris |
| 粒子总量 | ≤ 2000 |
| **其中：萤火虫 ≤200 / 流星拖尾 ≤30 / 火车蒸汽 ≤100/火车** | 新增分项 |
| **动态 PointLight** | **≤ 5**（灯塔/喷泉/探照灯等） |
| sky：云 + 卷云 + 星空 | ≤ 4000 tris，材质 ≤ 10 |
| 每帧零分配 | 强制 |
| 确定性 | 强制（同种子逐位一致） |

## 21. 交付要求（每个模块 Agent）

1. 源码（遵守上述全部约定）；
2. 文件末尾附 **探针报告**：导出 API、三角面/材质/粒子实测、断言结果（0 NaN、绕序 0、预算达标）、渲染/音频验证摘要；
3. 自测命令与结果（开发期 04 的 probe 一行能跑通）；
4. 与契约不一致之处必须在报告里显式声明理由。

## 22. 无头视觉 QA 契约（新增，引用最佳实践 §4.2-5）

> 无头视觉 QA 是"打磨的命脉"——断言先于直觉，像素数据比肉眼可靠。

### 22.1 探针工具
- 每个模块提供 `probe()` 函数，返回 `{ api, tris, materials, particles, asserts: { nan:0, winding:0, budget:ok }, render, audio }`。
- `capture()` 返回 `{ meanLum, colors, warmth, brightFrac }` 像素指标，用于量化验收。

### 22.2 关键断言
- **NaN 扫描**：每帧检测场景中是否有 NaN 值（位置/旋转/缩放/颜色），0 容差。
- **绕序审计**：符号体积/径向朝外检查，0 内外面。
- **预算断言**：各模块 tris/材质/粒子不超 §20 上限。
- **装配审计**：放大包围盒连通性检查——不与兄弟接触 = 零件飞走；超出 footprint = 位置/朝向错。

### 22.3 视觉指标验收
- **雾墙检测**：capture().colors 数量 > 200（清远景）vs < 50（雾墙），用来验收雾的选型（§17 指数雾）。
- **黄昏更暖**：warmth 差 ≥0.15（正午 vs 黄昏），断言黄昏色调偏移。
- **昼夜亮度比**：正午 vs 深夜 meanLum 比 ≥2.2。
- **季节主题**：切换后对应装饰颜色/粒子出现（可枚举）。

### 22.4 回归测试范围
每轮改动后运行全量回归：
1. 模块齐全（所有 TOWN 模块导出 API 存在）
2. 动态运动（火车/灯塔/钟表/旋转件/NPC 轨迹参数非零）
3. 夜间光晕（lampF>0.5 时窗户/街灯发光）
4. 音频手势（AudioContext 创建于用户手势后）
5. mood 跟随（hours 切换后音乐 mood 键变化）
6. 像素指标（capture 断言）
7. 零控制台报错
