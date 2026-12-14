<img align="right" src="docs/flight.svg" alt="纸飞机从软件窗口中飞出" width="30%">

# LightRebuild · 轻重构

**把软件，做轻。** 为了改一张图、算一列数字，或剪掉视频开头的几秒，你会打开多大的软件？

这里用 AI 辅助开发，把这些常用操作重新做成独立的小工具。网页工具无需账号、安装或在线模型。下载一个 HTML 文件，断网也能用。

**[打开工具目录](https://aicuc.github.io/LightRebuild/)**　·　[下载发布版](https://github.com/aicuc/LightRebuild/releases/latest)　·　[提议下一款](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml)　·　[参与开发](CONTRIBUTING.md)

<br clear="right">

## 今天想完成什么？

点击工具名直接使用。在[目录](https://aicuc.github.io/LightRebuild/)点「下载离线版」保存单个文件，或[一次下载五款](https://github.com/aicuc/LightRebuild/releases/latest/download/LightRebuild-Web.zip)。编辑内容不会自动保存，关闭前请导出。

| 工具 | 从这里开始 | 可以带走的文件 |
| --- | --- | --- |
| [轻写 Write](https://aicuc.github.io/LightRebuild/apps/write.html) | 打开文字，选中一行设为标题，加粗重点或列出清单 | 可重新打开的轻写 HTML、TXT、打印为 PDF |
| [轻演 Slides](https://aicuc.github.io/LightRebuild/apps/slides.html) | 用独占一行的 `---` 分页，首行做标题，按方向键放映 | TXT 提纲、打印为 PDF |
| [轻表 Grid](https://aicuc.github.io/LightRebuild/apps/grid.html) | 粘贴一块数据，试试 `=B2*C2` 或 `=SUM(D2:D8)` | UTF-8 CSV，可选保留公式或只导出结果 |
| [轻图 Pixel](https://aicuc.github.io/LightRebuild/apps/pixel.html) | 选照片、框选裁剪、旋转、调亮、按宽度缩小 | PNG、JPEG、浏览器支持的 WebP |
| [轻剪 Cut](https://aicuc.github.io/LightRebuild/apps/cut.html) | 标记起止时间，保留原声或静音，直接复制音视频数据 | 普通 MP4，H.264 视频与可选 AAC 音轨 |

**格式边界**　这些是独立实现的常用操作。当前不能直接编辑 DOCX、PPTX、XLSX、PSD 或剪映工程。轻表最多 2000 行 × 26 列，轻图最多 1600 万像素。轻剪限 2 GiB、单段非分片 MP4，每轨最多 25 万个样本。部分播放器会忽略时间边界，文件可能保留选区外的关键帧或声音，**不要用它删除敏感内容**。

## 原生 Mac 工具

下载包适用于 Apple Silicon 和 macOS 14 及以上。应用使用临时签名，未经 Apple 公证，系统可能阻止首次打开。请核对[发布页](https://github.com/aicuc/LightRebuild/releases/latest)的 SHA-256，也可按源码自行构建。

| 下载 | 用途 | 使用前了解 |
| --- | --- | --- |
| [轻舟清理](https://github.com/aicuc/LightRebuild/releases/latest/download/LightClean-arm64.zip) | 分析缓存、日志和大文件，逐项确认后清理 | [先核对路径，默认移入废纸篓](mac/LightClean) |
| [Harbor SSH](https://github.com/aicuc/LightRebuild/releases/latest/download/HarborSSH-arm64.zip) | 双栏传文件、终端、远程文本编辑 | [首次连接请核对主机指纹](mac/HarborSSH) |
| [拾贴](https://github.com/aicuc/LightRebuild/releases/latest/download/ClipHarbor-arm64.zip) | 在菜单栏搜索和收藏剪贴板历史 | [每次启动默认暂停，复制敏感内容前请暂停](mac/ClipHarbor) |

## 如何让它一直小下去？

- **先写一句任务。** 例如「把一段访谈从第 15 秒截到第 40 秒」。如果需要一整页设置，先看看能删掉什么。
- **单独下载，按需运行。** 网页版复用浏览器，原生工具复用系统框架。没有统一启动器或必装的后台服务。SSH 会连接你指定的服务器。
- **同时量磁盘和内存。** 网页单文件以 32 KiB 为当前预算。提交改动时给出可复核的读数，参考[体积和内存实测](BENCHMARKS.md)。

## 一起重构

[提一个任务](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml)　·　[报告问题](https://github.com/aicuc/LightRebuild/issues/new?template=bug.yml)　·　[从小改动开始](CONTRIBUTING.md#第一次贡献)

本地试用只需下载或克隆仓库后打开 [docs/index.html](docs/index.html)。修改 `src/` 后运行以下命令。

```sh
python3 scripts/build.py
node --test tests/source.test.cjs
```

[MIT 许可](LICENSE) · Harbor SSH 使用 [SwiftTerm](https://github.com/migueldeicaza/SwiftTerm)，其许可随应用分发。轻舟清理的[原仓库](https://github.com/aicuc/LightClean)独立保留。

**English** · Small local-first apps for everyday tasks. Five standalone HTML tools and three native Mac apps. [Try the tools](https://aicuc.github.io/LightRebuild/) or [suggest a task](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml). Contributions in English or Chinese are welcome.
