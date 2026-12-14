import Foundation
import Darwin

/// An end-to-end traffic test using only a local server, an isolated core,
/// and a synthetic DIRECT rule. No system proxy or user subscription is read.
@main
struct TrafficSmoke {
    @MainActor
    static func main() async throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent("lightproxy-traffic-" + UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: root) }

        let config = root.appendingPathComponent("synthetic.yaml")
        try "proxies: []\nrules:\n  - MATCH,DIRECT\n".write(to: config, atomically: true, encoding: .utf8)

        // The server binds exclusively to the loopback interface and emits a
        // finite stream slowly enough for the engine's real-time sampler.
        let serverScript = #"""
import http.server, sys, time
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self):
        self.send_response(503)
        self.send_header('Content-Length', '0')
        self.end_headers()
    def do_POST(self):
        remaining = int(self.headers['Content-Length'])
        while remaining:
            chunk = self.rfile.read(min(32768, remaining))
            if not chunk: return
            remaining -= len(chunk)
        self.send_response(200)
        self.send_header('Content-Length', str(32768 * 128))
        self.send_header('Content-Type', 'application/octet-stream')
        self.end_headers()
        chunk = bytes(32768)
        for _ in range(128):
            self.wfile.write(chunk)
            self.wfile.flush()
            time.sleep(0.02)
