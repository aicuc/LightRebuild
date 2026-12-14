# 轻览 · LightBrowse

macOS 14 及以上的 Apple Silicon Mac。一个窗口、一条地址栏，网页由系统 WebKit 渲染。没有内置浏览器引擎、扩展商店或后台更新器。

[下载 ZIP](https://github.com/aicuc/LightRebuild/releases/latest/download/LightBrowse-arm64.zip) · [校验清单](https://github.com/aicuc/LightRebuild/releases/latest/download/SHA256SUMS.txt)

- 按 ⌘L 输入网址。省略协议时使用 HTTPS，普通搜索词会发给必应。HTTP 页面未加密。
- ⌘[ / ⌘] 后退和前进，⌘R 刷新或停止。新窗口链接在当前页打开。
- 默认使用临时网站数据，关闭最后一个窗口退出。下次启动要重新登录。这不提供网络匿名性。
- 只支持基础网页浏览，未实现下载管理、扩展、密码管理、书签同步或多标签。需要弹窗、摄像头、麦克风等功能的页面请用完整浏览器打开。

应用使用临时签名，尚未经过 Apple 公证。可用 Swift 6 和 macOS Command Line Tools 在本目录构建。自检使用内置 HTML，不访问网站或个人浏览数据。

```sh
./scripts/test.sh
./scripts/build-app.sh
dist/轻览.app/Contents/MacOS/LightBrowse --self-test
```
