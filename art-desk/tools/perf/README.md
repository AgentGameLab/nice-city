# art-desk/tools/perf：无用功与等价性测量

这套脚本回答两个问题：

1. 系统在做多少工作（加载期、稳态每帧、切模式），用计数而不是毫秒表达，机器忙不忙都能比。
2. 改动前后的画面和场景数据是否等价，先量出同一份代码两次采集的噪声底，再拿改动的差异去和噪声底比。

全部只读：不改仓里已有源码，固定条件（城市钟点、天气、随机种子、虚拟时钟、HUD 隐藏）都从页面外部注入。

## 准备

仓里没有 electron 和 esbuild 依赖，用本机已有的可执行文件，通过环境变量或参数传入，脚本里没有任何本机路径。

```bash
# Git Bash 示例，路径换成你机器上的
export ELECTRON=/path/to/node_modules/electron/dist/electron.exe   # macOS: .../Electron.app/Contents/MacOS/Electron
export ESBUILD_PATH=/path/to/node_modules/esbuild
export NC_PERF_SESSION_DIR=/path/on/fast/disk                         # 可选，Electron 会话目录；默认系统临时目录

node art-desk/tools/build-public-web.mjs                              # 产物 art-desk/dist/
UGC_PUBLIC_MODE=1 UGC_ALLOW_DEMO_LOGIN=1 UGC_STATE_DIR=$PWD/.tmp/perf-state \
  UGC_VAULT_DIR=$PWD/.tmp/perf-state/vault node art-desk/server/server.mjs --port 8795 &
```

PowerShell 里启动 electron 要在命令末尾接 `2>&1 | Write-Output`，否则主进程写 stdout 时可能因管道关闭报 EPIPE。
所有 `.cjs` 都必须用 Electron 运行，用 node 直接跑会提示并以退出码 2 结束。会话目录每次新建、结束时删除。
输出默认写到仓根 `.tmp/perf/`（已 gitignore）。冷启动在忙机器上可能要一两分钟，各脚本的就绪超时是 240 秒。

## 脚本

| 脚本 | 命令 | 用途 |
|---|---|---|
| `gate.cjs` | `"$ELECTRON" art-desk/tools/perf/gate.cjs --port 8795 --quality high --out .tmp/perf/gate-high.json` | 计数闸门，一次运行一个 JSON |
| `gate-diff.mjs` | `node art-desk/tools/perf/gate-diff.mjs base.json next.json [more.json] [--all] [--json out.json]` | 逐字段比较 gate 输出，计数字段有差异时退出码 1 |
| `equiv-capture.cjs` | `"$ELECTRON" art-desk/tools/perf/equiv-capture.cjs --port 8795 --out .tmp/perf/equiv-a` | 固定条件截图与场景哈希 |
| `equiv-compare.mjs` | `node art-desk/tools/perf/equiv-compare.mjs dirA dirB --noise noise.json --out report.json --diff-dir diff/` | 逐镜头像素差与哈希比较 |
| `shadow-check.cjs` | `"$ELECTRON" art-desk/tools/perf/shadow-check.cjs --port 8795 --out .tmp/perf/shadow-check` | 阴影按需重画的正确性：同一页面里「按需」对「每帧全画」逐像素比较，含四个负控 |
| `drive-check.cjs` | `"$ELECTRON" art-desk/tools/perf/drive-check.cjs --port 8795 --frames 420 --out .tmp/perf/drive-1.json` | 开车长帧归因：按住 W 逐帧记录帧间隔与同帧计数事件（几何体新建、LOD 换级、小地图画布调用、DOM 改动、长任务），列出最长 10 帧各自发生了什么；参数与字段见脚本开头注释 |
| `ab.cjs` | `"$ELECTRON" art-desk/tools/perf/ab.cjs --port 8795 --quality high --mode walk --experiments --reload` | 冷/热加载时间线、稳态帧间隔、运行时开关实验；`AB_THROTTLE=4` 开 CPU 限速，`AB_UNLOCK=1` 关垂直同步 |
| `profile-scene.cjs` | `"$ELECTRON" art-desk/tools/perf/profile-scene.cjs --port 8795 --quality high --modes build,walk` | 冷加载与各模式稳态的 CPU profile（`.cpuprofile` 可拖进 DevTools） |
| `trace-load.cjs` | `"$ELECTRON" art-desk/tools/perf/trace-load.cjs --port 8795 --quality high` | 冷加载 Chromium trace 与按线程汇总 |
| `metafile.mjs` | `node art-desk/tools/perf/metafile.mjs [--minify]`（需 `ESBUILD_PATH`） | 主包按目录、文件的字节构成 |

