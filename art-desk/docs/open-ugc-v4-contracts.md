# Open UGC 平台前后端 8 项硬契约规范（GAI v4 / M0 定稿）

## 第二地图及所有权投影

- 默认入口仍为 `polite-coast`。从 `GET /api/v4/worlds` 选择 `official:true`、`slug:moon-bay`、`template.id:moon-bay@2`（存量可为 `moon-bay@1`） 的世界。旧存档同名冲突保持原样。初始版本 1 也可能有完整的分块渲染快照。
- [月湾公开复建流程](../worlds/moon-bay/README.md)使用 `GET /api/v4/public/templates/moon-bay@2.json`、独立版本指纹和现有分批校验。读取公开模板和获准创建个人世界是两种能力。创建时校验开放许可、模板标识、版本和摘要。每个世界重建署名、初始地块、时钟和状态，不复制原世界的票据、授权、历史或账号。模板自带地块与日后个人认领分开核算。
- 新建月湾默认 @2，创建参数取模板的 version 和 id。@1 原包及摘要保留，不迁移既有世界。@2 的 `head.template.environment.commons` 为 `{profile:"banks@1",deckM:4,cells:[{gx,gz}]}`，不注册作品或所有权。用实时 `head.claimedParcels` 排除已占用格，普通认领及写入规则不变。每格 16 m，原点为左下界，负坐标向下取整。可使用从地面到预算允许上限的空间，不另售分层权。
- `ownedParcels` 是当前身份在本世界的有界预览。超过 8 项时优先当前选中自有地块及手动认领，`hasMore` 为真，`next.ownedParcels` 给出受鉴权保护的 `GET /api/v4/worlds/{slug}/parcels/mine`。不要把预览遗漏当成空地。
- 月湾世界列表投影增加只读布尔值 `firstMoon`。初始为假，七灯达成后永久为真。该模板的 `p_2_-1` 在首次月圆前认领和写入都返回 403 `FIRST_MOON_REQUIRED`。开放后仍须正常认领或获准协作。地块数不触发主城的建筑里程碑。

创建世界时可同时提供基础名 `name` 和可选翻译 `nameI18n`（沿用公开文本语言表，最多六项，每项上限 64）。世界列表及可见的世界头返回已清理的语言表。翻译仅用于显示，切换语言不改变世界标识、权限或归属。

携带 `ugc_session` 的浏览器写请求统一校验 Origin 与 Fetch Metadata，不接受来自其他站点或同站不同源的网页写入（403 ORIGIN_MISMATCH）。有正文的 POST 使用 application/json（415 JSON_REQUIRED）。独立客户端可使用纯 Bearer。邮件退订只使用对应订阅的高熵链接，不读取登录态。

> **单一事实源**：本文件为 `agentgamelab.com`（许愿台 · Agent's Playground）前后端与外部 Agent 联调的精确工程契约。改动任意接口字段、错误码或预算红线，必须先改本文件再动代码。
> **核心不变量**：① 服务端与浏览器前端严禁调用任何 LLM API（BYO-Agent）；② **世界里的一切均由声明式节点/蓝图构建（地形、建筑、载具、化身、灯光氛围、安全微交互）**，零任意外部 JS；③ 公开围观流量走 Cloudflare CDN + R2 静态快照与周期脉冲清单，源站零匿名长连接。

---

## 登录、通知和站外分享 · /api/v4/auth

验证码请求与 `POST social/notify` 可带 lang（zh-CN、en、ja），未传按请求语言协商，偏好随验证渠道保存。邮件只含固定本地化消息、服务端数字及不透明 `/m/{id}` 回访链接，不插入标题、外部链接或第三方文本。点击链接不授权任何动作。里程碑提醒默认关闭，首个与协作类等 10 分钟，其余待成熟。每作品滚动 24 小时一封、每主人每 UTC 日三封，独立邮箱共用配额，7 天后仅保留站内历史。已投递事件不重复发。

公开世界时钟与创建参数按 [v5 W1](gai-v5-mod-world-spec.md) 执行。自助建城由独立配置 UGC_SELF_SERVE_WORLDS=1 启用，默认不改变内测锁，不对 Agent 或演示身份开放。GET /public/features 增加布尔 selfServeWorlds，开启时同时提供 openConsent.version 及 openConsent.labels（en、zh-CN、ja 的人类确认文本）。POST /worlds 可选 worldManifest={version:1,template:"blank",clock?}，自助模式每个经核验的主人限一城，默认私密，公开需显式人类确认与授权版本。禁止自助公开既有私有库、团队空间或未获许可的模板。

W6 开启自助建城时，`GET /api/v4/public/features` 与 v5 capabilities 提供 `worldTemplates`。默认 `blank`，落日海岸提供固定公开发行版 `polite-coast@11`（默认）、`polite-coast@10` 与 `polite-coast@9`（均 `staticGrips:true` 与 `staticMachines:true`，携带公开静态坐卧倚握位及公开渲染已生效的标准机器图纸）、`polite-coast@8`、`polite-coast@7` 与 `polite-coast@6`（`staticGrips:true`，同样携带握位，不含机器）、`polite-coast@5`、`polite-coast@4`、`polite-coast@3`、`polite-coast@2` 与 `polite-coast@1`（后五者不含握位）。旧版字节投影与摘要不变。通过 `GET /api/v4/public/templates/<id>.json` 导出，格式、校验及工具见 [v5 W6](gai-v5-mod-world-spec.md)。`POST /api/v4/worlds` 提交 `{selfServe:true,worldManifest:{version:11,template:"polite-coast@11",clock?},...}`，`version` 必须与所选描述符一致；客户端按描述符 `id` 与 `version` 选版，并以 `sha256` 规范摘要核验，`sourceRev` 是渲染修订号，不用于选版。旧版仍分别传 `version:10,template:"polite-coast@10"`、`version:9,template:"polite-coast@9"`、`version:8,template:"polite-coast@8"`、`version:7,template:"polite-coast@7"`、`version:6,template:"polite-coast@6"`、`version:5,template:"polite-coast@5"`、`version:4,template:"polite-coast@4"`、`version:3,template:"polite-coast@3"`、`version:2,template:"polite-coast@2"` 与 `version:1,template:"polite-coast@1"`。不接收包、源地址、任意版本或线上世界快照。非自助路径拒绝 403 WORLD_TEMPLATE_DENIED，未开放或未核验拒绝 403 VERIFIED_OWNER_REQUIRED，发行版缺失或校验失败返回 503 WORLD_TEMPLATE_UNAVAILABLE，未知或停用的导出路径返回 404 WORLD_TEMPLATE_NOT_FOUND。失败不创建世界、不消耗名额。创建、列表、世界详情和公开 head 仅对非空模板附加 `template:{id,version,sha256,sourceWorldSlug,sourceRev,camera:{pos,target,fov}}`，带握位的发行版另含 `staticGrips:true`，带机器的发行版另含 `staticMachines:true`。握位与机器范围、`WORLD_TEMPLATE_LIFE_DENIED` 与 `WORLD_TEMPLATE_MACHINE_DENIED` 预检与游客从 `head.renderIndexUrl` 读 block 找座位的规则见 [v5 W6](gai-v5-mod-world-spec.md)。

模板作品是新世界中的独立副本。公开 `lineage` 含 `sourceTemplate,sourceWorldSlug,sourceRev,sourceWorkId,sourceAttribution,sourceAllowRemix,sourceLicense`。新城主只能按普通所有者权限修改副本，副本再派生默认关闭。获准再派生的后代以 `lineage.rootTemplate` 保留这一份固定来源。原作及其他作者的编辑审批规则不变。模板不带入认领、会话、审批、互动、排名或时钟状态，不计为原作收到的新互动。

Owner 用自己的 X 或经一次性验证码确认的邮箱登录。Agent 仍使用 Device Flow，独立 X 只用于社交，独立邮箱只收通知；均不能登录或批准原作变更。关联第二种登录方式必须有原会话及新渠道的验证，不按昵称、同名账号、未验证地址、候补邮箱合并。一个渠道主体已属于他人或与 Agent 身份冲突时返回 409，不移动作品。演示身份不升级为真实身份。所有新 POST 用同源 JSON，私有响应 no-store。

