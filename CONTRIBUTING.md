# 参与 DN营里见 · 杭州创营 OPC 社区开发

这里的成员在杭州创营生活、办公或阶段性停留。项目希望解决三个日常问题——今天能参加什么活动、在哪里与感兴趣的人交流、怎样展示自己的产品和服务。手机和桌面网页支持入驻、独立登录、账号恢复、社区内容、管理和 Agent 授权。旧小程序保留身份接口供原成员过渡，服务端分别限制会话权限。

第一次参与，建议先在网页用两个虚构成员走一遍「发起活动 → 报名入群 → 发送消息 → 退出」。本地运行不需要社区邀请码、微信正式 AppID 或云账号。

## 从哪里开始

| 想做的事 | 第一步 | 适合提交的成果 |
| --- | --- | --- |
| 反馈使用问题 | 在 [Issues](https://github.com/MansurnamedZhang/dn-community/issues) 搜索已有反馈 | 使用环境、复现步骤、预期与实测结果 |
| 参与设计或文案 | 选一个页面，说明用户在哪一步卡住 | 使用虚构内容的前后对比图或文案修改 |
| 写代码或补测试 | 选一个小改动，在独立分支复现 | 代码、对应回归用例和运行结果 |
| Android 客户端 | 阅读[本机打包与隔离测试](docs/android-preview.md) | 仅提交代码与测试，签名文件及 APK 保留在本机 |
| 提议新功能 | 先说明谁要用、怎么操作、哪些数据只对本人可见 | 可讨论的流程和验收条件 |

建议在已有 Issue 留言说明准备做的部分。涉及成员权限、费用、数据表或接口的改动，先和维护者对齐边界。发现凭据或隐私问题时，请私下联系维护者，避免在公开 Issue 粘贴敏感内容。

## 跑通本地版

准备 Git、npm 和 Node.js。建议用 24.22.0 或更新的 24.x。浏览器回归需要 Chrome，检查小程序界面需要微信开发者工具。以下示例在 PowerShell 中运行。

```powershell
git clone https://github.com/MansurnamedZhang/dn-community.git
cd dn-community
git switch -c docs/first-contribution
npm ci
npm run build
npm start
```

打开 [本地社区](http://127.0.0.1:37861/)，首次启动会生成虚构数据。保持服务终端运行，按 Ctrl+C 停止。修改前端时在第二个终端进入项目目录，执行 `npm run dev`，访问终端打印的开发地址。修改服务端后重启 `npm start`。

如需验证旧小程序兼容性，在微信开发者工具导入 `dist/build/mp-weixin`，选择测试号和「不使用云服务」。本机演示可查看身份首页和协议页。现场入驻与网页登录需使用[共享版联调配置](#不用真实账号跑双端联调)。修改共享组件后运行 `npm run build:mp` 并在工具中重新编译。手机上的回环地址指向手机本身，真机联调需要单独配置 HTTPS 服务。

## 本机演练入驻和账号管理

完成 `npm ci` 后运行 `npm run review:local`，在终端给出的本机地址选择「已有账号 → 12 位登录码」，输入临时登录码。输入 `invite` 可在另一个浏览器会话试用首次入驻，输入 `host` 可切换到发起人，输入 `q` 结束并销毁演练数据。只使用虚构资料，账号注销请用新建的演练成员验证，详见[上线准备与本机演练](docs/prelaunch.md)。

## 用两个人验收消息系统

1. **发起。** 在普通窗口以「林沐」身份创建一场明天开始的免费活动。发起人可从详情进入活动群，无需占用报名名额。即使发起人退出自己的报名，仍可进入群聊并查看历史。先发一条群消息。
2. **加入。** 在无痕窗口打开本地社区，在「我的」切换到「阿川」。找到刚才的活动，确认报名前看不到群聊，报名后可进入，且看不到入群前的消息。
3. **互发。** 林沐发送集合点。阿川从「消息 → 活动群」打开会话，滚动到底部，确认未读数减少。通知区的「全部已读」只处理通知。本地演示的列表若未更新，可刷新页面。
4. **退出。** 阿川退出活动，再报名，检查先前的群记录和未发送草稿都没有恢复。付费活动在申请退出等待核款或退款时就会失去群权限，名额仍按收退款流程处理。
5. **私聊。** 从「消息 → 发起私聊」搜索另一位成员，或在名片点「发私聊」。双方用虚构微信号测试交换。对方同意前看不到号码。确认后双方可查看、复制。任一方停止共享，另一端打开的号码应消失。已复制到设备的内容无法收回。

验证引用和提醒时，先让阿川在「消息」里置顶活动群、打开免打扰并离开群聊页面。林沐先发普通消息，再引用一条群消息并在「群成员」中 @ 阿川。确认群里显示两条新消息，总提醒只增加一条。阿川点开引用应能找到原消息。退群再加入后，旧引用、草稿和置顶设置都应清空。

验证草稿时，发起一次新的私聊，输入文字后返回列表。重新打开应恢复文字，另一位成员不应收到任何消息。共享版的自动化用例还覆盖了发送失败、断网重试和通知连点。

## 从功能找到源码

| 入口 | 主要文件 | 修改时要注意 |
| --- | --- | --- |
| 手机和桌面网页 | `src/pages/index.vue`、`src/lib/webLayout.ts`、`src/components/web/WebDesk.vue` | 960 像素起使用桌面布局。检查手机底部导航、桌面侧栏和登录入口 |
| 添加到桌面 | `src/components/InstallGuide.vue`、`src/lib/webInstall.ts`、`scripts/pwa.mjs` | 核对微信内打开、系统浏览器安装、已添加和关闭提示后的状态 |
| 微信身份页 | `src/pages.json`、`src/components/IdentityHome.vue`、`src/components/DeviceCode.vue`、`src/pages/legal.vue` | 仅编译 `pages/index`、`pages/access`、`pages/legal`。静态资源清单与产物检查见 `scripts/pack-mp-covers.mjs`、`scripts/check-mp.mjs` |
| 旧会话升级 | `src/components/Gate.vue`、`src/lib/store.ts`、`server/identity-schema.mjs`、`server/access.mjs`、`server/repository.mjs` | 网页先核对昵称，再由本人确认。小程序会话只返回本人身份，详见[会话边界](docs/identity.md#身份与会话升级) |
| 话题与进度 | `src/components/TopicFilters.vue`、`src/components/TopicProgress.vue`、`src/lib/topics.ts`、`server/topics.mjs` | 用途与分类分开筛选，服务端检查更新权限和话题版本 |
| 成员头像 | `src/lib/avatars.ts`、`src/pages/edit.vue`、`scripts/avatars/` | 保留旧编号，修改插画后运行 `npm run assets`，检查资料保存和不同网页会话的同步 |
| 成员马甲 | `src/components/BadgeEditor.vue`、`src/components/MemberName.vue`、`src/lib/memberBadges.ts`、`server/member-badges.mjs` | 只有管理员可给在册普通成员设置马甲。马甲只影响展示和搜索，权限取决于账号角色 |
| 活动编辑与下架 | `src/pages/write.vue`、`src/components/AdminEvents.vue`、`server/event-management.mjs`、`server/event-access.mjs` | 发起人编辑，管理员下架或恢复。同步检查报名版本、费用锁、图片权限以及群聊和结算 |
| 现场入驻与登录 | `src/components/Gate.vue`、`AdmissionDesk.vue`、`DevicePair.vue`、`BrowserLogin.vue`、`src/pages/access.vue`、`src/lib/identity.ts`、`server/identity.mjs`、`cloud/wechat-login.mjs` | 现场入驻码、申请审核、微信绑定和 6 位码登录，详见[身份指南](docs/identity.md) |
| 成员与消息 | `src/components/Inbox.vue`、`ConversationList.vue`、`ChatPicker.vue`、`ProfileCard.vue` | 私聊对象、筛选和未读总数 |
| 会话与交换 | `src/room/chat.vue`、`src/lib/useChat.ts`、`src/components/WechatExchange.vue` | 翻页、草稿隔离、撤回时清屏 |
| 话题与动态 | `src/components/PostFeedTools.vue`、`src/pages/write.vue`、`server/topic-engagement.mjs` | [关注、反馈和采纳](docs/topics-media.md)、本机草稿、重复提交 |
| 视频和讨论表情 | `src/lib/postMedia.ts`、`src/lib/stickers.ts`、`server/video.mjs` | 粘贴、视频分段读取、旧版本查看评论 |
| 文字与表情发送 | `src/room/ChatComposer.ts`、`src/room/StickerPicker.vue`、`src/lib/chatOutbox.ts`、`server/chat.mjs` | 排队、回执、重试去重、换账号和重新入群时清理待发消息 |
| 分享和登录回跳 | `src/components/ShareSheet.vue`、`src/components/ShareCard.vue`、`src/lib/shareTarget.ts`、`src/pages/share.vue` | 外部预览只用通用信息，站内卡片按接收者权限显示 |
| 分享海报 | `src/poster/SharePoster.vue`、`src/lib/poster.ts`、`posterPhoto.ts`、`posterDraw.ts` | 活动和话题默认展示摘要，简介和活动地点可编辑或隐藏。动态和橱窗仅原作者可选摘要。配图在本机处理 |
| 状态和同步 | `src/lib/model.ts`、`store.ts`、`live.ts` | 凭据切换、并发响应和前台恢复 |
| 业务规则 | `server/community.mjs`、`chat.mjs`、`event-fees.mjs`、`listings.mjs` | 服务端鉴权、成员资格与名额分开处理 |
| 数据与服务 | `server/repository.mjs`、`server/app.mjs`、`cloud/worker.mjs` | 本地 Node.js + SQLite，共享版 Workers + SQLite Durable Object |

例如要改「聊天未读」，先从 `Inbox.vue` 看显示逻辑，再跟到 `useChat.ts` 的 `markVisible` 和 `store.ts` 的 `chatRequest`。服务端在 `server/chat.mjs` 校验身份并记录已读位置，Worker 只提醒该成员的设备刷新。不要把聊天正文或微信号塞进实时通知，也不要为管理员或 Agent 增加隐式读取权限。

## 选择测试

当前回归以 [package.json](package.json) 的脚本为准。旧版微信社区端到端脚本仅适用于历史版本。在网页验收入驻、登录、账号管理和社区业务，在小程序验证老成员过渡和身份权限。

| 改动范围 | 在项目根目录运行 |
| --- | --- |
| 基础检查 | `npm run check`、`npm test` |
| 社区身份 | `node --test tests/identity-*.test.mjs` 检查票据、权限和弱网重试。完成下方构建后运行 `npm run test:identity`、`npm run test:cross`，验收入驻、登录、权限隔离和网页同步 |
| 聊天与举报 | `node --test tests/chat.test.mjs tests/chat-safety.test.mjs tests/chat-echo.test.mjs tests/chat-outbox.test.mjs tests/chat-delivery.test.mjs tests/chat-upgrade.test.mjs`。共享版构建后运行 `npm run test:chat` 和 `npm run test:stickers` |
| 独立网页登录 | 构建共享网页后运行 `npm run test:web-account`，检查登录、找回和设备管理 |
| 6 位码登录 | 构建共享网页后运行 `npm run test:pair-code`，检查原设备生成临时码、新设备请求登录、双方核对数字、确认和拒绝 |
| 管理员任免 | 构建共享网页后运行 `npm run test:staff`，检查负责人权限、任免和跨设备更新 |
| 旧小程序兼容性 | 完成下方构建后运行 `npm run test:mp:shared`，检查身份页和所需资源 |
| 账号与隐私 | `node --test tests/account-closure.test.mjs tests/policy-consent.test.mjs`。共享版构建后运行 `npm run test:prelaunch` |
| 帖子编辑 | 完成 `npm run build:web`、`npm run build:shared` 后运行 `npm run test:post-edit`，检查原作者权限、版本冲突和草稿保留 |
| 社区话题和媒体 | `node --test tests/topics.test.mjs` 检查进度、置顶和权限。构建本地与共享网页后运行 `npm run test:topics`、`npm run test:media` 和 `npm run test:photos` |
| 内容分享与海报 | `node --test tests/share.test.mjs` 检查分享路径。共享网页构建后运行 `npm run test:share`、`npm run test:poster`，检查权限、回跳和图片导出 |
| 成员头像和马甲 | `node --test tests/badges.test.mjs` 检查权限、停用和版本冲突。共享网页构建后运行 `npm run test:avatars`、`npm run test:badges` |
| 活动和小橱窗 | `node --test tests/event-management.test.mjs` 检查旧库、报名和改期冲突。共享网页构建后运行 `npm run test:events`、`npm run test:event-studio` 和 `npm run test:commerce` |
| 本地网页 | `npm run build:web` 后按需运行 `npm run test:ui`、`npm run test:calendar`、`npm run test:desktop` |
| 本地微信包 | `npm run build:mp` 后运行 `npm run test:mp` |
| 共享网页 | `npm run build:shared` 后运行 `npm run test:shared` 和 `npm run test:mobile` |
| 网页跨版本访问 | 运行 `npm run build:shared` 后执行 `npm run test:recovery`。覆盖页面资源失效、断网、重复刷新保护和未保存的草稿。旧文件保留方式见[共享版维护说明](docs/shared.md#网页跨版本访问) |
| Agent 授权 | 完成下方两项共享版构建后运行 `npm run test:agent`，使用本机临时成员验证网页授权、暂停、换发、编辑和小程序会话隔离。详见[接入指南](docs/agent.md) |

### 不用真实账号跑双端联调

在项目根目录新开一个 PowerShell 窗口。确保 `DN_ENABLE_IMAGE_COS` 和 `DN_IMAGE_CDN_ORIGIN` 未设置。以下虚构配置只供本机测试，两次构建须使用同一个测试 AppID。

```powershell
$env:DN_MP_APPID = 'wx' + '0' * 16
$env:DN_MP_API_ORIGIN = 'https://community.example.invalid/dn-community'
$env:DN_WEB_ORIGIN = 'https://web.example.invalid'
$env:DN_MP_HTTPS_ONLY = '1'
npm run build:shared
npm run test:web-account
npm run test:pair-code
npm run test:staff
npm run build:mp:shared
npm run test:mp:shared
npm run test:identity
npm run test:cross
npm run test:mobile
```

`test:mp:shared` 检查微信包内只有三个身份页面和所需资源。复核过渡流程时，用旧小程序生成登录码，在手机网页「已有账号 → 12 位登录码」输入，确认成员编号未变。设置登录名和密码后，在电脑网页分别验证密码登录和[6 位码登录](docs/identity.md#回来时如何登录)。对旧网页会话，分别验证「确认本人并登录」和「退出并切换账号」。微信原生扫码、剪贴板和授权提示需另用真机测试。

完成后关闭这个终端。测试使用 Chrome、本机临时 Worker 和编译后的小程序模块。剪贴板和微信接口由测试模拟。微信身份测试会在临时 Worker 内生成模拟密钥，请勿填入真实 AppSecret。只运行 `npm test` 不会执行这些联调脚本。请勿将测试产物上传到正式环境。

### 常见问题

- **网页打不开或接口连接失败。** 检查 `npm start` 是否在运行，端口 37861 是否已被占用，开发页面是否从 `npm run dev` 打印的地址打开。
- **找不到浏览器或微信编译器。** 可在当前终端设置 `CHROME_PATH`，或分别用 `WCC_PATH` 和 `WCSC_PATH` 指向本机相应程序。
- **微信提示新增页面缺少文件。** 核对导入目录和 `src/pages.json`，重新构建。文件齐全但仍报错时，重新打开当前项目并编译。
- **联调报 AppID 不一致。** 在同一终端按上方顺序重建两端。保留示例值，避免把真实配置写进源码。

## 提交第一份 Pull Request

下面以改进本指南为例。没有仓库写权限时，在 GitHub 点 Fork，保留默认仓库名。若已按前文克隆主仓库，用下面的命令把自己的副本加为 `fork`。同一工作目录只需添加一次。

```powershell
$me = Read-Host '输入你的 GitHub 用户名'
git remote add fork "https://github.com/$me/dn-community.git"
git status --short
git add -- CONTRIBUTING.md
git diff --cached --check
git diff --cached
git commit -m "docs: 补充本地开发说明"
git push -u fork docs/first-contribution
```

提交代码时，把示例中的文件、分支和提交说明换成实际内容。已有写权限的成员可将自己的功能分支推到 `origin`。在 [Pull Requests](https://github.com/MansurnamedZhang/dn-community/pulls) 选择 `MansurnamedZhang/dn-community` 的 `main` 为目标分支。建议说明以下内容。

- 解决了哪个问题，改动影响哪些页面、账号或数据。
- 复现步骤、预期结果、实际运行的命令及尚未验证的端。
- 界面变化附脱敏前后图。数据或权限变化补充兼容性、撤回行为和回退方案。

**提交前逐行检查暂存区。** 只加入本次文件。不要提交 `.private/`、`.env*`、`.dev.vars*`、`project.private.config.json`、密钥、真实 AppID、登录码、成员聊天与联系方式、数据库或备份。构建目录 `dist/`、`.qa/`、`.cloudflare/` 和 `node_modules/` 也应留在本机。保留游客 AppID 和公开版占位配置。合并代码与部署、上传体验版、微信审核分别进行。

进一步阅读 [项目说明](README.md)、[业务接口](docs/contract.md)、[共享版维护说明](docs/shared.md) 和 [Agent 接入指南](docs/agent.md)。
