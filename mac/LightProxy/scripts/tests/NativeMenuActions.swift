import AppKit
@main struct NativeMenuActions {
    @MainActor static func main() {
        let app = NSApplication.shared
        let menu = NSMenu(); menu.autoenablesItems = false
        var count = 0
        autoreleasepool {
            let item = ActionMenuItem(title: "节点", handler: { count += 1 })
            menu.addItem(item)
        }
        let item = menu.items[0]
        precondition(item.target === item && item.isEnabled)
        precondition(app.sendAction(item.action!, to: item.target, from: item))
        precondition(count == 1, "Native menu did not invoke its retained action")
        print("PASS: native menu action remains retained and invokes after construction")
    }
}
