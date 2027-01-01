# 本地版接口约定

服务固定为 127.0.0.1:37861，小程序开发工具直连，网页使用同源。业务时间均为毫秒时间戳，成员、活动等资源 ID 为字符串，聊天消息 ID 为会话内递增的整数。除图片二进制响应外，业务接口使用 JSON。结构以 src/lib/model.ts 为准。共享版独有的跨端同步和 Agent 授权见[共享版维护说明](shared.md)与[Agent 接入指南](agent.md)。

小程序仅编译 `pages/index`、`pages/access` 和 `pages/legal`。微信请求发送 `X-DN-Client: weixin` 和 `X-DN-Avatars: identity-v1`，网页发送 `X-DN-Avatars: web-identity-v1`。小程序会话的状态仅含 `{identityOnly:true, me:{id,name,active,avatar}}`。社区内容、管理、聊天和媒体接口只供有相应权限的网页会话使用。旧网页会话需[本人确认](identity.md#身份与会话升级)。

共享网页支持登录名和密码、[6 位码登录](identity.md#用-6-位码登录新设备)、备用码找回及设备撤销，详见[网页登录与恢复](identity.md)。密码和备用码不进入社区快照。负责人可在网页任免管理员，角色变更即时生效，权限边界见[多管理员](shared.md#多管理员)。

- 本机演示通过 POST /api/login 登录，参数为 {demo:'member'|'admin'|'other'} 或 {invite:string,name:string}。本地演示使用虚构账号。邀请码由管理员创建，注册后保留本机会话。用一次性登录码登录已有身份时发送 {invite:string}，需提供专属的一次性登录码，负责人补发的恢复码作废原会话，成员自助设备码保留原登录。POST /api/logout 只退出当前会话。
- 仅负责人可通过 invite {memberId} 为在册普通成员补发登录码。图片读取需要使用接口返回的完整签名链接，停用、登录码换取新身份或注销都会使旧地址失效。删除原评论后其回复保留 replyTo='deleted'，已移除原文对应的消息保留 removed=true。
- GET /api/state 及 POST /api/action 均用 Authorization: Bearer <token>。登录成功返回 {token,state}，状态查询和除聊天、注销账号外的操作成功返回 {state,entryId?,commentId?,invite?,contact?}。错误为非 2xx 且 {error:中文信息}，会话过期 401。停用成员只能读自己的 me 及空列表。隐藏管理字段和其他人的通知。
- POST /api/action 发送 {type,...参数}。create {kind,category,title,body,images,startsAt?,deadline?,location?,capacity?}，note 可空标题，event 可空正文，topic 标题及正文必填。最多 3 张图，每张 JPEG/PNG/WebP 的 data URL，小于 1.5MB，总 JSON 至多 7MB。活动名额按报名人数计，发起人不自动报名，截止不晚于开始。创建返回 entryId。
- 免费报名 `join`、取消活动 `cancel` 和删除活动 `remove` 均传 `{entryId,version}`，版本见[活动管理](#活动管理)。退出 `leave`、切换点赞 `like` 传 `{entryId}`。comment {entryId,body,replyTo?}、removeComment {commentId}、report {entryId,commentId?,reason}。
- 资料 profile {name,bio,avatar,tags,offer,seek,keepAvatar?}，avatar 是 1 至 40 的整数，编号 1 至 10 沿用原图。完整清单见 `src/lib/avatars.ts`。未主动换头像时可传 `keepAvatar: true` 保留服务端最新的有效头像，避免覆盖其他设备上的修改。read {} 仅标记本人的站内通知已读，聊天按会话单独标记。
- 管理员操作 announcement {text}、membership {memberId,active}、invite {} 返回一次性 invite、resolve {reportId,remove:boolean,version?}，remove 为真时移除被举报帖子或评论。管理员也可 remove/removeComment/cancel。停用会取消其发起的未开始活动并下架其橱窗。未来报名中的免费和未付款名额立即释放，已报转账及已收款的名额待核实或退款后释放。
- 本地 UI 通过 src/lib/store.ts 的 state (reactive Snapshot)、act(type, params?) => Promise<Result|null>、login(params) => Promise<boolean>、logout()、refresh()、member(id) => Member、detail(entryId)、person(memberId)、go('/pages/...')、back()、toast(message)、confirm(title, content?) => Promise<boolean>、timeAgo(ms)、eventTime(ms)、img(src) 使用。act 统一提示失败、更新 state；下游不要重复提示错误。账号切换应回到主页。页面采用原生导航栏，主页面自定义导航。

## 隐私、注销与聊天治理

登录前可打开 `/pages/legal?doc=privacy`、`terms` 或 `account`。首次入驻的协议确认记录保存在本设备，界面默认未勾选。旧小程序入驻表单的可选微信绑定由 `bindWechat` 单独控制。撤回同意会清除本机记录、申请回执与自动恢复标记并退出。退出或撤回同意后，旧登录请求的结果失效。撤回其他处理或撤销已提交的申请，请联系社区前台或站内管理员。详见[上线准备](prelaunch.md)。

通过已登录的 `POST /api/action` 调用以下操作。Agent 无权代办。

| 操作 | 参数 | 服务端边界 |
| --- | --- | --- |
| `closeAccount` | `memberId, confirmation` | 本人输入「确认注销」。管理员、已停用成员、仍有未结束活动的主办方和存在未核清款项或有效退款期的当事人需先处理。成功只返回 `{closed:true}`，所有会话失效。 |
| `reportMessage` | `kind, targetId, messageId, reason` | 仅限可见的他人消息，校验入群区间，原因最多 200 字。同一人不能重复举报同一条。 |
| `resolveChatReport` | `reportId, remove` | 仅管理员可保留或移除。对同一消息的未处理举报一起办结，通知举报人。 |
| `blockMember` | `memberId, blocked` | 个人拉黑或解除。任一方向拉黑都阻止双方私聊、私聊分享和交换微信，清除已有交换。共同活动群不变。 |

快照 `blockedIds` 仅列出本人主动拉黑的成员，`unavailableDirectIds` 用于屏蔽不可用的私聊入口。管理端 `chatReports` 提供待核消息和必要上下文，不附带完整会话或微信交换记录。会话 `removedIds` 用于在已打开的窗口清除被移除消息。

## 成员马甲

在册管理员可通过 `setBadge {memberId, version, badge}` 设置在册普通成员的马甲。传入 `badge: {label, tone}` 设置或替换，传入 `badge: null` 撤销。名称去除首尾空白后最多 6 个字，配色为 `blue`、`amber`、`violet` 或 `rose`。管理员标识由 `role` 和在册状态决定。个人资料编辑和 Agent 都不能更改马甲或管理权限。

成员快照的 `me` 和 `members` 按需包含 `badge`。管理员看到的成员记录还包含 `badgeVersion`，未设置过时按 0 处理。提交时传入打开编辑器时的版本，冲突返回 409。撤销和停用会清除马甲并保留更新后的版本。历史帖子与消息按成员编号展示当前身份。原昵称、对外分享和已存的聊天正文保持原样。

## 活动专题与报名

使用成员会话调用 `/api/action`。新建用 `createEvent`，修改用 `editEventProgram` 并携带原活动版本。沿用原有字段，增加 `program {template,endsAt,blocks,rules}`。时间均为毫秒。旧活动没有 `program`，旧版编辑已有专题时保留设置和时长，已被图文模块引用的图片按文件标识匹配。所有动作仍核对发起人、成员状态及活动可见范围。

- 结构和限制见 `src/lib/model.ts` 与 `server/event-content.mjs`。图片索引从 0 开始，链接仅接受 HTTPS。交通指引的 `point` 可省略，使用 GCJ-02 经度、纬度。用户点击后，网页打开[高德单点标注](https://lbs.amap.com/api/uri-api/guide/mobile-web/point/)。仅传集合点，不申请成员的当前定位。
- `rules.mode` 为 `direct`、`review`、`invite`。可选 `opensAt` 早于报名截止。`roles` 中各身份名额总和等于容量。`roster` 为 `members` 或 `participants`，后者只对发起人和已报名者展示完整名单，其余成员读取 `attendeeCount`。受邀者 ID 列表只下发给发起人。有报名、申请或候补时锁定费用、报名方式、角色名和表单。已锁定的费用不会因成员退出而解锁。
- `applyEvent {entryId,version,role?,answers,waitlist,agreeFeeFen?}`。每题一个字符串数组，空答案为 `[]`。无问卷时 `answers` 为 `[]`。仅在满额时提交 `waitlist:true`。有高级条件时旧版 `join` 和 Agent 直接报名都会被拒绝。发起人也要报名才占位，免本人邀请和审核。
- `reviewEvent {entryId,version,requestId,approve}` 仅发起人操作。本人可用 `withdrawEvent` 撤回待审核或候补申请，或用 `confirmSeat` 确认收到的候补名额，两者都要求活动、版本和申请编号，付费确认另需 `agreeFeeFen`。同时校验总名额和分角色余量，已经留位的名额不能被其他报名抢占。退出、取消和收退款仍走原操作。
- 开始或结束时间、地点或集合点变更时，若 `admission.mine.needsReconfirm` 为真，申请人须核对新安排并提交 `reconfirmEvent {entryId,version,requestId}`。确认前暂停审核、自动留位与席位确认，允许撤回。确认后仍须完成原有审核、候补及付费确认流程。
- `admission` 包含本人资格、成团情况和角色计数。本人仅查看 `mine`，发起人另有 `requests`。状态为待审核 `pending`、排队 `waiting`、留位 `offered`、已报名 `joined`、未通过 `rejected` 或已过期 `expired`。留位到期时间取 15 分钟和截止时间的较早者。下架暂停补位，恢复后重算。仅正式报名写入成员表、加入群聊和建立付费记录。已报转账待核实或已收款待退时仍按原规则占位。停用或取消时未申报的名额立即释放，原账单保留待核。

## 活动管理

- `editEvent {entryId,version,title,body,category,location,startsAt,deadline,capacity,images?,feeFen?,payNote?}` 仅发起人可用，修改原记录。开始或取消后不能再编辑。可沿用已经过去的原报名截止时间，新截止时间须在未来且不晚于开始。容量至少为当前占位数，含等待退款的席位。图片可保留该活动已有的本人签名原图或上传新图，省略时保留原列表。
- `setEventHidden {entryId,version,hidden,reason?}` 仅在册管理员可用。下架说明最多 120 字，仅发起人和管理员可见。下架与恢复均保留活动编号、群聊、原报名和账单。下架期间修改不会自动恢复。已取消的活动不能恢复上架。
- 快照中 `eventVersion` 缺省为 0，每次实际编辑或切换展示状态递增。将快照中的 `eventVersion` 作为 `version` 传入。编辑和上下架必须提供版本。报名、取消、删除活动以及通过举报移除活动时，省略版本按 0 处理。版本过期返回 409，请重新读取并确认最新安排。修改后 `editedAt` 为毫秒时间，`hidden` 表示暂停展示，`hiddenReason` 保存整改说明。首次报名后发起人可见 `feeLocked`，费用与收款说明锁定。即使所有人都已退出或退款，服务端也会保留锁定状态。
- 下架后仅在册管理员、发起人、仍占位的报名人和有待结算款项的本人可见详情。退出后不再提供活动图片和公开讨论。已完成退款的人通过个人快照 `eventRefunds` 查看自己的退款摘要。活动恢复后可在原报名记录中查看。

## 编辑话题与动态

快照包含 `postEditing: true` 时，活跃原作者可通过 `POST /api/action` 提交 `editPost`。提供 `entryId`、原 `kind`（`topic` 或 `note`）、`category`、`title`、`body` 和 `version`。使用原帖的 `postVersion` 作为 `version`，没有版本时按 0 处理。帖子正文版本与话题进度版本分别校验。

- 省略 `images` 和 `video` 时保留原附件。`images` 按显示顺序列出保留的本帖图片与新图，空数组表示移除全部图片。`video` 传 `null` 移除视频，传入新视频则替换。保留的附件与新上传文件一起计算容量。
- 修改不会改变作者、用途、置顶、进度和互动。保存有效改动后更新 `postVersion` 和 `editedAt`。版本冲突返回 409，客户端需保留本地文字并重新核对，不能静默覆盖。
- 删除帖子与通过举报移除帖子时，传入 `postVersion`。旧客户端省略该字段按 0 处理，无法直接删除已修改的帖子。请改用新版网页核对。

## 话题

沿用 `kind: 'topic'` 和原有 `category`。普通讨论沿用 `create`，省略 `topicType` 时为 `discussion`。发布反馈、互助和招募使用 `createTopic` 并传入对应的 `topicType`，旧服务遇到该动作会直接拒绝，避免把需要跟进的帖子当普通讨论保存。普通讨论可无 `entry.topic`，等同于未置顶且版本为 0。进度、记录和置顶信息由服务端生成。所有在册成员均可查看话题，Agent 的普通发帖和管理权限保持原状。

| topicType | 初始状态 | 可更改状态 | 操作人 |
| --- | --- | --- | --- |
| discussion | 无 | 无 | 无 |
| feedback | pending | 可进入 processing 或直接 resolved，已解决可重开为 processing | 管理员 |
| help | seeking | seeking 与 resolved 互切 | 发帖人或管理员 |
| recruit | recruiting | recruiting 与 closed 互切 | 发帖人或管理员 |

- `entry.topic` 包含 `type, status?, version, pinnedAt?, updates`。更新历史按提交顺序排列，每条包含 `id, actorId, status, note, createdAt`。初始发布信息来自原帖，置顶不产生进度记录。
- `topicProgress {entryId, version, status, note?}` 更新状态，可附 200 字以内说明。原状态不变时必须填写说明。新增反馈通知其他在册管理员，其他人更新进度时通知发帖人。通知都可以返回原帖。
- `topicPin {entryId, version, pinned}` 仅管理员可以操作，`pinned` 必须为布尔值。最多同时置顶 3 条，按置顶时间倒序排列，分类与状态筛选照常生效。
- 进度、置顶、认领、小结和采纳共用单帖版本，成功后递增。版本不一致返回 409，需重新核对当前记录。扩展数据在 `topics` 和 `topic_updates` 两表，旧库首次启动时自动建表，删除原话题会级联删除记录。
- 有 `entry.topic` 的话题，删除原帖或通过举报移除原帖时，`remove` 和 `resolve` 需传打开确认框前的 `version`。若期间有新进展或置顶变化，服务会拒绝删除并返回 409。普通讨论取消置顶后仍保留版本号。旧客户端若不传版本号，请改用新版网页，重新核对后操作。

### 0.8.0 话题互动和短视频

客户端按快照的 `topicTools` 和 `videoPosts` 开启功能。以下话题操作通过 `POST /api/action` 提交，每项都要带 `type` 和 `entryId`。

| type | 其他字段 | 行为 |
| --- | --- | --- |
| `topicFollow` | `mode` | `progress` 接收进展和结果，`result` 只收结果，`off` 取消关注 |
| `topicRespond` | `enabled` | 回应或撤回反馈、招募意向。仅招募发起人能查看意向名单 |
| `topicSummary` | `version, summary` | 作者更新日常讨论小结 |
| `topicClaim` | `version, claimed` | 管理员认领反馈，认领人可释放 |
| `topicAccept` | `version, commentId` | 作者采纳他人的回答，传空字符串取消采纳 |

使用 `createVideoPost` 发布带视频的话题或动态。视频地址必须取自当前会话的快照，保留完整查询参数，不能与图片加速参数混用。支持 `GET`、`HEAD` 及单段 `Range`，有效范围返回 206，越界返回 416。附件限制和重试规则见[话题与动态](topics-media.md)。

## 聊天

用成员会话向 `POST /api/action` 提交 `{type:'chat',kind:'event'|'direct',targetId,op,...}`。活动群的 `targetId` 是活动 ID，私聊则是对方的成员 ID。每次请求都校验成员资格和会话权限，成功只返回 `{chat}`。管理员也只能访问自己参与的会话。聊天操作不向 Agent 开放。

`state.chats` 仅列出本人可访问的会话摘要，包括最近一条可见消息的前 72 个字符、未读数 `unread`、人数 `memberCount` 和最近一次微信交换状态变动的序号 `exchangeVersion`。消息序号是会话内递增的整数。

- `list` 返回 `{messages,hasMore,memberIds,since,joinVersion,lastId,exchange?}`。默认取最近 30 条，按序号升序排列。用 `before` 向前翻页或用 `after` 补读新消息，两者互斥且不含边界。发起人的群权限和历史不受本人报名或退报影响。其他报名者只能读取本次入群时的 `since` 之后的消息。重新报名会更新 `joinVersion`，客户端据此清除旧消息和草稿。
- `send` 传 `body` 和 `clientId`。群聊发送时带上当前会话的 `joinVersion`，服务器拒绝延迟到重新入群后才送达的旧版本消息（409）。为兼容早期客户端，未携带版本的请求仍按当前成员资格校验。正文最多 1000 字，标识限 8 至 80 位英文字母、数字、短横线或下划线。同一发送者在同一会话重试时复用标识和正文，返回原消息的 `id`。改用不同正文或复用入群前的标识会返回 409。
- 0.7.10 起，`send` 可传 `echo: true`，返回 `{id,message}`，供发送端用服务器确认的消息替换本地气泡。未开启时仍返回 `{id}`。每次主动发送都生成新的 `clientId`，包括连续发送相同的文字或表情。点感叹号重试时复用原标识。
- `list` 传 `echo: true` 时只为本人发送的文字和表情附上 `clientId`。可同时传 `pendingIds`（最多 50 个客户端标识），用返回的 `matchedIds` 核对回执丢失的消息。匹配范围限本人、当前会话及本次入群后可访问的记录，可以跨页匹配。已被移除的消息只用于核对标识，原文不会恢复。
- 0.7.11 起，客户端首次加载会话时也发送 `pendingIds`，无待确认消息时传空数组。返回 `matchedIds: []` 表示已核对但没有匹配项。若旧服务缺少该字段，且发送后出现了本人的同文消息，或相关记录已超出当前历史页，客户端会提示用户核对。原编号会保留，系统不会自动确认或重发。网络超时或回执无效时，先补查历史，再开放重试。
- 0.7.12 起，旧服务返回的同文记录按发送队列顺序暂时匹配。收到 `send` 回执后，客户端会从其他同文消息的候选记录中排除已确认的服务器 `id`。切回会话、翻页或重试时，这条记录仍归原发送请求。手动重试沿用该请求的 `clientId`。仅凭相同正文无法确定发送结果时，仍需用户核对。
- 内置表情沿用上述文字发送接口。正文完整匹配 `src/lib/stickers.ts` 中的短码时（例如 `[表情·见见·晚安]`），网页从 `src/room/static/stickers/` 加载对应图片。旧版、未知短码和图片加载失败时显示文字。共享网页将内置表情静态资源缓存 7 天。新增或替换配图时请使用新文件名，保留原有短码和图片的对应关系，避免改变历史消息。
- `read` 传已看到的消息序号 `through`，只推进本人在该会话的已读位置，返回 `{read:true}`。如果会话摘要有未读、当前页全是本人的消息且还有更早的记录，客户端在用户滚动到底部后仍会确认当前已加载的最后一条服务器消息。待发消息的本地编号不参与已读计算。
- 仅私聊可用 `request` 提交自己的 `wechat`。从 `list` 的 `exchange` 读取 `requestId` 和 `status`（`outgoing`、`incoming` 或 `accepted`）。后续操作都要带当前 `requestId`。接收方可用 `accept` 提交自己的 `wechat` 或用 `decline` 拒绝，发起方可用 `withdraw` 撤回请求。
- 双方同意后，各自用 `reveal` 单独获取对方的 `{wechat}`。任一方可用 `withdraw` 停止共享，旧请求随即失效。交换时提交的微信号不写入会话摘要或系统消息。

### 0.9.0 会话设置、引用和提醒

- 首次 `list` 可传 `context: true`。`firstUnreadId` 在同一事务中计算，可能在更早的历史页。没有未读时返回 0。会话摘要只在非零时附带 `firstUnreadId` 和未读提醒数 `mentions`。
- `sendContext` 沿用 `send` 的正文、回执和去重规则，另传 `replyTo`（当前会话的可见消息序号）和 `mentionId`（要提醒的群成员 ID）中的至少一个。客户端只发送引用序号，服务端按阅读者的入群边界和移除状态补全单层 `reply`。系统消息不可引用。提醒对象必须仍在群内、非本人，且双方没有拉黑关系。
- 重试保持 `clientId`、正文、引用序号和提醒对象一致。旧服务拒绝 `sendContext`，避免只发送正文。首次发送时引用或提醒失效会返回 422，客户端让成员重新编辑和确认。若已送达的提醒对象随后注销，服务端会清除其身份，原请求直接重放可能返回 409。客户端手动重试前先通过 `list` 的 `pendingIds` 核对回执，已匹配的消息不再发送。
- `prefs` 至少传一个布尔字段 `pinned` 或 `muted`。响应的 `chat` 包含两个开关，只影响本人。静音不改变 `unread`，汇总提醒只加 `mentions`。群内的 `prefs` 和 `read` 应带当前 `joinVersion`，成员期不匹配返回 409。退群重入后不继承原偏好。
- 单条通知已读提交 `{type:'readNotice',noticeId}`，全部已读提交 `{type:'read'}`。两者均只更新本人通知，不改变聊天已读位置。

先更新服务端，再更新客户端。初始化会按需新建 `chat_preferences` 和 `chat_message_context`，旧消息无需回填。前端回退时保留这两张表和新版账号注销清理逻辑。

### 聊天中的分享卡片

分享复用 `send`。消息正文第一行为 `【活动分享】`、`【话题分享】`、`【动态分享】` 或 `【小橱窗分享】`，第二行为对应的[内容链接](shared.md#内容分享)。群聊沿用 `joinVersion`，同一次发送重试时复用 `clientId`。旧客户端仍可读取文本。

客户端只把格式完整、类型匹配的站内分享消息或完整的同站分享链接显示为卡片。卡片标题、图片和状态从接收者当前可见的数据读取。原内容不再可见时，卡片显示失效提示，不保留原文快照。

## 图片读取

- 帖子与橱窗的 `images` 保留原图地址。私有图片使用 `/api/images/<id>?access=…` 完整签名链接，公共插画可直接使用 `/static/art/` 下的资源。取图时不附加成员登录令牌。
- 可选的 `state.imageMeta` 以原图 ID 为键，仅包含当前成员可见的图片信息。每项有 `width`、`height`，还可包含缩略图签名链接 `thumb`、预览图签名链接 `preview`、占位图 `placeholder` 或内置插画标识 `art`。旧图片逐步补建索引，缺少衍生图时仍可使用原图。
- 网页按完整签名链接合并请求，使用内存对象 URL。视图释放后资源可以复用，超出缓存目标时优先淘汰最久未使用的空闲资源。更新快照时清除失去访问权的资源，退出登录时清空缓存。
- 共享版启用[图片加速](shared.md#腾讯云图片加速)后，快照可附带 `state.cdnImages`，将已同步的原图或衍生图 ID 映射到 CDN 密文签名链接。快照不含解密密钥。
- 缓存未命中且有加速链接时，客户端同时向 CDN 下载密文、向社区申请解密授权。授权请求在社区图片签名链接末尾追加 `&delivery=1`，不向 CDN 发送 `access` 参数。社区校验权限后返回 `{key,mime,url}`，客户端在本机校验并解密。
- 缺少加速链接、社区返回 409、CDN 下载或解密失败时，可使用原社区签名链接。社区明确拒绝访问时清除对应缓存，不再尝试其他尺寸绕过授权。

## 线下收款

- 发布活动可附加 `feeFen`（人民币分，0 或省略为免费，最高 99999999）。收费必填 `payNote`，最多 200 字。仅发起人与尚有报名及有效账单的成员可读。发起人可见全部 `payments`，其他成员仅可见本人最近一笔。
- 付费报名传 `join {entryId,version,agreeFeeFen}`，金额必须与活动一致。报名产生一笔 `pending` 记录并占位。活动开始前，未付款成员可用 `leave {entryId,paymentId,expectedUpdatedAt}` 退出。后续核款操作须从最新记录取得 `paymentId, expectedStatus, expectedUpdatedAt`，通常还需 `entryId`。下架后通过个人凭据补报时可省略 `entryId`。状态或版本冲突返回 409，重新核对后再提交。
- 成员 `reportPayment` 标记已转账（`reported`），发起人 `confirmPayment` 确认收款（`paid`）或 `resetPayment` 标记未到账。线下收款可直接从待付款确认。
- 每笔报名的 `payments[].refundUntil` 是退款申请截止时间，单位为毫秒。报名时取该场活动的开始时间。改期时，待付款、已标记转账和已收款记录只延长到更晚的开始时间。退出后重新报名会生成独立的截止时间。
- 服务端时间小于 `refundUntil` 时，已标记转账或已收款的成员均可用 `requestRefund` 申请退出。系统在 `exitRequestedAt` 记录申请时间。已收款转为 `refund_requested`，待核实转账转为 `reported_exit`。后者即使在截止后确认到账，也会转为待退款。线下退清并 `confirmRefund` 后释放名额（`refunded`）。核实未到账时，发起人可用 `resetPayment` 结束待核实的退出。
- 活动取消或成员停用时，已报转账进入 `reported_exit`，确认收款后仍须退款，核实未收款后直接释放。下架后再取消时，失去查看权限的待付款成员收到不带活动链接的通知。普通退款在 `eventRefunds` 显示确认退款当时的标题。已释放的未标记账单在首次释放时把活动名固定到 `event_payment_release_titles`，后续补报、核款、通知和退款摘要均沿用该名称。没有可信标题的历史脱链账单和已退款记录使用通用名称。从 0.7.5 起，发起人发给付款人的结果通知在生成时标明来源。活动删除后，通知保留发送时的名称和金额，失效的活动链接移除。无法确认标题来源的旧通知失去关联后仍显示通用名称，原始通知、金额及操作时间不改写。
- 活动取消或报名人停用时，未标记转账的报名不再占位，返回 `cancelled_pending` 和 `closedAt`。成员可用 `reportPayment` 补报并转为 `reported_exit`。已失去下架活动详情权限的成员，可通过 `closedPayments` 中的本人凭据补报，不能据此重新入群或查看活动。
- 仅发起人可用 `closeUnpaid` 核实未收款，适用于取消或停用后已释放的未标记记录，或活动已开始且仍占位的未标记记录。核实关闭后不能再次补报。仍有未确认的待付款记录（含发起人自报名）、仍在退款申请期内的已收款记录，或存在待核实、待退款的款项时，直接删除和通过举报移除活动都会被拒绝。补报不会重新占位，核清前禁止双方注销和付款人重复报名。

## 小橱窗

- `state.listings` 包含在售内容及本人全部条目，管理员可查看已下架条目处理举报。只有发布者的快照包含该条目的联系方式。其他成员可在条目上架时通过 `listingContact {entryId}` 取得本次响应的顶层 `contact`，普通成员的快照不包含他人的联系方式。
- `createListing` 提交 `title, body, category, images, priceFen, contact`。分类为产品、服务或闲置。价格使用整数分，0 为免费，null 为面议。图片最多 3 张。返回 `entryId`。
- `editListing` 附上 `entryId,updatedAt`，可保留原签名图。`listingStatus` 传 `entryId,updatedAt,status`，状态为 `active`、`hidden` 或 `sold`。只有发布者可以编辑和切换状态。橱窗复用 `report`、`remove`、`resolve`，删除时需附上最新条目的 `updatedAt`。
