import Foundation
import AppKit
import CryptoKit

func check(_ condition: Bool, line: UInt = #line) {
    if !condition { FileHandle.standardError.write(Data("Check failed at line \(line)\n".utf8)); exit(1) }
}
@main struct ClipTests {
    @MainActor static func main() throws {
        FileHandle.standardOutput.write(Data("stage 1: rules\n".utf8))
        let now = Date()
        var prefs = ClipPreferences(); prefs.itemLimit = 2; prefs.retentionDays = 7
        let old = now.addingTimeInterval(-10 * 86400)
        let a = ClipEntry(kind: .text, content: Data("A".utf8), date: old, source: "Test")
        var pin = ClipEntry(kind: .text, content: Data("PIN".utf8), date: old, source: "Test"); pin.pinned = true
        let b = ClipEntry(kind: .text, content: Data("B".utf8), date: now, source: "Test")
        check(ClipRules.trimmed([a, pin, b], preferences: prefs, now: now).map(\.id).contains(pin.id))
        check(!ClipRules.trimmed([a, pin, b], preferences: prefs, now: now).map(\.id).contains(a.id))
        let repeated = ClipRules.inserting(ClipEntry(kind: .text, content: pin.content, date: now, source: "New"), into: [pin], preferences: prefs)
        check(repeated.count == 1 && repeated[0].pinned && repeated[0].id == pin.id)
        check(ClipRules.shouldSkip(types: ["org.nspasteboard.ConcealedType"], sourceBundle: "test", excluded: []))
        check(ClipRules.shouldSkip(types: [], sourceBundle: "secret.app", excluded: ["secret.app"]))
        check(!ClipRules.shouldSkip(types: ["public.utf8-plain-text"], sourceBundle: "test", excluded: []))
        let pressure = (0..<5).map { i in ClipEntry(kind: .image, content: Data(repeating: UInt8(i), count: 8 * 1024 * 1024), date: now.addingTimeInterval(Double(i)), source: "Test") }
        var more = prefs; more.itemLimit = 100
        check(ClipRules.trimmed(pressure, preferences: more).reduce(0, { $0 + $1.content.count }) <= ClipRules.maximumBytes)
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("clipharbor-test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        FileHandle.standardOutput.write(Data("stage 2: vault\n".utf8))
        let key = SymmetricKey(size: .bits256), vault = try ClipVault(directory: dir, key: key)
        try vault.save([pin, b]); let restored = try vault.load(); check(restored == [pin, b])
        let encrypted = try Data(contentsOf: vault.historyURL)
        check(encrypted.range(of: Data("PIN".utf8)) == nil)
        let permissions = try FileManager.default.attributesOfItem(atPath: vault.historyURL.path)[.posixPermissions] as! NSNumber
        check(permissions.intValue & 0o777 == 0o600)
        let wrong = try ClipVault(directory: dir, key: SymmetricKey(size: .bits256))
        do { _ = try wrong.load(); fatalError("Wrong key accepted") } catch {}
        FileHandle.standardOutput.write(Data("stage 3: model\n".utf8))
        let model = ClipModel(vaultOverride: vault, skipTimer: true)
        check(!model.recording)
        let pasteboard = NSPasteboard.withUniqueName()
        defer { pasteboard.clearContents() }
        pasteboard.clearContents(); pasteboard.setString("private test text", forType: .string)
        model.capture(pasteboard: pasteboard, sourceName: "Test", sourceBundle: "test.local")
        check(model.entries.contains { $0.text == "private test text" })
        Thread.sleep(forTimeInterval: 2)
        let deferred = try vault.load(); check(deferred.contains { $0.text == "private test text" })
        let count = model.entries.count
        pasteboard.clearContents(); pasteboard.setString("hidden", forType: .string); pasteboard.setData(Data(), forType: .init("org.nspasteboard.ConcealedType"))
        model.capture(pasteboard: pasteboard, sourceName: "Test", sourceBundle: "test.local")
        check(model.entries.count == count)
        pasteboard.clearContents(); pasteboard.setString(String(repeating: "x", count: ClipRules.maximumTextBytes + 1), forType: .string)
        model.capture(pasteboard: pasteboard, sourceName: "Test", sourceBundle: "test.local")
        check(model.entries.count == count)
        FileHandle.standardOutput.write(Data("stage 4: image\n".utf8))
        let image = NSImage(size: NSSize(width: 2, height: 2)); image.lockFocus(); NSColor.blue.setFill(); NSBezierPath(rect: NSRect(x: 0, y: 0, width: 2, height: 2)).fill(); image.unlockFocus()
        let png = NSBitmapImageRep(data: image.tiffRepresentation!)!.representation(using: .png, properties: [:])!
        pasteboard.clearContents(); pasteboard.setData(png, forType: .png)
        model.capture(pasteboard: pasteboard, sourceName: "Test", sourceBundle: "test.local")
        check(model.entries.contains { $0.kind == .image })
        FileHandle.standardOutput.write(Data("stage 5: flush\n".utf8))
        model.flush(); let stored = try vault.load(); check(stored.count == model.entries.count)
        print("ClipHarbor: expiry, pins, dedup, sensitive types, exclusions, capacity, AES-GCM, wrong-key rejection, permissions, private pasteboard text/image checks passed")
    }
}
