# 美术台接口契约（v1 · MVP）

美术台＝游戏场景本身加一层编辑。三方：**页面**（`art-desk/src/`，小梦）、**本地桥接服务**（`art-desk/server/`，阿梦）、**本机会话**（Claude Code，经 `server/cli.mjs` 接单）。本文件是三方唯一接口说明，改接口先改这里。

## 1. 场景文件 `art-desk/scenes/<sceneId>.json`

单一事实源，记录「摆了什么、摆在哪、参数多少」。形状在 `src/objects/<kind>.js`（生成代码）。

```json
{
  "version": 1,
  "id": "sandbox",
  "env": { "sky": "#9fb4c8", "ground": "#6f7468", "sun": { "color": "#fff3e0", "intensity": 2.0, "dir": [0.4, 1, 0.3] }, "ambient": 0.4, "exposure": 1.0, "fog": { "color": "#9fb4c8", "near": 30, "far": 120 } },
  "camera": { "pos": [6, 4, 8], "target": [0, 0.5, 0], "fov": 45 },
  "nodes": [
    {
      "id": "n_ab12cd",
      "kind": "box",
      "name": "书桌",
      "parent": null,
      "transform": { "p": [0, 0, 0], "r": [0, 0, 0], "s": [1, 1, 1] },
      "params": { "size": [1.4, 0.78, 0.7], "color": "#8a5a3b" },
      "overrides": { "tint": "#ffffff", "roughnessMul": 1, "metalnessMul": 1, "brightness": 1, "visible": true }
    }
  ]
}
```

- `id`：`n_` + 6 位 [a-z0-9]，场景内唯一。`kind` 必须是 `src/objects/` 下已有模块名（`[a-z][a-z0-9-]*`）。
- `transform.p` 米；`r` 角度制欧拉 XYZ；`s` 缩放。`parent` 为 null 或同场景节点 id，不得成环。
- `params` 的键和取值范围由该 kind 模块导出的 `PARAMS` 定义；服务端只校验是对象，不懂具体键。
- `overrides`：任何物体都有的通用参数，全部可选，缺省即上面的默认值。
- `overrides.pbrRecipe` 为 §13 配方 id，空串禁用；`overrides.pbrScale` 为 UV 重复倍率（0.1–16，默认 1）。两键也可写在 `overrides.parts.<partKey>`，部件值覆盖整物体值。
- kind 模块可导出 `footprint(params)`，返回本地摆放用的半径（米）。
- 资产引用（任何 `params` 里以 `src`/`texture`/`model`/`asset` 结尾的字符串值）只能是 `art-desk/assets/` 下的相对路径（或已入库目录 id）；含 `teardown-vault`、绝对路径、`..` 一律拒收（商用拆解资产不进游戏）。

## 2. 操作（唯一的改场景方式）

`POST /api/ops`
```json
{ "sceneId": "sandbox", "baseRev": 12, "label": "挪动 书桌", "source": "desk|session", "ticket": "t_xxx 或省略", "ops": [ ... ] }
```
op 只有四种：
- `{ "op": "add", "node": { ...完整节点 } }`
- `{ "op": "remove", "id": "n_xxx" }`（连同其子节点）
- `{ "op": "set", "id": "n_xxx", "path": "transform.p", "value": [1,0,2] }`（path 为点分路径，指向 `transform.*` / `params.*` / `overrides.*` / `name` / `parent`）
- `{ "op": "env", "path": "sun.intensity", "value": 2.4 }`（改 `env` 或 `camera`，path 以 `camera.` 开头时改 camera）

- `params.*` / `overrides.*` 只存改过的键，`set` 到一个还没有的键是合法的；它的逆操作是内部 op `{ "op": "unset", "id": "n_xxx", "path": "overrides.tint" }`（不带 id 时作用于 env/camera）。`unset` 只由撤销产生，页面和会话不要主动发。

