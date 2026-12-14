import Foundation
import CryptoKit

struct CommandResult { var output: Data; var error: String; var status: Int32 }
final class ProcessControl: @unchecked Sendable {
    private let lock = NSLock()
    private var process: Process?
    private var cancelled = false
    func start(_ p: Process) throws {
        lock.lock(); defer { lock.unlock() }
        if cancelled { throw CancellationError() }
        process = p
        try p.run()
    }
    func cancel() { lock.lock(); defer { lock.unlock() }; cancelled = true; if let p = process, p.isRunning { p.terminate() } }
}
enum Command {
    static func run(_ executable: String, _ args: [String], environment: [String: String] = [:], timeout: Double = 30) async throws -> CommandResult {
        let control = ProcessControl()
        return try await withTaskCancellationHandler(operation: {
            try await withCheckedThrowingContinuation { continuation in
                DispatchQueue.global(qos: .userInitiated).async {
                    let process = Process(); process.executableURL = URL(fileURLWithPath: executable); process.arguments = args
                    process.environment = ProcessInfo.processInfo.environment.merging(environment) { _, new in new }
                    process.standardInput = FileHandle.nullDevice
                    let out = Pipe(); let err = Pipe(); process.standardOutput = out; process.standardError = err
                    do {
                        try control.start(process)
                        let deadline = DispatchWorkItem { control.cancel() }
                        DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: deadline)
                        // Read both pipes concurrently so verbose failures cannot deadlock the child.
                        let errorReader = DispatchGroup(); errorReader.enter()
                        let errorBox = DataBox()
                        DispatchQueue.global().async { errorBox.value = err.fileHandleForReading.readDataToEndOfFile(); errorReader.leave() }
                        let output = out.fileHandleForReading.readDataToEndOfFile()
                        process.waitUntilExit(); errorReader.wait(); deadline.cancel()
                        continuation.resume(returning: CommandResult(output: output, error: String(decoding: errorBox.value, as: UTF8.self), status: process.terminationStatus))
                    } catch { continuation.resume(throwing: error) }
                }
            }
        }, onCancel: { control.cancel() })
    }
    private final class DataBox: @unchecked Sendable { var value = Data() }
    static func checked(_ result: CommandResult) throws -> Data {
        guard result.status == 0 else { throw AppError.message(result.error.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "连接中断、超时或命令执行失败。" : result.error.trimmingCharacters(in: .whitespacesAndNewlines)) }
        return result.output
    }
}
struct HostTrust: Identifiable { let id = UUID(); let server: Server; let keys: Data; let fingerprint: String }
struct SSHService {
    let server: Server
    var askpassExecutable: URL? = nil
    var knownHosts: URL { Paths.support.appendingPathComponent("known_hosts_\(server.id.uuidString)") }
    func options() -> [String] {
        var args = ["-F", "/dev/null", "-o", "ConnectTimeout=12", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=2", "-o", "StrictHostKeyChecking=yes", "-o", "UserKnownHostsFile=\"\(knownHosts.path)\"", "-o", "GlobalKnownHostsFile=/dev/null", "-o", "NumberOfPasswordPrompts=1", "-o", "BatchMode=no", "-o", "LogLevel=ERROR", "-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes"]
        if server.auth == .key {
            args += ["-o", "PreferredAuthentications=publickey"]
            if !server.keyPath.isEmpty { args += ["-i", NSString(string: server.keyPath).expandingTildeInPath, "-o", "IdentitiesOnly=yes"] }
        } else { args += ["-o", "PreferredAuthentications=password,keyboard-interactive", "-o", "PubkeyAuthentication=no"] }
        return args
    }
    func environment() throws -> [String: String] {
        try Paths.prepare()
        let helper = Paths.support.appendingPathComponent("askpass.sh")
        let executable = askpassExecutable?.path ?? Bundle.main.executableURL?.path ?? CommandLine.arguments[0]
        let script = "#!/bin/sh\nexec " + Paths.shell(executable) + " --askpass \"$@\"\n"
        try Data(script.utf8).write(to: helper, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: helper.path)
        return ["SSH_ASKPASS": helper.path, "SSH_ASKPASS_REQUIRE": "force", "DISPLAY": "harbor:0", "HARBOR_CREDENTIAL": server.id.uuidString]
    }
    func scanHost() async throws -> HostTrust {
        try server.validate(); try Paths.prepare()
        let result = try await Command.run("/usr/bin/ssh-keyscan", ["-T", "8", "-p", String(server.port), "-t", "ed25519,ecdsa,rsa", server.host], timeout: 15)
        guard !result.output.isEmpty else { throw AppError.message("无法获取服务器指纹。请检查网络、地址、端口或 VPN。\n" + result.error) }
        let temp = Paths.support.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: temp) }
        try result.output.write(to: temp)
        let fingerprints = try Command.checked(await Command.run("/usr/bin/ssh-keygen", ["-lf", temp.path]))
        return HostTrust(server: server, keys: result.output, fingerprint: String(decoding: fingerprints, as: UTF8.self))
    }
    func trust(_ keys: Data) throws { try keys.write(to: knownHosts, options: .atomic); try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: knownHosts.path) }
    func execute(_ script: String) async throws -> Data {
        try server.validate()
        let result = try await Command.run("/usr/bin/ssh", options() + ["-p", String(server.port), "-l", server.username, server.host, "/bin/sh -c " + Paths.shell(script)], environment: environment(), timeout: 60)
        try Task.checkCancellation(); return try Command.checked(result)
    }
    static func listingScript(_ path: String) -> String {
        let target = path.isEmpty ? "\"$HOME\"" : Paths.shell(path)
        return """
        LC_ALL=C; export LC_ALL
        cd -- \(target) || exit 1
        printf 'HARBOR_LIST_V1\\000%s\\000' "$PWD"
        for p in "$PWD"/.[!.]* "$PWD"/..?* "$PWD"/*; do
          [ -e "$p" ] || [ -L "$p" ] || continue
          kind=f; [ ! -d "$p" ] || kind=d
          link=0; [ ! -L "$p" ] || link=1
          info=$(stat -c '%s %Y' -- "$p" 2>/dev/null) || info=$(stat -f '%z %m' "$p") || exit 1
          printf '%s\\000%s\\000%s\\000%s\\000' "${p##*/}" "$kind" "$link" "$info"
        done
        """
    }
    static func parseListing(_ data: Data) throws -> (String, [FileEntry]) {
        let marker = Data("HARBOR_LIST_V1\0".utf8)
        guard let range = data.range(of: marker) else { throw AppError.message("服务器返回了无法识别的目录信息。需要支持 shell 和 stat 的 Linux/macOS 服务器。") }
        let fields = data[range.upperBound...].split(separator: 0, omittingEmptySubsequences: false).map { String(decoding: $0, as: UTF8.self) }
        guard let path = fields.first, path.hasPrefix("/"), (fields.count - 2) % 4 == 0 else { throw AppError.message("目录数据不完整。") }
        var files: [FileEntry] = []
        for i in stride(from: 1, to: fields.count - 1, by: 4) {
            let metadata = fields[i + 3].split(separator: " ")
            guard metadata.count == 2, let size = Int64(metadata[0]), let timestamp = Double(metadata[1]) else { throw AppError.message("无法读取文件属性。") }
            files.append(FileEntry(path: Paths.join(path, fields[i]), name: fields[i], directory: fields[i + 1] == "d", symlink: fields[i + 2] == "1", size: size, modified: Date(timeIntervalSince1970: timestamp)))
        }
        return (path, FileEntry.sorted(files))
    }
    func list(_ path: String) async throws -> (String, [FileEntry]) { try Self.parseListing(await execute(Self.listingScript(path))) }
    func exists(_ path: String) async throws -> Bool { let output = try await execute("if [ -e \(Paths.shell(path)) ] || [ -L \(Paths.shell(path)) ]; then printf yes; else printf no; fi"); return String(decoding: output, as: UTF8.self).hasSuffix("yes") }
    static let textLimit = 5 * 1024 * 1024
    func readTextFile(_ path: String) async throws -> Data {
        let data = try await execute("[ -f \(Paths.shell(path)) ] && [ ! -L \(Paths.shell(path)) ] || { printf 'Only regular files can be edited.' >&2; exit 1; }; head -c \(Self.textLimit + 1) -- \(Paths.shell(path))")
        guard data.count <= Self.textLimit else { throw AppError.message("文本文件超过 5 MB，请下载后编辑；不会打开截断内容。") }
        guard !data.contains(0), String(data: data, encoding: .utf8) != nil else { throw AppError.message("该文件不是 UTF-8 文本，请下载后使用其他应用打开。") }
        return data
    }
    func saveTextFile(_ path: String, data: Data, baseline: Data) async throws {
        guard data.count <= Self.textLimit else { throw AppError.message("文本超过 5 MB，请另存为本机文件。") }
        let current = try await readTextFile(path)
        guard current == baseline else { throw AppError.message("远程文件已被其他程序修改。请另存为本机文件，重新打开远程文件后再合并修改。") }
        let local = Paths.support.appendingPathComponent("edit-\(UUID().uuidString).txt")
        let staged = Paths.join(Paths.parent(path), ".harbor-edit-\(UUID().uuidString)")
        try data.write(to: local, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: local.path)
        defer { try? FileManager.default.removeItem(at: local) }
        do {
            // Clone metadata before replacing content so ACLs and file attributes survive.
            _ = try await execute("cp --preserve=all -- \(Paths.shell(path)) \(Paths.shell(staged)) 2>/dev/null || cp -p \(Paths.shell(path)) \(Paths.shell(staged))")
            try await transfer(upload: true, source: local.path, destination: staged)
            let expected = SHA256.hash(data: baseline).map { String(format: "%02x", $0) }.joined()
            let script = """
            target=\(Paths.shell(path)); staged=\(Paths.shell(staged))
            [ -f "$target" ] && [ ! -L "$target" ] || { printf 'Original file was removed or replaced.' >&2; exit 1; }
            if command -v sha256sum >/dev/null 2>&1; then sum=$(sha256sum < "$target"); else sum=$(shasum -a 256 < "$target"); fi
            [ "${sum%% *}" = \(Paths.shell(expected)) ] || { printf 'Remote file changed; save cancelled.' >&2; exit 1; }
            mode=$(stat -c '%a' -- "$target" 2>/dev/null) || mode=$(stat -f '%Lp' "$target") || exit 1
            case "$mode" in ''|*[!0-7]*) exit 1;; esac
            owner=$(stat -c '%u:%g' -- "$target" 2>/dev/null) || owner=$(stat -f '%u:%g' "$target") || exit 1
            chown "$owner" "$staged" || { printf 'Cannot retain original owner/group.' >&2; exit 1; }
            chmod "$mode" "$staged" || exit 1
            mv -f -- "$staged" "$target"
            """
            _ = try await execute(script)
        } catch {
            // Only remove the unique temporary file created by this save operation.
            _ = try? await execute("rm -f -- \(Paths.shell(staged))")
            throw error
        }
    }
    func transfer(upload: Bool, source: String, destination: String) async throws {
        let operation = upload ? "put -r" : "get -r"
        let batch = "\(operation) \(try Paths.sftp(source)) \(try Paths.sftp(destination))\nbye\n"
        let temp = Paths.support.appendingPathComponent("transfer-\(UUID().uuidString).txt")
        try Data(batch.utf8).write(to: temp); defer { try? FileManager.default.removeItem(at: temp) }
        let result = try await Command.run("/usr/bin/sftp", options() + ["-P", String(server.port), "-b", temp.path, "\(server.username)@\(server.host.contains(":") ? "[\(server.host)]" : server.host)"], environment: environment(), timeout: 86400)
        try Task.checkCancellation(); _ = try Command.checked(result)
    }
}
