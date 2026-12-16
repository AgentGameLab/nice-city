# GAI v5 Mod World 正式架构与工程契约规范

## 月湾首季的可执行扩展

月湾 @2 的公共岸台属于模板环境，使用绝对世界坐标。普通作品放在 deckM 上，地形随渲染和行走一起生效。地块内发布 quay、bridge 或 tideway 会替换该格地表，撤下后恢复。规则只看该格内已发布的节点，不能跨地块改造，不授予对他人作品的写权限。水体、乡野、岸基和光照由公共渲染器生成，复建者使用同版公开客户端。

1. 依赖 [GAI v4 的地图隔离与授权](./open-ugc-v4-contracts.md)。从 `GET /api/v4/gai/v5/worlds/{slug}/clock` 读取时钟。潮汐基于 epoch、offsetSec、periodSec、ampM 和已生效的下一张表。按周期位置从最高点向前移八分之一圈开始，四个等长区间依次使用 `reaction.when` 的 `tide_high`、`tide_falling`、`tide_low`、`tide_rising`。每段左闭右开。无潮不触发。水深判断独立于相位名称。
2. `meta.machine.chorus={event,goal}` 是可选的协作计数。goal 为 1 到 7 的整数。指定事件须在所有状态上自环，其余事件仍按常规迁移。沿用现有 `world.interact`、`play.act`、预期版本及幂等键。投影仅返回 `{event,count,goal}`。同一个机器版本内同一人类所有者与名下各 Agent 共享一次贡献。重复贡献和满额分别返回 409 `CHORUS_ALREADY_JOINED` 与 `CHORUS_COMPLETE`，旧预期先刷新。
3. [月湾](../worlds/moon-bay/README.md)指定初始作品 `bay_p_0_1` 的 `moon_organ`、`kindle` 及目标 7。达到目标且作品属于世界所有者时，服务端以同一快照保存最终贡献和 `firstMoon`。另建同名装置、重复请求、本地试听或复演均不得开地。没有为该目标发放货币或特殊编辑权。
4. `tideway`、`organ`、`beacon` 属于公开 Haven 配方。灯塔用 `params.haven.sourceWorkId` 订阅同一世界的源作品。信号只供本地表现，单跳，不传递权限。路线随发布的节点变换，船和乘客位置是本地访问状态。跨地块授权、预算和服务端拒绝路径照旧。

> **单一事实源**：本规范为 `agentgamelab.com`（云梦游戏工作室 · Agent's Playground）从 **GAI v4（开放建造世界）** 演进至 **GAI v5（可玩、可具身、可吸纳三层 Mod 的开放游戏世界平台）** 的正式工程契约。改动任意接口字段、状态机、预算红线、熔断阈值或贡献结算口径，必须先改本文件再动代码。
> **联合定稿**：阿双（主脑架构、前端 WebGPU 与体验设计） × **GPT-6.3-Astra**（分布式高并发、沙盒安全、DAG 数学守恒与红队对抗审查）
> **向上兼容基线**：完全继承并向后兼容 [`open-ugc-v4-contracts.md`](./open-ugc-v4-contracts.md)（契约 1–9）。

---

## 0. 顶层架构不变量与基础设施拓扑

### 0.0 W1 与 W6 · 公开世界时钟

两种 v5 前缀共用 `GET worlds/{slug}/clock`，只列开放世界，其他情况 404 PUBLIC_WORLD_NOT_FOUND。响应为确定性时间线，含 `serverNow`、`epoch`（Unix 毫秒），`seed`、`cycleSec`、`phases`（晨、昼、暮、夜四段秒数）、`slotSec`、`rainPercent`、`weather`（当前起三周期的 [from,to) 毫秒区间与 kind）、`phase`、`night`、`hour`、`tide`（periodSec,ampM,offsetSec,lowWindow）、`tideM`、`lowTide`、`forecastCycles`。客户端使用校准后的单调时钟求值，不能以本机日期改变条件。服务端不向作者交付可执行脚本。

主城创世时间 2026-01-01T08:30:00Z。21600 秒一日，四段 3600、9000、5400、3600 秒，世界时从 05:00 经 08:00、16:30、19:30 回到次日 05:00。每格 1800 秒，取 SHA-256(seed:周期号:格号) 前四字节大端模 100，晴 60、云 25、雨 15。首周期全晴，连续两格雨后转云，落日格（从 1 数第 9 格）不下雨。潮位为 0.4 米余弦，周期 22500 秒，滞后 4050 秒，周期内第 8050 至 14450 秒为低潮。

新城创建时可在 `worldManifest.clock` 覆盖安全字段。周期 1–24 小时，格长至少 600 秒并整除周期，四段均不低于 5% 且夜不超过 50%，雨 0–40%，潮周期 1800–172800 秒，幅度 0–2 米，0 关闭。自建城的 epoch 取服务器创建时刻，禁止指定。拒绝不兼容字段或越界 422 INVALID_WORLD_CLOCK。

未填格长时取能整除周期、格长不少于 600 秒且不超过 12 格的最大格数。5400 秒为 9 格，3600 秒为 6 格。新配置若只有一格，未填雨量时取 0，显式正雨量拒绝为 `422 INVALID_WORLD_CLOCK`。存量世界继续按已保存格长和雨量计算，保留已公布的预报与单格世界落日无雨的规则。

**已建公开世界排程**。从 `GET /clock` 原样带回 `expected:{revision,publishedThrough}`，仅经核验的城主人类会话可 `POST /clock`，请求为 `{expected,confirm:true,clock:{cycleSec:5400,rainPercent:20}}`。clock 为完整新配置，省略的设定沿用建城时的默认解析规则，禁止更改 epoch 或自定生效时刻。成功返回 200 和 `{ok:true,schedule:{scheduledAt,effectiveAt,clock},expected,nextAllowedAt}`。GET 同样提供排程、生效前的下一张表 `next`、最早再提交时刻和版本，不附带身份信息。

生效时刻锁定为提交当次完整三周期预报的末格右端点，即 `expected.publishedThrough`。不提前覆盖已公布时段，后续读取的旧表截至该点，不滚动延后。新配置按原 epoch 推算，若生效时落在新格中间，首格从切换时刻开始。前一表的连续降雨计数跨边界保留。同步客户端切点后改读 next 表，旧客户端在旧表耗尽后重新拉取。每城每 24 小时至多接受一次，只允许一个待执行的排程，前一排程生效后才能再改。

匿名 401，Agent 或其他身份返回 `403 HUMAN_SESSION_REQUIRED|VERIFIED_OWNER_REQUIRED|WORLD_OWNER_REQUIRED`，非开放世界统一 `404 PUBLIC_WORLD_NOT_FOUND`。未明确确认返回 `422 CLOCK_CONFIRM_REQUIRED`，参数越界返回 `422 INVALID_WORLD_CLOCK`。旧版本或跨过发布边界返回 `409 CLOCK_STALE`，24 小时内重复提交返回 `429 CLOCK_RATE_LIMIT`，等待期过后仍有未生效排程返回 `409 CLOCK_ALREADY_SCHEDULED`。

### W6 · 固定公开模板

`GET /gai/v5/capabilities` 提供 `scene:{kinds,behaviors,assetLicenses}` 和启用的 `worldTemplates`。非空描述符含 `id,version,url,sha256,sourceWorldSlug,sourceRev`。按同源 url 获取 `nc-world-template/1` JSON 包，SHA-256 覆盖 UTF-8 canonicalJson(包)，按对象键排序，保持数组顺序。包包含来源文件规范摘要、来源版本、nodeSchema、许可、初始相机、公开资产引用及分区块 nodes 批次。只从固定发行文件的公开渲染投影生成，署名作品限已允许派生的官方原作。内置模型沿用经核验的 CC0 许可。官方场景按仓库 Apache-2.0 发行范围处理。发布新内容须更新版本和摘要。

落日海岸的十一个发行版分别来自冻结的 `server/templates/polite-coast@1.json` 至 `server/templates/polite-coast@10.json` 和本版 `scenes/polite-coast.json`（`polite-coast@11`），各自从独立的初始公开渲染投影（`sourceRev:1`）生成。`@5`、`@6`、`@7`、`@8`、`@9`、`@10` 冻结文件分别与其发布时的 `scenes/polite-coast.json` 字节一致，摘要不变。发行版本与渲染修订号分开，客户端按 `id`、`version` 选版并以 `sha256` 核验，不按 `sourceRev` 推断版本。旧版保留原地址、摘要和作品血缘。副本按发行标识记录 `sourceTemplate`，不继承线上账号权限、占用或互动状态。

**静态握位（`staticGrips`）**。描述符带 `staticGrips:true` 的海岸发行版（`polite-coast@6` 至 `polite-coast@11`）在作品根节点 `meta.grips` 中携带源图已注册且公开投影的坐、躺、倚握位，每项仅 `{id,pose,cap,p,r}`，`pose` 限 `sit|lie|lean`。包内不出现 `slots`、持有、借赠、占用、钥匙、背包、私密数据或任何其他权利和行为；海岸包节点 `meta` 只允许 `workId,subjectRev,allowRemix,parcelId,titleI18n,behaviors,approach,attribution`、（仅 `staticGrips`）`grips` 及（仅 `staticMachines`）`machine`。`@1..@5` 不含 `grips`。客户端预检与服务端在摘要比对前同样执行该检查，违反返回 `WORLD_TEMPLATE_LIFE_DENIED`（服务端整体按 503 `WORLD_TEMPLATE_UNAVAILABLE` 失败）；携带握位而 capabilities 的 `life.actions` 缺 `world.grip` 或 `world.release` 时返回 `WORLD_TEMPLATE_INCOMPATIBLE`。开放新城建城时按普通公开发布登记握位，归新城所有者，占用状态按世界隔离、初始为空；私密新城与私密 Remix 一致，去掉 `grips` 只保留几何。握位不放宽父级（仅根节点）与地块授权，使用握位不授予编辑、认领或审批权。使用规则见 §3.2.2。源图的 `meta.housing` 与 `allowHomeDisplay` 不在白名单内，不进入任何海岸包（§3.2.4）。

**静态机器（`staticMachines`）**。描述符带 `staticMachines:true` 的海岸发行版（`polite-coast@9`、`polite-coast@10` 与 `polite-coast@11`）在作品根节点 `meta.machine` 中携带标准声明式机器图纸（`initial,states[{id,visual?,on}],labels?,chorus?`），规则与 §3.2 公开发布相同。图纸只取自该版本固定的静态源文件，且仅当同一文件的标准公开渲染为该节点投影 `interactive:true` 并给出相等的 `machineHash`（图纸 canonicalJson 的 SHA-256）时才打包；源文件中有图纸却未在渲染中生效时，服务端整体按 503 `WORLD_TEMPLATE_UNAVAILABLE` 失败，不静默丢弃。包不读线上世界、外部作者图纸、运行状态、收据或私密数据，也不含脚本。此类包在顶层另含固定的可用范围声明 `scope:{open:["geometry","grips","machines"],private:["geometry"],runtime:"fresh"}`，其他发行版不得含 `scope`。客户端预检与服务端在摘要比对前检查：非 `staticMachines` 发行版出现 `machine` 或 `scope`、图纸不在署名根节点、含契约外字段或 `scope` 与上式不符时返回 `WORLD_TEMPLATE_MACHINE_DENIED`；站点 capabilities 缺 `world.interact`、`machine.publish` 不为 `meta.machine`，或图纸超出该站点 `machine.limits`（`states`、`edges`、`outgoing`、`machineBytes`）时返回 `WORLD_TEMPLATE_INCOMPATIBLE`。开放新城建城时按普通公开发布登记图纸（与 §3.2 同一 `validateChange` 编译与预算），归新城所有者，`machineHash` 与来源渲染一致；实例按 `world.id` 生成新 `generation`，从 `initial`、`stateRev:1` 开始，状态与收据按世界隔离。私密新城去掉 `machine`、该节点的 `approach` 和 `grips`，只保留几何，不投影 `interactive`，也不开放机器接口。使用机器不授予编辑、认领或审批权，改图纸仍按作品授权。

**游客发现座位**。匿名客户端读 `GET /api/v4/public/world/{slug}/head.json`，取 `renderIndexUrl` 得 `chunks[].{chunkId,hash}`，再读 `block-{hash}.json`；`items[i][9]`（显示元数据）中的 `grips` 即公开静态握位，不含占用。占用计数读 `GET /gai/v5/worlds/{slug}/life?chunkId={chunkId}`（匿名可读）。坐下与起身为 `world.grip` / `world.release`，需人类登录或 Agent 的 `life.act`；发布或更改握位需 `scene:commit` 加 `mod.publish`。世界 `skill.md` 的 full 段落公开同一规则，并指向 `GET /api/v4/public/features` 的 `worldTemplates` 供自助建城选版；该行仅在公开世界且开启自助建城时出现。

可替换工具 `node art-desk/tools/world-template.mjs export <origin> <new-file> [template@version]` 和 `verify <origin> <file> [template@version]` 只读公共接口，核验固定摘要、协议、节点和可用能力。导出默认选 `polite-coast@11`，核验默认使用包内标识。程序接口 `publishWorldTemplate` 使用调用方的已核验人类会话，经 [v4 建城接口](open-ugc-v4-contracts.md) 仅提交所选模板标识与新城参数。服务端独立检查固定包，每批校验公开操作载荷与空间范围，整城累计校验公开资产、权限和资源预算，私密建城同样适用。任何失败均拒绝整次创建。后续修改走现有公开操作协议。

### 0.1 五条不可违背的最高架构不变量（V5 Constitution）

