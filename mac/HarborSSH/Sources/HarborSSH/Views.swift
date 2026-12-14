import SwiftUI
import AppKit

// Explicit type alias avoids the SDK 27 State macro/property-wrapper name collision.
typealias ViewState<Value> = SwiftUI.State<Value>

struct ContentView: View {
    @EnvironmentObject var store: Store
    @ObservedObject private var workspace = Workspace.shared
    @ViewState<Server?> private var editing: Server?
    @ViewState<Server?> private var deleteServer: Server?
    @ViewState<String> private var localQuery = ""
    @ViewState<String> private var remoteQuery = ""
    @ViewState<Bool> private var previewLoading = false
    var body: some View {
        NavigationSplitView {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 10) {
                    Image(systemName: "network").font(.title2).foregroundStyle(.blue)
                    VStack(alignment: .leading) { Text("Harbor SSH").font(.headline); Text("连接你的文件").font(.caption).foregroundStyle(.secondary) }
                }.padding(20)
                HStack { Text("服务器").font(.caption.weight(.semibold)).foregroundStyle(.secondary); Spacer(); Button { editing = Server() } label: { Image(systemName: "plus") }.buttonStyle(.plain).help("添加服务器") }.padding(.horizontal, 20).padding(.bottom, 10)
                List(selection: $store.selectedServer) {
                    ForEach(store.servers) { server in
                        HStack(spacing: 10) {
                            Image(systemName: "server.rack").foregroundStyle(store.connected?.id == server.id ? .blue : .secondary)
                            VStack(alignment: .leading, spacing: 4) { Text(server.title).fontWeight(.medium); Text("\(server.username)@\(server.host)").font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                            Spacer()
                            if store.connected?.id == server.id { Circle().fill(.green).frame(width: 6, height: 6) }
                        }.padding(.vertical, 6).tag(server.id)
                        .contextMenu {
                            Button("连接") { store.connect(server) }.disabled(store.busy || store.transferRunning)
                            Button("编辑") { editing = server }.disabled(store.connected?.id == server.id || store.busy)
                            Button("删除", role: .destructive) { deleteServer = server }.disabled(store.transferRunning)
                        }
                    }
                }.listStyle(.sidebar)
                VStack(alignment: .leading, spacing: 8) {
                    Label("文件始终在你手中", systemImage: "lock.shield").font(.caption.weight(.medium))
                    Text("SSH 加密连接 · 密码存于钥匙串").font(.caption2).foregroundStyle(.secondary)
                }.padding(18)
            }.navigationSplitViewColumnWidth(min: 190, ideal: 230, max: 300)
        } detail: {
            VStack(spacing: 0) {
                tabBar
                Divider()
                if let tab = workspace.active {
                    switch tab.kind {
                    case .files: fileWorkbench
                    case .text: if let document = tab.document { TextPage(document: document).id(tab.id) }
                    case .terminal: if let session = tab.terminal { TerminalPage(session: session).id(tab.id) }
                    }
                }
            }
        }
        .frame(minWidth: 1000, minHeight: 650)
        .toolbar {
            ToolbarItem { Toggle(isOn: $store.showHidden) { Label("隐藏文件", systemImage: "eye") }.toggleStyle(.button).help("显示隐藏文件") }
            ToolbarItem { Button { store.refreshLocal(); store.refreshRemote() } label: { Label("刷新", systemImage: "arrow.clockwise") }.keyboardShortcut("r") }

        }
        .background(WindowCloseGuard().frame(width: 0, height: 0))
        .sheet(isPresented: $workspace.quickSSH) { SSHQuickConnect(workspace: workspace).environmentObject(store) }
        .sheet(item: Binding(get: { workspace.quickSSH ? nil : workspace.pendingTrust }, set: { workspace.pendingTrust = $0 })) { trust in
            TrustPrompt(trust: trust, cancel: { workspace.cancelConnection() }, approve: { workspace.approveTrust() })
        }
        .sheet(item: $editing) { server in ServerEditor(server: server).environmentObject(store) }
        .sheet(item: $store.pendingTrust) { trust in
            VStack(alignment: .leading, spacing: 18) {
                Label("确认服务器身份", systemImage: "checkmark.shield").font(.title2.weight(.semibold))
                Text("首次连接 \(trust.server.host):\(trust.server.port)。请与服务器管理员提供的指纹核对，确认后保存。")
                Text(trust.fingerprint).font(.system(.caption, design: .monospaced)).textSelection(.enabled).padding().background(.quaternary, in: RoundedRectangle(cornerRadius: 8))
                HStack { Spacer(); Button("取消") { store.rejectTrust() }; Button("信任并连接") { store.approveTrust() }.buttonStyle(.borderedProminent) }
            }.padding(26).frame(width: 580).interactiveDismissDisabled()
        }
        .alert("操作未完成", isPresented: Binding(get: { store.error != nil || (workspace.error != nil && !workspace.quickSSH) }, set: { if !$0 { store.error = nil; workspace.error = nil } })) { Button("好") { store.error = nil; workspace.error = nil } } message: { Text(store.error ?? workspace.error ?? "") }
        .alert("删除服务器收藏？", isPresented: Binding(get: { deleteServer != nil }, set: { if !$0 { deleteServer = nil } })) {
            Button("取消", role: .cancel) { deleteServer = nil }
            Button("删除", role: .destructive) { if let server = deleteServer { store.remove(server) }; deleteServer = nil }
        } message: { Text("同时移除已保存的密码和指纹。") }
    }
    var fileWorkbench: some View {
            VStack(spacing: 0) {
                HStack {
                    VStack(alignment: .leading, spacing: 4) { Text(store.connected?.title ?? "文件工作台").font(.title2.weight(.semibold)); Text(store.status).font(.caption).foregroundStyle(.secondary) }
                    Spacer()
                    if store.busy { ProgressView().controlSize(.small); Button("取消") { store.disconnect() } }
                    else if store.connected != nil {
                        Button { workspace.connectTerminal(store.connected!) } label: { Label("终端", systemImage: "terminal") }
                        Button("断开") { store.disconnect() }.disabled(store.transferRunning)
                    } else {
                        Button("连接服务器") { if let chosen = store.chosen { store.connect(chosen) } else { editing = Server() } }.buttonStyle(.borderedProminent)
                    }
                }.padding(20)
                Divider()
                HSplitView {
                    filePane(local: true, query: $localQuery).frame(minWidth: 300)
                    filePane(local: false, query: $remoteQuery).frame(minWidth: 300)
                }
                Divider()
                transferFooter
            }.background(Color(nsColor: .windowBackgroundColor))
    }
    var tabBar: some View {
        HStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 4) {
                    ForEach(workspace.tabs) { tab in
                        TabChip(tab: tab, selected: workspace.selected == tab.id, select: { workspace.selected = tab.id }, close: { workspace.close(tab) })
                    }
                }.padding(8)
            }
            Menu {
                Button("新建文本页", systemImage: "doc.badge.plus") { workspace.newText() }
                Button("打开文本文件…", systemImage: "doc.text") { workspace.pickText() }
                Divider()
                Button("新建本机终端", systemImage: "terminal") { workspace.newLocalTerminal() }
                Button("新建 SSH 终端…", systemImage: "network") { workspace.quickSSH = true }
            } label: { Image(systemName: "plus").font(.system(size: 16, weight: .medium)).frame(width: 34, height: 30) }
            .menuStyle(.borderlessButton).fixedSize().help("新建页面或终端").accessibilityLabel("新建页面或终端").padding(.horizontal, 12)
        }.background(.bar)
    }
    func visible(_ files: [FileEntry], query: String) -> [FileEntry] { files.filter { (store.showHidden || !$0.name.hasPrefix(".")) && (query.isEmpty || $0.name.localizedCaseInsensitiveContains(query)) } }
    @ViewBuilder func filePane(local: Bool, query: Binding<String>) -> some View {
        let files = visible(local ? store.localFiles : store.remoteFiles, query: query.wrappedValue)
        let selected = local ? $store.localSelection : $store.remoteSelection
        VStack(spacing: 0) {
            HStack {
                Label(local ? "本机" : "服务器", systemImage: local ? "laptopcomputer" : "server.rack").font(.headline)
                Spacer()
                if !local && (store.remoteLoading || previewLoading) { ProgressView().controlSize(.small) }
                if local { Button { store.pickLocalFolder() } label: { Image(systemName: "folder") }.help("选择本机目录") }
                Button { if local { store.refreshLocal(Paths.parent(store.localPath)) } else { store.refreshRemote(Paths.parent(store.remotePath)) } } label: { Image(systemName: "arrow.up") }.help("上级目录").disabled(!local && store.connected == nil)
            }.padding(.horizontal, 16).padding(.vertical, 12)
            HStack(spacing: 6) {
                Image(systemName: "folder").foregroundStyle(.secondary)
                Text(local ? store.localPath : (store.remotePath.isEmpty ? "连接后浏览远程目录" : store.remotePath)).font(.system(.caption, design: .monospaced)).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                Spacer(minLength: 0)
            }.padding(10).background(.quaternary.opacity(0.45)).padding(.horizontal, 12)
            HStack { Image(systemName: "magnifyingglass").foregroundStyle(.secondary); TextField("筛选文件…", text: query).textFieldStyle(.plain) }.padding(10)
            if !local && store.connected == nil {
                ContentUnavailableView { Label("连接一台服务器", systemImage: "externaldrive.connected.to.line.below") } description: { Text("添加 SSH 地址，随时浏览目录和交换文件。\n外网连接需要服务器可达，或先连接 VPN。") } actions: { Button("添加服务器") { editing = Server() } }.frame(maxHeight: .infinity)
            } else {
                Table(files, selection: selected) {
                    TableColumn("名称") { file in
                        HStack(spacing: 8) {
                            Image(systemName: file.directory ? "folder.fill" : "doc").foregroundStyle(file.directory ? .blue : .secondary)
                            Text(file.name).lineLimit(1)
                            if file.directory {
                                Spacer(minLength: 0)
                                Button { open(file, local: local) } label: { Image(systemName: "chevron.right").font(.caption) }.buttonStyle(.borderless).help("打开目录").accessibilityLabel("打开目录 \(file.name)")
                            }
                            if file.symlink { Image(systemName: "arrow.turn.up.right").font(.caption).foregroundStyle(.secondary) }
                        }.contentShape(Rectangle())
                        .contextMenu {
                            Button(file.directory ? "打开目录" : "打开文本") { open(file, local: local) }
                            Button(local ? "上传到服务器" : "下载到本机") { store.transfer(upload: local, entries: [file]) }.disabled(store.connected == nil || store.transferRunning || store.remoteLoading)
                            Button("复制路径") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(file.path, forType: .string) }
                            if local { Button("在 Finder 中显示") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: file.path)]) } }
                        }
                    }.width(min: 130, ideal: 250)
                    TableColumn("大小") { file in Text(file.sizeLabel).foregroundStyle(.secondary).font(.caption) }.width(70)
                    TableColumn("修改日期") { file in Text(file.modified, format: .dateTime.month().day().hour().minute()).foregroundStyle(.secondary).font(.caption) }.width(110)
                }.overlay { if files.isEmpty { ContentUnavailableView("没有文件", systemImage: "folder", description: Text(query.wrappedValue.isEmpty ? "这个目录是空的。" : "没有匹配的文件。")) } }
                .contextMenu(forSelectionType: String.self) { ids in
                    if let id = ids.first, let file = files.first(where: { $0.id == id }) { Button(file.directory ? "打开目录" : "打开文本") { open(file, local: local) } }
                } primaryAction: { ids in
                    if let id = ids.first, let file = files.first(where: { $0.id == id }) { open(file, local: local) }
                }
                .onKeyPress(.return) { if let id = selected.wrappedValue.first, let file = files.first(where: { $0.id == id }) { open(file, local: local); return .handled }; return .ignored }
                HStack {
                    Text("\(files.count) 项 · 已选 \(selected.wrappedValue.count) 项").font(.caption).foregroundStyle(.secondary)
                    Spacer()
                    Button { store.transfer(upload: local) } label: { Label(local ? "上传 →" : "← 下载", systemImage: local ? "arrow.up.doc" : "arrow.down.doc") }.disabled(selected.wrappedValue.isEmpty || store.connected == nil || store.transferRunning || store.remoteLoading)
                }.padding(12)
            }
        }
    }
    func open(_ file: FileEntry, local: Bool) {
        if file.directory { if local { store.refreshLocal(file.path) } else { store.refreshRemote(file.path) }; return }
        if local { workspace.openText(URL(fileURLWithPath: file.path)); return }
        guard let server = store.connected, !previewLoading else { return }
        previewLoading = true
        Task {
            defer { previewLoading = false }
            do {
                try await workspace.openRemoteText(file.path, service: SSHService(server: server))
            } catch { store.error = error.localizedDescription }
        }
    }
    var transferFooter: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Label("传输记录", systemImage: "arrow.left.arrow.right").font(.caption.weight(.semibold))
                Spacer()
                if store.transferRunning { ProgressView().controlSize(.mini); Button("取消传输") { store.cancelTransfers() }.controlSize(.small) }
                else if !store.transfers.isEmpty { Button("清空记录") { store.transfers = [] }.controlSize(.small) }
            }
            if store.transfers.isEmpty { Text("选择文件后上传或下载，也支持整个目录。双击文件夹进入；本机文本在标签页打开，远程文本可编辑并保存。 ").font(.caption).foregroundStyle(.secondary) }
            else {
                ScrollView {
                    VStack(spacing: 6) {
                        ForEach(store.transfers.reversed()) { item in
                            HStack {
                                Image(systemName: item.finished ? "checkmark.circle.fill" : (item.failed ? "exclamationmark.circle" : "arrow.left.arrow.right")).foregroundStyle(item.finished ? .green : (item.failed ? .orange : .blue))
                                Text("\(item.direction) · \(item.name)").lineLimit(1).frame(width: 180, alignment: .leading)
                                Text(item.destination).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                                Spacer()
                                Text(item.state).foregroundStyle(item.failed ? .orange : .secondary).lineLimit(2).frame(maxWidth: 340, alignment: .trailing).help(item.state)
                            }.font(.caption)
                        }
                    }
                }.frame(height: min(90, CGFloat(store.transfers.count * 30)))
            }
        }.padding(.horizontal, 20).padding(.vertical, 12)
    }
}

