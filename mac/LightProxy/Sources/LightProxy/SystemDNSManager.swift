import Foundation
import SystemConfiguration

/// Root-service-only DNS lease. A write-ahead record allows watchdog/restart
/// cleanup; a different application's DNS is never overwritten on release.
final class SystemDNSManager {
    enum Failure: LocalizedError {
        case unavailable, write, recovery
        var errorDescription: String? {
            switch self {
            case .unavailable: return "无法读取当前网络 DNS，未修改 DNS。"
            case .write: return "无法应用 TUN DNS，已保留恢复记录。"
            case .recovery: return "无法恢复原 DNS，请检查网络 DNS 设置。"
            }
        }
    }
    private let recordURL: URL
    init(directory: URL) { recordURL = directory.appendingPathComponent("dns-recovery.plist") }
    var pending: Bool { FileManager.default.fileExists(atPath: recordURL.path) }
    private func preferences() throws -> SCPreferences {
        guard getuid() == 0, let p = SCPreferencesCreate(nil, "LightProxyDNS" as CFString, nil) else { throw Failure.unavailable }
        return p
    }
    private func dns(_ p: SCPreferences, id: String) throws -> SCNetworkProtocol {
        guard let service = SCNetworkServiceCopy(p, id as CFString),
              let proto = SCNetworkServiceCopyProtocol(service, kSCNetworkProtocolTypeDNS) else { throw Failure.unavailable }
        return proto
    }
    func activate() throws {
        if pending { try restore() }
        guard let store = SCDynamicStoreCreate(nil, "LightProxyDNS" as CFString, nil, nil),
              let global = SCDynamicStoreCopyValue(store, "State:/Network/Global/IPv4" as CFString) as? [String: Any],
              let id = global["PrimaryService"] as? String else { throw Failure.unavailable }
        let p = try preferences()
        guard SCPreferencesLock(p, true) else { throw Failure.write }
        defer { SCPreferencesUnlock(p) }
        SCPreferencesSynchronize(p)
        let proto = try dns(p, id: id)
        let previous = SCNetworkProtocolGetConfiguration(proto) as? [String: Any] ?? [:]
        var applied = previous; applied["ServerAddresses"] = ["127.0.0.1"]
        let record: [String: Any] = ["service": id, "previous": previous, "applied": applied]
        try PropertyListSerialization.data(fromPropertyList: record, format: .binary, options: 0).write(to: recordURL, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: recordURL.path)
        guard SCNetworkProtocolSetConfiguration(proto, applied as CFDictionary), SCPreferencesCommitChanges(p), SCPreferencesApplyChanges(p) else { throw Failure.write }
    }
    func restore() throws {
        guard pending else { return }
        let data = try Data(contentsOf: recordURL)
        guard let record = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
              let id = record["service"] as? String, let previous = record["previous"] as? [String: Any],
              let applied = record["applied"] as? [String: Any] else { throw Failure.recovery }
        let p = try preferences()
        guard SCPreferencesLock(p, true) else { throw Failure.recovery }
        defer { SCPreferencesUnlock(p) }
        SCPreferencesSynchronize(p)
        let proto = try dns(p, id: id)
        let current = SCNetworkProtocolGetConfiguration(proto) as? [String: Any] ?? [:]
        if let result = Self.restoration(current: current, previous: previous, applied: applied) {
            guard SCNetworkProtocolSetConfiguration(proto, result as CFDictionary), SCPreferencesCommitChanges(p), SCPreferencesApplyChanges(p) else { throw Failure.recovery }
        }
        try FileManager.default.removeItem(at: recordURL)
    }
    static func restoration(current: [String: Any], previous: [String: Any], applied: [String: Any]) -> [String: Any]? {
        guard current["ServerAddresses"] as? [String] == applied["ServerAddresses"] as? [String] else { return nil }
        var restored = current
        restored["ServerAddresses"] = previous["ServerAddresses"]
        return restored
    }
}
