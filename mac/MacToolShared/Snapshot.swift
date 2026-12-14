import AppKit

@MainActor func snapshotOwnView(_ window: NSWindow, to path: String) {
    // Render only this application's synthetic preview window, even when another app is foreground.
    window.orderBack(nil)
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        process.arguments = ["-x", "-o", "-l", String(window.windowNumber), path]
        do {
            try process.run(); process.waitUntilExit()
            guard process.terminationStatus == 0 else { exit(3) }
            print("Own-window snapshot saved")
        } catch { FileHandle.standardError.write(Data("Snapshot failed\n".utf8)); exit(4) }
        NSApp.terminate(nil)
    }
}
