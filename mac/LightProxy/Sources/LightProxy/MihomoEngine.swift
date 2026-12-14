import Foundation
import Combine
import Darwin
import CryptoKit

struct TrafficSnapshot: Equatable {
    var uploadBytesPerSecond: Int64 = 0
    var downloadBytesPerSecond: Int64 = 0
    var uploadTotal: Int64 = 0
    var downloadTotal: Int64 = 0
}

struct ProxyGroup: Identifiable, Equatable {
    let name: String
    let type: String
    let current: String?
    let choices: [String]
    var delays: [String: Int] = [:]
    var requested: String? = nil
    var id: String { name }
}

enum EngineState: Equatable {
    case stopped
    case starting
    case running
    case failed(String)
}

enum EngineError: LocalizedError {
    case unavailable(String)
    case invalidConfiguration
    case invalidResponse
    case alreadyStarted
    case processFailed
    case timeout

    var errorDescription: String? {
        switch self {
        case .unavailable(let message): return message
        case .invalidConfiguration: return "无法安全解析配置：暂不支持重复字段、YAML 引用或不安全的文件路径。"
        case .invalidResponse: return "代理核心返回了无法识别的响应。"
        case .alreadyStarted: return "代理核心已经在运行。"
        case .processFailed: return "代理核心启动或配置校验失败。"
        case .timeout: return "代理核心未能及时启动。"
        }
    }
}

/// Self-managed core. Regular mode is unprivileged; TUN requests go only to the authenticated root supervisor.
@MainActor
final class MihomoEngine: ObservableObject {
    @Published private(set) var state: EngineState = .stopped
    @Published private(set) var traffic = TrafficSnapshot()
    @Published private(set) var groups: [ProxyGroup] = []
    @Published private(set) var mixedPort: UInt16?
    @Published private(set) var controllerPort: UInt16?
    @Published private(set) var tunActive = false
    @Published private(set) var mode = "rule"
    private var serviceRunning = false
    var usesPrivilegedService: Bool { serviceRunning }
    private var serviceMonitor: Task<Void, Never>?
    private var heartbeatTask: Task<Void, Never>?

