# 拾影 · VideoDock

[原站下载 1.0.1](https://tools.aihhhh.cn/downloads/VideoDock-1.0.1-arm64.zip) · [校验清单](https://tools.aihhhh.cn/releases.json) · 92,191,281 字节。第三方可执行文件不随本仓库分发。

输入一个视频 URL，解析标题、来源与时长，选择 720p、1080p 或最佳可用画质，下载到本机，或下载完成后在窗口下方播放。

## 使用

需要 Apple Silicon Mac 与 macOS 14+。从 https://tools.aihhhh.cn 下载 ZIP，解压后将「拾影.app」拖入应用程序。内置 yt-dlp、Deno、FFmpeg 与 FFprobe，不需要安装 Homebrew、Python 或其它运行环境。

1. 粘贴 `https://` 或 `http://` 的单个视频链接，点击「解析链接」。
2. 选择清晰度上限与保存位置，点击「下载视频」或「下载并播放」。
3. 每次下载在保存位置建立独立子目录，完成后可播放或在 Finder 中定位。

「下载并播放」先下载完整文件，再使用系统播放器播放，不提供边下载边播。优先选择 H.264 / AAC 格式；站点仅提供其它格式时可能需要第三方播放器。文件保留在本机，不上传到服务器。

YouTube、腾讯视频、爱奇艺等站点的支持取决于 yt-dlp 当前版本、网络、地区、视频公开状态与访问权限。无法保证任何视频都可下载。不提供 DRM 解密或付费权限绕过。仅保存你有权下载的内容。播放列表与直播暂不支持。若站点提示登录，可手动选择读取已登录的本机浏览器状态后重新解析；这不能保证消除反机器人或地区限制。

单文件最大声明大小为 20 GiB（站点未知大小时不能保证此限制）；下载任务最长 2 小时，解析最长 2 分钟。取消会同时终止 yt-dlp 与其合并子进程，未完成文件保留在本次子目录，由用户自行处理。关闭最后一个窗口会退出；任务进行中会提示取消或继续。

当前应用采用临时签名，未经过 Apple 公证。首次安装受系统拦截时，确认来源和 SHA-256 后，在系统设置「隐私与安全性」查看系统允许的打开方式。不要关闭系统整体安全保护。

## 开发

Swift 6 / SwiftUI / AVKit。`scripts/test.sh` 运行核心测试（不依赖 Xcode XCTest）；`scripts/build-app.sh` 打包。需先将官方 yt-dlp macOS 可执行文件及校验清单、Deno arm64 ZIP 及官方校验文件放入 vendor/，再运行 `scripts/build-ffmpeg.sh` 从 FFmpeg 7.1.1 官方源码构建仅用于本机容器合并的静态版本。FFmpeg 禁用网络、外部编码库和自动依赖，部署目标 macOS 14。

应用通过参数数组启动工具，不调用 shell；忽略用户 yt-dlp 配置、插件及远程组件，默认不读取浏览器 Cookie；只有用户在界面手动选择 Chrome、Safari 或 Firefox 时才读取该浏览器的本机登录状态，可能触发钥匙串授权。不导出 Cookie 文件或上传到本站。下载路径必须位于本次下载目录。会继承系统当前进程网络代理环境，但不自动读取浏览器或其它应用的代理配置。站点变动后需要更新打包的 yt-dlp 版本。

第三方许可与 FFmpeg 对应源码、构建脚本位于应用的 `Contents/Resources/Licenses/`。yt-dlp、Deno 来自各自官方发布包并验证 SHA-256。

## 自行构建所需文件

在此目录下创建 `vendor/`。从 [yt-dlp](https://github.com/yt-dlp/yt-dlp/releases) 下载 `yt-dlp_macos` 和 `SHA2-256SUMS`，分别保存为 `yt-dlp`、`yt-dlp-SHA256SUMS`。在 [Deno 发布页](https://github.com/denoland/deno/releases) 获取 `deno-aarch64-apple-darwin.zip` 及其校验文件，保存为 `deno.zip`、`deno.sha256sum`。从 [FFmpeg](https://ffmpeg.org/releases/ffmpeg-7.1.1.tar.xz) 获取 `ffmpeg-7.1.1.tar.xz` 并核验来源。另需准备对应版本的许可文件，按打包脚本要求命名为 `yt-dlp-LICENSE`、`yt-dlp-THIRD_PARTY_LICENSES.txt` 和 `deno-LICENSE`。以上文件都放在 `vendor/`。运行 `./scripts/build-ffmpeg.sh` 后执行 `./scripts/build-app.sh`。
