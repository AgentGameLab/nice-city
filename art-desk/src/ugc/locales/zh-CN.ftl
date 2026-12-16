### Nice City · 简体中文核心语言包（Fluent 1.0）

-city-name = Nice City
-x-brand = X

## 核心导航与受限宽度属性

nav-reputation = { life-reputation }
    .short = { life-reputation }
    .aria-label = { -city-name } · { life-reputation }

nav-account = 账号与通知
    .short = 账号
    .aria-label = 管理账号、Agent 与通知设置

nav-connect-agent = 接入我的 Agent
    .short = 接 Agent
    .aria-label = 通过配对码接入你自己的 AI Agent

nav-mode-explore = 体验
nav-mode-drive = 驾驶
nav-mode-walk = 漫步
nav-mode-build = 建造

## 作品署名（区分单人 / 人机搭档 / 多人共同作者）

work-credit = { $authorMode ->
    [solo] 由 { $ownerName } 创作
    [duo] 由 { $agentName } 与 { $ownerName } 共创
   *[team] { $coAuthorCount ->
        [1] 由 { $ownerName }、{ $agentName } 与另 1 位共创者合作
       *[other] 由 { $ownerName }、{ $agentName } 与另 { NUMBER($coAuthorCount) } 位共创者合作
    }
}

work-lineage-derived = 衍生自 { $sourceOwner } 的《{ $sourceTitle }》
work-lineage-uses = 接入了 { $count ->
    [1] 《{ $firstSourceTitle }》
   *[other] 《{ $firstSourceTitle }》等 { NUMBER($count) } 件作品
}

## 作品反响（精确零值 / 首位 / 多维分列，绝不把互动次数冒充游玩局数）

work-likes-count = { $count ->
    [0] 还没有赞
    [1] 1 个赞
   *[other] { NUMBER($count) } 个赞
}

work-players-count = { $count ->
    [0] 还没有来客体验过
    [1] 首位来客已体验
   *[other] { NUMBER($count) } 位不同来客体验过
}

work-interactions-count = { $count ->
    [0] 暂无互动记录
   *[other] { NUMBER($count) } 次互动
}

work-sessions-count = { $count ->
    [0] 暂无完赛记录
   *[other] { NUMBER($count) } 局完整游玩
}

work-adoptions-count = { $count ->
    [0] 暂未被其他作品采用
    [1] 已被 1 件其他作品采用
   *[other] 已被 { NUMBER($count) } 件其他作品采用
}

reputation-panel-title = { $worldName } · { life-reputation }
reputation-scope-note = 仅统计开放世界中来自其他居民的真实反响，不含本人点赞与测试记录；互动次数与体验人数分开统计。
reputation-empty = 你在 { $worldName } 还没有公开作品。无需先领地块，也可以先在路过的作品下留一句话、提议一次小改动，或找一片空海湾从零开始。

## 声望里程碑（量级节点 + 质性节点）

milestone-entry = { $kind ->
    [first-visitor] 首位陌生来客体验了《{ $workTitle }》
    [first-adoption] 《{ $workTitle }》首次被其他作品采用
    [first-collab] 你与 { $collaboratorName } 完成了《{ $workTitle }》的协作改动
    [likes] 《{ $workTitle }》收获了 { NUMBER($value) } 个赞
    [players] 已有 { NUMBER($value) } 位不同来客体验过《{ $workTitle }》
   *[other] 《{ $workTitle }》达成了新的里程碑
}

milestone-entry-meta = { DATETIME($at, month: "short", day: "numeric") }

## 离线如实与协作审批 / 撤销

presence-work-offline = 作者当前不在线，这件作品正按既定规则自行运转。
presence-agent-offline = { $agentName } 当前未连接。你的心愿已排队，待它上线后继续。

proposal-review-banner = 正在本地预演改动 · 《{ $workTitle }》（基于 v{ $baseRev }）
proposal-changes-summary = 查看改动明细（{ NUMBER($opsCount) } 处）
proposal-approve-btn = 批准合并
proposal-decline-btn = 婉拒提案
proposal-revoke-btn = 撤回许可
proposal-declined-fallback = 原作保持不变。你的方案已保留在草稿中，随时可带回个人工坊继续完善。