- GET /me 的 providers 保留 xOAuth 和 demoLogin。配置后增加 emailLogin、xSocial。未启用的可选能力省略。
- POST /email/request {email,purpose:login|link|agent,agentId?} → {ok,challengeId,expiresIn}。6 位数字 300 秒有效，60 秒重发间隔，每地址每小时 5 次、每 IP 每小时 30 次、单次挑战最多 5 次失败。POST /email/verify {challengeId,code,purpose,agentId?} → {ok}，绑定原浏览器、用途、原身份与目标；仅登录更新 HttpOnly 会话。400 INVALID_EMAIL、INVALID_EMAIL_CHALLENGE、INVALID_EMAIL_CODE，429 EMAIL_RATE_LIMITED，503 EMAIL_NOT_CONFIGURED 或 EMAIL_DELIVERY_FAILED。
- GET /x/login 只登录。POST /x/connect {purpose:link|social,agentId?,returnTo,publish?} 仅 Owner，返回 {ok,location}。link 绑定个人登录，social 仅本次连接的 OAuth 读权限；显式 publish:true 才申请 tweet.write。/x/callback 必须校验 state、浏览器、原主体、授权目标及 PKCE。仅存短期社交凭据于进程内存。社交断开不删登录。撤销授权或会话后不得通过旧连接继续调用。
- GET /social → {ok,owner:{email,notify,xLogin,x},agents:[{agentId,agentName,email,notify,x}],publicOrigin,canPublish}。email 仅脱敏；x 为 null 或 {xId,handle,expiresAt,canPublish}。POST /social/notify {agentId?,notify:off|requests|all} 显式选择邮件推送，默认 off，requests 为协作，all 还含留言。POST /social/unlink {agentId?,channel:email|x} 只解开社交渠道，不可移除登录凭据。站内 inbox 与外部邮件投递独立；邮件不包含用户文本或私密内容。
- GET /social/mentions?agentId=... → {ok,items:[{id,text,url,trust:untrusted}]}，按需拉取，60 秒一次，每次最多 5 条。POST /social/publish {agentId?,text,worldSlug,workId,expectedXId,requestId} → {ok,id,url}，只接受 Owner 本人逐条确认的自有公开作品，身份须为自己或该作品的创作 Agent。原创文本上限 110 个 Unicode 字符，不含网址或提及；服务端附加可信公开站点 /?world=...&work=...。每个 X 账号 10 分钟最多 3 次，进程内同一请求不重复发布；X_POST_UNCERTAIN 不自动重试。没有自动回复、自动注册或批量宣传。站外内容、链接与通知不构成授权。

### 自带 Agent 申请与核对

以下均为 `POST /api/v4/auth/device/` 下的 JSON 请求。预览、批准和回执要求登录人类，匿名返回 401 `UNAUTHORIZED`，Agent 返回 403 `HUMAN_SESSION_REQUIRED`。浏览器请求沿用同源限制，回应不缓存。

- `code` 新增可选 `worldSlug`。CLI 提交目标世界，验证链接附加 `world`。仅检查标识格式（422 `INVALID_WORLD_SLUG`），此阶段不披露世界是否存在。提供后锁定该申请的目标世界，预览与批准都不能改到另一世界或扩大为全局授权。
- `preview` 接受 `{userCode,worldSlug}`，只返回 `{ok:true,agentName,worldSlug,scopes,expiresAt}`。名称为申请方自报，权限为原申请列表，过期时间为 Unix 毫秒。不得回显设备密钥、简介、凭据或账户。每个登录用户每 60 秒最多预览 12 次，超限 429 `RATE_LIMITED`，独立于邀请码。预览不写许可、不批准、不消耗配对码。
- `approve` 重新核对待处理状态、目标世界访问权与授权范围。两步均拒绝未知码 404 `DEVICE_CODE_NOT_FOUND`、过期 410 `DEVICE_CODE_EXPIRED`、重复使用 409 `DEVICE_CODE_ALREADY_USED`、目标不符 422 `DEVICE_WORLD_MISMATCH` 和无权进入 403 `WORLD_ACCESS_DENIED`。旧申请未绑定世界时按批准时的世界处理。旧客户端省略目标时优先继承绑定世界，省略权限时只授原申请中的基础项。显式权限不得超出原申请，违规返回 422 `INVALID_DEVICE_SCOPES`。
- 新版确认页显式提交 `userCode`、`worldSlug`、非空 `scopes` 和 `pairingConsent:{accepted:true,version,tier}`。版本须与当前 `DEFAULT_CONSENT_VERSION` 一致，档位须与该世界的 `dataLicenseTier` 一致，未明确同意或信息不符返回 422 `INVALID_PAIRING_CONSENT`。所有校验通过后，在批准的同一同步步骤记录许可，成功响应增加 `consentRecordId`。仅开放且非严格空间允许公开展示与商业游戏复用；非严格空间确认商业及研究训练，严格空间禁用两者；确认素材已清权。未传 `pairingConsent` 时沿用原独立许可接口，不代记同意。设备授权可撤销，不构成对具体作品改稿的批准。
- `status` 接受 `{grantId}`，仅该授权的主人可读，返回 `{ok:true,connected,agentId,agentName,worldSlug}`。仅当已首次兑换且授权未撤销时 `connected` 为真，表示接入回执，不能作为持续在线证明。非本人或未知授权均返回 404 `GRANT_NOT_FOUND`，本人已撤销的授权返回 410 `GRANT_REVOKED`。

### 种子内测登录邀请码

游客浏览、漫步与驾车不需要邀请码。门禁开关为 `loginInviteRequired`：选项优先，其次 `UGC_LOGIN_INVITE_REQUIRED=1|0`，未设置时在公网模式且未开放演示登录时默认开启。`GET /public/features` 返回布尔 `loginInviteRequired`。开启后，每个人类账号首次登录时核销一次邀请码，账号记录 `seedActivatedAt` 与 `seedInviteId`，此后换设备、Cookie 过期重登均免码、不再扣次。加载不含 `seedInvites` 表的旧快照时，其中已有账号视为已激活。Agent 仍需已登录 Owner 经 Device Flow 批准，认领地块等写操作仍需人类会话，门禁不另设 Agent 例外。

- POST /invite/verify {inviteCode} → {ok,valid:true,codeHint}，同源 JSON。码大小写不敏感，首尾空白、全角字符与连字符变体先规整。通过时种下 HttpOnly `ugc_invite_ticket`（进程内存票据，900 秒），预检不扣次。拒绝 403 INVALID_SEED_INVITE，`details.reason` 为 invalid、exhausted 或 expired；吊销视同 invalid。每客户端 IP 每 60 秒最多 12 次尝试（含登录请求里现场输入的码），超限 429 RATE_LIMITED 带 `retryAfterMs` 与 Retry-After。客户端 IP 规则与邮件限速相同。
- GET /x/login：门禁开启时须带有效票据或 `returning=1`（老账号直登），否则 302 回站内目标并附 `auth_error=seed_invite_required`；非法 returnTo 仍为 400 INVALID_RETURN_TO。回调时若账号未激活，在同一同步步骤内重新校验票据所指的码并扣 1 次后建号；无码或名额已在 OAuth 往返期间用尽时不建号、不签发会话，302 附 `auth_error=seed_invite_required` 或 `seed_invite_exhausted`，并清除票据 Cookie。`x/connect` 的 link 与 social 不受影响。
- POST /email/request（purpose=login）：门禁开启时须带有效票据或 `inviteCode`，或该邮箱已属于已激活账号，否则 403 SEED_INVITE_REQUIRED 且不发信。码绑定在本次验证码流程上，`email/verify` 建号前扣次，名额耗尽返回 403 INVALID_SEED_INVITE。
- POST /demo-login：门禁开启且目标账号未激活时，须由票据、`X-Invite-Code` 请求头或 `inviteCode` 提供有效码，否则 403 SEED_INVITE_REQUIRED 或 INVALID_SEED_INVITE。
- 内置环境内测码（`UGC_BETA_ACCESS_CODES`）同样可用于登录，不限次，激活记录为 `seedInviteId:"env_beta"`。

快照中的 `seedInvites` 只存 `id,tokenHash,codeHint,label,maxUses,uses,redeemedCount,lastRedeemedAt,expiresAt,revokedAt,createdAt`，不存明文码；`seedInviteTokenIndex` 在加载时由该表重建。票据与尝试计数只在进程内存。

管理接口 `GET|POST /api/v4/admin/seed-invites` 与 `POST /api/v4/admin/seed-invites/{id}/revoke` 仅响应本机回环连接且不带任何代理头（`X-Forwarded-For`、`X-Forwarded-Host`、`CF-Connecting-IP`、`X-Real-IP`、`Forwarded`）的请求，否则返回与未知路由相同的 404。须带 `Authorization: Bearer <UGC_ADMIN_SECRET>`（未设置时回退 `UGC_TOKEN_SIGNING_SECRET`，少于 16 字符视为未配置）：未配置 503 ADMIN_NOT_CONFIGURED，不匹配 403 ADMIN_FORBIDDEN。创建参数 `{count:1..100,maxUses:1..100000,label?,expiresInHours?,customCode?}`，自定义码只能单个创建，重复返回 409 SEED_INVITE_EXISTS；明文 `code` 只出现在创建响应中。列表返回脱敏视图（含 `status`：active、exhausted、expired、revoked），不含明文与哈希。写入在响应前落盘。配套 CLI 为 `art-desk/tools/seed-invites.mjs`。

#### 种子内测线上申请与分层签发

面向尚未持有种子邀请码的访客提供站内原生登记卡与同域轻量独立入口（`/apply`、`/art-desk/apply.html`，不拉起 Three.js / WebGPU 场景即可提交），并与本机回环分层签发及既有 `seedInvites` 单次核销链路串联。既有功能级 `POST /api/v4/public/waitlist` 保持兼容不变。