`lib.cjs` 是共用部分（参数、启动窗口、探针注入、钟表拦截），不单独运行。

### 典型流程：改动前后对比

```bash
# 改前（基线）与改后各跑一遍，high 档 gate 建议跑两次看抖动
"$ELECTRON" art-desk/tools/perf/gate.cjs --port 8795 --quality high --out .tmp/perf/after/gate-high.json
node art-desk/tools/perf/gate-diff.mjs <基线>/gate-high.json .tmp/perf/after/gate-high.json

"$ELECTRON" art-desk/tools/perf/equiv-capture.cjs --port 8795 --out .tmp/perf/after/equiv
node art-desk/tools/perf/equiv-compare.mjs <基线>/equiv-high/run-a .tmp/perf/after/equiv \
  --noise <基线>/equiv-high/noise-floor.json --out .tmp/perf/after/equiv-report.json --diff-dir .tmp/perf/after/diff
```

## gate.cjs

参数：`--port`（必填）、`--quality high|medium|low`、`--out`、`--hour 12`、`--weather clear`、`--seed 1`（`none` 关闭）、
`--settle 8000`（就绪后等懒加载的毫秒数）、`--frames 240`（每个稳态窗口帧数）、`--switch-frames 60`、`--ready-timeout`、`--width`、`--height`、`--session-dir`、
`--shadows always|ondemand`（给页面加 `?shadows=`，`always` 回到每帧重画全部阴影，用来证明开关回到旧行为；默认不加）。

流程：加载 → 就绪（判据同 `measure-scene.cjs`：`runtime.nodes.size > 0` 且 `#nc-preloader` 不可见，在页面内逐帧检查，就绪那一帧立即快照）
→ 等 settle → 步行静止采样 → 步行切建造（前 60 帧）→ 建造静止采样 → 场景计数 → 建造切步行（前 60 帧）。
页面加载后默认进入步行模式，所以先测步行。切模式只调 `window.artDesk.playMode.setMode`，不模拟任何输入，
因此 `audioContext` 计数就是「无手势时 AudioContext 构造数」。

「一帧」的切分：在 `renderer.info.reset` 上挂钩子，three 每个动画帧开头调用一次，两次调用之间的 API 计数就是一帧的工作，
`info.render` 的 draw 与三角形也在清零前读出。

输出字段：

- `beforeReady`：就绪那一帧之前的累计。`toDataURL`、`toDataURLPixels`、`audioContext`、`offlineAudioContext`、`submit`、`beginRenderPass`、
  `createRenderPipelineSync`（同步 `GPUDevice.createRenderPipeline`）、`createRenderPipelineAsync`、`createShaderModule`、`createTexture`、
  `textures.count/estimatedMB`（按格式粗估的显存）、`frames`（就绪前页面跑了几帧 rAF）、`counters`（全部探针计数）。
- `network.beforeReady` / `network.wholeRun`：`requests`、`wireBytes`（含头的传输字节）、`bodyBytes`（解码后正文）、`fromCache`、`failed`、
  `duplicates`（同一方法加 URL 被请求多于一次的清单与次数）、`byType`（按 CDP 资源类型的请求数与字节）；`network.requests` 是逐条明细。
  `data:` 与 `blob:` 不计。会话目录每次全新，所以都是冷缓存。