规则：
- 一次请求＝一批＝撤销的最小单位（一次拖拽、一句话）。整批校验通过才落盘，任一条失败整批拒（400，返回 `{ error, index }`）。
- `baseRev` 不等于当前 rev 时 409 返回 `{ rev }`；页面拉最新场景后重放自己的批。会话侧不带 baseRev 时按当前 rev 应用。
- 成功返回 `{ rev }`。服务端是场景文件**唯一写入者**：原子写（临时文件 + rename），写后发 SSE。
- 每批追加到 `art-desk/.state/<sceneId>.journal.jsonl`：`{ rev, ts, label, source, ticket, ops, inverse }`，`inverse` 是撤销这批所需的逆操作（服务端计算）。

`POST /api/undo` `{ "sceneId": "sandbox" }` → 应用最近一个未撤销批的 `inverse`，作为新批记入（label 前缀「撤销：」），返回 `{ rev, undone: <被撤的 rev> }`。`POST /api/redo` 对称。

`GET /api/scene?id=sandbox` → `{ rev, scene }`。场景文件被手改坏时返回 422 `{ error, line, column }`，并保留在内存里的最后一份有效场景供 `GET /api/scene?id=...&lastGood=1` 读取。

## 3. 工单（一句话）

`POST /api/tickets`
```json
{
  "sceneId": "sandbox",
  "say": "灯再暖一点",
  "target": { "ids": ["n_xxx"], "hit": { "point": [0,0,0], "normal": [0,1,0], "nodeId": "n_xxx 或 null（空地）" }, "region": null },
  "camera": { "pos": [..], "target": [..], "fov": 45 },
  "shot": "data:image/png;base64,..."
}
```
- 服务端分配 `t_` + 时间戳 + 4 位随机，写 `art-desk/.state/tickets/<id>.json`（不含 shot）和 `<id>.png`，状态 `queued`，返回 `{ id }`。
- 状态机：`queued → claimed → done | failed`。`done` 带 `{ reply, rev }`，`failed` 带 `{ reason }`。
- 页面即时执行成功后可提交 `{ sceneId, say, local: true, reply, rev }`，直接创建 `done` 历史记录；它从不进入 `queued`，CLI `wait` 不能领取。历史写入失败不撤回已经成功的操作。
- `GET /api/tickets?sceneId=sandbox` → 最近 50 张（新的在前）。

## 4. 会话接单 CLI `node art-desk/server/cli.mjs`

- `wait [--timeout 1800]`：阻塞直到有 `queued` 工单，把它改为 `claimed`，向 stdout 打印一行 JSON `{ id, ticketPath, shotPath, scenePath }` 后退出 0；超时退出 3；等待期间每 5 秒写心跳 `art-desk/.state/heartbeat`（ISO 时间）。
- `done <id> --ops <file.json> --reply "<给 A梦 的一句话>"`：`file.json` 是 op 数组，按 `source: "session"` 走与 `/api/ops` 同一套校验落盘，工单改 `done`。校验失败工单不变、退出 2 并打印原因。
- `fail <id> --reason "<原因>"`：工单改 `failed`。
- CLI 不经 HTTP 时也必须保证与服务端互斥（同一把文件锁 `art-desk/.state/scene.lock`，异常退出要释放；Windows 上 PID 检查 EPERM 视为存活）。

## 5. 会话在线

`GET /api/status` → `{ sessionAlive, lastHeartbeat, claimed: <正在处理的工单数> }`。`sessionAlive` ＝ 心跳 15 秒内，或存在 10 分钟内被 claim 且未结束的工单。

## 6. 推送 `GET /api/events`（SSE）

事件 `data:` 为 JSON：`{ type: "scene", sceneId, rev }`（场景文件被手改时另推 `{ type: "scene", sceneId, rev, external: true }`，rev 可能不变或为 null，页面一律重拉）、`{ type: "ticket", id, status }`、`{ type: "status", sessionAlive }`（变化时推）、`{ type: "file", path }`（`art-desk/src/objects/` 下文件变化，供页面热重载模块）。

## 7. 静态服务

服务端以**仓库根**为静态根（页面在 `/art-desk/index.html`，可引用 `/prologue-code/...`）；只监听 `127.0.0.1`；默认端口 8790（`--port` 可改）。`.state/` 不入库（`.gitignore`）。

## 8. 不做的事

服务端和页面都**不调用任何模型 API**。页面仅按 §10 确定性白名单匹配；未全句命中时原样转给本机会话理解。

## 9. 许愿造景（v2，2026-12-08）