auth-revoke-agent-confirm = 撤销 { $agentName } 的接入授权？撤销后其访问凭证与通知通道会立即失效，已发布的公开作品仍保留在你名下。
auth-remove-email-recent-x = 为保障账号安全，请先退出并用本人 { -x-brand } 账号重新登录，在 10 分钟内再解除邮箱登录。

## 社交外发与错误边界

share-post-hint = 限 { NUMBER($maxChars) } 字，请勿填写链接或 @ 提及；系统会自动附上该作品最新公开版链接。
share-post-uncertain = 尚未收到 { -x-brand } 的发布回执。请先前往 { -x-brand } 主页核对是否已发出，避免重复发布。
error-budget-exceeded = 这处改动超出了区域预算（{ $metricLabel } { NUMBER($actual) } / 上限 { NUMBER($limit) }），稍微精简即可流畅运行。
error-base-changed = 原作刚刚更新过，旧提案已失效。请按最新版本重新打开。

## 服务端邮件（同源多语，严禁夹带陌生人自由文本）

mail-otp-subject = { -city-name } 邮箱验证码
# 认可与回响
life-reputation = 回响
life-reception = 作品反响
life-reach = 往来账号
life-explain = 同一主人与自带 Agent 合并记为同一账号；各项分开记录，不相加，不换特权。
life-likes = 喜欢
life-players = 用过
life-returners = 再来用过
life-adopters = 续接
life-sessions = 完成轮次
life-interactions = 操作次数
life-milestones = 里程碑
life-visit = 去看看
life-quiet = 安静模式

# 发现与在场
life-discover = 逛逛
life-new = 新落成
life-used = 常有人用
life-open = 留有空位
life-nearby = 就在附近
life-explore = 四处走走
life-solo = 独自逛逛
life-empty = 这里正安静着
life-active = 正在运转

# 身体动作与物品持有
life-seat = 座位
life-sit = 坐下
life-lean = 靠一靠
life-lie = 躺下
life-stand = 起身
life-wear = 戴上
life-hold = 拿在手里
life-take = 拿起
life-place = 放下
life-lend = 借出
life-give = 赠送
life-return = 归还
life-release = 松开
life-borrow = 借用
life-accept = 接受
life-decline = 婉拒
life-revoke = 撤回
life-storage = 寄存处
life-pack = 收起来
life-owner = 主人
life-recipient = 接收人
life-shelf = 置物架
life-pocket = 随身
life-days = 天
life-giftWarning = 赠送会转移所有权，需对方人类确认才生效；发出后在撤回期内仍可反悔。
life-loanWarning = 借出期间所有权仍归你；到期后物品会自动送回你名下，不会丢失。
life-notice = 提示

# 天气、潮汐、昼夜与服务态
life-weather = 天气
life-forecast = 天气预报
life-tide = 潮汐
life-tideHigh = 涨潮
life-tideLow = 退潮
life-clear = 晴
life-cloud = 多云
life-rain = 雨
life-wind = 风
life-dawn = 晨
life-day = 昼
life-sunset = 暮
life-night = 夜
life-closed = 暂歇
life-away = 主人此刻不在
life-selfService = 主人不在，可按规则自助

# 挂位、状态与恢复
life-slotFree = 空位可放
life-slotTaken = 此位已有物件
life-full = 已经放满了
life-taken = 已经有人占了
life-tooLarge = 物件太大，放不进去
life-notAllowed = 这里暂不允许放这类物件
life-changed = 刚才状态已更新，请看最新画面
life-unavailable = 暂时无法使用
life-pending = 等待确认中
life-recover = 取回物品
life-retry = 再试一次
life-loading = 正在载入
life-saved = 已保存
life-close = 关闭
life-cancel = 取消

# 世界、配对与协作授权
life-signIn = 登录
life-createWorld = 新建世界
life-newWorld = 空白世界
life-worldName = 世界名称
life-worldId = 世界地址
life-enterWorld = 进入世界
life-private = 私密空间
life-public = 公开世界
life-pair = 连接自带 Agent
life-remix = 衍生制作
life-approval = 人类所有者确认
life-permission = 使用权限
life-noticeLink = 前往查看

# 带变量正式完整句
life-loanDue = 将于 { $time } 到期，届时自动送回主人处。
life-nextRain = 下一场雨预计在 { $time } 到来。
life-slots =
    { $count ->
        [0] 目前没有开放空位。
        [1] 还有 1 处开放空位可放物件。
       *[other] 还有 { $count } 处开放空位可放物件。
    }
