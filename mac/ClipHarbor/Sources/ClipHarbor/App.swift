import SwiftUI
import AppKit
import Carbon
import CryptoKit

@main
struct ClipHarborEntry {
    @MainActor static func main() {
        let application = NSApplication.shared
        let delegate = ClipDelegate()
        application.delegate = delegate
        application.setActivationPolicy(CommandLine.arguments.contains("--snapshot") ? .prohibited : .regular)
        application.run()
        withExtendedLifetime(delegate) {}
    }
}
@MainActor
final class ClipDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuDelegate {
    var model: ClipModel!
    var window: NSWindow!
    var statusItem: NSStatusItem!
    var hotkey: EventHotKeyRef?
    var eventHandler: EventHandlerRef?
    var pauseMenu: NSMenuItem!
    var previewDirectory: URL?
    func applicationDidFinishLaunching(_ notification: Notification) {
        let args = CommandLine.arguments
        let snapshotIndex = args.firstIndex(of: "--snapshot")
        if snapshotIndex != nil {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent("clipharbor-preview-" + UUID().uuidString)
            previewDirectory = directory
            do {
                model = ClipModel(vaultOverride: try ClipVault(directory: directory, key: SymmetricKey(size: .bits256)), skipTimer: true)
                model.entries = [ClipEntry(kind: .text, content: Data("把重复的小事，交给轻巧的工具。\n\n支持搜索、收藏和复制并返回。".utf8), date: Date(), source: "界面示例", pinned: true), ClipEntry(kind: .text, content: Data("https://tools.aihhhh.cn".utf8), date: Date().addingTimeInterval(-600), source: "界面示例")]
                model.selectedID = model.entries.first?.id; model.status = "界面示例 · 暂停记录"
            } catch { exit(2) }
        } else { model = ClipModel() }
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 980, height: 680), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "拾贴 · 剪贴板历史"; window.minSize = NSSize(width: 820, height: 560); window.center(); window.delegate = self
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: ClipView(model: model))
        if let index = snapshotIndex, args.indices.contains(index + 1) { snapshotOwnView(window, to: args[index + 1]); return }
        let mainMenu = NSMenu(), appMenu = NSMenu(), appItem = NSMenuItem()
        mainMenu.addItem(appItem); appItem.submenu = appMenu
        appMenu.addItem(withTitle: "关于拾贴", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator()); appMenu.addItem(withTitle: "退出拾贴", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = NSMenu(), editItem = NSMenuItem(); editItem.title = "编辑"; editItem.submenu = edit; mainMenu.addItem(editItem)
        for (title, action, key) in [("复制", #selector(NSText.copy(_:)), "c"), ("粘贴", #selector(NSText.paste(_:)), "v"), ("全选", #selector(NSText.selectAll(_:)), "a"), ("剪切", #selector(NSText.cut(_:)), "x")] { edit.addItem(withTitle: title, action: action, keyEquivalent: key) }
        NSApp.mainMenu = mainMenu
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = NSImage(systemSymbolName: "doc.on.clipboard", accessibilityDescription: "拾贴历史")
        let menu = NSMenu(); menu.delegate = self
        let show = menu.addItem(withTitle: "显示历史  ⌥⌘V", action: #selector(showWindow), keyEquivalent: ""); show.target = self
        pauseMenu = menu.addItem(withTitle: "开始记录", action: #selector(toggle), keyEquivalent: ""); pauseMenu.target = self
        let settings = menu.addItem(withTitle: "设置", action: #selector(settings), keyEquivalent: ""); settings.target = self
        menu.addItem(.separator()); menu.addItem(withTitle: "退出拾贴", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        statusItem.menu = menu
        var eventType = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let installed = InstallEventHandler(GetApplicationEventTarget(), { _, _, data in
            guard let data else { return OSStatus(eventNotHandledErr) }
            let delegate = Unmanaged<ClipDelegate>.fromOpaque(data).takeUnretainedValue()
            DispatchQueue.main.async { delegate.showWindow() }
            return noErr
        }, 1, &eventType, Unmanaged.passUnretained(self).toOpaque(), &eventHandler)
        let identifier = EventHotKeyID(signature: 0x434C4950, id: 1)
        let registered = RegisterEventHotKey(9, UInt32(cmdKey | optionKey), identifier, GetApplicationEventTarget(), 0, &hotkey)
        if installed != noErr || registered != noErr { model.status = "快捷键 ⌥⌘V 被占用，可使用菜单栏打开。" }
        showWindow()
    }
    @objc func showWindow() {
        if let app = NSWorkspace.shared.frontmostApplication, app.bundleIdentifier != Bundle.main.bundleIdentifier { model.previousApplication = app }
        window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
    }
    @objc func toggle() { model.toggleRecording() }
    @objc func settings() { model.openSettings(); showWindow() }
    func menuWillOpen(_ menu: NSMenu) { pauseMenu.title = model.recording ? "暂停记录" : "开始记录" }
    func windowShouldClose(_ sender: NSWindow) -> Bool { sender.orderOut(nil); return false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { showWindow(); return true }
    func applicationWillTerminate(_ notification: Notification) { model.flush(); if let previewDirectory { try? FileManager.default.removeItem(at: previewDirectory) }; if let hotkey { UnregisterEventHotKey(hotkey) }; if let eventHandler { RemoveEventHandler(eventHandler) } }
}

struct ClipView: View {
    @ObservedObject var model: ClipModel
    private let accent = Color(red: 0.23, green: 0.37, blue: 0.52)
    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 5) { Text("拾贴").font(.system(size: 30, weight: .semibold, design: .rounded)); Text("复制过的，随时找回来。").font(.callout).foregroundStyle(.secondary) }
                Spacer()
                Text("⌥⌘V 打开历史").font(.caption.monospaced()).foregroundStyle(.secondary)
                Button(model.recording ? "暂停记录" : "开始记录", systemImage: model.recording ? "pause.circle" : "record.circle") { model.toggleRecording() }.buttonStyle(.borderedProminent)
                Button("设置", systemImage: "gearshape") { if model.settingsVisible { model.settingsVisible = false } else { model.openSettings() } }
            }.padding(24)
            if let error = model.error { HStack { Text(error).font(.caption).foregroundStyle(.red).textSelection(.enabled); Spacer(); Button("收起") { model.error = nil } }.padding(.horizontal, 24).padding(.bottom, 12) }
            if model.settingsVisible { settings }
            Divider()
            HSplitView {
                VStack(spacing: 12) {
                    TextField("搜索文字或来源应用", text: $model.query).textFieldStyle(.roundedBorder)
                    Toggle("只看收藏", isOn: $model.onlyPinned).toggleStyle(.checkbox)
                    List(selection: $model.selectedID) {
                        ForEach(model.filtered) { item in
                            HStack(alignment: .top, spacing: 10) {
                                Image(systemName: item.kind == .text ? "text.alignleft" : "photo").foregroundStyle(accent).frame(width: 20)
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(item.kind == .text ? String(item.text.prefix(150)).replacingOccurrences(of: "\n", with: " ") : "图片 · \(ByteCountFormatter.string(fromByteCount: Int64(item.content.count), countStyle: .file))").font(.callout).lineLimit(2)
                                    Text("\(item.source) · \(item.date.formatted(date: .omitted, time: .shortened))").font(.caption2).foregroundStyle(.secondary)
                                }
                                Spacer(minLength: 0)
                                if item.pinned { Image(systemName: "star.fill").foregroundStyle(.orange).font(.caption) }
                            }.padding(.vertical, 6).tag(item.id)
                        }
                    }.listStyle(.inset).overlay { if model.filtered.isEmpty { Text(model.query.isEmpty ? "还没有历史记录\n点击右上角「开始记录」" : "没有匹配的记录").multilineTextAlignment(.center).font(.callout).foregroundStyle(.secondary).allowsHitTesting(false) } }
                }.padding(16).frame(minWidth: 280, idealWidth: 350)
                VStack(alignment: .leading, spacing: 16) {
                    if let selected = model.selected {
                        HStack { Text(selected.kind == .text ? "文本预览" : "图片预览").font(.headline); Spacer(); Button(selected.pinned ? "取消收藏" : "收藏", systemImage: selected.pinned ? "star.fill" : "star") { model.togglePin(selected) } }
                        Text("\(selected.source) · \(selected.date.formatted(date: .abbreviated, time: .shortened))").font(.caption).foregroundStyle(.secondary)
                        if selected.kind == .text { ScrollView { Text(selected.text).font(.system(size: 14)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .topLeading).padding(14) }.background(.background, in: RoundedRectangle(cornerRadius: 10)) }
                        else if let image = NSImage(data: selected.content) { Image(nsImage: image).resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: .infinity).background(.background, in: RoundedRectangle(cornerRadius: 10)) }
                        HStack { Button("删除", role: .destructive) { model.remove(selected) }; Spacer(); Button("复制") { model.copy(selected, returnToApplication: false) }; Button("复制并返回", systemImage: "arrow.uturn.backward") { model.copy(selected, returnToApplication: true) }.buttonStyle(.borderedProminent) }
                        Text("返回原应用后，按 ⌘V 粘贴。无需辅助功能权限。").font(.caption).foregroundStyle(.secondary)
                    } else {
                        Spacer(); Image(systemName: "doc.on.clipboard").font(.system(size: 48, weight: .ultraLight)).foregroundStyle(accent).frame(maxWidth: .infinity)
                        Text("选一条历史，查看完整内容。").foregroundStyle(.secondary).frame(maxWidth: .infinity); Spacer()
                    }
                }.padding(24).frame(minWidth: 380)
            }
            Divider()
            HStack { Circle().fill(model.recording ? .green : .gray).frame(width: 7, height: 7); Text(model.status).lineLimit(1); Spacer(); Text("本机加密保存 · \(model.entries.count) 条"); Button("清空历史") { model.clearHistory() } }.font(.caption).foregroundStyle(.secondary).padding(12)
        }.background(Color(nsColor: .windowBackgroundColor)).tint(accent).frame(minWidth: 820, minHeight: 560)
    }
    var settings: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Picker("保留普通历史", selection: $model.draftPreferences.retentionDays) { Text("1 天").tag(1); Text("7 天").tag(7); Text("30 天").tag(30); Text("不自动过期").tag(0) }.frame(width: 250)
                Picker("条数上限", selection: $model.draftPreferences.itemLimit) { Text("100").tag(100); Text("300").tag(300); Text("500").tag(500) }.frame(width: 200)
                Spacer(); Button("保存设置") { model.savePreferences() }.buttonStyle(.borderedProminent)
            }
            Text("排除的应用 Bundle ID（每行一个）").font(.caption).foregroundStyle(.secondary)
            TextEditor(text: $model.exclusionsText).font(.system(size: 11, design: .monospaced)).frame(height: 80).border(Color.secondary.opacity(0.2))
            Text("收藏不会自动过期。历史总内容最多 32 MB；单条文本最多 1 MB、图片最多 8 MB。会跳过标准密码/临时剪贴板标记；按复制时前台应用判断来源，不能识别全部敏感内容。复制敏感信息前可先暂停。").font(.caption).foregroundStyle(.secondary)
        }.padding(.horizontal, 24).padding(.bottom, 18)
    }
}
