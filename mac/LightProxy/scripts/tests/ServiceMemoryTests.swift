import Foundation
import Darwin
import Security

// Compiled only by test-service-memory.sh. Never uses the live service socket,
// proxy configuration, administrator rights, or external network.
enum ServiceMemoryTests {
    static func footprint() throws -> UInt64 {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout.size(ofValue: info) / MemoryLayout<integer_t>.size)
        let result = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        guard result == KERN_SUCCESS else { throw WireError.unavailable }
        return info.phys_footprint
    }

    static func run(authenticate: @escaping (pid_t, String) -> Bool,
                    iteration: (() throws -> Void) throws -> Void) throws {
        let hash: String = try autoreleasepool {
            var own: SecCode?
            guard SecCodeCopySelf([], &own) == errSecSuccess, let own else { throw WireError.untrustedPeer }
            var code: SecStaticCode?
            guard SecCodeCopyStaticCode(own, [], &code) == errSecSuccess, let code else { throw WireError.untrustedPeer }
            var information: CFDictionary?
            guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &information) == errSecSuccess,
                  let info = information as? [String: Any], let unique = info[kSecCodeInfoUnique as String] as? Data else { throw WireError.untrustedPeer }
            return unique.map { String(format: "%02x", $0) }.joined()
        }
        // Large enough to expose temporary-object accumulation but bounded so an
        // unpooled control cannot exhaust the user's already constrained memory.
        let payload = try autoreleasepool {
            try JSONSerialization.data(withJSONObject: ["proxies": (0..<32).map {
                ["name": "test-node-\($0)", "type": "Selector", "all": ["DIRECT", "test-route"], "now": "DIRECT"]
            }, "uploadTotal": 12345, "downloadTotal": 67890])
        }
        let unpooled = CommandLine.arguments.contains("--unpooled")
        let rejectedHash = String(repeating: "0", count: 40)
        let request = { () throws -> Void in
            var pair: [Int32] = [0, 0]
            guard socketpair(AF_UNIX, SOCK_STREAM, 0, &pair) == 0 else { throw WireError.unavailable }
            defer { close(pair[0]); close(pair[1]) }
            // Exercise production peer identity, code-signature checks, JSON
            // framing, both success and rejected authentication paths.
            _ = try ServiceWire.peer(pair[0])
            precondition(authenticate(getpid(), hash))
            precondition(!authenticate(getpid(), rejectedHash))
            try ServiceWire.send(["action": "heartbeat"], fd: pair[0])
            let heartbeat = try ServiceWire.read(fd: pair[1])
            precondition(heartbeat["action"] as? String == "heartbeat")
            let snapshot = try JSONSerialization.jsonObject(with: payload) as! [String: Any]
            try ServiceWire.send(["ok": true, "result": snapshot], fd: pair[1])
            let response = try ServiceWire.read(fd: pair[0])
            precondition(response["ok"] as? Bool == true)
            do { try ServiceWire.send(["invalid": stat()], fd: pair[0]); preconditionFailure("Invalid JSON accepted") }
            catch WireError.invalidResponse { }
        }
        func step() throws {
            if unpooled { try request() } else { try iteration(request) }
        }
        for _ in 0..<200 { try step() }
        let initial = try footprint()
        var peak = initial
        for batch in 1...4 {
            for _ in 0..<1000 { try step() }
            let measured = try footprint()
            peak = max(peak, measured)
            print("batch=\(batch) requests=\(batch * 1000) footprint_MiB=\(measured / 1_048_576)")
            fflush(stdout)
        }
        let growth = peak - initial
        print("mode=\(unpooled ? "unpooled-control" : "pooled") warmup_MiB=\(initial / 1_048_576) growth_MiB=\(growth / 1_048_576)")
        if !unpooled {
            guard growth < 24 * 1_048_576 else {
                fputs("FAIL: request memory grows beyond 24 MiB after warmup\n", stderr)
                exit(1)
            }
            print("PASS: bounded footprint across 4000 authenticated IPC workloads")
        }
    }
}
