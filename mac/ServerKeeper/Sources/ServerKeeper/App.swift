import SwiftUI
import AppKit

@main
struct ServerKeeperEntry {
    @MainActor static func main() {
        if CommandLine.arguments.contains("--askpass") {
            guard let id = ProcessInfo.processInfo.environment["SERVERKEEPER_ASKPASS_REQUEST"], KeeperSecrets.validRequestID(id), let secret = KeeperSecrets.read(id) else { exit(1) }
            do { try KeeperSecrets.save("", id: id) } catch { exit(1) }
            FileHandle.standardOutput.write(Data((secret + "\n").utf8)); return
        }
        let app = NSApplication.shared, delegate = KeeperDelegate()
        app.delegate = delegate; app.setActivationPolicy(CommandLine.arguments.contains("--snapshot") ? .prohibited : .regular); app.run(); withExtendedLifetime(delegate) {}
    }
}
@MainActor final class KeeperDelegate: NSObject, NSApplicationDelegate {
    var model: KeeperModel!
    var window: NSWindow!
    func applicationDidFinishLaunching(_ notification: Notification) {
        let args = CommandLine.arguments
        let snapshotIndex = args.firstIndex(of: "--snapshot")
        model = KeeperModel(preview: snapshotIndex != nil)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 780), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "望台 · 服务器小管家"; window.minSize = NSSize(width: 960, height: 680); window.center(); window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: KeeperView(model: model))
        if let index = snapshotIndex, args.indices.contains(index + 1) { snapshotOwnView(window, to: args[index + 1]); return }
        let main = NSMenu(), appMenu = NSMenu(), item = NSMenuItem(); item.submenu = appMenu; main.addItem(item)
        appMenu.addItem(withTitle: "关于望台", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator()); appMenu.addItem(withTitle: "退出望台", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = NSMenu(), editItem = NSMenuItem(); editItem.title = "编辑"; editItem.submenu = edit; main.addItem(editItem)
        for (title, action, key) in [("复制", #selector(NSText.copy(_:)), "c"), ("粘贴", #selector(NSText.paste(_:)), "v"), ("全选", #selector(NSText.selectAll(_:)), "a"), ("剪切", #selector(NSText.cut(_:)), "x")] { edit.addItem(withTitle: title, action: action, keyEquivalent: key) }
        NSApp.mainMenu = main; window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { model.cancel() }
}
struct KeeperView: View {
    @ObservedObject var model: KeeperModel
    let accent = Color(red: 0.28, green: 0.37, blue: 0.28)
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 5) { Text("望台").font(.system(size: 30, weight: .semibold, design: .rounded)); Text("服务器的近况，一眼看清。").font(.callout).foregroundStyle(.secondary) }
                Spacer(); Toggle("每30秒刷新", isOn: $model.autoRefresh).toggleStyle(.checkbox)
                if model.busy { Button("取消") { model.cancel() } }
                Button("刷新全部", systemImage: "arrow.clockwise") { model.refreshAll() }.disabled(model.busy || model.profiles.isEmpty)
                Button("添加服务器", systemImage: "plus") { model.beginEdit() }.buttonStyle(.borderedProminent).disabled(model.busy)
            }.padding(24)
            if let error = model.error { HStack { Text(error).foregroundStyle(.red).textSelection(.enabled); Spacer(); Button("收起") { model.error = nil } }.font(.caption).padding(.horizontal, 24).padding(.bottom, 12) }
            Divider()
            HSplitView {
                VStack(spacing: 8) {
                    List(selection: $model.selectedID) {
                        ForEach(model.profiles) { server in
                            VStack(alignment: .leading, spacing: 6) {
                                HStack { Image(systemName: "server.rack").foregroundStyle(accent); Text(server.title).font(.headline).lineLimit(1); Spacer(); Circle().fill(model.errors[server.id] != nil ? .red : model.snapshots[server.id] != nil ? .green : .gray).frame(width: 6, height: 6) }
                                Text("\(server.username)@\(server.host):\(server.port)").font(.caption2.monospaced()).foregroundStyle(.secondary).lineLimit(1)
                                Text(model.messages[server.id] ?? "尚未连接").font(.caption).foregroundStyle(.secondary)
                            }.padding(.vertical, 9).tag(server.id)
                        }
                    }.listStyle(.sidebar)
                    Text("通过系统 SSH 只读采集\n无需安装远程代理").font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center).padding(14)
                }.frame(minWidth: 230, idealWidth: 260, maxWidth: 330)
                ScrollView {
                    if let server = model.selected {
                        VStack(alignment: .leading, spacing: 20) {
                            HStack(alignment: .top) {
                                VStack(alignment: .leading, spacing: 6) { Text(server.title).font(.title2.weight(.semibold)); Text("\(server.username)@\(server.host):\(server.port)").font(.caption.monospaced()).foregroundStyle(.secondary) }
                                Spacer(); Button("编辑") { model.beginEdit(server) }.disabled(model.busy)
                                Button("连接并刷新", systemImage: "arrow.clockwise") { model.refreshSelected() }.buttonStyle(.borderedProminent).disabled(model.busy)
                            }
                            if let error = model.errors[server.id] { Text(error).font(.caption).foregroundStyle(.red).textSelection(.enabled).padding(14).frame(maxWidth: .infinity, alignment: .leading).background(.red.opacity(0.06), in: RoundedRectangle(cornerRadius: 10)) }
                            if let snapshot = model.snapshot {
                                HStack(spacing: 12) {
                                    metric("CPU 使用率", value: snapshot.cpuPercent, detail: "约1秒采样")
                                    metric("内存使用率", value: snapshot.memoryPercent, detail: "\(size(snapshot.memoryTotalKB - snapshot.memoryAvailableKB)) / \(size(snapshot.memoryTotalKB))")
                                    metric("根分区使用率", value: snapshot.diskPercent, detail: "\(size(snapshot.diskUsedKB)) / \(size(snapshot.diskTotalKB))")
                                }
                                HStack { Label(snapshot.uptimeText, systemImage: "clock"); Spacer(); Text("负载 \(snapshot.load)") }.font(.callout)
                                Text("\(snapshot.hostname) · Linux \(snapshot.kernel)\n采集于 \(snapshot.capturedAt.formatted(date: .abbreviated, time: .standard))").font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                                VStack(alignment: .leading, spacing: 12) {
                                    Text("服务状态").font(.headline)
                                    if snapshot.services.isEmpty { Text("未配置服务，可在编辑连接中添加 systemd 服务名。").font(.caption).foregroundStyle(.secondary) }
                                    ForEach(snapshot.services) { service in
                                        HStack { Circle().fill(service.healthy ? .green : service.active == "failed" ? .red : .gray).frame(width: 7, height: 7); Text(service.unit).font(.system(.callout, design: .monospaced)); Spacer(); Text(service.active + " / " + service.sub).font(.caption).foregroundStyle(.secondary); if service.load == "not-found" { Text("未找到").font(.caption).foregroundStyle(.orange) } }
                                        Divider()
                                    }
                                }.padding(18).background(.background, in: RoundedRectangle(cornerRadius: 12))
                            } else { VStack(spacing: 12) { Image(systemName: "waveform.path").font(.system(size: 40, weight: .ultraLight)); Text("连接后显示 CPU、内存和磁盘状态"); Text("首次连接需要核验服务器指纹。").font(.caption) }.foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(35) }
                            HStack { Text("最近日志").font(.headline); Spacer(); Picker("服务", selection: $model.selectedUnit) { Text("选择服务").tag(""); ForEach(server.units, id: \.self) { Text($0).tag($0) } }.labelsHidden().frame(width: 160).disabled(model.busy); Button("读取100行") { model.readLogs() }.disabled(model.busy || model.selectedUnit.isEmpty) }
                            ScrollView([.vertical, .horizontal]) { Text(model.logs.isEmpty ? "点击读取日志。日志可见范围取决于 SSH 账户权限。" : model.logs).font(.system(size: 11, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .topLeading).padding(14) }.frame(height: 190).background(.background, in: RoundedRectangle(cornerRadius: 10))
                            HStack { Button("重新核验指纹") { model.refreshSelected(recheck: true) }.disabled(model.busy); Spacer(); Button("移除连接", role: .destructive) { model.removeSelected() }.disabled(model.busy) }.font(.caption)
                        }.padding(24)
                    } else { VStack(spacing: 16) { Image(systemName: "server.rack").font(.system(size: 50, weight: .ultraLight)); Text("把服务器加入望台").font(.title2); Text("支持 Linux / systemd，使用密码、私钥或 SSH Agent 连接。").font(.callout).foregroundStyle(.secondary); Button("添加第一台服务器") { model.beginEdit() }.buttonStyle(.borderedProminent) }.frame(maxWidth: .infinity).padding(.top, 130) }
                }.frame(minWidth: 650)
            }
            Divider(); HStack { if model.busy { ProgressView().controlSize(.mini) }; Text(model.status); Spacer(); Text("本机连接 · 凭据存于钥匙串") }.font(.caption).foregroundStyle(.secondary).padding(12)
        }.background(Color(nsColor: .windowBackgroundColor)).tint(accent).frame(minWidth: 960, minHeight: 680)
            .onChange(of: model.selectedID) { _, _ in model.selectionChanged() }
            .onChange(of: model.selectedUnit) { _, _ in model.logs = "" }
            .sheet(isPresented: $model.editing) { editor }
    }
    func size(_ kb: Double) -> String { ByteCountFormatter.string(fromByteCount: Int64(min(max(kb * 1024, 0), Double(Int64.max - 4096))), countStyle: .binary) }
    func metric(_ title: String, value: Double?, detail: String) -> some View {
        VStack(alignment: .leading, spacing: 10) { Text(title).font(.caption).foregroundStyle(.secondary); Text(value.map { String(format: "%.1f%%", $0) } ?? "—").font(.system(size: 28, weight: .medium, design: .rounded)); ProgressView(value: (value ?? 0) / 100).tint((value ?? 0) > 90 ? .orange : accent); Text(detail).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }.padding(16).frame(maxWidth: .infinity, alignment: .leading).background(.background, in: RoundedRectangle(cornerRadius: 12))
    }
    var editor: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(model.profiles.contains(where: { $0.id == model.draft.id }) ? "编辑连接" : "添加服务器").font(.title2.weight(.semibold))
            if let error = model.error { Text(error).font(.caption).foregroundStyle(.red).textSelection(.enabled) }
            Form {
                TextField("显示名称", text: $model.draft.name)
                TextField("主机 / IP", text: $model.draft.host)
                TextField("SSH 端口", text: $model.portText)
                TextField("用户名", text: $model.draft.username)
                Picker("认证方式", selection: $model.draft.auth) { ForEach(ServerProfile.Auth.allCases, id: \.self) { Text($0.rawValue).tag($0) } }
                if model.draft.auth == .key { HStack { TextField("私钥路径（留空使用默认密钥/Agent）", text: $model.draft.keyPath); Button("选择…") { model.pickKey() } } }
                SecureField(model.draft.auth == .key ? "私钥口令（可选）" : "密码", text: $model.credential)
                Toggle("移除已保存的密码 / 口令", isOn: $model.clearCredential)
                TextField("服务名（逗号分隔）", text: $model.unitsText)
            }.textFieldStyle(.roundedBorder)
            Text("同一连接凭据留空表示保留原值；地址、端口或用户名改变时，旧凭据会移除。服务名例如 nginx、ssh、docker；需要 systemd。仅支持可读取 /proc 的 Linux。不会安装代理、提权或重启服务。首次连接需核验指纹。").font(.caption).foregroundStyle(.secondary)
            HStack { Spacer(); Button("取消") { model.editing = false; model.credential = "" }; Button("保存连接") { model.saveDraft() }.buttonStyle(.borderedProminent) }
        }.padding(28).frame(width: 570)
    }
}
