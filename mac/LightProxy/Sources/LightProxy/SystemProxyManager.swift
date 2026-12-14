import Foundation
import SystemConfiguration
import Security

/// Manages one explicitly enabled system proxy. It does not change settings at
/// initialization. A private recovery record is written *before* any commit.
final class SystemProxyManager {
    enum ProxyError: LocalizedError {
        case invalidPort, noDefaultService, configurationUnavailable, complexConfiguration
        case pendingRecovery, noRecovery, changedElsewhere, persistenceFailure
        case lockFailure, writeFailure, recoveryRequired, corruptRecovery

        var errorDescription: String? {
            switch self {
            case .invalidPort: return "代理端口无效。"
            case .noDefaultService: return "无法确定当前默认网络服务，未修改系统代理。"
            case .configurationUnavailable: return "无法读取完整的系统代理设置，未修改系统代理。"
            case .complexConfiguration: return "当前存在认证代理或其他复杂代理设置，未修改系统代理。"
            case .pendingRecovery: return "存在待恢复的代理设置，请先恢复。"
            case .noRecovery: return "没有可恢复的代理设置。"
            case .changedElsewhere: return "系统代理已被其他程序或用户修改，为避免覆盖，未自动恢复。"
            case .persistenceFailure: return "无法安全保存原有代理设置，未修改系统代理。"
            case .lockFailure: return "无法锁定系统网络设置，可能需要管理员权限。"
            case .writeFailure: return "无法修改系统代理，可能需要管理员权限。"
            case .recoveryRequired: return "系统代理操作未完全完成，已保留恢复记录；请重试恢复或检查系统网络设置。"
            case .corruptRecovery: return "系统代理恢复记录不可读取，未修改系统代理。"
            }
        }
    }

    private struct Record {
        let serviceID: String
        let previous: [String: Any]
        let applied: [String: Any]
    }

    private static var authorization: AuthorizationRef?
    private let recoveryDirectory: URL
    private var recoveryURL: URL { recoveryDirectory.appendingPathComponent("system-proxy-recovery.plist") }

    init(recoveryDirectory: URL? = nil) {
        self.recoveryDirectory = recoveryDirectory ?? FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/LightProxy/ProxyRecovery", isDirectory: true)
    }

    var hasPendingRestore: Bool { FileManager.default.fileExists(atPath: recoveryURL.path) }

    /// Enables local HTTP and HTTPS proxy only after an explicit caller action.
    /// This method never prints or logs the saved settings.
    func activate(port: Int) throws {
        guard (1...65535).contains(port) else { throw ProxyError.invalidPort }
        guard !hasPendingRestore else { throw ProxyError.pendingRecovery }
        let id = try Self.defaultServiceID()
        let preferences = try Self.preferences()
        guard SCPreferencesLock(preferences, true) else { throw ProxyError.lockFailure }
        defer { SCPreferencesUnlock(preferences) }
        // Another app instance may have created the record while we waited.
        guard !hasPendingRestore else { throw ProxyError.pendingRecovery }
        SCPreferencesSynchronize(preferences)
        let networkProtocol = try Self.proxyProtocol(preferences, id: id)
        let previous = try Self.configuration(networkProtocol)
        try Self.validate(previous)

        var applied = previous
        applied["HTTPEnable"] = 1
        applied["HTTPProxy"] = "127.0.0.1"
        applied["HTTPPort"] = port
        applied["HTTPSEnable"] = 1
        applied["HTTPSProxy"] = "127.0.0.1"
        applied["HTTPSPort"] = port
        applied["ProxyAutoConfigEnable"] = 0
        applied["ProxyAutoDiscoveryEnable"] = 0
        let record = Record(serviceID: id, previous: previous, applied: applied)
        try save(record)

        guard SCNetworkProtocolSetConfiguration(networkProtocol, applied as CFDictionary) else {
            // No commit was attempted, but leave the recovery record if it
            // cannot be removed. A later restore checks the live dictionary.
            try? removeRecord()
            throw ProxyError.writeFailure
        }
        guard SCPreferencesCommitChanges(preferences) else {
            // Commit failure does not reliably prove that nothing changed.
            // Preserve the recovery record and never assume a rollback.
            throw ProxyError.recoveryRequired
        }
        guard SCPreferencesApplyChanges(preferences) else {
            // On apply failure, try to return the committed preference to its
            // exact previous dictionary while still holding the lock.
            if SCNetworkProtocolSetConfiguration(networkProtocol, previous as CFDictionary),
               SCPreferencesCommitChanges(preferences), SCPreferencesApplyChanges(preferences) {
                try? removeRecord()
                throw ProxyError.writeFailure
            }
            throw ProxyError.recoveryRequired
        }
    }

