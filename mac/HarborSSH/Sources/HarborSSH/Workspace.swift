import SwiftUI
import AppKit

struct RemoteDocumentSource { let service: SSHService; let path: String }

@MainActor final class TextDocument: ObservableObject, Identifiable {
    let id = UUID()
    @Published var text: String
    @Published private(set) var url: URL?
    @Published private(set) var saving = false
    private(set) var remote: RemoteDocumentSource?
    private var savedText: String
    private var diskData: Data?
    var modified: Bool { text != savedText }
    var title: String { remote.map { ($0.path as NSString).lastPathComponent + " · " + $0.service.server.title } ?? url?.lastPathComponent ?? "未命名文本" }
    var location: String { remote.map { "ssh://\($0.service.server.username)@\($0.service.server.host):\($0.service.server.port)\($0.path)" } ?? url?.path ?? "新建文本 · 选择保存位置后写入本机" }
    init(text: String = "") { self.text = text; savedText = "" }
    init(url: URL) throws {
        let data = try Data(contentsOf: url)
        guard !data.contains(0), let text = String(data: data, encoding: .utf8) else { throw AppError.message("此文件不是 UTF-8 文本，请使用其他应用打开。") }
        self.text = text; savedText = text; diskData = data; self.url = url
    }
    init(remote: RemoteDocumentSource, data: Data) throws {
        guard !data.contains(0), let text = String(data: data, encoding: .utf8) else { throw AppError.message("该文件不是 UTF-8 文本。") }
        self.remote = remote; self.text = text; savedText = text; diskData = data
    }
    func write(to destination: URL) throws {
        guard remote == nil else { throw AppError.message("远程文件请使用保存到服务器或另存到本机。") }
        if destination == url {
            guard let baseline = diskData, let current = try? Data(contentsOf: destination), current == baseline else { throw AppError.message("文件已被其他程序修改或移除。请使用“另存为”保留你的编辑。") }
        }
        let data = Data(text.utf8)
        try data.write(to: destination, options: .atomic)
        url = destination; diskData = data; savedText = text; objectWillChange.send()
    }
    func exportLocalCopy(to destination: URL) throws { try Data(text.utf8).write(to: destination, options: .atomic) }
    @discardableResult func save(as saveAs: Bool = false) async throws -> Bool {
        guard !saving else { return false }
        saving = true; defer { saving = false }
        if let remote, !saveAs {
            let snapshot = text; let data = Data(snapshot.utf8)
            guard let baseline = diskData else { throw AppError.message("缺少远程文件原始内容，请重新打开文件。") }
            try await remote.service.saveTextFile(remote.path, data: data, baseline: baseline)
            diskData = data; savedText = snapshot; objectWillChange.send(); return true
        }
        var destination = url
        if saveAs || destination == nil {
            let panel = NSSavePanel(); panel.title = "保存文本"; panel.nameFieldStringValue = remote.map { ($0.path as NSString).lastPathComponent } ?? url?.lastPathComponent ?? "未命名.txt"; panel.directoryURL = url?.deletingLastPathComponent(); panel.canCreateDirectories = true
            guard panel.runModal() == .OK, let chosen = panel.url else { return false }; destination = chosen
        }
        if remote != nil { try exportLocalCopy(to: destination!) }
        else { try write(to: destination!) }
        return true
    }
    func approveClose() async -> Bool {
        guard !saving else { return false }
        guard modified else { return true }
        let alert = NSAlert(); alert.messageText = "保存“\(title)”的修改？"; alert.informativeText = "未保存的文本会在关闭后丢失。"; alert.addButton(withTitle: "保存"); alert.addButton(withTitle: "取消"); alert.addButton(withTitle: "不保存")
        switch alert.runModal() {
        case .alertFirstButtonReturn:
            do { let saved = try await save(); return saved && !modified } catch { NSAlert(error: error).runModal(); return false }
        case .alertThirdButtonReturn: return true
        default: return false
        }
    }
}

@MainActor final class WorkspaceTab: ObservableObject, Identifiable {
    enum Kind { case files, text, terminal }
    let id = UUID()
    let kind: Kind
    let document: TextDocument?
    let terminal: TerminalSession?
    init(files: Void = ()) { kind = .files; document = nil; terminal = nil }
    init(document: TextDocument) { kind = .text; self.document = document; terminal = nil }
    init(terminal: TerminalSession) { kind = .terminal; document = nil; self.terminal = terminal }
    var title: String { document?.title ?? terminal?.title ?? "文件工作台" }
    var icon: String { kind == .files ? "folder" : kind == .text ? "doc.text" : "terminal" }
}

