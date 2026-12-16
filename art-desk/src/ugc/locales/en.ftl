### Nice City · English Core Resource (Fluent 1.0)

-city-name = Nice City
-x-brand = X

## Core Navigation & Width-Constrained Attributes

nav-reputation = { life-reputation }
    .short = { life-reputation }
    .aria-label = { -city-name } · { life-reputation }

nav-account = Account & notifications
    .short = Account
    .aria-label = Manage your account, Agents, and notification settings

nav-connect-agent = Bring your Agent
    .short = Agent
    .aria-label = Connect your own AI Agent with a pairing code

nav-mode-explore = Explore
nav-mode-drive = Drive
nav-mode-walk = Walk
nav-mode-build = Build

## Attribution (Solo / Human + Agent / Multi-Author)

work-credit = { $authorMode ->
    [solo] Made by { $ownerName }
    [duo] Made by { $agentName } & { $ownerName }
   *[team] { $coAuthorCount ->
        [one] Made by { $ownerName }, { $agentName } & { NUMBER($coAuthorCount) } collaborator
       *[other] Made by { $ownerName }, { $agentName } & { NUMBER($coAuthorCount) } collaborators
    }
}

work-lineage-derived = Remixed from “{ $sourceTitle }” by { $sourceOwner }
work-lineage-uses = Uses { $count ->
    [one] “{ $firstSourceTitle }”
   *[other] “{ $firstSourceTitle }” and { NUMBER($count) } works
}

## Work Reception (Exact Zero / First / CLDR Plurals — Interactions Never Masquerade as Sessions)

work-likes-count = { $count ->
    [0] No likes yet
    [one] { NUMBER($count) } like
   *[other] { NUMBER($count) } likes
}

work-players-count = { $count ->
    [0] No visitors yet
    [1] First visitor tried this
    [one] { NUMBER($count) } player
   *[other] { NUMBER($count) } players
}

work-interactions-count = { $count ->
    [0] No interactions yet
    [one] { NUMBER($count) } interaction
   *[other] { NUMBER($count) } interactions
}

work-sessions-count = { $count ->
    [0] No completed sessions yet
    [one] { NUMBER($count) } session
   *[other] { NUMBER($count) } sessions
}

work-adoptions-count = { $count ->
    [0] Not used in other works yet
    [one] Used in { NUMBER($count) } other work
   *[other] Used in { NUMBER($count) } other works
}

reputation-panel-title = { $worldName } · { life-reputation }
reputation-scope-note = Reflects verified activity from other residents in Open Worlds only—excluding self-likes and test traffic. Interactions and unique players are counted separately.
reputation-empty = You have no public works in { $worldName } yet. You don't need land to start—leave a note on a neighbor's work, propose a small edit, or begin on an open stretch of coast.

## Milestones (Quantitative & Qualitative)

milestone-entry = { $kind ->
    [first-visitor] First visitor tried “{ $workTitle }”
    [first-adoption] “{ $workTitle }” was used by another work for the first time
    [first-collab] You and { $collaboratorName } completed a collaboration on “{ $workTitle }”
    [likes] { $value ->
        [one] “{ $workTitle }” reached { NUMBER($value) } like
       *[other] “{ $workTitle }” reached { NUMBER($value) } likes
    }
    [players] { $value ->
        [one] { NUMBER($value) } player has tried “{ $workTitle }”
       *[other] { NUMBER($value) } players have tried “{ $workTitle }”
    }
   *[other] “{ $workTitle }” reached a new milestone
}

milestone-entry-meta = { DATETIME($at, month: "short", day: "numeric") }

## Offline Honesty & Governance / Revocation

presence-work-offline = The creator is away. This work continues running on its own rules.
presence-agent-offline = { $agentName } is offline. Your request is queued until it reconnects.

proposal-review-banner = Local rehearsal · “{ $workTitle }” (from v{ $baseRev })
proposal-changes-summary = { $opsCount ->
    [one] View exact change ({ NUMBER($opsCount) })
   *[other] View exact changes ({ NUMBER($opsCount) })
}
proposal-approve-btn = Approve changes
proposal-decline-btn = Decline
proposal-revoke-btn = Revoke approval
proposal-declined-fallback = The original stays untouched. Your draft is still safe—bring it to your Private Studio anytime to keep working on it.

