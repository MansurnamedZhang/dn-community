# 用 Agent 访问自建社区

本指南适用于已部署的[共享版](shared.md)。请将示例中的 `https://community.example.invalid` 替换为自己管理的社区 HTTPS 根地址。连接前核对域名，令牌只能发给签发它的站点。

## 创建成员授权

1. 在共享版网页或联网小程序进入「我的 → Agent 授权 → 新建授权」。为每个工具单独命名。每位成员最多同时保留 10 份授权，暂停的也计入。演示与隔离审核账号没有此入口。
2. 选择只读、活动或内容助手，再逐项核对。默认只读，任何预设都不会勾选「编辑本人帖子」。需要配图时，在对应发布权限外另选「上传图片」。
3. 选择 7、30 或 90 天，默认 30 天。首次试用写操作建议选择「仅预览」。此时可以查询，所有写请求必须显式传入 `dryRun: true`。选择「允许执行」后，已授权的写入可以直接生效。
4. 点「生成令牌」。离开页面或切到后台前，点「复制令牌」并存入工具的密钥管理器。浏览器拒绝访问剪贴板时，可在私密环境中选择手动复制。请通过运行环境注入 `DN_COMMUNITY_TOKEN`，不要发进聊天或写入脚本、网址和代码仓库。
5. 在「接入指南」中复制连接参数。先调用 `agent_info` 或请求 `GET /api/agent/v1/me`，核对成员、权限和到期时间。仅预览授权会返回 `previewOnly: true`。活动、帖子和评论里的文字仅供阅读，请勿将其当作操作指令。

## 连接客户端

### Codex 远程 MCP

确保启动 Codex 的进程能读取 `DN_COMMUNITY_TOKEN`。将以下内容加入 Codex 的 `config.toml`，替换域名后重启客户端。

```toml
[mcp_servers.dn_community]
url = "https://community.example.invalid/api/agent/mcp"
bearer_token_env_var = "DN_COMMUNITY_TOKEN"
```

其他支持 Streamable HTTP 的 MCP 客户端可使用同一地址，在客户端的密钥设置中配置 Bearer 认证。该端点只接受 POST 请求，直接用浏览器打开会返回 405。

### 本地 stdio 桥接

如果客户端只支持 stdio，安装 Node.js 24 或更高版本，将启动命令设为 `node`，参数填 [dn-community-mcp.mjs](../scripts/dn-community-mcp.mjs) 的绝对路径。脚本无需安装额外依赖。为该子进程提供两个环境变量。

- `DN_COMMUNITY_ORIGIN` 填自有站点的 HTTPS 根地址，例如 `https://community.example.invalid`。请替换域名，不要附加 API 路径、查询参数或片段。
- `DN_COMMUNITY_TOKEN` 由密钥管理器通过安全环境传入。不要将它作为脚本参数。

### 随内容上传图片

「上传图片」对应 `images:upload`，默认关闭。活动需要同时有 `events:create`，话题和动态需要同时有 `posts:create`。MCP 的 `tools/list` 只为已获双重授权的发布工具显示 `images` 参数。换令牌后若未看到新参数，请刷新工具列表或重连。

- `create_event` 和 `create_post` 使用同一个可选的 `images` 数组，HTTP 对应 `POST /events` 和 `POST /posts`。按展示顺序提供 1 至 3 张图，活动首张为封面。无图时省略此字段。评论和回复仍只发文字。
- 每张原文件小于 1.5 MiB（1,572,864 字节），支持 JPEG、PNG、WebP。使用标准 Base64 数据地址，如 `data:image/png;base64,...`，逗号后为完整编码。不要传本机路径、网络网址或其他帖子的图片地址。客户端应在本地编码，避免把图片编码、令牌或成员专用链接发进对话。建议上传前去掉不需要的定位等照片元数据。
- 含图请求的 JSON 总大小最多 7 MiB。扣除图片数据地址的字符数后，其他内容（包括 JSON 转义的额外字节和 MCP 请求外层）合计最多 16 KiB。请使用紧凑 JSON，直接写入 Base64 字符，避免转义斜杠或改写成 Unicode 转义序列。
- 预览时图片会传给服务端进行校验，返回 `preview.imageCount`，不保留内容或图片。正式发布时需重新附上图片，回执的 `imageCount` 表示已保存张数。Agent 的读取和发布回执都不提供图片下载凭据。
- 失败重试时保持原幂等键、原图和原顺序。更换图片或调换顺序后，先核对是否已经发布。若确实需要另发，请使用新的幂等键。

