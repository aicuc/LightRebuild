import Testing
import Foundation
@testable import HarborSSH

struct CoreTests {
    @Test func testServerValidationRejectsOptionsAndShellInputs() throws {
        for host in ["-oProxyCommand=evil", "host;whoami", "host\nfoo", "user@host", "$(touch /tmp/bad)"] {
            var server = Server(); server.host = host; #expect(throws: (any Error).self) { try server.validate() }
        }
        var server = Server(); server.host = "2001:db8::1"; server.username = "deploy-user"; try server.validate()
        server.port = 0; #expect(throws: (any Error).self) { try server.validate() }
    }
    @Test func testShellQuotePreservesLiteralMaliciousFilename() async throws {
        let value = "a'b $(touch /tmp/harbor-should-not-exist); *\nnext"
        let result = try await Command.run("/bin/sh", ["-c", "printf '%s' \(Paths.shell(value))"])
        #expect(result.status == 0); #expect(String(decoding: result.output, as: UTF8.self) == value)
    }
    @Test func testLocalListingPreservesSpecialAndHiddenNames() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true); defer { try? FileManager.default.removeItem(at: root) }
        let names = ["space name.txt", "quote'file", "line\nbreak", ".hidden", "星星.txt", "literal*?[x]"]
        for name in names { try Data("hello".utf8).write(to: root.appendingPathComponent(name)) }
        try FileManager.default.createDirectory(at: root.appendingPathComponent("directory"), withIntermediateDirectories: true)
        let result = try await Command.run("/bin/sh", ["-c", SSHService.listingScript(root.path)])
        #expect(result.status == 0, "\(result.error)")
        let (path, files) = try SSHService.parseListing(result.output)
        // macOS /var resolves to /private/var.
        #expect(path.hasSuffix(root.lastPathComponent))
        #expect(Set(files.map(\.name)) == Set(names + ["directory"]))
        #expect(files[0].directory)
        #expect(files.first(where: { $0.name == "space name.txt" })?.size == 5)
    }
    @Test func testEmptyAndMalformedListing() throws {
        let (path, files) = try SSHService.parseListing(Data("login banner\nHARBOR_LIST_V1\0/home/test\0".utf8))
        #expect(path == "/home/test"); #expect(files.isEmpty)
        #expect(throws: (any Error).self) { try SSHService.parseListing(Data("garbage".utf8)) }
        #expect(throws: (any Error).self) { try SSHService.parseListing(Data("HARBOR_LIST_V1\0/tmp\0file\0".utf8)) }
    }
    @Test func testSFTPRejectsLineInjection() throws {
        #expect(throws: (any Error).self) { try Paths.sftp("file\n!touch /tmp/bad") }
        #expect(try Paths.sftp("/tmp/a*?[b]") == "\"/tmp/a*?[b]\"")
    }
    @Test func testCancellationStopsProcess() async throws {
        let task = Task { try await Command.run("/bin/sleep", ["30"]) }
        try await Task.sleep(nanoseconds: 100_000_000); task.cancel()
        let start = Date()
        do { let result = try await task.value; #expect(result.status != 0) } catch { #expect(error is CancellationError) }
        #expect(Date().timeIntervalSince(start) < 3)
    }
}
