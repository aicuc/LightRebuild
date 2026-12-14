import Foundation

let fixture = """
Login banner
SERVERKEEPER_V1
hostname=testhost
kernel=6.8
cpu_a_total=100
cpu_a_idle=60
cpu_b_total=200
cpu_b_idle=90
mem_total=100
mem_available=25
disk_total=1000
disk_used=400
uptime=90000
load=0.1 0.2 0.3
SERVICE\tnginx
ActiveState=active
SubState=running
LoadState=loaded
SERVICE\tmissing
ActiveState=inactive
SubState=dead
LoadState=not-found
END_SERVERKEEPER_V1
"""
@main struct KeeperTests {
    static func mustThrow(_ action: () throws -> Void) { do { try action(); fatalError("Expected failure") } catch {} }
    static func main() async throws {
        precondition(!KeeperSecrets.validRequestID(UUID().uuidString))
        precondition(KeeperSecrets.validRequestID("askpass-" + UUID().uuidString))
        precondition(!KeeperSecrets.validRequestID("askpass-invalid"))
        var profile = ServerProfile(); profile.host = "example.com"; try profile.validate()
        for host in ["-oProxyCommand=bad", "a;touch /tmp/oops", "$(whoami)", "host\nnext"] { var p = profile; p.host = host; mustThrow { try p.validate() } }
        for unit in ["nginx;reboot", "$(id)", "--system", "a/b", "a\nq"] { precondition(!ServerProfile.validUnit(unit)); mustThrow { _ = try MetricScript.logs(unit: unit) }; mustThrow { _ = try MetricScript.build(units: [unit]) } }
        var changed = profile; changed.host = "other.example"; precondition(changed.needsNewIdentity(comparedTo: profile))
        changed = profile; changed.username = "other"; precondition(changed.needsNewIdentity(comparedTo: profile))
        changed = profile; changed.name = "New label"; precondition(!changed.needsNewIdentity(comparedTo: profile))
        precondition(ServerProfile.validUnit("postgresql@14-main.service"))
        precondition(KeeperPaths.quote("a'b") == "'a'\\''b'")
        let args = KeeperSSH(profile: profile, directory: URL(fileURLWithPath: "/tmp/path with spaces")).arguments(script: "printf '%s' ok")
        precondition(args.contains("StrictHostKeyChecking=yes") && args.contains("GlobalKnownHostsFile=/dev/null") && args.contains("ForwardAgent=no"))
        precondition(args[args.count - 2] == "example.com")
        precondition(args.last == "/bin/sh -c 'printf '\\''%s'\\'' ok'")
        precondition(args.contains("UserKnownHostsFile=\"/tmp/path with spaces/known_hosts_\(profile.id.uuidString)\""))
        let snapshot = try MetricScript.parse(fixture)
        precondition(abs(snapshot.cpuPercent! - 70) < 0.001 && snapshot.memoryPercent == 75 && snapshot.diskPercent == 40)
        precondition(snapshot.services.count == 2 && snapshot.services[0].healthy && snapshot.services[1].load == "not-found")
        precondition(snapshot.uptimeText == "1 天 1 小时")
        mustThrow { _ = try MetricScript.parse(fixture.replacingOccurrences(of: "END_SERVERKEEPER_V1", with: "")) }
        mustThrow { _ = try MetricScript.parse(fixture.replacingOccurrences(of: "mem_total=100", with: "mem_total=nan")) }
        mustThrow { _ = try MetricScript.parse(fixture.replacingOccurrences(of: "disk_used=400", with: "disk_used=1001")) }
        let encoded = try JSONEncoder().encode([profile]); precondition(!String(decoding: encoded, as: UTF8.self).contains("password\":\""))
        let out = try await ProcessRunner.execute("/usr/bin/printf", ["hello\n"], timeout: 3)
        precondition(out.status == 0 && out.text == "hello\n")
        let timed = try await ProcessRunner.execute("/bin/sleep", ["30"], timeout: 0.2)
        precondition(timed.cancelled && timed.timedOut)
        print("ServerKeeper: input/unit validation, quoting, strict SSH options, metric parser/ranges, service state, output and timeout checks passed")
    }
}