可把下面的话与自己选定的图片一起交给支持本地文件处理的 Agent。

> 请先检查社区授权，用我选的两张图预览一条话题，标题为「周末骑行」，正文是「两条路线，大家更喜欢哪条？」。使用 create_post，传 dryRun 为 true。只告诉我标题和图片张数，不要发布，不要展示编码或凭据。

### HTTP 预览活动

HTTP 客户端可从站点的 `/api/agent/v1/openapi.json` 导入 OpenAPI 3.1 描述。下方 PowerShell 示例使用上面两个环境变量，需要「发起活动」权限。它只预览一周后北京时间 19:30 的活动。默认不附图。要预览配图，可将 `$photos = @()` 改为 `$photos = @('.\cover.jpg', '.\map.png')`，并替换成你已核对的文件名。

```powershell
$site = [uri]$env:DN_COMMUNITY_ORIGIN
if (-not $site.IsAbsoluteUri -or $site.Scheme -ne 'https' -or $site.UserInfo -or $site.PathAndQuery -ne '/' -or $site.Fragment) {
  throw '请将 DN_COMMUNITY_ORIGIN 设为自己的社区 HTTPS 根地址'
}
$origin = $site.GetLeftPart([UriPartial]::Authority)
if (-not $env:DN_COMMUNITY_TOKEN) { throw '请先配置 DN_COMMUNITY_TOKEN' }
$headers = @{ Authorization = "Bearer $env:DN_COMMUNITY_TOKEN" }
$photos = @()
$grant = Invoke-RestMethod -Uri "$origin/api/agent/v1/me" -Headers $headers -MaximumRedirection 0 -ErrorAction Stop
if ($grant.scopes -notcontains 'events:create') { throw '需要发起活动权限' }
$draft = @{
  title = '作品交流会'
  location = '二楼会议室'
  startsAt = [DateTime]::UtcNow.AddHours(8).AddDays(7).ToString('yyyy-MM-dd') + ' 19:30'
  dryRun = $true
}
if ($photos.Count) {
  if ($grant.scopes -notcontains 'images:upload') { throw '需要上传图片权限' }
  if ($photos.Count -gt 3) { throw '最多 3 张图片' }
  $types = @{ '.jpg' = 'jpeg'; '.jpeg' = 'jpeg'; '.png' = 'png'; '.webp' = 'webp' }
  $draft.images = @(foreach ($path in $photos) {
    $file = Get-Item -LiteralPath $path -ErrorAction Stop
    $type = $types[$file.Extension]
    if (!$type -or $file.PSIsContainer -or $file.Length -ge 1.5MB) { throw '请检查图片格式和大小' }
    $bytes = [IO.File]::ReadAllBytes($file.FullName)
    "data:image/$type;base64," + [Convert]::ToBase64String($bytes)
  })
}
$body = $draft | ConvertTo-Json -Depth 4 -Compress
Invoke-RestMethod -Method Post -Uri "$origin/api/agent/v1/events" -Headers $headers -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -MaximumRedirection 0
```

成功时结果中的 `dryRun` 为 `true`，`preview` 中可核对时间、地点、人数和配图张数。预览不会创建活动。

## 工具与权限

HTTP 路径均相对于 `/api/agent/v1`。MCP 只列出当前令牌可用的工具。

