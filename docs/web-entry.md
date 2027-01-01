# 独立 H5 入口

这套[安装器和模板](../scripts/nginx/web/)用于在已有管理站和小程序网关的 Ubuntu 服务器上增加一个独立域名。国内站反向代理主站，使用相同的应用构建和社区数据。每台机器仅管理一个独立入口。管理站首页和原有网关是安装前后的检查对象，脚本不会改写其配置。

## 先准备主站构建

下列三个 H5 构建参数都使用 HTTPS origin，只有协议和域名，不带末尾斜杠、路径、查询或片段。安装器参数则只填小写 ASCII 域名。

| H5 参数 | 示例 | 安装器参数 |
| --- | --- | --- |
| `DN_WEB_ORIGIN` | `https://main.example.invalid` | `--origin` 主站 |
| `DN_WEB_ALIAS_ORIGIN` | `https://web.example.invalid` | `--alias` 国内站 |
| `DN_IMAGE_CDN_ORIGIN` | `https://images.example.invalid` | `--cdn` 图片源 |

MP 仍使用主站和[既有小程序网关](nginx.md)，保留原来的 `DN_MP_API_ORIGIN` 和 `/dn-community` 前缀。安装器的 `--admin` 填同机管理站兼网关的域名。四个站点域名应互不相同。

先发布配置好以上参数的主站。从可信构建产物取得 16 位小写十六进制版本标识，确认主站 `/version.json` 的 `version` 和首页 `dn-build` 一致。安装器不会构建或发布前端。

## 离线预览

在仓库根目录运行。示例只使用保留域名和文档地址。无参数显示帮助，指定域名后默认只将最终配置输出到终端。预览可重复传入 `--resolver`，省略时读取系统的 `/etc/resolv.conf`。不要公开包含实际站点信息的渲染结果、日志或备份。

```bash
python3 -B scripts/nginx/web/install.py \
  --origin main.example.invalid --alias web.example.invalid \
  --cdn images.example.invalid --admin gateway.example.invalid \
  --resolver 192.0.2.53
python3 -B tests/nginx_web_install.py
```

测试在临时目录中模拟系统命令、DNS、HTTP 和 TLS，检查真实模板渲染、安装、证书续期、并发修改和回滚。实际 Nginx 语法、证书签发、外网连通性及登录后的交互需要在目标环境另行验收。

## 安装与升级

- 目标机需有 Python 3.9 及以上、systemd、已运行的 Nginx、curl、OpenSSL、系统 CA、Certbot 和可用的系统 IPv4 DNS。Nginx 的 `http` 块应加载 `/etc/nginx/sites-enabled/*`，管理站可经本机回环地址访问。检查已有的域名、通配符、正则规则和缓存区域是否冲突。
- 国内站只配置指向本机的单个 A 记录，开放公网 80 和 443，避免 hosts 覆盖、额外 A 或 AAAA 记录。主站和图片源需可通过 HTTPS 访问。原管理站首页应稳定返回相同的 HTTP 200 正文，网关 `/dn-community/api/state` 和主站 `/api/state` 应在未登录时返回只有 `error` 字段的 JSON 401。
- 使用已有 Certbot 账户，`--acme-host` 填可信 ACME 服务的域名，其目录地址应为 `https://<域名>/directory`。首次签发要求该服务下仅有一个可用账户。脚本不会注册账户。已有同名证书必须仅含国内站域名，并使用 `/var/www/dn-web-acme` 作为 webroot。续签时会校验原账户和签发服务。
- 审核脚本与两个模板后，将三者放在同一个 root 所有、权限为 0700 的私有目录。使用 root 所有、仅 root 可写的普通文件，保留文件名。勿直接在仓库内提权运行。

下面是 Bash 调用示例。先将各变量设置为实际值，`INSTALL_DIR` 为上述私有目录，`ALIAS_IPV4` 为国内站唯一的 IPv4 地址。只有显式传入 `--apply` 才会执行安装，安装始终读取系统 DNS。

```bash
sudo python3 -I "${INSTALL_DIR:?}/install.py" --apply \
  --origin "${MAIN_HOST:?}" --alias "${ALIAS_HOST:?}" --ip "${ALIAS_IPV4:?}" \
  --cdn "${IMAGE_HOST:?}" --admin "${ADMIN_HOST:?}" --acme-host "${ACME_HOST:?}" \
  --expected-version "${BUILD_VERSION:?}"
```

首次安装必须传入预期版本。已有站点可省略 `--expected-version`，便于主站更新后续期。只要传入就必须匹配。每次都会对比主站和国内站的实际版本。

## 变更、回滚和验收

脚本只管理 `zz-dn-web.conf` 和 Certbot 的 `95-dn-web` 部署钩子。需要签发时先验证 HTTP-01 路径，已有 HTTPS 站点续期时保持在线。续期钩子只对指定证书目录运行 Nginx 配置检查和重载。请另行确认系统已启用 Certbot 定期续期。

配置变更前会在 `/var/backups/dn-web-*` 建立私有备份并打印回滚命令。检查或重载失败时会尝试恢复本次配置改动。需手动回滚时使用对应备份内的 `rollback.py --rollback --apply`，遵循安装时打印的完整命令。检测到人工修改会拒绝覆盖。回滚保留证书、账户、验证目录和 DNS 记录。仅续期且配置未变时不会创建新备份，重载失败可修复问题后重新运行安装器。

`DN_WEB_OK` 表示脚本已验证新旧网站版本、未登录接口、原管理站首页、本机 HTTP-01 路径和正在提供的叶证书。还需从站外访问两个网站，在测试账号上验证以下行为。

1. 国内站 `/api/` 能登录和同步，WebSocket 能升级并收到实时消息。仅将国内站自身的 Origin 映射到主站，其他非空 Origin 应被拒绝。请求不转发 Cookie。
2. 签名图片通过同源 `/dn-v1/` 加载，签名和时间戳保留。只有 GET 和 HEAD 可用，响应禁止缓存。仅 `/assets/` 下匹配规则的静态资源启用代理缓存。
3. 网页按原值转发 `X-DN-Avatars: web-identity-v1`，旧会话经本人确认后登录。旧小程序仍可通过[原网关](nginx.md)生成一次性登录码，原管理站页面正常。
4. 在两个域名分别生成分享链接、海报、聊天卡片和现场入驻码，确认新链接都指向 `DN_WEB_ALIAS_ORIGIN`。用已登录的网页生成两次独立的 [6 位临时码](identity.md#用-6-位码登录新设备)，分别在主站和第二入口的独立浏览器会话中输入。核对数字并在原设备确认，检查新设备仍停留在发起登录的域名。