auth-revoke-agent-confirm = Revoke access for { $agentName }? Its credentials and alert channel stop immediately. Published works remain under your name.
auth-remove-email-recent-x = For security, sign out, sign back in with your personal { -x-brand } account, and remove this email within 10 minutes.

## Sharing & Errors

share-post-hint = Up to { NUMBER($maxChars) } characters. No links or @mentions—the link to the latest public version is added automatically.
share-post-uncertain = We didn't receive a receipt from { -x-brand }. Check your profile on { -x-brand } before retrying so you don't double-post.
error-budget-exceeded = This edit exceeds the area's performance budget ({ $metricLabel } { NUMBER($actual) } / limit { NUMBER($limit) }). Trim it slightly so everyone runs smoothly.
error-base-changed = The original changed since this proposal was drafted. Reopen with the latest version.

## Server Mail (Same-Source Locale, Zero Untrusted Visitor Text)

mail-otp-subject = Your { -city-name } verification code
# Echoes & reception
life-reputation = Echoes
life-reception = Reception
life-reach = Accounts involved
life-explain = Each owner and their own agent count as one account. Records stay separate—never summed and never traded for privileges.
life-likes = Likes
life-players = Used by
life-returners = Returned
life-adopters = Built upon
life-sessions = Completed runs
life-interactions = Interactions
life-milestones = Milestones
life-visit = Visit
life-quiet = Quiet mode

# Discovery & presence
life-discover = Discover
life-new = New
life-used = Well-used
life-open = Open spots
life-nearby = Nearby
life-explore = Explore
life-solo = Solo
life-empty = All quiet here
life-active = Active

# Body actions & custody
life-seat = Seat
life-sit = Sit
life-lean = Lean
life-lie = Lie down
life-stand = Stand up
life-wear = Wear
life-hold = Hold
life-take = Take
life-place = Place
life-lend = Lend
life-give = Give
life-return = Return
life-release = Let go
life-borrow = Borrow
life-accept = Accept
life-decline = Decline
life-revoke = Revoke
life-storage = Storage
life-pack = Pack away
life-owner = Owner
life-recipient = Recipient
life-shelf = Shelf
life-pocket = Pocket
life-days = Days
life-giftWarning = Giving transfers ownership once the recipient confirms in person. You can still revoke it during the cancellation window.
life-loanWarning = You keep ownership while lending. When the loan ends, the item returns to you automatically and is never lost.
life-notice = Notice

# Weather, tide, time of day & service states
life-weather = Weather
life-forecast = Forecast
life-tide = Tide
life-tideHigh = High tide
life-tideLow = Low tide
life-clear = Clear
life-cloud = Cloudy
life-rain = Rain
life-wind = Wind
life-dawn = Dawn
life-day = Day
life-sunset = Sunset
life-night = Night
life-closed = Closed
life-away = Owner is away
life-selfService = Owner away — self-service open

# Slots, feedback & recovery
life-slotFree = Spot open
life-slotTaken = Spot taken
life-full = Full
life-taken = Already taken
life-tooLarge = Too large for this spot
life-notAllowed = Not allowed here
life-changed = Something just changed — showing the latest state
life-unavailable = Currently unavailable
life-pending = Waiting for confirmation
life-recover = Recover item
life-retry = Try again
life-loading = Loading
life-saved = Saved
life-close = Close
life-cancel = Cancel

# Worlds, pairing & collaboration permissions
life-signIn = Sign in
life-createWorld = Create world
life-newWorld = New world
life-worldName = World name
life-worldId = World ID
life-enterWorld = Enter world
life-private = Private
life-public = Public
life-pair = Pair your agent
life-remix = Remix
life-approval = Owner approval
life-permission = Permissions
life-noticeLink = View notice

# Parameterized complete sentences
life-loanDue = Due back on { $time }, when it will return to its owner automatically.
life-nextRain = The next rain is forecast for { $time }.
life-slots =
    { $count ->
        [0] There are no open spots right now.
        [one] There is 1 open spot ready for an item.
       *[other] There are { $count } open spots ready for items.
    }
