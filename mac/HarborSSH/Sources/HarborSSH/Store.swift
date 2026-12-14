import SwiftUI
import AppKit

@MainActor final class Store: ObservableObject {
    @Published var servers: [Server] = []
    @Published var selectedServer: UUID?
    @Published var connected: Server?
    @Published var localPath = FileManager.default.homeDirectoryForCurrentUser.path
    @Published var remotePath = ""
    @Published var localFiles: [FileEntry] = []
    @Published var remoteFiles: [FileEntry] = []
    @Published var localSelection = Set<String>()
    @Published var remoteSelection = Set<String>()
    @Published var transfers: [Transfer] = []
    @Published var busy = false
    @Published var remoteLoading = false
    @Published var showHidden = false
    @Published var error: String?
    @Published var pendingTrust: HostTrust?
    @Published var status = "准备连接"
    private var connectionTask: Task<Void, Never>?
    private var navigationTask: Task<Void, Never>?
    private var transferTask: Task<Void, Never>?
    private var generation = UUID()
    private var navigationID = UUID()
    var chosen: Server? { servers.first { $0.id == selectedServer } }
    var transferRunning: Bool { transferTask != nil }
    var profilesURL: URL { Paths.support.appendingPathComponent("servers.json") }
    init() {
        do { try Paths.prepare(); if FileManager.default.fileExists(atPath: profilesURL.path) { servers = try JSONDecoder().decode([Server].self, from: Data(contentsOf: profilesURL)) } }
        catch { self.error = "读取服务器列表失败：\(error.localizedDescription)" }
        refreshLocal()
    }
    func save(_ server: Server, secret: String, clearSecret: Bool) throws {
        try server.validate()
        let modeChanged = servers.first(where: { $0.id == server.id }).map { $0.auth != server.auth } ?? false
        if !secret.isEmpty || clearSecret || modeChanged { try Secrets.save(secret, id: server.id.uuidString) }
        var updated = servers
        if let index = updated.firstIndex(where: { $0.id == server.id }) {
            let previous = updated[index]
            if previous.host != server.host || previous.port != server.port { try? FileManager.default.removeItem(at: SSHService(server: server).knownHosts) }
            updated[index] = server
        } else { updated.append(server) }
        try JSONEncoder().encode(updated).write(to: profilesURL, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: profilesURL.path)
        servers = updated; selectedServer = server.id
    }
    func remove(_ server: Server) {
        do {
            let updated = servers.filter { $0.id != server.id }
            try JSONEncoder().encode(updated).write(to: profilesURL, options: .atomic)
            if connected?.id == server.id { disconnect() }
            try Secrets.save("", id: server.id.uuidString)
            try? FileManager.default.removeItem(at: SSHService(server: server).knownHosts)
            servers = updated; if selectedServer == server.id { selectedServer = nil }
        } catch { self.error = error.localizedDescription }
    }
    func refreshLocal(_ path: String? = nil) {
        let target = path ?? localPath
        do {
            let urls = try FileManager.default.contentsOfDirectory(at: URL(fileURLWithPath: target), includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey])
            let files = try urls.map { url -> FileEntry in
                let values = try url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey])
                var isDir: ObjCBool = false; FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir)
                return FileEntry(path: url.path, name: url.lastPathComponent, directory: isDir.boolValue, symlink: values.isSymbolicLink ?? false, size: Int64(values.fileSize ?? 0), modified: values.contentModificationDate ?? .distantPast)
            }
            localPath = target; localFiles = FileEntry.sorted(files); localSelection = []
        } catch { self.error = error.localizedDescription }
    }
    func connect(_ server: Server) {
        disconnect(); selectedServer = server.id; busy = true; status = "正在连接 \(server.title)…"
        let token = generation
        connectionTask = Task {
            do {
                let service = SSHService(server: server)
                if !FileManager.default.fileExists(atPath: service.knownHosts.path) {
                    let trust = try await service.scanHost(); try Task.checkCancellation()
                    guard generation == token else { return }; pendingTrust = trust; busy = false; status = "等待确认服务器指纹"; return
                }
                try await finishConnect(server, token: token)
            } catch { guard generation == token, !Task.isCancelled else { return }; busy = false; status = "连接失败"; self.error = error.localizedDescription }
        }
    }
    func approveTrust() {
        guard let trust = pendingTrust else { return }
        pendingTrust = nil
        do { try SSHService(server: trust.server).trust(trust.keys); connect(trust.server) }
        catch { self.error = error.localizedDescription }
    }
    func rejectTrust() { pendingTrust = nil; status = "已取消连接" }
    private func finishConnect(_ server: Server, token: UUID) async throws {
        let (path, files) = try await SSHService(server: server).list(server.initialPath)
        try Task.checkCancellation(); guard generation == token else { return }
        connected = server; remotePath = path; remoteFiles = files; remoteSelection = []; busy = false; status = "已连接 · \(server.username)@\(server.host)"
    }
    func disconnect() {
        generation = UUID(); navigationID = UUID(); connectionTask?.cancel(); navigationTask?.cancel(); cancelTransfers()
        busy = false; remoteLoading = false; connected = nil; remoteFiles = []; remoteSelection = []; remotePath = ""; pendingTrust = nil; status = "未连接"
    }
    func refreshRemote(_ path: String? = nil) {
        guard let server = connected else { return }
        navigationTask?.cancel(); navigationID = UUID(); let token = navigationID; let session = generation; let target = path ?? remotePath
        remoteLoading = true
        navigationTask = Task {
            defer { if navigationID == token { remoteLoading = false } }
            do {
                let (path, files) = try await SSHService(server: server).list(target); try Task.checkCancellation()
                guard navigationID == token, generation == session else { return }
                remotePath = path; remoteFiles = files; remoteSelection = []
            } catch { if navigationID == token, !Task.isCancelled { self.error = error.localizedDescription } }
        }
    }
    func pickLocalFolder() {
        let panel = NSOpenPanel(); panel.canChooseDirectories = true; panel.canChooseFiles = false; panel.directoryURL = URL(fileURLWithPath: localPath)
        if panel.runModal() == .OK, let url = panel.url { refreshLocal(url.path) }
    }
    func transfer(upload: Bool, entries: [FileEntry]? = nil) {
        guard let server = connected, transferTask == nil else { return }
        let sources = entries ?? (upload ? localFiles.filter { localSelection.contains($0.id) } : remoteFiles.filter { remoteSelection.contains($0.id) })
        guard !sources.isEmpty else { return }
        let target = upload ? remotePath : localPath
        var jobs: [(UUID, FileEntry, String)] = []
        for file in sources {
            let destination = Paths.join(target, file.name)
            let item = Transfer(name: file.name, direction: upload ? "上传" : "下载", destination: destination)
            transfers.append(item); jobs.append((item.id, file, destination))
        }
        let token = generation
        transferTask = Task {
            defer { transferTask = nil; refreshLocal(); if generation == token { refreshRemote() } }
            for (id, file, destination) in jobs {
                if Task.isCancelled { updateTransfer(id, state: "已取消", failed: true); continue }
                updateTransfer(id, state: "传输中")
                do {
                    if file.symlink { throw AppError.message("为避免复制链接目标，请选择实际文件或目录。") }
                    let exists: Bool
                    if upload { exists = try await SSHService(server: server).exists(destination) }
                    else { exists = FileManager.default.fileExists(atPath: destination) || (try? FileManager.default.destinationOfSymbolicLink(atPath: destination)) != nil }
                    if exists { throw AppError.message("目标存在同名文件，请先重命名后传输。") }
                    try await SSHService(server: server).transfer(upload: upload, source: file.path, destination: destination)
                    updateTransfer(id, state: "已完成", finished: true)
                } catch {
                    updateTransfer(id, state: Task.isCancelled ? "已取消（可能留下部分文件）" : "失败：\(error.localizedDescription)", failed: true)
                }
            }
        }
    }
    private func updateTransfer(_ id: UUID, state: String, finished: Bool = false, failed: Bool = false) { if let index = transfers.firstIndex(where: { $0.id == id }) { transfers[index].state = state; transfers[index].finished = finished; transfers[index].failed = failed } }
    func cancelTransfers() { transferTask?.cancel() }
}