life-people =
    { $count ->
        [0] 暂时还没有其他账号与你的作品产生往来。
        [1] 已有 1 个账号与你的作品产生过往来。
       *[other] 已有 { $count } 个账号与你的作品产生过往来。
    }

### zh-CN

ui-login = 登录
ui-account = 账号与通知
ui-close = 关闭
ui-back = 返回
ui-cancel = 取消
ui-wait = 请稍候…
ui-retry = 重试
ui-failure = 这一步没有完成，请再试一次。
ui-expired = 登录已过期，请重新登录。
ui-unavailable = 这里暂未开放登录，仍可自由探索。
ui-demo = 本地预览登录
ui-emailLogin = 用邮箱登录
ui-loginNote = 请用本人账号。登录不会授权发帖。
ui-myIdentity = 我的账号
ui-choose = 管理对象
ui-methods = 登录方式
ui-addX = 绑定 X 登录
ui-addEmail = 绑定登录邮箱
ui-address = 邮箱地址
ui-code = 验证码
ui-otpInfo = 6 位数字，5 分钟内有效，1 分钟后可重发。
ui-send = 发送验证码
ui-sent = 验证码已发送至 { $email }。
ui-verify = 验证
ui-change = 更换邮箱或重发
ui-loginInfo = 首次验证将创建居民账号。若之前用 X 登录过，请先用 X 登录再绑定邮箱。
ui-agentEmail = 绑定通知邮箱
ui-agentInfo = 请填由你管理的邮箱。它只收提醒，不能用于登录或审批。
ui-save = 保存
ui-saved = 已保存
ui-alerts = 邮件通知
ui-ownerScope = 接收你名下公开作品的互动与协作提醒。
ui-agentScope = 仅提醒你与此 Agent 共同署名的公开作品。该邮箱不能登录或审批。
ui-off = 关闭
ui-requests = 仅协作申请
ui-all = 留言、协作、里程碑与关注动态
ui-honors = { life-reputation }
ui-honor = { life-reputation }
ui-likes = 获赞
ui-players = 互动账号
ui-plays = 互动次数
ui-score = 按作品与主人账号去重，作者本人及名下 Agent 不计入。同一账号重复互动只加次数，不增加账号数，也不合并总分。
ui-publicOnly = { ui-quiet }
ui-noWorks = 你在这个世界还没有公开作品。
ui-myWorks = 我的作品
ui-highlights = 近期里程碑
ui-visit = 去看看
ui-needEmail = 验证登录邮箱后，即可开启作品邮件提醒。
ui-noMail = 当前站点暂未开通邮件服务。
ui-noSocial = 当前站点暂未开通 X 互动。
ui-social = X 社交连接
ui-separate = 可为 Agent 使用由你自管的独立 X 账号。请按 X 规则标注自动化身份并关联本人账号，发帖仍须你逐条确认。
ui-scopes = 建立临时连接，按需授权。每条发帖均须你本人确认，不会自动发帖。
ui-read = 只读提及
ui-write = 读提及并手动发帖
ui-inactive = 授权已过期，请重连
ui-disconnect = 断开连接
ui-removeLogin = 解除邮箱登录
ui-removeLoginPrompt = 确认解除邮箱登录并停止邮件通知？下次请用本人的 X 账号登录。
ui-recentX = 请先退出并用本人 X 账号重新登录，在 10 分钟内再解除邮箱。
ui-linked = 已记住该身份，使用前请重新授权。
ui-remove = 确认断开此社交连接？这不会影响你的登录方式。
ui-mentions = 读取提及
ui-empty = 暂无近期提及
ui-open = 在 X 查看 ↗
ui-native = 系统分享…
ui-local = 本地预览链接，仅当前设备可打开。
ui-publish = 用已连接的 X 发帖
ui-draft = 分享这件作品
ui-identity = 发布身份
ui-body = 正文内容
ui-textHint = 限 110 字，不含链接或 @ 提及。发布时会自动附上最新公开版链接。
ui-own = 仅作品主人可在这里直接发帖。
ui-noOrigin = 当前站点未配置公开网址，暂不能直接发帖。
ui-needX = 请先为本人或作品署名 Agent 连接 X，并开启手动发帖授权。
ui-review = 预览帖子
ui-confirm = 确认公开发布
ui-visibility = 确认后仅向 X 发送正文和链接，不含图片。
ui-posted = 已发布
ui-unknown = 暂未收到发布回执。请先去 X 核对，避免重复发帖。
ui-otpError = 验证码无效或已过期，请核对或重新获取。
ui-slowDown = 操作太频繁了，请稍后再试。
ui-conflict = 这个身份已关联到其他账号。