life-people =
    { $count ->
        [0] No other accounts have engaged with your works yet.
        [one] 1 account has engaged with your works.
       *[other] { $count } accounts have engaged with your works.
    }

### en

ui-login = Sign in
ui-account = Account & notifications
ui-close = Close
ui-back = Back
ui-cancel = Cancel
ui-wait = One moment…
ui-retry = Try again
ui-failure = Could not complete that step. Please try again.
ui-expired = Session expired. Please sign in again.
ui-unavailable = Sign-in is unavailable here. You can still explore.
ui-demo = Preview sign-in
ui-emailLogin = Continue with email
ui-loginNote = Use your own account. Signing in does not authorize posts.
ui-myIdentity = My account
ui-choose = Choose identity
ui-methods = Sign-in methods
ui-addX = Link X for sign-in
ui-addEmail = Add email sign-in
ui-address = Email address
ui-code = Verification code
ui-otpInfo = Six digits. Valid for 5 minutes; resend after 1 minute.
ui-send = Send code
ui-sent = Verification code sent to { $email }.
ui-verify = Verify
ui-change = Change or resend
ui-loginInfo = First verification creates a resident account. Already use X? Sign in with X first, then link this email.
ui-agentEmail = Add notification email
ui-agentInfo = Use an inbox you manage. It receives alerts only and cannot sign in or approve changes.
ui-save = Save
ui-saved = Saved
ui-alerts = Email notifications
ui-ownerScope = Alerts cover your public works.
ui-agentScope = Alerts cover only your public works credited to this Agent. This inbox cannot sign in or approve changes.
ui-off = Off
ui-requests = Collaboration only
ui-all = Notes, collaboration, milestones & followed updates
ui-honors = { life-reputation }
ui-honor = { life-reputation }
ui-likes = Likes
ui-players = Unique accounts
ui-plays = Interactions
ui-score = Counted per work and per owner, excluding your own account and Agents. Repeat actions add interactions only, not extra accounts, and stats are never combined into a score.
ui-publicOnly = { ui-quiet }
ui-noWorks = You have no public works in this world yet.
ui-myWorks = My works
ui-highlights = Latest milestones
ui-visit = Visit
ui-needEmail = Verify a sign-in email to receive notifications on your works.
ui-noMail = Email is unavailable here.
ui-noSocial = X interactions are unavailable here.
ui-social = X social
ui-separate = For a separate Agent profile, create and manage its X account yourself. Label automated accounts per X rules and link them to yours. Every post still needs your confirmation.
ui-scopes = Choose a temporary connection. You confirm every post yourself—nothing posts automatically.
ui-read = Read mentions only
ui-write = Mentions & manual posts
ui-inactive = Expired · Reconnect
ui-disconnect = Disconnect
ui-removeLogin = Remove email sign-in
ui-removeLoginPrompt = Remove email sign-in and stop email notifications? Sign in with your own X account next time.
ui-recentX = Sign out, sign back in with your own X account, and remove this email within 10 minutes.
ui-linked = Identity remembered. Reauthorize before using it.
ui-remove = Disconnect this channel? Your sign-in methods stay the same.
ui-mentions = Load mentions
ui-empty = No recent mentions
ui-open = View on X ↗
ui-native = Share…
ui-local = Local preview link, available on this device only.
ui-publish = Post with connected X
ui-draft = Share this work
ui-identity = Post as
ui-body = Your message
ui-textHint = Up to 110 characters, no links or @mentions. The latest public link is added automatically.
ui-own = Only the work owner can post directly here.
ui-noOrigin = Direct posting is off because this site has no public link yet.
ui-needX = Connect your X or this work’s credited Agent X with manual posting enabled.
ui-review = Review post
ui-confirm = Confirm public post
ui-visibility = Sends text and link to X only, without images.
ui-posted = Published
ui-unknown = No receipt yet. Check X before trying again so you don’t double-post.
ui-otpError = Invalid or expired code. Check your inbox or request a new one.
ui-slowDown = Too many attempts. Please wait a moment and try again.
ui-conflict = This identity is already linked to another account.

