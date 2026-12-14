import Foundation
import SwiftUI
import Combine
import AppKit
import Network

@MainActor final class ProxyModel: ObservableObject {
    @Published private(set) var menu = MenuState()
    private let engine = MihomoEngine()
    private let store = ProfileStore()
    private lazy var proxy = ProxySystemControl(serviceEnabled: { [weak self] in self?.engine.usesPrivilegedService == true })
    private var profile: StoredProfile?
    private var timer: Timer?
    var onError: ((String) -> Void)?
    // Operational errors stay in the menu/window; timer ticks never open modal alerts.
    private var message: String?
    private var subscriptionTask: Task<Void, Never>?
    private var quitAfterOperation = false
    private var terminationPrepared = false
    private func finishOperation() {
        busy = false; rebuild()
        if quitAfterOperation {
            quitAfterOperation = false
            Task { @MainActor [weak self] in self?.quit() }
        }
    }
    private var proxyActive = false
    private var busy = false
    private var automaticRetryAt = Date.distantPast
    private var automaticFailures = 0
    private var desiredTun = UserDefaults.standard.bool(forKey: "tunEnabled") {
        didSet { UserDefaults.standard.set(desiredTun, forKey: "tunEnabled") }
    }
    private var testTask: Task<Void, Never>?
    private let wakeRecovery = WakeRecovery()
    private let networkMonitor = NWPathMonitor()
    private var powerObservers: [NSObjectProtocol] = []