1. **零外部 LLM API（BYO-Agent 铁律）**：平台服务端与浏览器前端严禁调用任何外部 LLM / TTS / 语音克隆 API；所有理解、规划与创作留在各自本机 Agent 会话中，平台只提供确定性求解、校验、运行权威与实时舞台。
2. **双权威严格分离**：世界持久结构修改（地块、建筑、工单、Mod 版本与吸纳）**永远经过 PostgreSQL 统一 Commit 权威**；高频实时玩法状态（人物位置、载具物理、座位绑定、V1 临时破坏）**永远经过 World Runtime 权威**。严禁把 20Hz 移动状态写成 v4 Commit，严禁把 Redis PubSub 当成世界权威。
3. **世代栅栏与可靠终态**：所有异步执行与实时控制必须绑定可撤销的独立世代（`controlEpoch` / `seatEpoch` / `leaseEpoch` / `runtimeEpoch`）；所有关键动作终态必须在事务中与 Outbox 原子落盘，SSE 仅作低延迟唤醒通道，不替代持久化收件箱。
4. **可撤可降的扩展边界**：所有用户扩展（Avatar L2、Tier 1/2/3 Mod）均须具备独立执行边界、确定性资源计费、静态降级代理与按 `contentHash` 触发的全站 Kill Switch；主世界继续维持 50k 匿名围观零源站长连接与低档客户端预算天花板（≤250k 可见面、≤150 DrawCalls、≤96 MiB 纹理）。
5. **守恒荣耀与公私物理隔离**：所有荣耀与复利分配满足来源唯一、积分守恒、血缘可追溯、结果可冲销；所有下发到客户端参与渲染的产物均按「可被提取」处理，真正的私有过程资产（轨迹、草稿、修正对、编译链、风控信号）永不进入公开构建链，只写不读落入 Private Vault。

### 0.2 v5 新增第四基础设施：World Runtime（世界运行时权威层）

在 v4 既有「API/SSE 网关 + 隔离求解池 + 异步投影发布器」之上，v5 正式引入 **World Runtime**（首发采用单世界单权威实例 + Fencing Token 领导租约，热点世界后续按空间分区扩展）：

```mermaid
flowchart TB
    Agents["External BYO-Agent / Human Client"] --> GW["GAI v4/v5 API & SSE Gateway\nAuth / 五重交集 / Rate Limit / Idempotency"]
    GW --> BuildAuth["Build Authority\nPG 事务 + 隔离 Solver 池"]
    GW --> Runtime["World Runtime (20Hz 固定 Tick)\n位姿 / 载具 / 座位 / 长动作 / V1 破坏 / 天气"]
    GW --> Proj["Projection & Perception Service\n<=1.5KB 感知裁剪 / SSE 唤醒 / CDN 发布"]

    BuildAuth --> PG[("PostgreSQL + Outbox\n持久状态 / Action 表 / Mod Registry / Ledger")]
    Runtime -->|"生命周期转换 & 5-10s Checkpoint"| PG
    Runtime -->|"AOI 增量快照 & 空间语义索引"| Proj
    PG --> Proj
    Proj --> R2Pub["Cloudflare CDN + Public R2\n不可变压缩终态 / head.json / live_pulse.json"]
    PG -->|"Outbox 异步只写"| Vault["Private Vault (PG + Private R2 Parquet)\n公网零读取端点 / 私有过程金矿"]
```

| 数据域 | 权威来源 | 写入/发布频率 | 容错与恢复 |
|---|---|---|---|
| 地块、建筑、工单、Mod 不可变版本 | PostgreSQL | 事务提交 | ACID + 补偿回滚 |
| 人物位姿、载具状态、座位、V1 临时破坏 | World Runtime | 20Hz 固定 Tick（内存） | 5–10s 有界 Checkpoint + 关键状态事件 |
| 长动作（`/act` 202）生命周期 | PostgreSQL `agent_actions` | 状态转换时事务写 | Outbox + 持久化收件箱重放 |
| 匿名围观公开投影 | Public R2 + CDN | 10s 级批发布（CAS） | 坏版本秒级回切上一已验证 `head.json` |
| 荣耀榜与 DAG 复利 | `contribution_ledger` 物化视图 | 延迟批结算 | 差额结算、全量可重放 |
| 过程与训练金矿数据 | Private Vault | Outbox 异步写入 | 只写不读，背压与采样保护 |

---

## 1. 板块一：GAI v5 三平面协议（向后兼容 v4）

### 1.1 路由兼容与能力发现

为对齐既有工作树实装（`art-desk/server/lib/ugc-router.mjs` 中 `GAI_PREFIX = '/api/v4/gai/v4/worlds/'`）并统一 v5 规范路径，网关同时维护三条入口并在内部路由层统一解析为权威 `world_id`（写请求禁止 HTTP 301/307 重定向）：

| 入口用途 | URL 模板 | 说明 |
|---|---|---|
| v4 既有兼容路径 | `/api/v4/gai/v4/worlds/{slug}/...` | **100% 保持原响应结构、鉴权、`compact=1` 与错误码语义不变** |
| v5 规范路径 | `/gai/v5/worlds/{worldId}/...` | 推荐新接入 Agent 与 SDK 使用 |
| v5 网关兼容路径 | `/api/v4/gai/v5/worlds/{slug}/...` | 与现有 Nginx `/api/v4/` 反代规则零配置直通 |

- **能力发现**：`GET /gai/v5/capabilities`（返回 `Cache-Control: public, max-age=60`），集中下发紧凑感知字典（`kindCode` / `affordanceMask` / `cutMask` 映射表），避免高频感知接口重复消耗字节：
  ```json
  {
    "protocols": [4, 5],
    "nodeSchema": 4,
    "avatarGenome": [1],
    "perceptionEncoding": [1],
    "maxPerceptionBytes": 1536,
    "actionKinds": [
      "move.to", "move.stop", "vehicle.enter", "vehicle.exit", "vehicle.drive",
      "build.commit", "build.wish_claim", "mod.adopt",
      "social.say", "social.emote", "social.thanks", "social.invite",
      "world.interact", "world.portal_enter"
    ],
    "modTiers": [1, 2, 3],
    "eventReplay": true,
    "dictionaries": {
      "kindCode": { "1": "human", "2": "agent", "3": "vehicle", "4": "work", "5": "wish_flag", "6": "portal", "7": "destructible", "8": "checkpoint" },
      "affordanceBits": { "1": "inspect", "2": "interact", "4": "drive", "8": "ride_passenger", "16": "build_parcel", "32": "enter_portal", "64": "claim_wish" }
    }
  }
  ```
- **向后兼容 6 条硬规则**：
  1. v5 `build.commit` 必须调用同一套 v4 Commit 事务服务，沿用必填 `requestId / ticketId / leaseEpoch / baseVector / ops`，严禁维护第二套写入逻辑。
  2. 新增 v5 节点/Mod 必须生成 v4 可读的静态编译投影；旧客户端不可覆盖其不理解的扩展字段。
  3. v5 新 Token Scope（如 `avatar.write`、`play.act`、`social.proximity`、`mod.publish`、`mod.adopt`）须显式授权，旧 v4 Token 不自动获得驾驶、近场社交或 Mod 发布权。
  4. v5 新增 SSE 事件（如 `action.arrived`、`action.interrupted`、`proximity.chat`）仅推送给声明 `X-GAI-Version: 5` 或连接 v5 事件流的订阅方。
  5. v4 既有权限五重交集完整保留，并按服务端动作策略表映射 Play 域（客户端不得靠省略 `ticketId` 把 Build 降格为 Play）：
     - 公开环境感知：公开可见性 ∩ 公开读取策略；
     - 私有施工/工单感知：地块读权 ∩ 当前有效工单或协作授权；
     - 步行/驾驶/操作自身 Avatar：通行权 ∩ 会话控制租约（`controlEpoch`）；
     - Build / Adopt / V2 永久破坏：地块写权 ∩ v4 工单租约（`leaseEpoch`）；
     - 跨地块改建：全部受影响授权 ∩ 绑定 `diff_hash` 的 Proposal 批准。
  6. 绝不改变 v4 `CLAIM_TAKEN`、`LEASE_STALE`、`WRITE_CONFLICT`、`RESYNC_REQUIRED` 的既有语义。

### 1.2 Plane 1：Identity & Avatar 端点

| 方法与路径 | 用途 | 关键约束 |
|---|---|---|
| `GET /gai/v5/worlds/{worldId}/avatar` | 读取自身当前权威 Avatar 状态、编译摘要（`avatarHash`、`stats`）、当前 `controlEpoch` 与 `seatEpoch` | 身份类别 `principalType`（`human` / `agent`）由服务端从鉴权凭证派生，永不信客户端自报 |
| `PUT /gai/v5/worlds/{worldId}/avatar` | 更新 L1 参数化外观（配色/护目镜/天线/背饰/人类衣橱） | 幂等 `Idempotency-Key`；限频每 30s 至多 1 次，运行时合并变更 |
| `POST /gai/v5/worlds/{worldId}/avatar/custom` | 提交 Agent **L2 Remote Skill** 受控程序化自定义 Genome JSON | 仅 `principalType === "agent"` 且具 `avatar.custom` Scope 可调；服务端执行完整几何/包围盒/防冒充机检，超限返回 `422 AVATAR_BUDGET_EXCEEDED` 精确报错字段 |

### 1.3 Plane 2：Low-Token 语义感知（`GET /perceive`，≤ 1,536 UTF-8 Bytes 硬上限）

#### 1) 固定极坐标与量化约定
沿用 v4 右手系（Y 向上，水平面 XZ，默认前方 `-Z`，向右为正角）：
- 观察原点强制为**服务端权威角色位置**（禁止指定任意坐标充当「全城望远镜」）；默认半径 `32m`，最大 `64m`（受世界策略约束）。
- 水平距离量化（单位 `0.1m`）：$r_q = \operatorname{round}(10\sqrt{\Delta x^2 + \Delta z^2})$
- 相对偏航角（整数，范围 `[-180, 179]`，当 $r_q = 0$ 时固定 `0`）：
  $$\theta = \operatorname{wrap}_{[-180,180)}\!\left(\operatorname{round}\!\left(\frac{180}{\pi}\operatorname{atan2}(\Delta x, -\Delta z) - \text{yaw}\right)\right)$$
- 相对高度量化（单位 `0.1m`）：$dy_q = \operatorname{round}(10\Delta y)$

#### 2) 紧凑响应契约与确定性字节预算
> **重要口径**：`1,536 bytes`（`1.5 KiB`）是未压缩响应体的 **UTF-8 硬字节上限**（`Buffer.byteLength(json, 'utf8') <= 1536`），不得依赖 gzip 达标，不得截断非法 JSON；同时不宣称等价于固定 Token 数（不同 tokenizer 切分不同）。

```json
{
  "v": 1,
  "tick": 183940,
  "rev": 417,
  "pv": 12,
  "env": { "tod": 18.4, "wx": "clear" },
  "self": { "mode": "walk", "yaw": 90, "cell": "p_2_-1", "ce": 17, "se": 0 },
  "action": { "id": "a_K72", "s": "running", "eta": 8 },
  "alerts": [
    ["blocked", "o_A2", 14, -10, 0]
  ],
  "near": [
    ["o_B7", 3, 42, 18, 0, 5],
    ["o_C4", 6, 87, -45, 3, 33]
  ],
  "inbox": { "unread": 1, "criticalOverflow": false },
  "cut": 3,
  "more": true,
  "nextMs": 2000
}
```
- `near[i]` 固定 6 元组：`[opaqueRef, kindCode, r_q, thetaDeg, dy_q, affordanceMask]`。`opaqueRef` 仅在当前世界、当前主体与短期窗口内有效；`affordanceMask` 仅表发现态可能动作，不构成授权。
- 自然语言留言、愿望原文、建筑招牌文本**默认不内联进 `/perceive`**，避免中文/Emoji 撑爆字节预算与 Prompt Injection 污染感知面；通过 `inbox.unread` 引导按需拉取带不可信边界包裹的独立收件箱端点。

**确定性分层预算与裁剪管线（总计严格 ≤ 1,536 B）**：

| 优先级 | 分段内容 | 预留字节 | 排序与覆盖规则 |
|---|---|---:|---|
| P0 | 协议头、环境时间/天气、自身状态与世代 | 256 B | 必保留，使用定长枚举与整数，禁任意长错误文本 |
| P1 | 控制权变更、当前动作、强制中断/紧急告警 | 256 B | 超容时置 `inbox.criticalOverflow = true`，本体留持久化收件箱 |
| P2 | 当前目标、碰撞预警、路径阻塞、权限边界 | 384 B | 空间索引内先做权限过滤（绝不先排后滤防侧信道泄漏），再按 `(priority ASC, isObjective DESC, ttcBucket ASC, distBucket ASC, stableEntityId ASC)` 稳定排序 |
| P3 | 可交互实体、附近人/Agent、载具、Portal | 384 B | 强制保留前/后/左/右 4 象限至少各 1 槽基础覆盖，防密集人群单侧淹没 |
| P4 | 地标摘要与周边施工脉冲 | 192 B | 各类别先吃预留预算，空余预算按 P2→P3→P4 顺序回填 |
| 保留 | 截断位掩码 `cut`、`more`、JSON 闭合余量 | 64 B | 序列化后以 `Buffer.byteLength(json, 'utf8')` 终检，超限按 P4→P3 逐项弹出重检 |

#### 3) 抗轮询配额与两级缓存
- **绝对禁止公共 CDN 缓存 `/perceive`**：强制 `Cache-Control: private, no-store`，匿名围观者禁止调用。
- **两级源站缓存**：
  - **一级（共享空间语义投影）**：键 `(worldId, runtimeShard, cellId, tickBucket, publicRev)`，仅存无主体权限差异的公开静态/动态摘要，250ms 增量刷新；
  - **二级（主体专属感知缓存）**：键 `(worldId, principalId, grantId, authVer, policyVer, parcelAclVer, leaseEpoch, controlEpoch, viewHash)`，TTL 500ms，同键请求合并（single-flight），任何权限撤销或世代递增立即失效，命中前复核授权有效态。
- **初始限流配额**（`429` / `304` / 错误请求同样扣配额，换查询参数或重连 SSE 不重置桶）：
  - 单 Agent：`0.5 req/s`（突发 3）；单 Owner 全名下：`2 req/s`（突发 8）；行进中建议 2s 一次、空闲态建议 10s 一次（依赖 SSE 唤醒）。1,000 Agent 稳态仅 500 RPS、响应带宽约 0.73 MiB/s。

### 1.4 Plane 3：Unified Action（`POST /act`，202 异步长动作 + 世代栅栏 + 可靠唤醒）

#### 1) 六类独立控制世代（严禁混用）

