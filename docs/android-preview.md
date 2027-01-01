# 营里见 Android 本机预览

本机安装包和网站共享 H5 源码。应用将页面、脚本、图标和通用插画打进 APK，使用 Android System WebView 打开。登录、活动、聊天以及成员图片需要网络。本机预览版 `1.0.0-preview.2` 使用包内页面，网站发布后不会随网页或桌面应用（PWA）更新。要更新页面，请重新打包并覆盖安装。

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

产物为 `.qa/android/yinglijian-preview.apk`。脚本编译共享前端，在独立临时目录使用 aapt2、javac、D8 和 zipalign 打包，验证签名后写入输出目录。不会发布 Worker 或替换站点资源。此包采用本地预览签名，只申请网络权限。图片由系统选择器提供，海报由用户在系统对话框选择保存位置。

预览包使用 `DN_WEB_ALIAS_ORIGIN`，未设别名时使用 `DN_WEB_ORIGIN`。登录后操作会写入所连站点。安装不继承其他浏览器的登录状态。首次构建会为本机生成预览签名。签名文件与口令保存在 `.private/android`，请保护好它们，覆盖更新时沿用同一应用 ID 和原签名。不要提交签名、口令或安装包。分发前另行确定发布签名与版本号。

## 隔离联调

在本机运行 `npm.cmd run review:local`，保持临时服务窗口打开。在另一个 PowerShell 窗口运行下列命令。将 `$device` 设为测试设备序列号，`$port` 设为临时服务在 127.0.0.1 上监听的端口。只用虚构用户和测试数据。

```powershell
npm.cmd run build:android -- --qa-port=63932
$adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
& $adb -s $device reverse --no-rebind tcp:63932 "tcp:$port"
& $adb -s $device install -r .qa/android/yinglijian-qa.apk
$app = if ($env:DN_ANDROID_APPLICATION_ID) { $env:DN_ANDROID_APPLICATION_ID } else { 'org.example.yinglijian' }
& $adb -s $device shell am start -W -n "$app/org.example.yinglijian.MainActivity"
```

QA 包仅连接手机回环地址并启用 WebView 调试。它与预览包签名和应用 ID 相同，用于本地测试机上按顺序覆盖安装。不要将 QA 包交给社区成员。联调结束后取下本次映射、关闭临时服务，并用上方的预览包装回。不要用清空应用数据的方式升级。

```powershell
& $adb -s $device reverse --remove tcp:63932
& $adb -s $device install -r .qa/android/yinglijian-preview.apk
```

## 验收

在仓库根目录运行。下列脚本使用临时 Worker 和独立的浏览器会话。

```powershell
npm.cmd run build:shared
node --test tests/android-settings.test.mjs tests/cover-sizing.test.mjs
node tests/android-gate-ui.mjs
node tests/web-access-ui.mjs
node tests/mobile-event-keyboard.mjs
node tests/mobile-navigation-ui.mjs
node tests/web-pair-code.mjs
node tests/identity-transition-ui.mjs
```

真机检查登录页和数字键盘、返回时关闭弹窗、月历手势、报名关联群聊、消息发送和系统文件选择器。在「我的 → 登录其他设备」分别验证默认的 6 位码确认登录和切换后手动生成的 12 位码直接登录，详见[换机步骤](identity.md#回来时如何登录)。涉及账号变更、登录授权和写入的验证在隔离环境内完成。
