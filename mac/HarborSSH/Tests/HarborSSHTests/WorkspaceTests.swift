import Testing
import Foundation
import SwiftTerm
import Darwin
@testable import HarborSSH

struct WorkspaceTests {
    @Test @MainActor func textRoundTripAndExternalConflict() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true); defer { try? FileManager.default.removeItem(at: folder) }
        let url = folder.appendingPathComponent("中文 '文档.txt")
        let doc = TextDocument(); doc.text = "任意文本\nhello \t 🌊"; #expect(doc.modified)
        try doc.write(to: url); #expect(!doc.modified)
        let reopened = try TextDocument(url: url); #expect(reopened.text == doc.text)
        reopened.text += "\n修改"; #expect(reopened.modified)
        try Data("外部修改".utf8).write(to: url)
        #expect(throws: (any Error).self) { try reopened.write(to: url) }
        #expect(try String(contentsOf: url, encoding: .utf8) == "外部修改")
        let alternative = folder.appendingPathComponent("另存为.txt"); try reopened.write(to: alternative)
        #expect(try String(contentsOf: alternative, encoding: .utf8) == reopened.text)
        #expect(!reopened.modified)
    }
    @Test @MainActor func binaryTextRejectedAndTabsRemainIndependent() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data([0, 255, 4]).write(to: url); defer { try? FileManager.default.removeItem(at: url) }
        #expect(throws: (any Error).self) { try TextDocument(url: url) }
        let workspace = Workspace(); workspace.newText(); let first = try #require(workspace.active)
        first.document?.text = "保留内容"; workspace.newText(); let second = try #require(workspace.active)
        #expect(second.id != first.id); #expect(second.document?.text == "")
        workspace.selected = first.id; #expect(workspace.active?.document?.text == "保留内容")
        workspace.close(workspace.tabs[0]); #expect(workspace.tabs.count == 3)
        workspace.close(second); await Task.yield(); try await Task.sleep(nanoseconds: 10_000_000); #expect(workspace.tabs.count == 2)
    }
    @Test func sshTerminalArgumentsPreserveHostChecksAndCredentialIsolation() throws {
        var server = Server(); server.host = "2001:db8::2"; server.port = 9922; server.username = "deploy-user"; server.auth = .key
        let launch = try TerminalLaunch.ssh(server, useSavedCredential: false)
        #expect(launch.executable == "/usr/bin/ssh")
        #expect(Array(launch.arguments.suffix(6)) == ["-tt", "-p", "9922", "-l", "deploy-user", "2001:db8::2"])
        #expect(launch.arguments.contains("StrictHostKeyChecking=yes")); #expect(launch.arguments.contains("ForwardAgent=no"))
        #expect(launch.environment["TERM"] == "xterm-256color"); #expect(launch.environment["SSH_ASKPASS_REQUIRE"] == "never")
        #expect(launch.environment["HARBOR_CREDENTIAL"] == nil)
        server.host = "-oProxyCommand=evil"; #expect(throws: (any Error).self) { try TerminalLaunch.ssh(server, useSavedCredential: false) }
    }
    @Test func realPTYIsInteractiveAndPreservesTerminalOutput() async throws {
        let probe = PTYProbe()
        let process = LocalProcess(delegate: probe, dispatchQueue: DispatchQueue(label: "harbor.pty.test"))
        defer { if process.running { process.terminate() } }
        process.startProcess(executable: "/bin/sh", args: ["-c", "test -t 0 && test -t 1 || exit 9; stty -echo; printf '\\033[32mPTY_READY\\033[0m\\n'; read answer; printf 'INPUT:%s\\n' \"$answer\""], environment: ["TERM=xterm-256color", "PATH=/usr/bin:/bin"])
        #expect(process.running)
        for _ in 0..<100 { if probe.output.contains("PTY_READY") { break }; try await Task.sleep(nanoseconds: 20_000_000) }
        process.send(data: Array("harbor-interactive\n".utf8)[...])
        for _ in 0..<100 { if probe.output.contains("INPUT:harbor-interactive") { break }; try await Task.sleep(nanoseconds: 20_000_000) }
        #expect(probe.output.contains("\u{1b}[32mPTY_READY")); #expect(probe.output.contains("INPUT:harbor-interactive"))
    }
    @Test(.enabled(if: ProcessInfo.processInfo.environment["HARBOR_TEST_FIXTURE"] != nil)) @MainActor func remoteTextEditSaveConflictAndLocalCopy() async throws {
        let fixture = try #require(ProcessInfo.processInfo.environment["HARBOR_TEST_FIXTURE"])
        let root = URL(fileURLWithPath: fixture).appendingPathComponent("editor-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true); defer { try? FileManager.default.removeItem(at: root) }
        var server = Server(); server.host = "127.0.0.1"; server.port = Int(ProcessInfo.processInfo.environment["HARBOR_TEST_PORT"] ?? "49222")!; server.auth = .key; server.keyPath = fixture + "/client"
        let service = SSHService(server: server); defer { try? FileManager.default.removeItem(at: service.knownHosts) }
        let trust = try await service.scanHost(); try service.trust(trust.keys)
        let file = root.appendingPathComponent("中文 '文件.txt"); try Data("原始内容\n".utf8).write(to: file)
        try FileManager.default.setAttributes([.posixPermissions: 0o640], ofItemAtPath: file.path)
        let workspace = Workspace(); try await workspace.openRemoteText(file.path, service: service)
        let doc = try #require(workspace.active?.document); #expect(doc.text == "原始内容\n")
        doc.text = "编辑后的内容\n第二行"; #expect(doc.modified)
        let saved = try await doc.save(); #expect(saved); #expect(!doc.modified)
        #expect(try String(contentsOf: file, encoding: .utf8) == doc.text)
        #expect((try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions] as? NSNumber)?.intValue == 0o640)
        try await workspace.openRemoteText(file.path, service: service); #expect(workspace.tabs.count == 2)
        doc.text += "\n未保存的编辑"
        let exported = root.appendingPathComponent("本机副本.txt"); try doc.exportLocalCopy(to: exported)
        #expect(doc.modified); #expect(doc.remote != nil); #expect(try String(contentsOf: exported, encoding: .utf8) == doc.text)
        try Data("服务器外部修改".utf8).write(to: file)
        await #expect(throws: (any Error).self) { try await doc.save() }
        #expect(doc.modified); #expect(!doc.saving); #expect(try String(contentsOf: file, encoding: .utf8) == "服务器外部修改")
        #expect(!(try FileManager.default.contentsOfDirectory(atPath: root.path)).contains(where: { $0.hasPrefix(".harbor-edit-") }))
        let large = root.appendingPathComponent("large.txt"); try Data(repeating: 65, count: SSHService.textLimit + 1).write(to: large)
        await #expect(throws: (any Error).self) { try await service.readTextFile(large.path) }
        let link = root.appendingPathComponent("link.txt"); try FileManager.default.createSymbolicLink(at: link, withDestinationURL: file)
        await #expect(throws: (any Error).self) { try await service.readTextFile(link.path) }
    }
    @Test(.enabled(if: ProcessInfo.processInfo.environment["HARBOR_TEST_FIXTURE"] != nil)) func realSSHInsidePTY() async throws {
        let fixture = try #require(ProcessInfo.processInfo.environment["HARBOR_TEST_FIXTURE"])
        var server = Server(); server.host = "127.0.0.1"; server.port = Int(ProcessInfo.processInfo.environment["HARBOR_TEST_PORT"] ?? "49222")!; server.auth = .key; server.keyPath = fixture + "/client"
        let service = SSHService(server: server); defer { try? FileManager.default.removeItem(at: service.knownHosts) }
        let trust = try await service.scanHost(); try service.trust(trust.keys)
        let launch = try TerminalLaunch.ssh(server, useSavedCredential: false)
        let probe = PTYProbe(); let process = LocalProcess(delegate: probe, dispatchQueue: DispatchQueue(label: "harbor.ssh.pty.test"))
        defer { if process.running { process.terminate() } }
        process.startProcess(executable: launch.executable, args: launch.arguments + ["test -t 0 && printf SSH_PTY_OK"], environment: launch.environment.map { "\($0.key)=\($0.value)" })
        for _ in 0..<300 { if probe.output.contains("SSH_PTY_OK") { break }; try await Task.sleep(nanoseconds: 20_000_000) }
        #expect(probe.output.contains("SSH_PTY_OK"))
    }
}
final class PTYProbe: LocalProcessDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var data = Data()
    var output: String { lock.lock(); defer { lock.unlock() }; return String(decoding: data, as: UTF8.self) }
    func processTerminated(_ source: LocalProcess, exitCode: Int32?) {}
    func dataReceived(slice: ArraySlice<UInt8>) { lock.lock(); data.append(contentsOf: slice); lock.unlock() }
    func getWindowSize() -> winsize { winsize(ws_row: 30, ws_col: 100, ws_xpixel: 0, ws_ypixel: 0) }
}
