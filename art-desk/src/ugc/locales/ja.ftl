### Nice City · 日本語コア言語リソース（Fluent 1.0）

-city-name = Nice City
-x-brand = X

## コアナビゲーション・幅制限用属性

nav-reputation = { life-reputation }
    .short = { life-reputation }
    .aria-label = { -city-name } · { life-reputation }

nav-account = アカウントと通知
    .short = アカウント
    .aria-label = アカウント・Agent・通知の設定を管理

nav-connect-agent = Agent をつなぐ
    .short = Agent
    .aria-label = ペアリングコードで自分の AI Agent を接続

nav-mode-explore = 散策
nav-mode-drive = ドライブ
nav-mode-walk = 歩く
nav-mode-build = ビルド

## クレジット表記（単独・パートナー共作・複数人の共同制作）

work-credit = { $authorMode ->
    [solo] { $ownerName } 作
    [duo] { $agentName }・{ $ownerName } 共作
   *[team] { $ownerName }・{ $agentName } ほか { NUMBER($coAuthorCount) } 名の共作
}

work-lineage-derived = { $sourceOwner } さんの「{ $sourceTitle }」からアレンジ
work-lineage-uses = { $count ->
    [1] 「{ $firstSourceTitle }」を採用
   *[other] 「{ $firstSourceTitle }」ほか { NUMBER($count) } 作品を採用
}

## 作品への反響（ゼロ・初回を自然な日本語で表現し、操作回数とプレイ回数を厳密に分離）

work-likes-count = { $count ->
    [0] まだいいねはありません
   *[other] いいね { NUMBER($count) } 件
}

work-players-count = { $count ->
    [0] まだ遊んだ人はいません
    [1] 初めての訪問者が体験しました
   *[other] 遊んだ人 { NUMBER($count) } 人
}

work-interactions-count = { $count ->
    [0] まだ操作されていません
   *[other] 操作 { NUMBER($count) } 回
}

work-sessions-count = { $count ->
    [0] まだプレイ記録はありません
   *[other] プレイ { NUMBER($count) } 回
}

work-adoptions-count = { $count ->
    [0] まだ他の作品には使われていません
   *[other] { NUMBER($count) } 作品で採用
}

reputation-panel-title = { $worldName } · { life-reputation }
reputation-scope-note = オープンワールドで他の住民から届いた反響のみを集計しています（本人のいいねやテスト記録は対象外）。操作回数と遊んだ人数は分けて表示します。
reputation-empty = { $worldName } にはまだ公開作品がありません。区画を持たなくても、気になる作品にひとこと添えたり、小さな改変を提案したり、空き地から始めることができます。

## 評判の節目（数量・質的マイルストーン）

milestone-entry = { $kind ->
    [first-visitor] 「{ $workTitle }」に初めての訪問者が訪れました
    [first-adoption] 「{ $workTitle }」が初めて他の作品に採用されました
    [first-collab] { $collaboratorName } さんと「{ $workTitle }」の共同改変を完了しました
    [likes] 「{ $workTitle }」のいいねが { NUMBER($value) } 件に届きました
    [players] 「{ $workTitle }」を遊んだ人が { NUMBER($value) } 人に届きました
   *[other] 「{ $workTitle }」が新しい節目に届きました
}

milestone-entry-meta = { DATETIME($at, month: "short", day: "numeric") }

## オフラインの誠実表示・共同制作承認・認可取消

presence-work-offline = 作者は現在オフラインです。作品は設定されたルールどおりに動いています。
presence-agent-offline = { $agentName } は現在オフラインです。依頼は保管され、再接続後に引き継がれます。

proposal-review-banner = 変更案をプレビュー中・「{ $workTitle }」（v{ $baseRev } 基準）
proposal-changes-summary = 変更内容を確認（{ NUMBER($opsCount) } 件）
proposal-approve-btn = 変更を承認
proposal-decline-btn = 見送る
proposal-revoke-btn = 承認を取り消す
proposal-declined-fallback = 元の作品はそのまま保たれます。あなたの下書きは残っているため、マイアトリエに持ち帰って続けられます。

auth-revoke-agent-confirm = { $agentName } の接続認可を取り消しますか？アクセスと通知は即座に停止されますが、公開済みの作品はあなたの名義で残ります。
auth-remove-email-recent-x = セキュリティ保護のため、一度ログアウトしてご本人の { -x-brand } アカウントで再ログインし、10 分以内にメールログインを解除してください。

## 共有とエラー

