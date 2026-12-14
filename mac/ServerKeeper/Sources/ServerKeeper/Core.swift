import Foundation
import Security

struct ServerProfile: Codable, Identifiable, Equatable, Sendable {
    enum Auth: String, Codable, CaseIterable, Sendable { case key = "私钥 / SSH Agent", password = "密码" }
    var id = UUID()
    var name = ""
    var host = ""
    var port = 22
    var username = "root"
    var auth: Auth = .key
    var keyPath = ""
    var units = ["nginx", "ssh"]
    var title: String { name.isEmpty ? host : name }
    func validate(checkKeyFile: Bool = true) throws {
        let hosts = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-:_")
        let users = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
        guard !host.isEmpty, host.count <= 253, !host.hasPrefix("-"), host.unicodeScalars.allSatisfy(hosts.contains),
              !username.isEmpty, username.count <= 128, !username.hasPrefix("-"), username.unicodeScalars.allSatisfy(users.contains), (1...65535).contains(port) else { throw ToolError.message("请填写有效的主机、端口和用户名；主机不含 ssh://。") }
        guard units.count <= 12, units.allSatisfy(Self.validUnit) else { throw ToolError.message("服务名只允许字母、数字、点、下划线、@、冒号和短横线，不能以短横线开头，最多12项。") }
        if checkKeyFile, auth == .key, !keyPath.isEmpty, !FileManager.default.fileExists(atPath: NSString(string: keyPath).expandingTildeInPath) { throw ToolError.message("找不到私钥文件。") }
    }
    func needsNewIdentity(comparedTo old: ServerProfile) -> Bool { old.host != host || old.port != port || old.username != username || old.auth != auth || old.keyPath != keyPath }
    static func validUnit(_ value: String) -> Bool {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._@:-")
        return !value.isEmpty && value.count <= 128 && !value.hasPrefix("-") && value.unicodeScalars.allSatisfy(allowed.contains)
    }
}
enum KeeperPaths {
    static var support: URL { FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("ServerKeeper") }
    static func prepare(_ directory: URL = support) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: directory.path)
    }
    static func quote(_ value: String) -> String { "'" + value.replacingOccurrences(of: "'", with: "'\\''") + "'" }
}
enum KeeperSecrets {
    static let service = "cn.aihhhh.serverkeeper.credentials"
    static func validRequestID(_ value: String) -> Bool { value.hasPrefix("askpass-") && UUID(uuidString: String(value.dropFirst(8))) != nil }
    static func read(_ id: String) -> String? {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: id, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    static func save(_ value: String, id: String) throws {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: id]
        if value.isEmpty { let status = SecItemDelete(query as CFDictionary); guard status == errSecSuccess || status == errSecItemNotFound else { throw ToolError.message("无法移除钥匙串凭据：\(status)") }; return }
        let update = [kSecValueData as String: Data(value.utf8)]
        var status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound { var item = query; item.merge(update) { _, new in new }; item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly; status = SecItemAdd(item as CFDictionary, nil) }
        guard status == errSecSuccess else { throw ToolError.message("无法保存钥匙串凭据：\(status)") }
    }
}
struct ServiceState: Identifiable, Sendable {
    var unit: String
    var active: String
    var sub: String
    var load: String
    var id: String { unit }
    var healthy: Bool { active == "active" }
}
struct ServerSnapshot: Sendable {
    var hostname: String
    var kernel: String
    var cpuPercent: Double?
    var memoryTotalKB: Double
    var memoryAvailableKB: Double
    var diskTotalKB: Double
    var diskUsedKB: Double
    var load: String
    var uptime: Double
    var services: [ServiceState]
    var capturedAt = Date()
    var memoryPercent: Double { (1 - memoryAvailableKB / memoryTotalKB) * 100 }
    var diskPercent: Double { diskUsedKB / diskTotalKB * 100 }
    var uptimeText: String { let d = Int(min(uptime, 3_153_600_000)); return "\(d / 86400) 天 \(d / 3600 % 24) 小时" }
}
enum MetricScript {
    static func build(units: [String]) throws -> String {
        guard units.count <= 12, units.allSatisfy(ServerProfile.validUnit) else { throw ToolError.message("无效的服务名。") }
        let services = units.map { unit in
            """
            printf 'SERVICE\\t%s\\n' \(KeeperPaths.quote(unit))
            if command -v systemctl >/dev/null 2>&1; then
              systemctl show --no-pager -p ActiveState -p SubState -p LoadState -- \(KeeperPaths.quote(unit)) 2>/dev/null || printf 'ActiveState=unknown\\nSubState=unknown\\nLoadState=unknown\\n'
            else
              printf 'ActiveState=unsupported\\nSubState=unsupported\\nLoadState=unsupported\\n'
            fi
            """
        }.joined(separator: "\n")
        return """
        LC_ALL=C; export LC_ALL
        [ -r /proc/stat ] && [ -r /proc/meminfo ] || { printf '需要可读取 /proc 的 Linux 服务器。\\n' >&2; exit 2; }
        printf 'SERVERKEEPER_V1\\n'
        printf 'hostname='; uname -n
        printf 'kernel='; uname -r
        awk '/^cpu / { total=0; for(i=2;i<=9;i++) total+=$i; printf "cpu_a_total=%.0f\\ncpu_a_idle=%.0f\\n",total,$5+$6; exit }' /proc/stat
        sleep 1
        awk '/^cpu / { total=0; for(i=2;i<=9;i++) total+=$i; printf "cpu_b_total=%.0f\\ncpu_b_idle=%.0f\\n",total,$5+$6; exit }' /proc/stat
        awk '/^MemTotal:/ {total=$2} /^MemAvailable:/ {available=$2; found=1} /^MemFree:/ {free=$2} /^Buffers:/ {buffers=$2} /^Cached:/ {cached=$2} END { if(!found) available=free+buffers+cached; printf "mem_total=%.0f\\nmem_available=%.0f\\n",total,available }' /proc/meminfo
        df -Pk / | awk 'NR==2 { printf "disk_total=%s\\ndisk_used=%s\\n",$2,$3 }'
        awk '{printf "uptime=%s\\n",$1}' /proc/uptime
        awk '{printf "load=%s %s %s\\n",$1,$2,$3}' /proc/loadavg
        \(services)
        printf 'END_SERVERKEEPER_V1\\n'
        """
    }
    static func logs(unit: String) throws -> String {
        guard ServerProfile.validUnit(unit) else { throw ToolError.message("无效的服务名。") }
        return "LC_ALL=C; export LC_ALL; command -v journalctl >/dev/null 2>&1 || { printf '此服务器不支持 journalctl。\\n'; exit 2; }; journalctl --no-pager --lines=100 --output=short-iso --unit=" + KeeperPaths.quote(unit)
    }
    static func parse(_ text: String) throws -> ServerSnapshot {
        guard let start = text.range(of: "SERVERKEEPER_V1\n"), let end = text.range(of: "END_SERVERKEEPER_V1", range: start.upperBound..<text.endIndex) else { throw ToolError.message("指标返回不完整，或目标不是受支持的 Linux 服务器。") }
        var fields: [String: String] = [:], services: [ServiceState] = []
        var currentUnit: String?, current: [String: String] = [:]
        func appendService() {
            if let unit = currentUnit { services.append(ServiceState(unit: unit, active: current["ActiveState"] ?? "unknown", sub: current["SubState"] ?? "unknown", load: current["LoadState"] ?? "unknown")) }
        }
        for raw in text[start.upperBound..<end.lowerBound].split(separator: "\n") {
            let line = String(raw)
            if line.hasPrefix("SERVICE\t") { appendService(); currentUnit = String(line.dropFirst(8)); current = [:] }
            else if let equal = line.firstIndex(of: "=") {
                let key = String(line[..<equal]), value = String(line[line.index(after: equal)...])
                if currentUnit == nil { fields[key] = value } else { current[key] = value }
            }
        }
        appendService()
        func number(_ key: String) throws -> Double {
            guard let raw = fields[key], let value = Double(raw), value.isFinite, value >= 0 else { throw ToolError.message("无法识别指标：\(key)") }
            return value
        }
        let a = try number("cpu_a_total"), b = try number("cpu_b_total"), ai = try number("cpu_a_idle"), bi = try number("cpu_b_idle")
        let memory = try number("mem_total"), available = try number("mem_available"), disk = try number("disk_total"), used = try number("disk_used")
        let uptime = try number("uptime")
        guard memory > 0, available <= memory, disk > 0, used <= disk, bi >= ai else { throw ToolError.message("指标值超出有效范围。") }
        let delta = b - a, idle = bi - ai
        let cpu: Double? = delta > 0 && idle <= delta ? max(0, min(100, (1 - idle / delta) * 100)) : nil
        return ServerSnapshot(hostname: fields["hostname"] ?? "未知", kernel: fields["kernel"] ?? "未知", cpuPercent: cpu, memoryTotalKB: memory, memoryAvailableKB: available, diskTotalKB: disk, diskUsedKB: used, load: fields["load"] ?? "未知", uptime: uptime, services: services)
    }
}