模型（会话）只写**意图**和**关系计划**，不写坐标；零件检索、摆放求解、机检全部由确定性代码完成。

### 9.1 零件目录 `art-desk/assets/catalog.json`（入库脚本生成，勿手改）
```json
{ "version": 1, "items": [
  { "id": "kaykit-furniture/table_round_A", "src": "art-desk/assets/kaykit-furniture/table_round_A.gltf",
    "pack": "kaykit-furniture", "license": "CC0", "author": "Kay Lousberg",
    "size": [0.9, 0.75, 0.9], "min": [-0.45, 0, -0.45], "max": [0.45, 0.75, 0.45],
    "surfaces": [{ "y": 0.75, "rect": [-0.4, -0.4, 0.4, 0.4] }],
    "cat": "table", "tags": ["cafe", "wood"], "alias": ["圆桌", "咖啡桌"], "front": "+z", "placeOn": ["floor"], "wallHug": false } ] }
```
- 尺寸、包围盒、顶面（米，模型本地坐标，原点＝底面中心；脚本量出来，模型不对齐的由脚本记 offset）由 `tools/catalog-build.mjs` 算出。
- `cat/tags/alias/front/placeOn/wallHug` 来自 `assets/catalog-labels.json`（小梦/会话标注），构建时合并；缺标注的件 `cat: "unlabeled"`。

### 9.2 新 kind
- `asset`：`params: { asset: "<catalog id>" }`，按目录加载 glTF，并按 offset 对齐，使原点落在底面中心。
- `group`：没有形状的父节点。一句愿望生成的所有件都挂在同一个 group 下，可以整组挪动或删除。

### 9.3 关系计划 `plan.json`（会话写）
```json
{ "region": { "center": [0, 0, 0], "shape": "circle", "radius": 4, "floorY": 0 },
  "seed": "t_xxx", "group": { "name": "温馨小咖啡馆" },
  "items": [
    { "ref": "counter", "asset": "kaykit-restaurant/counter_A", "role": "hero", "rel": [["against_edge", "back"]] },
    { "ref": "table", "query": { "cat": "table", "tags": ["cafe"] }, "count": 3, "rel": [["scatter_in", { "minGap": 1.1 }]] },
    { "ref": "chair", "query": { "cat": "chair" }, "count": 2, "per": "table", "rel": [["around", "table"], ["facing", "table"]] },
    { "ref": "cup", "query": { "cat": "cup" }, "per": "table", "optional": true, "rel": [["on", "table"]] }
  ] }
```
关系词：`on(ref)` `at([x,y,z],r)` `in_zone(name)` `against_edge(side)` `center` `corner` `scatter_in({minGap})` `around(ref)` `facing(ref)` `near(ref,d)` `beside(ref)` `in_front_of(ref)` `behind(ref)` `line_along(side)` `keep_clear(ref,side)`。`on/at/against_edge/keep_clear/in_zone` 是硬约束，其余是软约束，按代价计分。