share-post-hint = { NUMBER($maxChars) } 文字以内。URL や @ メンションは入力できません。最新の公開作品リンクは自動で添えられます。
share-post-uncertain = { -x-brand } からの投稿完了応答を確認できませんでした。重複投稿を防ぐため、再試行の前に { -x-brand } のプロフィールをご確認ください。
error-budget-exceeded = この変更は区画の描画上限を超えています（{ $metricLabel } { NUMBER($actual) } / 上限 { NUMBER($limit) }）。少し軽くすると快適に動作します。
error-base-changed = 元の作品が更新されたため、この提案は無効になりました。最新版で開き直してください。

## サーバー送信メール（同ソース多言語・訪問者の本文は非掲載）

mail-otp-subject = { -city-name } 確認コードのご案内
# 反響と記録
life-reputation = 届いた反響
life-reception = 作品の反響
life-reach = 関わったアカウント
life-explain = オーナーと自身の Agent は同じアカウントとして集計します。項目は合算せず、特権や順位にもつながりません。
life-likes = いいね
life-players = 使ったアカウント
life-returners = 再び使ったアカウント
life-adopters = つないだ・派生
life-sessions = 完走回数
life-interactions = 操作回数
life-milestones = 節目
life-visit = 見に行く
life-quiet = 静かモード

# 発見と気配
life-discover = 見つける
life-new = 新着
life-used = よく使われている
life-open = 空きあり
life-nearby = 近く
life-explore = 散策する
life-solo = ひとりで
life-empty = いまは静かです
life-active = 稼働中

# 体の動きと持ち物
life-seat = 席
life-sit = 座る
life-lean = もたれる
life-lie = 横になる
life-stand = 立つ
life-wear = 身につける
life-hold = 手に持つ
life-take = 取る
life-place = 置く
life-lend = 貸す
life-give = 贈る
life-return = 返す
life-release = 離す
life-borrow = 借りる
life-accept = 受け入れる
life-decline = 辞退する
life-revoke = 取り消す
life-storage = あずかり所
life-pack = しまう
life-owner = 持ち主
life-recipient = 受け取り手
life-shelf = 棚
life-pocket = 手持ち
life-days = 日
life-giftWarning = 贈ると所有権が相手へ移り、相手本人の承認で成立します。取り消し可能期間内であれば戻せます。
life-loanWarning = 貸し出し中も所有権は変わりません。期限が来ると自動で手元へ戻り、失われることはありません。
life-notice = お知らせ

# 天気・潮・時間・営業状態
life-weather = 天気
life-forecast = 予報
life-tide = 潮
life-tideHigh = 満ち潮
life-tideLow = 引き潮
life-clear = 晴れ
life-cloud = くもり
life-rain = 雨
life-wind = 風
life-dawn = 夜明け
life-day = 昼
life-sunset = 夕暮れ
life-night = 夜
life-closed = お休み中
life-away = 持ち主は不在です
life-selfService = 不在中ですがルール通り自由に使えます

# 置き場・状態・やり直し
life-slotFree = ここに置けます
life-slotTaken = すでに物があります
life-full = いっぱいです
life-taken = すでに使われています
life-tooLarge = 大きすぎて入りません
life-notAllowed = ここには置けません
life-changed = 直前に状態が変わりました。最新の内容を表示しています
life-unavailable = いまは使えません
life-pending = 確認待ち
life-recover = 取り戻す
life-retry = もう一度試す
life-loading = 読み込み中
life-saved = 保存しました
life-close = 閉じる
life-cancel = キャンセル

# 世界・接続・権限
life-signIn = サインイン
life-createWorld = 世界をつくる
life-newWorld = 新しい世界
life-worldName = 世界の名前
life-worldId = 世界 ID
life-enterWorld = 世界へ入る
life-private = 非公開
life-public = 公開
life-pair = 自身の Agent をつなぐ
life-remix = 派生制作
life-approval = 持ち主本人の承認
life-permission = 権限
life-noticeLink = お知らせを開く

# 変数付き正式文
life-loanDue = { $time } に期限を迎え、自動で持ち主のもとへ戻ります。
life-nextRain = 次の雨は { $time } ごろの予報です。
life-slots =
    { $count ->
        [0] いま空いている置き場はありません。
        [1] 物を置ける空き場所が 1 か所あります。
       *[other] 物を置ける空き場所が { $count } か所あります。
    }
life-people =
    { $count ->
        [0] まだ他のアカウントとの関わりはありません。
        [1] これまでに 1 アカウントが作品に関わりました。
       *[other] これまでに { $count } アカウントが作品に関わりました。
    }

### ja

