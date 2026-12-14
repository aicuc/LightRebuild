# 参与轻重构

## 第一次贡献

会用软件就能参与。可以[提议下一款](https://github.com/aicuc/LightRebuild/issues/new?template=idea.yml)，也可以选择下面一件小事开始。

- **试用一个边界。** 用虚构数据做一份有逗号、引号和空行的 CSV，检查导入、导出后能否原样打开。
- **减少一次操作。** 比如给轻图加一个常用裁剪比例。在提案里先说明今天需要点几次，改完要点几次。
- **降低一次内存峰值。** 测试大图片连续还原三次，附上设备、浏览器、文件规模、改动前后的读数。

请先[搜索已有提案](https://github.com/aicuc/LightRebuild/issues)，再开 Issue 或提交小范围 PR。说明用户输入、得到的结果，以及哪些功能刻意留在范围外。欢迎中文和英文。涉及个人内容时请使用合成样例，不要提交真实服务器、密钥、剪贴板历史、私人文件或日志。

## 修改单文件工具

1. Fork 后从 main 创建分支。每次改一个任务，使用原生浏览器 API，避免联网依赖、跟踪器和动态执行用户输入。
2. 修改 `src/<工具名>.html`。Office 压缩包读写在 `src/office.js`，格式转换分别在 `src/docx.js`、`src/pptx.js`、`src/xlsx.js` 和 `src/psd.js`。三款日常工具共用 `src/planner.html`，各自的字段与计算逻辑放在 `src/trip.js`、`src/laptop.js`、`src/study.js`。文件由 `<!-- script -->` 分隔界面与脚本，公共样式和文件读写在 `src/shell.html`。新增工具还需更新 `src/catalog.json`、`src/index.html` 的图标及 README。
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

## 修改 Mac 工具

使用 Apple Silicon、macOS 14+、Swift 6 和 Python 3。进入对应目录，保留相邻的 `mac/MacToolShared`。Harbor SSH 首次构建需要下载 SwiftTerm 及其依赖。

```sh
cd mac/LightClean
./scripts/test.sh
./scripts/build-app.sh release
```

测试必须使用独立的临时目录、虚构连接或私有测试剪贴板。不要放宽清理路径、用户确认、主机指纹和敏感数据保护。Harbor SSH 的常规测试跳过需要本地 SSH 服务的用例，另见[专项测试](mac/HarborSSH/README.md)。轻览、轻舟清理、Harbor SSH、拾贴和望台构建完成后，在仓库根目录运行 `./scripts/package-mac.sh`。

[拾影](mac/VideoDock) 的原站包和[轻盈代理](mac/LightProxy) 的第三方核心独立维护，构建前请阅读各自的依赖清单。不要提交 vendor、核心二进制、订阅配置或真实登录材料。

## 生成发布包

网页工具运行 `python3 scripts/build.py && python3 scripts/package-web.py`，输出在 `dist/`。维护者也可手动运行 [Build downloadable packages](https://github.com/aicuc/LightRebuild/actions/workflows/packages.yml) 在独立的 macOS 环境构建，得到五个应用压缩包、网页合集和 SHA-256 清单。工作流只生成构建产物，不会自动发布。

## 提交前

请记录[资源变化](BENCHMARKS.md)，补充能复现改动的测试。欢迎使用 AI 辅助实现，提交者需要理解并复核代码、许可、错误路径和文件安全。仅提交有权按 [MIT](LICENSE) 分发的内容。保留第三方许可，不复制商业软件的图标、素材和源码。