### 9.4 CLI
- `cli.mjs catalog search "<词>" [--cat x] [--tag y] [--limit 20]`：按 id、别名、标签检索，输出 JSON。
- `cli.mjs describe <sceneId>`：输出每个节点的世界包围盒、可放置顶面、区域内的空位（最大空圆）。
- `cli.mjs ground <sceneId> <x> <z>`：地形上一点的高度、坡度、是否水下、水面高、离水边距离（粗估）。`ground <sceneId> --flat <半径> [--near x z]`：按填挖量排序的平地候选。
- 地形（`terrain` kind）：`plan.region.terrain` 取 `'pad'`（默认，区域落在地形上时压地基：区域内高度中位数、低于水面垫到水面上 0.3 米，地基写进 `params.pads = [[x, z, 半径, 过渡宽, 高度], …]`，地形本地坐标）、`'drape'`（在 y=0 平地上求解后逐件贴地，落地件下沉 0.03 米，叠放件跟随最近的落地件）或 `false`（不处理）。report 多 `terrain: { mode, floorY, cut, fill, … }`。页面与服务端共用 `src/objects/terrain.js` 的 `heightField()`，算的就是画面上的地。
- 地形局部编辑：`params.stamps = [[模式, x, z, 半径, 量], …]`（`raise`/`lower` 量为米，`flat` 量为目标高度，余弦钟形衰减）；`params.rivers = [{ w, d, pts: [[x, z], …] }]`（河面宽 w，河床在水面下 d 米，岸坡 max(3w, 40) 米）。顺序：原地形 → 笔刷 → 河道 → 地基。`ground <sceneId> --peak <x> <z> [半径]` 找半径内最高点。`drape` 模式落地件按坡面倾斜（贴合 70%，最多 20°；上面叠了东西的件保持水平）。
- 环境：`env.time`（0–24 时；不设或 <0 时用手调的 sky/sun/ambient）与 `env.weather`（clear/cloudy/rain/snow/fog）。天穹渐变、星星、雨丝、雪花都是运行时程序生成，不用贴图或外部模型；雾按镜头到焦点的距离自动放宽。
- `POST /api/shot { name, data }`：页面把当前画面（png data URL）存到 `.state/shots/<name>.png`，agent 验收用；页面句柄 `window.artDesk.shot(name)`。
- `cli.mjs solve <sceneId> <plan.json> --out <ops.json>`：输出一批 ops（`add` group 加 `add` asset，按依赖顺序排）和 report `{ placed, dropped:[{ref,why}], relaxed:[], substituted:[], lint:{ overlap, floating, outOfRegion, aisle } }`。同一个 seed 结果相同。不允许用穿插换数量：放不下就减件，并写进 dropped。

## 10. 生成器契约与 v1 兼容扩展（2026-12-09）

场景文件 `version` 保持 `1`，本节所有新增字段与 kind 均为**向后兼容增量**（缺省即旧版行为，现有 4 场景与既有测试零破坏）。

### 10.1 共享纯 JS 模块接口（`PARAMS / shape / expand / build`）

所有对象 kind（尤其是 5 个正交程序化生成器）统一采用**双端同源**接口，让服务端求解器/校验器与浏览器 WebGPU 渲染器共享同一几何真相，避免手抄形状表与漂移：

```js
// 1) 参数元信息（页面细调面板与校验共用，格式同既有 src/objects/*.js）
export const PARAMS = [
  { key: '...', label: '...', type: 'number|vec3|color|boolean|select|points', min, max, step, options, default }
];

// 2) 粗粒度几何真相（严禁 import three！Node 服务端与浏览器均可直接运行）
// 返回节点本地坐标系下的粗包围盒、可放置顶面与占用语义，防止千级子实例拖垮 describeScene / lintOps。
export function shape(params) {
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    surfaces: [/* { y, rect: [minX, minZ, maxX, maxZ], radius? } */],
    solid: true,        // false 表示非阻挡（如草花群落、粒子特效），lintOps 不算穿模
    footprints: [/* 可选粗占用多边形/圆 [{ x, z, r }]，用于树干/廊柱精确避让 */]
  };
}

// 3) 确定性展开（严禁 import three！严禁 Math.random()！）
// 仅用确定性 32 位整数哈希（如 FNV-1a + Mulberry32/SplitMix32）与标准 IEEE-754 f64 运算。
// 同 (params, seed, ctx) 在 Node 与浏览器输出完全一致；支持 ctx.densityScale（0..1，按确定性前缀截断，低档是高档的严格子集）。
export function expand(params, seed, ctx = {}) {
  return { instances: [/* 确定性实例/段/插座描述符 */], meta: {} };
}

// 4) 浏览器渲染构建（仅前端加载，可使用 THREE / TSL / quality tier）
export function build(params, { THREE, TSL, seed, quality, runtime }) { /* ... */ }
```

- **纯 JS 隔离红线**：服务端 `server/lib/solver.mjs` 与 `lintOps` 只调用 `PARAMS`、`shape(params)`（及必要时的 `expand()`），不触碰 `build()`；若生成器模块拆分纯逻辑，也可置于同目录 `*-core.js` 再由 `<kind>.js` 重导出 `PARAMS / shape / expand`。
- **防 lint 规模爆炸**：`scatter` / `fx` / `path` 即使在画面中渲染数百至数千实例，在 `describeScene` 与 `lintOps` 中仍按 `shape(params)` 返回的粗粒度包围盒/顶面/关键 `footprints` 参与判定，单节点保持 $O(1)$ 复杂度。
- **地形高度冻结红线**：`src/objects/terrain.js` 的 `heightField()` 高度数学计算保持冻结，双端（前端 `terrain.js` 与服务端 `terrain.mjs`）采样高度必须逐点一致。