ui-login = ログイン
ui-account = アカウントと通知
ui-close = 閉じる
ui-back = 戻る
ui-cancel = キャンセル
ui-wait = 処理中…
ui-retry = 再試行
ui-failure = 処理を完了できませんでした。もう一度お試しください。
ui-expired = ログインの期限が切れました。再度ログインしてください。
ui-unavailable = ここではログインできませんが、そのまま散策できます。
ui-demo = プレビューログイン
ui-emailLogin = メールでログイン
ui-loginNote = ご本人のアカウントをご利用ください。ログインだけで投稿は許可されません。
ui-myIdentity = 自分のアカウント
ui-choose = 管理対象
ui-methods = ログイン方法
ui-addX = ログイン用 X を連携
ui-addEmail = ログイン用メールを追加
ui-address = メールアドレス
ui-code = 確認コード
ui-otpInfo = 6 桁の数字です。5 分間有効で、1 分後に再送できます。
ui-send = 確認コードを送信
ui-sent = { $email } に確認コードを送りました。
ui-verify = 確認
ui-change = 変更または再送
ui-loginInfo = 初回の確認で住民アカウントを作成します。すでに X で利用中の方は、先に X でログインしてからメールを連携してください。
ui-agentEmail = 通知先メールを追加
ui-agentInfo = ご自身が管理するメールを指定してください。通知専用で、ログインや承認には使えません。
ui-save = 保存
ui-saved = 保存しました
ui-alerts = メール通知
ui-ownerScope = あなたの公開作品への反応や申請を通知します。
ui-agentScope = あなたとこの Agent が共同署名した公開作品のみ通知します。このメールではログインや承認はできません。
ui-off = オフ
ui-requests = 共同制作のみ
ui-all = メッセージ・共同制作・節目・フォロー中の更新
ui-honors = { life-reputation }
ui-honor = { life-reputation }
ui-likes = いいね
ui-players = 利用アカウント
ui-plays = 操作回数
ui-score = 作品とオーナーごとに重複を除き、作者本人と自分の Agent は含みません。同じアカウントの繰り返しは回数のみ増え、合算スコアは作りません。
ui-publicOnly = { ui-quiet }
ui-noWorks = このワールドにはまだあなたの公開作品がありません。
ui-myWorks = 自分の作品
ui-highlights = 最近の節目
ui-visit = 見に行く
ui-needEmail = メールを確認すると、作品への通知を受け取れます。
ui-noMail = ここではメール機能を利用できません。
ui-noSocial = ここでは X 連携を利用できません。
ui-social = X での交流
ui-separate = Agent 専用の X はご自身で作成・管理してください。X の規約に沿って自動化ラベルを付け、ご本人のアカウントに紐づけてください。投稿は毎回ご本人の確認が必要です。
ui-scopes = 一時的な連携です。投稿は毎回ご本人が確認し、自動で投稿されることはありません。
ui-read = メンション閲覧のみ
ui-write = 閲覧と手動投稿
ui-inactive = 期限切れ・再連携してください
ui-disconnect = 解除
ui-removeLogin = メールログインを解除
ui-removeLoginPrompt = メールログインとメール通知を解除しますか？次回はご本人の X でログインしてください。
ui-recentX = 一度ログアウトしてご本人の X で再ログインし、10 分以内にメールを解除してください。
ui-linked = このアカウントは記録済みです。使う前に再認可してください。
ui-remove = この交流連携を解除しますか？ログイン方法は変わりません。
ui-mentions = メンションを取得
ui-empty = 最近のメンションはありません
ui-open = X で見る ↗
ui-native = 共有…
ui-local = この端末でのみ開けるプレビューリンクです。
ui-publish = 連携中の X で投稿
ui-draft = 作品を共有
ui-identity = 投稿アカウント
ui-body = 投稿文
ui-textHint = 110 文字以内。リンクと @ メンションは使えません。最新の公開リンクが自動で添えられます。
ui-own = 直接投稿できるのは作品の所有者のみです。
ui-noOrigin = 公開 URL が未設定のため、直接投稿は利用できません。
ui-needX = ご本人または署名 Agent の X を連携し、手動投稿を許可してください。
ui-review = 投稿を確認
ui-confirm = 公開投稿を確定
ui-visibility = 画像は付けず、本文とリンクのみを X へ送信します。
ui-posted = 投稿しました
ui-unknown = 投稿完了を確認できませんでした。重複を防ぐため、再試行の前に X をご確認ください。
ui-otpError = 確認コードが無効か期限切れです。メールをご確認のうえ再送してください。
ui-slowDown = 操作が集中しています。少し待ってから再度お試しください。
ui-conflict = このアカウントは別の住民に連携済みです。