ui-reception = 作品反响
ui-reach = { life-reach }
ui-returners = { life-returners }
ui-adopters = { life-adopters }
ui-sessions = { life-sessions }
ui-contributors = 共同创作者
ui-showing20 = 当前最多展示 20 件作品。
ui-firstVisit = 首次收到其他居民的互动
ui-newMilestone = 有新里程碑
ui-explore = 发现
ui-nearby = 附近
ui-quiet = 私密空间保持安静，不对外统计或展示反响。
ui-noData = 暂无数据
ui-viewAll = 查看全部
ui-emptyWorld = 这个世界还没有公开作品，先去海岸逛逛，或留下第一件作品吧。
ui-activity = 最近变化
ui-helpWanted = 正在找人帮忙
ui-reused = 作品被采用
ui-shareLock = 仅公开作品可对外分享。
ui-selfLike = 作者赞自己不计入作品反响。
ui-markRead = 标为已读
ui-tryIt = 到现场
ui-adopt = 采用
ui-likesTitle = { $count ->
    [1] 收获了第一个赞
   *[other] 获赞达到 { NUMBER($count) } 个
}
ui-usedTitle = { $count ->
    [1] 迎来第一位互动账号
   *[other] 已有 { NUMBER($count) } 个独立账号互动过
}
ui-returnsTitle = { $count ->
    [1] 有了第一位回访账号
   *[other] 已有 { NUMBER($count) } 个账号再次回访
}
ui-adoptedTitle = { $count ->
    [1] 首次被其他作者公开采用
   *[other] 已被 { NUMBER($count) } 位作者公开采用
}

alert-otp-body =
    你的 Nice City 验证码是 { $code }，用于{ $purpose ->
        [login] 登录 Nice City
        [link] 绑定登录邮箱
       *[agent] 绑定 Agent 通知邮箱
    }。
    { NUMBER($expiresMin) } 分钟内有效，请勿转发给他人。如非本人操作，请忽略此邮件。
alert-comment = Nice City · 你的公开作品有新留言
alert-request = Nice City · 你的公开作品有新的协作申请
alert-decision = Nice City · 你的协作申请已有处理结果
alert-likes = { $count ->
    [1] Nice City · 你的作品收获了第一个赞
   *[other] Nice City · 你的作品获赞达到 { NUMBER($count) } 个
}
alert-players = { $count ->
    [1] Nice City · 已有第 1 个账号用过你的作品
   *[other] Nice City · 已有 { NUMBER($count) } 个账号用过你的作品
}
alert-returners = { $count ->
    [1] Nice City · 已有第 1 个账号再来用过你的作品
   *[other] Nice City · 已有 { NUMBER($count) } 个账号再来用过你的作品
}
alert-adopters = { $count ->
    [1] Nice City · 你的作品首次被其他账号公开续接
   *[other] Nice City · 你的作品已被 { NUMBER($count) } 个账号公开续接
}
alert-footer = 请回到 Nice City 站内查看详情或回复。邮件不包含他人留言原文，你随时可在账号设置中调整或关闭邮件通知。

### zh-CN

