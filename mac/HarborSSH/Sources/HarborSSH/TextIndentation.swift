import AppKit

/// All offsets use UTF-16, matching NSTextView selections.
struct TextIndentation {
    let range: NSRange
    let replacement: String
    let selection: NSRange

    static func edit(_ text: String, selection: NSRange, backwards: Bool) -> TextIndentation? {
        let source = text as NSString
        guard selection.location != NSNotFound, NSMaxRange(selection) <= source.length else { return nil }
        if selection.length == 0 && !backwards {
            let line = source.lineRange(for: selection)
            let column = selection.location - line.location
            let spaces = String(repeating: " ", count: 2 - column % 2)
            return Self(range: selection, replacement: spaces, selection: NSRange(location: selection.location + spaces.utf16.count, length: 0))
        }
        // A selection ending at the next line's start doesn't include that line.
        let firstLine = source.lineRange(for: NSRange(location: selection.location, length: 0))
        let lastLocation = selection.length == 0 ? selection.location : NSMaxRange(selection) - 1
        let lastLine = source.lineRange(for: NSRange(location: lastLocation, length: 0))
        let range = NSUnionRange(firstLine, lastLine)
        let block = source.substring(with: range) as NSString
        var result = ""
        var offset = 0
        var firstRemoved = 0
        repeat {
            let lineRange = block.lineRange(for: NSRange(location: offset, length: 0))
            let line = block.substring(with: lineRange)
            if backwards {
                let removed = line.hasPrefix("\t") ? 1 : line.prefix(2).prefix(while: { $0 == " " }).count
                if offset == 0 { firstRemoved = removed }
                result += String(line.dropFirst(removed))
            } else {
                result += "  " + line
            }
            offset = NSMaxRange(lineRange)
        } while offset < block.length
        guard result != block as String else { return nil }
        let newSelection: NSRange
        if selection.length == 0 {
            newSelection = NSRange(location: max(range.location, selection.location - firstRemoved), length: 0)
        } else {
            newSelection = NSRange(location: range.location, length: result.utf16.count)
        }
        return Self(range: range, replacement: result, selection: newSelection)
    }
}

final class CodeTextView: NSTextView {
    override func insertTab(_ sender: Any?) { indent(backwards: false) }
    override func insertBacktab(_ sender: Any?) { indent(backwards: true) }

    private func indent(backwards: Bool) {
        guard isEditable, let edit = TextIndentation.edit(string, selection: selectedRange(), backwards: backwards) else { return }
        breakUndoCoalescing()
        replace(edit)
        breakUndoCoalescing()
    }

    private func replace(_ edit: TextIndentation) {
        let previous = (string as NSString).substring(with: edit.range)
        let previousSelection = selectedRange()
        let undo = undoManager
        undo?.disableUndoRegistration()
        let allowed = shouldChangeText(in: edit.range, replacementString: edit.replacement)
        if allowed {
            textStorage?.replaceCharacters(in: edit.range, with: edit.replacement)
            setSelectedRange(edit.selection)
            didChangeText()
        }
        undo?.enableUndoRegistration()
        guard allowed else { return }
        let inverse = TextIndentation(range: NSRange(location: edit.range.location, length: edit.replacement.utf16.count), replacement: previous, selection: previousSelection)
        undo?.registerUndo(withTarget: self) { view in view.replace(inverse) }
        undo?.setActionName("缩进")
        scrollRangeToVisible(edit.selection)
    }
}