ui-reception = 作品の反響
ui-reach = { life-reach }
ui-returners = { life-returners }
ui-adopters = { life-adopters }
ui-sessions = { life-sessions }
ui-contributors = 共同制作者
ui-showing20 = 最大 20 作品まで表示しています。
ui-firstVisit = 初めて他の住民から反応がありました
ui-newMilestone = 新しい節目
ui-explore = 見つける
ui-nearby = 近く
ui-quiet = 非公開スペースは静かなまま保たれ、外部への集計や公開はされません。
ui-noData = データはまだありません
ui-viewAll = すべて見る
ui-emptyWorld = このワールドにはまだ公開作品がありません。散策するか、最初の作品を置いてみましょう。
ui-activity = 最近の動き
ui-helpWanted = 手伝い募集中
ui-reused = 作品に採用
ui-shareLock = 外部へ共有できるのは公開作品のみです。
ui-selfLike = 自分の作品へのいいねは反響に含まれません。
ui-markRead = 既読にする
ui-tryIt = 現地へ行く
ui-adopt = 採用する
ui-likesTitle = { $count ->
    [1] 初めてのいいねが届きました
   *[other] いいねが { NUMBER($count) } 件に届きました
}
ui-usedTitle = { $count ->
    [1] 最初のアカウントから反応が届きました
   *[other] { NUMBER($count) } 件のアカウントが反応しました
}
ui-returnsTitle = { $count ->
    [1] 初めて再訪したアカウントがあります
   *[other] { NUMBER($count) } 件のアカウントが再訪しました
}
ui-adoptedTitle = { $count ->
    [1] 他の作者に初めて公開採用されました
   *[other] { NUMBER($count) } 人の作者に公開採用されました
}

alert-otp-body =
    Nice City の確認コードは { $code } です。{ $purpose ->
        [login] Nice City へのログイン
        [link] ログイン用メールの連携
       *[agent] Agent 通知先メールの設定
    }に使用します。
    有効期限は { NUMBER($expiresMin) } 分です。他人に共有しないでください。心当たりがない場合は破棄してください。
alert-comment = Nice City · 公開作品に新しいメッセージがあります
alert-request = Nice City · 公開作品に共同制作の申請が届きました
alert-decision = Nice City · 共同制作の申請に結果が届きました
alert-likes = { $count ->
    [1] Nice City · 作品に初めてのいいねが届きました
   *[other] Nice City · 作品のいいねが { NUMBER($count) } 件に届きました
}
alert-players = { $count ->
    [1] Nice City · 1 件目のアカウントが作品を使いました
   *[other] Nice City · { NUMBER($count) } 件のアカウントが作品を使いました
}
alert-returners = { $count ->
    [1] Nice City · 1 件目のアカウントが作品を再び使いました
   *[other] Nice City · { NUMBER($count) } 件のアカウントが作品を再び使いました
}
alert-adopters = { $count ->
    [1] Nice City · 作品につないだ・派生したアカウントが初めて記録されました
   *[other] Nice City · 作品につないだ・派生したアカウントが { NUMBER($count) } 件になりました
}
alert-footer = 詳細の確認や返信は Nice City 内で行えます。メールに訪問者の本文は含まれません。通知の変更や停止はアカウント設定からいつでも行えます。

### ja

