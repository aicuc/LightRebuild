import AppKit
import SwiftUI
import ImageIO

@MainActor
final class ClipModel: ObservableObject {
    @Published var entries: [ClipEntry] = []
    @Published var query = ""
    @Published var onlyPinned = false
    @Published var selectedID: UUID?
    @Published var recording = false
    @Published var settingsVisible = false
    @Published var preferences = ClipPreferences()
    @Published var draftPreferences = ClipPreferences()
    @Published var exclusionsText = ""
    @Published var error: String?
    @Published var status = "当前已暂停，开启后记录新复制的内容。"
    var previousApplication: NSRunningApplication?
    private var vault: ClipVault?
    private var timer: Timer?
    private var lastChange = NSPasteboard.general.changeCount
    private var ticks = 0
    private var pendingSave: DispatchWorkItem?
    private let writeQueue = DispatchQueue(label: "cn.aihhhh.clipharbor.persistence")
    private let directory: URL
    var settingsURL: URL { directory.appendingPathComponent("settings.json") }
    var selected: ClipEntry? { entries.first { $0.id == selectedID } }
    var filtered: [ClipEntry] {
        entries.filter { entry in (!onlyPinned || entry.pinned) && (query.isEmpty || entry.text.localizedCaseInsensitiveContains(query) || entry.source.localizedCaseInsensitiveContains(query)) }
            .sorted { if $0.pinned != $1.pinned { return $0.pinned }; return $0.date > $1.date }
    }
    init(vaultOverride: ClipVault? = nil, skipTimer: Bool = false) {
        directory = vaultOverride?.directory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("ClipHarbor")
        do {
            let hasHistory = FileManager.default.fileExists(atPath: directory.appendingPathComponent("history.aesgcm").path)
            if let vaultOverride { vault = vaultOverride } else { vault = try ClipVault(directory: directory, key: ClipKeychain.load(create: !hasHistory)) }
            if FileManager.default.fileExists(atPath: settingsURL.path) {
                let data = try Data(contentsOf: settingsURL)
                guard data.count < 65_536 else { throw ToolError.message("设置文件过大。") }
                preferences = try JSONDecoder().decode(ClipPreferences.self, from: data)
                preferences.itemLimit = [100, 300, 500].contains(preferences.itemLimit) ? preferences.itemLimit : 300
                preferences.retentionDays = [1, 7, 30, 0].contains(preferences.retentionDays) ? preferences.retentionDays : 7
            }
            let restored = try vault!.load()
            entries = ClipRules.trimmed(restored, preferences: preferences)
            if entries != restored { persist() }
        } catch { self.error = "历史未能安全载入：\(error.localizedDescription)"; vault = nil }
        exclusionsText = preferences.excludedBundles.joined(separator: "\n")
        if !skipTimer { timer = Timer.scheduledTimer(withTimeInterval: 0.75, repeats: true) { [weak self] _ in
            guard let model = self else { return }; Task { @MainActor in model.tick() }
        } }
    }
    func flush() {
        pendingSave?.cancel()
        guard let vault else { return }
        let snapshot = entries
        let save: @Sendable () -> Void = { do { try vault.save(snapshot) } catch { FileHandle.standardError.write(Data("ClipHarbor save failed on exit\n".utf8)) } }
        writeQueue.sync(execute: save)
    }
    func toggleRecording() {
        guard vault != nil else { error = "历史存储未就绪，请先解决钥匙串或文件读取问题。"; return }
        if !recording, #available(macOS 15.4, *), NSPasteboard.general.accessBehavior == .alwaysDeny { error = "系统已禁止拾贴读取剪贴板，请在系统设置中调整本应用的剪贴板访问权限。"; return }
        lastChange = NSPasteboard.general.changeCount
        recording.toggle()
        status = recording ? "正在记录新的复制内容 · 仅保存在本机" : "记录已暂停"
    }
    func tick() {
        ticks += 1
        if ticks % 80 == 0 {
            let updated = ClipRules.trimmed(entries, preferences: preferences)
            if entries != updated { entries = updated; persist() }
        }
        let pasteboard = NSPasteboard.general
        guard pasteboard.changeCount != lastChange else { return }
        lastChange = pasteboard.changeCount
        guard recording else { return }
        if #available(macOS 15.4, *), pasteboard.accessBehavior == .alwaysDeny { recording = false; status = "已暂停：系统禁止读取剪贴板"; return }
        let app = NSWorkspace.shared.frontmostApplication
        capture(pasteboard: pasteboard, sourceName: app?.localizedName ?? "未知应用", sourceBundle: app?.bundleIdentifier ?? "")
    }
    static func imageData(from pasteboard: NSPasteboard) -> Data? {
        for type in [NSPasteboard.PasteboardType.png, .tiff] {
            guard let data = pasteboard.data(forType: type), data.count <= ClipRules.maximumImageBytes,
                  let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
                  let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                  let width = props[kCGImagePropertyPixelWidth] as? Int,
                  let height = props[kCGImagePropertyPixelHeight] as? Int,
                  width > 0, height > 0, width <= 8192, height <= 8192, width * height <= 16_777_216 else { continue }
            if type == .png { return data }
            guard let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
                  let result = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]), result.count <= ClipRules.maximumImageBytes else { continue }
            return result
        }
        return nil
    }
    func capture(pasteboard: NSPasteboard, sourceName: String, sourceBundle: String) {
        let types = (pasteboard.types ?? []).map(\.rawValue)
        guard !ClipRules.shouldSkip(types: types, sourceBundle: sourceBundle, excluded: preferences.excludedBundles), sourceBundle != "cn.aihhhh.clipharbor" else { return }
        let item: ClipEntry
        if let string = pasteboard.string(forType: .string), !string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let data = Data(string.utf8)
            guard data.count <= ClipRules.maximumTextBytes else { status = "已跳过超过 1 MB 的文本"; return }
            item = ClipEntry(kind: .text, content: data, date: Date(), source: sourceName)
        } else if let data = Self.imageData(from: pasteboard) { item = ClipEntry(kind: .image, content: data, date: Date(), source: sourceName) }
        else { return }
        let updated = ClipRules.inserting(item, into: entries, preferences: preferences)
        if updated.contains(where: { $0.kind == item.kind && $0.content == item.content }) {
            entries = updated; status = "已记录 · \(entries.count) 条"; persist()
        } else { status = "历史容量已满，请减少收藏或清理历史。" }
    }
    func persist() {
        guard let vault else { return }
        let snapshot = entries
        pendingSave?.cancel()
        let save: @Sendable () -> Void = { [weak self] in
            do { try vault.save(snapshot) }
            catch { let message = error.localizedDescription; guard let receiver = self else { return }; Task { @MainActor in receiver.error = "保存失败：" + message; receiver.recording = false } }
        }
        let job = DispatchWorkItem(block: save)
        pendingSave = job
        writeQueue.asyncAfter(deadline: .now() + 1.5, execute: job)
    }
    func togglePin(_ item: ClipEntry) {
        guard let i = entries.firstIndex(where: { $0.id == item.id }) else { return }
        entries[i].pinned.toggle(); entries = ClipRules.trimmed(entries, preferences: preferences); persist()
    }
    func remove(_ item: ClipEntry) { entries.removeAll { $0.id == item.id }; if selectedID == item.id { selectedID = nil }; persist() }
    func clearHistory() {
        guard vault != nil else { error = "历史尚未安全载入，不会覆盖或删除原文件。"; return }
        let alert = NSAlert(); alert.messageText = "清空所有历史和收藏？"; alert.informativeText = "此操作删除本工具保存的记录，不会清空系统当前剪贴板。"; alert.addButton(withTitle: "取消"); alert.addButton(withTitle: "清空")
        if alert.runModal() == .alertSecondButtonReturn { entries = []; selectedID = nil; persist(); status = "历史已清空" }
    }
    func openSettings() { draftPreferences = preferences; exclusionsText = preferences.excludedBundles.joined(separator: "\n"); settingsVisible = true }
    func savePreferences() {
        let bundles = exclusionsText.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard bundles.count <= 100, bundles.allSatisfy({ $0.count <= 200 && $0.contains(".") && !$0.contains(where: { $0.isWhitespace }) }) else { error = "排除列表请每行填写一个应用 Bundle ID，最多100项。"; return }
        var updated = draftPreferences
        updated.excludedBundles = Array(Set(bundles)).sorted()
        do {
            guard vault != nil else { throw ToolError.message("历史存储尚未就绪。") }
            try JSONEncoder().encode(updated).write(to: settingsURL, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: settingsURL.path)
            preferences = updated
            entries = ClipRules.trimmed(entries, preferences: preferences); persist(); settingsVisible = false; status = "设置已保存"
        } catch { self.error = error.localizedDescription }
    }
    func copy(_ item: ClipEntry, returnToApplication: Bool) {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        let ok = item.kind == .text ? pasteboard.setString(item.text, forType: .string) : pasteboard.setData(item.content, forType: .png)
        lastChange = pasteboard.changeCount
        guard ok else { error = "无法写入系统剪贴板。"; return }
        status = "已复制，按 ⌘V 粘贴"
        if returnToApplication, let previousApplication, previousApplication.bundleIdentifier != Bundle.main.bundleIdentifier {
            NSApp.hide(nil); previousApplication.activate(options: [])
        }
    }
}
