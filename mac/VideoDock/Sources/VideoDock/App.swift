import SwiftUI
import AVKit

@main
struct VideoDockApp: App {
    @StateObject private var model = VideoModel()
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    var body: some Scene {
        WindowGroup("拾影 · VideoDock") { ContentView(model: model).onAppear {
            delegate.model = model
            let args = ProcessInfo.processInfo.arguments
            if let i = args.firstIndex(of: "--play-file"), args.indices.contains(i + 1) {
                let file = URL(fileURLWithPath: args[i + 1])
                if FileManager.default.fileExists(atPath: file.path) { model.savedFile = file; model.play() }
            }
        } }
            .defaultSize(width: 980, height: 780)
            .commands { CommandGroup(replacing: .newItem) {} }
    }
}
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    weak var model: VideoModel?
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if model?.busy == true {
            let alert = NSAlert()
            alert.messageText = "结束当前任务并退出？"
            alert.informativeText = "尚未下载完成的文件会保留在本次下载目录。"
            alert.addButton(withTitle: "继续下载")
            alert.addButton(withTitle: "结束并退出")
            if alert.runModal() == .alertFirstButtonReturn { return .terminateCancel }
            model?.cancel()
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { NSApp.reply(toApplicationShouldTerminate: true) }
            return .terminateLater
        }
        return .terminateNow
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

