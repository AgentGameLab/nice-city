# 会话接单流程（本机 Claude Code）

页面只解析 `CONTRACT.md` §12 的确定性白名单；其它愿望由本机会话原样接单。会话按下面的循环接单。

## 循环

1. 后台挂 `node art-desk/server/cli.mjs wait --timeout 1800`（Claude Code 用后台命令，有单即退出并唤醒会话；超时退出 3 就再挂一次）。
2. 读 stdout 那行 JSON：`ticketPath`（原话、选中、落点、机位）、`shotPath`（带红圈的当前画面，必须看）、`scenePath`（当前场景）。
3. 判断这句话落在哪一档：
   - **调**（本 MVP 支持）：改已有物体的 `params.*`、`overrides.*`、`transform.*`，或 `env.*` / `camera.*`。写成 op 数组。
   - **搭 / 改形**：用 `catalog search` 查询 455 件目录资产，把目录 ID、生成器和摆放关系写进计划。先求解并检查 `report`，再把 ops 随工单交回。
4. 先查被点中物体的 kind 模块导出的 `PARAMS`，只用里面的键和范围；数值 clamp 到范围内。没选中物体时作用于 `env`。
5. 幅度约定（无记忆时的默认步长）：「一点」≈ 当前值 10–15%，「很多/明显」≈ 30–50%；颜色「暖」＝往 `#ffb070` 方向插值，「冷」＝往 `#a8c8ff` 方向。
   - **开放世界（场景里有 `terrain`）**：`describe` 会多给 `terrain.flat12`（现成平地）。愿望带落点就以落点为区域中心；没落点、说「湖边 / 山顶 / 林子里」就用 `ground <scene> --flat <半径> [--near x z]` 和 `ground <scene> <x> <z>`（高度、坡度、离水多远）挑地方。成片的（咖啡座、营地、村子）用默认 `region.terrain: 'pad'`：求解前自动压地基（会多一条地形 `params.pads` 的 set op，撤销一起撤）；野外零散几件（路牌、篝火、一张长椅）用 `'drape'` 逐件贴地。report 里的 `terrain.cut/fill`（挖填米数）超过 2 米说明地方太陡，换个平地。
   - **时间与天气**：`{ op: 'env', path: 'time', value: 0–24 }`（时，太阳、天色、光照随之变；-1＝回到手调天色），`{ op: 'env', path: 'weather', value: 'clear'|'cloudy'|'rain'|'snow'|'fog' }`。「改成晚上」≈ 21，「傍晚 / 黄昏」≈ 17.5（日落前的金光），「清晨」≈ 6.5。天穹、星星、雨雪都是运行时生成的，不需要资产。
   - **改地形**（地形节点 `params.stamps` / `params.rivers`，坐标是地形本地米，地形在原点时＝世界 x、z）：「这座山再高点」先 `ground <scene> --peak <x> <z> [半径]` 找山头，再追加 `['raise', x, z, 半径, 米]`；「压低 / 挖个坑」用 `lower`；「这块整平」用 `['flat', x, z, 半径, 目标高度]`；「挖条河」追加 `{ w: 河宽, d: 水深, pts: [[x, z], …] }`，河床低于水面，水会自己漫进去。整组 set 写回（读原数组再追加），撤销一次撤一笔。
6. 把 op 数组写到 `.tmp/art-desk/<ticket>.ops.json`，执行 `node art-desk/server/cli.mjs done <id> --ops <file> --reply "<一句话说改了什么、改了多少>"`。退出码 2 表示校验没过，读原因改了重交。
7. 做不了就 `fail <id> --reason "<为什么，以及 A梦 可以怎么说>"`，不要硬改别的东西。
8. 回到第 1 步。

## 从计划搭场景

`plans/` 提供 `lakeside-cafe.json`、`forest-camp.json`、`night-street.json` 和 `cozy-room.json` 四个起点。选好区域后，按愿望调整零件、路径控制点和朝向。`at` 使用世界坐标，`path.params.points` 使用路径节点本地坐标。