- `steady.walk` / `steady.build`：`perFrame` 下每个字段给 `n/min/median/max/mean`。字段：`draws`（WebGPU draw* 调用）、`passes`（beginRenderPass）、
  `computePasses`、`submits`、`pipelinesSync`、`pipelinesAsync`、`writeBuffer`、`setBindGroup`、`createBindGroup`、`createTexture`、`createBuffer`、
  `infoDrawCalls`、`infoTriangles`、`infoPoints`、`infoLines`（three 的 `renderer.info.render`）、`renderCalls`（每帧 `renderer.render` 次数）、`computeCalls`、`ms`（帧间隔，参考用）、
  `sceneUpdateMatrixWorld`（每帧 `scene.updateMatrixWorld` 根调用次数，挂在 scene 实例上计数，子节点的递归调用不计）、
  `shadowMaps` / `shadowPasses`（阴影调度器统计的这一帧重画了几张阴影图、几个阴影 pass，点光立方体图记 6 个 pass；页面没有调度器时记 -1）。
  `shadows` 是窗口结束时 `window.artDesk.shadows.stats()` 的快照：每张阴影图的最近原因、累计次数、分频周期，按原因的累计计数，扫描耗时中位数，
  三类动态投影物（`rigid` / `deforming` / `vertexAnimated`）的数量与样例，级联分段的实际距离。它随运行时长变化，`gate-diff.mjs` 只展示不判定。
  `memory` 是 `renderer.info.memory` 原样（`textures`、`texturesSize`、`programs`、`programsSize`、`geometries`、`renderTargets`、`uniformBuffers` 等）。
- `switch.walkToBuild` / `switch.buildToWalk`：前 60 帧的 `maxFrameMs`、`sumFrameMs`、`pipelinesSync`、`pipelinesAsync`、`shaderModules`、`textures`、逐帧统计、`counterDelta`。
- `scene`：`objects`、`visible`、`matrixAutoUpdate`、`matrixWorldAutoUpdate`、`meshes`、`instancedMeshes`、`instances`、`skinned`、`castShadow`、`lights`、`shadowLights`、`lightTypes`、`materials`、`materialTypes`、`geometries`、`nodes`。
- `wholeRun`：整次运行的累计计数（随运行时长变化，不用于比较）。
- `meta`：`git.commit/branch/dirtyTracked`、`quality`、`qualityActive`、`window`、`innerSize`、`devicePixelRatio`、`rendererPixelRatio`、`canvas`、
  `bundle.bytes/lines/avgLineLength/minified/sha256`（`minified` 按平均行长 > 500 判断）、`pinnedClock`、`cityClock`、`seed`、`at`、`electron`、`readyWallMs`、`consoleErrors`。

### 抖动字段（同一份代码跑两次也会变，看范围不看相等）

在 594c76f 上 high 档连续两次运行实测，`gate-diff.mjs` 已把下面这些字段归为 jitter，不影响退出码：

| 字段 | 原因 | 实测范围 |
|---|---|---|
| `beforeReady.submit`、`beforeReady.beginRenderPass`、`beforeReady.frames` 及 `beforeReady.counters` 里的 draw/setPipeline/setBindGroup/writeBuffer/createBindGroup/createBuffer | 就绪前渲染了几帧取决于加载时序，每帧工作量随帧数累加 | frames 15～20，submit 205～306 |
| `network.wholeRun.requests`、`*.Fetch.*`、`duplicates` 里的 `POST /api/v4/telemetry/ingest`、`live_pulse.json`、`.../reception` | 定时上报与轮询，次数随运行时长变化 | 总请求 82～87 |
| `network.*.wireBytes/bodyBytes` | 同上，另有响应里的时间戳长度变化 | ±1.2 KB |
| `steady.*.perFrame.*.min/mean` | 偶发一帧没有渲染（计数为 0），拉低最小值与均值 | 比较看 `median` 与 `max` |
| `*.writeBuffer.*` | 每帧上传的 uniform 数随动画状态变化 | 中位 513 左右 |
| 所有 `ms`、`*Ms` 字段 | 机器负载 | 不可比 |
| `wholeRun.*`、`*.counterDelta.*` | 随运行时长或切换窗口内的时序 | — |