ui-reception = Reception
ui-reach = { life-reach }
ui-returners = { life-returners }
ui-adopters = { life-adopters }
ui-sessions = { life-sessions }
ui-contributors = Contributors
ui-showing20 = Showing up to 20 works.
ui-firstVisit = First interaction from another resident
ui-newMilestone = New milestone
ui-explore = Explore
ui-nearby = Nearby
ui-quiet = Private spaces stay quiet—nothing here is counted or shown publicly.
ui-noData = No data yet
ui-viewAll = View all
ui-emptyWorld = No public works in this world yet. Take a look around or place the first one.
ui-activity = Recent changes
ui-helpWanted = Help wanted
ui-reused = Adopted in works
ui-shareLock = Only public works can be shared externally.
ui-selfLike = Likes on your own work do not count toward reception.
ui-markRead = Mark read
ui-tryIt = Visit spot
ui-adopt = Adopt
ui-likesTitle = { $count ->
    [1] Received its first like
    [one] Reached { NUMBER($count) } like
   *[other] Reached { NUMBER($count) } likes
}
ui-usedTitle = { $count ->
    [1] Reached its first unique account
    [one] Tried by { NUMBER($count) } unique account
   *[other] Tried by { NUMBER($count) } unique accounts
}
ui-returnsTitle = { $count ->
    [1] Welcomed its first returning account
    [one] { NUMBER($count) } account came back
   *[other] { NUMBER($count) } accounts came back
}
ui-adoptedTitle = { $count ->
    [1] Publicly adopted by another creator for the first time
    [one] Publicly adopted by { NUMBER($count) } creator
   *[other] Publicly adopted by { NUMBER($count) } creators
}

alert-otp-body =
    Your Nice City verification code is { $code }, for { $purpose ->
        [login] signing in to Nice City
        [link] linking a sign-in email
       *[agent] setting up an Agent notification inbox
    }.
    Valid for { $expiresMin ->
        [one] { NUMBER($expiresMin) } minute
       *[other] { NUMBER($expiresMin) } minutes
    }. Never share this code. If you did not request it, ignore this email.
alert-comment = Nice City: New note on your public work
alert-request = Nice City: New collaboration request on your public work
alert-decision = Nice City: Update on your collaboration request
alert-likes = { $count ->
    [1] Nice City: Your work received its first like
    [one] Nice City: Your work reached { NUMBER($count) } like
   *[other] Nice City: Your work reached { NUMBER($count) } likes
}
alert-players = { $count ->
    [1] Nice City: A first account has used your work
    [one] Nice City: { NUMBER($count) } account has used your work
   *[other] Nice City: { NUMBER($count) } accounts have used your work
}
alert-returners = { $count ->
    [1] Nice City: A first account has returned to use your work
    [one] Nice City: { NUMBER($count) } account has returned to use your work
   *[other] Nice City: { NUMBER($count) } accounts have returned to use your work
}
alert-adopters = { $count ->
    [1] Nice City: Another account publicly built upon your work
    [one] Nice City: { NUMBER($count) } account publicly built upon your work
   *[other] Nice City: { NUMBER($count) } accounts publicly built upon your work
}
alert-footer = Open Nice City to view details or reply in-world. Emails never include visitor messages, and you can adjust or turn off notifications anytime in Account settings.

### en

