import SwiftUI
import AppKit
import Combine

struct TextPage: View {
    @ObservedObject var document: TextDocument
    @ViewState<String?> private var error: String?
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Label(document.title + (document.modified ? " · 未保存" : ""), systemImage: "doc.text").font(.headline)
                Spacer()
                Button(document.remote == nil ? "另存为…" : "另存到本机…") { save(as: true) }.disabled(document.saving)
                if document.saving { ProgressView().controlSize(.small) }
                Button(document.remote == nil ? "保存" : "保存到服务器") { save() }.buttonStyle(.borderedProminent).disabled(document.saving)
            }.padding(14)
            Divider()
            RawTextEditor(text: $document.text)
            Divider()
            HStack {
                Text(document.location).lineLimit(1).truncationMode(.middle)
                Spacer()
                Text("Tab 缩进 · ⇧Tab 取消缩进 · 2 空格")
                Text("UTF-8 · \(document.text.count) 字符")
            }.font(.caption).foregroundStyle(.secondary).padding(10)
        }
        .alert("无法保存", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) { Button("好") { error = nil } } message: { Text(error ?? "") }
    }
    func save(as saveAs: Bool = false) { Task { do { _ = try await document.save(as: saveAs) } catch { self.error = error.localizedDescription } } }
}

struct TabChip: View {
    @ObservedObject var tab: WorkspaceTab
    let selected: Bool
    let select: () -> Void
    let close: () -> Void
    var body: some View {
        HStack(spacing: 8) {
            Button(action: select) {
                HStack(spacing: 6) {
                    Image(systemName: tab.icon)
                    if let document = tab.document { DocumentTabTitle(document: document) }
                    else { Text(tab.title).lineLimit(1) }
                }.padding(.vertical, 8)
            }.buttonStyle(.plain)
            if tab.kind != .files { Button(action: close) { Image(systemName: "xmark").font(.system(size: 9, weight: .semibold)) }.buttonStyle(.plain).help("关闭标签页") }
        }.font(.system(size: 12)).padding(.horizontal, 12).frame(maxWidth: 240)
        .background(selected ? Color.accentColor.opacity(0.12) : Color.clear, in: RoundedRectangle(cornerRadius: 7))
        .overlay(alignment: .bottom) { if selected { Capsule().fill(Color.accentColor).frame(height: 2).padding(.horizontal, 8) } }
    }
}
struct DocumentTabTitle: View {
    @ObservedObject var document: TextDocument
    var body: some View { HStack(spacing: 4) { Text(document.title).lineLimit(1); if document.modified { Circle().fill(Color.accentColor).frame(width: 5, height: 5).accessibilityLabel("未保存") } } }
}

struct RawTextEditor: NSViewRepresentable {
    @Binding var text: String
    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: RawTextEditor
        init(_ parent: RawTextEditor) { self.parent = parent }
        func textDidChange(_ notification: Notification) { if let view = notification.object as? NSTextView { parent.text = view.string } }
    }
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView(); scroll.hasVerticalScroller = true; scroll.autohidesScrollers = true
        let view = CodeTextView(frame: NSRect(x: 0, y: 0, width: 700, height: 500))
        view.isRichText = false; view.allowsUndo = true; view.isAutomaticQuoteSubstitutionEnabled = false; view.isAutomaticDashSubstitutionEnabled = false; view.isAutomaticTextReplacementEnabled = false; view.isAutomaticSpellingCorrectionEnabled = false
        view.isContinuousSpellCheckingEnabled = false; view.font = .monospacedSystemFont(ofSize: 14, weight: .regular); view.textContainerInset = NSSize(width: 16, height: 16)
        view.minSize = .zero; view.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        view.isVerticallyResizable = true; view.isHorizontallyResizable = false; view.autoresizingMask = [.width]; view.textContainer?.widthTracksTextView = true; view.textContainer?.containerSize = NSSize(width: 700, height: CGFloat.greatestFiniteMagnitude)
        view.string = text; view.delegate = context.coordinator; scroll.documentView = view
        DispatchQueue.main.async { view.window?.makeFirstResponder(view) }; return scroll
    }
    func updateNSView(_ scroll: NSScrollView, context: Context) {
        context.coordinator.parent = self
        if let view = scroll.documentView as? NSTextView, view.string != text { view.string = text }
    }
}