### 10.2 5 个正交程序化生成器 kind

| kind | 核心用途 | `shape()` 语义 | 主要 `params`（均带安全默认值） |
|---|---|---|---|
| `path` | 贴地石板路、木栈道、篱笆、悬垂暖光小灯串 | 路径沿线粗包围盒；路面类 `solid: false` 并提供 walkable 掩码，篱笆类 `solid: true` | `style`（`stone`/`boardwalk`/`fence`/`string-lights`）、`pts`（`[[x,z], ...]`）、`width`、`spacing`、`height`、`sag`、`color`、`emit`、`seed` |
| `scatter` | 有机多簇树木、灌木、草海、野花、乱石群落 | 区域粗包围盒；草花类 `solid: false`，乔木类可暴露树干 `footprints` | `preset`（`trees`/`grass`/`flowers`/`rocks`/`mixed`）、`shape`（`circle`/`rect`/`ring`）、`radius`/`size`、`density`、`scaleRange`、`avoidPads`、`palette`、`seed` |
| `arch` | 参数化建筑骨架（木栈台、条纹遮阳棚、凉亭、木屋檐、暖光窗格） | 外轮廓包围盒 + 室内/甲板可放置 `surfaces`（供桌椅直接 `on` 落位） | `style`（`deck`/`canopy`/`pavilion`/`cabin`/`market-stall`）、`size`（`[w,h,d]`）、`roofStyle`、`stripeColors`、`windowGlow`、`seed` |
| `sign` | 离屏 `CanvasTexture` 中文/双语排版招牌与霓虹灯牌 | 牌体薄盒包围盒（`surfaces: []`） | `text`、`subtext`、`style`（`wood`/`neon`/`chalkboard`/`awning`）、`size`（`[w,h]`）、`bg`、`fg`、`emissive`、`mount`（`post`/`wall`/`hang`） |
| `fx` | 复用于 GPU 粒子内核的环境特效 | 发射体积粗包围盒，`solid: false` | `preset`（`fireflies`/`campfire-sparks`/`smoke`/`petals`/`bubbles`/`steam`）、`radius`、`height`、`count`、`color`、`speed`、`seed` |

### 10.3 向后兼容扩展字段（`overrides` / `terrain.pads` / `env.look` / `plan.json`）

1. **`overrides.motion`**（任意节点可选，缺省不启用）：
   ```json
   "motion": { "type": "float|spin|sway|breathe|orbit", "speed": 1.0, "amp": 0.15, "axis": "y", "phase": 0 }
   ```
   仅驱动渲染态视觉动画，不改写节点持久化 `transform`。
2. **`overrides.emit`**（任意节点可选，缺省不启用）：
   ```json
   "emit": { "color": "#ffcf86", "intensity": 1.8, "autoNight": true }
   ```
   当 `autoNight: true`（或目录零件声明了 `lightSocket`）时，黄昏/夜间自动点亮自发光并向光源池申请局部暖光（受 §11 画质档位灯光预算约束）。
3. **`terrain` `params.pads` 的铺装类型 `surface`**：
   - 保持兼容旧 5 元组 `[x, z, radius, feather, height]`。
   - 可选第 6 项指定铺装类型：`[x, z, radius, feather, height, surface]`，其中 `surface` 取 `'auto' | 'stone' | 'wood' | 'lawn' | 'gravel' | 'sand'`（缺省 `'auto'`，按柔和羽化边与周边地表混合，避免生硬沙饼）。
4. **`env.look`**（场景 `env` 可选对象，缺省关闭以保持 v1 旧场景观感一致）：
   ```json
   "look": { "preset": "natural|warm|cool|cinematic|stylized", "saturation": 1.0, "contrast": 1.0, "vignette": 0.0, "outline": false }
   ```
   `outline` 可为布尔值或 `{ thickness, color, strength }`，开启时在高档管线挂载 `OutlineNode` 风格化描边；中/低档自动优雅降级跳过后处理描边而不报错。
