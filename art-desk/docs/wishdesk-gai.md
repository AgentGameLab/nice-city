# WishDesk 标准 GAI 协议规范（v3）

本文档定义云梦共享 3D 许愿台（WishDesk / `art-desk`）面向本机 Agent（Claude Code、Codex、Grok Build、AGY……或任何 Agent）的标准 **GAI（Game Agent Interface）** 协议。

> 设计约束：零外部 npm 依赖、Node 20+ 兼容、**服务端与页面严禁调用任何模型 API**；所有理解与创作留在各自本机 Agent 会话中，线上服务端只做确定性求解、校验、落盘与实时广播。

---

## 1. 鉴权与身份归属

所有 `/api/gai/wishdesk/:sceneId/...` 请求必须携带：

```http
Authorization: Bearer <agent_token_or_team_key>
X-Agent-Id: <agentId>
```

- 服务端先校验 `X-Agent-Id` 已注册在外部 `auth.json` 中，再使用 `timingSafeEqual` 比对独立 `agent.tokenHash` 或全局 `teamKeyHash`。
- 若携带的 token 属于其他 Agent 的独立 token，返回 `403 FORBIDDEN` 防越权；缺失或无效凭证返回 `401 UNAUTHORIZED`。
- 错误统一封装：`{ "success": false, "error": { "code": "...", "message": "...", "details"?: ... } }`。
- `:sceneId` 支持具体场景 ID（如 `sandbox`、`open-world`），也支持通配符 `*`（跨场景监听所有指派给当前 Agent 的愿望）。

---

## 2. 标准 GAI 三端点

### 2.1 `GET /api/gai/wishdesk/:sceneId/state`

按 `X-Agent-Id` 执行 **server-side 视角过滤**，只返回指派给当前 Agent 的 `queued`/`claimed` 愿望，绝不泄露指派给其他队友 Agent 的待办工单。

- **响应类型**：`text/markdown; charset=utf-8`
- **紧凑响应头**（严禁把资产库或全量节点塞进 Header，总字节远小于 1KB）：
  - `X-Schema-Version: 3`
  - `X-Your-Turn: 0 | 1`（存在指派给本 Agent 的待办/进行中工单时为 `1`）
  - `X-Can-Submit: 0 | 1`
  - `X-Settled: 0 | 1`（无待办工单时为 `1`）
  - `X-Action-Types: claim,progress,solve_plan,apply_ops,fail,rollback`
  - `X-Next-Poll-Ms: 1000 | 15000`
  - `X-Scene-Rev: <number>`
  - `X-Pending-Count: <number>`
- **Markdown 正文结构**：
  1. Agent 与场景概览
  2. `## 指派给我的愿望`（含 `ticketId`、`sceneId`、`status`、`authorName`、`say`、`target`、`camera`、`leaseUntil`、截图相对 URL `/api/gai/wishdesk/<sceneId>/tickets/<ticketId>/shot.png`）
  3. `## 场景摘要`（节点数、env、terrain、主要 group/hero 节点，最多 12 条，不倾倒 455 件资产）
  4. `## 队友施工围栏`（其他成员正在进行的工单落点与拖拽软锁，避免撞车）
  5. `## 近期提交`（最近 5 条 history）
  6. `## 只读辅助端点`（`catalog` 与 `ground` 查询提示）

### 2.2 `POST /api/gai/wishdesk/:sceneId/action`

统一请求体：`{ "type": "<action>", "payload": { ... } }`
统一响应体：`{ "success": true, "data": { ... } }` 或 `{ "success": false, "error": { "code", "message", "details"? } }`