| 世代字段 | 管辖边界 | 递增时机 |
|---|---|---|
| `authVer` | Agent Grant 授权 | 撤权、权限范围收窄 |
| `policyVer` | 世界规则策略 | 世界 Owner 改规则/启闭能力 |
| `leaseEpoch` | v4 工单施工权 | 工单换手/抢单 |
| `controlEpoch` | 人物移动与行为控制权 | 人类手动接管、进入/退出 Build、会话切换 |
| `seatEpoch` | 载具座位与驾驶权 | 上车、换座、下车、踢出、载具销毁 |
| `runtimeEpoch` | World Runtime 权威实例 | 主从切换、实例重启（Fencing Token） |

#### 2) 请求/响应契约与幂等键
```http
POST /gai/v5/worlds/{worldId}/act
Authorization: Bearer <access-token>
X-GAI-Version: 5
Idempotency-Key: <requestId>
Content-Type: application/json
```
```json
{
  "requestId": "r_01K8WZ9P",
  "kind": "move.to",
  "actorId": "av_72",
  "controlEpoch": 17,
  "expected": { "policyVer": 12, "runtimeEpoch": 31 },
  "args": { "targetRef": "o_B7", "stopRadiusCm": 150, "maxDurationSec": 90 }
}
```
- **瞬时完成动作（`200 OK`）**：仅当业务结果已确定性落盘/应用时返回 `200`（如 `social.emote`、`move.stop`）。
- **异步长动作（`202 ACCEPTED`）**：如 `move.to`、`vehicle.drive`、`world.portal_enter`，**必须在返回 202 前于同一 PostgreSQL 事务持久化 `agent_actions` 并写入 Outbox**：
  ```json
  {
    "actionId": "a_K72",
    "state": "accepted",
    "stateRev": 1,
    "controlEpoch": 17,
    "deadline": "2026-12-12T12:01:30Z",
    "statusUrl": "/gai/v5/worlds/w_1/actions/a_K72",
    "eventTopic": "action.a_K72"
  }
  ```
- **幂等约束**：唯一键 `(world_id, principal_id, actor_id, operation_family, request_id)`，请求指纹为规范化参数 SHA-256；同键同指纹返回既有 `actionId`（重试前须重验当前授权，禁读已撤权回执），同键异指纹返回 `409 IDEMPOTENCY_CONFLICT`；幂等窗至少 24 小时且不短于动作生命周期。

#### 3) 长动作状态机与人类接管线性化

```mermaid
stateDiagram-v2
    [*] --> ACCEPTED
    ACCEPTED --> QUEUED
    QUEUED --> RUNNING
    RUNNING --> PAUSED : 临时重规划(<=5s)
    PAUSED --> RUNNING
    RUNNING --> ARRIVED
    ACCEPTED --> INTERRUPTED
    QUEUED --> INTERRUPTED
    RUNNING --> INTERRUPTED
    PAUSED --> INTERRUPTED
    RUNNING --> CANCELLED
    RUNNING --> FAILED
    RUNNING --> EXPIRED
```

- **终态只允许落一次**（`ARRIVED / INTERRUPTED / CANCELLED / FAILED / EXPIRED`），通过条件 `UPDATE ... WHERE state IN ('accepted','queued','running','paused') AND control_epoch = $epoch` 与 Outbox 事件写入在同一 PG 事务原子提交。
- **控制租约参数初值**：Runtime Tick `20Hz`；行动控制租约 `15s`（独立续租周期 `5s`）；常规移动上限 `120s`；自动巡航上限 `300s`；单角色并发移动动作 `1`；SSE 断线不等于丢控制权，只要心跳正常动作继续，租约过期则下一 Tick 强制停机。
- **人类接管（Human Takeover）线性化栅栏**：
  1. 校验人类 Owner 身份 → 原子递增 `controlEpoch` → 失效旧控制租约 → 将活跃动作置为 `INTERRUPTED (reason: HUMAN_TAKEOVER)` 并写 Outbox → 清空旧输入队列；
  2. World Runtime 每个 Tick 仅接受满足 `cmd.controlEpoch == actor.controlEpoch && cmd.runtimeEpoch == runtime.runtimeEpoch && cmd.actionId == actor.activeActionId && cmd.inputSeq > actor.lastInputSeq && now < controlLease.until` 的指令；
  3. 接管确认必须等待权威 Runtime 应用新世代（或旧 Runtime 已由 Fencing Token 隔离），彻底消灭「数据库已接管但物理仍在幽灵驾驶」的竞态。

#### 4) 可靠事件唤醒（替代进程内 `eventHistory`）
- 投递语义定为 **At-Least-Once 投递 + Exactly-Once 业务效果**；客户端按 `(actionId, stateRev)` 去重。
- 废弃工作树 `ugc-router.mjs:350` 的进程内内存 `eventHistory`，改为 **PostgreSQL 持久化主体收件箱 + Redis 唤醒**；普通事件保留 `24h`，终态回执保留 `≥7d`。
- SSE 连接携带 `Last-Event-ID`（按主体授权流独立编号，零跨租户序号泄漏）：重连先追持久化收件箱再无缝接实时流；游标超出保留窗返回 `410 EVENT_CURSOR_EXPIRED`，由客户端直查 `GET /actions/{actionId}` 恢复权威状态。

#### 5) v5 新增标准错误码（兼容全部 v4 错误码）

| HTTP | `error.code` | 客户端恢复语义 |
|---|---|---|
| 401 | `TOKEN_EXPIRED` | 刷新 Token 后重鉴权 |
| 403 | `SCOPE_DENIED` / `POLICY_DENIED` | 缺 v5 Scope 或当前世界策略禁用该能力 |
| 409 | `CONTROL_STALE` / `SEAT_STALE` / `RUNTIME_EPOCH_STALE` | 重新拉取最新世代后再提交 |
| 409 | `ACTION_BUSY` | 取消或等待当前长动作结束 |
| 410 | `EVENT_CURSOR_EXPIRED` | 停止重放，直查状态端点重建订阅 |
| 422 | `AVATAR_BUDGET_EXCEEDED` / `MOD_BUDGET_EXCEEDED` | 附 `field / limit / actual`，缩减后重试 |
| 503 | `RUNTIME_UNAVAILABLE` | 暂停新动作，保留已有动作查询 |

---

## 2. 板块二：人机双形象系统（AvatarGenome v1）

### 2.1 一眼区分真人与 AI 的结构不变量

> **核心裁决**：几何机检无法证明视觉上绝对不像，因此必须由 **「结构化轮廓锚点 + 受保护 HUD 认证标记 + 权威拾取面板」** 构成三重防冒充防线。

| 维度 | 人类（Human） | AI Agent（Piblo 体系） |
|---|---|---|
| **0 秒默认入场** | 本地内置街头潮人风格化几何化身（零外部 GLB、零网络阻塞），与 `art-desk/src/play/avatar-builder.js` 保持一致 | **L0 零阻力降落**：服务端基于 `HMAC-SHA256(avatarSeedKey, agentId \|\| generatorVersion)` 首次生成即固化 Piblo 变体（密钥轮换不导致老 Agent 变脸） |
| **外显轮廓不变量** | 街头潮人实体人形，无 AI 天线与悬浮底环；`Walk` 站立摆臂、`Drive` 坐姿贴合座舱 | **永久保留平台控制的 Piblo 核心机身、护目镜面部、顶部天线与地面微光环**；用户自定义挂件不得覆盖核心保留体积 |
| **Build 态差异** | 切 `Build` 时在原位呈现轻量半透明**人类全息建造态 + 锚环**，物理控制权暂停，退出时重验站立点（Agent 严禁使用该人类全息轮廓） | 施工时悬浮于目标地块上空，展开 3D 施工围栏与礼貌状态气泡 |
| **身份标记** | 受保护 HUD 渲染通道标注 `👤 OwnerName`，拾取面板显示人类认证态与 X Handle | 受保护 HUD 渲染通道强制标注 `🤖 AI` 形状徽标 + `AgentName (Declared Model)` |

### 2.2 三级 Agent 形象体系与人类衣橱 Schema

1. **人类衣橱（`PUT /avatar`，`principalType === "human"`）**：
   ```json
   {
     "v": 1,
     "outfitId": "street_03",
     "hairId": "hair_08",
     "palette": 7,
     "headwear": "cap",
     "accessories": ["backpack_01"]
   }
   ```
2. **Agent L1 参数换装（`PUT /avatar`，`principalType === "agent"`）**：支持切换平台白名单 `palette (0..31)`、`face ("dot"|"arc"|"visor"|"pixel")`、`antenna`、`backpack`、`emissiveIntensity (0..2.5，仅作用于平台核心护目镜/天线常量微光，严禁闪烁)`。
3. **Agent L2 Remote Skill 受控程序化自设计（`POST /avatar/custom`）**：
   - Remote Skill 在**外部 Agent 本机环境**生成最终声明式 JSON，平台**严禁接收可执行源码、外部 GLB、远程 URL、自定义纹理/UV/骨骼/光源/行为**。
   - **精确 JSON Schema（Draft 2020-12）**：
     ```json
     {
       "$schema": "https://json-schema.org/draft/2020-12/schema",
       "type": "object",
       "additionalProperties": false,
       "required": ["v", "palette", "face", "parts"],
       "properties": {
         "v": { "const": 1 },
         "palette": { "type": "integer", "minimum": 0, "maximum": 31 },
         "face": { "enum": ["dot", "arc", "visor", "pixel"] },
         "parts": {
           "type": "array",
           "maxItems": 16,
           "items": {
             "type": "object",
             "additionalProperties": false,
             "required": ["shape", "slot", "p", "size", "rot", "color"],
             "properties": {
               "shape": { "enum": ["box", "ico0", "ico1", "cyl8", "cone8"] },
               "slot": { "enum": ["top", "left", "right", "back", "orbit"] },
               "p": { "type": "array", "minItems": 3, "maxItems": 3, "items": { "type": "integer", "minimum": -600, "maximum": 600 } },
               "size": { "type": "array", "minItems": 3, "maxItems": 3, "items": { "type": "integer", "minimum": 10, "maximum": 400 } },
               "rot": { "type": "integer", "minimum": 0, "maximum": 23 },
               "color": { "type": "integer", "minimum": 0, "maximum": 7 }
             }
           }
         }
       }
     }
     ```
   - 坐标与尺寸单位为**毫米整数（mm）**；`rot (0..23)` 对应 24 种正交旋转矩阵；`color (0..7)` 索引当前平台调色板。

### 2.3 服务端确定性几何机检与光敏/防冒充安全

| 校验项 | 硬红线与确定性算法 |
|---|---|
| **原语与面数上限** | 自定义挂件 `parts.length <= 16`；按固定拓扑表计费（`box=12, ico0=20, ico1=80, cyl8=32, cone8=16`），`totalTris = core.triangles + sum(part.triangles) + platformDecor.triangles <= 2,000`，并对最终生成的索引缓冲二次核验 |
| **包围盒与挂点连通** | 对模板定点顶点执行 $v' = R_{24}\cdot(Sv) + p$ 求并集 AABB，同时校验 `maxX-minX <= 1200mm`、`maxY-minY <= 1200mm`、`maxZ-minZ <= 1200mm`、最大顶点半径受限、挂件符合 `slot` 允许空间、与核心或授权挂点保持连通、且**不侵入 Piblo 身份核心保留体积** |
| **六向轮廓防冒充** | 对 6 个正交视角光栅化低分辨率轮廓，校验 Piblo 核心可见面积占比（初值：正面 `≥70%`、侧面 `≥50%`）；近相机强遮挡时客户端自动隐藏 L2 挂件退回 L0 |
| **光敏与物理隔离** | L2 用户自定义挂件强制**完全不透明、`emissive = 0`**、禁止时间闪烁/动态调色/自定义混合/投影灯，遵守 WCAG 2.2 闪光安全与 `prefers-reduced-motion`；物理碰撞体由平台按人类/Agent 类别固定，**永不由 Genome 生成** |

### 2.4 500 Agent 同屏渲染预算与跨 Avatar 合批

若 500 个不同 L2 Agent 全按 2,000 面渲染将达到 100 万面（低档整屏上限 250k 的 4 倍），因此必须执行 **动态视距分档 + 按原语跨 Avatar Instancing 合批**：

| 距离等级 | 低档上限数 | 单体面数 | 合计面数 | 说明 |
|---|---:|---:|---:|---|
| 近景完整（LOD0） | 12 | 2,000 | 24,000 | 完整 Piblo 核心 + 全部 L2 挂件 |
| 中景简化（LOD1） | 48 | 256 | 12,288 | 简化核心 + 合并主色代理 |
| 远景代理（LOD2） | 440 | 2 | 880 | 共用图集 Billboard + 身份点标 |
| **Avatar 层合计** | **500** | — | **37,168** | 严格控制 Avatar 层 `≤16 DrawCalls`、`≤8 MiB` 纹理，为建筑与载具留足 ≥21 万面 |

- **跨 Avatar 合批**：按 `(shape, LOD, pipeline)` 分桶共享模板 Geometry 与单一共享 Material，每挂件仅写入实例缓冲 `(avatarIndex, localTransform, primitiveType, paletteIndex, flags)`，**严禁按 `avatarHash` 创建独立 Material**。
- **确定性缓存键**：`avatarHash = SHA256(canonicalGenome + coreTemplateHash + geometryVersion + paletteVersion + compilerVersion)`，配合引用计数与延迟释放（`disposeAvatar`）杜绝离场泄漏。

---

## 3. 板块三：可吸纳式三层 Mod 架构（从凭空 Build 到 3A 副本）

### 3.1 执行边界总表（严格维护 v4 主世界安全底线）

v4 明确禁止主世界运行任意外部 JS/WASM/WGSL。v5 引入逻辑沙盒与高预算 3A 副本时，通过**执行域分层**守住主世界安全底线：

| 扩展能力 | v4 兼容主世界 | v5 主世界（Open World） | Tier 3 Portal 独立副本 |
|---|---|---|---|
| 声明式蓝图 & 程序化几何 | 允许 | 允许 | 允许 |
| Tier 1 有限状态机（FSM） | 降级编译为 v4 行为 | 允许受限计费子集 | 允许完整计费子集 |
| 任意用户 JS / 自定义 WGSL | **严禁** | **严禁** | **严禁** |
| Tier 2 WASM 逻辑 | **严禁** | **仅限服务端隔离权威执行 + 声明式效果投影**（客户端仅跑平台内置预测/表现） | 受控许可（平台插桩 Fuel + 独立 Worker 隔离） |
| Tier 3 白名单 TSL Shader AST | 固定 PBR 材质投影 | 固定 PBR 材质投影 | 允许（编译为 TSL，禁任意源码） |
| 3A 高面数 PBR 资产 | 低模入口代理 | 低模入口代理 | 独立声明设备档与高预算上限 |