@MainActor final class Workspace: ObservableObject {
    static let shared = Workspace()
    @Published var tabs: [WorkspaceTab]
    @Published var selected: UUID
    @Published var error: String?
    @Published var quickSSH = false
    @Published var pendingTrust: HostTrust?
    @Published var connecting = false
    private var connectTask: Task<Void, Never>?
    private var requestID = UUID()
    init() { let files = WorkspaceTab(); tabs = [files]; selected = files.id }
    var active: WorkspaceTab? { tabs.first { $0.id == selected } }
    func add(_ tab: WorkspaceTab) { tabs.append(tab); selected = tab.id }
    func newText() { add(WorkspaceTab(document: TextDocument())) }
    func newLocalTerminal() { add(WorkspaceTab(terminal: TerminalSession())) }
    func openText(_ url: URL) {
        if let existing = tabs.first(where: { $0.document?.url == url }) { selected = existing.id; return }
        do { add(WorkspaceTab(document: try TextDocument(url: url))) } catch { self.error = error.localizedDescription }
    }
    func openRemoteText(_ path: String, service: SSHService) async throws {
        if let existing = tabs.first(where: { $0.document?.remote?.path == path && $0.document?.remote?.service.server == service.server }) { selected = existing.id; return }
        let data = try await service.readTextFile(path)
        // A second opening request might have completed while awaiting the network.
        if let existing = tabs.first(where: { $0.document?.remote?.path == path && $0.document?.remote?.service.server == service.server }) { selected = existing.id; return }
        add(WorkspaceTab(document: try TextDocument(remote: RemoteDocumentSource(service: service, path: path), data: data)))
    }
    func pickText() { let panel = NSOpenPanel(); panel.canChooseDirectories = false; if panel.runModal() == .OK, let url = panel.url { openText(url) } }
    func save(as saveAs: Bool = false) { guard let document = active?.document else { return }; Task { do { _ = try await document.save(as: saveAs) } catch { self.error = error.localizedDescription } } }
    func close(_ tab: WorkspaceTab) { Task { await closeAfterApproval(tab) } }
    private func closeAfterApproval(_ tab: WorkspaceTab) async {
        guard tab.kind != .files else { return }
        if let document = tab.document, !(await document.approveClose()) { return }
        guard tabs.contains(where: { $0.id == tab.id }) else { return }
        if let terminal = tab.terminal, !terminal.approveClose() { return }
        tab.terminal?.stop()
        if selected == tab.id, let index = tabs.firstIndex(where: { $0.id == tab.id }) { selected = tabs[max(0, index - 1)].id }
        tabs.removeAll { $0.id == tab.id }
    }
    func approveCloseAll() async -> Bool {
        for tab in tabs { if let document = tab.document, !(await document.approveClose()) { return false } }
        let running = tabs.compactMap(\.terminal).filter(\.running)
        if !running.isEmpty {
            let alert = NSAlert(); alert.messageText = "关闭 \(running.count) 个终端会话？"; alert.informativeText = "终端中运行的任务可能被中断。"; alert.addButton(withTitle: "关闭会话"); alert.addButton(withTitle: "取消")
            guard alert.runModal() == .alertFirstButtonReturn else { return false }
        }
        cancelConnection(); tabs.forEach { $0.terminal?.stop() }; return true
    }
    func connectTerminal(_ server: Server) {
        cancelConnection(); connecting = true; let token = requestID
        connectTask = Task {
            do {
                try server.validate(); let service = SSHService(server: server)
                if !FileManager.default.fileExists(atPath: service.knownHosts.path) {
                    let trust = try await service.scanHost(); try Task.checkCancellation(); guard token == requestID else { return }; pendingTrust = trust; connecting = false
                } else { try launchSSH(server); connecting = false }
            } catch { if token == requestID, !Task.isCancelled { self.error = error.localizedDescription; connecting = false } }
        }
    }
    func approveTrust() { guard let trust = pendingTrust else { return }; pendingTrust = nil; do { try SSHService(server: trust.server).trust(trust.keys); try launchSSH(trust.server) } catch { self.error = error.localizedDescription } }
    func cancelConnection() { requestID = UUID(); connectTask?.cancel(); connecting = false; pendingTrust = nil }
    private func launchSSH(_ server: Server) throws { add(WorkspaceTab(terminal: try TerminalSession(server: server))); quickSSH = false }
}

@MainActor final class HarborDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        Task { let approved = await Workspace.shared.approveCloseAll(); sender.reply(toApplicationShouldTerminate: approved) }
        return .terminateLater
    }
}

struct WindowCloseGuard: NSViewRepresentable {
    final class Guard: NSObject, NSWindowDelegate {
        weak var original: NSWindowDelegate?
        private var approved = false
        private var checking = false
        func windowShouldClose(_ sender: NSWindow) -> Bool {
            if approved { return true }
            guard !checking else { return false }; checking = true
            Task { let result = await Workspace.shared.approveCloseAll(); checking = false; if result { approved = true; sender.performClose(nil); approved = false } }
            return false
        }
        override func responds(to selector: Selector!) -> Bool { super.responds(to: selector) || original?.responds(to: selector) == true }
        override func forwardingTarget(for selector: Selector!) -> Any? { original?.responds(to: selector) == true ? original : super.forwardingTarget(for: selector) }
    }
    func makeCoordinator() -> Guard { Guard() }
    func makeNSView(context: Context) -> NSView { NSView() }
    func updateNSView(_ view: NSView, context: Context) {
        DispatchQueue.main.async { guard let window = view.window, window.delegate !== context.coordinator else { return }; context.coordinator.original = window.delegate; window.delegate = context.coordinator }
    }
}