struct ContentView: View {
    @ObservedObject var model: VideoModel
    private let accent = Color(red: 0.20, green: 0.40, blue: 0.35)
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("拾影").font(.system(size: 34, weight: .semibold, design: .rounded))
                        Text("一个链接，把视频留在 Mac。").font(.title3).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Text("VideoDock / yt-dlp").font(.caption.monospaced()).foregroundStyle(.secondary).padding(.top, 12)
                }
                VStack(alignment: .leading, spacing: 14) {
                    Text("视频链接").font(.headline)
                    HStack(spacing: 12) {
                        TextField("https://www.youtube.com/watch?v=…", text: $model.input)
                            .textFieldStyle(.roundedBorder).controlSize(.large)
                            .onSubmit { model.parse() }.disabled(model.busy)
                        Button("解析链接", systemImage: "sparkle.magnifyingglass") { model.parse() }
                            .buttonStyle(.borderedProminent).controlSize(.large).disabled(model.busy || model.input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                    Text("支持 yt-dlp 可解析的公开视频链接，例如 YouTube、腾讯视频、爱奇艺等；具体可用性以解析结果为准。")
                        .font(.caption).foregroundStyle(.secondary)
                    HStack(spacing: 10) {
                        Picker("浏览器登录状态", selection: $model.browser) {
                            ForEach(BrowserSession.allCases) { browser in Text(browser.rawValue).tag(browser) }
                        }.frame(width: 300).disabled(model.busy)
                        Text("可选；仅在手动选择后读取本机 Cookie，可能请求钥匙串授权。").font(.caption2).foregroundStyle(.secondary)
                    }
                    if let info = model.info {
                        Divider()
                        HStack(alignment: .top) {
                            Image(systemName: "film.stack").font(.title2).foregroundStyle(accent).padding(.top, 3)
                            VStack(alignment: .leading, spacing: 6) {
                                Text(info.title).font(.headline).textSelection(.enabled)
                                Text("\(info.extractor ?? "视频") · \(info.durationText)").font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                        }
                    }
                }.padding(22).background(.background, in: RoundedRectangle(cornerRadius: 16))
                HStack(spacing: 18) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("清晰度上限").font(.caption).foregroundStyle(.secondary)
                        Picker("清晰度", selection: $model.quality) { ForEach(Quality.allCases) { q in Text(q.rawValue).tag(q) } }
                            .labelsHidden().frame(width: 135).disabled(model.busy)
                    }
                    VStack(alignment: .leading, spacing: 5) {
                        Text("保存位置").font(.caption).foregroundStyle(.secondary)
                        Button { model.chooseFolder() } label: { Label(model.folder.lastPathComponent, systemImage: "folder") }.disabled(model.busy)
                            .help(model.folder.path)
                    }
                    Spacer()
                    if model.busy { Button("取消", role: .cancel) { model.cancel() } }
                    Button("下载视频", systemImage: "arrow.down.to.line") { model.download(playWhenFinished: false) }.disabled(!model.canDownload)
                    Button("下载并播放", systemImage: "play.fill") { model.download(playWhenFinished: true) }
                        .buttonStyle(.borderedProminent).disabled(!model.canDownload)
                }
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .top) {
                        if model.busy { ProgressView().controlSize(.small) }
                        Text(model.status).font(.callout).textSelection(.enabled)
                        Spacer()
                        if !model.transfer.isEmpty { Text(model.transfer).font(.caption.monospaced()).foregroundStyle(.secondary) }
                    }
                    if model.busy { if let progress = model.progress { ProgressView(value: progress) } else { ProgressView() } }
                    if let error = model.error { Text(error).font(.callout).foregroundStyle(.red).textSelection(.enabled) }
                }
                VStack(spacing: 0) {
                    if let player = model.player {
                        NativePlayerView(player: player).frame(minHeight: 300, idealHeight: 360)
                    } else {
                        VStack(spacing: 12) {
                            Image(systemName: model.savedFile == nil ? "play.rectangle" : "checkmark.circle").font(.system(size: 42, weight: .ultraLight))
                            Text(model.savedFile == nil ? "视频将在这里播放" : "视频已保存到 Mac").font(.headline)
                            Text("「下载并播放」会先获取完整视频，再在这里开始播放。").font(.caption).foregroundStyle(.secondary)
                        }.foregroundStyle(.secondary).frame(maxWidth: .infinity).frame(height: 240)
                    }
                    if model.savedFile != nil {
                        HStack {
                            Button("播放", systemImage: "play.fill") { model.play() }
                            Button("在 Finder 中显示", systemImage: "folder") { model.reveal() }
                            Spacer()
                            Button("用其他播放器打开", systemImage: "arrow.up.forward.app") { model.openExternally() }
                        }.padding(14)
                    }
                    if let error = model.playbackError { Text(error).font(.caption).foregroundStyle(.orange).padding(14) }
                }.background(.background, in: RoundedRectangle(cornerRadius: 16)).clipShape(RoundedRectangle(cornerRadius: 16))
                DisclosureGroup("任务日志", isExpanded: $model.showLog) {
                    ScrollView { Text(model.log.isEmpty ? "暂无日志" : model.log).font(.system(size: 11, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(10) }.frame(height: 150)
                    HStack { Button("打开本次下载目录") { model.reveal() }; Spacer() }
                }.font(.caption).foregroundStyle(.secondary)
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "info.circle")
                    Text("仅下载你有权保存的内容。不提供 DRM 解密或付费权限绕过；登录、地区限制和站点变动可能导致解析失败。一次处理一个视频，暂不支持直播与播放列表。浏览器登录状态不会上传到本站。")
                }.font(.caption).foregroundStyle(.secondary)
            }.padding(30)
        }.background(Color(nsColor: .windowBackgroundColor)).tint(accent).frame(minWidth: 840, minHeight: 660)
    }
}

// Use AVKit directly: avoids SwiftUI overlay player superclass resolution issues.
struct NativePlayerView: NSViewRepresentable {
    let player: AVPlayer
    func makeNSView(context: Context) -> AVPlayerView {
        let view = AVPlayerView()
        view.controlsStyle = .floating
        view.player = player
        return view
    }
    func updateNSView(_ view: AVPlayerView, context: Context) { view.player = player }
    static func dismantleNSView(_ view: AVPlayerView, coordinator: ()) { view.player?.pause(); view.player = nil }
}