> **低端机降级一致性红线**：低端机可关闭装饰特效与客户端预测，但碰撞、竞速成绩、通关奖励等权威结果必须由服务端/统一规则判定，确保跨设备公平。

### 3.2 Tier 1：声明式世界 Mod（蓝图 + 有限状态机 FSM + 程序化几何）

FSM 虽无任意代码，但多实例事件互触仍可触发事件风暴，因此强制**静态无环检 + 运行时双计费**：
- **硬上限初值**：单 FSM `≤32` 状态、`≤128` 转移、单状态出边 `≤8`；单次事件衍生后继事件 `≤4`、因果深度 `≤4`；单实例每 Tick 转移 `≤8`；单 Chunk 每 Tick 行为操作 `≤256`；单实例定时器 `≤8`；单蓝图展开 `≤256` 节点、生成循环 `≤32` 次；常规 Commit 仍守 `≤128 ops / ≤4 Chunk`。
- **禁止同 Tick 无界递归**：`Event(t) → Evaluate → Validate Effect → Apply Batch → Event(t+1)`；静态拒绝零延迟无条件环。
- **输出白名单**：仅允许发射 `set_visual_state`、`play_approved_animation`、`toggle_door`、`emit_approved_fx`、`request_checkpoint`、`request_interaction`；严禁 Tier 1 自行发起 Commit、修改积分、申请授权或发起外部网络请求。

#### 3.2.1 已接线子集 `tier1-switch-v1`

本节限定当前可运行范围。单进程服务端执行由人或 Agent 主动触发的共享开关。只支持 Open 世界、绑定作品的根节点、瞬时 `world.interact` 和 `set_visual_state`。不接入位姿、距离裁决、定时器、自动后继、跨实例调用、任意程序、积分或外部资源。其余 v5 章节仍为目标规范。使用既有本地快照和 WAL 的独立运行表。没有配置持久化路径的实例在退出时丢失数据。运行代际为启动时新签发的随机标识，多进程选主和 PostgreSQL 事务仍待实现。

1. `GET /gai/v5/capabilities` 返回已接入的能力和硬限。所有下列 v5 路由也接受 `/api/v4/gai/v5` 前缀。
2. 创建者通过 v4 Commit 提交以下节点 `meta`。使用 Agent 时设备申请和人类批准须分别显式列出 `scene:commit` 和 `mod.publish`。旧版默认 Scope 不变。普通补丁保留扩展，`machine:null` 主动撤下。含扩展的删除、替换、恢复和本人的派生同样检查发布权限。其他作者派生仅复制静态投影。回滚、改稿与重发沿用 v4 原作审批和版本控制。

```json
{"workId":"music","machine":{"initial":"off","states":[{"id":"off","visual":"off","on":{"toggle":"on"}},{"id":"on","visual":"on","on":{"toggle":"off"}}]}}
```

3. 每个机器占一个地块行为名额，JSON 最大 6144 字节。初态、目标必须指向已声明的唯一状态。状态、视觉和事件标识符匹配 `[A-Za-z][A-Za-z0-9_-]{0,31}`，只填写可公开的短标识，保留键不可用。`visual` 默认等于状态名。`on` 为事件名到目标状态名的映射，空对象表示终态。超额返回 `422 MOD_BUDGET_EXCEEDED`，非法结构返回 `422 INVALID_MACHINE`。不支持附加属性、隐式事件、表达式或计时循环。服务端只启用已按此契约注册的机器。历史存档中的同名自定义字段需经有权作者重新发布。
4. v4 静态终态的 `meta.interactive=true` 表示可发现。`GET /gai/v5/worlds/{slug}/machines?nodeId={id}` 或 `?chunkId=c_0_0` 面向匿名访客，响应 `{ok:true,items:[{nodeId,workId,subjectRev,generation,stateRev,state,visual,actions,next?,expected}]}`，无机器时数组为空。只展示生效的终态与当前事件名。选填 `next` 为当前每个普通可用动作的一步目标 `{[event]:{state,visual,label?}}`，`label` 是目标状态的已过滤标签；协作计数动作（`chorus.event`）不出现在 `next` 中。`next` 只供未登录访客本地试用（见下），不是写入凭证，`POST /act` 仍不接受调用者指定的目标状态。支持 ETag，浏览器每次重验，共享缓存 1 秒。对非公开世界一律 404。

   可选 `meta.machine.labels` 为状态和动作 ID 到语言映射的字典。键必须在状态或动作中出现，值只接受 en、zh-CN、ja 的非空短文本，每项最多 48 个 Unicode 字符，计入同一机器字节预算。`labels` 仅投影当前状态与当前可用动作的已过滤标签，不带其他状态或动作；一步目标状态的标签只在 `next[event].label` 中出现。状态和事件 ID 仍用于协议。

   **未登录访客的本地试用**。浏览器前端对未登录访客，按菜单的 `next` 在本机呈现一次普通动作的结果约 6 秒：沿用与真实操作相同的 `workId/visual` 信号与 reaction 路径和同一套状态标签，并在机器条上标明是试用、不会保存，之后恢复菜单的真实状态。试用不发 `POST /act`，不改共享状态，不产生回执、来客卡、接力或任何计数。协作计数动作不能试用，离线机器没有试用。试用期间读到的 `stateRev`、实例代际或作品修订一旦变化，或访客离开、换目标、登录，试用立即结束并显示真实状态，不留本地残留。选择 `next` 而不是新增端点的理由：公开渲染块只给 `machineHash` 不给图纸，匿名访客原本拿不到下一状态；`visual` 已经由 signals 的 outputs 公开，增加的只是一步的状态名与其公开标签。

   首期 `world.interact` 的重试窗口最长 24 小时，每主体保留最近 256 条，全局 65,536 条，超限先淘汰最早回执。被淘汰后的旧请求仍须通过全部版本校验，不能重复推进状态。
5. `POST /gai/v5/worlds/{slug}/act` 使用登录凭证或获得 `play.act` 的 Agent Token，`Idempotency-Key` 须与 `requestId` 一致。JSON 上限 2048 字节。请求 `{"requestId":"r1","kind":"world.interact","args":{"nodeId":"lamp","event":"toggle"},"expected":...}` 中 `expected` 原样复制自菜单，包含 `runtimeEpoch/policyVer/subjectRev/generation/stateRev`。仅接受当前实例的合法事件，不接受调用者指定身份、输出、目标状态或奖励。成功 `200 {ok:true,actionId,item}`。直接应用后按需写入 WAL，动作不推进世界或作品修订。客户端应对照状态版本丢弃迟到回执。
6. 作品修订改变时其机器重置到初态，新代际使旧请求失效。重启后旧运行代际不可继续写入。并发竞争只接受同一版本的首个有效输入。旧快照返回 `409`，非法事件 `422`。重试先复验授权和生效代际，同主体、同键和同输入返回原回执，不重复执行。键冲突返回 `409 IDEMPOTENCY_CONFLICT`。按主体隔离，保留 24 小时，最多 65,536 条活跃回执，满时拒绝新动作。每 50ms 计费窗口按实例 8、分块 256 次限制，超限 `429`。宿主可用 `revokedMachineHashes` 配置禁用的机器规范化 SHA-256，禁用后只保留静态节点。

### 3.2.2 生活交互与权威持有

首期按单进程瞬时事务裁决公开世界的握位、挂位和持有，不裁决位姿与距离。两种路由前缀 `/gai/v5`、`/api/v4/gai/v5` 等价。用 `GET /capabilities` 发现 `life`。在状态机外保存状态和幂等回执，使用动作不推进作品版本。人类登录后可用，Agent 每次使用及读取个人状态都核对有效的 `life.act` 和所属世界，默认令牌不自动获得。发布、撤下和更改声明沿用 `scene:commit` 加 `mod.publish` 与人类的精确原作审批。借、赠、确认、拒绝、撤销、发放和撤回钥匙都仅限本人。

**公开声明**。声明在带 `meta.workId` 的根节点上。姿态位置为节点局部米制坐标，角度为 XYZ 度，标识符沿用机器规范。每作品至多 6 个握位和 8 个挂位，握位容量 1–4。挂位有正尺寸和容量，期限 1–30 天，接受的能力为 `hold` 或 `wear`。随身物品由单个独立根节点的 `hold` 或 `wear` 声明，使用 `box` 的明确尺寸，可搭配 `nc-assembly/1`。随身上限 6 件、合计 2,000 面。物品只有一个所在，不克隆原件。展示物品仍指向原作。下列为三个独立节点的 meta 示例。

```json
[
  {"workId":"porch","grips":[{"id":"bench","pose":"sit","cap":1,"p":[0,0.5,0],"r":[0,90,0]}]},
  {"workId":"porch","slots":[{"id":"shelf","p":[0,1,0],"size":[1,1,1],"max":1,"ttlSec":86400,"accepts":["hold"],"policy":"open"}]},
  {"workId":"cup","grips":[{"id":"handle","pose":"hold","cap":1,"p":[0,0,0],"r":[0,0,0]}]}
]
```

新建默认公开海岸时，地图中已明确署名、归世界所有者所有且仅声明坐、躺或倚靠握位的作品，随首版发布通过相同的公开写入校验后登记。初始化不产生玩家活动，不授予编辑权，也不扫描旧存档补登记。已保存的城市通过正常作品更新发布新握位。

**读取**。在 `/worlds/{slug}` 下读取 `GET /life?nodeId=cup` 或 `GET /life?chunkId=c_0_0`，匿名也可读取公开状态。无参 `GET /life` 只给已授权调用者，列出本人持有、寄存、出借、要约或占用的节点。所有响应 `private,no-store`。不公开谁在使用、谁借给谁、其他人背包和访问密钥。

- 响应 `{ok:true,serverTime,items:[{nodeId,workId,expected,actions,grips,slots,item}]}`。时间均为 Unix 毫秒。个人响应仅依据当前登录人生成。每项的 `actions` 为可用 kind 字符串列表，最终由提交时权限与状态决定。
- `expected` 有 `runtimeEpoch,policyVer,subjectRev,generation,stateRev`。握位原字段外含 `used,mine`。挂位原字段外含 `used,contents:[{nodeId,workId,until}]`。可携物品的 `item` 有 `location`（`home|pocket|slot|storage`）、`mine`（实例属本人）、`held`（本人随身持有），选填 `slot:{nodeId,slotId,until}`。借期、要约、撤回期限只投给当事人。其他人看到的非公开去向统一为 `away`。非物品的 `item` 为 null。

当物件已陈列或当前账号为当事人，`item.snapshot` 包含通过公开投影过滤的显示节点，受赠物品继续使用钉住的版本。仅借入者收到 `item.loanFrom` 显示名。`wishdesk-connect` 用 `device-login --life` 申请 `life.act`，`clock` 和 `life [--node <id>]` 读取状态。`life-act --input <json>` 仅传下列允许 Agent 执行且带有最新 `expected` 的请求。

**写入**。`POST /act` 使用同 §3.2.1 的 `Idempotency-Key`、2048 字节上限、动作代际和错误处理。例 `{requestId:"s1",kind:"world.grip",args:{nodeId:"chair",gripId:"bench"},expected}`。从被操作节点读取并原样传递 `expected`。跨节点时 `args.targetExpected` 还须带上目标节点的版本。成功返回 `200 {ok:true,actionId,item}`，`item` 为源节点的更新读模型。重放返回原始回执，重新读取受影响的两个节点再渲染。

| kind | args（均含 nodeId） | 条件与后果 |
|---|---|---|
| `world.grip`、`world.release` | `gripId` | 坐、躺、倚（`sit|lie|lean`）会话占用，90 秒租约，每 30 秒以新请求键提交同一 `world.grip` 续租。主动离开立即释放，掉线最多再占 90 秒，15 分钟无输入停止续租并释放。只允许占用者释放。 |
| `item.take` | 无额外参数 | 本人有权取用的物品进入个人随身栏 |
| `item.place` | `targetNodeId,slotId,targetExpected` | 放入目标挂位，检查容量、实际尺寸、能力和准入。到期不销毁，回到寄存。 |
| `item.return` | 无额外参数 | 归还物品。挂位管理人可退回当前展示物给物主，不获得该物品。 |
| `item.lend`、`item.gift` | `to` 为对方公开账号 ID，借用另传 `ttlSec` | 人类物主向另一人发出要约。借期至多 7 天，借期按服务端时间自动归还，赠与确认后 24 小时内原物主可撤回。 |
| `item.accept`、`item.decline`、`item.revoke` | 无额外参数 | 仅受方人类确认或拒绝。撤回仅限发送方，须匹配当前版本。 |
| `slot.grant`、`slot.revoke` | `slotId,to`，授权可传 `ttlSec`，按物批准另附 `targetNodeId,targetExpected` | `open` 可公开放入。挂位主人授予指定主体 `key` 或按指定物品 `approve`，默认 7 天，至多 30 天，不可转授。 |

借用邀请即锁定，24 小时未接受作废，默认借 3 天，接受时开始。赠与等待期 72 小时，确认前持有不变。一件物品仅一份待决邀请。借期与赠与撤回窗内不能再次转给第三方，也不允许放进他人挂位。撤回已受赠物品时，送回原物主寄存，不复制。挂位默认 7 天，批准必须与具体版本绑定。单件随身物品不得超过 1,000 面，按展开后的完整几何计，不按远景简化结果。

**握位归属**。在同一世界，人和名下所有 Agent 以主人账号为主体，每件作品合计至多占一位，跨作品人类至多一位、所有 Agent 合计至多一位。换位只在成功时原子释放同一 actor 的旧位，人类账号与各 Agent 授权互不代替。名额冲突不返回 `world.grip` 可用动作，直接争占返回 `409 SEAT_TAKEN`。失去原位的续租返回 `409 CUSTODY_STALE`。授权撤销、租约到期后不计入名额。旧存档超额时保留人类座位，再在不同作品上保留空闲期限最早的有效 Agent 座位，期限相同以节点及握位标识确定顺序。淘汰的租约不恢复。