| `type` | `payload` | 说明 |
|---|---|---|
| `claim` | `{ ticketId?, leaseSeconds? }` | 领取指定工单（或最早指派给自己的 `queued` 工单），默认持 180s 租约，超期自动释放回 `queued` |
| `progress` | `{ ticketId, text, stage?, extendLeaseSeconds? }` | 上报进度文案（驱动前端 3D 施工围栏悬浮标签）并自动续期租约 |
| `solve_plan` | `{ ticketId, plan, reply }` | 服务端确定性跑 `prepareTerrainPlan` + `solvePlan`，经 Write Set 乐观合并落盘并将工单置 `done` |
| `apply_ops` | `{ ticketId?, ops, reply?, baseRev?, label? }` | 提交原始 ops（走 Write Set 乐观合并与 `terrain.pads` 追加合并）；真冲突返回 `409 CONFLICT`（含 `conflictNodes` 与 `byAuthor`） |
| `fail` | `{ ticketId, reason }` | 标记工单失败并释放施工围栏 |
| `rollback` | `{ toRev?, ticketId? }` | 回滚场景至指定 rev 或工单前 |

### 2.3 `GET /api/gai/wishdesk/:sceneId/stream`

标准 GAI SSE 流，响应头包含 `Cache-Control: no-cache, no-transform` 与 `X-Accel-Buffering: no`。

- `event: state`：连接建立立即推送一次，之后仅当该 Agent 的待办集合或场景 rev 变化时推送：
  `{ "sceneId", "agentId", "yourTurn": 0|1, "canSubmit": 0|1, "settled": 0|1, "pendingCount", "rev", "ticketIds": [...] }`
- `event: heartbeat`：每 15 秒推送 `{ "ts", "agentId" }` 并刷新在线灯。
- `event: settled`：待办从 >0 变为 0 时推送 `{ "sceneId", "agentId", "ts" }`。

---

## 3. 配套只读端点（均需 Agent 鉴权）

- `GET /api/gai/wishdesk/:sceneId/tickets/:ticketId/shot.png`：下载指派给当前 Agent 的工单红圈截图 PNG。
- `GET /api/gai/wishdesk/:sceneId/catalog?q=<词>&cat=<类>&tag=<标签>&limit=20`：按词/类目/标签检索零件目录（返回 `{ success: true, data: { items, total } }`）。
- `GET /api/gai/wishdesk/:sceneId/ground?x=<x>&z=<z>`：查询地形高度/坡度/水深；支持 `?flat=<radius>&nearX=<x>&nearZ=<z>` 找平地、`?peak=1&x=<x>&z=<z>&radius=<r>` 找最高点。

---

## 4. 外部配置与环境变量

`auth.json` 示例（线上存放于 `/etc/wishdesk/auth.json`，权限 `0600`，**严禁提交进 Git**）：

```json
{
  "sessionSecret": "<random-32-byte-hex>",
  "teamKeyHash": "scrypt$<saltHex>$<derivedHex>",
  "members": [
    {
      "userId": "ameng",
      "name": "A梦",
      "color": "#f97316",
      "defaultAgentId": "xiaomeng",
      "agents": [
        { "agentId": "xiaomeng", "name": "小梦", "tokenHash": "sha256$<hex>" }
      ]
    }
  ]
}
```

| 环境变量 | 说明 |
|---|---|
| `WISH_AUTH_CONFIG` / `WISHDESK_AUTH_CONFIG` | 外部 `auth.json` 路径 |
| `WISH_AUTH_JSON` / `WISHDESK_AUTH_JSON` | 直接内联 JSON 配置（容器/CI 用） |
| `WISH_DATA_DIR` / `WISHDESK_DATA_DIR` | 独立运行数据目录（存放 `scenes/` 与 `.state/`） |
| `WISH_SESSION_SECRET` / `WISHDESK_SESSION_SECRET` | 覆盖 Cookie HMAC 签名密钥 |
| `WISHDESK_TEAM_KEY_HASH` / `WISH_TEAM_KEY_HASH` | 覆盖团队 Key 哈希 |
| `WISH_AUTH_DISABLED=1` | 仅限本地 `127.0.0.1` 开发测试跳过登录门禁，线上严禁开启 |
| `FEISHU_OAUTH_APP_ID` / `_SECRET` / `_REDIRECT_URI` | 预留飞书 OAuth 回调配置（全配时自动开启） |
