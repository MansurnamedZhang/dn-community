# 自建共享测试版

## 加入与换机

- 用手机打开维护者配置的社区网址。微信里可直接浏览，添加桌面时请转到系统浏览器，按站内指引操作。iPhone 上主屏幕应用和浏览器可能使用不同的登录状态，建议先添加再登录。
- 首位管理员在「受邀加入」填写私下保存的 24 位激活码和昵称。激活码从共享库首次初始化起 7 天内有效，成功后永久作废。普通成员每人使用管理员签发的一枚 12 位邀请码，7 天有效，只能成功兑换一次。
- 会话有效期为 30 天。已登录设备在「我的 → 在另一台设备登录」生成 10 分钟有效的登录码，新设备选「成员登录」。此操作保留原设备登录。
- 完全失去登录的普通成员，可由管理员核实身份后在成员名单中重新签发登录码。使用恢复码会撤销旧会话和未兑换的设备码。请勿在群聊中公开任何码。

## 数据与实时更新

共享版使用 Cloudflare Workers 静态资源、同源 API 和一个 SQLite Durable Object。成员、帖子、报名、收退款记录、橱窗、评论、图片与会话保存在 `CommunityHub` 的 `community-v1` 实例中。首次部署后应保持 Worker 名、类名和实例名稳定，变更这些标识会影响数据访问。

网页通过 WebSocket 接收变动提示。微信联网版可使用 WebSocket 并在连接失败时改用 HTTPS 长轮询，也可仅使用 HTTPS。两端在收到提示、重连或回到前台时用各自的登录凭据重新读取状态。桌面入口只缓存公开的断网提示页，阅读和写入都要联网。站内消息没有系统推送。当前按完整快照刷新，面向小范围试用，尚未做数百人并发和大图库压测。

## 内容分享

网页使用 `/#/pages/share?kind=…&id=…`，微信使用 `/pages/share?kind=…&id=…`。入口只接受活动、话题、动态和橱窗的类型与编号。微信外部卡片使用通用标题和内置插画，链接中不附带邀请码、登录凭据、签名图片、正文、联系方式或收款说明。

