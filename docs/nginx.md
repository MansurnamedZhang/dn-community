# 小程序 Nginx 网关

这里的网关只服务小程序 API。要在同一台机器上增加独立的社区网页域名，请使用[独立网页入口](web-entry.md)中的单独站点模板。

网页与小程序使用同一社区服务。小程序若已直连该服务，无需安装网关。使用独立 HTTPS 入口时，先确认小程序的 `DN_MP_API_ORIGIN` 指向网关域名加 `/dn-community`，上游指向网页使用的社区服务。详见[共享版接入步骤](shared.md#接入自己的小程序)。

## 两端头像不一致

新版小程序会发送 `X-DN-Avatars: v2`。旧网关关闭了请求头的默认转发，白名单漏掉这个标记，导致服务端按旧客户端返回 1 号占位头像。已保存的 11 至 40 号头像仍在原账号上。

如果自行维护网关，在代理社区 API 的同一个 `location` 内加入下面这行，保留原有的请求头白名单。先备份，检查 `nginx -t` 通过后再重载。不要把值写死为 `v2`，旧微信包没有对应图片。

```nginx
proxy_set_header X-DN-Avatars $http_x_dn_avatars;
```

## 安装与升级

[安装脚本](../scripts/nginx/dn-setup.sh)适用于使用 systemd 的 Ubuntu 或 Debian。需要 Bash、Python 3.8 及以上、curl、Nginx、系统 CA 证书和可用的 IPv4 DNS。服务器已有独立的 HTTPS 站点，配置保存在 `/etc/nginx` 内，`server_name` 只包含网关域名，`listen 443 ssl` 接受本机访问。首页应返回 HTTP 200，且连续访问时响应正文相同，社区上游的 `/api/state` 在未登录时应返回 HTTP 401 和 JSON 错误。

在网关服务器上运行，先把两个示例域名替换为自己的域名，只填主机名。脚本无需 AppSecret、访问令牌或证书私钥。

```bash
gateway=gateway.example.invalid
upstream=community.example.invalid
bash scripts/nginx/dn-setup.sh --gateway "$gateway" --upstream "$upstream" --render
```

默认只输出配置。检查域名、系统 DNS、路由以及现有站点的 include 和自定义规则。配置里含有实际部署信息，请勿公开。确认站点适用且没有其他人同时编辑后执行安装或升级。

```bash
sudo bash scripts/nginx/dn-setup.sh --gateway "$gateway" --upstream "$upstream" --apply
```

- 首次安装只增加 `/dn-community/api/` 下的社区接口，保留原站点的 `/api/`。签名图片保留查询参数，Cookie 不透传。
- 已使用旧版标准模板时只补头像头，保留本机的 DNS 等设置。模板已更新时不重写或重载。目标不唯一、存在路径冲突、需要改写带扩展 ACL 的配置或模板被自定义时，请人工比对，勿直接覆盖。
- 写入前脚本在 `/var/backups/dn-gateway-*` 创建私有备份并打印本次回滚命令。检查配置、重载或健康检查失败时尝试自动恢复。若之后有人改动配置正文、属主、属组或访问权限，回滚脚本会拒绝覆盖，请人工核对 `before.conf`。不要上传配置、备份、回滚脚本或日志。

## 验收

看到 `DN_GATEWAY_OK` 表示首页和未登录接口检查通过。HTTP 401 不能证明头像标记已到达服务端。用同一测试账号在网页选择第 11 至 40 号中的一个头像，保存后重新打开新版小程序「我的」，确认图像一致。再从小程序换一个新头像，核对网页。旧包仍显示占位头像属于[兼容行为](shared.md#成员头像)。

开发时可在 Linux 仓库根目录运行下列检查，无需 sudo 或生产账号。第一项在临时目录模拟站点和重载。第二项需要 Nginx 和 OpenSSL，通过回环地址及临时证书验证真实 HTTPS 转发。可用 `NGINX_BIN` 指定本地 Nginx 可执行文件。

```bash
python3 tests/nginx_gateway_install.py
python3 tests/nginx_gateway_tls.py
```