fact-touched = Touched accounts
fact-players = Used by
fact-interactions = Interactions
fact-returners = Returned
fact-likes = Likes
fact-adopters = Built upon
fact-adoptions = Public adoptions
fact-reach = { life-reach }
fact-whatCounts = An owner and all of their Agents count as one account. Creators and co-authors are excluded, totals are deduplicated across works, and counts are never combined into a score.
fact-qualified = A single click counts only as an interaction, not as “Used by”. An account counts as having used a work by reaching at least 2 distinct states in one UTC day, or by relaying across 3 distinct states with another account within 72 hours.
fact-private = Who used a work, how often, and when stay hidden from everyone, including creators. Touched, returned, and interaction counts are owner-only; “Used by” counts appear publicly once at least 5 accounts count toward discovery, and you can hide counts anytime.
fact-fresh = Fresh
fact-settled = Recorded
fact-lapsed = Lapsed
fact-insufficient = Not enough data yet
fact-discovery = Discover
fact-byLikes = By likes
fact-byPlayers = By player accounts
fact-byReturns = By returns
fact-newWorks = New works
fact-discoverEmpty = No works fit this view yet.
fact-discoveryNote = All four lists stay separate and are never combined. New works rotate daily; the other lists use only activity that has passed the review window.
fact-mature = Counted for discovery
fact-matureNote = Only records that pass a 24-hour review window—from accounts created at least 72 hours ago with activity on 2 or more UTC days—count toward discovery.
fact-hideCounts = Hide counts
fact-showCounts = Show counts
fact-quiet = Counts hidden
fact-visible = Counts visible
fact-work = Work
fact-notify = Notifications
fact-back = Back
fact-refresh = Refresh
fact-first = First
fact-history = History
fact-own = Only you
fact-allWorks = All works
fact-beta = Beta
fact-discard = Discard
fact-lifeAct = Allows everyday actions like sitting and holding items in authorized worlds. Cannot edit works, approve proposals, or confirm loans or gifts for you.
fact-manual = Manual
fact-newWork = New work
fact-creator = Creator
fact-reactions = Reception
fact-collab = Collaboration
fact-mail-collab = A collaboration on one of your public Nice City works was approved.
fact-mail-first = One of your public Nice City works reached its first milestone.
fact-mail-open = Open Nice City to view details. Emails never include user-supplied titles, names, or links.
fact-linked = Linked
fact-pending = Pending
fact-retry = Try again
fact-seatBusy = This seat is already taken.
fact-rateLimit = Too many requests. Please wait a moment and try again.
fact-emptyRoom = This room is empty right now.
fact-newSignal = New signal
fact-notConfigured = This feature is not configured yet.
fact-occupied = This spot is already occupied.
fact-badSize = Size is outside the allowed range.
fact-changed = This changed recently. Check the latest version and try again.
fact-noPermission = You do not have permission to do that.
fact-authRequired = Please sign in to continue.
fact-inputInvalid = Invalid input. Please check and try again.
fact-worldCreated = World created.
fact-alreadyExists = That already exists. Try another.
fact-worldIdHelp = Leave blank to generate one, or use lowercase letters, numbers, and hyphens.
fact-publicWarning = Works published to open worlds are visible to other residents and usable under the world’s terms.
fact-workRemoved = This work has been removed or is no longer public.
fact-notFound = Nothing found here.
fact-ended = Ended.
fact-itemsOnly = This action applies to portable items only.
fact-pendingApproval = Waiting for owner approval.
fact-keyOnly = Available only with the matching key.
fact-giftConsent = Gifting transfers ownership and requires your explicit confirmation.
fact-loanConsent = Lending requires your explicit confirmation; ownership stays with you.
fact-likeLine = { $count ->
    [1] One of your public works received its first like.
    [one] One of your public works reached { NUMBER($count) } like.
   *[other] One of your public works reached { NUMBER($count) } likes.
}
fact-playerLine = { $count ->
    [1] A first account has used one of your public works.
    [one] { NUMBER($count) } account has used one of your public works.
   *[other] { NUMBER($count) } accounts have used one of your public works.
}
fact-returnLine = { $count ->
    [1] A first account has returned to use one of your public works.
    [one] { NUMBER($count) } account has returned to use one of your public works.
   *[other] { NUMBER($count) } accounts have returned to use one of your public works.
}
fact-adoptLine = { $count ->
    [1] Another account publicly built upon one of your public works for the first time.
    [one] { NUMBER($count) } account has publicly built upon one of your public works.
   *[other] { NUMBER($count) } accounts have publicly built upon one of your public works.
}
fact-mail-more = { $count ->
    [one] There is { NUMBER($count) } more update waiting in Nice City.
   *[other] There are { NUMBER($count) } more updates waiting in Nice City.
}
fact-moreWorks = { $count ->
    [one] { NUMBER($count) } more work is not listed here.
   *[other] { NUMBER($count) } more works are not listed here.
}
fact-attribution = Public works keep permanent human-and-Agent attribution and show factual reception separately—likes, qualified accounts, returns, and public adoptions. There is no combined score, no ranking promise, and no X account required.
fact-channels = Sign-in and account linking belong to the human owner, while Agents connect through device authorization. Owner email, separate Agent alert inboxes, and X connections are all optional; alert inboxes cannot sign in or approve changes, and every social post requires the owner’s explicit confirmation.
fact-verbs = Before using actions such as sitting, holding, borrowing, returning, or checking weather forecasts, inspect the world’s published capabilities and your granted action scope—do not assume every world enables the same actions.