    /// Restores only settings we still own. A different proxy is a completed
    /// handoff, never a reason to block stopping our own core or quitting.
    @discardableResult func restore() throws -> Bool {
        let record = try load()
        let preferences = try Self.preferences()
        guard SCPreferencesLock(preferences, true) else { throw ProxyError.lockFailure }
        defer { SCPreferencesUnlock(preferences) }
        SCPreferencesSynchronize(preferences)
        let networkProtocol = try Self.proxyProtocol(preferences, id: record.serviceID)
        let current = try Self.configuration(networkProtocol)
        guard let restored = Self.restoration(current: current, previous: record.previous, applied: record.applied) else {
            try removeRecord()
            return false
        }
        guard SCNetworkProtocolSetConfiguration(networkProtocol, restored as CFDictionary),
              SCPreferencesCommitChanges(preferences), SCPreferencesApplyChanges(preferences) else {
            throw ProxyError.recoveryRequired
        }
        try removeRecord()
        return true
    }

    static func restoration(current: [String: Any], previous: [String: Any], applied: [String: Any]) -> [String: Any]? {
        if equal(current, applied) { return previous }
        var result = current
        var ownedEndpoints = 0
        func same(_ key: String) -> Bool {
            NSDictionary(dictionary: [key: current[key] ?? NSNull()]).isEqual(to: [key: applied[key] ?? NSNull()])
        }
        func restoreKeys(_ keys: [String]) {
            for key in keys { result[key] = previous[key] }
        }
        for prefix in ["HTTP", "HTTPS"] {
            let keys = [prefix + "Enable", prefix + "Proxy", prefix + "Port"]
            if (current[keys[0]] as? NSNumber)?.intValue == 1 && keys.allSatisfy(same) {
                ownedEndpoints += 1; restoreKeys(keys)
            }
        }
        guard ownedEndpoints > 0 else { return nil }
        // Preserve changes to unrelated fields and complete PAC settings made
        // by another application, while removing our own loopback endpoints.
        let pac = ["ProxyAutoConfigEnable", "ProxyAutoConfigURLString"]
        if ownedEndpoints == 2 && pac.allSatisfy(same) { restoreKeys(pac) }
        if ownedEndpoints == 2 && same("ProxyAutoDiscoveryEnable") { restoreKeys(["ProxyAutoDiscoveryEnable"]) }
        return result
    }

    private static func defaultServiceID() throws -> String {
        guard let store = SCDynamicStoreCreate(nil, "LightProxy" as CFString, nil, nil),
              let value = SCDynamicStoreCopyValue(store, "State:/Network/Global/IPv4" as CFString),
              let dictionary = value as? [String: Any],
              let id = dictionary["PrimaryService"] as? String, !id.isEmpty else {
            throw ProxyError.noDefaultService
        }
        return id
    }

    private static func preferences() throws -> SCPreferences {
        if getuid() == 0 {
            guard let preferences = SCPreferencesCreate(nil, "LightProxyService" as CFString, nil) else { throw ProxyError.configurationUnavailable }
            return preferences
        }
        if Self.authorization == nil {
            var reference: AuthorizationRef?
            guard AuthorizationCreate(nil, nil, [.interactionAllowed], &reference) == errAuthorizationSuccess else { throw ProxyError.configurationUnavailable }
            Self.authorization = reference
        }
        guard let authorization = Self.authorization else { throw ProxyError.configurationUnavailable }
        let allowed = "system.preferences".withCString { generalName -> Bool in
            "system.preferences.network".withCString { networkName -> Bool in
                var items = [AuthorizationItem(name: generalName, valueLength: 0, value: nil, flags: 0),
                             AuthorizationItem(name: networkName, valueLength: 0, value: nil, flags: 0)]
                return items.withUnsafeMutableBufferPointer { buffer in
                    var rights = AuthorizationRights(count: UInt32(buffer.count), items: buffer.baseAddress)
                    return AuthorizationCopyRights(authorization, &rights, nil,
                        [.interactionAllowed, .extendRights, .preAuthorize], nil) == errAuthorizationSuccess
                }
            }
        }
        guard allowed,
              let preferences = SCPreferencesCreateWithAuthorization(nil, "LightProxy" as CFString, nil, authorization) else {
            throw ProxyError.lockFailure
        }
        return preferences
    }

