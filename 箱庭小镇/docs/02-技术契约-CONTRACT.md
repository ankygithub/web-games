# 02 · 技术契约（CONTRACT / L1）

> 本文是**所有模块 Agent 必须遵守的硬性约定**。开工前先读本文；任何模块与本文冲突时，以本文为准（或先提修改契约再改代码）。
> 所有模块完成后用 [04-集成与验证.md](./04-集成与验证.md) 的 probe 规范自测，并把探针报告附在文件末尾。

## 0. 命名空间与模块边界

- 全局命名空间 `TOWN`（`window.TOWN`），经典 IIFE + `'use strict'`，**不使用 ES Module**（保持 `file://` 可运行）。
- 每个文件一个领域模块，只通过 `TOWN.*` 暴露接口；**模块之间不直接相互 require 源码**，只读共享状态 `TOWN.Env` / `TOWN.Stage` / `TOWN.Palette` / `TOWN.Mat`。
- 模块职责与所有权（不可越界）：

| 模块 | 职责 | 独占权 |
|---|---|---|
| core.js | 命名空间/U(数学PRNG)/噪声/调色板/Mat注册表/Tex/Env/Ticker/Stage/halo | 全局基础设施 |
| geo.js | 几何库（chamferBox/屋顶/lathe/楼梯/merge） | 几何原语 |
| controls.js | 轨道相机 | 输入处理（pointer/wheel/touch） |
| sky.js | 昼夜状态机 + 着色器穹顶 + 日月/云/PMREM | **唯一可写 GLSL 的模块** |
| island.js | 高度场 + 地形网格 + 水 + `sample(x,z)` | 地形高度函数 |
| roads.js | 街道/广场/桥梁 + 行车路线 `routes` | 路线数据 |
| nature.js | 植被/岩石 | — |
| props.js | 街道设施/市集/码头/花园 | — |
| buildings_home.js | 民居/商铺 | — |
| buildings_civic.js | 地标 | — |
| dynamics.js | 交通/水上/游乐/人群/宠物 | 移动物体 |
| fx.js | 粒子（烟/萤火/花瓣/瀑布…） | 粒子 |
| layout.js | 放置引擎 + 分区规划 | 摆放决策 |
| audio/bus.js | 音频总线 + master + 混响 | **AudioContext 拥有者** |
| audio/env.js | 海港环境声（海浪/海风） | 环境声 |
| audio/music.js | 生成式音乐 + 事件音效 | 音乐调度 |
| app.js | 集成 + UI + 主循环 + QA 接口 | 唯一注册 DOM 事件处 |

## 1. 资产工厂统一签名（最重要的约定）

**所有"资产型"工厂**（建筑/植被/道具/动态单体/粒子发射器）：

```js
// f(opts) -> THREE.Group
//  · 原点 = 脚印中心，y=0 落地（半埋道具允许 minY >= -0.3）
//  · +Z 为正面
//  · 必须设置 userData：{ footprint:{w,d}, height, kind }
//  · opts 必须全部带默认值；opts.seed 驱动一切随机（U.rng(seed)），确定性
TOWN.Props.bench = function (opts) {
  opts = Object.assign({ seed: 1, len: 2 }, opts);
  const r = TOWN.U.rng(opts.seed);
  // ...
  return group;
};
```

- **绝对坐标工厂**（fx、dynamics 的路由类、缆车、灯笼串等）在文档头部声明 `ABSOLUTE`，返回的 group 必须留在世界原点（position 0,0,0，不旋转不缩放），粒子/物体内部携带世界坐标。布局代码不得移动它。
- 几何缓存：同一参数只构建一次几何，存入模块级 `Map`/`GC`；工厂只 new Mesh + 变换（克隆/复用，避免重复构建）。

## 2. 反立方体美学规则

- **主体积禁止裸 BoxGeometry**：必须用 `Geo.chamferBox / taperBox / prism / lathe / taperTower / archWall` 或顶点噪声变形球体。
- 裸 `BoxGeometry` 只允许用于细件：窗台、木板、栏杆、台阶、标牌、货箱、手部等。
- 目的：微小 45° 倒角在每个建筑棱线上产生高光，让几何"被雕琢过"而非"堆方块"。
- 植被同源：树干用 lathe，树冠用噪声变形二十面体，禁止一个球+一个圆柱交差。

## 3. 材质 / 纹理纪律

- 所有材质必须走 `TOWN.Mat` 注册表（`std/basic/window/lamp/neon/glow/registerNight`），按 key 缓存共享——**这是合并后 draw call 低的根基**。
- 每模块共享材质 ≤ **24 个**（含模块私有 key 命名前缀，如 `sky_cloud_0`，防止跨模块 re-tint 串色）。
- 窗户/灯/霓虹灯：用 `Mat.window(group)` 8 组错峰（含永不亮组）、`Mat.lamp()`、`TOWN.halo()` 加法光晕。**禁止在资产工厂里 new 真实点光源**（全项目仅 dynamics 的摩天轮轴心允许一个 PointLight，注册进 `Stage.nightLights`）。
- 程序化纹理：用 `TOWN.Tex.canvas(key,w,h,draw,opts)` 缓存 CanvasTexture，anisotropy=4；禁止每实例 new 纹理。

## 4. 动态系统（Ticker）纪律

