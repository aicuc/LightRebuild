import Foundation
import Darwin
import Security
import CryptoKit

private enum ServiceFailure: Error { case rejected(String) }
private let fm = FileManager.default
private let base = URL(fileURLWithPath: "/Library/Application Support/LightProxyService", isDirectory: true)
private let core = "/Library/PrivilegedHelperTools/local.lightproxy/mihomo"
private let appExecutable = "/Applications/LightProxy.app/Contents/MacOS/LightProxy"
private let geoNames = Set(["ASN.mmdb", "country.mmdb", "geoip.dat", "geoip.metadb", "geosite.dat"])
private var stopping: sig_atomic_t = 0

// PID alone is insufficient: it may have been reused while waiting for exit.
private struct CoreIdentity: Equatable {
    let pid: pid_t
    let parent: pid_t
    let uid: uid_t
    let started: UInt64
    let microseconds: UInt64
    let executable: String
    var isOrphan: Bool { pid > 1 && parent == 1 && uid == 0 && executable == core }

    static func read(_ pid: pid_t) -> CoreIdentity? {
        var info = proc_bsdinfo()
        guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, Int32(MemoryLayout<proc_bsdinfo>.size)) == MemoryLayout<proc_bsdinfo>.size else { return nil }
        var path = [CChar](repeating: 0, count: 4096)
        guard proc_pidpath(pid, &path, UInt32(path.count)) > 0 else { return nil }
        return CoreIdentity(pid: pid, parent: pid_t(info.pbi_ppid), uid: info.pbi_uid,
                            started: info.pbi_start_tvsec, microseconds: info.pbi_start_tvusec,
                            executable: String(cString: path))
    }
}

private func recoverOrphanedCores() throws {
    let count = proc_listallpids(nil, 0)
    guard count > 0 else { throw ServiceFailure.rejected("无法检查轻盈代理残留内核，未开启新连接。") }
    var pids = [pid_t](repeating: 0, count: Int(count) * 2 + 64)
    let bytes = Int32(pids.count * MemoryLayout<pid_t>.size)
    let found = proc_listallpids(&pids, bytes)
    guard found > 0, found < pids.count else { throw ServiceFailure.rejected("无法完整检查轻盈代理残留内核，请重试。") }
    for pid in pids.prefix(Int(found)) {
        guard let identity = CoreIdentity.read(pid), identity.isOrphan else { continue }
        func stillOwned() -> Bool { CoreIdentity.read(pid) == identity }
        // Both signals require a fresh identity check. Never use killall mihomo.
        if stillOwned(), kill(pid, SIGTERM) != 0, errno != ESRCH {
            throw ServiceFailure.rejected("无法结束轻盈代理残留内核，请重新安装后台服务。")
        }
        let deadline = Date().addingTimeInterval(2)
        while stillOwned() && Date() < deadline { usleep(20_000) }
        if stillOwned(), kill(pid, SIGKILL) != 0, errno != ESRCH {
            throw ServiceFailure.rejected("无法强制结束轻盈代理残留内核。")
        }
        let forcedDeadline = Date().addingTimeInterval(2)
        while stillOwned() && Date() < forcedDeadline { usleep(20_000) }
        guard !stillOwned() else { throw ServiceFailure.rejected("轻盈代理旧内核尚未退出，请稍后重试。") }
    }
}

private func terminateCore(_ child: Process) {
    if child.isRunning {
        child.terminate()
        let deadline = Date().addingTimeInterval(2)
        while child.isRunning && Date() < deadline { usleep(20_000) }
        if child.isRunning { kill(child.processIdentifier, SIGKILL) }
    }
    child.waitUntilExit()
}
private enum TunNetwork {
    static let address = "198.19.0.1"
    static let fakeIPRange = address + "/16"
    static let interfacePrefix = address + "/30"
}

private func protectedFile(_ path: String, directory: Bool = false) -> Bool {
    var st = stat()
    return lstat(path, &st) == 0 && st.st_uid == 0 && st.st_mode & 0o022 == 0
        && st.st_mode & mode_t(S_IFMT) == mode_t(directory ? S_IFDIR : S_IFREG)
}