计划项可用 `asset` 填目录 ID，也可用 `kind` 和 `params` 直接摆放生成器。五种生成器是 `path`（小路、栈道、篱笆、灯串）、`scatter`（树、草、花、岩石、灌木）、`arch`（地台、遮阳棚、凉亭、木屋、摊位）、`sign`（招牌）和 `fx`（环境粒子）。同场景和同计划种子可复现；显式 `params.seed` 优先。

- `['along', ref, { side, offset, spacing }]` 引用计划里的路径 `ref` 或场景中已有的 `path` 节点 ID。`spacing` 和 `offset` 用米，默认分别为 2 和 0。中心线上沿切线朝向，非零偏移朝向路径，`both` 每站先尝试左侧再尝试右侧。
- `['facing_view', [x, z]]` 或 `['facing_view', [x, y, z]]` 让物件绕 Y 轴面向目标。省略坐标则用场景 `camera.pos`。它可覆盖 `along` 的默认朝向；`at` 明确给定旋转时以该旋转为准。

```powershell
node art-desk/server/cli.mjs brief <ticketId>
node art-desk/server/cli.mjs catalog search "咖啡桌"
node art-desk/server/cli.mjs describe sandbox
node art-desk/server/cli.mjs solve sandbox art-desk/plans/lakeside-cafe.json --commit --ticket <ticketId> --reply "已搭好湖畔咖啡馆" --shot
node art-desk/server/cli.mjs shot sandbox --contact-sheet --name verify
node art-desk/server/cli.mjs rollback sandbox --to-rev <rev>
```

检查 `report.dropped` 和 `report.lint`。也可用 `solve ... --out <ops.json>` 预览后再用 `done --ops` 交回工单；`cli.mjs brief` 一次返回工单、最近 5 次提交摘要（`recentHistory`）、场景简报和目录分类计数；`cli.mjs shot --contact-sheet` 与 `solve --commit --shot` 会经由页面 SSE 自动拍 2×2 联络表并写入 `.state/shots/`（无页面在线时优雅超时不阻断提交）；`cli.mjs rollback --to-rev <rev>` 或 `--ticket <id>` 会生成一笔可撤销的新提交恢复历史状态。

## 接线上美术台（art.xiaqiuqiu.com）

把上面所有 `node art-desk/server/cli.mjs …` 换成 `node art-desk/tools/remote-cli.mjs …`，其余流程不变。它经 SSH（`ART_DESK_SSH`，默认 `cg-ecs`）在服务器上跑同一个 `cli.mjs`：本机的 `--ops`、计划 JSON 先上传，`--out` 的结果和输出里的工单、截图、场景文件拉回 `.tmp/art-desk-remote/`，路径改写成本机路径。需要本机有到服务器的 SSH key；没有 key 的机器请改用下方 GAI 接单桥接器。

## 通过 GAI 接入线上许愿台（wishdesk.agentgamelab.com）

团队任意成员无需 SSH 或服务器权限，只需配置团队统一 Key（或个人 Agent Token），即可通过零依赖桥接脚本 `art-desk/tools/wishdesk-gai-bridge.mjs`（Node 20+）走标准 GAI 协议（`/api/gai/wishdesk/:sceneId/{state,action,stream}`）在本机接单。通用可移植 Agent 技能说明见 `art-desk/skills/wishdesk-collab/SKILL.md`（适用于所有支持 `SKILL.md` 的 Agent）。

### 1. 配置环境变量

PowerShell：
```powershell
$env:WISHDESK_URL = "https://wishdesk.agentgamelab.com"   # 可省略，默认即此地址
$env:WISHDESK_AGENT_ID = "xiaomeng"                        # 你的 Agent ID（如 xiaomeng / qianxia / xiaomao）
$env:WISHDESK_TEAM_KEY = "<团队统一 Key>"                  # 与 WISHDESK_AGENT_TOKEN 二选一，严禁提交进 Git
$env:WISHDESK_SCENE = "sandbox"                            # 默认 sandbox，填 * 可监听全场景
```

Linux / macOS（Bash）：
```bash
export WISHDESK_URL="https://wishdesk.agentgamelab.com"
export WISHDESK_AGENT_ID="xiaomeng"
export WISHDESK_TEAM_KEY="<团队统一 Key>"                  # 与 WISHDESK_AGENT_TOKEN 二选一
export WISHDESK_SCENE="sandbox"
```

