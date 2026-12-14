import Foundation

/// Uses the installed, authenticated service for routine changes; standalone
/// mode retains macOS authorization until the service is installed.
final class ProxySystemControl {
    private let local = SystemProxyManager()
    private let serviceEnabled: () -> Bool
    private var remoteActive = false
    init(serviceEnabled: @escaping () -> Bool) { self.serviceEnabled = serviceEnabled }
    var hasPendingRestore: Bool { remoteActive || local.hasPendingRestore }
    func activate(port: Int) throws {
        if serviceEnabled() {
            let response = try ServiceWire.call(["action": "system-proxy", "enabled": true])
            guard response["ok"] as? Bool == true else { throw EngineError.unavailable(response["error"] as? String ?? "后台服务无法设置系统代理。") }
            remoteActive = true
        } else { try local.activate(port: port) }
    }
    @discardableResult func restore() throws -> Bool {
        var restored = true
        if remoteActive {
            let response = try ServiceWire.call(["action": "system-proxy", "enabled": false])
            guard response["ok"] as? Bool == true else { throw EngineError.unavailable(response["error"] as? String ?? "后台服务无法恢复系统代理。") }
            restored = (response["result"] as? [String: Any])?["restored"] as? Bool ?? true
            remoteActive = false
        }
        if local.hasPendingRestore { restored = try local.restore() && restored }
        return restored
    }
}
