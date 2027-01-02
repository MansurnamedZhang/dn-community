# 营里见 Android 预览版

当前版本为 `1.0.0-preview.5`（版本号 `10005`）。APK 内置 H5 页面、脚本、图标和通用插画，由 Android System WebView 显示。登录、活动、聊天和成员图片需要网络。网站发布不会替换包内资源，更新需安装新版 APK。

站点启用更新后，应用回到前台时每隔至少 6 小时自动检查一次。选择「稍后」可推迟提醒 24 小时，也可在「我的」手动检查更新。确认后才会下载。若系统要求授权，请先允许此应用安装未知应用，再按系统提示确认安装。尚不支持检查更新的旧版需手动下载同一签名的新版覆盖安装。

## 构建

使用 Windows、项目锁定的 Node 依赖、JDK 21 和 Android SDK。在当前 PowerShell 会话中将 `JAVA_HOME` 指向 JDK，`ANDROID_HOME` 默认为 `%LOCALAPPDATA%\Android\Sdk`。默认使用 Build Tools 36.0.0 和平台 android-37.0，可用 `DN_ANDROID_TOOLS` 和 `DN_ANDROID_PLATFORM` 指定已安装的兼容版本。

默认应用 ID 为 `org.example.yinglijian`，默认入口为不可联网的占位地址。只在本机的构建会话中设置下列公开参数。示例中的域名须换成自己管理的服务才能使用实际账号。域名必须是单个 HTTPS 来源，不能带路径、端口或末尾斜杠。只有一个入口时，省略别名。双站部署参见[网页入口说明](web-entry.md)。

```powershell
npm.cmd ci
npm.cmd run check
$env:DN_WEB_ORIGIN = 'https://main.example.invalid'
$env:DN_WEB_ALIAS_ORIGIN = 'https://web.example.invalid'
$env:DN_IMAGE_CDN_ORIGIN = 'https://images.example.invalid'
$env:DN_ANDROID_APPLICATION_ID = 'org.example.yinglijian'
npm.cmd run build:android
```

产物为 `.qa/android/preview-10005/yinglijian-preview.apk`。脚本编译共享前端，在独立临时目录使用 aapt2、javac、D8 和 zipalign 打包，验证签名后写入输出目录。构建不会发布 Worker 或替换站点资源。图片由系统选择器提供，海报由用户在系统对话框选择保存位置。

预览包使用 `DN_WEB_ALIAS_ORIGIN`，未设别名时使用 `DN_WEB_ORIGIN`。登录后操作会写入所连站点。安装不继承其他浏览器的登录状态。

首次本机开发构建默认可生成预览签名。签名文件与口令保存在 `.private/android`，请妥善备份。要为已分发的应用构建更新，必须在构建前设置 `DN_ANDROID_CERT_SHA256`，值为已分发 APK 的签名证书 SHA-256 指纹（64 位十六进制字符）。设置后必须使用原签名文件。不要提交签名、口令、安装包、发布清单或真实部署配置。

## 发布更新

1. 在同一 PowerShell 会话中设置 `DN_ANDROID_CERT_SHA256`、`DN_ANDROID_APPLICATION_ID`、`DN_WEB_ORIGIN` 和 `DN_IMAGE_CDN_ORIGIN`。如有第二入口，沿用 `DN_WEB_ALIAS_ORIGIN`。保持原应用 ID 和签名，确认版本号高于已分发版本，重新运行 `npm.cmd run build:android`。
2. 运行 `node scripts/android-release.mjs prepare '更新说明'`，将说明换成本次变更。此步只在本机校验签名并生成候选清单 `.qa/android/preview-10005/releases.json`。用 `Get-FileHash .qa/android/preview-10005/yinglijian-preview.apk -Algorithm SHA256` 核对清单中的 APK 摘要。上传时使用 APK 文件摘要，切勿填入签名证书指纹。
3. 确认分发后，运行 `node scripts/android-release.mjs upload <核对后的 sha256>`，把含尖括号的部分替换为实际摘要。此步使用 `.private/dn-images.json` 中已有的 COS/CDN 授权，上传并回读校验通过后才写入本机忽略的 `.private/android/releases.json`。
4. 保留同一组域名、应用 ID 和 `DN_ANDROID_CERT_SHA256`，运行 `npm.cmd run build:shared`。Worker 构建会核对本地清单所附的公钥证书和各版本签名。没有本机清单时，在线更新默认关闭。按[共享版说明](shared.md)验收并另行部署 Worker。部署后核对版本接口 `/api/android/preview`、最新安装包 `/api/android/preview.apk` 和固定版本 `/api/android/1.0.0-preview.5.apk`。

