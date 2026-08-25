# 项目约定

新增项目单独创建一个文件夹，本项目空间是存放浏览器游戏的项目空间

## 项目命名约定

- 新增项目文件夹**必须使用中文命名**（如 `花语`、`阿帕奇直升机`、`沉浸式太阳系`），**不要用英文名**。
- 若历史项目曾用英文名（如 `tower-defense`、`diorama-town`），属于遗留情况；新项目一律中文命名。
- 项目内代码文件 / 函数 / 注释仍用中文或英文均可，但**文件夹名必须中文**。
- 说明：`package.json` 的 `name` 字段不受此限制（npm 要求英文小写），但项目根文件夹名用中文。

## 启动服务器约定

- 项目若使用原生 ES Module（`<script type="importmap">` / `<script type="module">`）加载源码，受浏览器 CORS 限制，**不能直接双击 index.html（file://）运行**，必须通过 HTTP 服务器访问。
- 因此：**凡必须启动服务器才能运行的项目，必须配套提供启动脚本**（如 `server.mjs` + `启动.bat`），让用户双击即可启动服务器并打开浏览器，无需手工起服务。
- 启动脚本规范（参考 `tower-defense` 项目）：
  - `server.mjs`：Node 内置模块实现的零依赖静态服务器（无需 npm/无需安装包），默认端口 8017，支持 `PORT` 环境变量覆盖。
  - `启动.bat`：Windows 一键启动 —— 自动检测 Node.js、若端口已被占用则直接打开页面、否则启动服务器并等待端口就绪后打开浏览器（bat 内容保持 ASCII-only 以兼容任意代码页）。
- 换端口：`PORT=9000 node server.mjs`

## 沉浸式 Web 体验最佳实践

- 凡沉浸式 / 氛围型 Web 项目（3D 场景、环境音、生成式音乐、电影感画面、程序化生成内容），**必须参考** [沉浸式Web体验最佳实践.md](./沉浸式Web体验最佳实践.md)。
- 该文档沉淀了一套可迁移的技术配方，分三部分，可按需取用：
  - **音频**：粉噪底料（非白噪）、分层滤波环境声、五声音阶 mood 表生成式音乐、程序化卷积混响、事件音效限流
  - **工程**：共享 Uniform 单一状态源、CPU/GPU 同源数据表、全屏 Pass 三件套（blit/makeRT）、多维质量分级 + URL 参数覆盖、可观测性埋点
  - **画面**：HDR + 后处理链（高度雾 / 散景 DOF / mip 泛光 / ACES 调色）、体积云、无限世界三技巧、植被三层配方、电影感运镜、场景切换交叉淡入
- 立项或遇到相关需求时，先对照该文档的"快速决策表"判断哪些配方适用；新项目（尤其含 3D / 音频 / 氛围）在开工前应通读一遍。

## 浏览器自动化与无头 QA 约定

- **凡涉及网页自动化 / 截图 / 无头测试，优先使用 `webapp-testing` 技能**（Python Playwright）。
- 环境事实（已实测确认）：
  - Python Playwright **1.59.0** 已装（`C:\Python\Python313\python.exe -m playwright`），浏览器内核在 `%LOCALAPPDATA%\ms-playwright`（chromium 1217/1223/1228 已就绪）。
  - Node playwright **1.59.1** 全局已装于 `C:\Program Files\nodejs\node_modules\playwright`，可 `npx --no-install playwright <cmd>`（对应 `playwright-cli` 技能）。
  - **`separateweb-capture` 离线不可用**：插件目录无 scripts/node_modules，仅能靠 `npx` 联网拉包，默认不要用。
- **技能优先级**：`webapp-testing`（首选）＞ `playwright-cli`（备选）＞ `separateweb-capture`（需联网，不默认）。
- **关键坑：截图裸 SVG 文档会卡死**（SVG 无 `document.fonts`，Playwright 等字体加载超时）。截图 SVG 前必须用 HTML 包装页 `<img src="xxx.svg">` 嵌入后再截图。
- 无头 QA 套路（像素回读 / probe / 显式推进 Ticker）参考 `箱庭小镇` / `苏式园林` 的 `tests/` 脚本。
