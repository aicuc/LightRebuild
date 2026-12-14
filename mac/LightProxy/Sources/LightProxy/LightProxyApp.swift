import SwiftUI
import AppKit

private final class RateView: NSView {
    let up = NSTextField(labelWithString: "↑ 0 B/s")
    let down = NSTextField(labelWithString: "↓ 0 B/s")
    override init(frame: NSRect) {
        super.init(frame: frame)
        let icon = NSImageView(frame: NSRect(x: 2, y: 4, width: 16, height: 16))
        icon.image = NSImage(systemSymbolName: "network", accessibilityDescription: "轻盈代理")
        addSubview(icon)
        for (label, y) in [(up, 12.0), (down, 1.0)] {
            label.frame = NSRect(x: 21, y: y, width: 61, height: 12)
            label.font = .monospacedDigitSystemFont(ofSize: 9, weight: .medium)
            addSubview(label)
        }
    }
    required init?(coder: NSCoder) { fatalError() }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

@MainActor final class LightProxyAppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let model = ProxyModel()
    private var status: NSStatusItem!
    private var rateView: RateView!
    private var menu = NSMenu()
    private var timer: Timer?
    private var detailWindow: NSWindow?

    func applicationDidFinishLaunching(_ notification: Notification) {
        status = NSStatusBar.system.statusItem(withLength: 84)
        rateView = RateView(frame: NSRect(x: 0, y: 0, width: 84, height: 24))
        status.button?.addSubview(rateView)
        status.button?.toolTip = "轻盈代理：点击切换节点"
        menu.delegate = self; status.menu = menu
        model.onError = { [weak self] reason in
            DispatchQueue.main.async {
                guard let self else { return }
                if reason.contains("TUN 服务未安装") { self.showInstallation(); return }
            }
        }
        timer = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.updateRates() }
        }
        if let timer { RunLoop.main.add(timer, forMode: .common) }
        updateRates()
        if CommandLine.arguments.contains("--show-window") { showWindow() }
        if CommandLine.arguments.contains("--preview-menu") {
            Task {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                self.status.button?.performClick(nil)
            }
        }
    }
    private func updateRates() {
        rateView.up.stringValue = "↑ " + speed(model.menu.uploadBytesPerSecond)
        rateView.down.stringValue = "↓ " + speed(model.menu.downloadBytesPerSecond)
        // Keep the usual layout compact; expand only for unusually long rates.
        let textWidth = max(rateView.up.intrinsicContentSize.width, rateView.down.intrinsicContentSize.width)
        let width = max(84, ceil(textWidth) + 23)
        status.length = width
        rateView.frame.size.width = width
        rateView.up.frame.size.width = width - 23
        rateView.down.frame.size.width = width - 23
    }
    private func speed(_ bytes: Int64) -> String {
        let n = max(0, Double(bytes))
        if n >= 1_048_576 { return String(format: "%.2f MB/s", n / 1_048_576) }
        if n >= 1024 { return String(format: "%.2f KB/s", n / 1024) }
        return String(format: "%.0f B/s", n)
    }
    private func add(_ title: String, to menu: NSMenu, enabled: Bool = true, checked: Bool = false, action: @escaping () -> Void) {
        let item = ActionMenuItem(title: title, handler: action)
        item.isEnabled = enabled; item.state = checked ? .on : .off
        menu.addItem(item)
    }
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems(); model.synchronize()
        let state = model.menu; let running = state.status == .running
        menu.autoenablesItems = false
        add("显示窗口", to: menu) { [weak self] in self?.showWindow() }
        menu.addItem(.separator())
        add(state.pendingRecovery ? "恢复系统代理" : "系统代理", to: menu, enabled: !state.tunBusy, checked: state.systemProxyActive) { [weak self] in self?.model.toggleSystemProxy() }
        add("虚拟网卡 TUN", to: menu, enabled: !state.tunBusy, checked: state.tunActive) { [weak self] in self?.model.toggleTun() }
        menu.addItem(.separator())
        let modes = NSMenu(); modes.autoenablesItems = false
        for (title, value) in [("规则", "rule"), ("全局", "global"), ("直连", "direct")] {
            add(title, to: modes, enabled: running, checked: state.mode == value) { [weak self] in self?.model.changeMode(value) }
        }
        let modeTitle = ["rule": "规则", "global": "全局", "direct": "直连"][state.mode] ?? state.mode
        let modeItem = NSMenuItem(title: "出站模式（\(modeTitle)）", action: nil, keyEquivalent: ""); modeItem.submenu = modes; menu.addItem(modeItem)
        for group in state.groups.sorted(by: { a,b in a.name == "GLOBAL" ? false : (b.name == "GLOBAL" ? true : a.name < b.name) }) {
            let routes = NSMenu(); routes.autoenablesItems = false
            if ["URLTest", "Fallback"].contains(group.type) {
                add("恢复自动选择", to: routes, enabled: running) { [weak self] in self?.model.resetGroup(group.name) }
            }
            add("重新测试", to: routes, enabled: running) { [weak self] in self?.model.testGroup(group.name) }
            routes.addItem(.separator())
            for node in group.nodes {
                let suffix = node.delayMs.map { $0 == 0 ? "（Timeout）" : "（\($0) ms）" } ?? ""
                add(node.name + suffix, to: routes, enabled: running && ["Selector", "URLTest", "Fallback"].contains(group.type), checked: node.name == group.selected) { [weak self] in self?.model.select(group: group.name, node: node.name) }
            }
            let current = group.nodes.first { $0.name == group.selected }?.delayMs
            let delay = current.map { $0 == 0 ? "（Timeout）" : "（\($0) ms）" } ?? ""
            let item = NSMenuItem(title: group.name + delay, action: nil, keyEquivalent: ""); item.submenu = routes; menu.addItem(item)
        }
        if state.groups.isEmpty { add("连接后显示节点分组", to: menu, enabled: false) {} }
        menu.addItem(.separator())
        let subscription = NSMenu(); subscription.autoenablesItems = false
        add(state.subscriptionName ?? "请填写订阅地址", to: subscription, enabled: false) {}
        add("更新订阅", to: subscription, enabled: !state.tunBusy) { [weak self] in self?.model.refreshSubscription() }
        add("订阅地址…", to: subscription, enabled: !state.tunBusy) { [weak self] in self?.model.editSubscription() }
        let sub = NSMenuItem(title: "订阅配置", action: nil, keyEquivalent: ""); sub.submenu = subscription; menu.addItem(sub)
        if let error = state.errorMessage {
            menu.addItem(.separator())
            add(error, to: menu, enabled: false) {}
        }
        menu.addItem(.separator())
        add("退出轻盈代理", to: menu) { [weak self] in self?.model.quit() }
    }
    private var lastInstallationRequest = Date.distantPast
    private func showInstallation() {
        guard Date().timeIntervalSince(lastInstallationRequest) > 3 else { return }
        lastInstallationRequest = Date()
        let installer = Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/Installer/Install.command")
        if NSWorkspace.shared.open(installer) {
            DiagnosticLog.write("tun_installer_opened")
        } else {
            DiagnosticLog.write("tun_installer_failed", message: "无法打开应用内置的 TUN 安装程序。")
            showWindow()
        }
    }
    private func showWindow() {
        if detailWindow == nil {
            let view = DetailPanel(model: model)
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 380, height: 650), styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
            window.title = "轻盈代理"; window.contentView = NSHostingView(rootView: view); window.isReleasedWhenClosed = false; window.center(); detailWindow = window
        }
        NSApplication.shared.activate(ignoringOtherApps: true); detailWindow?.makeKeyAndOrderFront(nil)
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply { model.prepareToTerminate() ? .terminateNow : .terminateCancel }
}
private struct DetailPanel: View {
    @ObservedObject var model: ProxyModel
    var body: some View {
        MenuPanel(state: model.menu, onSubscription: model.editSubscription, onRefresh: model.refreshSubscription, onSystemProxy: model.toggleSystemProxy, onToggleTun: model.toggleTun, onSelect: model.select, onQuit: model.quit)
    }
}
@main struct LightProxyApp {
    @MainActor static func main() {
        if CommandLine.arguments.contains("--service-check") {
            do {
                let response = try ServiceWire.call(["action": "status"])
                guard response["ok"] as? Bool == true else { exit(1) }
                return
            } catch { fputs("后台服务通信验证失败。\n", stderr); exit(1) }
        }
        if CommandLine.arguments.contains("--prepare-update") {
            let targets = NSRunningApplication.runningApplications(withBundleIdentifier: "local.lightproxy.app")
                + NSRunningApplication.runningApplications(withBundleIdentifier: "sparkle.app")
            let others = targets.filter { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier }
            for target in others { target.terminate() }
            let deadline = Date().addingTimeInterval(20)
            while others.contains(where: { !$0.isTerminated }), Date() < deadline {
                RunLoop.current.run(until: Date().addingTimeInterval(0.1))
            }
            if others.contains(where: { !$0.isTerminated }) {
                fputs("应用仍在处理操作，无法安全退出；安装已停止。\n", stderr); exit(1)
            }
            return
        }
        let application = NSApplication.shared
        let delegate = LightProxyAppDelegate()
        application.delegate = delegate
        application.setActivationPolicy(.accessory)
        withExtendedLifetime(delegate) { application.run() }
    }
}