private func trustedClient(_ pid: pid_t, cdHash: String) -> Bool {
    var guest: SecCode?
    let flags = SecCSFlags(rawValue: 0)
    guard SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid: NSNumber(value: pid)] as CFDictionary, flags, &guest) == errSecSuccess,
          let guest, SecCodeCheckValidity(guest, flags, nil) == errSecSuccess else { return false }
    var staticCode: SecStaticCode?
    guard SecCodeCopyStaticCode(guest, flags, &staticCode) == errSecSuccess, let staticCode else { return false }
    var information: CFDictionary?
    guard SecCodeCopySigningInformation(staticCode, SecCSFlags(rawValue: kSecCSSigningInformation), &information) == errSecSuccess,
          let info = information as? [String: Any], let digest = info[kSecCodeInfoUnique as String] as? Data else { return false }
    return digest.map { String(format: "%02x", $0) }.joined() == cdHash
}

private func tunAddressExists() -> Bool {
    var list: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&list) == 0 else { return true }
    defer { freeifaddrs(list) }
    var item = list
    while let current = item {
        if let addr = current.pointee.ifa_addr, addr.pointee.sa_family == UInt8(AF_INET) {
            let value = UnsafeRawPointer(addr).assumingMemoryBound(to: sockaddr_in.self).pointee.sin_addr.s_addr
            if value == inet_addr(TunNetwork.address) { return true }
        }
        item = current.pointee.ifa_next
    }
    return false
}

private func safeResource(_ name: String) -> Bool {
    if geoNames.contains(name) { return true }
    let clean = name.hasPrefix("./") ? String(name.dropFirst(2)) : name
    return clean.hasPrefix("providers/") && clean.count < 200
        && clean.split(separator: "/").allSatisfy { !$0.isEmpty && $0 != "." && $0 != ".." && $0.allSatisfy { $0.isLetter || $0.isNumber || "._-".contains($0) } }
}

private func sanitized(_ source: [String: Any], tun: Bool, port: Int, socket: String) throws -> [String: Any] {
    let allowed = Set(["proxies", "proxy-groups", "rules", "rule-providers", "proxy-providers", "mode", "ipv6", "unified-delay", "tcp-concurrent", "global-client-fingerprint", "geodata-mode", "hosts", "sub-rules"])
    var cfg = source.filter { allowed.contains($0.key) }
    guard ["rule", "global", "direct"].contains((cfg["mode"] as? String ?? "rule").lowercased()) else { throw ServiceFailure.rejected("出站模式无效。") }
    for category in ["rule-providers", "proxy-providers"] {
        if let providers = cfg[category] as? [String: Any] {
            for (_, value) in providers {
                guard let provider = value as? [String: Any], let path = provider["path"] as? String, safeResource(path) else { throw ServiceFailure.rejected("规则资源路径不受支持。") }
                if let url = provider["url"] as? String {
                    guard let u = URL(string: url), ["https", "http"].contains(u.scheme ?? "") else { throw ServiceFailure.rejected("订阅资源地址无效。") }
                }
            }
        }
    }
    func check(_ value: Any) throws {
        if let dict = value as? [String: Any] {
            for (key, child) in dict {
                if ["private-key", "certificate", "ca", "private-key-path", "certificate-path", "ca-path"].contains(key), let s = child as? String,
                   s.hasPrefix("/") || s.hasPrefix("~") || s.hasPrefix("file:") { throw ServiceFailure.rejected("不允许特权核心读取外部证书文件。") }
                try check(child)
            }
        } else if let array = value as? [Any] { for child in array { try check(child) } }
    }
    try check(cfg)
    cfg["mixed-port"] = port; cfg["port"] = 0; cfg["socks-port"] = 0
    cfg["allow-lan"] = false; cfg["bind-address"] = "127.0.0.1"
    cfg["external-controller"] = ""; cfg["external-controller-unix"] = socket; cfg["secret"] = ""
    cfg["profile"] = ["store-selected": true, "store-fake-ip": false]
    cfg["log-level"] = "silent"
    cfg["tun"] = ["enable": tun, "stack": "mixed", "auto-route": true, "auto-detect-interface": true, "strict-route": false, "dns-hijack": ["any:53", "tcp://any:53"], "mtu": 1500]
    let reachableDNS = ["https://dns.alidns.com/dns-query", "https://223.5.5.5/dns-query"]
    cfg["dns"] = ["enable": tun, "listen": tun ? "127.0.0.1:53" : "127.0.0.1:0", "ipv6": false,
        "enhanced-mode": "fake-ip", "fake-ip-range": TunNetwork.fakeIPRange,
        "default-nameserver": ["223.5.5.5", "223.6.6.6"], "nameserver": reachableDNS,
        "proxy-server-nameserver": reachableDNS, "direct-nameserver": reachableDNS, "respect-rules": false]
    return cfg
}