另外观察到：服务端刚启动后的第一次运行，`steady.walk.memory.programs` 比之后多 4、`createShaderModule` 多 1。
之后连续两次完全一致。所以比较前先空跑一次，或者至少跑两次取一致的那份。

## equiv-capture.cjs / equiv-compare.mjs

钉死的条件：

- 画质 high（URL 参数，`quality.js` 在 URL 钉档时不做自动升降档），窗口 1366×768，DPR 1。
- 城市钟点与天气：拦截 `/api/v4/gai/v5/worlds/<slug>/clock` 的响应，把相位与潮汐周期放大 1e5 倍并把 epoch 挪到目标钟点，天气只留一个覆盖全程的时段。
  页面里的 `sampleClock` 照常运行，夜间标志、潮位都按真实公式推导，只是不再前进。换钟点时派发一次 `visibilitychange`，让 `followClock` 立即重新拉取。
- `Math.random` 固定种子（mulberry32，`--seed none` 关闭）。
- 虚拟时钟：`performance.now` 只在「步进」时每个 rAF 前进 1000/60 ms，其余时间冻结。加载期间冻结；每个镜头先步进 `--step`（默认 120）帧再冻结。
  所以按 dt 累加的水面、云、天气粒子、摆动和 `runtime.elapsed` 在两次运行里推进到同一时刻，两次采集的噪声底接近 0。
- 相机：`window.artDesk.exposeFrame(pos, target, fov, 0)` 摆到固定机位（它暂停主循环，dt=0 渲染），连续渲染 `--converge`（默认 4）帧，
  等 `queue.onSubmittedWorkDone` 后截图，再 `releaseLens`。应用自己选的机位记在 `appPose`，比较时报告 `appPoseSame`。
- 截图前临时插入 CSS 隐藏除画布 `#view` 以外的所有 DOM，截完移除。

默认镜头（polite-coast）：`build-overview-day`（俯瞰主岛）、`build-street-day`（进入建造模式时应用选的机位）、`walk-spawn-day`（步行出生点跟随机位）、
`walk-spawn-night`、`build-street-night`（22 点，看灯光、霓虹与阴影）。机位在 594c76f 上用 `pose: "app"` 与 `pose: "frameAll"` 取得后写死在脚本里。
`--shots <file.json>` 可换成自定义镜头：`[{ "name", "mode": "build|walk", "hour", "weather", "pose": {pos,target,fov} | "app" | "frameAll" }]`。

输出目录：`capture.json`，以及每个镜头的 `<name>.bgra`（`nativeImage.toBitmap()` 原始 BGRA，宽×高×4）和 `<name>.png`（给人看）。
`capture.json` 每个镜头有 `pixelsSha256`、`nodesSha256`（runtime 节点 JSON，同 measure-scene 的口径）、`graphSha256`（three 场景树结构：类型、名字、可见性、
阴影开关、材质类型、几何顶点数、实例数、灯光强度与颜色，不含变换）、`transformsSha256`（世界矩阵保留 3 位小数）、`virtualTimeMs`、`cityClock`。

比较输出：`mae`（平均绝对差，0～255，RGB 三通道平均）、`overPct`（任一通道差 > `--threshold`，默认 8，的像素占比，%）、`maxDiff`、`bbox`（超阈像素的包围盒）、
`pixelsIdentical`、`nodesSame`、`graphSame`、`transformsSame`、`poseSame`、`appPoseSame`。
给了 `--noise` 时逐镜头判定：`mae` 或 `overPct` 超过「噪声底 × 3，且至少比噪声底多 mae 0.05 / overPct 0.02%」即 `EXCEEDS-NOISE`。
退出码：有镜头超出噪声，或 `nodes`/`graph` 哈希不同时为 1。`transforms` 不同只展示不判定（少量对象的世界矩阵受异步时序影响，见下）。

