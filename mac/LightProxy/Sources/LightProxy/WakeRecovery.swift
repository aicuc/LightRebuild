import Foundation

struct ResumeSettings: Equatable {
    let tun: Bool
    let systemProxy: Bool
    let mode: String
}

/// Keeps the user's pre-sleep intent independently of core/watchdog state.
@MainActor final class WakeRecovery {
    private(set) var pending: ResumeSettings?
    private(set) var sleeping = false
    private var task: Task<Void, Never>?
    private var generation = 0
    private let delays: [UInt64]
    var recover: ((ResumeSettings) async throws -> Void)?
    var failed: (() -> Void)?

    init(delays: [UInt64] = [2, 4, 8, 15, 30].map { $0 * 1_000_000_000 }) { self.delays = delays }
    func willSleep(settings: ResumeSettings?) {
        task?.cancel(); task = nil; generation += 1
        // Preserve an unfinished recovery through another sleep cycle.
        if let settings { pending = settings }
        sleeping = true
    }
    func didWake() { sleeping = false; networkAvailable() }
    func cancel() { generation += 1; task?.cancel(); task = nil; pending = nil }
    func networkAvailable() {
        guard !sleeping, task == nil, let settings = pending else { return }
        let token = generation
        task = Task { [weak self] in
            guard let self else { return }
            defer { if self.generation == token { self.task = nil } }
            for delay in self.delays {
                do { try await Task.sleep(nanoseconds: delay) } catch { return }
                guard !Task.isCancelled, self.generation == token else { return }
                do {
                    guard let recover = self.recover else { return }
                    try await recover(settings)
                    guard !Task.isCancelled, self.generation == token else { return }
                    self.pending = nil
                    return
                } catch { /* Wi-Fi and TUN may need several seconds after wake. */ }
            }
            if !Task.isCancelled, self.generation == token { self.failed?() }
        }
    }
}
