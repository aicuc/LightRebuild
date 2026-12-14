import Foundation
@main struct Smoke {
 static func main() throws {
    let tools = URL(fileURLWithPath: CommandLine.arguments[1])
    let folder = URL(fileURLWithPath: CommandLine.arguments[2])
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let url = "https://media.w3.org/2010/05/sintel/trailer.mp4"
    let info = try ProcessTask().run(executable: tools.appendingPathComponent("task-host"), arguments: [tools.appendingPathComponent("yt-dlp").path] + Commands.info(url: url, toolDirectory: tools), timeout: 120, grouped: true) { line in
        if !line.hasPrefix("{") { print(line) }
    }
    print("INFO STATUS", info.status, "CANCELLED", info.cancelled, "LINES", info.lines.count)
    for line in info.lines where !line.hasPrefix("{") { print("INFO LOG:",line) }
    fflush(stdout)
    guard info.status == 0, let raw = info.lines.last(where: {$0.hasPrefix("{")}), let data = raw.data(using: .utf8) else { print("Metadata extraction failed"); exit(1) }
    let metadata = try JSONDecoder().decode(VideoInfo.self, from: data)
    print("METADATA OK:", metadata.title)
    let result = try ProcessTask().run(executable: tools.appendingPathComponent("task-host"), arguments: [tools.appendingPathComponent("yt-dlp").path] + Commands.download(url: url, folder: folder, quality: .standard, toolDirectory: tools), timeout: 180, grouped: true) { line in
        if !line.hasPrefix("VD_PROGRESS:") { print(line) }
    }
    guard result.status == 0, let output = result.lines.compactMap({Commands.outputURL(line: $0, folder: folder)}).last else { print("Download failed",result.status,result.lines.suffix(10)); exit(1) }
    let attrs = try FileManager.default.attributesOfItem(atPath: output.path)
    print("DOWNLOAD OK:", output.lastPathComponent, attrs[.size] ?? "unknown")
 }
}