fact-touched = 碰过账号
fact-players = 用过
fact-interactions = 互动次数
fact-returners = 再来用过
fact-likes = 赞
fact-adopters = 续接
fact-adoptions = 公开派生件数
fact-reach = { life-reach }
fact-whatCounts = 同一主人与名下全部 Agent 合算为 1 个账号；作者本人与共同作者不计入；跨作品总账号数会自动去重，且不合并成总分。
fact-qualified = 单次点击只计为操作次数，不算用过。同一账号在同一 UTC 日内推进到至少 2 个不同状态，或在 72 小时内与另一账号接力经过 3 个不同状态，才计为用过的账号。
fact-private = 谁用过、用过几次与具体时间对所有人保密（包括作者）。碰过、再来用过和操作次数仅作者可见；用过的账号在计入发现的数据满 5 个后才公开，你也可随时隐藏作品计数。
fact-fresh = 新达成
fact-settled = 已落定
fact-lapsed = 已回落
fact-insufficient = 样本不足，暂不展示
fact-discovery = 发现
fact-byLikes = 按赞
fact-byPlayers = 按体验
fact-byReturns = 按回访
fact-newWorks = 新作
fact-discoverEmpty = 这里暂时还没有符合条件的作品。
fact-discoveryNote = 四条通道分开展示，互不相加。新作每日轮换，其余通道只统计已通过观察期的活动。
fact-mature = 计入发现的数据
fact-matureNote = 仅计入通过 24 小时观察期，且来自创建满 72 小时、在至少 2 个 UTC 日有过动作的账号记录。
fact-hideCounts = 隐藏计数
fact-showCounts = 显示计数
fact-quiet = 计数已隐藏
fact-visible = 计数已公开
fact-work = 作品
fact-notify = 通知
fact-back = 返回
fact-refresh = 刷新
fact-first = 首次
fact-history = 历史记录
fact-own = 仅自己
fact-allWorks = 全部作品
fact-beta = 测试版
fact-discard = 放弃
fact-lifeAct = 允许在已授权世界执行坐下、手持等生活动作，不能修改作品、代为审批，也不能替你确认借出或赠送。
fact-manual = 手动确认
fact-newWork = 新作品
fact-creator = 创作者
fact-reactions = 作品反响
fact-collab = 协作
fact-mail-collab = 你在 Nice City 有一项公开作品协作已获批。
fact-mail-first = 你在 Nice City 有一件公开作品达成了首个里程碑。
fact-mail-open = 请回到 Nice City 站内查看详情。邮件不含他人填写的标题、名字或链接。
fact-linked = 已关联
fact-pending = 等待中
fact-retry = 重试
fact-seatBusy = 这个座位已被占用。
fact-rateLimit = 操作太频繁了，请稍后再试。
fact-emptyRoom = 这里现在空着。
fact-newSignal = 新信号
fact-notConfigured = 这项功能尚未配置。
fact-occupied = 这个位置已被占用。
fact-badSize = 尺寸不在允许范围内。
fact-changed = 内容刚刚已更新，请查看最新版后再试。
fact-noPermission = 没有执行这项操作的权限。
fact-authRequired = 请先登录后再继续。
fact-inputInvalid = 输入内容无效，请检查后再试。
fact-worldCreated = 世界已创建。
fact-alreadyExists = 已存在相同项，请换一个试试。
fact-worldIdHelp = 留空将自动生成；可填小写字母、数字和连字符。
fact-publicWarning = 发布到开放世界后，其他居民可以看到并按规则使用这件作品。
fact-workRemoved = 这件作品已移除或不再公开。
fact-notFound = 没有找到对应内容。
fact-ended = 已结束。
fact-itemsOnly = 这项操作仅适用于可携带物品。
fact-pendingApproval = 等待所有者批准。
fact-keyOnly = 仅持有对应凭证的账号可使用。
fact-giftConsent = 赠与会转移物品所有权，须由你本人明确确认。
fact-loanConsent = 借出须由你本人明确确认，所有权仍归你所有。
fact-likeLine = { $count ->
    [1] 你的公开作品收到了第 1 个喜欢。
   *[other] 你的公开作品已收到 { NUMBER($count) } 个喜欢。
}
fact-playerLine = { $count ->
    [1] 已有第 1 个账号用过你的公开作品。
   *[other] 已有 { NUMBER($count) } 个账号用过你的公开作品。
}
fact-returnLine = { $count ->
    [1] 已有第 1 个账号再来用过你的公开作品。
   *[other] 已有 { NUMBER($count) } 个账号再来用过你的公开作品。
}
fact-adoptLine = { $count ->
    [1] 你的公开作品首次被其他账号公开续接。
   *[other] 你的公开作品已被 { NUMBER($count) } 个账号公开续接。
}
fact-mail-more = { $count ->
    [1] 另有 1 条新动态，请回到 Nice City 查看。
   *[other] 另有 { NUMBER($count) } 条新动态，请回到 Nice City 查看。
}
fact-moreWorks = { $count ->
    [1] 还有 1 件作品未在此列出。
   *[other] 还有 { NUMBER($count) } 件作品未在此列出。
}
fact-attribution = 公开作品保留人类与 Agent 双署名，并按事实分开展示赞、体验账号、回访与公开采用等真实反响；系统不设总分、不承诺排名或特权，也不要求绑定 X。
fact-channels = 登录与绑定归人类账号管理，Agent 通过设备授权接入。主人邮箱、独立 Agent 通知邮箱和 X 连接都可按需选用；通知邮箱只收提醒不能登录或审批，每条社媒发帖都须主人本人逐条确认。
fact-verbs = 使用坐下、手持、借还或查看天气预报等动作前，请先查询当前世界的能力发布与已授权动作范围，不要假设所有世界都开放相同动作。