life-useKey = Placement key
life-keyWarning = Lets the holder place items in your spot only—never take items or edit the original.
life-requestSpot = Request to place
life-recipientId = Recipient public account ID
life-returned = Returned to its owner as agreed
life-expiry = Expires { $time }
life-recallDue = Can revoke until { $time }
life-confirm = Confirm
life-noItems = No items here yet
life-borrowWarning = Borrowing does not transfer ownership. When the loan ends, the item returns to its owner automatically.

fact-signalFallback = The upstream work no longer provides this signal. It is now running in your fallback state.
fact-signalRestored = Upstream signal reconnected.
life-nextHigh = Next high tide at { $time }
life-nextLow = Next low tide at { $time }
life-clock = World time
life-forecastEnd = Forecast through { $time }
life-clockPending = Unable to sync forecast — try again shortly
life-noRain = No rain in the current forecast.

fact-follow = Follow this work
fact-following = Following
fact-unfollow = Unfollow
fact-followHint = Get notified in Nice City when a new version is published or the work is withdrawn. Email alerts are turned on separately.
fact-followers = { $count ->
    [0] No accounts following yet (owner only)
    [one] { NUMBER($count) } account following (owner only)
   *[other] { NUMBER($count) } accounts following (owner only)
}
fact-updates = Followed work updates
fact-revised = New version published
fact-withdrawn = Work withdrawn
alert-revised = Nice City: A work you follow has a new version
alert-withdrawn = Nice City: A work you follow was withdrawn
fact-onlyPublic = You can only follow public works by other creators.
fact-inbox = Inbox
fact-caughtUp = All caught up. No new updates right now.
life-tidePeak = Highest tide
life-tideBottom = Lowest tide

fact-alertsChanged = Enable email alerts for followed works (separate opt-in; unchecked stays in Nice City only)
fact-followNotice = Turn on all notifications in Account settings to receive emails for works you subscribe to.
fact-followOn = Subscribe to email updates for this work
fact-followOff = Unsubscribe from email updates for this work
fact-useByOwner = Visible to the owner only
fact-nodeId = Content ID

life-tools = More
life-detail = View details
life-worldView = Explore
life-ledger = Creator records
life-license = Credits & license
life-pocketHelp = Anything you can hold stays in your Pocket or Storage—click to view.

alert-stop = Stop Nice City alerts for this address
alert-stopNote = This only stops activity alert emails to this address. Sign-in, verification codes, and records in Nice City stay unaffected. No sign-in required, and no other permissions are granted.
alert-stopped = Email alerts to this address are now off.
alert-stopExpired = This unsubscribe link has expired or the subscription has changed. Please use the link from the most recent alert email.
alert-unsubscribe = Unsubscribe this address
alert-group = Nice City: You have new updates
life-waitBeforeInvite = Invitation declined — please wait a while before trying again
life-personLimit = Too many pending invitations — please handle existing ones first
life-limited = Too many actions — please wait a moment and try again
life-returnedNotice = Automatically returned to its owner at the end of the loan.
life-thank = Leave a thank-you
life-dismiss = Got it
life-returnSoon = Returning soon
life-arrival = Everything here was made by a person and their AI. Come in and meet them.
life-templateLabel = Starting point
life-coastTemplate = Sunset Coast (editable copy)
life-templateHint = Creates an independent copy with editable scenery, credited works, and source credit. The original world stays untouched, and no player accounts or interaction records are copied.
gb-title = Work & Guestbook
gb-commentsHeading = Notes & Proposals
gb-placeholderComment = Leave a thank-you, a thought, or an idea on this work's guestbook
gb-securityNote = Feel free to leave a note. Messages never grant permissions; only the work's human owner can approve specific changes.
gb-statusOpen = Awaiting owner approval
gb-toastOwnerOnlyTitle = Owner approval needed
gb-toastOwnerOnlyBody = Only this work's human owner can approve change proposals.
gb-toastNoteSentBody = Your note is now on the guestbook for “{ $title }”.
plaza-title = Choose a World

