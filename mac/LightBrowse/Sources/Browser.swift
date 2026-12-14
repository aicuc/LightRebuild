import AppKit
import WebKit

@MainActor final class Browser: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    private let window = NSWindow(contentRect: NSRect(x:0,y:0,width:1060,height:730),
                                  styleMask:[.titled,.closable,.resizable,.miniaturizable],backing:.buffered,defer:false)
    private let field = NSTextField()
    private let status = NSTextField(labelWithString:"")
    private let web: WKWebView = {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        return WKWebView(frame:.zero,configuration:config)
    }()
    private let testing = CommandLine.arguments.contains("--self-test")
    private lazy var back = button("chevron.left", "后退", #selector(previous))
    private lazy var forward = button("chevron.right", "前进", #selector(next))
    private lazy var reload = button("arrow.clockwise", "刷新或停止", #selector(refresh))
    private func button(_ icon:String,_ title:String,_ action:Selector) -> NSButton {
        let b = NSButton(image:NSImage(systemSymbolName:icon,accessibilityDescription:title)!, target:self,action:action)
        b.bezelStyle = .texturedRounded; b.toolTip = title
        return b
    }
    func applicationDidFinishLaunching(_ notification:Notification) {
        web.navigationDelegate = self; web.uiDelegate = self
        if testing {
            DispatchQueue.main.asyncAfter(deadline:.now()+20){ exit(2) }
            web.loadHTMLString("<title>OK</title><p id='test'>LightBrowse</p>", baseURL:nil)
            return
        }
        let bar = NSMenu()
        for (title,items) in [
          ("轻览",[("退出轻览","terminate:","q")]),
          ("编辑",[("撤销","undo:","z"),("剪切","cut:","x"),("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")]),
          ("浏览",[("地址栏","focus","l"),("后退","previous","["),("前进","next","]"),("刷新或停止","refresh","r"),("关闭窗口","performClose:","w")])
        ] {
            let menu = NSMenu(title:title)
            bar.addItem(withTitle:title,action:nil,keyEquivalent:"").submenu = menu
            for (label,cmd,key) in items {
                let item = menu.addItem(withTitle:label, action:NSSelectorFromString(cmd), keyEquivalent:key)
                if !cmd.hasSuffix(":"){ item.target = self }
            }
        }
        NSApp.mainMenu = bar
        field.placeholderString = "输入网址，或用必应搜索"; field.bezelStyle = .roundedBezel
        field.target = self; field.action = #selector(go)
        field.setContentCompressionResistancePriority(.defaultLow, for:.horizontal)
        field.setContentHuggingPriority(.defaultLow,for:.horizontal)
        let row = NSStackView(views:[back,forward,reload,field,button("arrow.right","打开",#selector(go))])
        row.spacing = 7
        status.font = .systemFont(ofSize:12); status.textColor = .secondaryLabelColor
        status.lineBreakMode = .byTruncatingTail
        let root = window.contentView!
        for child in [row,web,status] { child.translatesAutoresizingMaskIntoConstraints = false; root.addSubview(child) }
        NSLayoutConstraint.activate([
            row.leadingAnchor.constraint(equalTo:root.leadingAnchor,constant:12),
            row.trailingAnchor.constraint(equalTo:root.trailingAnchor,constant:-12),
            row.topAnchor.constraint(equalTo:root.topAnchor,constant:9),row.heightAnchor.constraint(equalToConstant:30),
            status.leadingAnchor.constraint(equalTo:row.leadingAnchor),status.trailingAnchor.constraint(equalTo:row.trailingAnchor),
            status.bottomAnchor.constraint(equalTo:root.bottomAnchor,constant:-4),status.heightAnchor.constraint(equalToConstant:19),
            web.topAnchor.constraint(equalTo:row.bottomAnchor,constant:9),web.bottomAnchor.constraint(equalTo:status.topAnchor,constant:-4),
            web.leadingAnchor.constraint(equalTo:root.leadingAnchor),web.trailingAnchor.constraint(equalTo:root.trailingAnchor)])
        web.allowsBackForwardNavigationGestures = true
        window.title = "轻览"; window.minSize = NSSize(width:440,height:300);window.center()
        window.isReleasedWhenClosed = false; window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps:true)
        update();status.stringValue = "本次会话使用临时网站数据，退出即结束。"
        web.loadHTMLString("""
        <meta charset=utf-8><style>body{background:#fafaf6;color:#20231f;font:17px -apple-system;display:grid;place-items:center}
        b{font-size:42px;letter-spacing:-2px}i{font-style:normal;color:#d34415}p{color:#65685f}a{color:#bd421c}</style>
        <section><b>轻览<i>。</i></b><p>按 ⌘L 输入网址或搜索词。</p><a href="https://aicuc.github.io/LightRebuild/">打开轻重构工具目录 ↗</a></section>
        """,baseURL:nil)
        focus()
    }
    @objc func focus(){ window.makeFirstResponder(field);field.selectText(nil) }
    @objc func go(){
        guard let url = Address.parse(field.stringValue) else { status.stringValue = "请输入有效的 HTTP 或 HTTPS 地址";return }
        window.makeFirstResponder(web);web.load(URLRequest(url:url))
    }
    @objc func previous(){ web.goBack() }
    @objc func next(){ web.goForward() }
    @objc func refresh(){ if web.isLoading {web.stopLoading()} else {web.reload()} }
    func update(){
        back.isEnabled = web.canGoBack;forward.isEnabled = web.canGoForward
        reload.image = NSImage(systemSymbolName:web.isLoading ? "xmark":"arrow.clockwise", accessibilityDescription:"刷新或停止")
        if let u = web.url,u.scheme != "about" { field.stringValue = u.absoluteString }
        else if field.currentEditor() == nil { field.stringValue = "" }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void){
        guard let u = navigationAction.request.url else {decisionHandler(.cancel);return}
        let allowed = ["http","https"].contains(u.scheme?.lowercased() ?? "") || u.absoluteString == "about:blank"
        if !allowed && navigationAction.targetFrame?.isMainFrame != false { status.stringValue = "仅支持 HTTP 和 HTTPS 网页" }
        if allowed && navigationAction.targetFrame == nil {decisionHandler(.cancel);web.load(navigationAction.request);return}
        decisionHandler(allowed ? .allow:.cancel)
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if !testing {status.stringValue = "正在载入…";update()}
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!){if !testing {update()}}
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if testing {
            web.evaluateJavaScript("document.getElementById('test').textContent"){ value,error in
                guard value as? String == "LightBrowse",error == nil else {exit(3)}
                print("PASS WebKit navigation and DOM");exit(0)
            }
            return
        }
        update();window.title = (web.title ?? "轻览") + " · 轻览"
        status.stringValue = web.url?.scheme == "http" ? "未加密的 HTTP 连接" : "临时会话  ·  ⌘L 地址栏"
    }
    func failed(_ error:Error){
        if testing {exit(1)}
        update();status.stringValue = error.localizedDescription
    }
    func webView(_ webView: WKWebView,didFail navigation: WKNavigation!,withError error:Error){failed(error)}
    func webView(_ webView: WKWebView,didFailProvisionalNavigation navigation: WKNavigation!,withError error:Error){failed(error)}
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool {true}
}
@main struct Launch {
@MainActor static func main() {
let app = NSApplication.shared
let delegate = Browser()
app.delegate = delegate
app.setActivationPolicy(CommandLine.arguments.contains("--self-test") ? .accessory : .regular)
withExtendedLifetime(delegate) { app.run() }
}
}