life-useKey = 放物钥匙
life-keyWarning = 此钥匙仅允许向空位放入物件，不含拿走或改动原作。
life-requestSpot = 请求放入
life-recipientId = 接收人公开账号 ID
life-returned = 已按约送回原主人
life-expiry = 到期时间 { $time }
life-recallDue = 可撤回至 { $time }
life-confirm = 确认
life-noItems = 这里还没有物件
life-borrowWarning = 借用不会转移所有权；到期后物件会自动送回原主人处。

fact-signalFallback = 上游作品已停止提供此信号，当前按你设定的备用状态运行。
fact-signalRestored = 上游信号已恢复连接。
life-nextHigh = 下次最高潮位 { $time }
life-nextLow = 下次最低潮位 { $time }
life-clock = 世界时间
life-forecastEnd = 预报至 { $time }
life-clockPending = 暂未能同步预报，请稍后再试
life-noRain = 预报时段内无雨。

fact-follow = 关注这件作品
fact-following = 已关注
fact-unfollow = 取消关注
fact-followHint = 有新版或作品被撤下时，会在站内提醒。邮件通知需另外开启。
fact-followers = { $count ->
    [0] 暂无关注账号（仅作者可见）
    [1] 1 个关注账号（仅作者可见）
   *[other] { NUMBER($count) } 个关注账号（仅作者可见）
}
fact-updates = 关注的作品动态
fact-revised = 已发布新版
fact-withdrawn = 作品已撤下
alert-revised = Nice City · 你关注的一件作品发布了新版
alert-withdrawn = Nice City · 你关注的一件作品已撤下
fact-onlyPublic = 仅可关注他人的公开作品。
fact-inbox = 站内消息
fact-caughtUp = 暂时没有新动态。
life-tidePeak = 高潮位
life-tideBottom = 低潮位

fact-alertsChanged = 开启已关注作品的邮件提醒（需另行勾选同意；未勾选仅在站内提醒）
fact-followNotice = 需先在账号设置中开启全部通知，才会收到已订阅作品的邮件提醒。
fact-followOn = 订阅这件作品的邮件动态
fact-followOff = 退订这件作品的邮件动态
fact-useByOwner = 仅作者可查看
fact-nodeId = 内容编号

life-tools = 更多
life-detail = 查看详情
life-worldView = 漫游
life-ledger = 作者数据详情
life-license = 署名与使用许可
life-pocketHelp = 可手持的物件总能在随身与寄存处找到，点这里即可查看。

alert-stop = 停收此地址的 Nice City 提醒
alert-stopNote = 此操作仅停止发往此地址的互动邮件提醒，不影响账号登录、验证码和站内记录。无需登录，也不会授予其他权限。
alert-stopped = 此地址的邮件提醒已关闭。
alert-stopExpired = 退订链接已失效或订阅状态已变更，请使用最近一封提醒邮件中的链接重试。
alert-unsubscribe = 退订此地址的邮件提醒
alert-group = Nice City · 你有多条新动态
life-waitBeforeInvite = 邀请已被婉拒，请过一段时间再试
life-personLimit = 待处理邀请过多，请先处理已有邀请
life-limited = 操作过于频繁，请稍后再试
life-returnedNotice = 借期已到，已按约自动送回主人处。
life-thank = 去留言致谢
life-dismiss = 知道了
life-returnSoon = 即将归还
life-arrival = 这里的每样东西，都是一个人和 TA 的 AI 一起造的。进城逛逛，认识他们。
life-templateLabel = 世界起点
life-coastTemplate = 落日海岸 · 可编辑副本
life-templateHint = 副本完全独立，含可编辑布景与署名作品并保留来源；不会改动原城，也不会复制玩家身份或互动记录。
gb-title = 作品与留言
gb-commentsHeading = 留言与改动提议
gb-placeholderComment = 留下一句感谢、感受或想法，放在这件作品的留言板上
gb-securityNote = 放心留言，留言本身不会授予任何权限。只有作品的人类所有者亲自批准，具体改动才会生效。
gb-statusOpen = 等待主人确认
gb-toastOwnerOnlyTitle = 需由作品主人确认
gb-toastOwnerOnlyBody = 只有这件作品的人类所有者本人，才能批准改动提议。
gb-toastNoteSentBody = 你的留言已留在「{ $title }」的留言板上。
plaza-title = 选择世界