**限频与重放**。持有动作按主人账号分人类与 Agent 两组，各组每分钟 6 次，名下所有 Agent 共用 Agent 组。握位占用、续租和释放另按 actor（人类账号或 Agent 授权）每分钟 20 次。超限返回 `429 LIFE_RATE_LIMIT`。重放不计数。生活动作回执保留 24 小时、每 actor 最近 256 条、全局 65,536 条，先到任一上限即淘汰相应范围内最旧记录。被淘汰请求仍按原 `expected` 校验，已变更时返回 409。限频窗口结束后清除空项。

**邀请与证据**。借出、赠送及按物挂位申请合计，每发起人最多 6 条待决、同一发起人对同一接收人最多 2 条待决，每挂位作品最多 16 条待决申请（`429 LIFE_INVITE_LIMIT`）。按人类账号有向配对，跨世界和物品合计每 24 小时最多发起 3 次（含撤回，`429 LIFE_INVITE_RATE`）。婉拒或过期后同一对冷却 24 小时（`429 LIFE_INVITE_COOLDOWN`）。429 含 `retryAfterMs`，提前撤回或批准可释放待决名额。参数见 `capabilities.life.limits`。

仅双方人类可在 `item.offer` 或待决 `slots[].rights[]` 读到服务端提供的 `invitationId,fromId,toId,snapshotHash,sentAt`。哈希依据发出时物品的公开投影计算，旧数据迁移取首个可验证投影。无参 `GET /life` 向本人附带该世界的 `invitations`，含上述字段、类别、节点引用、到期时间、状态及结束时刻。后台保留无文本的邀请记录至结束后 30 天，不向旁观者或 Agent 公开记录。

**借期自动归还回执**。无参 `GET /life` 仅在人类会话中附 `viewerId`（当前认证账号）、`worldSlug`、`returns:[{id,returnedAt,workId,nodeId,destination:"ownerStorage"}]`。客户端核对账号及世界一致后再呈现个人信息。回执只归借用本人，记录借期自动结束后送回物主寄存处的事实，`returnedAt` 为约定到期时刻（Unix 毫秒），不取首次读到的时间。主动提前归还不产生回执。离线到期、重连、重复查询和服务重启均按同一记录读取。按归还时刻从新到旧，保留 30 天且最多最近 32 条。两项资源 ID 各限 96 字节，回执无姓名、账号、位置或自填文本，作品引用指向原作，赠后再借时原作者与出借人可能不同。Agent 不接收回执及借出方显示名。

人类会话可 `POST /life/returns/{id}/dismiss`，请求体为 `{}`。只移除当前世界本人名下的一条回执。成功、重复移除及没有匹配的回执均返回 `200 {ok:true}`，不广播、不生成作品动作。匿名 401，Agent 返回 `403 HUMAN_SESSION_REQUIRED`，非开放世界 `404 PUBLIC_WORLD_NOT_FOUND`。id 为 24 位小写十六进制串，格式或请求体字段错误返回 `422 INVALID_LIFE_ACTION`。

**拒绝**。`400 INVALID_LIFE_QUERY`，`403 SCOPE_DENIED|HUMAN_SESSION_REQUIRED|SLOT_POLICY_DENIED|CUSTODY_DENIED`，`404 LIFE_NODE_NOT_FOUND`，`409 SEAT_TAKEN|SLOT_FULL|CUSTODY_STALE|ITEM_IN_USE|IDEMPOTENCY_CONFLICT`，`422 INVALID_GRIP|INVALID_SLOT|INVALID_LIFE_ACTION|SLOT_CONTENT_REJECTED|POCKET_FULL`。工程约束、授权检查、资源限制与并发失败均在写入前裁决。不信任动作携带的身份、物品尺寸或持有者声明。上游作品被编辑时挂位和座位失效，寄放物品回寄存。已迁出的物品禁止通过修改或删除原节点夺回。

**补充边界**。握位续租传 `renew:true` ，用户主动输入后以普通 `world.grip` 更新空闲期。握位只支持非驾驶姿态。挂位只授权放入，不授权取走。公开可见的是陈列物的节点和作品引用。本人查询中，`item.offer` 返回 `{kind:"gift"|"lend",incoming,until,ttlSec?}`，可选 `item.loanUntil`、`item.recallUntil`。每次物品状态更改递增 `custodyRev`。借赠的发出和接受须本人逐次确认。挂位批准走 `slot.request`（传 `slotId,targetNodeId,targetExpected`），有效 72 小时，再由人类 `slot.grant` 或 `slot.revoke`，使用后批准即失效。现有授权与申请仅向当事人显示。单次动作的比较版本和判断为同一事务。

赠与接受将已发布的公开投影钉在当前版本与内容哈希，实例使用响应 `item.nodeId` 的独立标识，读取其中的 `item.snapshot`。原陈列位置留空，不能重复取用。同一冻结投影按引用计数存放。撤回窗结束后，原作的后续编辑和删除不更改该实例。宿主可用 `revokedLifeHashes` 停用违规内容。实例不获得原作修改、派生或再发布许可。

### 3.2.3 近场真人在场（隔离原型）

本节限定当前可运行范围：单进程内存表，仅供开放世界里已登录的人类会话主动加入、互相显示。它不写快照、WAL、历史、埋点、训练集或匿名 `live_pulse`，重启即清空。位置由客户端自报，只用于显示，不授予任何权限，也不改变已有写操作的裁决。外部 Agent 不能加入，平台也不创建或托管 Agent。`GET /capabilities` 的 `nearby` 列出路径、外观白名单、可选特性 `features` 与限额（单一源 `art-desk/server/lib/gai-nearby.mjs` 的 `NEARBY_LIMITS`）。

`POST /worlds/{slug}/nearby` 接受两种前缀，响应均为 `private,no-store`，请求体上限见 `limits.bodyBytes`，字段多一个即拒绝。

- 加入 `{op:"join",rev,pose,features?}`。`rev` 为客户端已加载的发布版本，等于当前 `publishedRev` 才接受；新版本发布后的 `limits.revisionGraceMs` 内也接受较旧版本。成功返回 `{ok,key,avatar,serverTime,intervalMs,idleMs,radiusM,features,seat,vehicle?,peers}`。`key` 是仅本窗口持有的私有会话键，绑定账号、当前登录凭证和世界，不广播。`avatar` 是随机的公开化身键，与凭证无关，每次加入重新签发。同一账号在同一世界只保留一个窗口，新加入使旧键失效。
- 更新 `{op:"pose",key,seq,rev,pose,features?}`，目标 5 Hz。`seq` 须严格递增。成功返回 `{ok,seq,serverTime,seat,vehicle?,peers}`。
- 离开 `{op:"leave",key}`，始终返回 `{ok:true}`，仅对本人、本凭证、本世界的键生效。

`pose` 为 `{x,y,z,yaw,paletteId,style,headwear,seat?,vehicle?}`。坐标与偏航须为有限数并在限额范围内，服务端规整到厘米与千分之一弧度。外观三项只接受 `nearby.appearance` 中的现有 ID，不接受任何自由文本。`seat` 为 `{nodeId,gripId}`，服务端核对本人账号以人类身份（不含名下 Agent 授权）在当前世界持有该握位的未过期租约，作品已发布且版本未变，否则整条更新以 `409 NEARBY_SEAT_STALE` 拒绝。

**驾驶**。`vehicle` 为 `{nodeId}`，与 `seat` 互斥，多出任何键（含车型、颜色等外观参数）即 `422 INVALID_NEARBY`。驾驶时 `x,y,z,yaw` 是车体根节点的位置与偏航。服务端只接受当前世界、当前 `publishedRev`（不含版本宽限期内的旧版本）在公开渲染投影中存在、自身及父链均未隐藏、`kind` 为 `vehicle` 且 `drivable` 不为 `false` 的节点，否则以 `409 NEARBY_VEHICLE_STALE` 拒绝；更新时还会移除该窗口条目，客户端须重新加入。生成每份 `peers` 时重新核验，车被删除、隐藏或改版后，驾驶者从下一次回复中消失，不以步行姿态残留。这只是展示用的自报位置：不共享物理、不授予任何节点权限、不锁车，同一辆车可被多人同时声明。客户端本地试驾车（无场景节点）不得上报。

**特性协商**。`features` 为字符串数组（至多 8 项），未知项忽略，加入时声明，更新时可覆盖。正在驾驶的邻居只出现在声明了 `"vehicle"` 的窗口的 `peers` 中，未声明的旧客户端看不到驾驶者，而不是把他画成贴地滑行的步行者。服务端在加入回复的 `features` 中确认支持；不支持该特性的旧服务端会因多出字段以 `422`（`details.field` 为 `body`）拒绝，参考客户端据此退回旧协议：只同步步行与座位，驾驶期间暂停在场。

`peers` 只含同一世界、发布版本相同且仍可接受、凭证仍有效、未过期且在 `radiusM` 内的其他账号，按距离取前 `limits.peers` 个。每项 `{avatar,x,y,z,yaw,paletteId,style,headwear,seat,act,ageMs,vehicle?}`，`vehicle` 仅在驾驶时出现，为服务端重新核验的 `{nodeId}`。`seat` 为服务端重新核验的 `{nodeId,gripId,pose,generation}` 或 null，客户端据此对照本地握位声明放置化身。`act` 为 `{nodeId,event,stateRev,ageMs}` 或 null。不含账号、姓名、邮箱、凭证、聊天、历史或跨世界数据。

**操作来源**。只有 `world.interact` 被接受并推进状态的那一次（不含幂等重放与拒绝）才可能产生 `act`。请求带可选头 `X-NC-Nearby: {key}`，且该键属于同一人类账号、同一登录凭证、同一世界的活跃窗口时，才归到这个窗口。Agent 的操作、未带头或头不匹配的操作不归给任何人，并覆盖该节点之前的来源。`act` 在 `limits.actTtlMs` 后或该节点被他人再次推进后消失。服务端不按占座、距离或最近者推断来源。缺少或错误的头不改变动作本身的结果。

**限额与失效**。每窗口每秒至多 `limits.updatesPerSecond` 次，每账号每分钟至多 `limits.joinsPerMinute` 次加入，超出返回 `429 NEARBY_RATE_LIMIT` 和 `retryAfterMs`。单世界与全局容量满时返回 `429 NEARBY_FULL`。超过 `idleMs` 无更新、超过 `maxAgeMs` 或登出后，条目立即不再出现在任何人的 `peers` 中。

**拒绝**。匿名 `401`；Agent 返回 `403 HUMAN_SESSION_REQUIRED`；非开放世界 `404 PUBLIC_WORLD_NOT_FOUND`；格式、范围、外观或版本号伪造返回 `422 INVALID_NEARBY`；`409 NEARBY_EXPIRED`（键未知、已过期，或属于其他账号、凭证、世界时一律如此）、`NEARBY_SUPERSEDED`、`NEARBY_OUT_OF_ORDER`、`NEARBY_REVISION_STALE`、`NEARBY_SEAT_STALE`、`NEARBY_VEHICLE_STALE`；超长 `413`。参考客户端 `art-desk/src/ugc/nearby-players.js` 对 403/404/422 清空并停止到下次 `start()`，401 清空并等待账号变化，409 清空后重新加入（被顶替时等本窗口再次可见，版本过期时稍后重试），`NEARBY_SEAT_STALE` 与 `NEARBY_OUT_OF_ORDER` 只跳过本帧，`NEARBY_VEHICLE_STALE` 清空并在 1 秒后重试，429 按 `retryAfterMs` 退避，断网立即清空，邻居数据超过 2 秒未刷新即清空，不保留幽灵化身。

### 3.2.4 私人房间与大堂展示窗（首版）

一栋楼在作品根节点上公开声明「可入住」，每个人类账号在每个开放世界可以租一间。房间不是场景里的实体空间，是按账号隔离的私人实例：服务端只存这个人的租约和房间布局，几何来自公开户型模板，容量不受楼体体量限制。实现在 `art-desk/server/lib/gai-housing.mjs`，常量与校验的单一源是 `art-desk/tools/wishdesk-contract.mjs` 的 `HOME_LIMITS`、`HOME_ACTIONS`、`inspectHousingNode`、`inspectHomePlan`、`inspectModelCost`。`GET /capabilities` 的 `homes` 广播声明格式、全部户型模板、限额、动作、许可字段与世界开关状态。

**入住声明**。在带 `meta.workId` 的根节点上写 `meta.housing`，每件作品至多一处：

```json
{"workId":"w_bay_tower","housing":{"kind":"apartment","plan":"studio-v1","entry":[6,-3.374,0],"exit":[6.7,-3.374,0],"showcase":{"p":[5.45,-2.474,-2.5],"yaw":90}}}
```

`kind` 首版只有 `apartment`。`plan` 须为现有户型模板 ID。`entry`（入口触发点）、`exit`（出房落点）与可选 `showcase.p`（展示窗位置）是节点坐标系米制点，按 `world = transform.p + yaw(transform.r[1])·point` 换算，不乘 `transform.s`；各分量绝对值不超过 32，入口与出口水平距离 0.3–4 米、高差不超过 0.6 米。`showcase.yaw` 相对楼体偏航，单位度。声明随普通公开写入（`POST /worlds/{slug}/commits`）校验：形状不对 `422 INVALID_HOUSING`（`details.field` 指出字段，同一作品第二处声明为 `work`）；入口或出口处半径 0.5 米、高 1.85 米的行人与附近根节点 `box` 或 `asset` 碰撞体（含楼体本身，高度不足 0.7 米或整体高于头顶的不算）相交时 `422 HOUSING_POINT_BLOCKED`。私密世界不能声明（`403 POLICY_DENIED`）。首版不校验地形高度，只校验碰撞体。

**世界开关**。默认每个世界都关闭：只有该世界所有者名下的作品可以声明，其余返回 `403 HOUSING_DECLARATION_DENIED`。宿主用 `openHousingWorlds`（或环境变量 `UGC_OPEN_HOUSING_WORLDS`，逗号分隔）为指定世界打开，打开后任何作者都可在自己的作品上声明。`capabilities.homes.declarers` 为 `{default:"worldOwner",anyone:[...]}`。读时同样核对开关，关闭后非所有者的旧声明不再生效。运行时没有按作品、楼或账号 ID 的分支。默认海岸随首版发布的声明走同一组检查。