    private static func proxyProtocol(_ preferences: SCPreferences, id: String) throws -> SCNetworkProtocol {
        guard let services = SCNetworkServiceCopyAll(preferences) as? [SCNetworkService],
              let service = services.first(where: { candidate in
                  guard let serviceID = SCNetworkServiceGetServiceID(candidate) else { return false }
                  return (serviceID as String) == id
              }),
              SCNetworkServiceGetEnabled(service),
              let interface = SCNetworkServiceGetInterface(service),
              SCNetworkInterfaceGetBSDName(interface) != nil,
              let networkProtocol = SCNetworkServiceCopyProtocol(service, kSCNetworkProtocolTypeProxies),
              SCNetworkProtocolGetEnabled(networkProtocol) else {
            throw ProxyError.configurationUnavailable
        }
        return networkProtocol
    }

    private static func configuration(_ networkProtocol: SCNetworkProtocol) throws -> [String: Any] {
        guard let configuration = SCNetworkProtocolGetConfiguration(networkProtocol) as? [String: Any] else {
            throw ProxyError.configurationUnavailable
        }
        return configuration
    }

    static func validate(_ config: [String: Any]) throws {
        let allowedEnabled = Set(["HTTPEnable", "HTTPSEnable", "ProxyAutoConfigEnable", "ProxyAutoDiscoveryEnable"])
        for (key, value) in config {
            let lower = key.lowercased()
            if lower.contains("password") || lower.contains("username") {
                // Never attempt to recreate credentials hidden in Keychain.
                if let string = value as? String, !string.isEmpty { throw ProxyError.complexConfiguration }
                if !(value is String) { throw ProxyError.complexConfiguration }
            }
            if lower.contains("auth"), (value as? NSNumber)?.intValue != 0 {
                throw ProxyError.complexConfiguration
            }
            if key.hasSuffix("Enable"), !allowedEnabled.contains(key),
               (value as? NSNumber)?.intValue != 0 {
                throw ProxyError.complexConfiguration
            }
        }
    }

    private static func equal(_ left: [String: Any], _ right: [String: Any]) -> Bool {
        NSDictionary(dictionary: left).isEqual(to: right)
    }

    private func save(_ record: Record) throws {
        let fileManager = FileManager.default
        do {
            try fileManager.createDirectory(at: recoveryDirectory, withIntermediateDirectories: true,
                                            attributes: [.posixPermissions: 0o700])
            // Do not place a sensitive record in a directory writable/readable
            // by other local users, including when it already existed.
            try fileManager.setAttributes([.posixPermissions: 0o700], ofItemAtPath: recoveryDirectory.path)
            let data = try PropertyListSerialization.data(fromPropertyList: [
                "version": 1, "serviceID": record.serviceID,
                "previous": record.previous, "applied": record.applied
            ], format: .binary, options: 0)
            try data.write(to: recoveryURL, options: .atomic)
            try fileManager.setAttributes([.posixPermissions: 0o600], ofItemAtPath: recoveryURL.path)
        } catch {
            try? fileManager.removeItem(at: recoveryURL)
            throw ProxyError.persistenceFailure
        }
    }

    private func load() throws -> Record {
        guard hasPendingRestore else { throw ProxyError.noRecovery }
        do {
            let data = try Data(contentsOf: recoveryURL)
            guard let dictionary = try PropertyListSerialization.propertyList(from: data, options: [], format: nil) as? [String: Any],
                  let version = dictionary["version"] as? Int, version == 1,
                  let id = dictionary["serviceID"] as? String, !id.isEmpty,
                  let previous = dictionary["previous"] as? [String: Any],
                  let applied = dictionary["applied"] as? [String: Any] else {
                throw ProxyError.corruptRecovery
            }
            return Record(serviceID: id, previous: previous, applied: applied)
        } catch { throw ProxyError.corruptRecovery }
    }

    private func removeRecord() throws {
        do { try FileManager.default.removeItem(at: recoveryURL) }
        catch { throw ProxyError.recoveryRequired }
    }
}