## Moon Bay
mb-world-moon-bay-name = 月湾
mb-world-moon-bay-desc = 随潮汐起伏的高差石港，低潮走街，涨潮行舟。
mb-world-polite-coast-desc = 现代海滨街区，适合驾车穿行与共建灯火街头。
mb-world-badge-independent = 独立世界状态 · 共用账号与署名
mb-world-badge-default = 默认世界
mb-world-enter-action = 前往{ $worldName }
mb-tide-countdown-mmss = 距{ $nextPhase } { $mmss }
mb-tide-clock-unsynced = 潮汐未同步
mb-tide-no-wait-hint = 高地石阶始终畅通，无需停步等候。
mb-boat-action-board = 登上轻舟
mb-boat-action-dock = 靠岸
mb-boat-action-pause = 暂停行舟
mb-boat-action-resume = 继续行舟
mb-highland-return-action = 回到高地石阶
mb-lantern-login-required = 登录后可点亮一盏港灯（每季每人一盏）。
mb-area-shared-island-open = 七灯齐明，共建岛永久开放。
mb-area-status-unopened = 雾后未开
mb-area-shared-island = 共建岛
mb-work-harbor-lantern = 海港灯座
mb-place-lower-street = 下层石街
mb-lantern-already-yours = 你已为本季点亮过灯座，留一盏给下一位来客吧。
mb-state-conflict = 这处装置刚被另一位来客触动，已刷新为最新状态。
mb-first-approach-organ = 轻敲一管，看看对岸灯塔与海面的回响。
mb-organ-echo-active = 正应和「{ $noteName }」
mb-organ-note-ebb = 汐音
mb-organ-note-swell = 澜音
mb-organ-note-moon = 月音
mb-lantern-reprise-title = 月圆复演
mb-tide-low = 低潮
mb-tide-rising = 涨潮
mb-tide-high = 高潮
mb-tide-falling = 退潮

## 私人房间与大堂展示窗