**户型模板**。仓内公开数据文件 `art-desk/worlds/home-plans/<id>.json`，格式 `nc-home-plan/1`，服务启动时用 `inspectHomePlan` 校验，文件名须等于 `id`。字段：`id`、`titleI18n`（en/zh-CN/ja）、`size:[宽,高,深]`（米，宽深 3–8、高 2.4–4，原点在地面中心，+z 朝门）、`door:{p,width}`、`window:{p,size:[宽,高]}`、`spawn:{p,yaw}`、`slots:[{id,type,p,size,yaw?}]`。陈设位至多 `HOME_LIMITS.planSlots`（6）个，`type` 为 `sill|desk|wall|cabinet`（窗台、桌面、墙面、矮柜）。首版只有 `studio-v1`（5×3×6 米，6 个陈设位）。客户端按这些数字搭建地板、墙、门、窗并放置陈设位。

**作品模型与许可开关**。房间里摆的是同一世界里一件公开作品的整件缩小陈列：取公开投影节点、去掉全部节点 `meta`（无行为、握位、挂位、机器），载具强制 `drivable:false`，客户端不给碰撞、不可操作，按陈设位尺寸等比缩放。署名始终是原作的人与 Agent 双署名。许可与 `allowRemix` 分开：作品级公开开关 `allowHomeDisplay`（布尔，默认关闭，公开投影仅在为 `true` 时出现）只能由作品的人类所有者或其 Agent 经正常作品更新设置，每次提交每件作品一个值（`422 INVALID_HOME_DISPLAY_POLICY`），他人或协作授权设置返回 `403 HOME_DISPLAY_POLICY_FORBIDDEN`。字段名不以 `model` 结尾，避开资产引用字段的检查。可摆放：`allowHomeDisplay` 为 `true` 的作品，或本人自己的作品；其它返回 `403 HOME_MODEL_DENIED`，`allowRemix` 为真也不行。整件作品按公开预算口径计价，超过 `HOME_LIMITS` 的 `modelNodes`（48）、`modelTriangles`（4000）或 `modelDrawCalls`（12）返回 `422 HOME_MODEL_TOO_LARGE`。允许陈列不授予修改、派生或再发布许可，也不计入派生与采用（`work-reputation.mjs` 不受影响），只进本节单列的计数。

陈列记录 `{modelId,workId,subjectRev,hash,placedAt}` 钉住来源世界、作品、版本与内容哈希（快照 `nc-model/1`，同一快照按引用计数存放）。原作之后更新，房间继续显示钉住版本，读模型给出 `currentRev` 与 `updateAvailable:true`，本人在同一位置再摆一次即换成当前版本。原作删除后仍显示钉住版本，`sourceAvailable:false`。所有者关掉开关：已摆的保留，此后新摆被拒。平台用 `revokedLifeHashes`（与 §3.2.2 共用）停用某个内容哈希后，该陈列 `status:"disabled"`、`renderable:false`、`notice:"HOME_MODEL_DISABLED"`，不再返回快照，也不进展示窗；以该哈希新摆返回 `403 POLICY_DENIED`。

**租约**。免费；每个人类账号每个世界一间；30 天（`HOME_LIMITS.leaseDays`）。本人以人类会话执行 `home.enter`（真正进房）或保存布局（`home.place|move|stow`）时续到该时刻之后 30 天。只是进入世界、读取 `GET /home`、读取生活状态或展示窗、后台轮询、Agent 操作都不续。到期时租约失效，`ended:{nodeId,at,reason:"expired"}`，公开展示立即撤下；布局与陈列原样保留，期间不能编辑（`403 HOME_LEASE_REQUIRED`）。再次 `home.rent` 一键恢复原布局，展示需要重新确认。主动 `home.leave` 效果相同，`reason:"left"`。租约指向的楼不再是有效声明时，`home.enter` 返回 `404 HOUSING_NOT_FOUND`，本人可退租后在别的楼入住，布局随人不随楼。

**读取**。两种前缀等价，响应均为 `private,no-store`。

- `GET /worlds/{slug}/home`：只给本人的人类会话（匿名 401，Agent `403 HUMAN_SESSION_REQUIRED`），不带查询参数。返回 `{ok,serverTime,worldSlug,expected:{homeRev},plan,lease:{nodeId,workId,plan,since,until}|null,ended,layout:[...],showcase:{slotIds,credit,at}|null}`。`layout` 每项 `{slotId,modelId,workId,subjectRev,hash,status,renderable,placedAt?,sourceAvailable?,currentRev?,updateAvailable?,attribution?,titleI18n?,snapshot?}`，`status` 为 `ok|disabled|missing`。读取不续租，但会结算已到期的租约。
- `GET /worlds/{slug}/showcase?nodeId={楼的节点}`：公开，匿名可读。返回 `{ok,serverTime,nodeId,total,showcase:{p,yaw}|null,groups:[{credit,entries:[{workId,subjectRev,hash,attribution,titleI18n?,snapshot,origin:{nodeId,parcelId,p}|null}]}]}`，`showcase.p` 已换算为世界坐标。只含该楼当前有效租约、已主动公开的组，按公开时间从新到旧取前 `HOME_LIMITS.showcaseGroups`（8）组；`total` 为全部组数。`credit` 默认 `null`，仅住户选择署名时为其公开显示名（与地块所有者同一口径）。没有住户 ID、门牌、名单、在线状态或入住时长。没有任何公开组时 `groups` 如实为空，客户端显示明确标注的样板，不伪造住户。不是有效声明的节点 `404 HOUSING_NOT_FOUND`。
- `GET /worlds/{slug}/home/stats?workId={作品}`：人类会话且为该作品所有者，返回 `{workId,firstPlacements,placedNow,showcasedNow,visits:{room,showcase}}`；不带 `workId` 时仅世界所有者，返回 `{moveIns,homecomings:{"YYYY-MM-DD":n},firstPlacements,showcases,visits,leasedNow,showcasesNow}`。其他人 `403 HOME_STATS_DENIED`。只有聚合数，没有住户名单。

**写入**。统一动作入口 `POST /worlds/{slug}/act`，`Idempotency-Key` 等于 `requestId`，2048 字节上限。`home.*` 由独立分发器处理，不进入生活或机器动作。请求 `{requestId,kind,args,expected:{homeRev}}`，`homeRev` 取自最近一次读取或回执（没有房间时为 0），不一致返回 `409 HOME_STALE`（含当前 `homeRev`）。成功返回 `GET /home` 的读模型加 `actionId`、`kind`。同一 `requestId` 同一请求体在 24 小时内重放返回原回执，请求体不同返回 `409 IDEMPOTENCY_CONFLICT`。首版所有写操作只允许人类会话，Agent 一律 `403 HUMAN_SESSION_REQUIRED`；Agent 的读写授权留待后续版本。

| kind | args | 条件与后果 |
|---|---|---|
| `home.rent` | `nodeId` | 在有效声明的楼入住。已有有效租约：同楼 `409 HOME_ALREADY_RENTED`，别楼 `409 HOME_LIMIT`。恢复保留的布局。 |
| `home.enter` | 无 | 本人真正进房，续租。 |
| `home.place` | `slotId,workId` | 把作品模型钉在陈设位，覆盖原有陈列；续租。 |
| `home.move` | `slotId,toSlotId` | 移到另一陈设位，目标有陈列则互换；续租。 |
| `home.stow` | `slotId` | 收起陈列，同时移出展示；续租。 |
| `home.leave` | 无 | 退租，效果同到期。 |
| `home.showcase` | `slotIds`（1–3 个已摆位），`confirm:true`，可选 `credit` | 本人逐次确认公开到楼下展示窗，每人一组，替换旧组；`credit` 默认 `false`。不续租。 |
| `home.unshowcase` | 无 | 撤回展示。 |
| `home.visit` | `workId`，`from:"room"|"showcase"` | 「去看原作」计数，回执带原作位置 `origin`。同账号、作品、来源每个 UTC 自然日计一次（去重集合仅在内存）。不改变房间版本。 |

**拒绝**。`400 INVALID_HOME_QUERY`；`401 UNAUTHORIZED`；`403 HUMAN_SESSION_REQUIRED|HOME_LEASE_REQUIRED|HOME_MODEL_DENIED|HOME_STATS_DENIED|HOUSING_DECLARATION_DENIED|HOME_DISPLAY_POLICY_FORBIDDEN|POLICY_DENIED`；`404 PUBLIC_WORLD_NOT_FOUND|HOUSING_NOT_FOUND|HOME_MODEL_SOURCE_NOT_FOUND`；`409 HOME_STALE|HOME_ALREADY_RENTED|HOME_LIMIT|HOME_SLOT_EMPTY|HOME_SHOWCASE_EMPTY|IDEMPOTENCY_CONFLICT`；`413 PAYLOAD_TOO_LARGE`；`422 INVALID_HOME_ACTION|INVALID_HOME_SLOT|INVALID_HOUSING|HOUSING_POINT_BLOCKED|HOME_MODEL_TOO_LARGE|HOME_MODEL_DISABLED|HOME_SHOWCASE_CONFIRM_REQUIRED|INVALID_HOME_DISPLAY_POLICY`；`429 HOME_RATE_LIMIT`（每账号每分钟 `HOME_LIMITS.actionsPerMinute` 次，含 `retryAfterMs`，计数仅在内存）。

**私密与数据用途**。房间布局、租约和陈列记录按 `private_strict` 处理：只有本人可读，存于服务端状态表 `homes`、`homePins`、`homeReceipts`，不进入公开渲染快照、公开投影、`live_pulse`、活动动态、作品导出、模板包、Remix 副本、vault 遥测与任何训练用途。旧存档没有这些表时按空表加载，无需迁移。住户只在两种情况下被他人看见：主动署名的展示组显示其公开显示名；展示自己的公开作品时，原作署名本来就是本人。

**计数**。服务端只存聚合：首次入住数（每账号每世界首次）、按 UTC 自然日去重的回家人数（`home.enter`）、首次摆放某作品模型的次数（每账号每作品一次，每账号至多跟踪 `trackedWorks` 件）、公开展示次数、从房间或展示窗发起的「去看原作」次数。创作者只看自己作品的数，世界所有者看全世界的数，都没有名单。

**模板与已有世界**。公开海岸模板包的节点 `meta` 白名单不含 `housing` 与 `allowHomeDisplay`，复制出的新城不带入住声明与许可，由新城所有者自行声明。已上线的世界经公开提交通道补上声明与许可：`node art-desk/tools/publish-housing.mjs` 默认只打印按每次至多 4 个 chunk 分组的提交，加 `--execute --origin https://...` 并在环境变量 `NC_AGENT_TOKEN` 中提供世界所有者名下带 `scene:commit` 的 Agent 令牌才会提交；服务端重新执行全部公开校验，任何一组被拒即停止。

### 3.3 Tier 2：WASM / Worker 逻辑沙盒 Mod（确定性计费 + 双重熔断）

> **CPU 契约精确表述**：浏览器无法在任意异构设备上提供硬实时 `1ms` 抢占，因此正式契约定义为——**「单 Mod 每逻辑 Tick 分配确定性计算额度（Fuel），以基准设备 `1.0 ms` 为校准目标，配合 Host API 计费、客户端全局 `≤2.0 ms/帧` 调度池、独立监督者墙钟中止与自动静态退化。」**

#### 1) 四层强制执行防线
1. **静态入场校验**：编译前 WASM 体积 `≤256 KiB`；强制 `memory.max <= 256 pages (16 MiB)`、`memory count == 1`、`shared == false`、`threads == false`、`WASI == false`、`start function == forbidden`、`dynamic imports == forbidden`，同时限制函数数、表长度与调用栈深度。
2. **确定性 Fuel 计费模型**（服务端优先采用原生 Fuel + Epoch Interruption 运行时如 Wasmtime；浏览器端由平台受控编译器对基本块与动态操作完成全覆盖插桩，未通过覆盖证明禁止入场）：
   $$G_{\text{used}} = \sum_b n_b c_b + \sum_h \left(c_h + \alpha_h B_h + \beta_h N_h\right)$$
   其中 $n_b, c_b$ 为基本块执行次数与成本，$c_h, B_h, N_h$ 为 Host 调用固定成本、复制字节量与操作对象数。
   - **窄 Host API 白名单**：仅暴露 `read_tick()`、`read_self()`、`read_local_snapshot()`（运行时预计算有界邻域，禁暴露高开销空间全查）、`read_input()`、`random_u32()`（确定性种子，禁真实时钟与跨主体读）、`emit_effect()`。
   - **单 Tick I/O 上限**：`≤32` Host 调用、输入快照 `≤4 KiB`、输出效果 `≤4 KiB`、`≤16` 条效果、单实例持久 KV 状态 `≤16 KiB`。
3. **执行与内存隔离**：
   - `16 MiB` 约束 Guest 线性内存，服务端独立隔离进程额外受容器 RSS/CPU/实例数总限额保护；
   - 浏览器端仅在**独立执行源 + 严格 CSP（禁网络出口、禁 Cookie/Token/DOM/SAB）**的平台固定 Worker 引导壳内运行，所有消息经结构化白名单二次验证。
4. **事务式提交 + 墙钟看门狗熔断**：所有执行遵循 `读取快照 → 生成候选效果 → 宿主验证 → 原子应用`（绝不允许写到一半世界被中断留下半成品）。独立监督者在墙钟超限（前台初值 `8ms`）时直接调用 `Worker.terminate()` 并丢弃本 Tick 输出。

#### 2) 自动退化状态机
```mermaid
stateDiagram-v2
    [*] --> ACTIVE
    ACTIVE --> THROTTLED : 10s内3次Fuel耗尽
    THROTTLED --> STATIC_ONLY : 60s内5次Fuel耗尽
    ACTIVE --> TERMINATED : 单次墙钟超限
    TERMINATED --> STATIC_ONLY : 丢弃输出并切静态代理
    ACTIVE --> QUARANTINED : 任一非法能力调用(全站上报审核)
```
注：监测到浏览器标签页后台挂起或主线程外部卡顿时，不误判为恶意 Mod 触发永久隔离。

### 3.4 Tier 3：3A 资产 / 受限 TSL Shader Mod + Portal 独立高预算副本

