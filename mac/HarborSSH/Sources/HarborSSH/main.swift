import SwiftUI
import AppKit
import Darwin

struct HarborApp: App {
    @NSApplicationDelegateAdaptor(HarborDelegate.self) private var delegate
    @StateObject private var store = Store()
    @StateObject private var workspace = Workspace.shared
    var body: some Scene {
        WindowGroup("Harbor SSH") { ContentView().environmentObject(store).onAppear { NSApplication.shared.setActivationPolicy(.regular); NSApplication.shared.activate(ignoringOtherApps: true) } }
            .defaultSize(width: 1200, height: 780)
            .commands {
                CommandGroup(replacing: .newItem) {
                    Button("新建文本页") { workspace.newText() }.keyboardShortcut("n")
                    Button("打开文本文件…") { workspace.pickText() }.keyboardShortcut("o")
                    Button("新建本机终端") { workspace.newLocalTerminal() }.keyboardShortcut("t", modifiers: [.command, .shift])
                    Button("新建 SSH 终端…") { workspace.quickSSH = true }.keyboardShortcut("k", modifiers: [.command, .shift])
                }
                CommandGroup(replacing: .saveItem) {
                    Button("保存") { workspace.save() }.keyboardShortcut("s").disabled(workspace.active?.document == nil)
                    Button("另存为…") { workspace.save(as: true) }.keyboardShortcut("s", modifiers: [.command, .shift]).disabled(workspace.active?.document == nil)
                }
                CommandMenu("标签页") {
                    Button("关闭当前标签页") { if let tab = workspace.active { workspace.close(tab) } }.keyboardShortcut("w").disabled(workspace.active?.kind == .files)
                }
            }
    }
}
if CommandLine.arguments.contains("--askpass") {
    guard let id = ProcessInfo.processInfo.environment["HARBOR_CREDENTIAL"], let secret = Secrets.read(id) else { exit(1) }
    print(secret); exit(0)
} else { HarborApp.main() }