server = http.server.HTTPServer(('127.0.0.1', 0), Handler)
print(server.server_port, flush=True)
server.serve_forever()
"""#
        let server = Process()
        server.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        server.arguments = ["-u", "-c", serverScript]
        let serverOutput = Pipe()
        server.standardOutput = serverOutput
        server.standardError = FileHandle.nullDevice
        server.standardInput = FileHandle.nullDevice
        try server.run()
        defer {
            if server.isRunning { server.terminate() }
            server.waitUntilExit()
            try? serverOutput.fileHandleForReading.close()
        }
        var portBytes = Data()
        while portBytes.count < 8 {
            guard let b = try serverOutput.fileHandleForReading.read(upToCount: 1), !b.isEmpty else {
                throw SmokeFailure("本地测试服务器未启动")
            }
            if b[0] == 10 { break }
            portBytes.append(b)
        }
        guard let portText = String(data: portBytes, encoding: .utf8), let serverPort = UInt16(portText), serverPort > 0 else {
            throw SmokeFailure("本地测试服务器端口无效")
        }

        let engine = MihomoEngine(supportDirectory: root.appendingPathComponent("support", isDirectory: true))
        defer { engine.stop() }
        try await engine.start(configurationURL: config)
        guard engine.state == .running else {
            throw SmokeFailure("隔离代理核心未启动")
        }

        let originalPort = engine.mixedPort
        do {
            _ = try await SubscriptionDownload.fetch(URL(string: "http://127.0.0.1:\(serverPort)/subscription")!)
            throw SmokeFailure("HTTP failure accepted")
        } catch ProfileError.failed {}
        guard await engine.isProxyAvailable(), engine.mixedPort == originalPort else { throw SmokeFailure("Download failure interrupted existing core") }
        let bad = root.appendingPathComponent("bad.yaml")
        try "proxies: [invalid".write(to: bad, atomically: true, encoding: .utf8)
        let validator = MihomoEngine(supportDirectory: root.appendingPathComponent("validator"), allowPrivilegedService: false)
        do { try await validator.start(configurationURL: bad); throw SmokeFailure("Invalid candidate accepted") }
        catch is EngineError {}
        validator.stop()
        guard await engine.isProxyAvailable(), engine.mixedPort == originalPort else { throw SmokeFailure("Validation failure interrupted existing core") }
        do {
            try await SubscriptionUpdate.apply(activate: {
                engine.stop()
                try await engine.start(configurationURL: bad)
            }, commit: { throw SmokeFailure("Bad candidate reached commit") }, rollback: {
                engine.stop()
                try await engine.start(configurationURL: config)
            })
            throw SmokeFailure("Failed activation accepted")
        } catch is EngineError {}
        guard await engine.isProxyAvailable(), let mixedPort = engine.mixedPort else { throw SmokeFailure("Old core was not restored") }
        print("PASS: HTTP failure and invalid validation preserve live core; failed activation restarts original core")

        let upload = root.appendingPathComponent("upload.bin")
        try Data(repeating: 0, count: 3 * 1024 * 1024).write(to: upload)
        let transfer = Process()
        transfer.executableURL = URL(fileURLWithPath: "/usr/bin/curl")
        transfer.arguments = ["--silent", "--show-error", "--fail", "--noproxy", "",
                              "--proxy", "http://127.0.0.1:\(mixedPort)",
                              "--connect-timeout", "3", "--max-time", "20", "--limit-rate", "1m",
                              "--data-binary", "@\(upload.path)",
                              "--output", "/dev/null", "http://127.0.0.1:\(serverPort)/"]
        transfer.standardOutput = FileHandle.nullDevice
        transfer.standardError = FileHandle.nullDevice
        transfer.standardInput = FileHandle.nullDevice
        try transfer.run()
        defer {
            if transfer.isRunning { transfer.terminate() }
            transfer.waitUntilExit()
        }

        let alternate = root.appendingPathComponent("reload.yaml")
        try "proxies: []\nproxy-groups:\n  - name: Reloaded\n    type: select\n    proxies: [DIRECT, REJECT]\nrules:\n  - MATCH,DIRECT\n".write(to: alternate, atomically: true, encoding: .utf8)
        try await Task.sleep(nanoseconds: 200_000_000)
        try await engine.reload(configurationURL: alternate)
        guard engine.mixedPort == mixedPort, await engine.isProxyAvailable(), engine.groups.contains(where: { $0.name == "Reloaded" }) else { throw SmokeFailure("Live configuration reload failed or replaced listener") }
        do { try await engine.reload(configurationURL: bad); throw SmokeFailure("Bad reload accepted") }
        catch is EngineError {}
        guard engine.mixedPort == mixedPort, await engine.isProxyAvailable() else { throw SmokeFailure("Failed reload interrupted listener") }
        print("PASS: hot reload and rejected update preserve listener during an active HTTP transfer")

        var peakDown: Int64 = 0
        var peakUp: Int64 = 0
        var peakTotalDown: Int64 = 0
        var peakTotalUp: Int64 = 0
        let deadline = Date().addingTimeInterval(22)
        while transfer.isRunning && Date() < deadline {
            peakDown = max(peakDown, engine.traffic.downloadBytesPerSecond)
            peakUp = max(peakUp, engine.traffic.uploadBytesPerSecond)
            peakTotalDown = max(peakTotalDown, engine.traffic.downloadTotal)
            peakTotalUp = max(peakTotalUp, engine.traffic.uploadTotal)
            try await Task.sleep(nanoseconds: 200_000_000)
        }
        guard !transfer.isRunning, transfer.terminationStatus == 0 else { throw SmokeFailure("本地代理传输失败") }
        // Total counters are polled every three seconds and can update after
        // the transfer finishes.
        for _ in 0..<20 {
            peakDown = max(peakDown, engine.traffic.downloadBytesPerSecond)
            peakUp = max(peakUp, engine.traffic.uploadBytesPerSecond)
            peakTotalDown = max(peakTotalDown, engine.traffic.downloadTotal)
            peakTotalUp = max(peakTotalUp, engine.traffic.uploadTotal)
            if peakDown > 0 && peakUp > 0 && peakTotalDown > 0 && peakTotalUp > 0 { break }
            try await Task.sleep(nanoseconds: 200_000_000)
        }
        guard peakDown > 0, peakUp > 0 else { throw SmokeFailure("未观察到实时上传和下载速度") }
        guard peakTotalDown > 0, peakTotalUp > 0 else { throw SmokeFailure("未观察到上传和下载累计流量") }
        let controllerPort = engine.controllerPort
        engine.stop()
        for _ in 0..<30 {
            if !isListening(mixedPort) && controllerPort.map({ !isListening($0) }) != false { break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        guard !isListening(mixedPort), controllerPort.map({ !isListening($0) }) != false else {
            throw SmokeFailure("测试代理核心未完全停止")
        }
        print("PASS: loopback-only proxied transfer reports live and cumulative upload/download; listeners stopped")
    }

    private static func isListening(_ port: UInt16) -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return true }
        defer { close(fd) }
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr = in_addr(s_addr: in_addr_t(INADDR_LOOPBACK).bigEndian)
        return withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0
            }
        }
    }
}

struct SmokeFailure: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}