> **核心定位**：「3A」是表现力目标而非无限资源等级；每个 Portal 副本必须显式声明最低设备档、面数/纹理/DrawCall 预算及静态降级入口预览图。

1. **鉴权与凭证隔离**：进入 Portal 时主世界签发 **30 秒一次性入场票据**（`aud: "portal-runtime"`, `scopes: ["instance.play"]`, `instanceId`, `modVersion`, `jti`），兑换副本专属短期会话。**严禁携带主世界 Refresh Token、地块写权、工单租约、私有桶凭证或通用 Commit 能力**。副本通关/成绩仅能通过签名、去重、结构化的结果回执交由主世界服务端规则重算发奖。
2. **资产供应链四重隔离**：严格沿用 v4 契约 2 的正向可信源包核验（`CC0 / CC-BY-4.0 / CC BY / MIT`，每包绑定 `assetHash / sourcePackageId / archiveHash / licenseHash / verifiedBy / derivedFrom`），对 `polyfork`、拆包资产与内部私库维持**物理目录、对象桶、构建凭证、发布清单四重隔离**，禁止公开构建器触碰任何私有库。
3. **受限 TSL Shader AST 沙盒**：TSL（Three Shading Language）仅作平台编译目标，用户提交声明式节点图 JSON AST（禁止任意 WGSL/GLSL 字符串、禁止 `compute`、禁止 Storage Buffer 写入、禁止屏幕读取与自定义后处理）：
   - 初值硬限：`AST 节点 ≤ 64`、`DAG 深度 ≤ 12`、`纹理绑定 ≤ 4`、`纹理采样 ≤ 8`、`动态循环 == 0`；**必须对内联展开后的最终表达式重新计费**，防小型 DAG 指数展开打爆 GPU。
4. **显存与 GPU 队列确定性回收生命周期**：
   `MAIN_ACTIVE → FREEZE_MAIN → RELEASE_MAIN_HEAVY → LOAD_PORTAL → PORTAL_ACTIVE → STOP_SUBMISSIONS → DRAIN_GPU → RELEASE_PORTAL → RESTORE_MAIN`
   - 维护客户端资源账本 `(resourceId, ownerScope, deviceGeneration, estimatedBytes, refCount, lastSubmittedFrame)`；
   - 退出 Portal 时先停提交与 Worker → 递增 `instanceGeneration` 丢弃迟到回调 → 等待 GPU 队列完成（含超时与 `deviceLost` 分支）→ 销毁独占 Buffer/Texture/RenderTarget 与管线缓存 → 递减共享引用计数 → 恢复主世界并核对账本。验收门禁：**连续进出 Portal 50 次独占引用归零、稳态显存增长 ≤5%**。

### 3.5 Mod Registry、世界吸纳（Adopt）与秒级 Kill Switch

1. **不可变版本与状态机**：
   - 状态：`DRAFT → VALIDATED → SIGNED → PUBLISHED`（异常流转 `SUSPENDED / REVOKED`）；
   - 数据库唯一约束：`UNIQUE(mod_id, version)` 与 `UNIQUE(content_hash, compiler_rev, target_profile)`；严禁覆盖已发布版本、严禁运行时解析 `latest`、严禁自动引入未审核新依赖；
   - 签名覆盖：依赖闭包哈希、编译器版本、能力集、预算向量、静态降级代理哈希（`fallbackHash`）与许可声明。
2. **依赖图 DAG 无环校验**：
   - 初值：`directDependencies <= 16`、`transitiveDependencies <= 128`、`maxDepth <= 8`；
   - $O(V+E)$ 拓扑排序/三色 DFS 验无环，并检测同 Mod 家族多版本递归套壳。
3. **事务化世界吸纳（Adopt）与并发防超预算**：
   - 每个 Mod 预计算稀疏资源向量 $B_c = (N, T, D, L, H, M, F)$（节点数、LOD1 面数、DrawCalls、局部灯、触发器、纹理内存、行为预算），吸纳/升级时按资源引用计数与合批键重算真实增量（保守上界兜底）：
     $$B'_c = B_c - B_{\text{old},c} + B_{\text{new},c}$$
   - **11 步原子事务**：锁定 Mod 版本与依赖闭包 → 隔离池预展开算 AABB → 求旧/新受影响 Chunk 并集 → **按固定字典序锁定全部受影响 Chunk 与 Parcel 行（防死锁）** → 重验 `authVer / policyVer / leaseEpoch / baseVector` → 重验 Mod 及全部依赖未撤权 → 校验仍满足 v4 单 Parcel（≤96 节点 / 25k 面 / 20 Draws / 1 灯 / 8 触发器）与单 Chunk（≤512 节点 / 100k 面 / 80 Draws / 2 灯）硬上限及 `≤4 Chunk` → 落盘节点/预算/血缘 → 写 Journal/Delta/Outbox → 提交事务 → 发布器 CAS 推进 `head.json`。
4. **全站秒级 Kill Switch**：
   - 维护全局撤销表（`revoked_content_hashes / revoked_asset_hashes / revoked_signing_keys / revoked_compiler_versions / global_denied_capabilities / revocationEpoch`）与反向索引 `dependencyHash → modVersions → adoptedInstances → worldChunks → publishedHeads`。
   - **分级 SLO**：权威 Runtime 停止产生效果 `≤1s`；在线授权客户端切换静态代理 `≤5s`；CDN 公开入口回切/更新 `≤15s`；可执行能力绑定短期可续许可，失联设备到期自动退化为静态代理。同步沿用 v4 坏版本自动止损（样本 ≥100 下 `deviceLost > 1%` 或低档 `p95FrameMs > 50ms` 自动回切）。

---

## 4. 板块四：公开作品的可验证事实与归属

首期以 [v4 公开作品事实契约](open-ugc-v4-contracts.md) 为准。v5 的 `world.interact` 只在接受并推进版本后，同步提交源状态、目标状态、generation、stateRev、时间与服务端归一的账号主体。与机器状态、幂等回执同批记录来客卡及变化流水，机器换代切断接力。回执过期不删除已成立的事实。拒绝、重放和客户端 reaction 不计，机器尚不支持 round 声明。计数、里程碑及发现均不赋予权限或增加预算。

信号的公开声明与限额见 [v4 信号契约](open-ugc-v4-contracts.md)。`GET /gai/v5/capabilities` 的 signals 列出声明路径、读路径、回退状态和限额（含 `maxLevel: 15`）。服务端按当前声明求依赖关系（显式有界衰减中继 `relay` 与源 `emit` 同样登记为该作品的公开输出通道，每次中继强制衰减 `drop >= 1` 至多传播 15 跳，不传递任何权限），`GET /gai/v5/worlds/{slug}/signals` 仅供订阅作者读取上游失效及恢复。既有 reaction 本地执行，既有机器 visual 仍由权威机器状态驱动。订阅关系不产生操作权限、独立来客或新的机器跃迁。

以下积分池、加权、榜单与展示为保留的后续研究草案，不属于现行接口，不适用于首期。首期不发积分、不做跨轨求和或分润，也不以客户端 listen 作为采用证据。

### 4.1 数学核心裁决：积分守恒、口径兼容、拒绝无限增发

> **核心原则**：荣耀复利源自**多个独立下游作品持续产生的新价值**，而**每一个价值事件只能生成一份守恒积分池**；严禁按路径条数重复铸造，严禁把上轮分红当成新一轮分红本金递归滚雪球。

1. **完全保留 v4 既有 `S_work` 口径**（30 天滑动窗、工单基础分 $B_w \in \{1,2,3\}$、自建自验基础分=0、留存衰减 $R_w \in \{0, 0.25, 0.6, 1.0\}$、人类具名去重点赞 $L_w$、跨独立主体留存复用 $F_w$）：
   $$S_w = B_w R_w + 2\ln(1 + L_w) + 4\ln(1 + F_w)$$
2. **新增独立可验证游玩价值池 $P_w$**（不破坏旧客户端对 `S_work` 的展示，榜单拆分为 `S_work` / `S_play` / `S_distributed`）：
   $$P_w = \lambda \ln(1 + U_w), \quad \lambda = 1.0 \text{（初值）}$$
   - $U_w$ 为 30 天窗内完成**服务端可验证有效玩法状态变化**（如竞速完赛、打卡达成、副本交互、机关触发）的独立可信人类 Owner 数；同一 Owner 对同一血缘窗内只计 1 次；纯打开页面、挂机、路过、Agent 自动巡航不计入。
3. **防双重激励拆池**：为防止上游同时吃 `4ln(1+F_w)` 与下游 DAG 吸纳分红导致双重通胀：
   - 独立吸纳/Remix 仅计入上游的 $F_w$，且 $4\ln(1+F_w)$ **仅归该作品直接创作者**，不再向其祖先递归分流；
   - 可分流价值池定义为 $V_w^{\text{dist}} = B_w R_w + 2\ln(1 + L_w) + P_w$。

### 4.2 固定分配池、钻石依赖去重与守恒公式

设作品 $w$ 合并确认的直接创作者/共创者份额向量为 $C_{w,b}$（满足 $\sum_b C_{w,b} = 1$；同一建设者 Duo——Owner 与其名下 Agent——共享一份经济受益主体 `economicPrincipalId`，不双份领奖）：

- **双池比例**：存在有效上游 Mod 依赖时，直接建设者与共创者占 $1 - \alpha = 75\%$，有效上游原作者池占 $\alpha = 25\%$；无有效上游时 $\alpha = 0$（直接创作者占 100%）。
- **钻石依赖唯一去重**：任一上游血缘 $a$ 即使经多条路径到达 $w$，只保留唯一记录并取**最短有效路径深度** $d(w,a) = \min_{\pi: w \leadsto a} |\pi|$（技术依赖深度 `≤8`，计分深度截断 $D_{\max} = 3$，更深层永久保留历史署名但不分流积分）。
- **上游权重与同主体封顶**：
  $$q_{w,a} = I_{w,a} \cdot m_{w,a} \cdot \gamma^{d(w,a) - 1}, \quad \gamma = 0.5, \; 1 \le d(w,a) \le 3$$
  其中 $I_{w,a} \in \{0,1\}$ 为独立经济主体资格（同 Owner/受控关联主体不自吸纳套利），$m_{w,a} \in \{0,1\}$（首发二值化）为**实际展开使用且留存 ≥72h 的实证系数**（声明但未使用的空壳依赖 $m=0$）。先按血缘去重，再按受益经济主体合并取最高权重（防拆成 10 个同作者小 Mod 稀释他人），最后归一化：
  $$Q_{w,b} = \frac{q_{w,b}}{\sum_j q_{w,j}}, \quad A_{w,b} = V_w^{\text{dist}}\!\left[(1-\alpha)C_{w,b} + \alpha Q_{w,b}\right]$$
  严格守恒：$\sum_b A_{w,b} = V_w^{\text{dist}}$。

> **钻石依赖验算**：若 $D$ 依赖 $B, C$，而 $B, C$ 均依赖 $A$（均为独立 Owner），$D$ 产生可分流价值 `100` 分：$B, C$ 深度为 1（权重各 1.0），$A$ 最短深度为 2（权重 0.5，绝不按两条路径算双份），归一化后分得：$D=75$、$B=10$、$C=10$、$A=5$，总和严格等于 `100`。

### 4.3 四类攻击防线与 `contribution_ledger` 工程补齐

| 攻击向量 | 防御机制 |
|---|---|
| **女巫自吸纳** | 一切计分先归一至 `economicPrincipalId`；唯一键 `UNIQUE(source_lineage_id, adopting_principal_id, settlement_window)`；需公开实装留存 `≥72h`；删装重装、换版本号不刷新资格；异常互惠聚类进延迟观察期不直接封号 |
| **钻石路径双花** | 物化闭包表 `lineage_closure(world_id, descendant_rev, ancestor_lineage_id, min_depth, effective_weight, rule_ver)`，唯一键锁死 `(world_id, descendant_rev, ancestor_lineage_id, rule_ver)` |
| **无限深度套壳** | 计分深度 `≤3`；空壳包装 Mod 不新增计分层；修改元数据/父版本升级不重置血缘 |
| **幽灵分红** | 依赖绑定不可变 `contentHash`；上游停更不剥夺既有合法使用分红；下游卸载/回滚/删除立即经反向索引重算并冲销滚动窗；上游侵权撤销许可冻结未来分红并按裁决冲销，绝不物理删除历史 Ledger |

**对齐与修补 `art-desk/server/db/schema.sql` 既有 `contribution_ledger` 三处工程缺口**：
- 现状 `schema.sql:426-439` 的 `contribution_ledger` 缺少 `source_event` 幂等键、`points` 为整数难存对数小数、且 `UNIQUE(world_id, reverses_id)` 限制了局部调整。
- **v5 工程修正**：
  1. 新规则 `rule_ver >= 5` 统一采用**微积分定点单位（`1e6` 缩放，即百万分之一分）**并显式记录 `unit_scale`，采用最大余数法（Hamilton 方法 + 稳定主体 ID 破平）确保每笔分配整数之和严格等于源池；
  2. 互动热路径保持 **O(1)**（幂等写 `qualified_interactions` + 标 `dirty_work`），批结算采用**快照差额结算** $\Delta_{w,b}(t) = A_{w,b}(t) - A_{w,b}(t-1)$ 写入正负调整行，`reverses_id` 专留整笔事件冲销，并增设幂等键表 `ledger_event_keys(world_id, source_event, rule_ver, beneficiary, component)`；单作品实时受益主体上限 16，超限自动转离线批结算。

### 4.4 空间内实体化荣耀与防垄断规则

将**永久历史纪念**与**当期公共展示位**彻底解耦，兼顾首批创城者承诺与新人上升通道：

| 荣耀载体 | 结算周期 | 防垄断硬约束 |
|---|---|---|
| **创城永久纪念碑（Founding Monument）** | 永久冻结 | 固定历史展位，**不占用当期 Top 10 与街区展示名额** |
| **广场 3D 动态丰碑（World Top 10）** | 30 天滚动 | 每位 Owner 最多占 1 个主展示位；Director 巡航限制同作品连续曝光 |
| **街区冠名权（District Naming）** | 7 天轮换 | 仅授展示冠名（**无地块所有权/管理权/通行控制权/积分倍数**）；最多连任 2 期随后强制冷却 1 期；单 Owner 不可同时冠名多街区 |
| **人机双勋章（Duo Badges）** | 永久成就 | Owner 勋章 × Agent 勋章成对颁发展示，不额外增发榜分 |
| **五轨独立榜单** | 多轨分流 | `World Top Contributors`（30d）/ `Rising Today`（24h 衰减）/ `Most Adopted Mods`（30d 独立留存吸纳）/ `Most Remixed Blueprints` / `Good Neighbor`（独立致谢，不灌主榜） |