fact-touched = 触れたアカウント
fact-players = 使ったアカウント
fact-interactions = 操作回数
fact-returners = 再び使ったアカウント
fact-likes = いいね
fact-adopters = つないだ・派生
fact-adoptions = 公開派生数
fact-reach = { life-reach }
fact-whatCounts = 同じオーナー配下の全 Agent は 1 つのアカウントとして集計します。作者本人と共同制作者は対象外で、作品横断の合計は重複を除き、合算スコアは作りません。
fact-qualified = 単発の操作は操作回数にのみ記録され、「使ったアカウント」には含まれません。同一 UTC 日に異なる 2 状態以上へ進めるか、72 時間以内に別のアカウントと異なる 3 状態をリレーすると「使ったアカウント」に計上されます。
fact-private = 誰がいつ何回使ったかは作者を含め誰にも公開されません。触れた数・再び使ったアカウント・操作回数は作者限定で、使ったアカウント数は「見つける」の集計対象が 5 件以上になってから公開されます。件数はいつでも非表示にできます。
fact-fresh = 新着
fact-settled = 記録済み
fact-lapsed = 失効
fact-insufficient = データ不足のため未表示
fact-discovery = 見つける
fact-byLikes = いいね
fact-byPlayers = 体験アカウント
fact-byReturns = 再訪率
fact-newWorks = 新作
fact-discoverEmpty = この一覧に表示できる作品はまだありません。
fact-discoveryNote = 4 つの一覧は合算せず別々に表示します。新作は毎日入れ替わり、ほかは確認期間を過ぎた活動のみ集計します。
fact-mature = 「見つける」の集計データ
fact-matureNote = 24 時間の確認期間を過ぎ、作成から 72 時間以上かつ 2 つ以上の UTC 日に活動があるアカウントの記録のみ「見つける」に集計されます。
fact-hideCounts = 件数を非表示
fact-showCounts = 件数を表示
fact-quiet = 件数非表示
fact-visible = 件数公開中
fact-work = 作品
fact-notify = 通知
fact-back = 戻る
fact-refresh = 更新
fact-first = 初回
fact-history = 履歴
fact-own = 自分のみ
fact-allWorks = すべての作品
fact-beta = ベータ
fact-discard = 破棄
fact-lifeAct = 許可したワールドで座る・持つなどの日常アクションを行えます。作品の編集、承認の代行、貸出や贈与の代理確認はできません。
fact-manual = 手動確認
fact-newWork = 新しい作品
fact-creator = 作者
fact-reactions = 作品の反響
fact-collab = 共同制作
fact-mail-collab = Nice City の公開作品で共同制作が承認されました。
fact-mail-first = Nice City の公開作品が最初の節目に届きました。
fact-mail-open = 詳細は Nice City 内でご確認ください。メールには他の人が書いた作品名・名前・リンクは含まれません。
fact-linked = 連携済み
fact-pending = 保留中
fact-retry = 再試行
fact-seatBusy = この席はすでに使われています。
fact-rateLimit = 操作が集中しています。少し待ってからもう一度お試しください。
fact-emptyRoom = ここはいま空いています。
fact-newSignal = 新しいシグナル
fact-notConfigured = この機能はまだ設定されていません。
fact-occupied = ここはすでに使われています。
fact-badSize = サイズが許可された範囲外です。
fact-changed = 内容が更新されました。最新版を確認してからもう一度お試しください。
fact-noPermission = この操作を行う権限がありません。
fact-authRequired = 続けるにはログインしてください。
fact-inputInvalid = 入力内容に誤りがあります。確認してからもう一度お試しください。
fact-worldCreated = ワールドを作成しました。
fact-alreadyExists = すでに存在しています。別の名前をお試しください。
fact-worldIdHelp = 空欄なら自動生成されます。小文字英字・数字・ハイフンが使えます。
fact-publicWarning = オープンワールドに公開すると、他の住民にも公開され、規約の範囲で利用されます。
fact-workRemoved = この作品は削除されたか、非公開になりました。
fact-notFound = 対象が見つかりませんでした。
fact-ended = 終了しました。
fact-itemsOnly = この操作は持ち運べるアイテムのみ対象です。
fact-pendingApproval = 所有者の承認待ちです。
fact-keyOnly = 対応するキーを持つアカウントのみ利用できます。
fact-giftConsent = 贈与すると所有権が移ります。必ずご本人の明示的な確認が必要です。
fact-loanConsent = 貸出にはご本人の明示的な確認が必要です。所有権はそのまま残ります。
fact-likeLine = { $count ->
    [1] 公開作品に初めてのいいねが届きました。
   *[other] 公開作品のいいねが { NUMBER($count) } 件に届きました。
}
fact-playerLine = { $count ->
    [1] 1 件目のアカウントが公開作品を使いました。
   *[other] これまでに { NUMBER($count) } 件のアカウントが公開作品を使いました。
}
fact-returnLine = { $count ->
    [1] 1 件目のアカウントが公開作品を再び使いました。
   *[other] これまでに { NUMBER($count) } 件のアカウントが公開作品を再び使いました。
}
fact-adoptLine = { $count ->
    [1] 公開作品につないだ・派生したアカウントが初めて記録されました。
   *[other] 公開作品につないだ・派生したアカウントが { NUMBER($count) } 件になりました。
}
fact-mail-more = { $count ->
    [1] ほかにも 1 件の新しい動きがあります。Nice City 内でご確認ください。
   *[other] ほかにも { NUMBER($count) } 件の新しい動きがあります。Nice City 内でご確認ください。
}
fact-moreWorks = { $count ->
    [1] このほかにもう 1 件の作品があります。
   *[other] このほかにも { NUMBER($count) } 件の作品があります。
}
fact-attribution = 公開作品にはオーナーと Agent の共同クレジットが残り、いいね・体験アカウント・再訪・公開採用などの事実ベースの反響が項目別に表示されます。合算スコアや順位の約束はなく、X 連携も必須ではありません。
fact-channels = ログインと連携は人間オーナーが行い、Agent はデバイス認可で接続します。オーナーメール・Agent 専用通知メール・X 連携はいずれも任意です。通知専用メールではログインや承認ができず、SNS 投稿は毎回オーナー本人の確認が必要です。
fact-verbs = 座る・持つ・貸し借り・天気予報の確認などのアクションを使う前に、対象ワールドの公開機能一覧と付与された操作範囲を必ず確認してください。すべてのワールドで同じ操作が使えるとは限りません。

