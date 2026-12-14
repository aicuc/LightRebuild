import Foundation

@main
struct SmokeTests {
    @MainActor static func main() async throws {
        let fm = FileManager.default
        let dir = fm.temporaryDirectory.appendingPathComponent("lightproxy-test-" + UUID().uuidString)
        try fm.createDirectory(at: dir.appendingPathComponent("profiles"), withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: dir) }
        let metadata = "current: sample\nitems:\n  - id: sample\n    name: 测试订阅\n    url: https://example.invalid/sub\n"
        try metadata.write(to: dir.appendingPathComponent("profile.yaml"), atomically: true, encoding: .utf8)
        try "proxies: []".write(to: dir.appendingPathComponent("profiles/sample.yaml"), atomically: true, encoding: .utf8)
        let imported = try SparkleImporter.availableProfiles(sparkleDirectory: dir)
        precondition(imported.count == 1 && imported[0].isCurrent && imported[0].cachedConfigurationURL != nil, "Profile import failed")
        try "current: ../x\nitems:\n  - id: ../x\n    name: bad\n".write(to: dir.appendingPathComponent("profile.yaml"), atomically: true, encoding: .utf8)
        let rejected = try SparkleImporter.availableProfiles(sparkleDirectory: dir)
        precondition(rejected.isEmpty, "Unsafe path accepted")
        // Import the current profile and its associated rule resources into an
        // isolated private directory; this does not touch the user's profile.
        try metadata.write(to: dir.appendingPathComponent("profile.yaml"), atomically: true, encoding: .utf8)
        let sparkleWork = dir.appendingPathComponent("work")
        try fm.createDirectory(at: sparkleWork.appendingPathComponent("ruleset"), withIntermediateDirectories: true)
        try "rules: []".write(to: sparkleWork.appendingPathComponent("config.yaml"), atomically: true, encoding: .utf8)
        try "rule".write(to: sparkleWork.appendingPathComponent("ruleset/example.txt"), atomically: true, encoding: .utf8)
        let store = ProfileStore(directory: dir.appendingPathComponent("app-support/profile"))
        _ = try store.importSparkle(sparkleDirectory: dir)
        precondition(fm.fileExists(atPath: store.configURL.path), "Snapshot config missing")
        precondition(fm.fileExists(atPath: store.directory.appendingPathComponent("ruleset/example.txt").path), "Rule resource missing")
        // Direct subscriptions work without any Sparkle installation or cache.
        let independent = ProfileStore(directory: dir.appendingPathComponent("direct/profile"))
        precondition(ProfileStore.subscriptionAddress("file:///tmp/config") == nil)
        precondition(ProfileStore.subscriptionAddress("not a subscription") == nil)
        let address = ProfileStore.subscriptionAddress(" https://example.invalid/sub?token=test ")!
        let payload = Data("proxies: []\n".utf8)
        _ = try independent.saveSubscription(payload, url: address)
        precondition(independent.load()?.subscriptionURL == address)
        let persistedPayload = try Data(contentsOf: independent.configURL)
        precondition(persistedPayload == payload)
        do {
            _ = try independent.saveSubscription(Data(), url: address)
            fatalError("Empty subscription accepted")
        } catch ProfileError.invalidSize {}
        precondition(independent.load()?.subscriptionURL == address)
        let preservedPayload = try Data(contentsOf: independent.configURL)
        precondition(preservedPayload == payload)
        let permissions = try fm.attributesOfItem(atPath: independent.configURL.path)[.posixPermissions] as! NSNumber
        precondition(permissions.intValue == 0o600)
        let config = dir.appendingPathComponent("isolated.yaml")
        try "proxies: []\nproxy-groups:\n  - name: TestGroup\n    type: select\n    proxies: [DIRECT, REJECT]\n  - name: AutoGroup\n    type: url-test\n    proxies: [DIRECT, REJECT]\n    url: http://127.0.0.1:9\n    interval: 0\n    lazy: true\n  - name: FallbackGroup\n    type: fallback\n    proxies: [DIRECT, REJECT]\n    url: http://127.0.0.1:9\n    interval: 0\n    lazy: true\nrules:\n  - MATCH,TestGroup\n".write(to: config, atomically: true, encoding: .utf8)
        let engine = MihomoEngine(supportDirectory: dir.appendingPathComponent("runtime-support"))
        defer { engine.stop() }
        try await engine.start(configurationURL: config)
        precondition(engine.state == .running && engine.mixedPort != nil, "Core failed to start")
        precondition(engine.groups.contains { $0.name == "TestGroup" }, "Group absent")
        try await engine.select(group: "TestGroup", proxy: "REJECT")
        precondition(engine.groups.first { $0.name == "TestGroup" }?.current == "REJECT", "Selection failed")
        try await engine.select(group: "AutoGroup", proxy: "REJECT")
        precondition(engine.groups.first { $0.name == "AutoGroup" }?.requested == "REJECT", "URLTest selection was not recorded")
        try await engine.select(group: "FallbackGroup", proxy: "REJECT")
        precondition(engine.groups.first { $0.name == "FallbackGroup" }?.current == "DIRECT", "Unavailable fallback node should retain a working route")
        try await engine.resetGroup("AutoGroup")
        precondition(engine.groups.first { $0.name == "AutoGroup" }?.requested == "", "Auto selection was not restored")
        engine.stop()
        precondition(engine.state == .stopped && engine.mixedPort == nil, "Core failed to stop")
        print("PASS: local import, path safety, isolated core startup, node selection and shutdown")
    }
}
