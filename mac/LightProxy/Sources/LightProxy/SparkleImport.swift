import Foundation

/// Subscription metadata read locally from Sparkle. URLs may contain credentials:
/// keep them in memory, and do not log or display them.
struct SparkleProfile: Identifiable {
    let id: String
    let name: String
    let subscriptionURL: URL?
    let cachedConfigurationURL: URL?
    let isCurrent: Bool
}

enum SparkleImportError: LocalizedError {
    case metadataTooLarge
    case unsupportedEncoding
    case unsupportedFormat

    var errorDescription: String? {
        switch self {
        case .metadataTooLarge: return "Sparkle 订阅配置文件过大，无法读取。"
        case .unsupportedEncoding: return "Sparkle 订阅配置不是 UTF-8 格式。"
        case .unsupportedFormat: return "Sparkle 订阅配置格式暂不支持。"
        }
    }
}

/// Read-only import: no file access occurs until `availableProfiles` is called.
/// The importer supports Sparkle's simple profile.yaml mapping/list format. It
/// intentionally rejects complex YAML rather than guessing at subscription data.
enum SparkleImporter {
    static func availableProfiles(
        sparkleDirectory: URL = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/sparkle", isDirectory: true)
    ) throws -> [SparkleProfile] {
        let metadata = sparkleDirectory.appendingPathComponent("profile.yaml")
        guard FileManager.default.fileExists(atPath: metadata.path) else { return [] }
        let attributes = try FileManager.default.attributesOfItem(atPath: metadata.path)
        guard let size = attributes[.size] as? NSNumber, size.intValue <= 1_048_576 else {
            throw SparkleImportError.metadataTooLarge
        }
        let bytes = try Data(contentsOf: metadata)
        guard let source = String(data: bytes, encoding: .utf8) else {
            throw SparkleImportError.unsupportedEncoding
        }
        let parsed = try parseMetadata(source)
        let profilesDirectory = sparkleDirectory.appendingPathComponent("profiles", isDirectory: true)
            .standardizedFileURL.resolvingSymlinksInPath()
        return parsed.items.compactMap { item in
            guard let id = item["id"], !id.isEmpty,
                  id.unicodeScalars.allSatisfy({ CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-").contains($0) })
            else { return nil }
            let name = item["name"].flatMap { $0.isEmpty ? nil : $0 } ?? "未命名订阅"
            let subscriptionURL: URL?
            if let raw = item["url"], let url = URL(string: raw),
               let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
               url.host != nil {
                subscriptionURL = url
            } else {
                subscriptionURL = nil
            }
            let candidate = profilesDirectory.appendingPathComponent(id + ".yaml")
                .standardizedFileURL.resolvingSymlinksInPath()
            let isInsideProfiles = candidate.path.hasPrefix(profilesDirectory.path + "/")
            var isDirectory: ObjCBool = false
            let cachedURL = isInsideProfiles && FileManager.default.fileExists(atPath: candidate.path, isDirectory: &isDirectory) && !isDirectory.boolValue ? candidate : nil
            return SparkleProfile(id: id, name: name, subscriptionURL: subscriptionURL,
                                  cachedConfigurationURL: cachedURL, isCurrent: id == parsed.current)
        }
    }

    private struct Metadata {
        var current: String?
        var items: [[String: String]] = []
    }

    private static func parseMetadata(_ source: String) throws -> Metadata {
        var result = Metadata()
        var inItems = false
        var sawItems = false
        var listIndent: Int?
        var item: [String: String]?

        func appendItem() {
            if let item { result.items.append(item) }
            item = nil
        }

        for rawLine in source.components(separatedBy: .newlines) {
            if rawLine.contains("\t") { throw SparkleImportError.unsupportedFormat }
            let indent = rawLine.prefix { $0 == " " }.count
            var content = String(rawLine.dropFirst(indent))
            if content.isEmpty || content.hasPrefix("#") { continue }
            if indent == 0 {
                appendItem()
                inItems = false
                listIndent = nil
                guard let separator = content.firstIndex(of: ":") else { throw SparkleImportError.unsupportedFormat }
                let key = String(content[..<separator])
                let value = String(content[content.index(after: separator)...])
                if key == "items" {
                    guard value.trimmingCharacters(in: .whitespaces).isEmpty else { throw SparkleImportError.unsupportedFormat }
                    inItems = true
                    sawItems = true
                } else if key == "current" {
                    result.current = try scalar(value)
                }
                continue
            }
            guard inItems else { continue }
            if content == "-" || content.hasPrefix("- ") {
                if let existing = listIndent, indent > existing { continue }
                if let existing = listIndent, indent != existing { throw SparkleImportError.unsupportedFormat }
                appendItem()
                listIndent = indent
                item = [:]
                content = content == "-" ? "" : String(content.dropFirst(2))
            } else {
                guard let listIndent, indent > listIndent, indent <= listIndent + 2 else { continue }
            }
            guard item != nil, !content.isEmpty, let separator = content.firstIndex(of: ":") else { continue }
            let key = String(content[..<separator]).trimmingCharacters(in: .whitespaces)
            guard ["id", "name", "url"].contains(key) else { continue }
            item?[key] = try scalar(String(content[content.index(after: separator)...]))
        }
        appendItem()
        guard sawItems else { throw SparkleImportError.unsupportedFormat }
        return result
    }

    private static func scalar(_ source: String) throws -> String {
        let value = source.trimmingCharacters(in: .whitespaces)
        guard !value.hasPrefix("|") && !value.hasPrefix(">") && !value.hasPrefix("&") && !value.hasPrefix("*") && !value.hasPrefix("!") else {
            throw SparkleImportError.unsupportedFormat
        }
        if value.hasPrefix("\"") {
            guard let data = value.data(using: .utf8),
                  let decoded = try? JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed) as? String else {
                throw SparkleImportError.unsupportedFormat
            }
            return decoded
        }
        if value.hasPrefix("'") {
            guard value.count >= 2, value.hasSuffix("'") else { throw SparkleImportError.unsupportedFormat }
            return String(value.dropFirst().dropLast()).replacingOccurrences(of: "''", with: "'")
        }
        // YAML recognizes a comment marker only when it follows whitespace.
        if let range = value.range(of: #"\s+#"#, options: .regularExpression) {
            return String(value[..<range.lowerBound]).trimmingCharacters(in: .whitespaces)
        }
        return value == "null" || value == "~" ? "" : value
    }
}