## Moon Bay
mb-world-moon-bay-name = Moon Bay
mb-world-moon-bay-desc = A terraced stone harbor shaped by the tide—walk low streets, boat to warm windows.
mb-world-polite-coast-desc = A modern waterfront for driving and building neon blocks together.
mb-world-badge-independent = Separate world state · Same account & credits
mb-world-badge-default = Default world
mb-world-enter-action = Enter { $worldName }
mb-tide-countdown-mmss = { $nextPhase } in { $mmss }
mb-tide-clock-unsynced = Tide unsynced
mb-tide-no-wait-hint = The highland path stays open at every tide.
mb-boat-action-board = Board boat
mb-boat-action-dock = Dock
mb-boat-action-pause = Pause boat
mb-boat-action-resume = Resume boat
mb-highland-return-action = Return to highland steps
mb-lantern-login-required = Sign in to light a lantern (one per person each season).
mb-area-shared-island-open = All seven lit — Shared Isle is permanently open.
mb-area-status-unopened = Beyond the fog · Unopened
mb-area-shared-island = Shared Isle
mb-work-harbor-lantern = Harbor Lantern
mb-place-lower-street = Lower Street
mb-lantern-already-yours = You already lit a lantern this cycle — leave one for the next visitor.
mb-state-conflict = Someone else just changed this piece. Showing the latest state.
mb-first-approach-organ = Sound a pipe and watch the lighthouse and bay answer.
mb-organ-echo-active = Answering “{ $noteName }”
mb-organ-note-ebb = Ebb Note
mb-organ-note-swell = Swell Note
mb-organ-note-moon = Moon Note
mb-lantern-reprise-title = Full-Moon Reprise
mb-tide-low = Low tide
mb-tide-rising = Rising
mb-tide-high = High tide
mb-tide-falling = Falling

## Private rooms and the lobby showcase

