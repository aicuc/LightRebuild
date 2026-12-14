import Testing
import AppKit
@testable import HarborSSH

struct IndentationTests {
    @Test func selectedLinesAndBoundary() throws {
        let text = "name: demo\n  child: yes\nnext: value\n"
        let edit = try #require(TextIndentation.edit(text, selection: NSRange(location: 2, length: 22), backwards: false))
        #expect(edit.replacement == "  name: demo\n    child: yes\n")
        #expect(edit.range == NSRange(location: 0, length: 24))
        let indented = (text as NSString).replacingCharacters(in: edit.range, with: edit.replacement)
        let reverse = try #require(TextIndentation.edit(indented, selection: edit.selection, backwards: true))
        #expect((indented as NSString).replacingCharacters(in: reverse.range, with: reverse.replacement) == text)
    }
    @Test func selectionIncludesFirstCharacterOfNextLine() throws {
        let edit = try #require(TextIndentation.edit("a\nb\nc", selection: NSRange(location: 1, length: 2), backwards: false))
        #expect(edit.replacement == "  a\n  b\n")
    }
    @Test func unicodeCRLFAndMixedWhitespace() throws {
        let text = "🌊中文: yes\r\n child: yes\r\n\tlast: yes"
        let edit = try #require(TextIndentation.edit(text, selection: NSRange(location: 0, length: (text as NSString).length), backwards: true))
        #expect(edit.replacement == "🌊中文: yes\r\nchild: yes\r\nlast: yes")
        #expect(edit.selection.length == edit.replacement.utf16.count)
        #expect(TextIndentation.edit("plain", selection: NSRange(location: 0, length: 5), backwards: true) == nil)
    }
    @Test func caretAndEmptyLastLine() throws {
        let edit = try #require(TextIndentation.edit("a\n", selection: NSRange(location: 2, length: 0), backwards: false))
        #expect(edit.replacement == "  "); #expect(edit.selection.location == 4)
        let stop = try #require(TextIndentation.edit("abc", selection: NSRange(location: 1, length: 0), backwards: false))
        #expect(stop.replacement == " ")
        let reverse = try #require(TextIndentation.edit("  child", selection: NSRange(location: 1, length: 0), backwards: true))
        #expect(reverse.replacement == "child"); #expect(reverse.selection.location == 0)
    }
    @Test @MainActor func nativeEditorUndoRedoAndChangeNotification() throws {
        _ = NSApplication.shared
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 400, height: 300), styleMask: [.titled], backing: .buffered, defer: false)
        let editor = CodeTextView(frame: window.contentView!.bounds)
        window.contentView = editor; editor.isRichText = false; editor.allowsUndo = true
        let delegate = ChangeProbe(); editor.delegate = delegate
        editor.string = "root:\n  child: yes\nnext: no"
        editor.setSelectedRange(NSRange(location: 0, length: 18))
        editor.insertTab(nil)
        #expect(editor.string == "  root:\n    child: yes\nnext: no")
        #expect(delegate.changes == 1)
        let undo = try #require(editor.undoManager)
        undo.undo(); #expect(editor.string == "root:\n  child: yes\nnext: no")
        undo.redo(); #expect(editor.string == "  root:\n    child: yes\nnext: no")
        editor.insertBacktab(nil); #expect(editor.string == "root:\n  child: yes\nnext: no")
    }
}
@MainActor private final class ChangeProbe: NSObject, NSTextViewDelegate {
    var changes = 0
    func textDidChange(_ notification: Notification) { changes += 1 }
}