    private func configureWakeRecovery() {
        wakeRecovery.recover = { [weak self] settings in
            guard let self else { throw CancellationError() }
            guard !self.busy, self.networkMonitor.currentPath.status == .satisfied else { throw CancellationError() }
            self.busy = true; self.message = "正在恢复睡眠前的代理连接…"; self.rebuild()
            defer { self.finishOperation() }
            var restoreSystemProxy = settings.systemProxy
            if self.proxy.hasPendingRestore { restoreSystemProxy = try self.proxy.restore() && restoreSystemProxy; self.proxyActive = false }
            self.engine.stop()
            guard self.engine.state == .stopped else { throw EngineError.processFailed }
            try Task.checkCancellation()
            try await self.engine.start(configurationURL: self.store.configURL, tun: settings.tun)
            try Task.checkCancellation()
            try await self.engine.changeMode(settings.mode)
            if restoreSystemProxy, let port = self.engine.mixedPort {
                try self.proxy.activate(port: Int(port)); self.proxyActive = true
            }
            self.desiredTun = settings.tun
            self.message = nil
        }
        wakeRecovery.failed = { [weak self] in
            self?.message = "唤醒后自动重连未成功，请检查 Wi-Fi 或 VPN 服务。网络恢复时会再次尝试。"
            self?.rebuild()
        }
        let center = NSWorkspace.shared.notificationCenter
        powerObservers.append(center.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                let settings: ResumeSettings? = self.engine.state == .running || self.engine.state == .starting
                    ? ResumeSettings(tun: self.engine.tunActive || self.desiredTun, systemProxy: self.proxyActive, mode: self.engine.mode) : nil
                self.testTask?.cancel(); self.testTask = nil
                self.wakeRecovery.willSleep(settings: settings)
            }
        })
        powerObservers.append(center.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.wakeRecovery.didWake() }
        })
        networkMonitor.pathUpdateHandler = { [weak self] path in
            guard path.status == .satisfied else { return }
            Task { @MainActor in self?.wakeRecovery.networkAvailable() }
        }
        networkMonitor.start(queue: DispatchQueue(label: "local.lightproxy.network"))
    }

    init() {
        profile = store.load()
        if CommandLine.arguments.contains("--enable-tun") { desiredTun = true }
        configureWakeRecovery()
        rebuild()
        timer = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
        if let timer { RunLoop.main.add(timer, forMode: .common) }
        if profile != nil { start() }
        else { message = "请填写订阅地址，保存后会自动连接。"; rebuild() }
    }
    func synchronize() { rebuild() }
    private func tick() {
        if wakeRecovery.sleeping || wakeRecovery.pending != nil { rebuild(); return }
        if proxyActive, case .failed = engine.state {
            do { try proxy.restore(); proxyActive = false }
            catch { proxyActive = false; message = "系统代理恢复未完成，请检查网络设置；已停止自动重试。" }
        }
        if !busy, !terminationPrepared, !quitAfterOperation, profile != nil,
           engine.state != .running, engine.state != .starting, Date() >= automaticRetryAt { start() }
        rebuild()
    }
    private func rebuild() {
        var next = MenuState()
        switch engine.state {
        case .stopped: next.status = .stopped
        case .starting: next.status = .starting
        case .running: next.status = .running
        case .failed(let error): next.status = .error; next.errorMessage = error
        }
        next.uploadBytesPerSecond = engine.traffic.uploadBytesPerSecond
        next.downloadBytesPerSecond = engine.traffic.downloadBytesPerSecond
        next.totalUploadBytes = engine.traffic.uploadTotal; next.totalDownloadBytes = engine.traffic.downloadTotal
        next.subscriptionName = profile?.name
        next.groups = engine.groups.map { group in
            MenuState.Group(name: group.name, selected: group.current,
                nodes: group.choices.map { MenuState.Node(name: $0, delayMs: group.delays[$0]) }, type: group.type, requested: group.requested)
        }
        next.errorMessage = message ?? next.errorMessage
        next.systemProxyActive = proxyActive; next.pendingRecovery = proxy.hasPendingRestore && !proxyActive
        next.proxyPort = engine.mixedPort; next.tunActive = engine.tunActive; next.tunBusy = busy
        next.mode = engine.mode
        if next != menu {
            menu = next
            let diagnostic: [String: Any] = ["running": next.status == .running, "busy": busy, "groups": next.groups.count, "selectableGroups": next.groups.filter { ["Selector", "URLTest", "Fallback"].contains($0.type) }.count, "systemProxy": proxyActive, "tun": next.tunActive, "error": next.errorMessage ?? ""]
            if let bytes = try? JSONSerialization.data(withJSONObject: diagnostic) {
                let path = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/LightProxy/diagnostics.json")
                try? bytes.write(to: path, options: .atomic); chmod(path.path, 0o600)
            }
        }
    }
    func editSubscription() {
        guard !busy else { return }
        let alert = NSAlert()
        alert.messageText = "订阅地址"
        alert.informativeText = "粘贴服务商提供的 Clash / Mihomo 订阅地址。保存前会下载并验证，失败时保留当前配置。"
        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 360, height: 24))
        input.placeholderString = "https://…"
        input.stringValue = profile?.subscriptionURL?.absoluteString ?? ""
        alert.accessoryView = input
        alert.addButton(withTitle: "保存并更新"); alert.addButton(withTitle: "取消")
        alert.window.initialFirstResponder = input
        NSApplication.shared.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        guard let url = ProfileStore.subscriptionAddress(input.stringValue) else {
            message = "请输入有效的 HTTP 或 HTTPS 订阅地址。"; rebuild(); return
        }
        updateSubscription(url)
    }
    func start() {
        guard !busy, !terminationPrepared, !quitAfterOperation else { return }
        wakeRecovery.cancel()
        guard profile != nil else { message = "请先填写订阅地址。"; rebuild(); return }
        busy = true; message = nil; rebuild()
        Task {
            defer { finishOperation() }
            do {
                DiagnosticLog.write("connecting")
                if proxy.hasPendingRestore { _ = try proxy.restore(); proxyActive = false }
                try await engine.start(configurationURL: store.configURL, tun: desiredTun)
                automaticFailures = 0; automaticRetryAt = .distantPast
                message = engine.serviceInstallationIssue
                DiagnosticLog.write("connected", message: message ?? "")
            } catch {
                automaticFailures = min(automaticFailures + 1, 5)
                automaticRetryAt = Date().addingTimeInterval(min(30, pow(2, Double(automaticFailures))))
                let reason = (error as? LocalizedError)?.errorDescription ?? "连接失败。"
                message = reason + " 将自动重试。"
                DiagnosticLog.write("connection_failed", message: reason)
            }
        }
    }
    func stop() {
        guard !busy else { return }
        wakeRecovery.cancel()
        testTask?.cancel(); testTask = nil
        if proxy.hasPendingRestore {
            do { try proxy.restore(); proxyActive = false }
            catch { message = "系统代理恢复未完成，已停止轻盈代理；请检查网络设置。" }
        }
        engine.stop(); proxyActive = false; rebuild()
    }
    func toggleTun() {
        guard !busy else { return }
        let turnOn = !engine.tunActive
        if turnOn && (Bundle.main.bundlePath != "/Applications/LightProxy.app" || engine.serviceInstallationIssue != nil) {
            message = "正在打开 TUN 安装程序，请完成管理员授权；安装后会自动重开并连接。"
            DiagnosticLog.write("tun_install_requested")
            onError?("TUN 服务未安装")
            rebuild(); return
        }
        // Refuse the common conflict before stopping a working local core.
        if turnOn {
            let process = Process(); let output = Pipe()
            process.executableURL = URL(fileURLWithPath: "/bin/ps"); process.arguments = ["-axo", "comm"]
            process.standardOutput = output; process.standardError = FileHandle.nullDevice
            do {
                try process.run()
                let bytes = output.fileHandleForReading.readDataToEndOfFile(); process.waitUntilExit()
                if String(decoding: bytes, as: UTF8.self).contains("/Sparkle.app/Contents/Resources/sidecar/mihomo") {
                    message = "Sparkle 内核仍在运行，请先退出 Sparkle，再启用独立 TUN。当前普通代理已保留。"
                    rebuild(); return
                }
            } catch { message = "无法检查当前 VPN 状态，未切换 TUN。"; rebuild(); return }
        }
        let wasRunning = engine.state == .running
        let previousTun = engine.tunActive
        let previousProxy = proxyActive
        stop()
        guard engine.state == .stopped else { return }
        busy = true; message = nil; rebuild()
        Task {
            defer { finishOperation() }
            do {
                try await engine.start(configurationURL: store.configURL, tun: turnOn)
                desiredTun = turnOn
                if previousProxy, let port = engine.mixedPort { try proxy.activate(port: Int(port)); proxyActive = true }
            } catch {
                let reason = (error as? LocalizedError)?.errorDescription ?? "TUN 切换失败。"
                engine.stop()
                if wasRunning {
                    do {
                        try await engine.start(configurationURL: store.configURL, tun: previousTun)
                        if previousProxy, let port = engine.mixedPort { try proxy.activate(port: Int(port)); proxyActive = true }
                    } catch { message = "TUN 切换及原连接恢复失败，请重新启动代理。"; return }
                }
                desiredTun = previousTun
                message = reason
            }
        }
    }
    func toggleSystemProxy() {
        guard !busy else { return }
        wakeRecovery.cancel()
        if proxy.hasPendingRestore {
            do { try proxy.restore(); proxyActive = false; message = nil }
            catch { message = (error as? LocalizedError)?.errorDescription ?? "系统代理恢复失败。" }
            rebuild(); return
        }
        guard engine.state == .running, let port = engine.mixedPort else { message = "正在自动连接核心，请稍候。"; rebuild(); return }
        Task {
            guard await engine.isProxyAvailable(), engine.mixedPort == port else { message = "无法验证本地代理端口。"; rebuild(); return }
            do { try proxy.activate(port: Int(port)); proxyActive = true; message = nil }
            catch { message = (error as? LocalizedError)?.errorDescription ?? "系统代理操作失败。" }
            rebuild()
        }
    }
    func select(group: String, node: String) {
        guard !busy else { return }
        Task {
            do {
                try await engine.select(group: group, proxy: node)
                if let current = engine.groups.first(where: { $0.name == group }), current.type != "Selector", current.current != node {
                    message = "已记录优先节点，但它当前不可用，自动分组仍在回退。若要强制使用某节点，请在节点选择分组中选择。"
                } else { message = nil }
            }
            catch { message = (error as? LocalizedError)?.errorDescription ?? "节点切换失败，请重试。" }
            rebuild()
        }
    }
    func resetGroup(_ name: String) {
        Task {
            do { try await engine.resetGroup(name); message = nil }
            catch { message = "恢复自动选择失败。" }
            rebuild()
        }
    }
    func changeMode(_ value: String) {
        guard !busy else { return }
        Task {
            do { try await engine.changeMode(value); message = nil }
            catch { message = "出站模式切换失败。" }
            rebuild()
        }
    }
    func testGroup(_ name: String) {
        guard engine.state == .running else { return }
        testTask?.cancel()
        let nodes = engine.groups.first { $0.name == name }?.choices ?? []
        testTask = Task {
            for node in nodes {
                if Task.isCancelled { return }
                try? await engine.testNode(node)
                rebuild()
            }
        }
    }
    func refreshSubscription() {
        guard let url = profile?.subscriptionURL else { editSubscription(); return }
        updateSubscription(url)
    }
    private func updateSubscription(_ url: URL) {
        guard !busy else { return }
        wakeRecovery.cancel()
        busy = true; message = "正在下载并验证订阅，当前连接保持运行…"; rebuild()
        subscriptionTask = Task {
            defer { subscriptionTask = nil; finishOperation() }
            let temporary = FileManager.default.temporaryDirectory.appendingPathComponent("lightproxy-subscription-" + UUID().uuidString)
            let validator = MihomoEngine(supportDirectory: temporary.appendingPathComponent("validation"), allowPrivilegedService: false)
            defer { validator.stop(); try? FileManager.default.removeItem(at: temporary) }
            do {
                DiagnosticLog.write("subscription_downloading")
                let data = try await SubscriptionDownload.fetch(url)
                DiagnosticLog.write("subscription_downloaded")
                try Task.checkCancellation()
                try FileManager.default.createDirectory(at: temporary, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
                let candidate = temporary.appendingPathComponent("profile")
                if FileManager.default.fileExists(atPath: store.directory.path) {
                    try FileManager.default.copyItem(at: store.directory, to: candidate)
                } else { try FileManager.default.createDirectory(at: candidate, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700]) }
                let stage = candidate.appendingPathComponent("config.yaml")
                try data.write(to: stage, options: .atomic); chmod(stage.path, 0o600)
                try await validator.start(configurationURL: stage, tun: false)
                guard !validator.groups.isEmpty else { throw ProfileError.failed }
                validator.stop()
                try Task.checkCancellation()
                let wasRunning = engine.state == .running
                var applied = false
                DiagnosticLog.write("subscription_validated")
                try await SubscriptionUpdate.apply(activate: {
                    guard wasRunning else { return }
                    DiagnosticLog.write("subscription_reloading")
                    applied = true // a timeout may occur after the core has accepted the candidate
                    try await self.engine.reload(configurationURL: stage)
                }, commit: {
                    self.profile = try self.store.saveSubscription(data, url: url)
                }, rollback: { [self] in
                    guard applied else { return }
                    DiagnosticLog.write("subscription_restoring")
                    try await self.engine.reload(configurationURL: self.store.configURL)
                })
                DiagnosticLog.write("subscription_updated")
                message = nil
            } catch is SubscriptionRollbackFailure {
                message = SubscriptionRollbackFailure().localizedDescription
            } catch is CancellationError {
                message = nil
            } catch {
                DiagnosticLog.write("subscription_failed", message: "下载、验证或热更新失败；未主动停止原核心。")
                message = "订阅更新失败，未保存新地址；原核心未主动停止，原订阅配置保留。"
            }
        }
    }
    func prepareToTerminate() -> Bool {
        if terminationPrepared { return true }
        guard !busy else {
            quitAfterOperation = true; wakeRecovery.cancel(); subscriptionTask?.cancel()
            message = "正在结束操作并退出…"; rebuild(); return false
        }
        stop()
        if engine.state != .stopped { engine.stop(detachIfServiceUnavailable: true) }
        terminationPrepared = engine.state == .stopped
        return terminationPrepared
    }
    func quit() { if prepareToTerminate() { NSApplication.shared.terminate(nil) } }
}