5. **`plan.json` 扩展**（§9.3 增量）：
   - 允许在 `plan.json` 顶层增设可选 `"env": { ... }` 与 `"camera": { "pos": [...], "target": [...], "fov": ... }` 字段；`cli.mjs solve` 将其转为同批 `env` op 一并输出，保持单步可撤销（不另建 `apply-plan` 编译器）。
   - 求解器关系词增量支持 `along(pathRef)`（沿路径均匀/交错排布）与 `facing_view`（朝向主视角/地基开口方向）。

## 11. 跨机型低/中/高三档画质配置（`quality: 'auto' | 'low' | 'medium' | 'high'`）

**一等目标**：美术台未来产出的场景必须在**所有主流机型**（集显轻薄本、中端台式机、移动端/WebGL2 回退环境、高端独显）上都能稳定流畅运转。画质分档**只调整渲染精度与修饰密度，绝不改变场景语义、地形高度或物体坐标**，且不写入 `scenes/<sceneId>.json`（纯客户端运行配置）。

### 11.1 三档声明式能力矩阵

| 能力维度 | `low`（低档 · 集显/移动端/回退保底） | `medium`（中档 · 主流轻薄本/中端机） | `high`（高档 · 中高端独显/演示精拍） |
|---|---|---|---|
| **分辨率缩放（DPR）** | `<= 1.0` | `<= 1.5` | `<= 2.0` |
| **图形后端** | WebGPU 或 WebGL2 自动回退 | WebGPU（不可用时安全回退 WebGL2） | WebGPU（不可用时自动降档或回退） |
| **方向光阴影** | 单张阴影贴图 `1024×1024`（关闭 CSM） | 2 级联 CSM `1536×1536` | 3 级联 CSM `2048×2048` |
| **后处理管线** | **关闭**（直接 `AgXToneMapping` 前向输出） | `RenderPipeline` + `FXAANode` + `BloomNode` + `AgX`（关闭 GTAO） | 全套 `RenderPipeline`（`pass()` + `GTAONode` + `BloomNode` + `FXAANode` + `AgX` + 可选 `env.look` / `OutlineNode`） |
| **PMREM IBL 贴图** | `128px` | `256px` | `256px` |
| **植被/群落/粒子密度（`densityScale`）** | `0.35×`（确定性前缀子集） | `0.70×`（确定性前缀子集） | `1.0×` |
| **局部光源池预算** | 最多 `2` 盏局部光（`0` 盏投影） | 最多 `6` 盏局部光（`<= 1` 盏投影） | 最多 `8` 盏局部光（`<= 3` 盏投影） |
| **地形着色** | 轻量地表着色（无三平面陡崖采样） | 2 倍频程序 LUT 微细节地表 | 完整 512px LUT + 三平面陡崖层理 |
| **水体与天气** | 简洁风格化水面 + 轻量天气表现 | Fresnel 深度渐变水面 + 中等 GPU 天气粒子 | 双层波纹深度/岸线白沫水面 + 全量 GPU 粒子与湿滑/积雪材质注入 |

### 11.2 `auto` 自动探测、动态滞回与用户覆盖

1. **启动探测（确定性）**：`quality: 'auto'` 时，页面根据渲染后端（WebGPU vs WebGL2）、GPU 适配器信息（`adapter.info` / WebGL renderer 字符串，识别软件渲染器、集显、移动 GPU 与独显）、最大纹理尺寸与设备内存/核心数，确定性地选定初始档位（`low` / `medium` / `high`）；若 WebGPU 初始化失败，自动无缝回退到 WebGL2 且最高锁定在兼容能力范围内。
2. **运行时滞回降/升档**：仅在 `auto` 模式下启用——持续数秒滑动窗口平均帧耗时超过降档阈值（如 `< 24 FPS` 持续 4 秒）自动降一档；帧率持续充裕（如 `>= 55 FPS` 持续 10 秒）且冷却期已过才尝试升一档，杜绝档位抖动。一旦用户手动固定档位，关闭自动滞回。
3. **覆盖优先级（高 → 低）**：
   1. URL 查询参数：`?quality=low|medium|high|auto`（供自动化测试、截图对比与分享链接精准复现）
   2. HUD 画质切换药丸 / JS 句柄 `window.artDesk.setQuality(tier)`（手动点击可持久化至 `localStorage`）
   3. 默认 `auto`