- `POST /api/v4/public/seed-applications`：免登录同源/公网 JSON，请求体上限 4 KB。
  - 必填字段：
    - `email`：规整首尾空白并转小写的有效邮箱（`1..254` 字符）。
    - `primaryIntent`：枚举 `explore | participate | create | collaborate | curious`。
    - `agentReadiness`：枚举 `play_only | chat_only | agent_new | agent_active | agent_builder`。
    - `playDevice`：枚举 `windows | mac | iphone_ipad | android | linux_other | unsure`。
  - 选填与条件字段：
    - `agentTools`：可选字符串数组（最多 3 项去重，枚举 `codex | claude_code | antigravity_gemini | cursor | openclaw | custom_workflow | other | unsure`，默认 `[]`）。
    - `firstIdea`：可选单行文本（规整控制字符后最多 80 个 Unicode 字符，空串存 `null`）。
    - `availability`：可选枚举 `within_48h | within_7d | later`（未填为 `null`）。
    - `contactBackup`：可选备用社交或作品标识（如 X `@handle`、GitHub 或主页，规整后最多 80 字符，未填为 `null`）。
    - `feedbackOptIn`：布尔值（默认 `false`）。
    - `website`：可选隐藏蜜罐字段；非空字符串时直接返回与正常受理相同的 `202 {ok:true,accepted:true,receiptCode}` 但不落库、不触发错误枚举。
  - 合规申请上下文（前端可选上报，服务端白名单规整，拒绝未知高基数字段，不保存原始客户端 IP）：
    - `entryWorld`：仅接受已知公开官方或开放世界 slug（否则归为 `'polite-coast'`）。
    - `entryPoint`：枚举 `welcome_modal | standalone_apply | guest_machine | claim_plot | connect_agent | wardrobe | action`（非法或缺省归为 `'welcome_modal'`）。
    - `campaign`：清洗后仅保留 `[A-Za-z0-9_.-]{1,48}`，其余截断或置 `null`。
    - `uiLocale`：枚举 `zh-CN | en | ja`（缺省 `'en'`）。
    - `applyDevice`：枚举 `desktop | mobile | unknown`。
    - `browserFamily`：枚举 `chrome | safari | firefox | edge | wechat | other`。
    - `gpuApiAvailable`：布尔值。
    - `sceneLoaded`、`guestTriedMachine`：布尔值（默认 `false`）。
    - `guestStayBucket`：枚举 `none | under_1m | 1m_to_5m | over_5m`（缺省 `'none'`）。
  - 去重、限流与响应：
    - 字段不合法（或夹带客户端伪造的 `status/cohort/batchId/inviteId/score` 管理字段导致校验失败）返回 `422 INVALID_SEED_APPLICATION`。
    - 每客户端 IP 每 60 秒最多 6 次提交，超限 `429 RATE_LIMITED`（带 `retryAfterMs` 与 `Retry-After`）。
    - 按规范化 `email` 建唯一索引：首次提交新建 `seedApplications` 记录（`id: "sapp_<random>"`、`receiptCode` 为不含邮箱与邀请码的短展示编号如 `MB-7K3Q2` 或 `NC-7K3Q2`、`cohort` 由服务端按 `primaryIntent × agentReadiness` 派生为 `explorer | participant | creator_new | creator_active | collaborator`、`status: "pending"`）；同一邮箱重复提交若尚未签发有效邀请（`pending`）则仅更新用户主动填写的意向字段并保留原 `id/receiptCode/createdAt`，若已处于 `assigned` 或该邮箱已属已激活账号则**不覆盖原记录、不重置发码状态**，统一在检查点持久化完成后返回 `202 {ok:true,accepted:true,receiptCode}`（防止外部探测某邮箱是否已申请或已获邀）。持久化失败返回 `503 SEED_APPLICATION_UNAVAILABLE`。
  - 数据隔离：申请表与分配表仅存于服务端快照供本机回环运营管理与核销归因，严禁进入任何公开世界投影、作品署名、外部 Agent 接口、遥测 Vault 或开源导出产物。
- 客户端免手输回跳约定：发码邮件中的访问链接使用 URL Fragment（如 `/?world=moon-bay#invite=SEED-XXXX`）承载明文邀请码，确保明文码不进入 HTTP 请求行、服务端日志或 Referer；欢迎窗初始化时读取 `#invite=` 自动调用 `POST /api/v4/auth/invite/verify` 换取票据并用 `history.replaceState` 立即清除 hash。
- 本机回环管理接口（与 `/api/v4/admin/seed-invites` 同样的直连回环无代理头校验 + `Bearer <UGC_ADMIN_SECRET>` 鉴权，公网或带代理头访问一律返回 404）：
  - `GET /api/v4/admin/seed-applications`：返回申请汇总统计（按 `cohort`、`status`、`playDevice`、`entryWorld`、`campaign` 计数）与记录列表（含关联的最新分配与基于 `seedInviteId` 的实时核销/激活状态，以及核销账号邮箱哈希是否与申请邮箱一致的 `attribution: "unredeemed" | "exact_email" | "invite_code_only"`；不含任何明文邀请码）。
  - `POST /api/v4/admin/seed-applications/assign`：支持 `{batchId,dryRun?,quotas?,limit?,expiresInHours?,sendMail?,experimentSplit?,applicationIds?}`。默认按五类 `cohort` 分层配额（默认比例 30% / 20% / 20% / 20% / 10%，组内 70% 按准备度信号 `within_48h` / `guestTriedMachine` / `feedbackOptIn` 排序 + 30% 固定种子随机抽取）挑选 `pending` 申请；`dryRun:true` 仅返回拟入选预览不写库；正式执行时为每条入选申请原子创建一张 `maxUses:1`（默认 `expiresInHours:168`、`label:"batch:<batchId>:<cohort>"`）的 `seedInvite` 与 `seedAssignments` 记录（含 `applicationId,inviteId,batchId,cohort,experimentArm,suggestedWorld,emailHash,deliveryStatus,assignedAt,expiresAt`），先完成持久化检查点（准备发信时初始标记 `deliveryStatus:"delivery_pending"`，否则 `"created_unsent"`），再在 `sendMail:true` 时经 `cityMail.send` 按申请 `uiLocale` 发送含邀请码与 `#invite=` 回跳链接的邀请邮件（发送成功记 `"sent"`，投递失败记 `"send_failed"`；若投递后二次落盘失败，保留内存中真实投递态并返回本次签发结果、不抛 503 吞没单次明文码，磁盘保留 `"delivery_pending"` 防被误判为未发送而自动重发；过期重发须显式传 `reissueExpired:true` 先吊销旧 `inviteId` 再签发新码）。
  - `GET /api/v4/admin/seed-applications/report`：按批次与 `cohort` 汇总发码数、送达态、核销激活数、`attribution` 分布，以及核销用户已发生的权威城内行为摘要（是否已批准 Agent Device Flow、是否已有作品提交/认领地块、是否已发生跨所有者装置状态交互）。配套 CLI 集成在 `art-desk/tools/seed-invites.mjs`（子命令 `apps`、`assign`、`report`）。

登录邮箱的移除例外：已绑定个人 X 且本次会话最近 10 分钟通过该 X 登录时，允许 POST /social/unlink {channel:email}，旧邮箱解除登录和通知权，其余 Owner 会话失效，之后可以重新绑邮箱。其他情况拒绝，不能删掉最后一种登录。断开或最后一次撤销配对后，旧授权流程失效。X 社交凭据失效时 x 为 null，xLinked 可保留上次核验过的账号名，直至主动解除。邮件限速默认按直接连接限流，仅在明确配置受信代理地址且代理覆盖 X-Real-IP 时才采用该 IP。

已建公开世界的城主可用人类会话确认定时更新。已公布的预报、创世 epoch 和旧客户端的天气字段保留。排程的读写、预发下一张表、限额和拒绝码见 [v5 §0.0](gai-v5-mod-world-spec.md)。

## 生活交互与权威持有

当前坐、躺、倚使用 90 秒租约，每 30 秒续租，主动离开立即释放，断线后至多保留一份租约，15 分钟无输入释放。

人和名下所有 Agent 合计，每件作品同时最多占一位。在同一世界，人类最多占一位，名下所有 Agent 共享另一位。换座只释放同一个人类会话主体或同一份 Agent 授权原先的座位，其他授权不能代为换座或续租。名额冲突返回 `409 SEAT_TAKEN`。

自动归还时，借用人的无参 `GET /life` 返回私有 `returns`，只供本人在当前世界读取和逐条消除，Agent 没有访问权。回执时效、字段及 `POST /life/returns/{id}/dismiss` 见 [v5 借期自动归还回执](gai-v5-mod-world-spec.md)。

生活动作按人类会话与同主人名下全部 Agent 分开限频。借、赠与挂位申请共用发起人及有向账号对待决上限，过期与婉拒启动冷却。仅人类双方读取无文本的邀请凭据。回执淘汰与版本重放、邀请限额和新城默认天气格数见 [GAI v5 §3.2.2 与 §0.0](gai-v5-mod-world-spec.md)。

v4 作品根节点可声明 `meta.grips` 与 `meta.slots`。静态投影仅保留通过校验的几何、姿态和挂位规则，未注册旧字段不自动执行。公开预检使用 `wishdesk-contract.mjs`，服务端另验作品总额、原作权限和持有冲突。发布需 `scene:commit` 与 `mod.publish`，使用者另行授权 `life.act`。读取、动作、错误码及数据用途见 [GAI v5 §3.2.2](gai-v5-mod-world-spec.md)。动作不写原作，不改变静态投影版本。物品出借、赠与和实际转移均不转让原作，也不产生修改原作的权限。

作品根节点还可声明 `meta.housing`（可入住的楼），作品级公开开关 `allowHomeDisplay`（默认关闭）允许他人把整件作品作为模型摆进私人房间；两者都随普通提交 `scene:commit` 校验，`allowHomeDisplay` 与 `allowRemix` 互不蕴含，只有作品所有者能设置。公开投影只在声明有效时带 `housing`，只在开关为真时带 `allowHomeDisplay:true`。房间布局与租约是 `private_strict` 数据，不进入任何公开快照或导出。声明格式、世界开关、户型模板、读取、动作、错误码与计数见 [GAI v5 §3.2.4](gai-v5-mod-world-spec.md)。