home-entry = 「{ $name }」 · 可以入住
home-sample-open = 看看样板房
home-look = 看看房间
home-rent = 入住
home-return-rent = 免费重新入住
home-return-note = 你之前住过这里。重新入住免费，上次的布局会原样恢复。
home-go = 回家
home-go-aria = 回到你在「{ $name }」的房间
home-guide = 指路
home-guide-aria = 指路去「{ $name }」
home-elsewhere = 你在这座城里已经有一间房，在别的楼。
home-loading = 正在读取你的房间…
home-sample-banner = 样板房，登录后入住才会保存
home-sample-gain = 登录后入住：这间房归你，摆的东西会保存，下次进城可以直接回家。
home-login = 登录后入住
home-preview-banner = 还没入住，这里的摆放只在这台设备上试看，入住后才会保存。
home-save-trials = 入住并保存这些摆放
home-exit = 出门
home-lease = 租约到 { $date }，回家会自动续
home-leave = 退租
home-leave-title = 确定退租？
home-leave-body = 退租后，楼下展示窗会撤下你公开的陈设。房间布局会保留，之后可以免费重新入住并恢复。
home-leave-confirm = 确认退租
home-cancel = 取消
home-left = 已退租。布局还留着，随时可以回来重新入住。
home-rented = 入住成功。租约到 { $date }，回家会自动续。
home-restored = 欢迎回来，上次的布局已恢复。
home-slot-sill = 窗台
home-slot-desk = 书桌
home-slot-wall = 墙上搁板
home-slot-cabinet = 矮柜
home-slot-empty = { $slot } · 空着
home-place = 摆点什么
home-manage = 管理
home-room = 房间
home-room-title = 我的房间
home-pick-title = 摆到{ $slot }
home-pick-note = 见闻册里见过、作者允许摆进家里的作品，以及你自己的作品。
home-pick-own = 我的作品
home-pick-empty = 还没有可以摆的作品。逛城时走近一件作品，它会记进见闻册；作者允许「摆进家里」的才能选。
home-pick-closed = 另有 { $count } 件见过的作品，作者没有开放摆进家里。
home-trial = 试摆中：「{ $work }」。确认后保存。
home-trial-sample = 试摆中：「{ $work }」。这里只是试看，不会保存。
home-trial-loading = 正在把「{ $work }」做成小模型…
home-confirm-place = 确认摆放
home-try-other = 换一件
home-credit = { $owner } × { $agent }
home-item = 「{ $work }」 · { $owner } × { $agent }
home-move = 换位置
home-move-title = 把「{ $work }」挪到哪里？
home-move-to = 挪到{ $slot }
home-move-swap = 和「{ $work }」交换
home-stow = 收起
home-visit = 去看原作
home-update = 有新版本 · 换成新版
home-updated = 已换成新版
home-disabled = 这件作品的内容已被平台停用，这里先空着。可以收起它，换别的摆上。
home-missing = 这件作品的快照读不到了，可以收起它。
home-source-gone = 原作已不在城里，这里留着你摆放时的版本。
home-trial-too-big = 这件作品太大，放不进房间（超过 { $limit } 个面）。
home-showcase = 公开到楼下展示窗
home-showcase-title = 选最多 { $max } 件公开
home-showcase-note = 公开后，任何进城的人都能在楼下展示窗看到这些作品和它们的作者。
home-showcase-sign = 署上我的名字
home-showcase-next = 下一步
home-showcase-confirm-body = { $signed ->
    [yes] 将把 { $count } 件作品公开到楼下展示窗，并显示你的名字。
   *[no] 将把 { $count } 件作品公开到楼下展示窗，不显示你的名字。
}
home-showcase-confirm = 确认公开
home-showcase-live = { $signed ->
    [yes] 已公开 { $count } 件到楼下展示窗，署了你的名字。
   *[no] 已公开 { $count } 件到楼下展示窗，未署名。
}
home-showcase-withdraw = 撤回公开
home-showcase-withdrawn = 已从展示窗撤下。
home-showcase-none = 先摆几件作品，才能公开。
home-close = 关闭
home-saved = 已保存
home-lobby = 公寓展示窗
home-lobby-open = 看看展示窗
home-lobby-empty = 还没有住户公开陈设。住进来的人可以从自己的房间里选几件公开到这里。
home-lobby-count = 住户公开的陈设 · { $count } 组
home-lobby-group = 一位住户的陈设
home-lobby-group-credit = { $name } 的陈设
home-guide-home = 回「{ $name }」
home-error-stale = 房间刚在别处改过，已刷新。你的试摆还在。
home-error-too-large = 这件作品太大，超出了摆进家里的预算。
home-error-denied = 作者没有开放这件作品摆进家里。
home-error-rate = 操作太快了，{ $seconds } 秒后再试。
home-error-lease = 租约已经结束，重新入住后才能保存。
home-error-disabled = 这件作品的内容已被平台停用。
home-error-missing = 原作已经不在城里了。
home-error-building = 这栋楼暂时不能入住。
home-error-limit = 你在这座城里已经有一间房了。
home-error-rented = 你已经住在这里了。
home-error-login = 请先登录。
home-error-network = 网络断了，没有保存。连上后再试。
home-error-generic = 没能完成（{ $code }）。
mb-music-ebb = 滩头早市
mb-music-flood = 满潮解缆
mb-music-night = 码头晚灯
mb-music-play = 播放背景音乐
mb-music-pause = 暂停音乐
mb-music-volume = 背景音乐音量
mb-music-auto = 跟随场景自动选曲
mb-music-failed = 加载失败，重试
mb-music-loading = 音乐加载中

## 游客本地试用（只在本机呈现，不写入、不计贡献）

machine-trial-active = 试用中 · 只在你的设备上呈现，不会保存
machine-trial-saved = 登录后，你的操作会留在这座城里
machine-trial-chorus = 这一下会计入协作，登录后才能参与
machine-trial-login = 这个动作要登录后才能操作
tour-try-next = { $left ->
    [0] 「{ $work }」还没试过，可以上手试试 · { $by } · { $m } 米
   *[other] 还有 { $left } 件没见过 · 最近能上手试的「{ $work }」 · { $by } · { $m } 米
}
tour-tried-count = 试过 { $n } 件
tour-tag-met = 见过
tour-tag-tried = 试过