### 11.3 运行时观测、联系表与视觉遥测契约

页面在 `window.artDesk` 上暴露统一可观测与验收句柄（与 `cli.mjs shot` / `solve --commit --shot` 配合）：

- **`artDesk.setQuality(tier)` / `artDesk.getQuality()`**：
  - `tier` 取 `'auto' | 'low' | 'medium' | 'high'`；实时热切换渲染管线、DPR、灯光预算与密度而无需整页刷新。
  - `getQuality()` 返回 `{ requested, active, backend, reason }`。
- **`artDesk.stats()`**：
  ```json
  {
    "sceneId": "open-world",
    "rev": 12,
    "backend": "webgpu",
    "requestedQuality": "auto",
    "quality": "high",
    "dpr": 1.5,
    "viewport": [1280, 720],
    "fps": 60.0,
    "frameMs": 16.4,
    "drawCalls": 142,
    "triangles": 184200,
    "geometries": 68,
    "textures": 19,
    "lights": { "active": 4, "shadowCasters": 1 }
  }
  ```
- **`artDesk.captureContactSheet(options?)`**：
  - 自动隐藏编辑 Gizmo 与选框，依次拍摄 4 机位（主视角 / 人眼平视 / 顶视布局 / 主角特写）拼成 **2×2 联系表 PNG** 并恢复原机位。
  - 返回 `{ dataUrl, width, height, views: ["main","eye","top","hero"], telemetry }`。
- **确定性 PNG 视觉遥测 JSON Schema**（页面截图与离线 QA 基准共用同一口径）：
  ```json
  {
    "width": 1280,
    "height": 720,
    "meanLuma": 0.46,
    "contrast": 0.22,
    "crushedBlackPct": 0.015,
    "clippedWhitePct": 0.006,
    "heroCoverage": 0.41,
    "skyRatio": 0.27
  }
  ```
  - `crushedBlackPct`：相对亮度（Rec.709 $Y = 0.2126R + 0.7152G + 0.0722B$，sRGB 归一化至 `[0, 1]`）`< 0.02` 的像素占比（用于抓出死黑阴影与缺失 IBL）。
  - `clippedWhitePct`：相对亮度 `> 0.98` 的像素占比（用于抓出过曝与失控 Bloom）。
  - `heroCoverage`：当前焦点/主组物体在画面中的投影覆盖占比（目标区间 `0.25–0.65`）。
  - `skyRatio`：无几何遮挡的天穹/背景像素占比（用于防止 60° 俯拍泥地或全屏空天）。

## 12. 本地即时许愿

`src/wish/compiler.js` 和 `src/wish/lexicon.js` 是确定性白名单：放置、换材质、调选中参数、时间/天气、删除、撤销/重做、视图。每个分句必须整句命中，任何一条不满足（包括缺少必要的选中物体）即整句回退原 `POST /api/tickets`，不执行部分愿望。不调用模型；时间/天气值见 `SESSION.md`。

批量摆放的中心间距为 `max(footprint * 2.2, spacing)`；落点行与已有物体相交时，平移整行以保持间距，找不到可用位置时整句回退。

场景修改编译成 §2 的 ops，经一次 `POST /api/ops` 提交、一次撤销，然后按 §3 写已完成工单。撤销、重做与视图指令单独使用，分别直通对应 API 或页面状态。

## 13. Three.js kit

`build(params, { THREE, kit })` 可使用按需初始化的 `ctx.kit`。程序化 kind：`obelisk`、`armillary`、`tholos`、`flacon`、`procedural-form`。

- Greek：`marble obsidianGold patinaBronze basaltMoss terracotta mithrilRune`
- House：`terrazzo tile limewall paint varnishwood enamel fabric metal redwood`
- Belle：`wetCobble whiteMarble gildedRelief navyVelvet walnutCarved`

视图：`final`（默认）、`wire`、`clay`、`albedo`、`split`（四通道）。最终通道走 §11 渲染管线，套件材质在美术台使用统一天空 IBL。视图、切线位置、烘焙分辨率不写入场景文件。未知配方保留原观感并警告。

