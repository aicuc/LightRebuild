<img align="right" src="docs/flight.svg" alt="纸飞机从软件窗口中飞出" width="30%">

# LightRebuild · 轻重构

**把软件，做轻。** 为了改一张图、算一列数字，或剪掉视频开头的几秒，你会打开多大的软件？

这里用 AI 辅助开发，把这些常用操作重新做成独立的小工具。11 款网页工具中，10 款下载单个 HTML 就能断网用，轻会需要联网。另有 7 款 Mac 工具和 7 个独立作品。

**[打开工作台](https://aicuc.github.io/LightRebuild/workspace/index.html)**　·　[轻应用商店](https://aicuc.github.io/LightRebuild/store.html)　·　[全部项目](https://aicuc.github.io/LightRebuild/projects.html)　·　[更多作品](#更多作品)　·　[下载发布版](https://github.com/aicuc/LightRebuild/releases/latest)　·　[提议下一款](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml)　·　[参与开发](CONTRIBUTING.md)

<br clear="right">

## 最小应用计划

**你为了做哪一步，才打开那个大软件？** 把这一步告诉我们。我们想和你一起做出打开就能用、用完就能关掉的小工具。

[查看置顶公告](https://github.com/aicuc/LightRebuild/issues/1)　·　[提议一个任务](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml)　·　[查看开放任务](https://github.com/aicuc/LightRebuild/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22)

| 首批任务 | 你可以怎样参与 |
| --- | --- |
| [轻表导出测试 #4](https://github.com/aicuc/LightRebuild/issues/4) | 不用写代码。用示例表格测试引号、换行和空白单元格，留下结果。 |
| [轻图固定比例裁剪 #3](https://github.com/aicuc/LightRebuild/issues/3) | 给头像和视频封面加入 1∶1、16∶9 两种裁剪比例。 |
| [字幕校时 #2](https://github.com/aicuc/LightRebuild/issues/2) | 让一整份字幕提前或延后，离线导出新文件。 |

每次只解决一个明确任务。请先看任务评论，再留言认领。单文件网页默认预算为 32 KiB，联网服务和 Mac 工具分别说明依赖与数据去向。[如何参与和验收](CONTRIBUTING.md#最小应用计划)

## 一个入口，六个工具

将不同格式的文件一起拖进[工作台](https://aicuc.github.io/LightRebuild/workspace/index.html)，每个文件会在同一窗口的独立标签中打开。点击标签栏的「＋」会在同一窗口新建一个工作台标签。从这里新建、打开或拖入文件，第一份文件会在这个标签里打开。按住 Shift 点击「＋」可以另开一个工作台窗口。点击左侧「工作台」返回首页，右侧的数字菜单列出全部标签。按 ⌘ O / Ctrl O 可以直接选文件。

切换标签保留编辑进度，后台视频会暂停。每个编辑标签有独立的撤销和重做记录。橙色圆点表示有修改未保存。

| 操作 | Mac | Windows / Linux |
| --- | --- | --- |
| 撤销 | ⌘Z | Ctrl+Z |
| 重做 | ⌘⇧Z | Ctrl+Y 或 Ctrl+Shift+Z |
| 保存当前文件 | ⌘S | Ctrl+S |
| 另存为 | ⌘⇧S | Ctrl+Shift+S |

在桌面 Chrome 中，**保存**只写回当前原文件，不选择路径，也不弹出覆盖确认。首次授权时，点「允许写入」即可向 Chrome 请求权限并完成保存。更改工具栏文件名只影响另存和导出。

**另存为**会打开位置选择器。新建文件或没有原文件引用时，请先另存一次。之后按保存即可直接写入所选文件。浏览器不支持选择保存路径时，另存为会下载副本。若原文件已被其他程序修改，或写回可能破坏文件结构，工作台会保留编辑并提示另存。

**导出**菜单在编辑工具栏右侧。可选择文档、表格、演示或图片的输出格式。文档和演示通过「打印 / PDF」生成 PDF。导出不会更改原文件或保存位置。

工作台尝试只更新 DOCX 的正文、XLSX 的单元格和 PPTX 的改动页面。旧版 DOC 的简单正文、XLS 已有普通单元格中的文字和数值、PPT 的部分普通文本框可原格式保存。写入前会重新解析并核对修改。复杂排版、改公式、新增行列等可能需要另存为 DOCX、XLSX、PPTX。PSD 需另存，视频剪辑只导出片段。普通图片按原格式重新编码，可能丢失元数据。动画图片需另存静态副本。

| 拖入的文件 | 自动打开 | 可用操作 |
| --- | --- | --- |
| DOCX、DOC、TXT、MD | 轻写 | 编辑段落和标题，导出 DOCX |
| XLS、XLSX、CSV、TSV | 轻表 | 编辑单元格与常用公式，导出 XLSX |
| PPT、PPTX | 轻演 | 预览图文，点选文字修改，使用缩略图翻页、放映或打印 |
| JPG、JPEG、PNG、WebP、PSD | 轻图 | 裁剪、旋转、调整亮度与尺寸 |
| MP4、WebM、MOV、M4V、MKV、OGV | 轻播 | 默认每个视频独立打开。点「播放视频」多选或同时拖入字幕时使用播放列表。支持 SRT、VTT，解码取决于浏览器 |
| MP4 | 轻剪 | 在轻播顶部点「剪辑视频」直接截取片段，或从工作台点「剪辑视频」选文件 |

**已有演示请用工作台打开。** 打开 PPTX 后，导出副本时只重写改过的页面，保留原图和备注。复杂字体、图表和动画的预览可能与 PowerPoint 有差异。新建演示使用提纲模式，每页首行做标题，单独一行 `---` 分页。

### 在手机上使用

用手机浏览器打开[轻重构工作台](https://aicuc.github.io/LightRebuild/workspace/index.html)，点「装到手机」查看主屏幕安装步骤。首次联网缓存完成后，文档、表格、演示、图片、剪辑和播放六个工具可离线使用。放映时左右滑动翻页。

手机浏览器没有提供原文件写入权限时，点「另存为」下载副本，支持文件分享的设备也可调用系统分享菜单。重要修改请在离开页面前保存。离线缓存只包含工具，不备份打开的文件。

### 安装与离线使用

| 入口 | 使用方法 |
| --- | --- |
| 桌面应用 | 用 Chrome 打开[工作台](https://aicuc.github.io/LightRebuild/workspace/index.html)，点击「安装到桌面」。首次缓存完成后，六个工具可离线使用。 |
| 离线网页 | [下载网页包](https://aicuc.github.io/LightRebuild/downloads/LightRebuild-Web.zip)，解压后用 Chrome 打开 `LightRebuild/index.html`。内含工作台和 11 款独立网页工具。 |
| Chrome 扩展 | [下载扩展包](https://aicuc.github.io/LightRebuild/downloads/LightRebuild-Chrome.zip)并解压。在 `chrome://extensions` 开启开发者模式，选择「加载已解压的扩展程序」，选中含 `manifest.json` 的文件夹。在工具栏点击轻重构即可离线打开。 |

也可在 Mac 上双击源码目录里的 `打开办公台.command`，或从仓库根目录启动服务，用 Chrome 打开[本机工作台](http://127.0.0.1:4286/workspace/index.html)。

```sh
python3 -m http.server 4286 --bind 127.0.0.1 --directory docs
```

在支持文件处理和窗口复用的桌面 Chrome 中，安装的工作台会在已有窗口接收后续打开的文件。反复点击新版扩展图标也会切回原工作台标签。

安装后先在 Finder 右键一份 DOCX 文件，选择「打开方式 → 轻重构」。确认可用后，如要让双击默认打开，可在「显示简介 → 打开方式」选择轻重构，再选「全部更改」。对 DOC、XLS、XLSX、PPT 和 PPTX 分别设置。Windows 下可在「打开方式」中选择「始终」。注册文件关联需要安装网页版，并由使用者决定默认打开方式，详见 [Chrome 文件处理说明](https://developer.chrome.com/docs/capabilities/web-apis/file-handling)。也可以把 `docs/` 整体部署到 HTTPS 站点，入口为 `workspace/index.html`。

- TXT、MD、CSV 和 TSV 使用 UTF-8 编码。旧版 Word 97–2003 DOC（最多 6 MiB）可尝试提取正文，预览不显示原排版，隐藏或修订文字可能出现，分享前请核对。工作台也能在本机读取 Excel 97–2003 的 XLS 和 PowerPoint 97–2003 的 PPT，可分别另存为 XLSX、PPTX 副本。
- 剪辑支持常规 H.264 / AAC 的 MP4。起点受关键帧影响，片段文件可能留有选区外的数据。
- 「最近打开」最多列出 8 个文件，支持文件句柄的浏览器可在本地记住文件引用，重新打开可能需要授权。普通文件选择器的记录只在当前标签页有效。清空记录不会删除原文件。编辑内容不会自动保存。

## 轻应用商店

[进入商店](https://aicuc.github.io/LightRebuild/store.html) 后，可以搜应用名、文件格式或常用软件名，例如 Word、PS、剪映。点击应用图标查看详情、保存离线版或收藏。收藏只保存在当前浏览器。用键盘按 `/` 定位搜索框。

**每款下载版应用的下载文件和解压后文件总大小均不超过 100 MB**（100,000,000 字节）。网页只计算单个 HTML 文件，Mac 版同时核对 ZIP、解压后的文件大小和 SHA-256。限制不含操作系统、浏览器或用户数据。[运行内存单独测量](BENCHMARKS.md)。

商店现有 **15 款应用**，包括 11 款单文件网页工具、3 款 Mac 原生应用和 1 款在线 AI 专业应用。完整项目目录还包含未上架的项目。

- **办公与会议**　用轻写、轻表、轻演处理文档、表格和提案。轻会支持双人通话和屏幕共享。
- **修图与剪辑**　轻图可读取 PSD 合成图。轻剪截取 MP4 片段，视频章节整理时间戳。
- **Mac 工具**　轻舟清理查找缓存和大文件，Harbor SSH 双栏传输文件，望台查看主机状态。
- **商业画布**　[构想 LAB](https://aicuc.github.io/LightRebuild/store.html#ai) 支持商业模式画布与现金流推演。调用云端 AI 时，相关输入会发送给第三方模型服务商，请勿提交机密资料。

## 今天想完成什么？

点击工具名直接使用。在[商店首页](https://aicuc.github.io/LightRebuild/store.html)点击应用名称，选择「下载离线版」保存单个文件，或[打包下载 11 款网页工具](https://aicuc.github.io/LightRebuild/downloads/LightRebuild-Web.zip)。编辑内容不会自动保存，关闭前请导出。

| 工具 | 从这里开始 | 输出与使用范围 |
| --- | --- | --- |
| [轻写 Write](https://aicuc.github.io/LightRebuild/apps/write.html) | 打开 DOCX 或文本，选中一行设为标题，加粗重点或列出清单 | DOCX、轻写 HTML、TXT、打印为 PDF |
| [轻演 Slides](https://aicuc.github.io/LightRebuild/apps/slides.html) | 单文件版按提纲重排，首行做标题，`---` 分页。保留原版式请用[工作台](https://aicuc.github.io/LightRebuild/workspace/index.html) | PPTX、TXT 提纲、打印为 PDF |
| [轻表 Grid](https://aicuc.github.io/LightRebuild/apps/grid.html) | 打开 XLSX 或粘贴数据，试试 `=B2*C2` 或 `=SUM(D2:D8)` | XLSX、UTF-8 CSV，CSV 可选保留公式或只导出结果 |
| [轻图 Pixel](https://aicuc.github.io/LightRebuild/apps/pixel.html) | 打开 PSD 或照片、框选裁剪、旋转、调亮、按宽度缩小 | 合并图层的 PSD、PNG、JPEG、浏览器支持的 WebP |
| [轻剪 Cut](https://aicuc.github.io/LightRebuild/apps/cut.html) | 标记起止时间，保留原声或静音，直接复制音视频数据 | 普通 MP4，H.264 视频与可选 AAC 音轨 |
| [轻播 Play](https://aicuc.github.io/LightRebuild/apps/play.html) | 拖入多个视频和 SRT 或 VTT 字幕，调整倍速、连续播放 | 直接使用浏览器解码，支持的格式因设备而异 |
| [轻会 Meet](https://aicuc.github.io/LightRebuild/apps/meet.html) | 私发邀请链接，粘贴对方的回复码，点击「接通」 | 双人音视频和屏幕共享，需联网 |
| [视频章节](https://aicuc.github.io/LightRebuild/apps/chapters.html) | 按时间排序、检查重复项，填入 B 站网址可跳转到原视频 | TXT 章节清单 |
| [出行备选](https://aicuc.github.io/LightRebuild/apps/trip.html) | 结合预算、时间、室内外偏好和开放情况筛选去处 | TXT 行程备选 |
| [电脑比价](https://aicuc.github.io/LightRebuild/apps/laptop.html) | 比较购买、维修与置换方案，核对净支出和等待时间 | TXT 对比清单 |
| [考前练习](https://aicuc.github.io/LightRebuild/apps/study.html) | 按正确率和重要性，以五分钟为单位分配练习时间 | TXT 练习计划 |

### 文件打开后能保留什么？

请保留原件，先用副本尝试。工具在本机解析文件，导出会生成新文件。复杂文件请在原软件中核对后再交付。

| 格式 | 可以读写 | 主要限制 |
| --- | --- | --- |
| DOCX | 段落、标题、粗体、斜体、下划线 | 表格转为文字，不保留图片、页眉和批注 |
| PPT | 工作台按页导入旧演示，支持部分文本修改原位保存或另存为 PPTX | 尽量还原文字和图片，复杂图形、母版、动画和备注可能丢失 |
| XLS | 工作台导入旧工作簿，另存为 XLSX | 支持 Excel 97–2003 的 BIFF8，部分公式仅保留缓存结果。样式、图表和宏不保留 |
| PPTX | 工作台可在原版式上改字，导出副本 | 最多 200 页。图表和动画等对象预览有限。单文件版仅提取文字并按所选主题重排 |
| XLSX | 多工作表、文字、数值、四则运算及 SUM、AVERAGE、MIN、MAX 区域公式 | 其他公式尽量读取缓存结果或转为文字。日期可能显示为数字，图表、复杂样式、合并单元格和宏不保留 |
| PSD | 读取 8 或 16 位 RGB、灰度合成图，可裁剪、旋转、调亮和缩放 | 需要文件含合成预览。导出为白底、合并后的 8 位 RGB，不保留图层、蒙版或透明度 |

- 旧版 DOC 限 6 MiB，其他 Office 文件限 64 MiB，单个 XML 部件限 12 MiB，XML 读取总量限 32 MiB，单张图片限 24 MiB，图片总量限 96 MiB，不支持加密。轻表最多 32 张表，每张 2000 行 × 26 列，合计最多 10 万个非空单元格。
- 轻图限 1600 万像素，PSD 文件限 128 MiB。轻剪不支持剪映工程。轻剪限 2 GiB、单段非分片 MP4，每轨最多 25 万个样本。部分播放器会忽略时间边界，文件可能保留选区外的关键帧或声音，**不要用它删除敏感内容**。

### 两个人怎样开会？

用新版 Chrome 打开 [轻会](https://aicuc.github.io/LightRebuild/apps/meet.html)。发起人创建邀请，把链接私发给对方。对方打开后接受邀请，把回复码发回。发起人粘贴回复码并接通，双方按需打开摄像头或麦克风。共享屏幕期间会替换自己的摄像头画面。

邀请和回复含网络地址信息，只发给参会人。双方通过 Google 的公共 STUN 服务发现网络地址，直接连接，不提供 TURN 中继，部分公司或移动网络可能无法接通。多人入口会另开第三方 Jitsi Meet，主持人可能需要登录，详见 [Jitsi 说明](https://jitsi.org/blog/authentication-on-meet-jit-si/)。

## 原生 Mac 工具

下载包适用于 Apple Silicon 和 macOS 14 及以上。应用使用临时签名，未经 Apple 公证，系统可能阻止首次打开。本仓库发布的五款请核对[发布页](https://github.com/aicuc/LightRebuild/releases/latest)的 SHA-256，也可按源码自行构建。

| 获取方式 | 用途 | 使用前了解 |
| --- | --- | --- |
| [轻览](https://github.com/aicuc/LightRebuild/releases/latest/download/LightBrowse-arm64.zip) | 用系统 WebKit 浏览网页，⌘L 输入网址或搜索词 | [单窗口、临时会话，搜索词发往必应](mac/LightBrowse) |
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
- **单独下载，按需运行。** 网页版复用浏览器，原生工具复用系统框架。六款工具可共用工作台，独立版仍能单独打开。联网型工具按功能访问指定的服务器、视频站点或订阅服务。
- **同时量磁盘和内存。** 网页单文件以 32 KiB 为当前预算。提交改动时给出可复核的读数，参考[体积和内存实测](BENCHMARKS.md)。

## 一起重构

[提一个任务](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml)　·　[报告问题](https://github.com/aicuc/LightRebuild/issues/new?template=bug.yml)　·　[从小改动开始](CONTRIBUTING.md#第一次贡献)

本地试用只需下载或克隆仓库后打开 [docs/index.html](docs/index.html)。修改 `src/` 后运行以下命令。

```sh
python3 scripts/build.py
node --test tests/source.test.cjs
```

[MIT 许可](LICENSE) · Harbor SSH 使用 [SwiftTerm](https://github.com/migueldeicaza/SwiftTerm)，其许可随应用分发。轻舟清理的[原仓库](https://github.com/aicuc/LightClean)独立保留。

**English** · Small local-first apps for everyday tasks. Eleven single-file web tools (ten work offline) and seven native Mac projects, plus seven independent sites. [Try the tools](https://aicuc.github.io/LightRebuild/) or [suggest a task](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml). Contributions in English or Chinese are welcome.
