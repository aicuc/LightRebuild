import SwiftUI
import AppKit
import SwiftTerm
import Darwin

struct TerminalLaunch {
    var executable: String
    var arguments: [String]
    var environment: [String: String]
    var directory: String
    static func ssh(_ server: Server, useSavedCredential: Bool) throws -> Self {
        try server.validate(); let service = SSHService(server: server)
        var env = ProcessInfo.processInfo.environment
        env["TERM"] = "xterm-256color"; env["COLORTERM"] = "truecolor"
        if useSavedCredential { env.merge(try service.environment()) { _, new in new } }
        else { env["SSH_ASKPASS_REQUIRE"] = "never"; env.removeValue(forKey: "HARBOR_CREDENTIAL") }
        return Self(executable: "/usr/bin/ssh", arguments: service.options() + ["-tt", "-p", String(server.port), "-l", server.username, server.host], environment: env, directory: NSHomeDirectory())
    }
}

@MainActor final class TerminalSession: NSObject, ObservableObject, Identifiable, LocalProcessTerminalViewDelegate {
    let id = UUID()
    @Published var title: String
    @Published private(set) var running = false
    @Published private(set) var status = "等待启动"
    private let launch: TerminalLaunch
    private var started = false
    let view = LocalProcessTerminalView(frame: NSRect(x: 0, y: 0, width: 850, height: 480))
    override init() {
        title = "本机终端"
        var env = ProcessInfo.processInfo.environment; env["TERM"] = "xterm-256color"; env["COLORTERM"] = "truecolor"
        if env["PATH"] == nil { env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" }
        launch = TerminalLaunch(executable: "/bin/zsh", arguments: ["-l"], environment: env, directory: NSHomeDirectory())
        super.init(); configure()
    }
    init(server: Server) throws {
        title = "SSH · \(server.title)"
        launch = try TerminalLaunch.ssh(server, useSavedCredential: Secrets.read(server.id.uuidString) != nil)
        super.init(); configure()
    }
    private func configure() {
        view.processDelegate = self; view.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
        view.nativeBackgroundColor = NSColor(calibratedRed: 0.075, green: 0.085, blue: 0.11, alpha: 1)
        view.nativeForegroundColor = NSColor(calibratedWhite: 0.91, alpha: 1)
    }
    func start() {
        guard !started else { return }; started = true
        view.startProcess(executable: launch.executable, args: launch.arguments, environment: launch.environment.map { "\($0.key)=\($0.value)" }, currentDirectory: launch.directory)
        running = view.process.running; status = running ? "会话运行中" : "启动失败"
    }
    func stop() { if view.process.running { view.terminate() }; running = false; status = "会话已关闭" }
    func approveClose() -> Bool {
        guard running else { return true }
        let alert = NSAlert(); alert.messageText = "关闭“\(title)”？"; alert.informativeText = "终端中运行的任务可能被中断。"; alert.addButton(withTitle: "关闭会话"); alert.addButton(withTitle: "取消")
        return alert.runModal() == .alertFirstButtonReturn
    }
    nonisolated func sizeChanged(source: LocalProcessTerminalView, newCols: Int, newRows: Int) {}
    nonisolated func setTerminalTitle(source: LocalProcessTerminalView, title: String) {}
    nonisolated func hostCurrentDirectoryUpdate(source: TerminalView, directory: String?) {}
    nonisolated func processTerminated(source: TerminalView, exitCode: Int32?) { Task { @MainActor [weak self] in self?.running = false; self?.status = "会话已结束 · \(exitCode.map(String.init) ?? "连接中断")" } }
}

struct EmbeddedTerminal: NSViewRepresentable {
    let session: TerminalSession
    func makeNSView(context: Context) -> LocalProcessTerminalView {
        session.start()
        DispatchQueue.main.async { session.view.window?.makeFirstResponder(session.view) }
        return session.view
    }
    func updateNSView(_ nsView: LocalProcessTerminalView, context: Context) {}
    // Sessions belong to tabs, so switching tabs must not terminate their PTY.
}

struct TerminalPage: View {
    @ObservedObject var session: TerminalSession
    var body: some View {
        VStack(spacing: 0) {
            HStack { Label(session.title, systemImage: "terminal").font(.headline); Spacer(); Text(session.status).font(.caption).foregroundStyle(.secondary) }.padding(14)
            Divider()
            EmbeddedTerminal(session: session).padding(8).background(Color(red: 0.075, green: 0.085, blue: 0.11))
        }
    }
}

struct SSHQuickConnect: View {
    @EnvironmentObject var store: Store
    @ObservedObject var workspace: Workspace
    @Environment(\.dismiss) var dismiss
    @ViewState<UUID?> private var selected: UUID?
    @ViewState<Server?> private var editing: Server?
    @ViewState<String> private var query = ""
    @ViewState<UUID?> private var selectionBeforeEditing: UUID?
    var chosen: Server? { store.servers.first { $0.id == selected } }
    var matches: [Server] { store.servers.filter { query.isEmpty || ($0.title + " " + $0.host + " " + $0.username).localizedCaseInsensitiveContains(query) } }
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Label("新建 SSH 终端", systemImage: "terminal").font(.title2.weight(.semibold))
            TextField("搜索名称、主机或用户名", text: $query).textFieldStyle(.roundedBorder)
            List(selection: $selected) {
                ForEach(matches) { server in
                    VStack(alignment: .leading, spacing: 4) { Text(server.title); Text("\(server.username)@\(server.host):\(server.port) · \(server.auth == .key ? "密钥" : "密码")").font(.caption).foregroundStyle(.secondary) }.padding(.vertical, 4).tag(server.id).contentShape(Rectangle()).onTapGesture { selected = server.id }
                }
            }.frame(height: 235).border(Color.secondary.opacity(0.15))
            if let chosen {
                Text("主机 \(chosen.host) · 端口 \(chosen.port) · 用户 \(chosen.username)").font(.caption).textSelection(.enabled)
            }
            Text("使用已保存的钥匙串凭据。未保存密码时，可直接在终端输入；输入密码不会显示字符。").font(.caption).foregroundStyle(.secondary)
            HStack {
                Button("填写新连接…") { selectionBeforeEditing = store.selectedServer; editing = Server() }.disabled(workspace.connecting)
                Button("编辑连接…") { selectionBeforeEditing = store.selectedServer; editing = chosen }.disabled(chosen == nil || workspace.connecting)
                Spacer()
                if workspace.connecting { ProgressView().controlSize(.small) }
                Button("取消") { workspace.cancelConnection(); dismiss() }.keyboardShortcut(.cancelAction)
                Button("连接") { if let chosen { workspace.connectTerminal(chosen) } }.buttonStyle(.borderedProminent).disabled(chosen == nil || workspace.connecting).keyboardShortcut(.defaultAction)
            }
        }.padding(24).frame(width: 610)
        .onAppear { if selected == nil { selected = store.selectedServer ?? store.servers.first?.id } }
        .onChange(of: query) { if !matches.contains(where: { $0.id == selected }) { selected = matches.first?.id } }
        .sheet(item: $editing, onDismiss: { if store.selectedServer != selectionBeforeEditing, let id = store.selectedServer { selected = id; query = "" } }) { ServerEditor(server: $0).environmentObject(store) }
        .sheet(item: $workspace.pendingTrust) { trust in
            TrustPrompt(trust: trust, cancel: { workspace.cancelConnection() }, approve: { workspace.approveTrust() })
        }
        .alert("终端连接未完成", isPresented: Binding(get: { workspace.error != nil }, set: { if !$0 { workspace.error = nil } })) { Button("好") { workspace.error = nil } } message: { Text(workspace.error ?? "") }
        .interactiveDismissDisabled(workspace.connecting || workspace.pendingTrust != nil)
    }
}

struct TrustPrompt: View {
    let trust: HostTrust
    let cancel: () -> Void
    let approve: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Label("确认服务器身份", systemImage: "checkmark.shield").font(.title2.weight(.semibold))
            Text("首次连接 \(trust.server.host):\(trust.server.port)。请核对服务器指纹，确认后保存。")
            Text(trust.fingerprint).font(.system(.caption, design: .monospaced)).textSelection(.enabled).padding().background(.quaternary, in: RoundedRectangle(cornerRadius: 8))
            HStack { Spacer(); Button("取消", action: cancel); Button("信任并连接", action: approve).buttonStyle(.borderedProminent) }
        }.padding(26).frame(width: 580).interactiveDismissDisabled()
    }
}
