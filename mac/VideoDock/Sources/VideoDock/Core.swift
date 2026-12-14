import Foundation
import Darwin

struct VideoInfo: Decodable, Sendable {
    let title: String
    let duration: Double?
    let extractor: String?
    let isLive: Bool?
    let type: String?
    enum CodingKeys: String, CodingKey { case title, duration, extractor; case type = "_type"; case isLive = "is_live" }
    var durationText: String {
        guard let duration, duration.isFinite, duration >= 0 else { return "时长未知" }
        let seconds = Int(min(duration, 360_000_000))
        return seconds >= 3600 ? String(format: "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60) : String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}

enum BrowserSession: String, CaseIterable, Identifiable, Sendable {
    case none = "不读取登录状态", chrome = "Chrome", safari = "Safari", firefox = "Firefox"
    var id: String { rawValue }
    var arguments: [String] { self == .none ? [] : ["--cookies-from-browser", rawValue.lowercased()] }
}

enum Quality: String, CaseIterable, Identifiable {
    case standard = "720p", high = "1080p", best = "最佳画质"
    var id: String { rawValue }
    var format: String {
        let limit = self == .standard ? "[height<=?720]" : self == .high ? "[height<=?1080]" : ""
        // Prefer H.264 / AAC for native playback, while retaining a fallback.
        return "bv\(limit)[ext=mp4][vcodec^=avc1]+ba[ext=m4a]/b\(limit)[ext=mp4]/bv\(limit)+ba/b\(limit)"
    }
}

enum InputError: LocalizedError {
    case invalidURL, live, missingTools, invalidOutput
    var errorDescription: String? {
        switch self {
        case .invalidURL: "请输入完整的 http:// 或 https:// 视频链接（不包含账号密码）。"
        case .live: "当前版本只下载点播视频，不支持正在直播的内容。"
        case .missingTools: "应用组件不完整，请从下载站重新安装。"
        case .invalidOutput: "未找到下载完成的文件，请查看任务日志。"
        }
    }
}

struct Commands {
    static func validatedURL(_ input: String) throws -> String {
        let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard value.count <= 8192, !value.contains(where: { $0.isWhitespace || $0.isNewline }),
              let parts = URLComponents(string: value), let scheme = parts.scheme?.lowercased(),
              ["https", "http"].contains(scheme), let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil else { throw InputError.invalidURL }
        return value
    }
    static func base(toolDirectory: URL) -> [String] {
        ["--ignore-config", "--no-plugin-dirs", "--no-remote-components", "--no-playlist", "--playlist-items", "1", "--no-cache-dir", "--no-colors",
         "--socket-timeout", "25", "--retries", "3", "--fragment-retries", "3",
         "--js-runtimes", "deno:\(toolDirectory.appendingPathComponent("deno").path)",
         "--ffmpeg-location", toolDirectory.path]
    }
    static func info(url: String, toolDirectory: URL, browser: BrowserSession = .none) -> [String] {
        base(toolDirectory: toolDirectory) + browser.arguments + ["--skip-download", "--dump-single-json", "--", url]
    }
    static func download(url: String, folder: URL, quality: Quality, toolDirectory: URL, browser: BrowserSession = .none) -> [String] {
        base(toolDirectory: toolDirectory) + browser.arguments + ["--newline", "--progress", "--downloader", "native", "--no-overwrites",
        "--windows-filenames", "--max-filesize", "20G", "--format", quality.format,
        "--merge-output-format", "mp4/mkv", "--paths", folder.path,
        "--output", "%(title).150B [%(id).60B].%(ext)s",
        "--print", "after_move:VD_FILE:%(filepath)j",
        "--progress-template", "download:VD_PROGRESS:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s",
        "--", url]
    }
    static func outputURL(line: String, folder: URL) -> URL? {
        guard line.hasPrefix("VD_FILE:"), let data = String(line.dropFirst(8)).data(using: .utf8),
              let path = try? JSONDecoder().decode(String.self, from: data) else { return nil }
        let file = URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath()
        let parent = folder.standardizedFileURL.resolvingSymlinksInPath().path + "/"
        guard file.path.hasPrefix(parent), ["mp4", "mkv", "webm", "mov", "m4v", "flv", "ts", "ogg"].contains(file.pathExtension.lowercased()) else { return nil }
        return file
    }
}

struct RunResult: Sendable { let status: Int32; let cancelled: Bool; let timedOut: Bool; let lines: [String] }

final class ProcessTask: @unchecked Sendable {
    private let lock = NSLock()
    private var process: Process?
    private var cancelled = false
    private var timedOut = false
    private var grouped = false

    func cancel(timeout: Bool = false) {
        lock.lock()
        cancelled = true
        timedOut = timedOut || timeout
        let proc = process
        let running = proc?.isRunning == true
        let group = grouped
        lock.unlock()
        if running, let proc {
            if group { kill(-proc.processIdentifier, SIGINT) } else { proc.interrupt() }
            DispatchQueue.global().asyncAfter(deadline: .now() + 2) { [weak self, weak proc] in
                guard let self, let proc else { return }
                self.lock.lock()
                defer { self.lock.unlock() }
                if group { kill(-proc.processIdentifier, SIGKILL) } else if proc.isRunning { kill(proc.processIdentifier, SIGKILL) }
            }
        }
    }

    func run(executable: URL, arguments: [String], timeout: Double, grouped: Bool = false,
             onLine: @escaping @Sendable (String) -> Void) throws -> RunResult {
        let proc = Process(), pipe = Pipe()
        proc.executableURL = executable
        proc.arguments = arguments
        proc.standardInput = FileHandle.nullDevice
        proc.standardOutput = pipe
        proc.standardError = pipe
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = executable.deletingLastPathComponent().path + ":/usr/bin:/bin:/usr/sbin:/sbin"
        env["PYTHONUNBUFFERED"] = "1"
        proc.environment = env
        lock.lock()
        if cancelled { lock.unlock(); return RunResult(status: -1, cancelled: true, timedOut: false, lines: []) }
        do { try proc.run(); process = proc; self.grouped = grouped; lock.unlock() }
        catch { lock.unlock(); throw error }
        try? pipe.fileHandleForWriting.close()
        let timer = DispatchWorkItem { [weak self] in self?.cancel(timeout: true) }
        DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: timer)
        defer { timer.cancel(); try? pipe.fileHandleForReading.close() }
        var lines: [String] = []
        func emit(_ line: String) {
            lines.append(line)
            if lines.count > 1500 { lines.removeFirst() }
            onLine(line)
        }
        var pending = Data()
        while true {
            let data = pipe.fileHandleForReading.availableData
            if data.isEmpty { break }
            pending.append(data)
            while let index = pending.firstIndex(of: 10) {
                emit(String(decoding: pending[..<index], as: UTF8.self).trimmingCharacters(in: .newlines))
                pending.removeSubrange(...index)
            }
            if pending.count > 16_777_216 { cancel(); pending.removeAll(); emit("ERROR: 解析结果超出大小限制。") }
        }
        if !pending.isEmpty { emit(String(decoding: pending, as: UTF8.self)) }
        proc.waitUntilExit()
        lock.lock()
        let result = RunResult(status: proc.terminationStatus, cancelled: cancelled, timedOut: timedOut, lines: lines)
        process = nil
        lock.unlock()
        return result
    }
}
