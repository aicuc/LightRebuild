# 望台 · ServerKeeper

Apple Silicon / macOS 14+ 原生 Linux 服务器状态工具，通过本机系统 SSH 连接，无远程代理与订阅。

添加主机/IP、端口、用户名，可选默认 SSH 密钥/Agent、指定私钥或密码。首次连接需通过服务器控制台等可信渠道核对 SHA256 指纹，确认后单独固定；主机密钥改变会阻止连接，只有确认重装或密钥轮换后才手动重新核验。

- CPU：读取两次 /proc/stat，间隔约1秒计算；CPU 不可计算时显示未知。
- 内存：优先使用 MemAvailable，旧系统用空闲/缓存近似；显示逻辑内存使用率。
- 磁盘：显示根分区 `/`，不汇总其它挂载点。
- 负载、运行时间、内核、主机名与采集时间。
- 用户配置的 systemd 服务状态、journalctl 最近100行。非 systemd 环境显示不支持，日志范围由 SSH 账户权限决定。
- 多服务器、刷新选中/全部、可选每30秒刷新。新连接需先单独核验指纹，批量刷新不自动信任。不会自动提权、安装代理、重启服务或修改服务器文件。

密码/私钥口令只存本机钥匙串；SSH 凭据助手仅能读取当前连接的一次性请求，使用后即清理，不能通过连接 ID 直接导出长期凭据；配置文件没有密码。编辑相同连接时留空保留凭据；改变主机、端口、用户名、认证方式或私钥会建立新的凭据身份，旧凭据不会用于新连接。读取旧配置失败时不会覆盖原配置。

连接与独立 known_hosts 存于 `~/Library/Application Support/ServerKeeper/`，不读取用户 SSH 配置、不修改系统 known_hosts、不转发 Agent。默认密钥/Agent 认证仍可使用系统 SSH Agent，但不将 Agent 转发到远端。网络不可达的机器需先连接已有 VPN；不提供代理跳板机、隧道或 NAT 穿透。

应用使用临时签名，尚未 Apple 公证。下载与安装说明：[GitHub Releases](https://github.com/aicuc/LightRebuild/releases/latest) 。

## 开发与验证

`scripts/build-app.sh` 打包；`scripts/test.sh` 运行离线检查，仅使用虚构样例，不连接真实主机。`望台.app/Contents/MacOS/ServerKeeper --snapshot /绝对路径.png` 使用虚构服务器数据生成自身视图快照，不读取连接配置或联网，仅截取本应用的虚构预览窗口。
