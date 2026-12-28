# 本地版接口约定

服务固定为 127.0.0.1:37861，小程序开发工具直连，网页使用同源。业务时间均为毫秒时间戳，标识符均为字符串。除图片二进制响应外，业务接口使用 JSON。结构以 src/lib/model.ts 为准。共享版独有的跨端同步和 Agent 授权见[共享版维护说明](shared.md)与[Agent 接入指南](agent.md)。

- POST /api/login，参数为 {demo:'member'|'admin'|'other'} 或 {invite:string,name:string}。本地演示使用虚构账号。邀请码由管理员创建，注册后保留本机会话。登录已有身份时仅发送 {invite:string}，需提供专属的一次性登录码，成功后作废原会话。POST /api/logout 携带当前会话令牌注销。
- 管理员可通过 invite {memberId} 为在册的受邀成员签发登录码。图片读取需要使用接口返回的完整签名链接，停用、登录码换取新身份或注销都会使旧地址失效。删除原评论后其回复保留 replyTo='deleted'，已移除原文对应的消息保留 removed=true。
- GET /api/state 及 POST /api/action 均用 Authorization: Bearer <token>。登录成功返回 {token,state}，状态查询和操作成功返回 {state,entryId?,commentId?,invite?,contact?}。错误为非 2xx 且 {error:中文信息}，会话过期 401。停用成员只能读自己的 me 及空列表。隐藏管理字段和其他人的通知。
- POST /api/action 发送 {type,...参数}。create {kind,category,title,body,images,startsAt?,deadline?,location?,capacity?}，note 可空标题，event 可空正文，topic 标题及正文必填。最多 3 张图，每张 JPEG/PNG/WebP 的 data URL，小于 1.5MB，总 JSON 至多 7MB。活动名额按报名人数计，发起人不自动报名，截止不晚于开始。创建返回 entryId。
- 免费活动参加 join、退出 leave、发起人取消活动 cancel、切换点赞 like、作者删除 remove 均传 {entryId}。comment {entryId,body,replyTo?}、removeComment {commentId}、report {entryId,commentId?,reason}。
- 资料 profile {name,bio,avatar,tags,offer,seek}，头像为 1-10。read {} 标记本人的所有消息已读。
- 管理员操作 announcement {text}、membership {memberId,active}、invite {} 返回一次性 invite、resolve {reportId,remove:boolean}，remove 为真时移除被举报帖子或评论。管理员也可 remove/removeComment/cancel。停用会取消其发起的未开始活动并下架其橱窗。未来报名中的免费和未付款名额立即释放，已报转账及已收款的名额待核实或退款后释放。
- 本地 UI 通过 src/lib/store.ts 的 state (reactive Snapshot)、act(type, params?) => Promise<Result|null>、login(params) => Promise<boolean>、logout()、refresh()、member(id) => Member、detail(entryId)、person(memberId)、go('/pages/...')、back()、toast(message)、confirm(title, content?) => Promise<boolean>、timeAgo(ms)、eventTime(ms)、img(src) 使用。act 统一提示失败、更新 state；下游不要重复提示错误。账号切换应回到主页。页面采用原生导航栏，主页面自定义导航。

## 图片读取

- 帖子与橱窗的 `images` 保留原图地址。私有图片使用 `/api/images/<id>?access=…` 完整签名链接，公共插画可直接使用 `/static/art/` 下的资源。取图时不附加成员登录令牌。
- 可选的 `state.imageMeta` 以原图 ID 为键，仅包含当前成员可见的图片信息。每项有 `width`、`height`，还可包含缩略图签名链接 `thumb`、预览图签名链接 `preview`、占位图 `placeholder` 或内置插画标识 `art`。旧图片逐步补建索引，缺少衍生图时仍可使用原图。
- 网页与微信联网版按完整签名链接合并请求。网页使用内存对象 URL，微信使用私有临时文件。视图释放后资源可以复用，超出缓存目标时优先淘汰最久未使用的空闲资源。更新快照时清除失去访问权的资源，退出登录时清空缓存。微信冷启动会清理本功能遗留的临时文件。
- 共享版启用[图片加速](shared.md#腾讯云图片加速)后，快照可附带 `state.cdnImages`，将已同步的原图或衍生图 ID 映射到 CDN 密文签名链接。快照不含解密密钥。
- 缓存未命中且有加速链接时，客户端同时向 CDN 下载密文、向社区申请解密授权。授权请求在社区图片签名链接末尾追加 `&delivery=1`，不向 CDN 发送 `access` 参数。社区校验权限后返回 `{key,mime,url}`，客户端在本机校验并解密。
- 缺少加速链接、社区返回 409、CDN 下载或解密失败时，可使用原社区签名链接。社区明确拒绝访问时清除对应缓存，不再尝试其他尺寸绕过授权。

## 线下收款

- 发布活动可附加 `feeFen`（人民币分，0 或省略为免费，最高 99999999）。收费必填 `payNote`，最多 200 字。仅发起人与尚有报名及有效账单的成员可读。发起人可见全部 `payments`，其他成员仅可见本人最近一笔。
- 付费报名传 `join {entryId,agreeFeeFen}`，金额必须与活动一致。报名产生一笔 `pending` 记录并占位。活动开始前，未付款成员可用 `leave {entryId,paymentId,expectedUpdatedAt}` 解除。下列账务操作都传 `entryId, paymentId, expectedStatus, expectedUpdatedAt`，从最新记录取值。状态或版本冲突返回 409，重新核实后再提交。
- 成员 `reportPayment` 标记已转账（`reported`），发起人 `confirmPayment` 确认收款（`paid`）或 `resetPayment` 标记未到账。线下收款可直接从待付款确认。
- 发起人已确认收款后，成员可在活动开始前用 `requestRefund` 申请退出（`refund_requested`），待发起人实际退款并 `confirmRefund` 后释放名额（`refunded`）。活动取消或成员停用时，已报转账进入 `reported_exit`，确认收款后仍须退款，核实未收款后直接释放。资金由双方线下处理，社区只记录状态。

## 小橱窗

- `state.listings` 包含在售内容及本人全部条目，管理员可查看已下架条目处理举报。只有发布者的快照包含该条目的联系方式。其他成员可在条目上架时通过 `listingContact {entryId}` 取得本次响应的顶层 `contact`，普通成员的快照不包含他人的联系方式。
- `createListing` 提交 `title, body, category, images, priceFen, contact`。分类为产品、服务或闲置。价格使用整数分，0 为免费，null 为面议。图片最多 3 张。返回 `entryId`。
- `editListing` 附上 `entryId,updatedAt`，可保留原签名图。`listingStatus` 传 `entryId,updatedAt,status`，状态为 `active`、`hidden` 或 `sold`。只有发布者可以编辑和切换状态。橱窗复用 `report`、`remove`、`resolve`，删除时需附上最新条目的 `updatedAt`。
