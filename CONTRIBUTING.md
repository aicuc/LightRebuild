# 参与轻重构

## 最小应用计划

从[置顶公告](https://github.com/aicuc/LightRebuild/issues/1)进入，或者直接[提交一个真实任务](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml)。仅试用或反馈时，在对应 Issue 下写明设备、输入样例和结果即可。

1. **提案**　写出现在的操作、想省掉哪一步、输入和预期输出。附虚构样例和能判断成败的例子。
2. **认领**　先查重并阅读评论。准备动手时留言说明范围。暂停时更新进度，方便别人接手。维护者用 `help wanted` 标记开放任务，适合新人的任务加 `good first issue`。
3. **提交**　PR 关联 Issue，说明验证过的设备、正常路径、异常输入、文件大小和资源变化。只交付约定的任务。需要联网的功能须说明发送的内容、接收方和触发时机。
4. **验收**　维护者用提案中的样例复测，检查离线能力或联网提示、体积和兼容性。合并后在 Issue 记录结果。新应用还要通过对应平台的商店检查，发布后附体验链接。

评审时优先看任务是否经常发生、能否去掉重复操作、现有工具是否已能完成。能改进已有工具时，优先复用它。不要为了压缩文件体积而牺牲数据完整性、错误提示或可访问性。

## 第一次贡献

会用软件就能参与。可以[提议下一款](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml)，也可以选择下面一件小事开始。

- **试用一个边界。** 用虚构数据做一份有逗号、引号和空行的 CSV，检查导入、导出后能否原样打开。
- **减少一次操作。** 比如给轻图加一个常用裁剪比例。在提案里先说明今天需要点几次，改完要点几次。
- **降低一次内存峰值。** 测试大图片连续还原三次，附上设备、浏览器、文件规模、改动前后的读数。

请先[搜索已有提案](https://github.com/aicuc/LightRebuild/issues)，再开 Issue 或提交小范围 PR。说明用户输入、得到的结果，以及哪些功能刻意留在范围外。欢迎中文和英文。涉及个人内容时请使用合成样例，不要提交真实服务器、密钥、剪贴板历史、私人文件或日志。

## 修改单文件工具

1. Fork 后从 main 创建分支。每次改一个任务，使用原生浏览器 API，避免联网依赖、跟踪器和动态执行用户输入。
2. 修改 `src/<工具名>.html`。Office 压缩包读写在 `src/office.js`，格式转换分别在 `src/docx.js`、`src/pptx.js`、`src/xlsx.js` 和 `src/psd.js`。三款日常工具共用 `src/planner.html`，各自的字段与计算逻辑放在 `src/trip.js`、`src/laptop.js`、`src/study.js`。文件由 `<!-- script -->` 分隔界面与脚本，公共样式和文件读写在 `src/shell.html`。新增工具还需更新 `src/catalog.json`、`src/icons.json`、`src/store-info.json` 及 README。
3. 运行下方命令，提交源码和生成的 `docs/`。构建会检查每款工具的 32 KiB 预算。如需调整，请在 PR 中给出用户收益和实测数据。
4. 打开刚生成的文件，对离线工具断网验证打开、编辑、保存、重新打开。检查空文件、格式错误、取消和移动端宽度。说明是否测试了键盘操作。

```sh
python3 scripts/build.py
node --test tests/source.test.cjs
```

完整交互测试还需要 Node.js 22+、桌面 Chrome、FFmpeg 和 ffprobe。以下命令将 Playwright 驱动和独立格式读取器安装在临时目录。运行时生成虚构文件并打印截图所在的临时目录。

```sh
deps=$(mktemp -d)
npm install --prefix "$deps" playwright-core
NODE_PATH="$deps/node_modules" node tests/browser.cjs
node --test tests/mp4.cjs
python3 -m venv "$deps/venv"
"$deps/venv/bin/pip" install python-docx python-pptx openpyxl psd-tools Pillow
PYTHON="$deps/venv/bin/python" NODE_PATH="$deps/node_modules" node tests/formats.cjs
NODE_PATH="$deps/node_modules" node tests/media.cjs
```

格式测试用独立库检查导出的内容。媒体测试用两个隔离的 Chrome 会话和模拟设备检查双向通话、共享与挂断。测试可能访问公共 STUN 服务，同机测试无法覆盖不同运营商之间的网络条件。

## 修改工作台

网页外壳和文件分派位于 `src/workspace/`。独立工具生成完成后，`scripts/editors.py` 从六个单文件中提取界面和脚本，替换共用外壳，以适配离线网页及扩展的脚本安全策略。原版式演示的渲染与编辑位于 `src/workspace/layout.js` 和 `layout.css`，媒体工具的接入逻辑位于 `media.js`。用 `src/office.js` 读写原始 ZIP 条目。`save.js` 管理工作台的文件授权和写入，`preserve.js` 更新 DOCX 和 XLSX 的原始内容。`office-history.js` 和 `media-history.js` 按标签管理撤销、重做与已保存状态。旧版 Office 通过 `src/workspace/compound.js` 读取复合文档，再交给 `doc.js`、`xls.js` 和 `ppt.js` 解析。`ppt-save.js` 负责更新旧版演示的文本与引用，写入前会重新解析并比对文本。PWA 清单的扩展名、首页文件选择器和脚本路由应保持一致。

`python3 scripts/build.py` 同时生成 `docs/workspace/`、`dist/LightRebuild-Chrome/` 和 `dist/LightRebuild-Chrome.zip`。运行 `python3 scripts/package-web.py --pages` 刷新 `docs/downloads/` 的网页和扩展下载包，CI 会对照构建内容核验。运行下列离线检查及交互回归，测试时使用合成文件。第二条浏览器测试前请在另一个终端按 README 启动本机服务。

```sh
python3 tests/workspace_test.py
node --test tests/compound.test.cjs tests/doc.test.cjs tests/xls.test.cjs tests/ppt.test.cjs tests/office-zip.test.cjs
NODE_PATH="$deps/node_modules" node tests/workspace.cjs
BASE=http://127.0.0.1:4286/ NODE_PATH="$deps/node_modules" node tests/workspace.cjs
BASE=http://127.0.0.1:4286/ NODE_PATH="$deps/node_modules" node tests/workspace-tabs.cjs
BASE=http://127.0.0.1:4286/ NODE_PATH="$deps/node_modules" node tests/workspace-media.cjs
BASE=http://127.0.0.1:4286/ NODE_PATH="$deps/node_modules" node tests/workspace-history.cjs
BASE=http://127.0.0.1:4286/ NODE_PATH="$deps/node_modules" node tests/workspace-save.cjs
BASE=http://127.0.0.1:4286/ PYTHON="$deps/venv/bin/python" NODE_PATH="$deps/node_modules" node tests/workspace-preserve.cjs
"$deps/node_modules/.bin/playwright-core" install --no-shell chromium
NODE_PATH="$deps/node_modules" node tests/extension.cjs
```

有 LibreOffice 和格式测试的 Python 环境时，可额外验证旧版 Office。以下测试用 LibreOffice 生成临时样本并独立回读修改后的 PPT，浏览器离线完成导入、编辑和导出。若 `soffice` 不在搜索路径，请设置 `SOFFICE` 指向可执行文件。

```sh
PYTHON="$deps/venv/bin/python" NODE_PATH="$deps/node_modules" node tests/workspace-legacy.cjs
```

系统文件交付测试模拟 Chrome 的 `launchQueue`。实际桌面关联需另在目标系统安装网页应用并授权。扩展回归只会在临时浏览器配置中加载扩展。

## 修改 Mac 工具

使用 Apple Silicon、macOS 14+、Swift 6 和 Python 3。进入对应目录，保留相邻的 `mac/MacToolShared`。Harbor SSH 首次构建需要下载 SwiftTerm 及其依赖。

```sh
cd mac/LightClean
./scripts/test.sh
./scripts/build-app.sh release
```

测试必须使用独立的临时目录、虚构连接或私有测试剪贴板。不要放宽清理路径、用户确认、主机指纹和敏感数据保护。Harbor SSH 的常规测试跳过需要本地 SSH 服务的用例，另见[专项测试](mac/HarborSSH/README.md)。轻览、轻舟清理、Harbor SSH、拾贴和望台构建完成后，在仓库根目录运行 `./scripts/package-mac.sh`。

[拾影](mac/VideoDock) 的原站包和[轻盈代理](mac/LightProxy) 的第三方核心独立维护，构建前请阅读各自的依赖清单。不要提交 vendor、核心二进制、订阅配置或真实登录材料。

## 应用上架

首页 `docs/index.html` 默认进入工作台，保留旧的项目目录锚点。商店由 `scripts/build.py` 生成到 `docs/store.html`，旧的 `docs/store/index.html` 自动跳转到商店。完整项目目录由 `src/projects.html` 生成到 `docs/projects.html`。在 `src/store-info.json` 为每个可用工具写一句用途、搜索词和使用限制。外部包和仅供构建的源码留在项目目录。

下载文件及解压后所有文件合计必须分别不超过 100,000,000 字节，网页工具还保留 32 KiB 的单文件预算。普通构建无需联网。Mac 版本固定到已发布的 GitHub Release，商店不使用会随时间变化的 latest 链接。更新时先发布构建好的安装包，在目录中同步下载字节数，然后用真实版本号替换下例中的 v0.3.0。已上架的旧包未改变时保留原有记录。

```sh
python3 scripts/store.py --record v0.3.0 dist
python3 scripts/store.py --verify
python3 scripts/build.py
python3 tests/store_test.py
NODE_PATH="$deps/node_modules" node tests/store.cjs
```

`--record` 读取每个包并将下载字节数、解压字节数和 SHA-256 写入 `src/store-mac.json`。提交前必须用 `--verify` 从发布页重新下载比对。提交记录、详情、源文件和生成页面。请勿手写或猜测大小。

## 生成发布包

网页工具运行 `python3 scripts/build.py && python3 scripts/package-web.py`，输出在 `dist/`。维护者也可手动运行 [Build downloadable packages](https://github.com/aicuc/LightRebuild/actions/workflows/packages.yml) 在独立的 macOS 环境构建，得到五个应用压缩包、网页合集和 SHA-256 清单。工作流只生成构建产物，不会自动发布。

## 提交前

请记录[资源变化](BENCHMARKS.md)，补充能复现改动的测试。欢迎使用 AI 辅助实现，提交者需要理解并复核代码、许可、错误路径和文件安全。仅提交有权按 [MIT](LICENSE) 分发的内容。保留第三方许可，不复制商业软件的图标、素材和源码。