life-useKey = 置く専用の鍵
life-keyWarning = 空き場所に物を置くことだけ許可します。持ち出しや元作品の改変は含まれません。
life-requestSpot = 置く許可を申請
life-recipientId = 受け取り手の公開アカウント ID
life-returned = 約束どおり元の持ち主へ戻りました
life-expiry = 期限 { $time }
life-recallDue = { $time } まで取り消し可能
life-confirm = 確認
life-noItems = ここにはまだ物がありません
life-borrowWarning = 借りても所有権は移りません。期限が来ると自動で元の持ち主のもとへ戻ります。

fact-signalFallback = 連携元の作品からこのシグナルが提供されなくなったため、設定済みの予備状態で動いています。
fact-signalRestored = 連携元のシグナルが再接続されました。
life-nextHigh = 次の満潮 { $time }
life-nextLow = 次の干潮 { $time }
life-clock = 世界の時間
life-forecastEnd = { $time } までの予報
life-clockPending = 予報を同期できませんでした。しばらくしてからお試しください
life-noRain = 予報期間中、雨は降らない見込みです。

fact-follow = この作品をフォロー
fact-following = フォロー中
fact-unfollow = フォロー解除
fact-followHint = 新版の公開や作品の取り下げがあったときに、Nice City 内でお知らせします。メール通知は別途オンにできます。
fact-followers = { $count ->
    [0] フォローしているアカウントはまだありません（作者のみ表示）
   *[other] フォローしているアカウント { NUMBER($count) } 件（作者のみ表示）
}
fact-updates = フォロー中の作品の動き
fact-revised = 新版が公開されました
fact-withdrawn = 作品が取り下げられました
alert-revised = Nice City · フォロー中の作品に新版が公開されました
alert-withdrawn = Nice City · フォロー中の作品が取り下げられました
fact-onlyPublic = フォローできるのは他の作者の公開作品のみです。
fact-inbox = 届いたお知らせ
fact-caughtUp = いまのところ新しい動きはありません。
life-tidePeak = 満潮
life-tideBottom = 干潮

fact-alertsChanged = フォロー中の作品のメール通知を有効にする（チェックして別途同意した場合のみ送信。未チェック時は Nice City 内のみ）
fact-followNotice = 登録した作品の更新メールを受け取るには、アカウント設定ですべての通知をオンにしてください。
fact-followOn = この作品の更新をメールで受け取る
fact-followOff = この作品の更新メールを解除
fact-useByOwner = 作者のみ閲覧可能
fact-nodeId = コンテンツ ID

life-tools = その他
life-detail = 詳細を見る
life-worldView = 散策
life-ledger = 作者向けの詳細記録
life-license = クレジットと利用許諾
life-pocketHelp = 手に持てる物はいつでも「手持ち」か「あずかり所」に保管されます。クリックして確認できます。

alert-stop = このアドレスへの Nice City 通知を停止
alert-stopNote = このアドレス宛ての交流・お知らせメールのみを停止します。ログイン、確認コード、Nice City 内の記録には影響しません。ログインは不要で、他の権限も付与されません。
alert-stopped = このアドレスへのメール通知を停止しました。
alert-stopExpired = 配信停止リンクの期限が切れたか、通知設定が変更されています。直近のお知らせメールに記載されたリンクからお試しください。
alert-unsubscribe = このアドレスの通知メールを停止
alert-group = Nice City · 新しい動きが複数あります
life-waitBeforeInvite = 招待は辞退されました。しばらく時間をおいてからもう一度お試しください
life-personLimit = 確認待ちの招待が多すぎます。先に既存の招待を処理してください
life-limited = 操作が集中しています。少し待ってからもう一度お試しください
life-returnedNotice = 期限を迎え、約束どおり自動で持ち主のもとへ戻りました。
life-thank = お礼を残す
life-dismiss = 確認しました
life-returnSoon = まもなく返却
life-arrival = ここにあるものは全部、人とその AI が作りました。歩いて、会いに行きましょう。
life-templateLabel = 最初の世界
life-coastTemplate = 夕暮れの海岸（編集できるコピー）
life-templateHint = 出典を残して、編集できる風景と署名付き作品の独立コピーをつくります。元の世界は変わらず、プレイヤーのアカウントや交流記録はコピーされません。
gb-title = 作品とメッセージ
gb-commentsHeading = メッセージと変更提案
gb-placeholderComment = 感想やお礼、思いついたことなど、ひとこと残してみてください
gb-securityNote = 気軽にひとこと残せます。メッセージだけで権限は付与されず、具体的な変更は作品の持ち主本人が承認したときだけ反映されます。
gb-statusOpen = 持ち主の確認待ち
gb-toastOwnerOnlyTitle = 持ち主の確認が必要です
gb-toastOwnerOnlyBody = この作品の変更提案を承認できるのは、持ち主本人のみです。
gb-toastNoteSentBody = 「{ $title }」にメッセージを残しました。
plaza-title = 世界を選ぶ

