import Foundation
private enum Failure: Error { case activate, commit, recover }
@main struct SubscriptionRecoveryTests {
    @MainActor static func main() async throws {
        var live = "old", saved = "old", rollbacks = 0
        do {
            try await SubscriptionUpdate.apply(activate: { live = "candidate"; throw Failure.activate }, commit: { saved = "new" }, rollback: { live = "old"; rollbacks += 1 })
            fatalError("Failed candidate accepted")
        } catch Failure.activate {}
        precondition(live == "old" && saved == "old" && rollbacks == 1)
        do {
            try await SubscriptionUpdate.apply(activate: { live = "candidate" }, commit: { throw Failure.commit }, rollback: { live = "old"; rollbacks += 1 })
            fatalError("Failed save accepted")
        } catch Failure.commit {}
        precondition(live == "old" && saved == "old" && rollbacks == 2)
        let cancelled = Task { @MainActor in
            do {
                try await SubscriptionUpdate.apply(activate: { live = "candidate"; try await Task.sleep(nanoseconds: 5_000_000_000) }, commit: { saved = "new" }, rollback: {
                    try Task.checkCancellation() // recovery must NOT inherit cancellation
                    live = "old"; rollbacks += 1
                })
                fatalError("Cancelled update accepted")
            } catch is CancellationError {}
        }
        try await Task.sleep(nanoseconds: 10_000_000); cancelled.cancel()
        try await cancelled.value
        precondition(live == "old" && saved == "old" && rollbacks == 3)
        try await SubscriptionUpdate.apply(activate: { live = "new" }, commit: { precondition(live == "new"); saved = "new" }, rollback: { fatalError("Successful update rolled back") })
        precondition(live == "new" && saved == "new")
        do {
            try await SubscriptionUpdate.apply(activate: { throw Failure.activate }, commit: {}, rollback: { throw Failure.recover })
            fatalError("Rollback failure hidden")
        } catch is SubscriptionRollbackFailure {}
        print("PASS: activation failure, persistence failure, cancellation, commit ordering and explicit rollback failure")
    }
}