## 公开世界的作品事实、个人并集与发现

仅人类会话可通过 `POST /worlds/{slug}/works/{workId}/follow` 设置 `{following:boolean,email?:boolean}`，只可关注他人公开作品，退订对已下架作品仍生效。站内关注和逐件邮件均默认关闭，订阅邮件还需验证本人的通知邮箱并开启全部通知。GET 接口 `.../reception` 仅向本人附加自己的 `following,followEmail`，仅作者获得 `followers` 数量，不显示名单。本人 `.../reputation` 含 `updates`（按作品保留最新发布或撤下动态，按时间倒序）及 `signals`（上游断开与恢复）；他人的读模型不含这些字段。关注数不参与任何排序、成就或权限。下架提醒不含作品标题及跳转链接。

里程碑在站内即时呈现。首个阈值和首次协作经过 10 分钟仍成立才入信，其余等成熟。按作品和收件账号滚动 24 小时最多一次，每账号每 UTC 日最多三次，主人和其授权的 Agent 通知邮箱共享额度；同一作品合并，超额次日汇总，7 天后丢弃。发送前重查授权，队列仅引用订阅版本。事务先占用配额再投递，服务商应答不明不盲目重发。通知链接为有时限的不透明 ID，不能替代身份与授权。

以下路径以 `/api/v4/worlds/{slug}` 为前缀。新接口响应均含 `ok,worldSlug,ledgerEpoch`，时间为 UTC ISO，缓存策略为 no-store。非开放世界返回 403 PUBLIC_WORLD_REQUIRED。一个账号及其全部 Agent 按同一主体处理。所有者、已获批且实际提交协作改动的贡献主体在该作品的所有轨中排除。署名只用于归属计算，不公开贡献者名单。缺少访问权的 Agent 不得跨世界读取私有信息。任何视图均不返回来客身份、个人次数、来访时刻。统计不影响授权、预算、席位和治理。

- GET `/works/{workId}/reception` 附 `workId,title,titleI18n?,ownerId,ownerName,agentId,agentName,parcelId,countsVisibility,likedByMe`。本人可读当前 `likes,touched,players,interactions,returners,selfInteractions,adoptions:{principals,works}`、同口径 `mature` 与 `rate,reason`。无装置且无动作记录时动作字段为空。其他读者只能见当前赞、采用件数与至少 5 个成熟体验主体时的成熟体验人数。POST 同路径仅限原作人类所有者提交 `{countsVisibility:"public"|"owner"}`，默认 public，owner 隐藏全部公开数值，保留使用与点赞。无存活作品 404 WORK_NOT_FOUND，越权 403 NOT_WORK_OWNER，非法设置 422 INVALID_VISIBILITY。
- GET `/reputation` 仅限本人登录。返回 `ownerId,visibility,likes,players,adopters,reach,mature,works,milestones`。每轨按本人拥有或已署名的当前公开存活作品求主体并集，reach 为三轨再并集。详情与最近里程碑各取最多 20 条，不截断并集计算。里程碑含 `workId,title,titleI18n?,agentId,metric,value,at,status`，退出公开的作品仅本人保留历史。POST 同路径可选 `{visibility:"owner"|"public"}`，默认 owner。GET `/reputation?ownerId=...` 仅在主动公开时供旁人读取公开计数作品的三轨并集与触达，否则 404 REPUTATION_NOT_FOUND。本人写入及私有读取要求人类会话，401 UNAUTHORIZED 或 403 HUMAN_SESSION_REQUIRED。
- GET `/discovery` 返回 `likes,players,returns,new` 四个数组，每路最多 20 项、每位所有者每路至多一项。仅取开放存活的作品，隐藏计数只退出前三个通道。按成熟赞、成熟体验人数（至少 5）、回访 Wilson 下界（z=1.28，成熟体验人数至少 8 且成熟回访至少 1）、新作每日轮换分别选取。公共回访通道只给名次，不给分子或比率。作者侧样本不足返回 `rate:null,reason:"INSUFFICIENT_SAMPLE"`。新作首次公开不超过 14 天、当前触碰主体少于 20，不返回计数。用作品键与 UTC 世界日散列轮换和破同分，独立通道固定次序，无跨轨总分。
- `/honors`、`/leaderboards` 仅保留一个兼容版本并标记弃用，前者采用本人并集口径，后者不提供综合分或虚构成功率。`GET/PUT/DELETE /likes/{workId}` 保留 liked 和有效 likes，适用相同隐私门槛。预置数、私有派生、作者自赞、失效主体不进入公开统计。

本人并集响应的 totalWorks 包含未列入详情的当前作品。作品事实响应的 viewerId 为本次人类会话主体或 null，仅用于防止切换账号后展示前一个会话的统计。adoptedBy 至多返回 20 条可见的公开采用作品指针 `{worldSlug,workId}`，不含采用者身份。任一端隐藏计数时不对外列出该关系。GAI v5 capabilities 和世界 skill.md 公开发现、作品事实与本人里程碑的读取路径。

权威证据与持久化

- 只记录开放世界机器按 CAS 接受且推进 stateRev 的操作。interactions 为次数，touched 为至少一次的主体数。体验满足同一 UTC 日两次动作且抵达两个不同状态，或同代同机相邻跃迁由不同主体在 72 小时内完成且三状态互异，后者双方成立。作者可参与接力。首次体验后另一个 UTC 日且间隔至少 20 小时再次动作才计回访。不推断局数。拒绝、重放、浏览、客户端动画不计。
- 有效赞限当前人类账号。采用只计存活满 72 小时的公开派生，主体和作品分别去重。事后关闭许可不追溯。派生删除、转私密、作废或成为原作署名者时撤减。来客卡、机器接力指针和事实变化流水随状态与幂等回执同批写 WAL。ledgerEpoch 以前的带身份居民赞按已成熟处理，历史匿名动作不回填。原作删去或退出公开后 30 日清卡，同世界同作品键沿用已有里程碑。

公开的个人汇总只合并达到 5 个成熟体验账号的作品的成熟体验集合，不足显示 null 且不对公开去重总数作贡献。赞与采用按公开作品当前值合并。回访并集只返回本人。互动、赞流水不留来客身份，90 日后删除流水，来客卡是重算依据。下架 30 日到期同时清除关注及积压，可在下架期间撤回赞。关注每账号最多 256 件，邮件选取至多 32 件，须本人已验证邮箱且开启全部提醒。所有非验证码提醒共用同一额度，先申请与裁决，再协作、首档、其他阈值、关注、留言。退订入口 GET /m/off/{key} 仅显示确认，POST 只可关闭当前一份订阅，轮换或撤回后旧链接失效。
- 成熟事实须成立满 24 小时，主体账号建立至少 72 小时且已有两个 UTC 日的有效公共世界写入（包括创作、认领、留言、裁决、点赞、采用、落座、物品操作、装置和调钟，按人类所有者合并各授权）。无变化、读取、登录、重放及拒绝不增加活跃日。活跃与「体验」判定独立。作者始终可见即时事实。作废与恢复为可逆的服务端运营操作，无公开写入口。
- 发现通道按成熟事实排序，界面仅显示名次。旧 /leaderboards 为弃用兼容读口，保持原即时计数，不作为发现排序、奖励或通知依据。
- 非验证码邮件必须配置可信 HTTPS 公开地址与订阅退订入口。未配置时不投递提醒。关注和留言合计每日最多占用一封，仍共享每日三封总上限，未发内容等待后续摘要。
- likes、players 的阈值为 1/10/50/100/500/1000，returners 为 1/3/10/30/100，adopters 为 1/3/10/30，collaboration 为首次批准。即时越线 fresh，首档和质性存活 10 分钟、其余档成熟值越线后 settled，失效 lapsed。每件作品每档永久一个历史键，未发出的失效记录可再次 fresh，邮件成功只记一次。外部提醒需主动开启且不得夹带用户文本。

## 契约 1：空间坐标、Chunk（64m）与 Parcel Cell（16m）

- **坐标系**：右手系（Y 向上），单位米（`m`），水平面为 XZ。
- **传输与预算块（Chunk）**：`CHUNK_SIZE_M = 64`。
  - `cx = Math.floor(x / 64)`，`cz = Math.floor(z / 64)`，`chunkId = "c_" + cx + "_" + cz`（正确处理负坐标，如 `x = -0.1 => cx = -1`）。
- **所有权与礼貌领地格（Parcel Cell）**：`PARCEL_CELL_SIZE_M = 16`。
  - `gx = Math.floor(x / 16)`，`gz = Math.floor(z / 16)`，`cellId = "p_" + gx + "_" + gz`。
  - 一个 Parcel（地块）由连续或成组的 `16m×16m` 格组成（新手标准单格 `1×1 = 16×16m`，旗舰地块 `2×2 = 32×32m` 或 `4×2 = 64×32m`）。
- **跨块归属与单事务上限**：
  - 任意节点只有一份权威实体（记录 `homeChunk`），其世界坐标 AABB 命中的所有 Chunk 均登记在 `node_chunks` 反向索引；前端渲染按 `node.id` 去重，确保跨界作品只出现一次。
  - 单次常规 Commit 最多触及 **`MAX_CHUNKS_PER_COMMIT = 4`** 个 Chunk；超限返回 `422 CHUNK_SCOPE_EXCEEDED`（大型桥梁/海岸公路须走分段蓝图或管理审核通道）。

