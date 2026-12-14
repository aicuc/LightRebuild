import Foundation

/// Only controlled status messages. Never record subscription URLs, configs,
/// node credentials, controller tokens or raw network/child-process output.
@MainActor enum DiagnosticLog {
    static let url = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/LightProxy/events.jsonl")
    static func write(_ event: String, message: String = "") {
        let entry: [String: String] = ["time": ISO8601DateFormatter().string(from: Date()), "event": event, "message": message]
        guard let data = try? JSONSerialization.data(withJSONObject: entry, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) else { return }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let old = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
            let lines = old.split(separator: "\n").suffix(99).map(String.init) + [line]
            try Data((lines.joined(separator: "\n") + "\n").utf8).write(to: url, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        } catch { }
    }
}