    private var process: Process?
    private var workDirectory: URL?
    private var token = ""
    private var trafficTask: Task<Void, Never>?
    private var trafficSocket: URLSessionWebSocketTask?
    private var totalsTask: Task<Void, Never>?
    private lazy var session: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.connectionProxyDictionary = ["HTTPEnable": 0, "HTTPSEnable": 0, "SOCKSEnable": 0, "ProxyAutoConfigEnable": 0, "ProxyAutoDiscoveryEnable": 0]
        return URLSession(configuration: cfg)
    }()
    private var currentRun: UUID?
    private let fm = FileManager.default
    private let supportDirectory: URL
    private let allowPrivilegedService: Bool

    init(supportDirectory: URL? = nil, allowPrivilegedService: Bool = true) {
        self.allowPrivilegedService = allowPrivilegedService
        self.supportDirectory = supportDirectory ?? FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/LightProxy", isDirectory: true)
    }
    var serviceInstallationIssue: String? {
        guard Bundle.main.bundlePath == "/Applications/LightProxy.app" else { return nil }
        var file = stat()
        guard lstat(Bundle.main.executablePath ?? "", &file) == 0, file.st_uid == 0, file.st_mode & 0o022 == 0 else {
            return "后台服务尚未与当前应用同步，请运行安装脚本；普通代理可独立运行。"
        }
        let bundled = Bundle.main.bundleURL.appendingPathComponent("Contents/Library/LaunchServices/LightProxyService")
        guard let expected = try? Data(contentsOf: bundled), let installed = try? Data(contentsOf: URL(fileURLWithPath: ServiceWire.helperPath)),
              SHA256.hash(data: expected) == SHA256.hash(data: installed) else {
            return "应用和后台服务版本不一致，请运行安装脚本同步更新。"
        }
        guard fm.fileExists(atPath: ServiceWire.socketPath) else { return "后台服务未运行，请运行安装脚本修复。" }
        return nil
    }
    private var bundledCore: URL {
        let bundled = Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/mihomo")
        if fm.fileExists(atPath: bundled.path) { return bundled }
        return URL(fileURLWithPath: fm.currentDirectoryPath).appendingPathComponent("Resources/mihomo")
    }

    func start(configurationURL: URL, tun: Bool = false) async throws {
        guard process == nil, !serviceRunning, state != .starting else { throw EngineError.alreadyStarted }
        state = .starting
        let runID = UUID()
        currentRun = runID
        do {
            let appSupport = supportDirectory
            try secureDirectory(appSupport)
            let work = appSupport.appendingPathComponent("runtime-\(runID.uuidString)", isDirectory: true)
            try secureDirectory(work)
            workDirectory = work
            // Keep an ordinary user-owned copy of the bundled, independent core.
            let binary = appSupport.appendingPathComponent("mihomo")
            let sourceHash = try SHA256.hash(data: Data(contentsOf: bundledCore))
            let existingHash = (try? Data(contentsOf: binary)).map { SHA256.hash(data: $0) }
            let needsCopy = existingHash != sourceHash
            if needsCopy {
                guard fm.isReadableFile(atPath: bundledCore.path) else {
                    throw EngineError.unavailable("找不到应用附带的 Mihomo 核心，请重新安装轻盈代理。")
                }
                let temporary = appSupport.appendingPathComponent("mihomo-copy-" + UUID().uuidString)
                defer { try? fm.removeItem(at: temporary) }
                try fm.copyItem(at: bundledCore, to: temporary)
                guard chmod(temporary.path, 0o700) == 0 else { throw EngineError.processFailed }
                if fm.fileExists(atPath: binary.path) { try fm.removeItem(at: binary) }
                try fm.moveItem(at: temporary, to: binary)
            }
            var fileMode = stat()
            guard lstat(binary.path, &fileMode) == 0,
                  fileMode.st_uid == getuid(),
                  fileMode.st_mode & mode_t(S_ISUID | S_ISGID) == 0,
                  fileMode.st_mode & mode_t(S_IFMT) == mode_t(S_IFREG),
                  fileMode.st_mode & mode_t(0o077) == 0 else { throw EngineError.processFailed }

            let mixed = try unusedLoopbackPort()
            var api = try unusedLoopbackPort()
            while api == mixed { api = try unusedLoopbackPort() }
            let newToken = UUID().uuidString.replacingOccurrences(of: "-", with: "") + UUID().uuidString.replacingOccurrences(of: "-", with: "")
            let config = work.appendingPathComponent("config.json")
            try await Self.prepareConfiguration(source: configurationURL, destination: config, directory: work,
                                                mixedPort: mixed, controllerPort: api, token: newToken)
            try await Self.validate(binary: binary, config: config, directory: work)
            guard currentRun == runID else { throw CancellationError() }

            if tun, let issue = serviceInstallationIssue { throw EngineError.unavailable(issue) }
            if tun || (allowPrivilegedService && Bundle.main.bundlePath == "/Applications/LightProxy.app" && serviceInstallationIssue == nil) {
                let configuration = try JSONSerialization.jsonObject(with: Data(contentsOf: config)) as? [String: Any] ?? [:]
                let files = try Self.resourcePayload(work)
                let request = try ServiceWire.startRequest(configuration: configuration, files: files, tun: tun, port: mixed, mode: self.mode)
                _ = try await serviceRequest(request)
                serviceRunning = true; tunActive = tun; mixedPort = mixed; state = .running
                try? fm.removeItem(at: work); workDirectory = nil
                try await updateServiceSnapshot()
                await restoreSelections()
                heartbeatTask = Task.detached {
                    while !Task.isCancelled {
                        _ = try? ServiceWire.call(["action": "heartbeat"])
                        do { try await Task.sleep(nanoseconds: 1_000_000_000) } catch { return }
                    }
                }
                serviceMonitor = Task { [weak self] in
                    while !Task.isCancelled {
                        guard let self, self.serviceRunning else { return }
                        do { try await self.updateServiceSnapshot() }
                        catch {
                            // A missed statistics sample is not a dead core.
                            if let status = try? await self.serviceRequest(["action": "status"]), status["running"] as? Bool == false {
                                self.stop(); self.state = .failed("后台核心已退出，将自动恢复连接。"); return
                            }
                        }
                        try? await Task.sleep(nanoseconds: 1_000_000_000)
                    }
                }
                return
            }

            let p = Process()
            p.executableURL = binary
            p.arguments = ["-d", work.path, "-f", config.path]
            p.standardOutput = FileHandle.nullDevice
            p.standardError = FileHandle.nullDevice
            p.standardInput = FileHandle.nullDevice
            p.environment = ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "HOME": fm.homeDirectoryForCurrentUser.path]
            p.terminationHandler = { [weak self] _ in
                Task { @MainActor [weak self] in self?.processExited(runID) }
            }
            try p.run()
            process = p
            mixedPort = mixed
            controllerPort = api
            token = newToken
            var ready = false
            for _ in 0..<60 {
                guard currentRun == runID, p.isRunning else { throw EngineError.processFailed }
                if await isProxyAvailable(), (try? await apiRequest(method: "GET", path: "/version")) != nil {
                    ready = true
                    break
                }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            guard ready else { throw EngineError.timeout }
            state = .running
            try? await refreshGroups()
            await restoreSelections()
            startTrafficMonitor(runID: runID)
            startTotalsMonitor(runID: runID)
        } catch {
            if currentRun == runID {
                if serviceRunning { stop() } else { shutdown() }
                tunActive = false
                state = .failed((error as? LocalizedError)?.errorDescription ?? "代理启动失败。")
            }
            throw error
        }
    }

    func stop(detachIfServiceUnavailable: Bool = false) {
        if serviceRunning {
            do {
                let response = try ServiceWire.call(["action": "stop"])
                guard response["ok"] as? Bool == true else { throw WireError.unavailable }
            } catch {
                if !detachIfServiceUnavailable { state = .failed("无法联系后台服务，服务将在心跳超时后自动停止。"); return }
            }
            serviceRunning = false; tunActive = false
            serviceMonitor?.cancel(); serviceMonitor = nil
            heartbeatTask?.cancel(); heartbeatTask = nil
        }
        shutdown()
        state = .stopped
    }

    /// Keep the existing core, listener and TUN alive while parsing/applying a
    /// new configuration. Resource paths stay inside the core's private home.
    func reload(configurationURL: URL) async throws {
        guard state == .running, let mixed = mixedPort else { throw EngineError.processFailed }
        let parent = serviceRunning ? supportDirectory : workDirectory!
        let stage = parent.appendingPathComponent("reload-" + UUID().uuidString)
        try secureDirectory(stage)
        var applied = false
        defer { if !applied || serviceRunning { try? fm.removeItem(at: stage) } }
        let file = stage.appendingPathComponent("config.json")
        try await Self.prepareConfiguration(source: configurationURL, destination: file, directory: stage,
            mixedPort: mixed, controllerPort: controllerPort ?? 0, token: token.isEmpty ? String(repeating: "0", count: 64) : token)
        let binary = supportDirectory.appendingPathComponent("mihomo")
        try await Self.validate(binary: binary, config: file, directory: stage)
        var config = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as! [String: Any]
        config["mode"] = self.mode
        if serviceRunning {
            let files = try Self.resourcePayload(stage)
            _ = try await serviceRequest(["action": "reload", "configuration": config, "files": files])
        } else {
            for category in ["rule-providers", "proxy-providers"] {
                if var providers = config[category] as? [String: [String: Any]] {
                    for name in Array(providers.keys) {
                        if let path = providers[name]?["path"] as? String {
                            providers[name]?["path"] = stage.lastPathComponent + "/" + path.replacingOccurrences(of: "./", with: "")
                        }
                    }
                    config[category] = providers
                }
            }
            try JSONSerialization.data(withJSONObject: config, options: [.withoutEscapingSlashes]).write(to: file, options: .atomic)
            _ = try await apiRequest(method: "PUT", path: "/configs", body: JSONSerialization.data(withJSONObject: ["path": file.path]))
        }
        applied = true
        try? await refreshGroups()
        await restoreSelections()
    }

    func refreshGroups() async throws {
        if serviceRunning { try await updateServiceSnapshot(); return }
        let bytes = try await apiRequest(method: "GET", path: "/proxies")
        guard let root = try JSONSerialization.jsonObject(with: bytes) as? [String: Any],
              let proxies = root["proxies"] as? [String: Any] else { throw EngineError.invalidResponse }
        groups = proxies.compactMap { name, raw -> ProxyGroup? in
            guard let item = raw as? [String: Any], let type = item["type"] as? String,
                  let choices = item["all"] as? [String] else { return nil }
            var group = ProxyGroup(name: name, type: type, current: item["now"] as? String, choices: choices)
            group.requested = item["fixed"] as? String
            for choice in choices {
                if let node = proxies[choice] as? [String: Any], let history = node["history"] as? [[String: Any]], let delay = history.last?["delay"] as? Int { group.delays[choice] = delay }
            }
            return group
        }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    func select(group: String, proxy: String) async throws {
        if serviceRunning { _ = try await serviceRequest(["action": "select", "group": group, "node": proxy]); try await updateServiceSnapshot(); try? saveSelections(); return }
        guard groups.contains(where: { $0.name == group && ["Selector", "URLTest", "Fallback"].contains($0.type) && $0.choices.contains(proxy) }) else {
            throw EngineError.invalidResponse
        }
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/%?#")
        guard let part = group.addingPercentEncoding(withAllowedCharacters: allowed) else { throw EngineError.invalidResponse }
        let body = try JSONSerialization.data(withJSONObject: ["name": proxy])
        _ = try await apiRequest(method: "PUT", path: "/proxies/\(part)", body: body)
        try await refreshGroups()
        try? saveSelections()
    }

    nonisolated private static func resourcePayload(_ work: URL) throws -> [String: String] {
        var files: [String: String] = [:]
        let fm = FileManager.default
        var total = 0
        if let enumerator = fm.enumerator(at: work, includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey]) {
            for case let file as URL in enumerator {
                let values = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
                guard values.isSymbolicLink != true else { throw EngineError.invalidConfiguration }
                if values.isRegularFile == true && file.lastPathComponent != "config.json" {
                    let bytes = try Data(contentsOf: file)
                    total += bytes.count
                    guard total <= 64 * 1024 * 1024 else { throw EngineError.invalidConfiguration }
                    files[String(file.path.dropFirst(work.path.count + 1))] = bytes.base64EncodedString()
                }
            }
        }
        return files
    }

    private func serviceRequest(_ request: [String: Any]) async throws -> [String: Any] {
        let response: [String: Any]
        do { response = try await Task.detached { try ServiceWire.call(request) }.value }
        catch { throw EngineError.unavailable("请先安装独立 TUN 服务，并从 /Applications/LightProxy.app 打开应用。") }
        guard response["ok"] as? Bool == true else { throw EngineError.unavailable(response["error"] as? String ?? "后台服务操作失败。") }
        return response["result"] as? [String: Any] ?? [:]
    }

    private var previousTotals: (Int64, Int64, Date)?
    private func updateServiceSnapshot() async throws {
        let value = try await serviceRequest(["action": "snapshot"])
        let up = (value["uploadTotal"] as? NSNumber)?.int64Value ?? 0
        let down = (value["downloadTotal"] as? NSNumber)?.int64Value ?? 0
        let now = Date()
        if let previousTotals {
            let seconds = max(0.1, now.timeIntervalSince(previousTotals.2))
            traffic.uploadBytesPerSecond = max(0, Int64(Double(up - previousTotals.0) / seconds))
            traffic.downloadBytesPerSecond = max(0, Int64(Double(down - previousTotals.1) / seconds))
        }
        previousTotals = (up, down, now)
        traffic.uploadTotal = up; traffic.downloadTotal = down
        mode = value["mode"] as? String ?? mode
        guard let proxies = value["proxies"] as? [String: Any] else { throw EngineError.invalidResponse }
        groups = proxies.compactMap { name, raw in
            guard let g = raw as? [String: Any], let type = g["type"] as? String, let choices = g["all"] as? [String] else { return nil }
            var group = ProxyGroup(name: name, type: type, current: g["now"] as? String, choices: choices)
            group.requested = g["fixed"] as? String
            for choice in choices {
                if let node = proxies[choice] as? [String: Any], let history = node["history"] as? [[String: Any]], let delay = history.last?["delay"] as? Int { group.delays[choice] = delay }
            }
            return group
        }.sorted { $0.name < $1.name }
    }

    func resetGroup(_ name: String) async throws {
        guard groups.contains(where: { $0.name == name && ["URLTest", "Fallback"].contains($0.type) }) else { throw EngineError.invalidResponse }
        if serviceRunning { _ = try await serviceRequest(["action": "unfix", "group": name]) }
        else {
            var allowed = CharacterSet.urlPathAllowed; allowed.remove(charactersIn: "/%?#")
            guard let part = name.addingPercentEncoding(withAllowedCharacters: allowed) else { throw EngineError.invalidResponse }
            _ = try await apiRequest(method: "DELETE", path: "/proxies/" + part)
        }
        try await refreshGroups(); try? saveSelections()
    }

    func changeMode(_ value: String) async throws {
        guard ["rule", "global", "direct"].contains(value) else { throw EngineError.invalidResponse }
        if serviceRunning { _ = try await serviceRequest(["action": "mode", "mode": value]) }
        else { _ = try await apiRequest(method: "PATCH", path: "/configs", body: JSONSerialization.data(withJSONObject: ["mode": value])) }
        mode = value
    }

    func testNode(_ name: String) async throws {
        if serviceRunning { _ = try await serviceRequest(["action": "delay", "node": name]) }
        else {
            var allowed = CharacterSet.urlPathAllowed; allowed.remove(charactersIn: "/%?#")
            guard let path = name.addingPercentEncoding(withAllowedCharacters: allowed) else { throw EngineError.invalidResponse }
            _ = try await apiRequest(method: "GET", path: "/proxies/" + path + "/delay?timeout=3000&url=https%3A%2F%2Fwww.gstatic.com%2Fgenerate_204")
        }
        try await refreshGroups()
    }

    private var selectionFile: URL {
        supportDirectory.appendingPathComponent("selections.json")
    }

    private func saveSelections() throws {
        var selections: [String: String] = [:]
        for group in groups where ["Selector", "URLTest", "Fallback"].contains(group.type) {
            if let current = group.requested.flatMap({ $0.isEmpty ? nil : $0 }) ?? group.current { selections[group.name] = current }
        }
        let data = try JSONSerialization.data(withJSONObject: selections)
        try data.write(to: selectionFile, options: .atomic)
        try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: selectionFile.path)
    }

    private func restoreSelections() async {
        guard let data = try? Data(contentsOf: selectionFile),
              let saved = (try? JSONSerialization.jsonObject(with: data)) as? [String: String] else { return }
        for group in groups where ["Selector", "URLTest", "Fallback"].contains(group.type) {
            guard let choice = saved[group.name], choice != group.current, group.choices.contains(choice) else { continue }
            var allowed = CharacterSet.urlPathAllowed; allowed.remove(charactersIn: "/%?#")
            guard let part = group.name.addingPercentEncoding(withAllowedCharacters: allowed),
                  let body = try? JSONSerialization.data(withJSONObject: ["name": choice]) else { continue }
            if serviceRunning { _ = try? await serviceRequest(["action": "select", "group": group.name, "node": choice]) }
            else { _ = try? await apiRequest(method: "PUT", path: "/proxies/\(part)", body: body) }
        }
        try? await refreshGroups()
    }

    /// Verifies both listener ports are held by this child, not a competing local process.
    func isProxyAvailable() async -> Bool {
        if serviceRunning {
            guard let status = try? await serviceRequest(["action": "status"]), status["running"] as? Bool == true,
                  (status["port"] as? Int) == mixedPort.map(Int.init) else { return false }
            return true
        }
        guard let child = process, child.isRunning, let mixed = mixedPort, let api = controllerPort else { return false }
        let pid = child.processIdentifier
        guard await Self.ownsListener(pid: pid, port: mixed) else { return false }
        return await Self.ownsListener(pid: pid, port: api)
    }

    nonisolated private static func ownsListener(pid: Int32, port: UInt16) async -> Bool {
        let check = Process()
        check.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        check.arguments = ["-nP", "-a", "-p", String(pid), "-i4TCP@127.0.0.1:\(port)", "-sTCP:LISTEN"]
        check.standardOutput = FileHandle.nullDevice; check.standardError = FileHandle.nullDevice
        check.standardInput = FileHandle.nullDevice
        check.environment = ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin"]
        do { try await runChecked(check, timeout: 2); return true } catch { return false }
    }

    private func apiRequest(method: String, path: String, body: Data? = nil) async throws -> Data {
        guard let child = process, child.isRunning, let port = controllerPort,
              await Self.ownsListener(pid: child.processIdentifier, port: port),
              let url = URL(string: "http://127.0.0.1:\(port)\(path)") else { throw EngineError.invalidResponse }
        let timeout: TimeInterval = path.contains("/delay") || method == "PUT" ? 8 : 2
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        req.httpMethod = method
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body { req.httpBody = body; req.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw EngineError.invalidResponse }
        return data
    }

    private func startTrafficMonitor(runID: UUID) {
        trafficTask?.cancel()
        trafficTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.currentRun == runID, let port = self.controllerPort,
                      let url = URL(string: "ws://127.0.0.1:\(port)/traffic") else { return }
                guard let child = self.process, child.isRunning,
                      await Self.ownsListener(pid: child.processIdentifier, port: port) else { return }
                var request = URLRequest(url: url)
                request.setValue("Bearer \(self.token)", forHTTPHeaderField: "Authorization")
                let socket = self.session.webSocketTask(with: request)
                self.trafficSocket = socket
                socket.resume()
                do {
                    while !Task.isCancelled && self.currentRun == runID {
                        let msg = try await socket.receive()
                        let data: Data
                        switch msg { case .data(let d): data = d; case .string(let s): data = Data(s.utf8); @unknown default: continue }
                        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
                        self.traffic = TrafficSnapshot(uploadBytesPerSecond: (json["up"] as? NSNumber)?.int64Value ?? 0,
                                                       downloadBytesPerSecond: (json["down"] as? NSNumber)?.int64Value ?? 0,
                                                       uploadTotal: (json["upTotal"] as? NSNumber)?.int64Value ?? self.traffic.uploadTotal,
                                                       downloadTotal: (json["downTotal"] as? NSNumber)?.int64Value ?? self.traffic.downloadTotal)
                    }
                } catch { }
                socket.cancel(with: .goingAway, reason: nil)
                if self.trafficSocket === socket { self.trafficSocket = nil }
                if !Task.isCancelled { try? await Task.sleep(nanoseconds: 1_000_000_000) }
            }
        }
    }

    private func startTotalsMonitor(runID: UUID) {
        totalsTask?.cancel()
        totalsTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.currentRun == runID else { return }
                if let data = try? await self.apiRequest(method: "GET", path: "/connections"),
                   let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    if let up = object["uploadTotal"] as? NSNumber { self.traffic.uploadTotal = up.int64Value }
                    if let down = object["downloadTotal"] as? NSNumber { self.traffic.downloadTotal = down.int64Value }
                }
                try? await Task.sleep(nanoseconds: 3_000_000_000)
            }
        }
    }

    private func shutdown() {
        currentRun = nil
        previousTotals = nil
        trafficTask?.cancel(); trafficTask = nil
        trafficSocket?.cancel(with: .goingAway, reason: nil); trafficSocket = nil
        totalsTask?.cancel(); totalsTask = nil
        let oldProcess = process
        let oldDirectory = workDirectory
        process = nil
        workDirectory = nil
        if let child = oldProcess, child.isRunning {
            child.terminate()
            // The executable is outside the runtime directory; remove private
            // files now, even if the host app quits before the child is reaped.
            if let oldDirectory { try? fm.removeItem(at: oldDirectory) }
            Task.detached {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                if child.isRunning { Darwin.kill(child.processIdentifier, SIGKILL) }
                child.waitUntilExit()
            }
        } else if let oldDirectory {
            try? fm.removeItem(at: oldDirectory)
        }
        mixedPort = nil; controllerPort = nil; token = ""
        traffic = TrafficSnapshot(); groups = []
    }

    private func processExited(_ runID: UUID) {
        guard currentRun == runID else { return }
        shutdown()
        state = .failed("代理核心已退出。")
    }

    private func secureDirectory(_ url: URL) throws {
        try fm.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        var st = stat()
        guard lstat(url.path, &st) == 0, st.st_mode & mode_t(S_IFMT) == mode_t(S_IFDIR),
              st.st_uid == getuid(), chmod(url.path, 0o700) == 0 else { throw EngineError.processFailed }
    }

    private func unusedLoopbackPort() throws -> UInt16 {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { throw EngineError.processFailed }
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = 0
        addr.sin_addr = in_addr(s_addr: in_addr_t(INADDR_LOOPBACK).bigEndian)
        let bound = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        guard bound == 0 else { throw EngineError.processFailed }
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        let got = withUnsafeMutablePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) } }
        guard got == 0 else { throw EngineError.processFailed }
        return UInt16(bigEndian: addr.sin_port)
    }

    nonisolated private static func validate(binary: URL, config: URL, directory: URL) async throws {
        let check = Process()
        check.executableURL = binary
        check.arguments = ["-t", "-d", directory.path, "-f", config.path]
        check.standardOutput = FileHandle.nullDevice; check.standardError = FileHandle.nullDevice
        check.standardInput = FileHandle.nullDevice
        check.environment = ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "HOME": FileManager.default.homeDirectoryForCurrentUser.path]
        try await runChecked(check, timeout: 20)
    }

    nonisolated private static func prepareConfiguration(source: URL, destination: URL, directory: URL,
                                      mixedPort: UInt16, controllerPort: UInt16, token: String) async throws {
        let attrs = try FileManager.default.attributesOfItem(atPath: source.path)
        guard let size = attrs[.size] as? NSNumber, size.intValue <= 8 * 1024 * 1024 else { throw EngineError.invalidConfiguration }
        // JSON is a YAML subset. Ruby's bundled Psych rejects unsafe YAML objects; no third-party dependency.
        // The token is sent through stdin, never a command-line argument or diagnostic log.
        let script = #"""
require 'psych'; require 'json'; require 'date'; require 'fileutils'; require 'time'
begin
  source, output, work, mixed, controller = ARGV
  token = STDIN.read.strip
  raise 'token' unless token.match?(/\A[0-9A-Fa-f]{64}\z/)
  text = File.binread(source)
  tree = Psych.parse_stream(text)
  raise 'documents' unless tree.children.length == 1
  check = lambda do |node|
    raise 'aliases' if node.is_a?(Psych::Nodes::Alias)
    if node.is_a?(Psych::Nodes::Mapping)
      seen = {}
      node.children.each_slice(2) do |key, value|
        raise 'key' unless key.is_a?(Psych::Nodes::Scalar) && key.value != '<<'
        raise 'duplicate' if seen[key.value]
        seen[key.value] = true
        check.call(value)
      end
    elsif node.respond_to?(:children) && node.children
      node.children.each { |child| check.call(child) }
    end
  end
  check.call(tree)
  cfg = Psych.safe_load(text, permitted_classes: [Symbol, Time, Date], permitted_symbols: [], aliases: false)
  raise 'root' unless cfg.is_a?(Hash) && cfg.keys.all? { |k| k.is_a?(String) }
  normalize = lambda do |v|
    case v
    when Hash then v.each_with_object({}) { |(k,x), h| raise 'key' unless k.is_a?(String); h[k] = normalize.call(x) }
    when Array then v.map { |x| normalize.call(x) }
    when Symbol then ':' + v.to_s
    when Time, Date then v.iso8601
    when String, Integer, Float, TrueClass, FalseClass, NilClass then v
    else raise 'value'
    end
  end
  cfg = normalize.call(cfg)
  cfg['mixed-port'] = Integer(mixed)
  %w[port socks-port redir-port tproxy-port].each { |k| cfg[k] = 0 }
  cfg['allow-lan'] = false
  cfg['bind-address'] = '127.0.0.1'
  cfg['external-controller'] = '127.0.0.1:' + controller
  cfg['secret'] = token
  cfg['tun'] = { 'enable' => false }
  cfg['dns'] = { 'enable' => false }
  %w[external-controller-unix external-controller-pipe external-controller-tls external-controller-cors external-ui external-ui-url external-ui-name listeners authentication lan-allowed-ips lan-disallowed-ips].each { |key| cfg.delete(key) }
  cfg['profile'] = { 'store-selected' => false, 'store-fake-ip' => false }
  origin = File.realpath(File.dirname(source))
  ['rule-providers','proxy-providers'].each do |category|
    providers = cfg[category]
    next unless providers.is_a?(Hash)
    providers.each_with_index do |(_, item), index|
      next unless item.is_a?(Hash) && item['path'].is_a?(String)
      old = File.expand_path(item['path'], origin)
      ext = File.extname(old).downcase
      ext = '' unless ext.match?(/\A\.[a-z0-9]{1,8}\z/)
      relative = File.join('providers', category + '-' + index.to_s + ext)
      target = File.join(work, relative)
      if File.file?(old)
        real = File.realpath(old)
        raise 'provider path' unless real.start_with?(origin + File::SEPARATOR)
        FileUtils.mkdir_p(File.dirname(target), mode: 0700)
        FileUtils.copy_file(real, target)
        File.chmod(0600, target)
      elsif item['type'] == 'file'
        raise 'missing provider'
      end
      item['path'] = './' + relative
    end
  end
  ['ASN.mmdb','country.mmdb','geoip.dat','geoip.metadb','geosite.dat'].each do |name|
    path = File.join(origin, name)
    if File.file?(path) && File.realpath(path).start_with?(origin + File::SEPARATOR)
      FileUtils.copy_file(path, File.join(work, name)); File.chmod(0600, File.join(work, name))
    end
  end
  File.open(output, File::WRONLY|File::CREAT|File::EXCL, 0600) { |f| f.write(JSON.generate(cfg)) }
rescue StandardError
  STDERR.puts('configuration conversion failed')
  exit 1
end
"""#
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/ruby")
        task.arguments = ["-e", script, source.path, destination.path, directory.path, String(mixedPort), String(controllerPort)]
        task.environment = ["PATH": "/usr/bin:/bin", "HOME": FileManager.default.homeDirectoryForCurrentUser.path]
        task.standardOutput = FileHandle.nullDevice; task.standardError = FileHandle.nullDevice
        do {
            try await runChecked(task, timeout: 20, input: Data(token.utf8))
        } catch is CancellationError { throw CancellationError() }
        catch { throw EngineError.invalidConfiguration }
    }

    /// Poll instead of waitUntilExit: conversion and validation cannot block the UI indefinitely.
    nonisolated private static func runChecked(_ child: Process, timeout: TimeInterval, input: Data? = nil) async throws {
        let pipe = input == nil ? nil : Pipe()
        if let pipe { child.standardInput = pipe }
        try child.run()
        if let input, let pipe {
            do { try pipe.fileHandleForWriting.write(contentsOf: input); try pipe.fileHandleForWriting.close() }
            catch { if child.isRunning { Darwin.kill(child.processIdentifier, SIGKILL) }; throw error }
        }
        let deadline = Date().addingTimeInterval(timeout)
        do {
            while child.isRunning {
                try Task.checkCancellation()
                guard Date() < deadline else { throw EngineError.timeout }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            guard child.terminationStatus == 0 else { throw EngineError.processFailed }
        } catch {
            if child.isRunning { Darwin.kill(child.processIdentifier, SIGKILL) }
            throw error
        }
    }
}