final class Supervisor {
    var child: Process?
    var lastBeat = Date()
    let systemDNS = SystemDNSManager(directory: base)
    let systemProxy = SystemProxyManager(recoveryDirectory: base.appendingPathComponent("ProxyRecovery"))
    var clientPID: pid_t = 0
    let work = base.appendingPathComponent("runtime", isDirectory: true)
    var socketPath: String { work.appendingPathComponent("api.sock").path }
    var mixedPort = 0
    var tunEnabled = false

    func stop() {
        if systemDNS.pending { try? systemDNS.restore() }
        if systemProxy.hasPendingRestore { _ = try? systemProxy.restore() }
        if let child { terminateCore(child) }
        child = nil; tunEnabled = false; mixedPort = 0
        try? fm.removeItem(at: work)
    }
    func api(_ path: String, method: String = "GET", body: Data? = nil) throws -> Data {
        guard child?.isRunning == true else { throw ServiceFailure.rejected("独立核心没有运行。") }
        return try LocalHTTP.request(socketPath: socketPath, expectedExecutable: core, path: path, method: method, body: body)
    }
    func process(_ request: [String: Any], pid: pid_t) throws -> [String: Any] {
        guard let action = request["action"] as? String else { throw ServiceFailure.rejected("请求无效。") }
        if child?.isRunning == true && clientPID != 0 && clientPID != pid { throw ServiceFailure.rejected("另一实例正在使用服务。") }
        switch action {
        case "system-proxy":
            guard let enabled = request["enabled"] as? Bool else { throw ServiceFailure.rejected("系统代理参数无效。") }
            if enabled {
                guard child?.isRunning == true, mixedPort > 0 else { throw ServiceFailure.rejected("请先启动代理核心。") }
                if !systemProxy.hasPendingRestore { try systemProxy.activate(port: mixedPort) }
            } else if systemProxy.hasPendingRestore {
                let restored = try systemProxy.restore(); lastBeat = Date()
                return ["restored": restored]
            }
            lastBeat = Date()
            return ["restored": true]
        case "heartbeat": lastBeat = Date(); return ["running": child?.isRunning == true]
        case "reload":
            guard child?.isRunning == true,
                  let data = request["configuration"] as? [String: Any],
                  let files = request["files"] as? [String: String], files.count <= 1000 else { throw ServiceFailure.rejected("核心未运行或更新参数无效；原连接未主动停止。") }
            lastBeat = Date()
            let stage = work.appendingPathComponent("reload-" + UUID().uuidString)
            try fm.createDirectory(at: stage, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            // Retain staged resources on an uncertain controller timeout: the
            // core may still be parsing them. Runtime cleanup removes them on stop.
            var total = 0
            for (name, encoded) in files {
                guard safeResource(name), let bytes = Data(base64Encoded: encoded) else { throw ServiceFailure.rejected("更新资源路径无效。") }
                total += bytes.count; guard total <= 64 * 1024 * 1024 else { throw ServiceFailure.rejected("更新资源过大。") }
                if geoNames.contains(name), fm.fileExists(atPath: work.appendingPathComponent(name).path) { continue }
                let target = geoNames.contains(name) ? work.appendingPathComponent(name) : stage.appendingPathComponent(name)
                try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
                try bytes.write(to: target, options: .atomic); chmod(target.path, 0o600)
            }
            var cfg = try sanitized(data, tun: tunEnabled, port: mixedPort, socket: socketPath)
            for category in ["rule-providers", "proxy-providers"] {
                if var providers = cfg[category] as? [String: [String: Any]] {
                    for name in Array(providers.keys) {
                        if let path = providers[name]?["path"] as? String {
                            providers[name]?["path"] = stage.lastPathComponent + "/" + path.replacingOccurrences(of: "./", with: "")
                        }
                    }
                    cfg[category] = providers
                }
            }
            let file = stage.appendingPathComponent("config.json")
            try JSONSerialization.data(withJSONObject: cfg, options: [.withoutEscapingSlashes]).write(to: file, options: .atomic); chmod(file.path, 0o600)
            // No stop/start, no route conflict checks, no system proxy changes.
            // The private controller parses the candidate while old routing lives.
            _ = try api("/configs", method: "PUT", body: JSONSerialization.data(withJSONObject: ["path": file.path]))
            lastBeat = Date()
            return [:]
        case "status": return ["running": child?.isRunning == true, "tun": tunEnabled, "port": mixedPort]
        case "stop":
            let wasTun = tunEnabled
            stop()
            try recoverOrphanedCores()
            // Another VPN may now own this address. Our child has been reaped;
            // never turn that application's interface into an endless quit error.
            return ["interfaceStillPresent": wasTun && tunAddressExists()]
        case "start":
            guard child?.isRunning != true else { throw ServiceFailure.rejected("核心已在运行。") }
            guard let data = request["configuration"] as? [String: Any],
                  let files = request["files"] as? [String: String], files.count <= 1000,
                  let port = request["port"] as? Int, (1024...65535).contains(port),
                  let tun = request["tun"] as? Bool else { throw ServiceFailure.rejected("启动参数无效。") }
            try recoverOrphanedCores()
            if tun { try checkConflicts() }
            guard protectedFile(core) else { throw ServiceFailure.rejected("核心权限不安全，请重新安装服务。") }
            stop()
            try fm.createDirectory(at: work, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            do {
                var total = 0
                for (name, encoded) in files {
                    guard safeResource(name), let bytes = Data(base64Encoded: encoded) else { throw ServiceFailure.rejected("资源无效。") }
                    total += bytes.count; guard total <= 64 * 1024 * 1024 else { throw ServiceFailure.rejected("规则资源过大。") }
                    let target = work.appendingPathComponent(name)
                    try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
                    try bytes.write(to: target, options: .atomic); chmod(target.path, 0o600)
                }
                let cfg = try sanitized(data, tun: tun, port: port, socket: socketPath)
                let config = work.appendingPathComponent("config.json")
                try JSONSerialization.data(withJSONObject: cfg, options: [.withoutEscapingSlashes]).write(to: config); chmod(config.path, 0o600)
                let validator = Process(); validator.executableURL = URL(fileURLWithPath: core)
                validator.arguments = ["-t", "-d", work.path, "-f", config.path]
                validator.environment = ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "HOME": base.path, "SAFE_PATHS": work.path]
                validator.standardInput = FileHandle.nullDevice; validator.standardOutput = FileHandle.nullDevice; validator.standardError = FileHandle.nullDevice
                try validator.run()
                let checkDeadline = Date().addingTimeInterval(10)
                while validator.isRunning && Date() < checkDeadline { usleep(20_000) }
                if validator.isRunning { kill(validator.processIdentifier, SIGKILL); validator.waitUntilExit(); throw ServiceFailure.rejected("配置校验超时，未开启 TUN。") }
                guard validator.terminationStatus == 0 else { throw ServiceFailure.rejected("配置校验失败，未开启 TUN。") }
                let p = Process(); p.executableURL = URL(fileURLWithPath: core)
                p.arguments = ["-d", work.path, "-f", config.path]
                p.environment = ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "HOME": base.path, "SAFE_PATHS": work.path]
                p.standardInput = FileHandle.nullDevice; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
                try p.run(); child = p; clientPID = pid; mixedPort = port; tunEnabled = tun; lastBeat = Date()
                let deadline = Date().addingTimeInterval(12)
                var apiReady = false
                var controlFailure = "尚未就绪"
                while p.isRunning && Date() < deadline {
                    if fm.fileExists(atPath: socketPath) {
                        do { _ = try api("/version"); apiReady = true }
                        catch let error as WireError { controlFailure = String(describing: error) }
                        catch { controlFailure = "响应异常" }
                    }
                    if apiReady, !tun || tunAddressExists() {
                        if tun {
                            guard Self.ownsDNS(pid: p.processIdentifier) else { throw ServiceFailure.rejected("核心未监听本机 DNS 端口 53，未修改系统 DNS，已停止 TUN。") }
                            try systemDNS.activate()
                        }
                        lastBeat = Date(); return ["port": port, "tun": tun]
                    }
                    usleep(100_000)
                }
                if !p.isRunning { throw ServiceFailure.rejected("核心启动后退出（状态码 \(p.terminationStatus)），已清理路由。") }
                if !apiReady { throw ServiceFailure.rejected("核心控制接口未通过检查（\(controlFailure)），已停止核心。") }
                throw ServiceFailure.rejected("核心已响应，但未发现轻盈代理的 TUN 地址，已停止核心并清理路由。")
            } catch { stop(); throw error }
        case "snapshot":
            lastBeat = Date()
            let bytes = try api("/connections")
            let totals = try JSONSerialization.jsonObject(with: bytes) as? [String: Any] ?? [:]
            let proxies = try JSONSerialization.jsonObject(with: api("/proxies")) as? [String: Any] ?? [:]
            let configs = try JSONSerialization.jsonObject(with: api("/configs")) as? [String: Any] ?? [:]
            return ["uploadTotal": totals["uploadTotal"] ?? 0, "downloadTotal": totals["downloadTotal"] ?? 0, "proxies": proxies["proxies"] ?? [:], "tun": tunEnabled, "port": mixedPort, "mode": configs["mode"] ?? "rule"]
        case "select":
            guard let group = request["group"] as? String, let node = request["node"] as? String else { throw ServiceFailure.rejected("节点无效。") }
            let object = try JSONSerialization.jsonObject(with: api("/proxies")) as? [String: Any] ?? [:]
            let proxies = object["proxies"] as? [String: Any] ?? [:]
            guard let g = proxies[group] as? [String: Any], ["Selector", "URLTest", "Fallback"].contains(g["type"] as? String ?? ""), (g["all"] as? [String] ?? []).contains(node) else { throw ServiceFailure.rejected("无法选择该节点。") }
            _ = try api("/proxies/" + encode(group), method: "PUT", body: JSONSerialization.data(withJSONObject: ["name": node])); lastBeat = Date(); return [:]
        case "unfix":
            guard let group = request["group"] as? String else { throw ServiceFailure.rejected("分组无效。") }
            let object = try JSONSerialization.jsonObject(with: api("/proxies")) as? [String: Any] ?? [:]
            let proxies = object["proxies"] as? [String: Any] ?? [:]
            guard let g = proxies[group] as? [String: Any], ["URLTest", "Fallback"].contains(g["type"] as? String ?? "") else { throw ServiceFailure.rejected("分组无效。") }
            _ = try api("/proxies/" + encode(group), method: "DELETE"); return [:]
        case "mode":
            guard let mode = request["mode"] as? String, ["rule", "global", "direct"].contains(mode) else { throw ServiceFailure.rejected("模式无效。") }
            // LocalHTTP only allows GET/PUT. A dedicated endpoint below safely sends
            // the bounded PATCH request through the root-only core socket.
            _ = try LocalHTTP.request(socketPath: socketPath, expectedExecutable: core, path: "/configs", method: "PATCH", body: JSONSerialization.data(withJSONObject: ["mode": mode]))
            return [:]
        case "delay":
            guard let node = request["node"] as? String, node.count < 512 else { throw ServiceFailure.rejected("节点无效。") }
            let data = try api("/proxies/" + encode(node) + "/delay?timeout=3000&url=https%3A%2F%2Fwww.gstatic.com%2Fgenerate_204")
            return try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
        default: throw ServiceFailure.rejected("请求未获允许。")
        }
    }
    private static func ownsDNS(pid: pid_t) -> Bool {
        let p = Process(); let out = Pipe()
        p.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        p.arguments = ["-nP", "-a", "-p", String(pid), "-iUDP@127.0.0.1:53", "-Fp"]
        p.standardOutput = out; p.standardError = FileHandle.nullDevice
        do {
            try p.run(); let bytes = out.fileHandleForReading.readDataToEndOfFile(); p.waitUntilExit()
            return p.terminationStatus == 0 && String(decoding: bytes, as: UTF8.self).split(separator: "\n").contains("p\(pid)")
        } catch { return false }
    }
    private func encode(_ value: String) -> String {
        var allowed = CharacterSet.urlPathAllowed; allowed.remove(charactersIn: "/%?#")
        return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
    }
    private func checkConflicts() throws {
        guard !tunAddressExists() else { throw ServiceFailure.rejected("TUN 地址已被其他程序使用。") }
        let p = Process(); let out = Pipe()
        p.executableURL = URL(fileURLWithPath: "/bin/ps"); p.arguments = ["-axo", "comm"]
        p.standardOutput = out; p.standardError = FileHandle.nullDevice
        try p.run(); let bytes = out.fileHandleForReading.readDataToEndOfFile(); p.waitUntilExit()
        let names = String(decoding: bytes, as: UTF8.self)
        if names.contains("/Sparkle.app/Contents/Resources/sidecar/mihomo") { throw ServiceFailure.rejected("请先退出 Sparkle 及其虚拟网卡，再开启独立 TUN。") }
        let route = Process(); let pipe = Pipe()
        route.executableURL = URL(fileURLWithPath: "/sbin/route"); route.arguments = ["-n", "get", "1.1.1.1"]
        route.standardOutput = pipe; route.standardError = FileHandle.nullDevice
        try route.run(); let result = pipe.fileHandleForReading.readDataToEndOfFile(); route.waitUntilExit()
        guard route.terminationStatus == 0 else { throw ServiceFailure.rejected("无法确认当前路由，未开启 TUN。") }
        if String(decoding: result, as: UTF8.self).split(separator: "\n").contains(where: { $0.contains("interface:") && $0.contains("utun") }) { throw ServiceFailure.rejected("当前已有 VPN 或虚拟网卡接管路由，请先断开。") }
    }
}

