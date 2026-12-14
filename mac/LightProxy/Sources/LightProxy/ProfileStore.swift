import Foundation
import Darwin

struct StoredProfile: Codable {
    let name: String
    let subscriptionURL: URL?
}

enum ProfileError: LocalizedError {
    case missingCache, invalidSize, unavailable, failed
    var errorDescription: String? {
        switch self {
        case .missingCache: return "Sparkle 没有可用的订阅缓存，请先在 Sparkle 更新订阅。"
        case .invalidSize: return "订阅内容为空或过大，未保存。"
        case .unavailable: return "找不到可用的 Sparkle 订阅。"
        case .failed: return "订阅更新失败，请检查网络后重试。"
        }
    }
}

/// Contains credentials. Never log, expose or store outside this private directory.
struct ProfileStore {
    private let fm = FileManager.default
    let directory: URL
    var configURL: URL { directory.appendingPathComponent("config.yaml") }
    private var metadataURL: URL { directory.appendingPathComponent("subscription.json") }

    init(directory: URL? = nil) {
        self.directory = directory ?? FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/LightProxy", isDirectory: true)
            .appendingPathComponent("profile", isDirectory: true)
    }

    private func prepareDirectory() throws {
        try fm.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        for dir in [directory.deletingLastPathComponent(), directory] {
            var st = stat()
            guard lstat(dir.path, &st) == 0, st.st_mode & mode_t(S_IFMT) == mode_t(S_IFDIR),
                  st.st_uid == getuid(), chmod(dir.path, 0o700) == 0 else { throw ProfileError.failed }
        }
    }

    func load() -> StoredProfile? {
        guard fm.fileExists(atPath: configURL.path),
              let data = try? Data(contentsOf: metadataURL),
              let value = try? JSONDecoder().decode(StoredProfile.self, from: data) else { return nil }
        return value
    }

    func importSparkle(sparkleDirectory: URL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/sparkle", isDirectory: true)) throws -> StoredProfile {
        let profiles = try SparkleImporter.availableProfiles(sparkleDirectory: sparkleDirectory)
        guard let profile = profiles.first(where: { $0.isCurrent }) ?? profiles.first else { throw ProfileError.unavailable }
        let work = sparkleDirectory.appendingPathComponent("work", isDirectory: true)
        let liveConfig = work.appendingPathComponent("config.yaml")
        // The active Sparkle work configuration contains the effective rules and
        // relative rule resources. Import it only for the active profile.
        let source: URL
        if profile.isCurrent && fm.fileExists(atPath: liveConfig.path) { source = liveConfig }
        else if let cached = profile.cachedConfigurationURL { source = cached }
        else { throw ProfileError.missingCache }
        let attrs = try fm.attributesOfItem(atPath: source.path)
        guard let size = attrs[.size] as? NSNumber, size.intValue > 0, size.intValue <= 8 * 1024 * 1024 else { throw ProfileError.invalidSize }
        let metadata = StoredProfile(name: profile.name, subscriptionURL: profile.subscriptionURL)
        try prepareDirectory()
        let parent = directory.deletingLastPathComponent()
        let stage = parent.appendingPathComponent("profile-stage-" + UUID().uuidString, isDirectory: true)
        let old = parent.appendingPathComponent("profile-old-" + UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: stage, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: stage) }
        try save(Data(contentsOf: source), to: stage.appendingPathComponent("config.yaml"))
        try save(JSONEncoder().encode(metadata), to: stage.appendingPathComponent("subscription.json"))
        if source == liveConfig {
            for name in ["ruleset", "ASN.mmdb", "country.mmdb", "geoip.dat", "geoip.metadb", "geosite.dat"] {
                let item = work.appendingPathComponent(name)
                if fm.fileExists(atPath: item.path) {
                    // Refuse top-level symlinks rather than importing unrelated paths.
                    let values = try item.resourceValues(forKeys: [.isSymbolicLinkKey])
                    guard values.isSymbolicLink != true else { throw ProfileError.failed }
                    try fm.copyItem(at: item, to: stage.appendingPathComponent(name))
                }
            }
        }
        try fm.moveItem(at: directory, to: old)
        do { try fm.moveItem(at: stage, to: directory) }
        catch { try? fm.moveItem(at: old, to: directory); throw error }
        try? fm.removeItem(at: old)
        return metadata
    }

    func replaceConfiguration(_ data: Data) throws {
        guard !data.isEmpty, data.count <= 8 * 1024 * 1024 else { throw ProfileError.invalidSize }
        try prepareDirectory()
        try save(data, to: configURL)
    }

    static func subscriptionAddress(_ text: String) -> URL? {
        guard let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              ["https", "http"].contains(url.scheme?.lowercased() ?? ""),
              let host = url.host, !host.isEmpty, url.fragment == nil else { return nil }
        return url
    }

    func saveSubscription(_ data: Data, url: URL) throws -> StoredProfile {
        guard !data.isEmpty, data.count <= 8 * 1024 * 1024 else { throw ProfileError.invalidSize }
        try prepareDirectory()
        let profile = StoredProfile(name: "我的订阅", subscriptionURL: url)
        let previousConfig = try? Data(contentsOf: configURL)
        let previousMetadata = try? Data(contentsOf: metadataURL)
        do {
            try save(data, to: configURL)
            try save(JSONEncoder().encode(profile), to: metadataURL)
        } catch {
            if let previousConfig { try? save(previousConfig, to: configURL) }
            else { try? fm.removeItem(at: configURL) }
            if let previousMetadata { try? save(previousMetadata, to: metadataURL) }
            else { try? fm.removeItem(at: metadataURL) }
            throw error
        }
        return profile
    }

    private func save(_ bytes: Data, to destination: URL) throws {
        try bytes.write(to: destination, options: [.atomic])
        guard chmod(destination.path, 0o600) == 0 else { throw ProfileError.failed }
    }
}