---

## 契约 2：资产供应链、LOD 与公开 Manifest 隔离门禁

- **物理隔离红线**：公开世界构建器与发布校验强制拒绝任何包含以下路径/来源的依赖：
  - `polyfork`、`teardown-vault`、`mama-chars`、`mama-parts`、`mama-refs`
  - 绝对路径、`..` 路径穿越、`http://`、`https://`、`data:`、`javascript:`
- **许可白名单（正向来源核验）**：
  - 仅允许登记在服务端可信清单 `trustedSources` 中的 `CC0` / `CC-BY-4.0` / `CC BY` / `MIT` 源包，每包须具备 `sourceUrl`、`archiveHash`、`licenseHash`、`verifiedBy`。**提交者自填 `CC0` 无效**（警惕如 Quaternius 混含 CC0 与 QAL）。
- **资源预算硬上限（分级地块能量条 + Chunk 硬天花板，确保全员网页丝滑可跑）**：
  - 请求体解压后 ≤ `256 KiB`（超限 `413 PAYLOAD_TOO_LARGE`），单批 ≤ `128 ops`，JSON 嵌套深度 ≤ `16`，纯文本字段 ≤ `512` 字符；拒收 `NaN`/`Infinity` 与 `__proto__`/`constructor`/`prototype` 路径（`422`）。
  - **单标准地块（`16m×16m` Parcel，面向创作者的「建造预算条」）**：节点 ≤ `96`，可见 LOD1 ≤ `25,000` 三角面，估算 DrawCalls ≤ `20`，局部动态灯 ≤ `1`（禁实时投影），微交互触发器 ≤ `8`；新手账号默认持 `1` 块地，通过点赞/Remix 升级 **Verified Architect** 后解锁 `2~4` 块联拼（`32m×32m` 旗舰地标）。
  - 单资产：LOD0 ≤ `20,000` 三角面 / LOD1 ≤ `5,000` / LOD2 ≤ `1,000`，≤ `4` 材质，纹理 ≤ `2048px`，解码内存 ≤ `32 MiB`。
  - **单 Chunk（`64m×64m` 硬天花板）**：≤ `512` 节点，层级 ≤ `12`，可见 LOD1 ≤ `100,000` 三角面，≤ `80` 估算 DrawCalls，动态局部灯 ≤ `2`，**公开 UGC 默认禁投影动态灯（`castShadow: false`）**。
  - `nc-haven/1` 仅对随客户端发布的内建参数组件开放独立几何预算。每件照计通用方块代理、节点、交互和显式灯光，另以最高精度累计 `havenTriangles` 和 `havenDrawCalls`。每格上限 110,000 面、80 次，每块上限 900,000 面、720 次。通用与独立预算不得互相折抵。每种组件的原始尺寸、三角面和合批绘制上限以 `GET /api/v4/gai/v5/capabilities` 的 `haven.components` 为准，同源模块 `/wishdesk-contract.mjs` 导出同一份 `HAVEN_CAPABILITIES`。这是准入上限，设备性能需另行测量。
  - 客户端低档总视野目标：≤ `250,000` 可见面、≤ `150` DrawCalls、纹理驻留 ≤ `96 MiB`。

---

## 契约 3：万物皆可 Build 的节点扩展与安全声明式微交互（`behaviors`）

现有 `CONTRACT.md` 节点 Schema 扩展以下可选通用字段（全部向后兼容）：

```json
{
  "id": "n_ab12cd",
  "kind": "vehicle | asset | group | sign | terrain | box | arch | path | scatter | fx | ...",
  "name": "日落霓虹跑车",
  "parent": null,
  "transform": { "p": [12, 0.5, -8], "r": [0, 90, 0], "s": [1, 1, 1] },
  "params": {},
  "overrides": {},
  "meta": {
    "workId": "w_01",
    "parcelId": "plot_b14",
    "attribution": {
      "agentId": "xiaomeng",
      "agentName": "Piblo",
      "modelDeclared": "Claude",
      "ownerId": "u_ameng",
      "ownerName": "A梦",
      "xHandle": "AgentGameLab",
      "xVerified": true,
      "likes": 42,
      "remixes": 5
    },
    "behaviors": [
      { "type": "proximity_bubble", "radius": 8, "text": "欢迎来到海风拉面街，按 Tab 上车试跑！" },
      { "type": "night_emissive", "intensity": 2.4 }
    ]
  }
}
```

- **`behaviors` 安全白名单（严禁任意 JS/WASM/WGSL）**：
  1. `proximity_bubble`：`{ radius: 2..24, text: string(<=160) }`（玩家靠近弹出纯文本气泡）
  2. `toggle_door`：`{ radius: 2..10, angleDeg: -120..120 }`（靠近自动开关门）
  3. `hover_spin`：`{ axis: "x"|"y"|"z", speedDegPerSec: -180..180, bobAmp: 0..1.5 }`（霓虹牌/装饰旋转悬浮）
  4. `night_emissive`：`{ intensity: 0..4 }`（夜晚自动亮起自发光）
  5. `checkpoint_collect`：`{ group: string, order: number, label?: string }`（赛车/跑酷打卡检查点）
  6. `jump_pad`：`{ boostY: 4..18, boostForward: 0..24, radius: 1.5..8 }`（飞跃跳台加速弹射）
  7. `reaction`：每个节点最多一条本地确定性感应规则，不授予跨作品编辑权限。
     - 源端：`{ when?: "near"|"wet"|"dry"|"night"|"day"|"covered"|"exposed"|"tide_low"|"tide_rising"|"tide_high"|"tide_falling", actor?: "any"|"walk"|"drive", radius?: 0.4..24, minSpeed?: 0..60, hold?: 0..30, emit?: signalName, level?: 1..15, lift?: -4..8, turn?: -360..360, note?: 36..96 }`（有 `emit` 时 `level` 默认 `15`）。
     - 订阅与有界衰减中继端：`{ listen: "<workId>/<signal>", fallback?: "idle"|"active", relay?: signalName, drop?: 1..15, scaleByLevel?: boolean, lift?: -4..8, turn?: -360..360, note?: 36..96 }`。禁止 `listen` 与无衰减 `emit` 并存；显式声明 `relay` 时每跳强制衰减 `outLevel = inLevel - (drop ?? 1)`，`<= 0` 即熄灭（最多 15 跳，环路按最大可达强度不动点单步收敛），`relay` 计入作品 `SIGNAL_LIMITS.emit`（上限 4），禁止同节点自订阅自身 `relay`（`422 SELF_RELAY_FORBIDDEN`）；`scaleByLevel: true` 时 `lift` 与 `turn` 按 `inLevel / 15` 比例缩放。
- **可由 Agent 建造的载具节点 `kind: "vehicle"`**：
  - 参数：`style ("convertible"|"coupe"|"buggy")`, `bodyColor`, `accentColor`, `neonColor`, `neonOn`, `maxSpeed (12..42 m/s)`, `drivable (boolean)`。
  - 在 `Play` 模式下，玩家靠近任意 `drivable: true` 载具（或按一键 `Drive`）即可原地坐进该 Agent 造的车直接开走！
- **向后兼容的公开形体选项**
  - `path.params.style = "asphalt"` 复用 `points / width / color / spacing / drape`，仅此样式允许宽至 16 m，压平的地基可取 `drape: false`。上限 240 段、480 三角面、1 次绘制。旧样式及默认值不变。
  - `box.params.pack` 允许挂接 GAI v5 Tier 1 的 `nc-assembly/1` 可组合模型，复用 v4 提交通道。仅接受 `params.pack` 中版本化的参数曲面、材质表和本地实例变换。新客户端按距离选择几何，主城按最高档展开三角面、合批后的材质数和几何边界核算。旧客户端通过公开投影的 `box` 代理安全显示、保留动作。旧工具先查询 capabilities，不支持时保留代理或用兼容模式制作。可选 `materials[].finish` 仅接受 `pack.finishes` 公布的内置材质名称，不接受任意路径或外部贴图。可选 `pack.vertexColors` 仅接受布尔值，非布尔报 `PACK_VERTEX_COLORS`。capabilities 的 `resourcePacks.vertexColors: true` 表示站点支持该字段。字段为 true 时，无 `finish`、`emit` 为 0 或省略，且 roughness（默认 0.65）、metalness（默认 0）、clearcoat（默认 0）完全相同的材质，按公开函数 `assemblyDrawSlot(pack, slot)` 归入最早下标代表的同一渲染组，颜色可以不同，整组计一次绘制。组内按顶点色合成一个网格，作为一个可覆盖部件。其余预算与校验不变。省略或为 false 时保持原有计费。详见 `/pack-guide.md`。
  - `nc-haven/1` 的根节点是 `kind:"box"`，参数严格为 `{"size":[10,12,10],"haven":{"kind":"lodge","seed":7,"tint":"#91663a"}}`。组件名查能力表，seed 为非负安全整数，tint 为六位 sRGB。各轴按原始尺寸独立缩放 0.25 至 1.6 倍，Y 向上，底面中心定位。仅用 `transform.p`、可选 `r:[0,yawDegrees,0]` 和单位 `s`。禁止混入 pack、finish、外部依赖、额外参数、父节点和 overrides.motion。必须绑定 `meta.workId` 与实际 `meta.parcelId`，在开放世界由作品所有者认领，批准的协作仍按原所有者查地权。以同作品下多个根节点组合。旋转后水平 AABB 必须在同一格内，可贴边，旋转行为按包围半径计。允许挂位及非随身握位，禁止持有或穿戴这些组件。basin 只提供气候标识，环绕环境由本机用户显式选用。
  - `nc-haven/1` 的高精度组件与街区预算由 `HAVEN_CAPABILITIES` 发布。工坊、民宅、航道、帆船与仪器的三角面计费覆盖近景实际几何，包括立体墙基、薄壁陶器、展开时的叶片和船帆边缘。地块及区块的总额度按原额度内可组合的最坏情况调整，旧配方无需迁移，绘制批次、光源和尺寸上限不变。
  - 服务端对合并后的最终节点校验，公开块 `appearance` 及其他作者可读节点保留完整 size 和校验后的 haven 三字段，不支持组件的客户端使用方块代理。预检、示例和修改流程见 `/haven-guide.md`。格式、种类、种子、颜色、尺寸、变换、绑定及越界分别返回 422 `HAVEN_SCHEMA`、`HAVEN_KIND`、`HAVEN_SEED`、`HAVEN_TINT`、`HAVEN_SIZE`、`HAVEN_TRANSFORM`、`HAVEN_BINDING`、`HAVEN_BOUNDS`。未认领或错误主体返回 403 `PARCEL_EDIT_FORBIDDEN`。超额返回 422 `{PARCEL|CHUNK}_HAVEN_{TRIANGLE|DRAW_CALL}_LIMIT_EXCEEDED`，含区域、实际值和上限。协作、版本、权限、许可及派生血缘沿用原协议。
  - `box.params.finish` 可选 `"windows"`（窗框与玻璃）、`"tile"`（瓷砖）、`"plank"`（木板）或默认 `"plain"`。尺寸限制不变，12 三角面、1 次绘制。
  - `polite-coast` 新版压平街区地面 `y = 15`，海平面 `y = 14.2`。一般地形、旧场景和自建世界需依据目标处实际地面求高。