struct ServerEditor: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) var dismiss
    @ViewState<Server> var server: Server
    @ViewState<String> private var secret = ""
    @ViewState<Bool> private var clearSecret = false
    @ViewState<String?> private var error: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Label("SSH 服务器", systemImage: "server.rack").font(.title2.weight(.semibold))
            Form {
                TextField("名称", text: $server.name, prompt: Text("例如：开发服务器"))
                TextField("主机地址", text: $server.host, prompt: Text("IP 或域名"))
                TextField("端口", value: $server.port, format: .number.grouping(.never))
                TextField("用户名", text: $server.username)
                Picker("登录方式", selection: $server.auth) { Text("密码").tag(Server.Auth.password); Text("SSH 密钥").tag(Server.Auth.key) }.pickerStyle(.segmented)
                if server.auth == .key {
                    HStack { TextField("私钥路径", text: $server.keyPath, prompt: Text("留空使用 ssh-agent / 默认密钥")); Button("选择…") { let panel = NSOpenPanel(); panel.canChooseDirectories = false; panel.showsHiddenFiles = true; if panel.runModal() == .OK, let url = panel.url { server.keyPath = url.path } } }
                }
                SecureField(server.auth == .key ? "私钥口令" : "密码", text: $secret, prompt: Text("留空保留已保存的凭据"))
                Toggle("移除已保存的密码 / 口令", isOn: $clearSecret).onChange(of: clearSecret) { if clearSecret { secret = "" } }.onChange(of: secret) { if !secret.isEmpty { clearSecret = false } }
                TextField("起始目录", text: $server.initialPath, prompt: Text("留空进入远程用户主目录"))
            }.formStyle(.grouped)
            Text("凭据保存在 macOS 钥匙串。密钥也支持 ssh-agent；首次连接需要确认服务器指纹。 ").font(.caption).foregroundStyle(.secondary)
            if let error { Text(error).font(.caption).foregroundStyle(.red) }
            HStack { Spacer(); Button("取消") { dismiss() }.keyboardShortcut(.cancelAction); Button("保存") { do { var trimmed = server; trimmed.host = server.host.trimmingCharacters(in: .whitespacesAndNewlines); trimmed.username = server.username.trimmingCharacters(in: .whitespacesAndNewlines); try store.save(trimmed, secret: secret, clearSecret: clearSecret); dismiss() } catch { self.error = error.localizedDescription } }.buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction) }
        }.padding(24).frame(width: 540, height: 620)
    }
}