## 分享下载页

启用 `DN_ENABLE_IMAGE_COS=1` 并按上面的步骤生成已验签的发布清单后，运行 `npm.cmd run build:shared`。使用与下载接口一致的 COS 和 CDN 配置，确认 Worker 的 `DN_IMAGE_COS` 已启用 `live` 模式。未配置发布清单或未启用 COS 时，构建不会生成下载页。

将站点的 `/download` 地址发给朋友。下载页可匿名访问，点击「下载安卓版」后才请求最新版 APK。复制链接和电脑端二维码优先使用 `DN_WEB_ALIAS_ORIGIN`，只配置主站时使用 `DN_WEB_ORIGIN`。安装后进入社区仍需登录或受邀加入。

在同一构建环境运行 `npm.cmd run test:download`，检查桌面与手机布局、二维码、匿名访问和点击下载。验收只检查本地跳转，不访问真实 CDN。

## 隔离联调

在本机运行 `npm.cmd run review:local`，保持临时服务窗口打开。在另一个 PowerShell 窗口运行下列命令。将 `$device` 设为测试设备序列号，`$port` 设为临时服务在 127.0.0.1 上监听的端口。只用虚构用户和测试数据。

```powershell
npm.cmd run build:android -- --qa-port=63932
$adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
& $adb -s $device reverse --no-rebind tcp:63932 "tcp:$port"
& $adb -s $device install -r .qa/android/preview-10005/yinglijian-qa.apk
$app = if ($env:DN_ANDROID_APPLICATION_ID) { $env:DN_ANDROID_APPLICATION_ID } else { 'org.example.yinglijian' }
& $adb -s $device shell am start -W -n "$app/org.example.yinglijian.MainActivity"
```

QA 包仅连接手机回环地址并启用 WebView 调试。它与预览包签名和应用 ID 相同，用于本地测试机上按顺序覆盖安装。不要将 QA 包交给社区成员。联调结束后取下本次映射、关闭临时服务，并用上方的预览包装回。不要用清空应用数据的方式升级。

```powershell
& $adb -s $device reverse --remove tcp:63932
& $adb -s $device install -r .qa/android/preview-10005/yinglijian-preview.apk
```

## 验收

在仓库根目录运行。下列脚本使用临时 Worker 和独立的浏览器会话。

```powershell
npm.cmd run build:shared
npm.cmd run test:android-update
node tests/launch-ui.mjs
node --test tests/android-settings.test.mjs tests/cover-sizing.test.mjs
node tests/android-gate-ui.mjs
node tests/web-access-ui.mjs
node tests/mobile-event-keyboard.mjs
node tests/mobile-navigation-ui.mjs
node tests/web-pair-code.mjs
node tests/identity-transition-ui.mjs
```

真机冷启动时检查 Android 原生标志与包内页面的衔接、加载失败后的重试。用同一签名的两个版本验证提示、稍后、拒绝安装权限、取消安装和成功覆盖后保留登录状态。

真机检查登录页和数字键盘、返回时关闭弹窗、月历手势、报名关联群聊、消息发送和系统文件选择器。在「我的 → 登录其他设备」分别验证默认的 6 位码确认登录和切换后手动生成的 12 位码直接登录，详见[换机步骤](identity.md#回来时如何登录)。涉及账号变更、登录授权和写入的验证在隔离环境内完成。