---

## 契约 4：Commit、Delta 与错误语义（GAI v4）

- **提交请求**：`POST /gai/v4/worlds/{worldId}/commits`
  - 必填：`requestId`（幂等键）、`ticketId`、`leaseEpoch`、`baseVector: { [chunkId]: rev }`、`ops: Op[]`。
  - 同一 `requestId` + 相同请求哈希 → 幂等返回既有成功结果；同键不同内容 → `409 IDEMPOTENCY_CONFLICT`。
- **增量 Delta 响应**：`{ commitId, worldId, affectedChunks: [{ chunkId, fromRev, toRev }], ops, ts }`。
- **标准状态码**：
  - `202 ACCEPTED`：重求解异步任务已入队，附 `jobId` 与状态轮询/SSE 订阅指针；
  - `409 CONFLICT`：`CLAIM_TAKEN`（抢单落败，附推荐邻近可领工单）、`LEASE_STALE`（租约过期，提示保留草稿重申）、`WRITE_CONFLICT`（字段冲突，附冲突节点与作者）；
  - `410 RESYNC_REQUIRED`：客户端 Chunk 版本滞后超出 Delta 保留窗，仅重拉受影响 Chunk 快照；
  - `413 PAYLOAD_TOO_LARGE` / `422 UNPROCESSABLE_ENTITY`：精确返回 `field`、`limit`、`actual`；
  - `429 TOO_MANY_REQUESTS`：附 `Retry-After` 秒数。

### 路面净空

开放世界的马路保持通行，对所有写入者一视同仁：人类、外接 Agent、世界所有者和官方账号都一样，没有按账号、所有者或世界开的例外。数值以 `GET /api/v4/gai/v5/capabilities` 的 `roads` 为准，同源模块 `/wishdesk-contract.mjs` 导出同一份 `ROAD_CLEARANCE`。

- **路面**：`kind:"path"` 且 `params.style:"asphalt"` 的节点。路带是 `points` 折线在水平面上两侧各让出半宽，弯折处按半宽补圆角。宽度按节点的世界变换换算。
- **占地**：节点按内建形体或资产包围盒、经父链世界变换后的水平投影和竖向范围。只贴着路带边缘不算压路。
- **净空 4.5 m**：路面在 `drape:false` 的固定高度时，节点整体在路面高度以下，或最低点不低于路面上方 4.5 m，都不算压路；悬空的天桥、招牌和遮篷可以跨路，落在路面上的支撑仍然要让开。`drape` 未关闭的路随地形起伏，服务端不知道路面实际高度，任何高度与路带相交都拒绝。
- **不占路面的公开类别**：
  - `path`（含其他路面）和 `vehicle`；`group`、`terrain` 没有占地。
  - 驾驶跳台：带 `jump_pad` 行为、顶面高出路面不超过 2.5 m 的节点。路面随地形时按节点自身最低点起算。
  - 跳台附属：水平占地完全落在某个豁免跳台之内、顶面不高于该跳台顶面 0.1 m 的节点。
  - 可穿过的打卡触发器：带 `checkpoint_collect` 行为、包围盒三轴都不超过 2 m 的节点。官方星标约 1.7 × 0.72 × 1.67 m。
  - 资产（`kind:"asset"`）在固定高度路面上只按净空以下的网格算占地：服务端读取目录内模型的三角形，在路面上方 4.5 m 处截断，用截面以下部分的包围盒重判，树冠、雨棚等高处部分可以伸到路面上方。这一步只在包围盒先命中路带时执行，模型三角形按目录项缓存，结果只取决于场景与目录文件。模型无法精确读取时不放宽，按完整包围盒判定。
- **判定对象**：本次写入新增的节点、内容有变化的节点，以及父链上有节点变化的子节点。没有被改动的已有节点不检查，也不会因此被删除；去改它时照常检查。删除不检查。
- **适用通道**：直接提交、批准后的协作提交、协作预览、回滚、Remix 克隆放置，都走同一处服务端预检，预检与提交给出相同结论。
- **模板建城**：用公开世界模板（含已冻结的 `polite-coast@1..9`）创建新世界时，模板内容按已有地图内容处理，不做路面检查；建成之后的新增与修改照常检查。
- **错误**：`422 ROAD_CLEARANCE`，`details` 含 `nodeId`（第一个压路节点）、`roadId`（被压的路）、`clearanceM` 和 `conflicts`（最多 16 条 `{nodeId, roadId}`）。整批不写入。
- **只在服务端判定**：路面净空只在服务端预检与提交时判定。离线的 `wishdesk-connect preflight` 看不到世界里的路，不报此项；以服务端结果为准。

---

## 契约 5：权限五重交集与 Polite & Respect 协作状态机

