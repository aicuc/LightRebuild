import Foundation
@main struct ProxyOwnershipTests {
    static func main() {
        let previous: [String: Any] = ["HTTPEnable":0,"HTTPSEnable":0,"ProxyAutoConfigEnable":1,"ProxyAutoConfigURLString":"http://127.0.0.1:10000/pac"]
        let applied: [String: Any] = ["HTTPEnable":1,"HTTPProxy":"127.0.0.1","HTTPPort":55555,"HTTPSEnable":1,"HTTPSProxy":"127.0.0.1","HTTPSPort":55555,"ProxyAutoConfigEnable":0,"ProxyAutoConfigURLString":"http://127.0.0.1:10000/pac","ProxyAutoDiscoveryEnable":0]
        let normal = SystemProxyManager.restoration(current: applied, previous: previous, applied: applied)!
        precondition(NSDictionary(dictionary: normal).isEqual(to: previous))
        precondition(SystemProxyManager.restoration(current: previous, previous: previous, applied: applied) == nil)
        var other = applied; other["HTTPPort"] = 10000; other["HTTPSPort"] = 10000
        precondition(SystemProxyManager.restoration(current: other, previous: previous, applied: applied) == nil, "Must leave another application's proxy unchanged")
        var unrelated = applied; unrelated["ExceptionsList"] = ["example.invalid"]
        let merged = SystemProxyManager.restoration(current: unrelated, previous: previous, applied: applied)!
        precondition(merged["HTTPEnable"] as? Int == 0 && merged["HTTPSEnable"] as? Int == 0)
        precondition(merged["ExceptionsList"] as? [String] == ["example.invalid"])
        var partial = applied; partial["HTTPSPort"] = 10000
        let handed = SystemProxyManager.restoration(current: partial, previous: previous, applied: applied)!
        precondition(handed["HTTPEnable"] as? Int == 0 && handed["HTTPSPort"] as? Int == 10000)
        precondition(handed["ProxyAutoConfigEnable"] as? Int == 0, "Partial handoff must not override another application's PAC choice")
        print("PASS: complete/partial proxy handoff, unrelated changes preserved, own dead endpoints removed")
    }
}