// A daemon has no AppKit run loop to drain Foundation/Security temporaries.
// Use the same boundary in the memory regression and every production iteration.
func withServiceIteration(_ body: () throws -> Void) rethrows {
    try autoreleasepool(invoking: body)
}

@main struct LightProxyService {
    static func main() throws {
        #if SERVICE_MEMORY_TEST
        if CommandLine.arguments.contains("--memory-test") {
            try ServiceMemoryTests.run(authenticate: trustedClient, iteration: withServiceIteration)
            return
        }
        #endif
        if CommandLine.arguments.contains("--self-test") {
            let orphan = CoreIdentity(pid: 123, parent: 1, uid: 0, started: 1, microseconds: 2, executable: core)
            precondition(orphan.isOrphan)
            precondition(!CoreIdentity(pid: 123, parent: getpid(), uid: 0, started: 1, microseconds: 2, executable: core).isOrphan)
            precondition(!CoreIdentity(pid: 123, parent: 1, uid: getuid() == 0 ? 501 : getuid(), started: 1, microseconds: 2, executable: core).isOrphan)
            precondition(!CoreIdentity(pid: 123, parent: 1, uid: 0, started: 1, microseconds: 2, executable: "/Applications/Other.app/mihomo").isOrphan)
            precondition(orphan != CoreIdentity(pid: 123, parent: 1, uid: 0, started: 3, microseconds: 2, executable: core))
            precondition(CoreIdentity.read(getpid())?.pid == getpid())
            for ignoreTerm in [false, true] {
                let sleeper = Process()
                sleeper.executableURL = URL(fileURLWithPath: "/bin/sh")
                sleeper.arguments = ["-c", ignoreTerm ? "trap '' TERM; echo ready; exec /bin/sleep 30" : "echo ready; exec /bin/sleep 30"]
                let ready = Pipe(); sleeper.standardOutput = ready
                try sleeper.run()
                _ = ready.fileHandleForReading.availableData
                terminateCore(sleeper)
                precondition(!sleeper.isRunning && kill(sleeper.processIdentifier, 0) == -1)
                if ignoreTerm { precondition(sleeper.terminationStatus == SIGKILL) }
            }
            print("PASS: orphan ownership, PID reuse protection, graceful exit and forced core reaping")
            var own: SecCode?
            guard SecCodeCopySelf(SecCSFlags(rawValue: 0), &own) == errSecSuccess, let own else { throw WireError.untrustedPeer }
            var ownStatic: SecStaticCode?
            guard SecCodeCopyStaticCode(own, SecCSFlags(rawValue: 0), &ownStatic) == errSecSuccess, let ownStatic else { throw WireError.untrustedPeer }
            var ownInfo: CFDictionary?
            guard SecCodeCopySigningInformation(ownStatic, SecCSFlags(rawValue: kSecCSSigningInformation), &ownInfo) == errSecSuccess,
                  let info = ownInfo as? [String: Any], let unique = info[kSecCodeInfoUnique as String] as? Data else { throw WireError.untrustedPeer }
            let ownHash = unique.map { String(format: "%02x", $0) }.joined()
            precondition(trustedClient(getpid(), cdHash: ownHash))
            precondition(!trustedClient(getpid(), cdHash: String(repeating: "0", count: 40)))
            var pair: [Int32] = [0, 0]
            precondition(socketpair(AF_UNIX, SOCK_STREAM, 0, &pair) == 0)
            do {
                try ServiceWire.send(["configuration": ["mode": stat()]], fd: pair[0])
                preconditionFailure("Invalid JSON must be rejected before serialization")
            } catch WireError.invalidResponse { }
            let start = try ServiceWire.startRequest(configuration: ["mode": stat()], files: [:], tun: true, port: 12345, mode: "global")
            precondition((start["configuration"] as? [String: Any])?["mode"] as? String == "global")
            try ServiceWire.send(start, fd: pair[0])
            let decodedStart = try ServiceWire.read(fd: pair[1])
            precondition(decodedStart["tun"] as? Bool == true && decodedStart["port"] as? Int == 12345)
            try ServiceWire.send(["action": "status"], fd: pair[0])
            let message = try ServiceWire.read(fd: pair[1])
            precondition(message["action"] as? String == "status")
            close(pair[0]); close(pair[1])
            let source: [String: Any] = ["rules": ["MATCH,DIRECT"], "external-ui": "/tmp/unsafe", "mixed-port": 1]
            let cfg = try sanitized(source, tun: false, port: 12345, socket: "/root/test.sock")
            precondition(cfg["external-ui"] == nil && cfg["mixed-port"] as? Int == 12345)
            precondition(safeResource("./providers/a.yaml") && !safeResource("providers/../../etc/passwd"))
            let guarded = Supervisor()
            do {
                _ = try guarded.process(["action": "system-proxy", "enabled": true], pid: getpid())
                preconditionFailure("System proxy must require a managed running core")
            } catch ServiceFailure.rejected { }
            do {
                _ = try guarded.process(["action": "system-proxy", "enabled": "yes"], pid: getpid())
                preconditionFailure("Malformed proxy request accepted")
            } catch ServiceFailure.rejected { }

            do { _ = try sanitized(["rule-providers": ["bad": ["path": "/etc/passwd"]]], tun: true, port: 12345, socket: "x"); fatalError("unsafe path accepted") } catch { }
            let temporary = URL(fileURLWithPath: "/private/tmp").appendingPathComponent("lp-test-" + UUID().uuidString)
            try fm.createDirectory(at: temporary, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            defer { try? fm.removeItem(at: temporary) }
            let testConfig = try sanitized(["proxies": [], "rules": ["MATCH,DIRECT"]], tun: true, port: 12345, socket: temporary.appendingPathComponent("api.sock").path)
            let file = temporary.appendingPathComponent("config.json")
            try JSONSerialization.data(withJSONObject: testConfig, options: [.withoutEscapingSlashes]).write(to: file)
            let p = Process(); p.executableURL = URL(fileURLWithPath: fm.currentDirectoryPath).appendingPathComponent("Resources/mihomo")
            p.arguments = ["-t", "-d", temporary.path, "-f", file.path]
            p.standardOutput = FileHandle.standardOutput; p.standardError = FileHandle.standardError
            try p.run(); p.waitUntilExit()
            guard p.terminationStatus == 0 else { throw ServiceFailure.rejected("TUN config validation failed") }
            // Parse the SAME service configuration with the bundled core and
            // check the address it actually derives, without creating a TUN.
            var runtimeConfig = testConfig
            runtimeConfig["tun"] = ["enable": false]
            var testDNS = runtimeConfig["dns"] as! [String: Any]
            precondition(testDNS["proxy-server-nameserver"] as? [String] == ["https://dns.alidns.com/dns-query", "https://223.5.5.5/dns-query"])
            precondition(testDNS["listen"] as? String == "127.0.0.1:53")
            testDNS["listen"] = "127.0.0.1:0"
            runtimeConfig["dns"] = testDNS
            try JSONSerialization.data(withJSONObject: runtimeConfig, options: [.withoutEscapingSlashes]).write(to: file)
            let running = Process(); running.executableURL = p.executableURL
            running.arguments = ["-d", temporary.path, "-f", file.path]
            running.standardOutput = FileHandle.nullDevice; running.standardError = FileHandle.nullDevice
            try running.run()
            defer { if running.isRunning { running.terminate() }; running.waitUntilExit() }
            let apiSocket = temporary.appendingPathComponent("api.sock").path
            var verified = false
            for _ in 0..<30 {
                let curl = Process(); let output = Pipe()
                curl.executableURL = URL(fileURLWithPath: "/usr/bin/curl")
                curl.arguments = ["--silent", "--show-error", "--max-time", "1", "--unix-socket", apiSocket, "http://localhost/configs"]
                curl.standardOutput = output; curl.standardError = FileHandle.nullDevice
                try curl.run()
                let bytes = output.fileHandleForReading.readDataToEndOfFile(); curl.waitUntilExit()
                if let parsed = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any],
                   let tun = parsed["tun"] as? [String: Any],
                   let addresses = tun["inet4-address"] as? [String] {
                    precondition(addresses == [TunNetwork.interfacePrefix], "Core TUN address differs from readiness check")
                    verified = true; break
                }
                usleep(100_000)
            }
            precondition(verified, "Core configuration API did not respond")
            print("PASS: service confinement, request validation, and actual core-derived TUN address match"); return
        }
        guard getuid() == 0, protectedFile(base.path, directory: true), protectedFile(core), protectedFile(appExecutable),
              let manifest = NSDictionary(contentsOf: base.appendingPathComponent("installation.plist")),
              let owner = manifest["uid"] as? NSNumber else { exit(1) }
        let uid = owner.uint32Value
        guard let cdHash = manifest["appCDHash"] as? String,
              let expectedCore = manifest["coreSHA256"] as? String,
              let coreBytes = try? Data(contentsOf: URL(fileURLWithPath: core)),
              SHA256.hash(data: coreBytes).map({ String(format: "%02x", $0) }).joined() == expectedCore else { exit(1) }
        signal(SIGTERM) { _ in stopping = 1 }; signal(SIGINT) { _ in stopping = 1 }
        let fd = socket(AF_UNIX, SOCK_STREAM, 0); guard fd >= 0 else { exit(1) }; defer { close(fd); unlink(ServiceWire.socketPath) }
        // This root-owned pathname is protected by /var/run, unlike a user-writable /tmp directory.
        unlink(ServiceWire.socketPath)
        var addr = sockaddr_un(); addr.sun_family = sa_family_t(AF_UNIX); addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let name = Array(ServiceWire.socketPath.utf8CString)
        withUnsafeMutableBytes(of: &addr.sun_path) { dst in name.withUnsafeBytes { dst.copyBytes(from: $0) } }
        guard withUnsafePointer(to: &addr, { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }) == 0,
              chown(ServiceWire.socketPath, uid, 0) == 0, chmod(ServiceWire.socketPath, 0o600) == 0, listen(fd, 8) == 0 else { exit(1) }
        let supervisor = Supervisor()
        try recoverOrphanedCores()
        if supervisor.systemDNS.pending { try supervisor.systemDNS.restore() }
        defer { supervisor.stop() }
        while stopping == 0 {
            withServiceIteration {
                var pollfd = Darwin.pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
                if poll(&pollfd, 1, 250) > 0 {
                    let client = accept(fd, nil, nil)
                    if client >= 0 {
                        ServiceWire.configure(client)
                        var authenticated = false
                        defer { if authenticated { supervisor.lastBeat = Date() } }
                        do {
                            let identity = try ServiceWire.peer(client)
                            guard identity.0 == uid && identity.1 == appExecutable && protectedFile(appExecutable) else { throw WireError.untrustedPeer }
                            // Credential belongs to the connected process, not a user-supplied PID.
                            var pid: pid_t = 0; var length = socklen_t(MemoryLayout<pid_t>.size)
                            guard getsockopt(client, SOL_LOCAL, LOCAL_PEERPID, &pid, &length) == 0,
                                  trustedClient(pid, cdHash: cdHash) else { throw WireError.untrustedPeer }
                            authenticated = true
                            let request = try ServiceWire.read(fd: client)
                            let result = try supervisor.process(request, pid: pid)
                            try ServiceWire.send(["ok": true, "result": result], fd: client)
                        } catch ServiceFailure.rejected(let reason) { try? ServiceWire.send(["ok": false, "error": reason], fd: client) }
                        catch let error as SystemDNSManager.Failure { try? ServiceWire.send(["ok": false, "error": error.localizedDescription], fd: client) }
                        catch let error as SystemProxyManager.ProxyError { try? ServiceWire.send(["ok": false, "error": error.localizedDescription], fd: client) }
                        catch { try? ServiceWire.send(["ok": false, "error": "服务请求失败。"], fd: client) }
                        close(client)
                    }
                }
                if supervisor.child != nil && (Date().timeIntervalSince(supervisor.lastBeat) > 10 || kill(supervisor.clientPID, 0) != 0 || supervisor.child?.isRunning != true) { supervisor.stop() }
            }
        }
    }
}
