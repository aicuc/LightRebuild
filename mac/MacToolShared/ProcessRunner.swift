import Foundation
import Darwin

struct CommandOutput: Sendable {
    let data: Data
    let status: Int32
    let cancelled: Bool
    let timedOut: Bool
    var text: String { String(decoding: data, as: UTF8.self) }
}
enum ToolError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case .message(let text) = self { return text }; return nil }
}
final class ProcessRunner: @unchecked Sendable {
    private let lock = NSLock()
    private var process: Process?
    private var cancelled = false
    private var timedOut = false
    func cancel(timeout: Bool = false) {
        lock.lock(); cancelled = true; timedOut = timedOut || timeout
        let p = process; lock.unlock()
        if let p, p.isRunning {
            p.terminate()
            DispatchQueue.global().asyncAfter(deadline: .now() + 2) { [weak p] in if let p, p.isRunning { kill(p.processIdentifier, SIGKILL) } }
        }
    }
    func run(_ executable: String, _ arguments: [String], environment: [String: String] = [:], timeout: Double = 30) throws -> CommandOutput {
        let p = Process(), pipe = Pipe()
        p.executableURL = URL(fileURLWithPath: executable); p.arguments = arguments
        p.standardOutput = pipe; p.standardError = pipe; p.standardInput = FileHandle.nullDevice
        p.environment = ProcessInfo.processInfo.environment.merging(environment) { _, new in new }
        lock.lock()
        if cancelled { lock.unlock(); throw CancellationError() }
        do { try p.run(); process = p; lock.unlock() } catch { lock.unlock(); throw error }
        try? pipe.fileHandleForWriting.close()
        let deadline = DispatchWorkItem { [weak self] in self?.cancel(timeout: true) }
        DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: deadline)
        defer { deadline.cancel(); try? pipe.fileHandleForReading.close() }
        var result = Data()
        while true {
            let data = pipe.fileHandleForReading.availableData
            if data.isEmpty { break }
            if result.count + data.count <= 1_048_576 { result.append(data) }
            else { cancel(); break }
        }
        p.waitUntilExit()
        lock.lock(); defer { lock.unlock() }
        process = nil
        return CommandOutput(data: result, status: p.terminationStatus, cancelled: cancelled, timedOut: timedOut)
    }
    static func execute(_ executable: String, _ arguments: [String], environment: [String: String] = [:], timeout: Double = 30) async throws -> CommandOutput {
        let runner = ProcessRunner()
        return try await withTaskCancellationHandler {
            try await Task.detached(priority: .userInitiated) { try runner.run(executable, arguments, environment: environment, timeout: timeout) }.value
        } onCancel: { runner.cancel() }
    }
}