负控：`--hide <名字片段>` 或 `--hide-node <runtime 节点 id>` 在截图前隐藏对象，用来证明比较能抓到差异。基线里的负控记录见 `summary.md`。

## shadow-check.cjs

参数：`--port`（必填）、`--out`、`--quality high`、`--seed 1`、`--settle 8000`、`--wait 8`（动作后原地等的帧数）、`--threshold 8`、`--only <场景,…>`（调试用）。

固定条件同 equiv-capture（钉钟点、固定种子、虚拟时钟、隐藏 DOM 截图）。每个场景在 `window.artDesk.shadows` 的 `ondemand` 下做完动作，冻结时间等 8 帧截图，
隔 2 帧再截一张当噪声底；再切 `always` 等 8 帧截图。判定「一致」：超阈像素数不超过噪声底，平均差不超过噪声底 ×3 + 0.02。

场景：步行白天静止、步行→开车→步行、建造白天静止、建造转机位后停下、用 `runtime.applyDelta` 移动 / 删除 / 新增一个节点（不经过 `markShadowsDirty`，专测扫描兜底）、
城市钟推后 2 小时、high→medium→high、22 点步行静止、夜里朝最近的投影路灯走过去再停下、以及下面的隔离对。

风里摆动的植被等动态投影物会让级联和路灯阴影几乎每帧都重画，把相机、太阳、灯变化的漏检掩盖掉。所以这三类各跑一对：
`iso-*` 打开 `skip: content` 且动作期间不推进时间（动态物原地不动），必须一致；`neg-*` 再多打开该类的 skip，必须不一致。
太阳转动时引擎也会挪级联占位灯（camera 来源），所以太阳这一对两边都再 skip camera。`neg-content` 只 skip content。
四个负控（`neg-content`、`neg-camera`、`neg-sun`、`neg-lights`）任何一个判为一致，说明工具抓不到漏失效，整次运行失败。
另外如果灯那一对的平移没有让灯池换灯，该场景记为 inconclusive 并失败。

输出 `shadow-check.json`（每个场景的像素差、噪声底、动作备注、截图前最近 12 帧的阴影重画数）和每个场景两张 PNG。退出码 0 = 全部场景一致且四个负控全红。

## 已知局限

- 机器被占用时所有毫秒数不可信，只用计数、同一次运行内的前后比较和画面等价判断。
- gate 用真实时钟运行（为了量帧时间），所以按时间触发的工作（定时上报、轮询、每 16 帧一次的灯光预算）在窗口里出现的相位会变，见抖动表。
- 虚拟时钟只接管 `performance.now`，`Date.now`、`setTimeout` 与网络仍是真实时间；服务端推送或轮询带来的状态变化不在冻结范围内，
  这部分会体现为噪声底和 `transformsSame=false`。
- 虚拟时钟在加载期冻结时 dt 为 0。仓里没有按 `performance.now` 忙等的循环（截至 594c76f 检查过），若以后有人加了，equiv-capture 会卡在加载阶段直到超时。
- `metafile.mjs` 没复刻 `build-public-web.mjs` 的对象模块插件，统计口径与 `dist/` 里的主包不完全一致，只用于看构成比例。
- `profile-scene.cjs` 的行走段用 `sendInputEvent` 模拟按 W，这是唯一模拟输入的脚本。
- `trace-load.cjs` 不挂 CDP debugger：实测挂着 debugger 时 `contentTracing.startRecording` 一直不返回。所以它不钉城市钟，trace 里的钟点和天气按真实时间走。
  开着 trace 时加载会明显变慢（忙机器上实测就绪 86 秒）。
  **在 594c76f 和被占满的 GPU 上没有跑通**：`stopRecording` 落盘极慢（8 分钟只写出 2.9 MB），撞上 600 秒总超时。
  空闲机器上未验证；要用的话先在空闲时段试，或缩减 `included_categories`。
- 只在 Windows + Electron 43 + 独显上跑过。
