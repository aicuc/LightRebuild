import SwiftUI
import AVKit

@MainActor
final class VideoModel: ObservableObject {
    @Published var input = ""
    @Published var showLog = false
    @Published var info: VideoInfo?
    @Published var quality: Quality = .high
    @Published var browser: BrowserSession = .none
    @Published var folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first!
    @Published var busy = false
    @Published var status = "粘贴一个视频链接，开始解析。"
    @Published var error: String?
    @Published var progress: Double?
    @Published var transfer = ""
    @Published var log = ""
    @Published var savedFile: URL?
    @Published var player: AVPlayer?
    @Published var playbackError: String?
    private var task: ProcessTask?
    private var token = UUID()
    private var parsedURL: String?
    private var runFolder: URL?
    private var playbackObservation: NSKeyValueObservation?

    var toolDirectory: URL { Bundle.main.resourceURL!.appendingPathComponent("Tools", isDirectory: true) }
    var toolsReady: Bool { ["yt-dlp", "ffmpeg", "ffprobe", "deno", "task-host"].allSatisfy { FileManager.default.isExecutableFile(atPath: toolDirectory.appendingPathComponent($0).path) } }
    var canDownload: Bool { !busy && info != nil && parsedURL == (try? Commands.validatedURL(input)) }

    func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.directoryURL = folder
        panel.prompt = "保存到这里"
        if panel.runModal() == .OK, let selected = panel.url { folder = selected }
    }

    func appendLog(_ line: String) {
        guard !line.hasPrefix("{"), !line.hasPrefix("VD_PROGRESS:"), !line.hasPrefix("VD_FILE:") else { return }
        log += String(line.prefix(2000)) + "\n"
        if log.count > 24_000 { log = String(log.suffix(20_000)) }
    }

    func receive(_ line: String, id: UUID) {
        guard token == id, busy else { return }
        if line.hasPrefix("VD_PROGRESS:") {
            let parts = line.dropFirst(12).components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
            if let first = parts.first, let value = Double(first.replacingOccurrences(of: "%", with: "")), value.isFinite {
                progress = min(1, max(0, value / 100))
                status = value >= 100 ? "正在合并与整理视频…" : "正在下载视频…"
            }
            if parts.count == 3 { transfer = "\(parts[1]) · 剩余 \(parts[2])" }
        } else { appendLog(line) }
    }

    func start(arguments: [String], timeout: Double, completion: @escaping @MainActor (RunResult) -> Void) {
        guard toolsReady else { error = InputError.missingTools.localizedDescription; return }
        error = nil
        busy = true
        progress = nil
        transfer = ""
        let id = UUID(), runner = ProcessTask(), executable = toolDirectory.appendingPathComponent("task-host"), engine = toolDirectory.appendingPathComponent("yt-dlp").path
        token = id
        task = runner
        let receiver = self
        Task { [weak self] in
            do {
                let result = try await Task.detached(priority: .userInitiated) {
                    try runner.run(executable: executable, arguments: [engine] + arguments, timeout: timeout, grouped: true) { line in
                        Task { @MainActor in receiver.receive(line, id: id) }
                    }
                }.value
                guard let self, self.token == id else { return }
                self.busy = false
                self.task = nil
                if result.cancelled {
                    self.status = result.timedOut ? "任务超时" : "已取消"
                    self.transfer = ""
                    self.progress = nil
                    self.error = result.timedOut ? "连接或处理时间过长，请检查网络后重试。" : nil
                    if let dir = self.runFolder { self.status += "，未完成文件保留在本次下载目录。"; self.appendLog("未完成目录：\(dir.path)") }
                } else if result.status != 0 {
                    self.status = "处理未完成"
                    let detail = result.lines.last(where: { $0.contains("ERROR:") }) ?? "站点未返回可用视频。"
                    self.error = String(detail.prefix(1000)) + "\n请检查视频是否公开、网络是否可达；若站点要求登录，可手动选择读取本机浏览器登录状态后重新解析。地区或 DRM 限制仍可能导致失败。"
                } else { completion(result) }
            } catch {
                guard let self, self.token == id else { return }
                self.busy = false; self.task = nil; self.status = "无法启动任务"; self.error = error.localizedDescription
            }
        }
    }

    func parse() {
        guard !busy else { return }
        do {
            let url = try Commands.validatedURL(input)
            guard toolsReady else { throw InputError.missingTools }
            info = nil; parsedURL = nil; runFolder = nil; log = ""
            status = "正在解析视频链接…"
            start(arguments: Commands.info(url: url, toolDirectory: toolDirectory, browser: browser), timeout: 120) { [weak self] result in
                guard let self else { return }
                guard let raw = result.lines.last(where: { $0.hasPrefix("{") }), let data = raw.data(using: .utf8),
                      let info = try? JSONDecoder().decode(VideoInfo.self, from: data) else {
                    self.error = "无法读取视频信息，请查看日志。"; self.status = "解析失败"; return
                }
                guard info.type != "playlist", info.type != "multi_video" else { self.error = "请输入单个视频的页面链接，暂不支持播放列表。"; self.status = "请使用单个视频链接"; return }
                guard info.isLive != true else { self.error = InputError.live.localizedDescription; self.status = "正在直播的视频暂不支持"; return }
                self.info = info; self.parsedURL = url; self.status = "解析完成，选择下载或播放。"
            }
        } catch { self.error = error.localizedDescription }
    }

    func download(playWhenFinished: Bool) {
        guard canDownload, let url = parsedURL else { return }
        do {
            guard toolsReady else { throw InputError.missingTools }
            let date = DateFormatter(); date.dateFormat = "yyyyMMdd-HHmmss"
            let destination = folder.appendingPathComponent("VideoDock-\(date.string(from: Date()))-\(UUID().uuidString.prefix(6))", isDirectory: true)
            try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: false)
            runFolder = destination
            savedFile = nil; player?.pause(); player = nil; playbackError = nil; log = ""; status = "正在准备下载…"
            start(arguments: Commands.download(url: url, folder: destination, quality: quality, toolDirectory: toolDirectory, browser: browser), timeout: 7200) { [weak self] result in
                guard let self else { return }
                guard let file = result.lines.compactMap({ Commands.outputURL(line: $0, folder: destination) }).last,
                      FileManager.default.fileExists(atPath: file.path) else {
                    self.status = "下载未完成"; self.error = InputError.invalidOutput.localizedDescription; return
                }
                self.savedFile = file; self.progress = 1; self.transfer = ""; self.status = "已保存：\(file.lastPathComponent)"
                if playWhenFinished { self.play() }
            }
        } catch { self.error = error.localizedDescription }
    }

    func play() {
        guard let file = savedFile else { return }
        player?.pause()
        playbackError = nil
        let item = AVPlayerItem(url: file)
        playbackObservation = item.observe(\.status, options: [.new]) { [weak self] item, _ in
            guard item.status == .failed else { return }
            Task { @MainActor [weak self] in self?.playbackError = "系统播放器不支持此视频编码，可点击「用其他播放器打开」。文件已下载完成。" }
        }
        let player = AVPlayer(playerItem: item)
        self.player = player
        player.play()
    }
    func cancel() { status = "正在取消…"; task?.cancel() }
    func reveal() {
        if let savedFile { NSWorkspace.shared.activateFileViewerSelecting([savedFile]) }
        else if let runFolder { NSWorkspace.shared.open(runFolder) }
        else { NSWorkspace.shared.open(folder) }
    }
    func openExternally() { if let savedFile { NSWorkspace.shared.open(savedFile) } }
}