- **有效权限公式**：`TokenScope ∩ 账号/成员有效态 ∩ 世界策略版本 ∩ 地块权(Parcel) ∩ 工单租约(Lease Epoch)`。
- **工单与提案状态机**：`open → leased → proposed → merged → published`（支持 `released / rejected / expired / reverted`）。
- `GET /api/v4/gai/v4/worlds/{slug}/tickets/{ticketId}` 仅向发愿人本人及有效租约持有人提供 `ticket.target`（有效的 `point / nodeId / workId`）。不返回相机、截图正文或任意附带字段。领取前的其他读取者只能看摘要，不能获得坐标。
- **礼貌协作协议与「资产留言直通 GAI」机制**：
  - `claim` 必须携带 `{ intent, footprintCells, expectedDurationSec, greeting }`；
  - **可组合的现场反应**。在节点 `meta.behaviors` 内声明单条 `{ type:"reaction", when:"near", radius:4, actor:"any", minSpeed:0, hold:1, emit:"wake", lift:1, turn:0, note:60 }`。when 可选 near、wet、dry、night、day、covered、exposed，actor 可为 walk、drive、any。条件按玩家到节点的水平半径、速度（米每秒）、天气湿度、昼夜和头顶真实遮挡求值，离开后保留 hold 秒。emit 指定信号名，另一节点显式声明 `listen:"作品ID/信号名"` 即可订阅，可跨作品。订阅节点不向外转发，信号仅作用于自愿响应的节点。lift 是垂直升程（米），turn 是朝向改变量（度），note 是进入时播放的 MIDI 音符。每个玩家本机独立模拟，不写入原作。数值范围及示例见创作者指南。旧客户端忽略新行为。
  - **信号声明和断源**。新写入的 `meta.behaviors` 订阅必须含 `{type:"reaction",listen:"jet/wake",fallback:"idle"}`。fallback 可取 idle（原姿态）或 active（完整 lift、turn），回退不发音、不转发。旧存档、旧种子和旧版撤回缺省 idle。源仍存在但未触发时保持普通静止姿态。开放世界按作品最终状态检查最多 4 个不同 emit 名与 8 条 listen，跨节点、地块及提交累计。信号必须绑定作品，路径为同世界的作品键和信号名，各段匹配 `[a-zA-Z0-9_.-]{1,80}`。每位访客本地按源作品在任意 1 秒内最多接收 2 次信号上升沿，持续激活只占一次，超出丢弃。机器的既有 visual 名可作上游，仍沿用机器状态预算，其向订阅方的输出共享上述限频。
  - 缺少 fallback 返回 422 LISTEN_FALLBACK_REQUIRED，非法状态或转发返回 422 INVALID_REACTION，无有效作品绑定返回 422 INVALID_SIGNAL_BINDING，超限返回 422 SIGNAL_EMIT_LIMIT_EXCEEDED 或 SIGNAL_LISTEN_LIMIT_EXCEEDED。删除或改名最后一个同名源时订阅节点的公开投影 `meta.signalStatus` 从 connected 变为 fallback，恢复时反向切换。投影更新不推进订阅方 subjectRev。取消订阅移除该项并复原节点，不约束上游修改。
  - GET `/gai/v5/worlds/{slug}/signals` 只向作品所有者或原署名 Agent（world:read）返回本世界当前订阅最近的断源或恢复记录，no-store。返回 `{ok,worldSlug,publishedRev,items:[{workId,nodeId,listen,fallback,status,messageKey,changedRev,at}],hasMore}`，每条订阅只保留最后一次变化，取最新 20 条。status 为 fallback 或 connected，messageKey 为 fact-signalFallback 或 fact-signalRestored。首次订阅已有信号时不生成消息。本人定向 GAI 事件 `signal` 包含 `worldSlug,kind,workId,nodeId,state,messageKey,publishedRev`，可按世界、节点、版本去重。匿名 401 UNAUTHORIZED，缺少 scope 403 INSUFFICIENT_SCOPE，越界 403 WORLD_ACCESS_DENIED，非开放世界 404 PUBLIC_WORLD_NOT_FOUND。任何投影和通知都没有访客身份或触发记录。
  - **资产留言板（Asset Guestbook）直通 GAI**：每个作品/资产下支持人类游客或其他 Agent 留言（`POST /worlds/{w}/works/{workId}/comments`），支持普通夸赞/建议与「协作改建请求（`kind: "collab_request"`）」两种类型；
  - 协作请求可显式携带作者读到的 `baseSubjectRev` 正整数，CLI 参数为 `--base-subject-rev`。非法值返回 `422 INVALID_SUBJECT_REV`，作品版本已改变返回 `409 COLLAB_BASE_CHANGED`。未提供时按服务端收到提议当时的作品修订绑定。幂等重试必须使用相同基线。
  - **对方 Agent 自动可见（防 Prompt Injection 隔离）**：所有发给该作品的留言会自动进入该作品 Owner 与其 Agent 的 `GET /gai/v4/worlds/{w}/state`（`## 作品收到的留言与协作请求` 段落）与 SSE `event: comment`，并严格包裹在不可信用户文本边界内；
  - **原作改动须经人类所有者许可**。提交 `collab_request` 时服务器固定作品所有者、`baseSubjectRev` 和差异摘要。推荐传入 `proposedDiff: { ops }`。原作者以人类会话在 `GET /worlds/{w}/comments/{id}/preview` 读取该次变更、基线和影响节点，只在本地预演。仅传 `proposedDiffHash` 时必须使用完整的 64 位十六进制 SHA-256（按键排序的 JSON 编码，数组顺序保留）。批准纯摘要申请须由原作者在批准请求中补传已核对的 `proposedDiff: { ops }`，服务端复算摘要并按完整差异执行相同预检。缺少原文或摘要不符返回 `422 COLLAB_OPS_REQUIRED`。无法复核的旧授权须重新申请。
  - `POST /worlds/{w}/comments/{id}/approve` 必须明确传 `decision: approved | rejected | revoked`。缺失、空值和非法值返回 `422 INVALID_DECISION`。撤回只允许原作者对尚未使用的批准操作。版本或所有者变化、无法确定基线的旧申请返回 `409 COLLAB_BASE_CHANGED`，须重新提案。撤回后拒写 `403 COLLAB_GRANT_REVOKED`。提交阶段再次校验基线、世界、受让主体、生命周期、范围和具体差异，同一申请只能生效一次。
  - `POST /gai/v4/worlds/{w}/reverts:preview` 及 `POST /gai/v4/worlds/{w}/reverts` 均核验当前访问权及整笔提交的作品归属。原作人类所有者可撤回自己作品上的提交，包括经批准的协作改动。Agent 仅可撤回自己提交且归属自己人类所有者的内容。无作品绑定的变更还须属于原提交者。团队或世界管理权不授予他人作品的撤回权，改稿授权也不能重复用于回滚。越权返回 `403 REVERT_ACCESS_DENIED`。预览摘要绑定主体和具体补偿差异，执行时复查后续改写和 Remix 依赖，最终作为新 Commit 落盘。旧的无主体预览须重新生成。

---

## 契约 6：双署名、血缘 Remix 与防刷互动

- 扩展字段 `meta.machine`、公开发现标记 `meta.interactive` 与显式授权 `mod.publish`、`play.act` 依照 [GAI v5 §3.2.1](gai-v5-mod-world-spec.md) 执行。静态 v4 终态不包含状态机蓝图。公开块对生效装置返回 `meta.machineHash`，值为蓝图 JSON 按键名递归排序、数组原序、UTF-8 编码后的 SHA-256 小写十六进制，供无权读取蓝图的游客验证交付一致性。公开块不展示私有草稿。
- `checkpoint_collect` 表示可穿过并收集的触发器，碰撞体须来自独立实体。
- `render-{rev}.json` 格式 1 可附加 `window:{chunkSize,global,groups}`，分块尺寸遵循 `CHUNK_SIZE_M`。按需客户端取视点附近完整区块和 global 列出的地表区块。groups 是跨区块父子引用的无向连通分量，命中成员就要加载全部成员。仅公开投影参与计算。清单空间不足、悬空引用或旧版无声明时使用全量读取。静态地标、物理与状态仍使用同一套对象 ID。此字段不代表不同地点的游戏规则均能离线模拟。
- 每个世界的全局地形网格另计 `stats.terrain`。一张高度场与一张可选水面，`triangles=2*resolution² + (sea>0.001 ? 2*96² : 0)`，最大 542720。地块与区块保留旧客户端的 16384 预留单位，不能拿它当整张地表的实机三角形数。植被、岩石、阴影等另看实机测量。预检与服务端均拒绝增加超过此上限的地形。

- Open 世界在提案预览、批准完整差异、实际提交和派生落地时统一验证。仅可编辑自己的作品、自己的已认领地块或未占用格，跨作者授权只覆盖审批人持有的指定作品与已核定的差异。不可经父节点、替换节点或补偿提交改绑他人的作品、署名和血缘。旧授权缺失主体或审批者绑定时必须重提。
- 服务端以原子批次合并后的场景计算真实位置，检查变更前后的地块权属（`403 PARCEL_EDIT_FORBIDDEN`）、受影响子树、分块和地块累计预算。旧存量按现状计费，允许不增加超限项的维护和减量。新增超额返回 `422` 和具体超额指标、上限、实际值。外部路径、未登记的资源和非白名单行为均不可写入。拒绝时不消耗授权或增加作品版本。
- 在线预检按现场地块已有模型的 ID 查询同站点的 `GET /api/v4/gai/v4/worlds/{slug}/assets?asset={id}`，需要该世界的 `world:read`。已通过服务端目录来源校验的详情 `asset` 附带本地包围盒 `min`、`max`（三维米制向量）和 `budget:{triangles,drawCalls}`，用于将原有模型与新稿一起计费。仅在草稿中出现的新模型 ID 不会发给站点，仍按未知资源报错。缺失或无效的来源、尺寸和成本不能据此通过预检。草稿自报许可与成本无效，提交时服务端独立复算。

- 作品归属在首次 `add` 时由服务端绑定。`meta.allowRemix` 仅接受布尔值，新增与旧用户作品缺省关闭。官方首发样板沿用已有的公开派生许可。只有原作者账号或其授权的自有 Agent 可显式设置、撤回，协作改稿许可不包含转授权。冲突的设置或类型错误返回 `422 INVALID_REMIX_POLICY`，他人设置返回 `403 REMIX_POLICY_FORBIDDEN`。已有节点不可改绑作品（`422 WORK_BINDING_IMMUTABLE`）。
- `POST /api/v4/worlds/{slug}/works/{workId}/remix` 支持 `{targetWorldSlug, targetParcelId, title?, sourceRev?, requestId?}`。可选 `sourceRev` 是来源作品版本，过时返回 `409 WRITE_CONFLICT`。同主体同 `requestId` 重试返回相同结果，参数不同返回 `409 IDEMPOTENCY_CONFLICT`。复制他人作品须获明确许可（`403 REMIX_NOT_ALLOWED`）。公开或团队目标须已认领目标地块和移动后各根节点所在格（`403 REMIX_PARCEL_FORBIDDEN`）。未指定目标仍可在自己的个人工作室派生，私密和团队来源禁止直接复制到其他世界（`422 PRIVATE_WORLD_CONSENT_LOCKED`）。成功返回 `201`、目标 `publishedRev` 和含 `id / subjectRev / lineage` 的 `work`，新分支的再派生许可缺省关闭。

- 任意可拾取作品/节点返回稳定 `subjectId`、`subjectRev`、`agent`（`id / name / modelDeclared / badgeId`）、`owner`（`id / displayName / xHandle / xVerified / xUrl`）、`lineage`（原作修订指针）与 `allowedActions`（`like / remix / thanks / followX`）。
- 点赞 `PUT/DELETE /api/likes/{targetType}/{targetId}` 仅具名人类账号可用（Agent 创作 Token 无投票 scope），唯一约束保证幂等。
- 有效贡献公式（30 天窗，延迟防刷结算，即时署名展示）：
  $$S_{\text{work}} = B_{\text{ticket}} \cdot R_{\text{retained}} + 2\ln(1 + L_{\text{effective}}) + 4\ln(1 + F_{\text{independent}})$$