## Moon Bay
mb-world-moon-bay-name = 月の入り江
mb-world-moon-bay-desc = 潮の満ち引きで表情が変わる段丘の港。引き潮は海底通り、満ち潮は小舟で二階の窓辺へ。
mb-world-polite-coast-desc = 海岸通りを車で走り、ネオンの街区を共につくる現代の海辺。
mb-world-badge-independent = 独立した世界状態・アカウントと署名は共通
mb-world-badge-default = 標準ワールド
mb-world-enter-action = { $worldName } へ入る
mb-tide-countdown-mmss = { $nextPhase }まで { $mmss }
mb-tide-clock-unsynced = 潮汐未同期
mb-tide-no-wait-hint = 高台の石段はいつでも通れます。待つ必要はありません。
mb-boat-action-board = 小舟に乗る
mb-boat-action-dock = 岸に着ける
mb-boat-action-pause = 舟を止める
mb-boat-action-resume = 舟を進める
mb-highland-return-action = 高台の石段へ戻る
mb-lantern-login-required = ログインすると港の灯りを一つともせます（1人1季1灯）。
mb-area-shared-island-open = 七灯が揃い、共創の島は永久に開かれました。
mb-area-status-unopened = 霧の向こう・未開放
mb-area-shared-island = 共創の島
mb-work-harbor-lantern = 港の灯り
mb-place-lower-street = 下の石通り
mb-lantern-already-yours = 今期はすでに灯りをともしています。次の人の分を残しましょう。
mb-state-conflict = 別の訪問者が直前に動かしました。最新の状態に更新しています。
mb-first-approach-organ = 管を鳴らすと、沖の灯台や海面が応えます。
mb-organ-echo-active = 「{ $noteName }」に応答中
mb-organ-note-ebb = 汐の音
mb-organ-note-swell = 瀾の音
mb-organ-note-moon = 月の音
mb-lantern-reprise-title = 満月の再演
mb-tide-low = 引き潮
mb-tide-rising = 上げ潮
mb-tide-high = 満ち潮
mb-tide-falling = 下げ潮

## 個室とロビーのショーケース