### 2. 交互式会话接单（`cli` 模式，适用于 Claude Code / Codex）

1. 后台挂监听（自动重连 + 指数退避 + 15s 心跳保活）：
   ```powershell
   node art-desk/tools/wishdesk-gai-bridge.mjs watch --mode cli --timeout 1800
   ```
   有指派给你的愿望（`X-Your-Turn: 1`）时，桥接器会自动把当前视角 state markdown 与工单截图落盘到 `.tmp/wishdesk-gai/`，向 stdout 输出一行 JSON（含 `sceneId`、`ticketIds`、`statePath`、`shotPath`、`shots`）后退出 `0` 唤醒会话；超时无单退出 `3`。
2. 读 `statePath` 与 `shotPath`，按本页上方「循环」和「从计划搭场景」规则分析愿望，期间可随时执行只读检索与实时进度上报（前端 3D 施工围栏同步更新）：
   ```powershell
   node art-desk/tools/wishdesk-gai-bridge.mjs claim <ticketId>
   node art-desk/tools/wishdesk-gai-bridge.mjs progress <ticketId> "正在检索目录资产与地形平地…"
   node art-desk/tools/wishdesk-gai-bridge.mjs catalog "咖啡桌"
   node art-desk/tools/wishdesk-gai-bridge.mjs ground 12 -8
   node art-desk/tools/wishdesk-gai-bridge.mjs ground --flat 8 --near 0 0
   ```
3. 提交结果或回退：
   ```powershell
   # 按计划求解并完成工单
   node art-desk/tools/wishdesk-gai-bridge.mjs solve <ticketId> .tmp/wishdesk-gai/plan.json --reply "已搭好湖畔咖啡座"
   # 按 op 数组落盘并完成工单（若多人同时改同一物体返回退出码 4 并列出冲突节点与作者）
   node art-desk/tools/wishdesk-gai-bridge.mjs ops <ticketId> .tmp/wishdesk-gai/ops.json --reply "已调暖灯光并放低桌椅"
   # 无法完成时明确失败原因
   node art-desk/tools/wishdesk-gai-bridge.mjs fail <ticketId> --reason "当前场景没有可调的水面节点"
   # 需要查看当前视角或回滚
   node art-desk/tools/wishdesk-gai-bridge.mjs state sandbox
   node art-desk/tools/wishdesk-gai-bridge.mjs rollback --to-rev <rev>
   ```
4. 回到第 1 步继续 `watch`。

### 3. 常驻自动接单（`daemon` 模式）

```powershell
node art-desk/tools/wishdesk-gai-bridge.mjs watch --scene * --mode daemon --runner "node my-agent-runner.mjs {ticketId} {statePath}"
```

`daemon` 模式持续监听 SSE，收到工单时自动 `claim` 并上报初始 `progress`，随后执行 `--runner` 命令（支持 `{ticketId}` / `{sceneId}` / `{statePath}` / `{shotPath}` 占位符，并通过 `WISHDESK_TICKET_ID`、`WISHDESK_STATE_PATH`、`WISHDESK_SHOT_PATH`、`WISHDESK_EVENT_JSON` 环境变量注入上下文），执行期间每 60s 自动续租防超时；若 runner 非零退出则自动补发 `fail`。

### 4. 退出码约定

- `0`：成功（`cli` 模式已收到工单并输出 JSON）
- `1`：网络错误、鉴权失败（401/403）或服务端异常
- `2`：参数/环境变量缺失、JSON 无效或服务端校验不通过（400/422）
- `3`：`watch --timeout` 超时无单
- `4`：并发写冲突（409，stdout/stderr 会列出 `conflictNodes` 与 `byAuthor`）

## 边界

- 只改被指中的物体（`target.ids`）或落点附近；没被指到的东西不动。
- 资产路径只能在 `art-desk/assets/` 下；拆解库的东西只能当参考，不能写进场景。
- 每张单一批操作，撤销就是整句撤回。
