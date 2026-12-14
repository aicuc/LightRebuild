import Foundation
import Security

struct Server: Identifiable, Codable, Hashable {
    var id = UUID()
    var name = ""
    var host = ""
    var port = 22
    var username = NSUserName()
    var auth: Auth = .password
    var keyPath = ""
    var initialPath = ""
    enum Auth: String, Codable, CaseIterable { case password, key }
    var title: String { name.isEmpty ? host : name }
    func validate() throws {
        guard !host.isEmpty, !host.hasPrefix("-"), host.unicodeScalars.allSatisfy({ CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-:_").contains($0) }), (1...65535).contains(port), !username.isEmpty, !username.hasPrefix("-"), username.unicodeScalars.allSatisfy({ CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-").contains($0) }) else { throw AppError.message("请填写有效的主机地址、用户名和端口。主机地址不包含 ssh://。") }
        if auth == .key && !keyPath.isEmpty && !FileManager.default.fileExists(atPath: NSString(string: keyPath).expandingTildeInPath) { throw AppError.message("找不到指定的私钥文件。") }
    }
}
struct FileEntry: Identifiable, Hashable {
    var path: String
    var name: String
    var directory: Bool
    var symlink: Bool = false
    var size: Int64
    var modified: Date
    var id: String { path }
    var sizeLabel: String { directory ? "—" : ByteCountFormatter.string(fromByteCount: size, countStyle: .file) }
    static func sorted(_ files: [Self]) -> [Self] { files.sorted { if $0.directory != $1.directory { return $0.directory }; return $0.name.localizedStandardCompare($1.name) == .orderedAscending } }
}
struct Transfer: Identifiable {
    let id = UUID()
    var name: String
    var direction: String
    var destination: String
    var state = "等待中"
    var finished = false
    var failed = false
}
enum AppError: LocalizedError {
    case message(String)
    var errorDescription: String? { switch self { case .message(let text): return text } }
}
enum Paths {
    static let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("HarborSSH")
    static func prepare() throws { try FileManager.default.createDirectory(at: support, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700]) }
    static func shell(_ value: String) -> String { "'" + value.replacingOccurrences(of: "'", with: "'\\''") + "'" }
    static func sftp(_ value: String) throws -> String {
        guard !value.contains("\n"), !value.contains("\r"), !value.contains("\0") else { throw AppError.message("SFTP 传输暂不支持文件名中的换行或空字符。") }
        // Quoting makes OpenSSH escape glob characters; only quote/backslash need escaping here.
        var output = ""
        for c in value {
            if "\\\"".contains(c) { output.append("\\") }
            output.append(c)
        }
        return "\"" + output + "\""
    }
    static func join(_ parent: String, _ name: String) -> String { (parent == "/" ? "" : parent) + "/" + name }
    static func parent(_ path: String) -> String { let p = (path as NSString).deletingLastPathComponent; return p.isEmpty ? "/" : p }
}
enum Secrets {
    static let service = "com.harbor.ssh.credentials"
    static func read(_ id: String) -> String? {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: id, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    static func save(_ password: String, id: String) throws {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: id]
        if password.isEmpty { SecItemDelete(query as CFDictionary); return }
        let update = [kSecValueData as String: Data(password.utf8)]
        var status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound { var item = query; item.merge(update) { _, new in new }; item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlocked; status = SecItemAdd(item as CFDictionary, nil) }
        guard status == errSecSuccess else { throw AppError.message("无法保存到钥匙串：\(status)") }
    }
}
