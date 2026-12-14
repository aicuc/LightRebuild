<img align="right" src="docs/flight.svg" alt="纸飞机从软件窗口中飞出" width="30%">

# LightRebuild · 轻重构

**把软件，做轻。** 为了改一张图、算一列数字，或剪掉视频开头的几秒，你会打开多大的软件？

这里用 AI 辅助开发，把这些常用操作重新做成独立的小工具。网页工具无需账号、安装或在线模型。下载一个 HTML 文件，断网也能用。

**[打开工具目录](https://aicuc.github.io/LightRebuild/)**　·　[更多作品](#更多作品)　·　[下载发布版](https://github.com/aicuc/LightRebuild/releases/latest)　·　[提议下一款](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml)　·　[参与开发](CONTRIBUTING.md)

<br clear="right">

## 今天想完成什么？

点击工具名直接使用。在[目录](https://aicuc.github.io/LightRebuild/)点「下载离线版」保存单个文件，或[一次下载九款](https://github.com/aicuc/LightRebuild/releases/latest/download/LightRebuild-Web.zip)。编辑内容不会自动保存，关闭前请导出。

| 工具 | 从这里开始 | 可以带走的文件 |
| --- | --- | --- |
| [轻写 Write](https://aicuc.github.io/LightRebuild/apps/write.html) | 打开文字，选中一行设为标题，加粗重点或列出清单 | 可重新打开的轻写 HTML、TXT、打印为 PDF |
| [轻演 Slides](https://aicuc.github.io/LightRebuild/apps/slides.html) | 用独占一行的 `---` 分页，首行做标题，按方向键放映 | TXT 提纲、打印为 PDF |
| [轻表 Grid](https://aicuc.github.io/LightRebuild/apps/grid.html) | 粘贴一块数据，试试 `=B2*C2` 或 `=SUM(D2:D8)` | UTF-8 CSV，可选保留公式或只导出结果 |
| [轻图 Pixel](https://aicuc.github.io/LightRebuild/apps/pixel.html) | 选照片、框选裁剪、旋转、调亮、按宽度缩小 | PNG、JPEG、浏览器支持的 WebP |
| [轻剪 Cut](https://aicuc.github.io/LightRebuild/apps/cut.html) | 标记起止时间，保留原声或静音，直接复制音视频数据 | 普通 MP4，H.264 视频与可选 AAC 音轨 |
| [视频章节](https://aicuc.github.io/LightRebuild/apps/chapters.html) | 按时间排序、检查重复项，填入 B 站网址可跳转到原视频 | TXT 章节清单 |
| [出行备选](https://aicuc.github.io/LightRebuild/apps/trip.html) | 结合预算、时间、室内外偏好和开放情况筛选去处 | TXT 行程备选 |
| [电脑比价](https://aicuc.github.io/LightRebuild/apps/laptop.html) | 比较购买、维修与置换方案，核对净支出和等待时间 | TXT 对比清单 |
| [考前练习](https://aicuc.github.io/LightRebuild/apps/study.html) | 按正确率和重要性，以五分钟为单位分配练习时间 | TXT 练习计划 |

**格式边界**　这些是独立实现的常用操作。当前不能直接编辑 DOCX、PPTX、XLSX、PSD 或剪映工程。轻表最多 2000 行 × 26 列，轻图最多 1600 万像素。轻剪限 2 GiB、单段非分片 MP4，每轨最多 25 万个样本。部分播放器会忽略时间边界，文件可能保留选区外的关键帧或声音，**不要用它删除敏感内容**。

## 原生 Mac 工具

下载包适用于 Apple Silicon 和 macOS 14 及以上。应用使用临时签名，未经 Apple 公证，系统可能阻止首次打开。本仓库发布的四款请核对[发布页](https://github.com/aicuc/LightRebuild/releases/latest)的 SHA-256，也可按源码自行构建。

| 获取方式 | 用途 | 使用前了解 |
| --- | --- | --- |
| [轻舟清理](https://github.com/aicuc/LightRebuild/releases/latest/download/LightClean-arm64.zip) | 分析缓存、日志和大文件，逐项确认后清理 | [先核对路径，默认移入废纸篓](mac/LightClean) |
| [Harbor SSH](https://github.com/aicuc/LightRebuild/releases/latest/download/HarborSSH-arm64.zip) | 双栏传文件、终端、远程文本编辑 | [首次连接请核对主机指纹](mac/HarborSSH) |
| [拾贴](https://github.com/aicuc/LightRebuild/releases/latest/download/ClipHarbor-arm64.zip) | 在菜单栏搜索和收藏剪贴板历史 | [每次启动默认暂停，复制敏感内容前请暂停](mac/ClipHarbor) |
| [望台](https://github.com/aicuc/LightRebuild/releases/latest/download/ServerKeeper-arm64.zip) | 通过 SSH 查看 Linux 主机负载、内存和服务状态 | [首次连接核对指纹，无需在远端安装代理](mac/ServerKeeper) |
| [拾影 · 原站下载](https://tools.aihhhh.cn/downloads/VideoDock-1.0.1-arm64.zip) | 选择画质，保存有权下载的视频并在本机播放 | [使用与源码](mac/VideoDock) · [原站校验清单](https://tools.aihhhh.cn/releases.json)，含媒体工具，约 88 MiB |
| [轻盈代理 · 源码版](mac/LightProxy) | 菜单栏网络速率、代理分组与订阅管理 | 自行准备 Mihomo 核心。后台服务需要管理员授权，未提供安装包 |

## 更多作品

以下七个独立站点需要联网，使用各自的代码和许可。它们不包含在轻重构离线包内。

| 作品 | 可以做什么 | 原仓库 |
| --- | --- | --- |
| [透壁](https://toubi.hicuc.com/) | 通过 3D 房屋模型了解隐蔽工程 | [home-xray-lab](https://github.com/aicuc/home-xray-lab) |
| [观构](https://guangou.hicuc.com/) | 拆解古建筑中的斗拱与榫卯 | [dougong-3d-atlas](https://github.com/aicuc/dougong-3d-atlas) |
| [破门](https://pomen.hicuc.com/) | 浏览新能源车机械开门图谱 | [ev-escape-atlas](https://github.com/aicuc/ev-escape-atlas) |
| [感官模拟馆](https://hicuc.com/) | 探索可交互的声画场景 | [sensy](https://github.com/aicuc/sensy) |
| [云禅古寺](https://simiao.hicuc.com/) | 漫游虚拟寺庙 | [simiao](https://github.com/aicuc/simiao) |
| [Sourcever](https://aicuc.github.io/sourcever/) | 浏览人类能力图谱 | [sourcever](https://github.com/aicuc/sourcever) |
| [SponsorFit](https://sponsorfit-open-source.vercel.app/) | 梳理开源项目的潜在赞助方 | [SponsorFit](https://github.com/aicuc/SponsorFit) |

## 如何让它一直小下去？

- **先写一句任务。** 例如「把一段访谈从第 15 秒截到第 40 秒」。如果需要一整页设置，先看看能删掉什么。
- **单独下载，按需运行。** 网页版复用浏览器，原生工具复用系统框架。没有统一启动器或必装的后台服务。联网型工具按功能访问指定的服务器、视频站点或订阅服务。
- **同时量磁盘和内存。** 网页单文件以 32 KiB 为当前预算。提交改动时给出可复核的读数，参考[体积和内存实测](BENCHMARKS.md)。

## 一起重构

[提一个任务](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml)　·　[报告问题](https://github.com/aicuc/LightRebuild/issues/new?template=bug.yml)　·　[从小改动开始](CONTRIBUTING.md#第一次贡献)

本地试用只需下载或克隆仓库后打开 [docs/index.html](docs/index.html)。修改 `src/` 后运行以下命令。

```sh
python3 scripts/build.py
node --test tests/source.test.cjs
```

[MIT 许可](LICENSE) · Harbor SSH 使用 [SwiftTerm](https://github.com/migueldeicaza/SwiftTerm)，其许可随应用分发。轻舟清理的[原仓库](https://github.com/aicuc/LightClean)独立保留。

**English** · Small local-first apps for everyday tasks. Nine standalone HTML tools and six native Mac projects, plus seven independent sites. [Try the tools](https://aicuc.github.io/LightRebuild/) or [suggest a task](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml). Contributions in English or Chinese are welcome.