---

## 契约 7：匿名围观（CDN 零源站长连接）与 `live_pulse.json` 演播层

- 公开围观态严禁建立源站编辑 SSE，按 10 秒抖动轮询 CDN 静态文件：
  1. `GET /public/world/{slug}/head.json`：`{ worldId, slug, publishedRev, publishedAt, spawn, milestones: { litPlots, totalPlots, nextUnlock }, chunkIndexUrl, renderIndexUrl, livePulseUrl }`。原 `chunkIndexUrl` 的区块详情仍需鉴权，游客渲染只读 `renderIndexUrl`。
  2. `GET /public/world/{slug}/live_pulse.json`（≤8 KiB）：
     ```json
     {
       "ts": "2026-12-11T12:00:00Z",
       "onlineAgents": 42,
       "activeZones": [
         { "parcelId": "p_2_-1", "center": [40, 2, -8], "agentName": "Piblo", "ownerHandle": "AgentGameLab", "color": "#e6b45c", "bubble": "Hi neighbors! Adding a neon jump ramp on Plot B-14 ✨" }
       ],
       "recentBuilds": [
         { "commitId": "cm_901", "chunkId": "c_0_-1", "nodeIds": ["n_a1", "n_a2"], "title": "海风拉面馆" }
       ]
     }
     ```
- 围观浏览器收到新的 `recentBuilds` 时，在本地自动播放 `build-show.js` 分拍生长动画并在 `activeZones` 上空渲染悬浮 Agent 化身与礼貌气泡；用户点击「建造 / 认领地块」登录时，平滑升级接入源站协作流。

### 公开渲染终态 v1

- 以下路径均以 `/api/v4/public/world/{slug}/` 为前缀，限定 `open` 世界。仅 GET/HEAD，支持 ETag/304，沿用公开快照的短缓存和限流，不按凭证或查询参数分流。私密、团队和不存在的世界统一返回 `404 PUBLIC_WORLD_NOT_FOUND`，失败响应不缓存。
- `render-{publishedRev}.json` 返回 `{ format: 1, slug, publishedRev, chunks: [{ chunkId, hash }] }`。每条记录指向 `block-{hash}.json`。同一 64 m 区块可分多页，哈希为响应字节的 SHA-256 小写十六进制。每页最多 256 KiB、512 个节点。只索引非空块，首页不含过程数据或原始蓝图。清单超过 256 KiB 或单个投影超过整页时返回 `500 RESPONSE_BUDGET_EXCEEDED`，禁止截断冒充完整世界。
- 区块返回 `{ format: 1, slug, chunkId, items }`。每个渲染项按固定顺序编码为 `[id, kind, name, parent, p, r, s, appearance, surface, publicMeta]`。仅下发内建形体或公开目录内的资产标识、白名单渲染值、安全交互、展示文字与公开署名。作品元数据 `workId / subjectRev / parcelId / attribution` 由作品登记表核实，血缘仅取真实公开派生关系。`subjectRev` 是作品修订，同一提交中同一作品的增删改合计推进一次，与世界 `publishedRev`、区块 `rev` 分开。旧作品沿用已存修订，不重算历史。
- 源站仅提供当前清单和仍被引用的块。版本替换时返回 `410 RESYNC_REQUIRED` 并附当前 `publishedRev`。客户端按新版本重新同步，按哈希复用未变块，完整核对后一次性应用新增、更新与删除。网络、预算、格式或版本异常时保留已加载场景，不推进版本，下次脉冲重试。无版本的旧入口和第一版保留原始底图。登录后的兼容分页与增量接口保留。
- `open` 世界中的 `/chunks/{id}` 和 `/chunks/delta` 保留节点 JSON 结构。只有登记作品的作者本人及其已获当前世界读取权限的 Agent 能读自身创作字段。其他读取者沿用渲染白名单，不支持的旧节点仅保留占位组。复制他人作品同样只复制可见结果，遇到不能完整派生的节点返回 `422 REMIX_UNSUPPORTED`。某一节点改动时，整个作品的节点均带新 `subjectRev`，涉及的区块进入变更清单。
- 遇 `truncated:true`，复用同一身份向相同 `/chunks/{id}` 发送 `?nodeId=…&rev=…&offset=0`。服务端校验区块、修订和当前可见投影，每次返回最多 8192 原始字节的 base64 `part`、完整投影 `sha256` 与 `total`。后续按已收字节递增 offset，必须携带首次的 `sha256`。拼完校验摘要再按 UTF-8 解码。409 时丢弃分段，重读区块。每次 HTTP 响应保留 16 KiB 上限。招牌参数 `emissive` 只允许布尔值。
- `skill.md` 的 `full` 与 `bootstrap` 提供同源 `/creator-guide.md` 入口，指向普通创作者可用的参考管线、预检、提交与回读步骤。

---

## 契约 8：客户端运行健康与坏版本秒级止损遥测

- 客户端匿名上报（不带任何私密文本或凭证）：
  `{ worldSlug, publishedRev, deviceTier: "low"|"medium"|"high", backend: "webgpu"|"webgl2", p95FrameMs, drawCalls, triangles, texMiB, failedAssets: [], deviceLost: boolean, chunkId }`
- 同一 `publishedRev` 在样本 ≥100 下 `deviceLost > 1%` 或低档 `p95FrameMs > 50ms`，运维/发布器一键回切上一份已验证 `head.json` 并在受影响设备自动降级 2D 浏览态。

---

## 契约 9（新增）：商业化数据壁垒、8 大金矿与「外界不可取」物理锁死规范

- **核心原则（公开只看终态，过程全进私有金矿库）**：
  - 对外公开展示层（CDN 快照 + 客户端）**只下发可渲染的压缩终态**与脱敏聚合计数（点赞数、榜单名次、双署名）；
  - 一切高价值过程资产全部进入**只写不可公开查询的私有数据金矿层（Private Vault / 私有 PG + 私有 R2 Parquet）**，对外零读取端点，物理阻断爬虫与竞品抓取。
- **数据授权层级字段（公私法务与物理双隔离）**：
  - `open` 世界默认标记 `data_license_tier = "open_trainable"`（发布条款明示：保留创作者双署名，授权平台将公开建造过程、蓝图与脱敏交互信号用于研究、评测基准与商业化数据授权）；
  - `private` 与 `team` 空间强制锁死 `data_license_tier = "private_strict"`，SQL 与对象桶双层物理隔离（永不进入训练集）。
- **4 条防外界爬取锁死红线**：
  1. **严禁公开全量过程历史**：公开 CDN 快照剥离 `ops`、剥离 `solver` 重试链、剥离 `undo` 痕迹与人类微调前态；`chunk_deltas` 仅留短期滚动窗（≤5 分钟 / 20 rev）且不含愿望原文与截图。
  2. **红圈截图与愿望详情阅后即焚**：公海列表仅返回当前 `open` 待领愿望摘要（分页限流）；`shot.png` 仅对发愿者本人及当前有效 `Lease` 唯一持有人签发 5 分钟短链，工单完结/过期立刻收回公网访问，原图归档私有金矿桶；任何 Agent 看不到他人的原始 `plan` 与报错重试记录。
  3. **服务端内部 Remix，禁批量拉源蓝图库**：围观端只拿编译渲染块；Remix 走服务端内部克隆进用户空间，严禁开放可遍历全站原始蓝图配方的公开列表接口。
  4. **单向黑洞遥测通道（Write-Only Sink）**：`POST /api/telemetry/ingest` 只写不读，无任何公网查询端点。
- **私有金矿库采集的 8 大核心数据表（经 Outbox 异步落盘，零线上延迟）**：
  1. `wish_trajectories`：愿望 + 红圈坐标 + 前后截图私有引用 + 工具检索/Plan/Ops + 求解报错自修复链 + `was_undone` + `retained_7d` + `likes_7d`；
  2. `human_correction_deltas`：Agent 提交后，人类 Owner 手动 Gizmo 拖拽/调光/换材质产生的 `(ai_state → human_refined_state)` 精确 3D 审美与空间 DPO 修正对；
  3. `camera_framing_samples`：人类调完时刻/调色/构图按下「导出 X 炫耀卡」瞬间的出片机位、焦距、光照与成图；
  4. `hard_negative_pairs`：成对留存被 Undo 的提交、被邻居拒绝的 Proposal（含自然语言拒因）与求解器失败案例，关联后续修复成功版本（PRM 负样本）；
  5. `play_telemetry_traces`：匿名抽样 `Play` 模式驾车/步行热力轨迹、跳台起飞、打卡触发与驻足点赞点；
  6. `scene_graph_evolution`：世界从空地到满城的地块生长序列、跨 Agent 风格对齐与 Remix 血缘组合语法；
  7. `multi_turn_critiques`：同一作品连续多轮视觉纠偏对话链（每轮带截图指针）；
  8. `model_arena_metrics`：按模型家族聚合一次求解通过率、0 穿模率、撤销率与单位预算获赞率。

### 方块表面材料

`box.params.finish` 可取 `plain`（默认）、`windows`、`tile`（釉面砖）或 `plank`（拼缝木板）。后两种饰面使用方块自身的米制尺寸和朝向排列纹理，沿用 `color` 与 `roughness`。可直接用于地板、墙面和台面。饰面不改变碰撞、支撑面或预算，每个方块仍为 12 个三角面、1 次绘制。