- **每类系统只注册一个 Ticker**（`TOWN.Ticker.add`），绝不为每个实例注册：`dyn-traffic / dyn-water / dyn-rides / dyn-life / dyn-wind / fx-* / props.flags…`。
- Ticker 回调签名 `fn(dt, elapsed, Env)`；`{always:true}` 表示暂停/关动态时仍运行（云漂移、旗帜、星空闪烁、**音乐调度**）。
- 动态对象子树用 `TOWN.markDynamic()` 标记，静态合并器不得烘焙它。
- 每帧零分配：scratch 向量/颜色/矩阵放模块级；粒子位置等直接写 attribute.array + needsUpdate。

## 5. 渲染与工程（引用沉浸式最佳实践 §2）

- **单一状态源**：昼夜环境状态全部收敛到 `TOWN.Env`（hours/dayF/nightF/duskF/lampF/sunUp/sunDir/sunColor/fogColor…），**只有 sky.js 写，其余模块只读**。新增音频模块读同一 Env 换 mood（对应最佳实践 §2.1 "共享 uniform = 单一事实来源"的 CPU 版）。
- **CPU/GPU 同源**：地形只有 CPU 解析函数 `Island.sample(x,z)`（高度/是否陆地），布局、道路、放置全部调用它；若水色/顶点色要着色器化，则烘焙一张高度纹理供 GPU 读（对应 §2.2）。
- **质量分级（§2.4）**：低/中/高 至少控制 6 个维度：pixelRatio、阴影分辨率/开关、粒子 drawRange（`FX.setQuality`）、halo 数量、云数量、音频质量（声部/环境层数）。只调分辨率是偷懒。
- **可观测性（§2.5）**：
  - `window.addEventListener('error'/'unhandledrejection')` 收集到 `window.__diag`，页面标题标红；
  - `renderer.debug.onShaderError` 捕获 GLSL 编译错误并在页面显示；
  - 调试句柄 `window.__town = { App, Sky, Island, Layout, Audio, capture(), setHours(), setView() }`。
- **渲染配置**：ACESFilmic + SRGB、PCFSoftShadowMap（太阳 2048² / 月亮 1024²）、`useLegacyLights = true`、pixelRatio 上限 2、`renderer.info.autoReset=false`。
- **静态合并**：`Geo.mergeGeometries` 合并静态部分（保留 Sprite/InstancedMesh）；合并后仍需材质共享。阴影瘦身：半径 < 0.62 的 mesh 关闭 castShadow。
- **启动脚本**：按 AGENTS.md 配套 `server.mjs`（Node 零依赖，默认端口 8017，支持 PORT 覆盖）+ `启动.bat`（ASCII-only）。页面本身也要 `file://` 可跑。

## 6. 绕序与几何审计

- `Geo.fromQuads(verts, quads)` 统一输出**面朝外**（注释已说明 CCW→reversed 约定）。
- 每个模块提交前跑绕序审计：闭网格用符号体积、旋转体用径向朝外测试，**0 个内外面**（允许按构造正确的内部面白名单）。
- 装配审计：某 mesh 的放大包围盒不与任何兄弟接触 = "零件飞走"，必须修复；mesh 边界超出 `userData.footprint` 过多 = 位置/朝向错。

## 7. 音频契约（新增，详见 05-音频方案.md）

- **AudioContext 唯一拥有者是 `audio/bus.js`**。其它模块不得 `new AudioContext`。
- 总线拓扑固定：`musicBus → master → compressor → destination`；`ambBus → master`；`musicSend(0.55) / ambSend(0.12) → Convolver(程序 IR) → master`。master 1.5s 线性淡入。
- 所有发声节点：起始 `setValueAtTime(0.0001)` 指数淡入；结束 `exponentialRampToValueAtTime(0.0001)` 后 stop；无爆音。
- 事件音效**必须限流**（cooldown 0.55~1.25s），不得做成"老虎机"。
- 对外门面 `TOWN.Audio`：`unlock() / setMuted(bool) / setMusicLevel(v) / setAmbLevel(v) / setHours(h) / setQuality(q)`。
- `unlock()` 只在用户手势后调用；静音 = 所有总线 gain 置 0（保持拓扑不断）。
- 音乐调度用 **AudioContext 时钟 + lookahead**（预排未来 1s），不用 setInterval。
- 确定性：音乐也接受种子（首音符/相位确定性），便于 QA 复现。

## 8. 硬性预算（从参考版探针迁移）

| 项 | 上限 |
|---|---|
| 每模块材质 | ≤ 24 |
| 道具：小件（座椅/招牌/邮箱…） | ≤ 460 tris |
| 道具：大件（喷泉/吊车/亭/市集） | ≤ 1210 tris |
| 动态：car ≤ 600 / boat ≤ 900 / pedestrian ≤ 250 tris | 按类 |
| 粒子总量 | ≤ 1500（契约）/ ≤ 2000（brief） |
| sky：云+卷云+远景 | ≤ 4000 tris，材质 ≤ 10 |
| 每帧零分配 | 强制 |
| 确定性 | 强制（同种子逐位一致） |

## 9. 交付要求（每个模块 Agent）

1. 源码（遵守上述全部约定）；
2. 文件末尾附 **探针报告**：导出 API、三角面/材质/粒子实测、断言结果（0 NaN、绕序 0、预算达标）、渲染/音频验证摘要；
3. 自测命令与结果（probe.sh 一行能跑通）；
4. 与契约不一致之处必须在报告里显式声明理由。