打开链接后，客户端会按当前成员的身份重新获取数据。登录、凭邀请码加入或会话过期后重新登录，都会继续打开原内容。站内私聊和活动群通过[聊天消息](contract.md#聊天)转发，接收者只能看到自己有权访问的内容。

构建联网小程序时，`DN_WEB_ORIGIN` 指向接收者要打开的社区网页。使用完整的 HTTPS 站点地址，不含路径、端口、尾部斜杠、查询或片段。仅绑定一个 Worker 域名时可省略。绑定多个域名时，须选其中一个。独立 API 网关的 `/dn-community` 前缀只用于 `DN_MP_API_ORIGIN`。为使两端识别同一条分享链接，请使用同一个网页域名。

## 消息与通知

网页和微信联网版共用同一份聊天记录和已读位置。「消息」中可查看活动群、发起私聊。标记站内通知已读不会清除聊天未读数。各端收到变动提示后刷新会话摘要，再按需读取聊天记录。管理员也只能查看自己参与的会话。接口和分页规则见[聊天约定](contract.md#聊天)。

- 发起活动时自动建群，发起人无需报名即可进群，退出自己的报名也保留群权限和历史。其他成员报名成功即入群，退出报名或申请退款后立即退群。因转账待核实或退款未完成而暂时保留名额的退出者也不能再进群。重新报名后只能看到本次入群后的消息，旧草稿会清空。活动取消后所有人都无法进入该群。
- 在册成员可发起私聊。交换微信时，发起人先填写自己的微信号，对方同意并填写自己的微信号后，双方才能查看对方的号码。对方可拒绝，发起人可撤回邀请。交换后任一方都可停止共享，任一方被停用也会结束交换。停止共享无法收回对方已复制的号码。

## 成员授权

成员可在共享版网页「我的」为 Agent 选择权限。每份授权独立到期，可以随时撤销。停用成员或通过恢复码找回账号会撤销旧授权，普通换机或退出单台设备不影响已有授权。接入方式和写入预览见[成员指南](agent.md)。

## 本地验收

按 [README](../README.md) 准备 Node.js，安装 Chrome 后在项目根目录运行以下命令。若 Chrome 不在默认位置，可通过环境变量 `CHROME_PATH` 指定可执行文件。

```powershell
npm ci
npm run check
npm test
npm run build:shared
npm run test:shared
```

`test:shared` 在本机用 Miniflare 运行打包好的 Worker，不接触线上库。它生成临时激活码和四组隔离的 Chrome 会话，检查桌面入口、离线提示、邀请、发帖、报名、评论、图片、移除、换机与停用。普通 `npm start` 和 `build:web` 使用本地演示流程，不能替代共享构建。

### 不使用真实账号验收微信联网版

以下 PowerShell 命令使用虚构 AppID 和保留的测试域名。请在单独的终端窗口中运行，测试后关闭该窗口。两次构建需要相同的 AppID。请保持 `DN_ENABLE_IMAGE_COS` 和 `DN_IMAGE_CDN_ORIGIN` 未设置，以便 CDN 模拟测试使用默认域名 `https://images.example.invalid`。不要把测试产物部署到实际站点。

```powershell
$env:DN_MP_APPID = 'wx' + '0' * 16
$env:DN_MP_API_ORIGIN = 'https://community.example.invalid/dn-community'
$env:DN_WEB_ORIGIN = 'https://web.example.invalid'
$env:DN_MP_HTTPS_ONLY = '1'
npm run build:shared
npm run build:mp:shared
npm run test:mp:shared
npm run test:cross
```

`test:cross` 将编译后的小程序请求、签名图片和浏览器页面接到同一临时社区，检查发帖、评论、活动报名、身份切换及前后台恢复。将 `DN_MP_HTTPS_ONLY` 改为 `0` 后，重新执行最后三条命令，可测试 WebSocket 优先和 HTTPS 回退。测试不访问真实社区，无法验证微信真机域名配置。

在同一终端运行 `npm run test:share`。浏览器测试覆盖桌面与手机布局、分享前确认、登录回跳、私聊和活动群卡片、失效链接。小程序测试读取编译后的按钮和分享回调，核对网页链接使用上面的独立站点地址。系统分享和微信接口使用模拟实现，真机转发需另行验证。

完成上面的共享网页与微信构建后，在同一终端运行 `npm run test:chat`。测试将桌面和手机尺寸的 Chrome 页面、编译后的小程序数据层接到同一个本地临时 Worker，检查自动入群、退群与重新报名、历史分页、草稿清除、私聊、跨设备已读同步、微信交换与撤回，并确认未参与私聊的管理员收不到相关提示。测试使用虚构账号和微信号，模拟微信平台接口与剪贴板，不访问真实社区。微信真机仍需单独验收。

完成上面的共享网页与微信构建后，可运行 `npm run test:agent` 检查授权界面、HTTP 与 MCP 的权限边界、预览、跨协议重试和双端同步。测试在本机临时数据库生成授权，结束后释放。

运行 `npm run test:photos` 检查桌面和手机网页的缩略图、详情、放大预览、懒加载与慢网重试，并用编译后的微信组件和模拟平台接口验证缓存清理与访问权限。该命令也包含 CDN 模拟测试。实际云端配置和微信真机访问需另行验收。

运行 `npm run test:commerce`，用两个隔离的成员会话检查收费报名、线下收退款确认、退款留位、橱窗搜索与上下架、联系方式和收款说明的可见范围。测试覆盖桌面和手机网页，并检查 860 到 959 像素宽度的侧栏费用。小程序测试从编译后的 WXML 读取按钮绑定，验证报名、标记转账、申请退款和橱窗详情跳转，再与本机临时 Worker 联调。剪贴板和微信平台接口使用模拟实现，测试不会发生转账，也不会写入真实社区。

### 接入自己的小程序

1. 在共享构建前设置 `DN_MP_APPID`，或在本机 `.private/weixin-appid.txt` 存放小程序的 AppID。网页单独部署时可以省略。小程序请求会校验项目来源，图片仍需完整签名，业务请求仍需有效成员会话。
2. 在下文配置好 Worker 的域名后，只有一个自有域名时默认直连该域名。独立网关须使用固定前缀 `https://自己的域名/dn-community`，可通过 `DN_MP_API_ORIGIN` 配置。网关去掉前缀后将社区路径转发到同一个 Worker，保留图片签名查询串、微信 Referer、Authorization、X-DN-Client 和 X-DN-Since，避免记录敏感请求头及带签名的 URL。给长轮询留出超过 18 秒的读取超时。
3. 也可在 `.private/weixin-endpoint.json` 保存本地设置，例如 `{"origin":"https://gateway.example.invalid/dn-community","httpsOnly":true}`。请替换示例域名。环境变量优先。网关默认只用 HTTPS，直连默认优先 WSS。按所选模式在微信后台设置 request 和所需的 socket 合法域名。
4. 先构建和部署共享网页与 Worker，再构建微信联网版。用微信开发者工具导入 `.qa/mp-shared`，保留域名校验并做真机测试。普通 `build:mp` 仍输出到 `dist/build/mp-weixin`，仅供本机演示。切换后端地址后需要重新登录。

## 配置自己的部署目标

使用有权限的 Cloudflare 账号登录 `cf`，在 [cloudflare.config.ts](../cloudflare.config.ts) 中把 `worker.name` 的占位值 `my-community-test` 改为自己的测试服务名，并在 `worker` 中添加 `domains` 数组，填写自己管理的专用域名。仓库默认没有域名绑定，且 `workersDev` 和 `previewUrls` 均为 `false`。修改配置后重新运行 `npm run build:shared` 和 `npm run test:shared`，确保预构建包使用正确的目标。

首次部署前，在项目根目录运行以下命令，为这个环境生成独立的管理员激活码。它将 12 个随机字节编码为 24 位大写十六进制字符，保存在 `.private/community.json` 的 `DN_BOOTSTRAP_CODE` 字段中。文件已存在时命令会停止，避免覆盖原有密钥。

```powershell
node -e "const fs = require('node:fs'); fs.mkdirSync('.private', {recursive:true, mode:0o700}); const code = require('node:crypto').randomBytes(12).toString('hex').toUpperCase(); fs.writeFileSync('.private/community.json', JSON.stringify({DN_BOOTSTRAP_CODE:code}), {flag:'wx', mode:0o600})"
```

只在受控设备上查看激活码。请勿提交 `.private/`、本地数据库、备份或任何凭据，也不要把激活码放入静态资源、网址或二维码。日常更新沿用当前密钥。未激活且已过期时，将旧密钥文件移至仓库外的安全位置，再生成新码并重新部署。首位管理员注册后重新部署不会创建第二个管理员。

## 腾讯云图片加速

图片加速默认关闭。共享版始终在社区库保留原图并管理访问权限。启用后，后台分批将原图和衍生图分别加密为 AES-256-GCM 密文，写入私有 COS。上传和浏览无需等待同步。删除源图会撤销对应密钥，后台再清理副本。

1. 准备私有 COS 桶和专用 HTTPS 图片域名，为 CDN 开启私有回源。只授予 Worker 对该桶 `dn-v1/` 前缀的写入、删除权限。CDN 对全部文件启用 Type D 鉴权，算法为 MD5，签名参数为 `sign`，时间戳参数为 `t`，使用十进制秒，有效期 600 秒。CORS 只允许自己的社区网页来源读取密文。
2. 在本机 `.private/community.json` 中，与 `DN_BOOTSTRAP_CODE` 并列添加 `DN_IMAGE_COS`。值为序列化后的 JSON **字符串**，字段见下表。私密值只写入该文件，按[部署与恢复](#部署与恢复)中的 `--secrets-file` 命令传给 Worker，勿放入客户端或提交到仓库。
3. 运行 `npm run build:shared` 时设置 `DN_ENABLE_IMAGE_COS=1`，声明 Worker 密钥绑定。共享网页和微信联网版的构建（`npm run build:shared`、`npm run build:mp:shared`）都要设置相同的 `DN_IMAGE_CDN_ORIGIN`。仅填单个以 `https://` 开头的完整公开图片域名，不带路径、末尾斜杠、查询参数或片段。默认测试域名仅用于隔离测试。
4. 先以 `mirror` 模式部署，核对私有桶中的加密副本。再切换到 `live` 并重新部署，检查网页加载、失败回退和删除后的权限。
5. 微信真机验收前保持 `weixin` 为 `false`。保留原有合法域名，只需在微信后台的 request 合法域名中追加图片域名。验收时将 `weixin` 设为 `true` 并重新部署，开启域名校验后在真机检查图片加载。

| 字段 | 含义 |
| --- | --- |
| `bucket` | 自有桶的完整名称，含数字 APPID 后缀 |
| `region` | 桶所在地域，可省略，默认 `ap-shanghai` |
| `secretId`、`secretKey` | 具备上述最小权限的 COS 凭据 |
| `cdnKey` | 与 CDN Type D 鉴权配置一致的密钥 |
| `mode` | `mirror` 仅同步副本，`live` 对已同步图片提供加速 |
| `weixin` | 布尔值，控制是否向微信联网版提供加速 |
| `resumeVersion` | 可选正整数。修复配置后调高此值，重新部署可恢复已暂停的上传和删除任务 |

加速异常时可切回 `mirror` 并重新部署，继续通过社区签名接口取图。若只有微信端异常，将 `weixin` 改为 `false` 后重新部署即可。不要公开缓存社区签名接口的响应或记录完整签名链接。

## 部署与恢复

从仅支持免费报名的版本升级时，服务会首次创建活动费用、收退款记录、橱窗、橱窗图片及举报和通知关联表，原有活动保持免费。先更新服务端与网页，再更新小程序。旧客户端未确认金额时无法报名收费活动。已有付费活动后，旧版服务会把收费活动当作免费活动。如需回退，请先暂停写入并保留兼容的费用校验和名额处理逻辑。

核对账号、服务名和域名后，在项目根目录的 PowerShell 终端中部署已验证的共享包。若 Cloudflare 报告其他服务或 DNS 记录占用，请取消操作，勿覆盖。

```powershell
& '.\node_modules\.bin\cf.cmd' deploy --prebuilt --secrets-file .private/community.json
```

管理员丢失全部设备时，站点维护者核实本人后可使用 `npm run build:shared -- --admin-recovery` 单独构建并按上面的命令部署。只在本机 `.private/admin-recovery.txt` 查看恢复码，云端包只含摘要与截止时间。自生成起 10 分钟内在「成员登录」兑换一次，会撤销该管理员的所有旧会话。普通部署使用不带恢复参数的构建。