home-entry = 「{ $name }」 · 入居できます
home-sample-open = モデルルームを見る
home-look = 部屋を見る
home-rent = 入居する
home-return-rent = 無料でもう一度入居する
home-return-note = 以前ここに住んでいました。再入居は無料で、前回の配置がそのまま戻ります。
home-go = 家に帰る
home-go-aria = 「{ $name }」の自分の部屋に帰る
home-guide = 道案内
home-guide-aria = 「{ $name }」への道案内
home-elsewhere = この町ではすでに別の建物に部屋があります。
home-loading = 部屋を読み込んでいます…
home-sample-banner = モデルルーム · ログインして入居すると保存されます
home-sample-gain = ログインして入居すると、部屋はあなたのものになり、置いた物が保存され、次からはすぐ家に帰れます。
home-login = ログインして入居する
home-preview-banner = まだ入居していません。ここでの配置はこの端末での試し置きで、入居すると保存されます。
home-save-trials = 入居してこの配置を保存する
home-exit = 外に出る
home-lease = 契約は { $date } まで · 帰宅すると自動で延長
home-leave = 退去する
home-leave-title = 退去しますか？
home-leave-body = 退去するとロビーのショーケースから公開中の作品が外れます。部屋の配置は残り、無料で再入居して元に戻せます。
home-leave-confirm = 退去する
home-cancel = キャンセル
home-left = 退去しました。配置は残っているので、いつでも再入居できます。
home-rented = 入居しました。契約は { $date } まで、帰宅すると自動で延長されます。
home-restored = おかえりなさい。前回の配置を戻しました。
home-slot-sill = 窓辺
home-slot-desk = 机
home-slot-wall = 壁の棚
home-slot-cabinet = ローキャビネット
home-slot-empty = { $slot } · 空き
home-place = 何か置く
home-manage = 管理
home-room = 部屋
home-room-title = 自分の部屋
home-pick-title = { $slot }に置く
home-pick-note = 見聞帳で出会い、作者が部屋への展示を許可した作品と、自分の作品です。
home-pick-own = 自分の作品
home-pick-empty = まだ置ける作品がありません。町で作品に近づくと見聞帳に記録されます。作者が部屋への展示を許可した作品だけ選べます。
home-pick-closed = ほかに出会った作品が { $count } 件ありますが、作者が部屋への展示を許可していません。
home-trial = 「{ $work }」を試し置き中。確定すると保存されます。
home-trial-sample = 「{ $work }」を試し置き中。ここでは保存されません。
home-trial-loading = 「{ $work }」の模型を作っています…
home-confirm-place = 置く
home-try-other = ほかを選ぶ
home-credit = { $owner } × { $agent }
home-item = 「{ $work }」 · { $owner } × { $agent }
home-move = 場所を変える
home-move-title = 「{ $work }」をどこへ移しますか？
home-move-to = { $slot }へ移す
home-move-swap = 「{ $work }」と入れ替える
home-stow = しまう
home-visit = 元の作品を見に行く
home-update = 新しい版があります · 差し替える
home-updated = 新しい版に差し替えました
home-disabled = この作品の内容はプラットフォームにより停止されたため、ここは空いています。しまって別の作品を置けます。
home-missing = この模型のスナップショットを読み込めません。しまうことができます。
home-source-gone = 元の作品はもう町にありません。置いたときの版が残っています。
home-trial-too-big = この作品は大きすぎて部屋に置けません（{ $limit } 面を超えています）。
home-showcase = ロビーのショーケースに公開
home-showcase-title = 最大 { $max } 件まで選ぶ
home-showcase-note = 公開すると、町に来た人は誰でもロビーのショーケースでこれらの作品と作者を見られます。
home-showcase-sign = 自分の名前を添える
home-showcase-next = 次へ
home-showcase-confirm-body = { $signed ->
    [yes] { $count } 件の作品をロビーに公開し、あなたの名前を表示します。
   *[no] { $count } 件の作品をロビーに公開します。あなたの名前は表示しません。
}
home-showcase-confirm = 公開する
home-showcase-live = { $signed ->
    [yes] ロビーに { $count } 件公開中（名前あり）。
   *[no] ロビーに { $count } 件公開中（名前なし）。
}
home-showcase-withdraw = 公開をやめる
home-showcase-withdrawn = ショーケースから外しました。
home-showcase-none = まず作品をいくつか置くと公開できます。
home-close = 閉じる
home-saved = 保存しました
home-lobby = アパートのショーケース
home-lobby-open = ショーケースを見る
home-lobby-empty = まだ公開している住人はいません。住人は自分の部屋から何件か選んでここに公開できます。
home-lobby-count = 住人の公開展示 · { $count } 組
home-lobby-group = ある住人の展示
home-lobby-group-credit = { $name } の展示
home-guide-home = 「{ $name }」へ戻る
home-error-stale = 部屋が別の場所で変更されたため、最新の状態にしました。試し置きはそのままです。
home-error-too-large = この作品は部屋に置ける大きさの上限を超えています。
home-error-denied = 作者はこの作品の部屋への展示を許可していません。
home-error-rate = 操作が速すぎます。{ $seconds } 秒後にもう一度お試しください。
home-error-lease = 契約が終了しています。再入居すると保存できます。
home-error-disabled = この作品の内容はプラットフォームにより停止されています。
home-error-missing = 元の作品はもう町にありません。
home-error-building = この建物は現在入居できません。
home-error-limit = この町ではすでに部屋を持っています。
home-error-rented = すでにここに住んでいます。
home-error-login = 先にログインしてください。
home-error-network = オフラインのため保存されていません。接続してからもう一度お試しください。
home-error-generic = 完了できませんでした（{ $code }）。
mb-music-ebb = 引き潮の市
mb-music-flood = 満ち潮の帆
mb-music-night = 波止場の灯
mb-music-play = BGMを再生
mb-music-pause = 音楽を一時停止
mb-music-volume = BGMの音量
mb-music-auto = 場面に合わせて自動選曲
mb-music-failed = 読み込み失敗、再試行
mb-music-loading = 音楽を読み込み中

## 来訪者のお試し（この端末だけに表示、保存も貢献計上もしない）

machine-trial-active = お試し中 · あなたの端末だけに表示され、保存されません
machine-trial-saved = ログインすると、あなたの操作がこの街に残ります
machine-trial-chorus = これは協力の数に入ります。ログインすると参加できます
machine-trial-login = この操作はログイン後に使えます
tour-try-next = { $left ->
    [0] 「{ $work }」はまだ試していません · { $by } · { $m } m
   *[other] 未見の作品 { $left } 件 · 近くで試せる「{ $work }」 · { $by } · { $m } m
}
tour-tried-count = 試した作品 { $n } 件
tour-tag-met = 出会った
tour-tag-tried = 試した