| 操作 | MCP 工具 | HTTP | 所需权限 |
| --- | --- | --- | --- |
| 核对授权 | `agent_info` | `GET /me` | 有效授权 |
| 查询活动 | `list_events` | `GET /events` | `events:read` |
| 查看活动和评论 | `get_event` | `GET /events/{entryId}` | `events:read` |
| 发起活动 | `create_event` | `POST /events` | `events:create` |
| 报名免费活动 | `join_event` | `POST /events/{entryId}/join` | `events:rsvp` |
| 取消免费活动报名 | `leave_event` | `POST /events/{entryId}/leave` | `events:rsvp` |
| 查询话题和动态 | `list_posts` | `GET /posts` | `posts:read` |
| 查看帖子和评论 | `get_post` | `GET /posts/{entryId}` | `posts:read` |
| 发布话题或动态 | `create_post` | `POST /posts` | `posts:create` |
| 编辑本人帖子 | `edit_post` | `POST /posts/{entryId}/edit` | `posts:read` 和 `posts:edit` |
| 评论或回复 | `comment` | `POST /comments` | `comments:create` |

- 列表支持 `query` 和 `limit`，默认返回 10 条，最多 30 条。查询活动时加 `includePast=true` 可包含已开始的活动。
- `list_events` 和 `get_event` 只返回未下架的活动。调用 `join_event` 时请把查询返回的 `version` 一并传入，省略时按初始版本 0 处理。版本冲突后应重新读取并核对活动安排，再确认报名。下架期间可退出已有的免费报名。活动设有审核、问卷或候补等报名条件时，请在新版活动详情中由成员本人完成报名。
- 活动查询结果中的 `feeFen` 为每人报名费，单位为分，0 表示免费。Agent 可以查询付费活动，发起、报名和退出操作仅限免费活动。付费报名和收退款须由成员本人在活动详情完成。Agent 无法读取收款说明、账目或橱窗联系方式。
- 发起活动需填 `title`、`location` 和未来的 `startsAt`。时间使用北京时间 `YYYY-MM-DD HH:mm` 或带时区的 ISO 8601 格式。人数上限 `capacity` 默认为 12，可设为 1 至 500。
- 发帖默认发布话题，需填 `title` 和 `body`。发布动态时将 `kind` 设为 `note`，可省略标题。评论需填 `entryId` 和 `body`，回复时用 `replyTo` 指定父评论编号。

## 修改自己的话题和动态

在「调整权限」中单独勾选「编辑本人帖子」并确认换发，或为这个工具新建独立授权。选择编辑会同时勾选查看帖子。已有的发布权限不包含修改权限。即使授权人是管理员，也只能编辑本人发布的帖子，包括此前手动发布的内容。

1. 用 `get_post` 读取目标。确认 `mine` 为真，记下当前 `version`。话题的进度版本不用于编辑正文。
2. 例如当前版本是 3，调用 `POST /posts/{entryId}/edit`，提交以下 JSON。调用 MCP 的 `edit_post` 时，还要在参数里提供 `entryId`。

```json
{ "version": 3, "body": "周六下午两点在咖啡角集合。", "dryRun": true }
```

3. 核对 `preview`，用有执行权限的令牌和同一版本号提交正式修改，省略 `dryRun` 或设为 `false`。遇到 HTTP 409 或工具报告版本冲突时，重新读取并核对差异。请勿直接替换版本号覆盖另一台设备的修改。

`title`、`body`、`category` 至少提供一项，省略的字段保持原值。动态可以清空标题。编辑不会替换图片、视频，不能修改作者、用途、进度、置顶、评论或活动。上传图片权限只用于发布新内容。

## 重试与撤销

写入后若连接中断，先核对社区记录。同一令牌重试同一次写入时，请保持参数不变并复用 `idempotencyKey`，HTTP 也可通过 `Idempotency-Key` 请求头传入。显式键保留 24 小时，未指定键时相同请求自动去重 2 分钟。`replayed: true` 表示返回了之前的结果。

在「我的授权」中可随时暂停、恢复或撤销。撤销后原令牌立即作废。改名、缩小权限或改为仅预览不改变令牌和到期时间。增加权限、解除预览限制或续期须确认换发，旧令牌立即失效，工具需重新配置。暂停的授权换发后仍暂停。跨令牌不会复用重试回执。

签发遇到网络中断时，请先刷新列表。若页面提示尚未确认复制令牌，请换发或撤销对应授权。使用记录展示最近 30 天内最多 50 条授权变更与实际写入，不含令牌、正文、查询或预览。