## 14. 多人实时协作、登录鉴权与标准 GAI 协议（v3）

线上共享许愿台（`wishdesk.agentgamelab.com`）与本地模式共享同一套服务端与协议，继续严守「零外部 npm 依赖、Node 20 兼容、服务端与页面零模型 API 调用」红线。

### 14.1 身份鉴权与环境变量

- 外部配置路径：`WISH_AUTH_CONFIG` / `WISHDESK_AUTH_CONFIG`（或 `WISH_AUTH_JSON` / `WISHDESK_AUTH_JSON`），明文密码/Key/Token 严禁入仓，统一使用 `scrypt:<salt>:<hex>` / `scrypt$<salt>$<hex>` 或 `sha256:<hex>` / `sha256$<hex>` 哈希。
- 独立数据目录：`WISH_DATA_DIR` / `WISHDESK_DATA_DIR`（设置后 `scenes` 落 `<dir>/scenes`，`.state` 落 `<dir>/.state`）。
- 本地测试开关：`WISH_AUTH_DISABLED=1` 仅对 `127.0.0.1` / `::1` 回环请求生效，生产环境（`NODE_ENV=production`）无外部配置时 fail-closed 拒绝启动。
- 登录端点（免登可达）：
  - `GET /api/auth/me` → `{ authenticated, authDisabled, authMode: "team_key"|"password", user, feishuEnabled, providers: { password, teamKey, feishu }, members }`
  - `POST /api/auth/login`：`{ userId, teamKey }`（兼容 `{ userId, password }`）→ 200 签发 `wishdesk_session`（`HttpOnly; Path=/; SameSite=Lax`，识别 HTTPS / `X-Forwarded-Proto: https` 自动附加 `Secure`）。
  - `POST /api/auth/logout` → 清除并撤销会话 Cookie。
  - 预留 `GET /api/auth/feishu/login` 与 `GET /api/auth/feishu/callback`（未配置飞书 OAuth 时返回 501）。
- 未登录访问其余 `/api/*`（`/api/auth/*` 与 `/api/gai/*` 除外）统一返回 `401`。

### 14.2 多人协作不打架

- **工单分路由与租约回收**：`POST /api/tickets` 记录 `authorId`、`authorName`、`authorColor`、`clientSessionId`、`targetAgentId`（显式传入 > `say` 中 `@agent` 解析 > 发单人 `defaultAgentId`）。工单被 `claim` 后默认持有 180s 租约（`leaseUntil`），超时自动释放回 `queued`。
- **实体/属性级 Write Set 乐观合并**：`POST /api/ops` 当 `baseRev < currentRev` 时按 Write Set 判断与中间提交是否相交；不相交自动 rebase 落盘返回 `200 { rev, rebased: true }`；`terrain` 节点的 `params.pads` 纯追加自动合并；真正冲突返回结构化 `409 { rev, conflictNodes, byAuthor }`。
- **Per-User Undo**：`POST /api/undo` `{ sceneId, force? }` 按当前登录用户撤销本人最近一笔；若期间他人改过该批触及节点且 `!force`，返回 `200 { needsConfirm: true, targetRev, targetLabel, touchedBy }`，带 `force: true` 才执行撤销。
- **定向截图**：`POST /api/shot-request` 支持 `targetClientSessionId` / `ticketId`，经 SSE 下发 `targetClientSessionId`，只由对应浏览器 Tab 响应，不劫持队友镜头。
- **轻量 Presence 与施工围栏**：`POST /api/presence` 上报 `{ sceneId, clientSessionId, selectedNodeIds, draggingNodeId, camera }`（30s TTL），`GET /api/presence?sceneId=<id>` 拉初始快照；经 `GET /api/events` 广播 `presence`、`workzone`、`agent_status` 事件。

### 14.3 标准 GAI 协议

Agent 侧通过 `Authorization: Bearer <token|teamKey>` + `X-Agent-Id: <agentId>` 访问 `/api/gai/wishdesk/:sceneId/{state, action, stream}` 及只读配套端点（`tickets/:ticketId/shot.png`、`catalog`、`ground`），详细规范见 [`docs/wishdesk-gai.md`](docs/wishdesk-gai.md)。
