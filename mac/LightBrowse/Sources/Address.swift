import Foundation
enum Address {
    static func parse(_ text: String) -> URL? {
        let s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty, s.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }
        let explicit = s.range(of: #"^[A-Za-z][\w+.-]*:"# , options: .regularExpression) != nil
        let port = s.range(of: #"^[a-zA-Z0-9.-]+:\d+(/|$)"#, options: .regularExpression) != nil
        if explicit && !port && !["https://","http://"].contains(where: s.lowercased().hasPrefix) { return nil }
        if !explicit && !s.hasPrefix("[") && (s.contains(" ") || (!s.contains(".") && s != "localhost")) {
            var search = URLComponents(string: "https://www.bing.com/search")!
            search.queryItems = [URLQueryItem(name: "q", value: s)]
            return search.url
        }
        let target = explicit && !port ? s : "https://" + s
        guard let url = URL(string: target), let host = url.host, !host.isEmpty, url.user == nil, url.password == nil,
              ["https","http"].contains(url.scheme?.lowercased() ?? "") else { return nil }
        return url
    }
}
