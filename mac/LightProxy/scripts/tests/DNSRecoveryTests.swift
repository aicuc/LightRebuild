import Foundation
@main struct DNSRecoveryTests {
    static func main() {
        let previous: [String: Any] = ["SearchDomains": ["lan"]]
        let applied: [String: Any] = ["SearchDomains": ["lan"], "ServerAddresses": ["127.0.0.1"]]
        let result = SystemDNSManager.restoration(current: applied, previous: previous, applied: applied)!
        precondition(result["ServerAddresses"] == nil, "Must restore automatic DHCP DNS, not leave dead loopback DNS")
        let explicit: [String: Any] = ["ServerAddresses": ["192.0.2.53"]]
        let original = SystemDNSManager.restoration(current: applied, previous: explicit, applied: applied)!
        precondition(original["ServerAddresses"] as? [String] == ["192.0.2.53"])
        var changed = applied; changed["SearchDomains"] = ["office.invalid"]
        let merged = SystemDNSManager.restoration(current: changed, previous: previous, applied: applied)!
        precondition(merged["SearchDomains"] as? [String] == ["office.invalid"] && merged["ServerAddresses"] == nil)
        changed["ServerAddresses"] = ["198.18.0.1"]
        precondition(SystemDNSManager.restoration(current: changed, previous: previous, applied: applied) == nil, "Must preserve DNS taken over by another VPN")
        print("PASS: automatic/explicit DNS restoration and other VPN DNS handoff")
    }
}
