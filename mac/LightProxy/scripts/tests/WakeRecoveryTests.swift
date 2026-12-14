import Foundation

private enum Retry: Error { case offline }
@main struct WakeRecoveryTests {
    @MainActor static func main() async throws {
        let settings = ResumeSettings(tun: true, systemProxy: true, mode: "global")
        let recovery = WakeRecovery(delays: [1_000_000, 1_000_000, 1_000_000])
        var attempts = 0
        recovery.recover = { actual in
            precondition(actual == settings, "Sleep settings lost")
            attempts += 1
            if attempts < 2 { throw Retry.offline }
        }
        recovery.willSleep(settings: settings)
        recovery.networkAvailable()
        try await Task.sleep(nanoseconds: 10_000_000)
        precondition(attempts == 0, "Must not resume during sleep")
        recovery.didWake()
        recovery.networkAvailable() // duplicate events must not create parallel restarts
        try await Task.sleep(nanoseconds: 60_000_000)
        precondition(attempts == 2 && recovery.pending == nil)
        recovery.willSleep(settings: settings)
        recovery.didWake()
        recovery.cancel() // explicit user stop takes precedence
        try await Task.sleep(nanoseconds: 30_000_000)
        precondition(attempts == 2 && recovery.pending == nil)
        let lateNetwork = WakeRecovery(delays: [1_000_000])
        var online = false
        lateNetwork.recover = { _ in
            guard online else { throw Retry.offline }
            attempts += 1
        }
        lateNetwork.willSleep(settings: settings); lateNetwork.didWake()
        try await Task.sleep(nanoseconds: 30_000_000)
        precondition(lateNetwork.pending == settings)
        online = true; lateNetwork.networkAvailable()
        try await Task.sleep(nanoseconds: 30_000_000)
        precondition(lateNetwork.pending == nil && attempts == 3)
        lateNetwork.willSleep(settings: nil); lateNetwork.didWake()
        try await Task.sleep(nanoseconds: 10_000_000)
        precondition(attempts == 3, "Stopped proxy must stay stopped")
        print("PASS: wake retries, preserved TUN/proxy/mode, event coalescing, manual stop, delayed Wi-Fi and stopped state")
    }
}