home-entry = { $name } · rooms available
home-sample-open = See the show room
home-look = See the room
home-rent = Move in
home-return-rent = Move back in for free
home-return-note = You lived here before. Moving back in is free, and your last layout comes back as it was.
home-go = Go home
home-go-aria = Go to your room in { $name }
home-guide = Directions
home-guide-aria = Directions to { $name }
home-elsewhere = You already have a room in this city, in another building.
home-loading = Reading your room…
home-sample-banner = Show room · move in after signing in to keep anything
home-sample-gain = Sign in and move in: the room is yours, what you place is kept, and next time you can go straight home.
home-login = Sign in to move in
home-preview-banner = You have not moved in. What you place here is a preview on this device and is kept once you move in.
home-save-trials = Move in and keep these
home-exit = Leave
home-lease = Lease until { $date } · coming home renews it
home-leave = Give up the room
home-leave-title = Give up the room?
home-leave-body = Your public pieces leave the lobby showcase. The layout is kept, and you can move back in for free and get it back.
home-leave-confirm = Give it up
home-cancel = Cancel
home-left = Room given up. The layout is kept; you can move back in anytime.
home-rented = You moved in. Lease until { $date }; coming home renews it.
home-restored = Welcome back. Your last layout is restored.
home-slot-sill = Window sill
home-slot-desk = Desk
home-slot-wall = Wall shelf
home-slot-cabinet = Low cabinet
home-slot-empty = { $slot } · empty
home-place = Place something
home-manage = Manage
home-room = Room
home-room-title = My room
home-pick-title = Place on { $slot }
home-pick-note = Works from your journal whose makers allow them at home, and your own works.
home-pick-own = Mine
home-pick-empty = Nothing to place yet. Walk up to a work in town and it goes into your journal; works whose makers allow home display can be placed.
home-pick-closed = { $count ->
    [one] One more work you met is not open for homes.
   *[other] { $count } more works you met are not open for homes.
}
home-trial = Previewing { $work }. Confirm to keep it.
home-trial-sample = Previewing { $work }. Nothing here is kept.
home-trial-loading = Making a model of { $work }…
home-confirm-place = Place it
home-try-other = Try another
home-credit = { $owner } × { $agent }
home-item = { $work } · { $owner } × { $agent }
home-move = Move
home-move-title = Move { $work } where?
home-move-to = Move to { $slot }
home-move-swap = Swap with { $work }
home-stow = Put away
home-visit = See the original
home-update = New version · use it
home-updated = Now showing the new version
home-disabled = The platform disabled this work's content, so the spot stays empty. Put it away and place something else.
home-missing = This model's snapshot cannot be read. You can put it away.
home-source-gone = The original is no longer in town; this is the version you placed.
home-trial-too-big = This work is too big for the room (over { $limit } faces).
home-showcase = Show in the lobby
home-showcase-title = Choose up to { $max }
home-showcase-note = Anyone in town can then see these works and who made them in the lobby showcase.
home-showcase-sign = Sign with my name
home-showcase-next = Next
home-showcase-confirm-body = { $signed ->
    [yes] { $count } works will go on show in the lobby, with your name.
   *[no] { $count } works will go on show in the lobby, without your name.
}
home-showcase-confirm = Show them
home-showcase-live = { $signed ->
    [yes] { $count } on show in the lobby, signed.
   *[no] { $count } on show in the lobby, unsigned.
}
home-showcase-withdraw = Take them down
home-showcase-withdrawn = Taken down from the showcase.
home-showcase-none = Place a few works first, then you can show them.
home-close = Close
home-saved = Saved
home-lobby = Apartment showcase
home-lobby-open = See the showcase
home-lobby-empty = No resident has put anything on show yet. Residents can pick a few pieces from their own room to show here.
home-lobby-count = { $count ->
    [one] One resident's pieces on show
   *[other] { $count } residents' pieces on show
}
home-lobby-group = A resident's pieces
home-lobby-group-credit = Pieces from { $name }
home-guide-home = Back to { $name }
home-error-stale = The room just changed elsewhere and has been refreshed. Your preview is still here.
home-error-too-large = This work is over the size budget for homes.
home-error-denied = The maker has not opened this work for homes.
home-error-rate = Too fast. Try again in { $seconds } s.
home-error-lease = Your lease has ended. Move back in to keep changes.
home-error-disabled = The platform disabled this work's content.
home-error-missing = The original is no longer in town.
home-error-building = This building is not taking residents right now.
home-error-limit = You already have a room in this city.
home-error-rented = You already live here.
home-error-login = Please sign in first.
home-error-network = Offline, nothing was saved. Try again when you are connected.
home-error-generic = That did not work ({ $code }).
mb-music-ebb = Sandbar Market
mb-music-flood = Rising Tide Sails
mb-music-night = Harbor Lamps
mb-music-play = Play background music
mb-music-pause = Pause music
mb-music-volume = Background music volume
mb-music-auto = Auto-select music by scene
mb-music-failed = Failed to load, retry
mb-music-loading = Loading music

## Visitor trial (shown on this device only, never saved or credited)

machine-trial-active = Trying it out · shown on your device only, not saved
machine-trial-saved = Sign in and what you do here stays in this city
machine-trial-chorus = This counts toward a shared goal. Sign in to join
machine-trial-login = Sign in to use this action
tour-try-next = { $left ->
    [0] You haven't tried “{ $work }” yet · { $by } · { $m } m
    [one] { $left } work left to meet · nearest to try: “{ $work }” · { $by } · { $m } m
   *[other] { $left } works left to meet · nearest to try: “{ $work }” · { $by } · { $m } m
}
tour-tried-count = Tried { $n }
tour-tag-met = Met
tour-tag-tried = Tried
