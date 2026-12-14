import Foundation
@main struct AddressTests {
 static func main(){
    precondition(Address.parse(" example.org/a ")?.absoluteString == "https://example.org/a")
    precondition(Address.parse("http://localhost:8080/test")?.port == 8080)
    precondition(Address.parse("你好 世界")?.host == "www.bing.com")
    for s in ["","javascript:alert(1)","file:///tmp/local","https://user:pwd@example.org","data:text/html,test"] {
        precondition(Address.parse(s) == nil)
    }
    print("PASS address parsing")
 }
}
