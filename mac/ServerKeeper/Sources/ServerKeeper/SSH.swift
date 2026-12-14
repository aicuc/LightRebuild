import Foundation

struct KeeperSSH: Sendable {
    let profile: ServerProfile
    var directory = KeeperPaths.support
    var knownHostsOverride: URL? = nil
    var knownHosts: URL { knownHostsOverride ?? directory.appendingPathComponent("known_hosts_\(profile.id.uuidString)") }
    func arguments(script: String) -> [String] {
        var args = ["-F", "/dev/null", "-T", "-o", "ConnectTimeout=10", "-o", "ConnectionAttempts=1", "-o", "ServerAliveInterval=10", "-o", "ServerAliveCountMax=1", "-o", "StrictHostKeyChecking=yes", "-o", "UserKnownHostsFile=\"\(knownHosts.path)\"", "-o", "GlobalKnownHostsFile=/dev/null", "-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes", "-o", "NumberOfPasswordPrompts=1", "-o", "LogLevel=ERROR"]
        if profile.auth == .key {
            args += ["-o", "PreferredAuthentications=publickey", "-o", "PasswordAuthentication=no", "-o", "KbdInteractiveAuthentication=no"]
            if !profile.keyPath.isEmpty { args += ["-i", NSString(string: profile.keyPath).expandingTildeInPath, "-o", "IdentitiesOnly=yes"] }
        } else { args += ["-o", "PreferredAuthentications=password,keyboard-interactive", "-o", "PubkeyAuthentication=no"] }
        if knownHostsOverride != nil { args += ["-o", "BatchMode=yes"] }
        return args + ["-p", String(profile.port), "-l", profile.username, "--", profile.host, "/bin/sh -c " + KeeperPaths.quote(script)]
    }
    func environment() throws -> (values: [String: String], requestID: String?) {
        try KeeperPaths.prepare(directory)
        if knownHostsOverride != nil { return (["SSH_ASKPASS_REQUIRE": "never"], nil) }
        let helper = directory.appendingPathComponent("askpass.sh")
        guard let executable = Bundle.main.executableURL else { throw ToolError.message("无法定位应用。") }
        let script = "#!/bin/sh\nexec " + KeeperPaths.quote(executable.path) + " --askpass \"$@\"\n"
        try Data(script.utf8).write(to: helper, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: helper.path)
        let requestID = "askpass-" + UUID().uuidString
        if let secret = KeeperSecrets.read(profile.id.uuidString), !secret.isEmpty { try KeeperSecrets.save(secret, id: requestID) }
        return (["SSH_ASKPASS": helper.path, "SSH_ASKPASS_REQUIRE": "force", "DISPLAY": "serverkeeper:0", "SERVERKEEPER_ASKPASS_REQUEST": requestID], requestID)
    }
    func scan() async throws -> (Data, String) {
        try profile.validate(); try KeeperPaths.prepare(directory)
        let output = try await ProcessRunner.execute("/usr/bin/ssh-keyscan", ["-T", "8", "-p", String(profile.port), "-t", "ed25519,ecdsa,rsa", profile.host], timeout: 15)
        guard !output.cancelled else { throw CancellationError() }
        let keys = output.text.split(separator: "\n").map(String.init).filter { !$0.hasPrefix("#") && $0.split(separator: " ").count >= 3 }.joined(separator: "\n") + "\n"
        guard keys.trimmingCharacters(in: .whitespacesAndNewlines).count > 0 else { throw ToolError.message("无法读取服务器指纹，请检查地址、端口和网络。") }
        let path = directory.appendingPathComponent("scan-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: path) }
        try Data(keys.utf8).write(to: path); try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path.path)
        let fingerprint = try await ProcessRunner.execute("/usr/bin/ssh-keygen", ["-lf", path.path], timeout: 10)
        guard fingerprint.status == 0 else { throw ToolError.message("无法校验服务器公钥。") }
        return (Data(keys.utf8), fingerprint.text)
    }
    func trust(_ keys: Data) throws {
        guard knownHostsOverride == nil else { throw ToolError.message("不允许覆盖外部 known_hosts。") }
        try keys.write(to: knownHosts, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: knownHosts.path)
    }
    func execute(_ script: String) async throws -> String {
        try profile.validate()
        let request = try environment()
        defer { if let id = request.requestID { try? KeeperSecrets.save("", id: id) } }
        let output = try await ProcessRunner.execute("/usr/bin/ssh", arguments(script: script), environment: request.values, timeout: 35)
        try Task.checkCancellation()
        guard !output.cancelled else { throw ToolError.message(output.timedOut ? "SSH 连接或采集超时。" : "任务已取消。") }
        guard output.status == 0 else { throw ToolError.message(output.text.isEmpty ? "SSH 命令执行失败。" : String(output.text.prefix(6000))) }
        return output.text
    }
}