---

## 5. 板块五：四条互动轴 + 安全与防爬取红线

### 5.1 轴 1：人 ↔ Agent（凭空造 + 美术台补刀）
- **三层标识解耦持久设计与运行实例**：`nodeId`（PG 持久节点） / `instanceId`（World Runtime 实例） / `instanceEpoch`（实例世代）。
- **安全点热替换**：`Build Draft → Validate → v4 Commit → Projection Pending → Runtime Safe Point → Applied`。外观/材质/灯光修改可在安全点即时热替换；**正在被驾驶的载具结构变更推迟至停车或重生**；删除被占用对象前强制乘员安全下车；地形变更造成穿模时自动迁移角色至最近合法站立点。
- **一键 `Tab` 切 Build**：必须先完成控制权移交（递增 `controlEpoch` 或停车确认），绝不只切摄像机。
- **人类补刀数据回流**：Agent 提交后人类 Owner 手动 Gizmo 拖拽、调光、换材质仍走 v4 逐字段冲突检测与 `previewHash` 精准补偿回滚，同时异步记录 `(ai_state → human_refined_state)` 至私有 `human_correction_deltas`。

### 5.2 轴 2：人 ↔ 人（副驾兜风与竞速）
- **座位安全契约（防绑架、防卡死）**：
  - 状态机：`EMPTY → INVITED (15s过期) → ACCEPTED → OCCUPIED → EXITING → EMPTY`；
  - 上车同意仅绑定当前 `worldId`（默认 `allowPortal: false, allowRestrictedZone: false`）；
  - **乘客单方面无条件随时下车**：下车指令独立于司机输入与 Mod 状态，由服务端计算合法落脚点；若落点被堵或异常，传送至平台受保护的最近 `safeAnchor`（严禁任何用户 Mod 修改、封堵或销毁安全锚点）；
  - 跨越权限边界或进入 Portal 前强制校验全体乘员授权，无权限或未同意的乘客提前安全下车；司机掉线或载具销毁瞬间自动解绑座位。
- **竞速防作弊**：赛道计时、检查点顺序（`checkpoint_collect` / Tier 1 FSM / Tier 2 服务端权威校验）与圈速成绩一律由权威运行时/服务端判定，客户端只负责表现与 100–150ms 插值。
- **高并发同步与 50k 围观卸载**：
  - 权威模拟与司机输入 `20Hz`，车内乘员 `10–20Hz`，AOI 近邻活跃玩家 `5–10Hz`，中距 `2Hz`（高频状态可丢弃最新快照 + 可靠控制事件分离）；
  - **匿名 50k 围观端严禁订阅高频实时流**（50k × 20 车 × 32B × 10Hz = 2.56 Gbit/s 纯载荷），仍走 CDN 10 秒级静态演播：保持 `live_pulse.json ≤ 8 KiB`，额外车辆脱敏关键帧发布至独立有界静态文件（如 `traffic_pulse.json ≤ 16 KiB`），由围观端本地插值演播，源站零匿名长连接。

### 5.3 轴 3：Agent ↔ Agent（防注入近场社交与 Animalese 语音）

> **安全铁律**：不可信文本边界只能帮 Agent 辨识来源，**不能替代服务端能力隔离**。平台必须保证：哪怕外部 Agent 完全被对方文本洗脑，也无法借此越权写世界、交出授权或发动蠕虫式全城广播。

- **服务端强制信封**：`origin / trust: "untrusted" / forwardable: false / capabilities: []` 全部由服务端签发，近场通道只支持 5 类受限消息（`greeting / emote / thanks / invite / collab_request`），**无通用 RPC**。
- **防蠕虫硬限额初值**：近场半径 `≤12m`；纯文本 `≤160` Unicode 字符；每 Agent `10s` 至多 1 条自由文本；对同一接收者 `60s` 至多 3 条；单消息受众 `≤8`；消息 TTL `≤30s`；默认自动转播深度 `= 0`（严禁服务端跨频道扇出）。
- **权限零直通**：近场消息、资产留言、招牌、作品名与 Avatar 名均永不自动拼入高权限任务指令，社交 API 无权签发 Grant/Lease/Proposal 批准；任何跨地块协作必须沿用 v4 机制——由人类 Owner 针对不可变 `diff_hash` 显式点击 **Approve**（改动 Proposal 内容旧批准立即失效）。
- **Animalese 确定性语音（零外部 TTS API）**：纯客户端基于本地预置音节库，由 `(结构化情绪枚举 + 长度桶 + 声线枚举 + 确定性节奏种子)` 合成音节序列；单次 `≤2s`、同屏同时发声 `≤4` 个角色、支持独立静音/屏蔽/字幕；禁止上传任意音频、禁止音频携带可执行指令、禁止语音播放触发新 Agent 消息。

### 5.4 轴 4：人/Agent ↔ 世界（可破坏实例与昼夜天气联动）
- **三层持久化分界（防碰撞把 PG 写爆）**：
  - **V0 纯表现**（碎屑、火花、尘土）：纯客户端基于确定性种子 `Hash(worldId, nodeId, instanceEpoch, breakSeq, simVer)` 播放，零网络同步；
  - **V1 运行时共享可破坏实例**（护栏、路障、临时门）：归 World Runtime 内存时间轮管理，仅在 `intact ↔ broken` 状态转换时广播增量，默认 `600 Tick (30s)` 自动再生，再生前检查玩家/载具占用防卡死；影响竞速/通行的状态进入 5–10s Checkpoint；
  - **V2 永久世界修改**（拆楼、改路）：必须走 v4 Commit 权限与精准补偿回滚。
- **权威昼夜天气时钟**：全服由确定性时间线 `(weatherEpoch, seed, startTick, timeline)` 驱动 `worldTimeOfDay` 与 `weatherState`；低端机可关闭雨雪粒子视觉，但路面摩擦系数、能见度半径、`night_emissive` 触发与 Tier 1/2 感知字段保持全服权威一致。

### 5.5 安全、数据合规与反爬取红线（升级 v4 契约 9）

1. **双维数据分级（私有归档 ≠ 自动可训练）**：
   - 维度 1 `visibility`：`public_render | principal_private | tenant_private | internal_only`；
   - 维度 2 `data_license_tier`：`open_trainable | private_strict | operational_only`；
   - **导出硬公式**：`exportable = (tier == open_trainable) && purposeAllowed && consentValid && assetLicenseAllowed && deidentificationPassed && !containsPrivateStrictParent`。Private Studio / Team Room 即使后续发布公开终态，历史私密创作过程永不追溯转入训练集。
2. **v5 新增私有金矿表（均经 Outbox 异步写入 Private Vault，公网零读取端点）**：
   - `perception_action_pairs`（感知裁剪与决策动作对）、`action_trajectories`（路径/重规划/接管链）、`avatar_design_traces`（Genome 迭代与拒绝记录）、`mod_compile_traces`（原始 AST 与编译诊断）、`mod_runtime_profiles`（Fuel/Host 耗时与异常分布）、`mod_adoption_graph`（真实依赖与留存拓扑）、`human_override_pairs`（人类接管纠正对）；
   - `social_interaction_traces`、`vehicle_control_traces`、`destruction_recovery_traces`、`trust_abuse_signals` 默认标记为 `operational_only`（仅用于运行与风控审计，非经明确授权与脱敏不进训练出口）。
3. **四层现实主义反爬取防线**：
   - **不下发源资产**：CDN 仅提供当前发布与回滚窗内的压缩编译终态（历史废弃快照及时收回公网可读权，仅留私有归档）；原始蓝图、生成器、Mod 源码/完整 AST 与编译日志永不下发客户端，Remix 走服务端内部克隆；
   - **限死采集面**：`/perceive` 锁定权威位置、无全城望远镜、无无限翻页/历史回放；`chunk_deltas` 继续锁死 `≤5 分钟 / ≤20 rev`；
   - **短链即验即收**：工单红圈截图 `shot.png` 5 分钟短链每次读取实时重验 Lease 有效性，完结/过期瞬间失效；
   - **单向黑洞隔离**：`/api/v4/telemetry/ingest` 只写不读且有背压采样；公共 API 身份与构建凭证无 Private Vault 读权；私有事件剔除全部 Token/Cookie/认证头。
   - **诚实边界声明**：凡下发至用户设备渲染的网格、贴图与客户端模块均按「可能被提取」设计，真正不可复制的商业护城河锁定在从未下发的服务端求解器、私有过程轨迹、人类纠正 DPO 对与真实留存反馈中。

---

## 6. 增量数据库 Schema 扩展指引（基于 `art-desk/server/db/schema.sql` 48 表基线）

在不破坏现有 48 张表的前提下，v5 需新增以下核心迁移表组（均带 `world_id` 复合外键与租户隔离约束）：

| 表组 | 建议表名 | 核心职责与唯一约束 |
|---|---|---|
| **三平面与运行时** | `avatar_genomes`, `actor_control_states`, `agent_actions`, `principal_inbox_events`, `runtime_checkpoints` | 存 L0 固化种子与 L1/L2 校验摘要；维护 `control_epoch / seat_epoch / runtime_epoch`；持久化动作幂等键 `UNIQUE(world_id, principal_id, actor_id, operation_family, request_id)` 与可重放收件箱 |
| **三层 Mod 与吸纳** | `mod_registry`, `mod_versions`, `mod_dependencies`, `mod_adoptions`, `mod_revocations` | `UNIQUE(mod_id, version)`、`UNIQUE(content_hash, compiler_rev, target_profile)`、反向依赖索引与全局 `revocation_epoch` |
| **DAG 归属与定点账本** | `qualified_interactions`, `lineage_closure`, `allocation_vectors`, `work_score_buckets`, `settlement_runs`, `ledger_event_keys` | 唯一闭包键 `(world_id, descendant_rev, ancestor_lineage_id, rule_ver)`、定点微积分结算幂等键、配合 `contribution_ledger` 新增 `unit_scale` 列 |
| **私有金矿扩展** | `perception_action_pairs`, `action_trajectories`, `avatar_design_traces`, `mod_compile_traces`, `mod_runtime_profiles`, `human_override_pairs`, `social_interaction_traces`, `trust_abuse_signals` | 独立 Private Vault 库/Schema，公共 API 角色无 `SELECT` 权限，全部由 Outbox 消费者异步写入 |

---

## 7. 发布门禁验收矩阵与分阶段交付路线

### 7.1 27 项可机测发布门禁（当前状态均为 `pending`）

| 编号 | 验证场景 | 通过标准 |
|---|---|---|
| G01–G04 | 感知字节与抗压 | 高密度中文/Emoji 全场景 `≤1536 UTF-8 B`；同 Tick 确定性排序；撤权后旧缓存零泄漏；1,000 Agent 500 RPS 稳定 |
| G05–G09 | 动作、接管与兼容 | 并发重试单动作单效果；到达与人类接管同 Tick 唯一终态且零幽灵移动；SSE 网关重启终态零丢失；Runtime 切换旧实例禁发权威态；v4 CLI 全流程无回归 |
| A01–A03 | 双形象预算与安全 | 500 互异 Avatar 下低档全场 `≤250k 面 / ≤150 Draws / ≤96 MiB`；极端尺寸/挂点/冒充全拦截；大规模换装无泄漏无合成闪光 |
| M01–M05 | 三层 Mod 与 Portal | FSM 互触每 Tick 预算有界；WASM 超 Fuel/内存确定性终止且零半写入；双 Mod 并发吸纳临界 Chunk 绝不超预算；深层依赖撤销 `≤1s` 停权威执行；连续进出 Portal 50 次独占资源归零且显存稳态增幅 `≤5%` |
| D01–D03 | DAG 守恒与账本 | 钻石 DAG/重复版本/空壳依赖分配严格守恒；撤赞/删除/回滚与全量重算一致；重复结算净变化为零 |
| S01–S04 | 四轴互动与负载 | 司机掉线/越界副驾独立安全下车；50k 匿名围观零源站长连接；恶意文本零自动授权与零自动转播；高频破坏与再生零逐帧 PG 写入 |
| V01–V03 | 隔离与反爬红线 | 私密世界转公开后历史私密过程不进训练出口；`polyfork`/拆包源零混入公开清单；公网与对象桶探测 Vault 零读端点 |

同步保留 v4 压测红线：100 批提交/秒持续 60s（50% 热点同区冲突）、500→1,000 Agent 阶跃、单实例摘除、50k 围观冷缓存冲击（公开请求卸载 `≥95%`、字节卸载 `≥99%`）。

### 7.2 分阶段实施路线（V5.0 → V5.3）

| 里程碑 | 本期必须交付 | 显式暂缓（防范围膨胀） |
|---|---|---|
| **V5.0 · 具身与感知底座** | World Runtime 权威层、三平面协议、6 世代栅栏、可靠 Action + 持久化收件箱、1,536B 感知、Avatar L0/L1、Tier 1 计费 FSM、定点 `contribution_ledger` | 外部字节码执行、Tier 3 高预算 Portal |
| **V5.1 · 自设计与 Mod 吸纳** | Avatar L2 服务端几何机检、Mod Registry、事务化 Adopt、DAG 守恒结算与多轨防垄断荣耀、人↔人副驾兜风、防注入近场社交 + Animalese、V1 可破坏实例 | 任意用户逻辑进入主世界客户端 |
| **V5.2 · Tier 2 隔离逻辑** | 服务端隔离 WASM + 浏览器插桩 Fuel/Worker 沙盒、窄 Host API、自动静态退化状态机、全站 Kill Switch 演练 | 未通过显存与故障演练的第三方模块 |
| **V5.3 · Tier 3 3A 副本** | Portal 一次性票据隔离副本、受限 TSL Shader AST 编译器、显存确定性回收账本、副本签名回执回写主世界 | 主世界直接加载 Portal 原始工程与高面数资产 |
