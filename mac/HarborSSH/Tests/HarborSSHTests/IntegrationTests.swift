import Testing
import Foundation
@testable import HarborSSH

@Suite(.serialized) struct IntegrationTests {
    @Test(.enabled(if: ProcessInfo.processInfo.environment["HARBOR_TEST_FIXTURE"] != nil, "Disposable SSH fixture required")) func testLoopbackSSHAndSFTPRoundTrip() async throws {
        guard let fixture = ProcessInfo.processInfo.environment["HARBOR_TEST_FIXTURE"] else { return }
        let root = URL(fileURLWithPath: fixture).appendingPathComponent("roundtrip-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        var server = Server(); server.host = "127.0.0.1"; server.port = Int(ProcessInfo.processInfo.environment["HARBOR_TEST_PORT"] ?? "49222") ?? 49222; server.username = NSUserName(); server.auth = .key; server.keyPath = fixture + "/client"
        let service = SSHService(server: server)
        defer { try? FileManager.default.removeItem(at: service.knownHosts) }
        let trust = try await service.scanHost(); #expect(trust.fingerprint.contains("SHA256:")); try service.trust(trust.keys)
        let (_, empty) = try await service.list(root.path); #expect(empty.isEmpty)
        let remote = root.appendingPathComponent("remote"); try FileManager.default.createDirectory(at: remote, withIntermediateDirectories: true)
        let source = root.appendingPathComponent("quotes' star*?[x] 中文.txt")
        let payload = Data("SSH/SFTP real round trip\n中文".utf8); try payload.write(to: source)
        let destination = remote.appendingPathComponent(source.lastPathComponent)
        try await service.transfer(upload: true, source: source.path, destination: destination.path)
        #expect(try Data(contentsOf: destination) == payload)
        let (_, files) = try await service.list(remote.path); #expect(files.map(\.name) == [source.lastPathComponent])
        let exists = try await service.exists(destination.path); #expect(exists)
        let downloaded = root.appendingPathComponent("download.txt")
        try await service.transfer(upload: false, source: destination.path, destination: downloaded.path)
        #expect(try Data(contentsOf: downloaded) == payload)
        let directory = root.appendingPathComponent("folder with spaces"); try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try payload.write(to: directory.appendingPathComponent("nested.txt"))
        let remoteDir = remote.appendingPathComponent("folder with spaces")
        try await service.transfer(upload: true, source: directory.path, destination: remoteDir.path)
        #expect(try Data(contentsOf: remoteDir.appendingPathComponent("nested.txt")) == payload)
        let localDir = root.appendingPathComponent("downloaded folder")
        try await service.transfer(upload: false, source: remoteDir.path, destination: localDir.path)
        #expect(try Data(contentsOf: localDir.appendingPathComponent("nested.txt")) == payload)
    }
    @Test(.enabled(if: ProcessInfo.processInfo.environment["HARBOR_TEST_FIXTURE"] != nil, "Disposable SSH fixture required")) func testHostKeyChangeIsRejected() async throws {
        let fixture = try #require(ProcessInfo.processInfo.environment["HARBOR_TEST_FIXTURE"])
        var server = Server(); server.host = "127.0.0.1"; server.port = Int(ProcessInfo.processInfo.environment["HARBOR_TEST_PORT"] ?? "49222") ?? 49222; server.auth = .key; server.keyPath = fixture + "/client"
        let service = SSHService(server: server); defer { try? FileManager.default.removeItem(at: service.knownHosts) }
        let publicKey = try String(contentsOfFile: fixture + "/client.pub").split(separator: " ")
        try service.trust(Data("[127.0.0.1]:\(server.port) \(publicKey[0]) \(publicKey[1])\n".utf8))
        await #expect(throws: (any Error).self) { try await service.list("") }
    }
    @Test(.enabled(if: ProcessInfo.processInfo.environment["HARBOR_TEST_EXECUTABLE"] != nil, "Askpass test executable required")) func testEncryptedKeyWithKeychainAskpass() async throws {
        let fixture = try #require(ProcessInfo.processInfo.environment["HARBOR_TEST_FIXTURE"])
        let executable = try #require(ProcessInfo.processInfo.environment["HARBOR_TEST_EXECUTABLE"])
        var server = Server(); server.host = "127.0.0.1"; server.port = Int(ProcessInfo.processInfo.environment["HARBOR_TEST_PORT"] ?? "49222") ?? 49222; server.auth = .key; server.keyPath = fixture + "/client-encrypted"
        let service = SSHService(server: server, askpassExecutable: URL(fileURLWithPath: executable))
        defer { try? Secrets.save("", id: server.id.uuidString); try? FileManager.default.removeItem(at: service.knownHosts) }
        _ = try Command.checked(await Command.run("/usr/bin/security", ["add-generic-password", "-a", server.id.uuidString, "-s", Secrets.service, "-w", "harbor-local-test-only", "-T", executable]))
        let trust = try await service.scanHost(); try service.trust(trust.keys)
        let (path, _) = try await service.list(fixture); #expect(path.hasSuffix(URL(fileURLWithPath: fixture).lastPathComponent))
    }

}
