import SwiftUI
import AppKit

@MainActor
final class KeeperModel: ObservableObject {
    @Published var profiles: [ServerProfile] = []
    @Published var selectedID: UUID?
    @Published var snapshots: [UUID: ServerSnapshot] = [:]
    @Published var messages: [UUID: String] = [:]
    @Published var errors: [UUID: String] = [:]
    @Published var busy = false
    @Published var autoRefresh = false
    @Published var status = "添加服务器，开始查看运行状态。"
    @Published var error: String?
    @Published var editing = false
    @Published var draft = ServerProfile()
    @Published var portText = "22"
    @Published var unitsText = "nginx, ssh"
    @Published var credential = ""
    @Published var clearCredential = false
    @Published var selectedUnit = ""
    @Published var logs = ""
    private var operation: Task<Void, Never>?
    private var generation = UUID()
    private var timer: Timer?
    private var loaded = true
    var selected: ServerProfile? { profiles.first { $0.id == selectedID } }
    var snapshot: ServerSnapshot? { selectedID.flatMap { snapshots[$0] } }
    var profilesURL: URL { KeeperPaths.support.appendingPathComponent("servers.json") }
    init(preview: Bool = false) {
        if preview {
            var example = ServerProfile(); example.name = "示例服务器"; example.host = "server.example"; profiles = [example]; selectedID = example.id; selectedUnit = "nginx"
            snapshots[example.id] = ServerSnapshot(hostname: "example-host", kernel: "6.8.0", cpuPercent: 12.4, memoryTotalKB: 8_388_608, memoryAvailableKB: 5_400_000, diskTotalKB: 83_886_080, diskUsedKB: 29_360_128, load: "0.12 0.18 0.21", uptime: 86400 * 18, services: [ServiceState(unit: "nginx", active: "active", sub: "running", load: "loaded"), ServiceState(unit: "ssh", active: "active", sub: "running", load: "loaded")])
            messages[example.id] = "界面示例"; status = "界面示例 · 未建立网络连接"; return
        }
        do {
            try KeeperPaths.prepare()
            if FileManager.default.fileExists(atPath: profilesURL.path) {
                let data = try Data(contentsOf: profilesURL)
                guard data.count <= 1_048_576 else { throw ToolError.message("连接配置超过读取上限。") }
                profiles = try JSONDecoder().decode([ServerProfile].self, from: data)
                guard profiles.count <= 100 else { throw ToolError.message("连接数量超过100项。") }
                guard Set(profiles.map(\.id)).count == profiles.count else { throw ToolError.message("连接 ID 重复。") }
                for profile in profiles { try profile.validate(checkKeyFile: false) }
            }
            selectedID = profiles.first?.id; selectedUnit = profiles.first?.units.first ?? ""
        } catch { self.error = "载入连接失败：\(error.localizedDescription)"; loaded = false; profiles = [] }
        timer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            guard let model = self else { return }
            Task { @MainActor in if model.autoRefresh && !model.busy { model.refreshAll() } }
        }
    }
    func beginEdit(_ profile: ServerProfile? = nil) {
        draft = profile ?? ServerProfile(); portText = String(draft.port); unitsText = draft.units.joined(separator: ", "); credential = ""; clearCredential = false; editing = true
    }
    func pickKey() {
        let panel = NSOpenPanel(); panel.canChooseFiles = true; panel.canChooseDirectories = false; panel.showsHiddenFiles = true; panel.directoryURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".ssh"); panel.prompt = "选择私钥"
        if panel.runModal() == .OK, let file = panel.url { draft.keyPath = file.path }
    }
    private func persist(_ values: [ServerProfile]) throws {
        guard loaded else { throw ToolError.message("旧配置读取失败，为避免覆盖，请先处理配置问题后重启应用。") }
        try JSONEncoder().encode(values).write(to: profilesURL, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: profilesURL.path)
    }
    func saveDraft() {
        do {
            guard loaded else { throw ToolError.message("旧配置未能载入，不会覆盖原文件。") }
            guard let port = Int(portText) else { throw ToolError.message("端口必须为数字。") }
            var profile = draft; profile.port = port
            profile.host = profile.host.trimmingCharacters(in: .whitespacesAndNewlines); profile.username = profile.username.trimmingCharacters(in: .whitespacesAndNewlines)
            profile.units = Array(NSOrderedSet(array: unitsText.components(separatedBy: CharacterSet(charactersIn: ",，\n")).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })) as? [String] ?? []
            try profile.validate()
            guard profiles.count < 100 || profiles.contains(where: { $0.id == profile.id }) else { throw ToolError.message("最多保存100台服务器。") }
            let old = profiles.first(where: { $0.id == draft.id })
            let identityChanged = old.map { profile.needsNewIdentity(comparedTo: $0) } ?? false
            // A changed endpoint gets a new credential account, preventing cross-host reuse even if writing the config fails.
            if identityChanged { profile.id = UUID() }
            var updated = profiles
            if let index = updated.firstIndex(where: { $0.id == draft.id }) { updated[index] = profile } else { updated.append(profile) }
            if !credential.isEmpty || clearCredential { try KeeperSecrets.save(clearCredential ? "" : credential, id: profile.id.uuidString) }
            do { try persist(updated) }
            catch { if old == nil || identityChanged { try? KeeperSecrets.save("", id: profile.id.uuidString) }; throw error }
            if let old, identityChanged {
                try? KeeperSecrets.save("", id: old.id.uuidString)
                try? FileManager.default.removeItem(at: KeeperSSH(profile: old).knownHosts)
                snapshots[old.id] = nil; errors[old.id] = nil; messages[old.id] = nil
            }
            if old != profile { snapshots[profile.id] = nil }
            profiles = updated; selectedID = profile.id; selectedUnit = profile.units.first ?? ""; logs = ""; errors[profile.id] = nil; messages[profile.id] = "尚未连接"; credential = ""; editing = false
        } catch { self.error = error.localizedDescription }
    }
    func removeSelected() {
        guard let selected else { return }
        let alert = NSAlert(); alert.messageText = "移除 \(selected.title)？"; alert.informativeText = "只删除本机连接、凭据和主机指纹，不修改服务器。"; alert.addButton(withTitle: "取消"); alert.addButton(withTitle: "移除")
        guard alert.runModal() == .alertSecondButtonReturn else { return }
        do {
            cancel(); let updated = profiles.filter { $0.id != selected.id }; try persist(updated)
            profiles = updated; snapshots[selected.id] = nil; errors[selected.id] = nil; messages[selected.id] = nil; selectedID = profiles.first?.id; logs = ""
            try? FileManager.default.removeItem(at: KeeperSSH(profile: selected).knownHosts)
            try KeeperSecrets.save("", id: selected.id.uuidString)
        } catch { self.error = error.localizedDescription }
    }
    func selectionChanged() { selectedUnit = selected?.units.first ?? ""; logs = "" }
    func cancel() { generation = UUID(); operation?.cancel(); operation = nil; busy = false; status = "当前任务已取消" }
    func refreshSelected(recheck: Bool = false) { guard let selected else { return }; refresh([selected], allowTrust: true, recheck: recheck) }
    func refreshAll() { refresh(profiles, allowTrust: false, recheck: false) }
    private func refresh(_ values: [ServerProfile], allowTrust: Bool, recheck: Bool) {
        guard !busy, !values.isEmpty else { return }
        busy = true; let token = UUID(); generation = token
        operation = Task { [weak self] in
            guard let self else { return }
            defer { if self.generation == token { self.busy = false; self.operation = nil } }
            for profile in values {
                guard !Task.isCancelled, self.generation == token else { return }
                self.messages[profile.id] = "正在采集…"; self.status = "正在读取 \(profile.title)"
                do {
                    let ssh = KeeperSSH(profile: profile)
                    if recheck || !FileManager.default.fileExists(atPath: ssh.knownHosts.path) {
                        guard allowTrust else { self.messages[profile.id] = "请先单独连接并核验指纹"; continue }
                        let (keys, fingerprint) = try await ssh.scan()
                        try Task.checkCancellation(); guard self.generation == token else { return }
                        let alert = NSAlert(); alert.messageText = recheck ? "重新核验服务器指纹" : "首次连接：核验服务器指纹"
                        alert.informativeText = "\(profile.username)@\(profile.host):\(profile.port)\n\n\(fingerprint)\n请通过服务器控制台等可信渠道核对 SHA256 指纹。" + (recheck ? "\n只有确认服务器重装或密钥轮换后才替换原记录。" : "")
                        alert.addButton(withTitle: "取消"); alert.addButton(withTitle: recheck ? "确认并替换" : "确认并信任")
                        guard alert.runModal() == .alertSecondButtonReturn else { self.messages[profile.id] = "未信任，未连接"; continue }
                        try ssh.trust(keys)
                    }
                    let result = try await ssh.execute(MetricScript.build(units: profile.units))
                    try Task.checkCancellation(); guard self.generation == token, self.profiles.contains(profile) else { return }
                    self.snapshots[profile.id] = try MetricScript.parse(result); self.errors[profile.id] = nil; self.messages[profile.id] = "已更新"
                } catch {
                    guard !Task.isCancelled, self.generation == token else { return }
                    self.messages[profile.id] = "读取失败"; self.errors[profile.id] = error.localizedDescription
                }
            }
            if self.generation == token { self.status = "本轮刷新完成 · \(Date().formatted(date: .omitted, time: .standard))" }
        }
    }
    func readLogs() {
        guard !busy, let profile = selected, profile.units.contains(selectedUnit) else { return }
        guard FileManager.default.fileExists(atPath: KeeperSSH(profile: profile).knownHosts.path) else { error = "请先连接并核验服务器指纹。"; return }
        let unit = selectedUnit, token = UUID(); generation = token; busy = true; logs = "正在读取最近100行日志…"
        operation = Task { [weak self] in
            guard let self else { return }
            defer { if self.generation == token { self.busy = false; self.operation = nil } }
            do {
                let result = try await KeeperSSH(profile: profile).execute(MetricScript.logs(unit: unit))
                guard self.generation == token, self.selectedID == profile.id, self.selectedUnit == unit else { return }
                self.logs = result.isEmpty ? "没有可读取的日志。账户权限可能限制日志范围。" : result
            } catch { if self.generation == token { self.logs = error.localizedDescription } }
        }
    }
}
