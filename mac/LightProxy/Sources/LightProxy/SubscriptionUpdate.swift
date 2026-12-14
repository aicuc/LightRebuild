import Foundation

struct SubscriptionRollbackFailure: LocalizedError {
    var errorDescription: String? { "新订阅未启用，原连接恢复也未完成；原订阅文件仍保留，请检查 VPN 或网络后启动。" }
}

@MainActor enum SubscriptionUpdate {
    /// Persist only after the candidate is running. Rollback is unstructured so
    /// cancellation of a download/update cannot cancel recovery of the old core.
    static func apply(activate: () async throws -> Void, commit: () throws -> Void,
                      rollback: @escaping @MainActor () async throws -> Void) async throws {
        do {
            try Task.checkCancellation()
            try await activate()
            try Task.checkCancellation()
            try commit()
        } catch {
            let original = error
            let recovery = Task { @MainActor in try await rollback() }
            do { try await recovery.value } catch { throw SubscriptionRollbackFailure() }
            throw original
        }
    }
}

enum SubscriptionDownload {
    static func fetch(_ url: URL) async throws -> Data {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 30; config.timeoutIntervalForResource = 60
        config.httpCookieStorage = nil; config.urlCache = nil
        // Bypass HTTP/HTTPS/PAC proxies; do not tear down TUN or change routing.
        config.connectionProxyDictionary = ["HTTPEnable": 0, "HTTPSEnable": 0, "SOCKSEnable": 0, "ProxyAutoConfigEnable": 0, "ProxyAutoDiscoveryEnable": 0]
        let session = URLSession(configuration: config); defer { session.invalidateAndCancel() }
        var request = URLRequest(url: url)
        request.setValue("clash.meta/LightProxy", forHTTPHeaderField: "User-Agent")
        let (stream, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode), response.expectedContentLength <= 8 * 1024 * 1024 else { throw ProfileError.failed }
        var data = Data()
        for try await byte in stream {
            guard data.count < 8 * 1024 * 1024 else { throw ProfileError.invalidSize }
            data.append(byte)
        }
        guard !data.isEmpty else { throw ProfileError.invalidSize }
        return data
    }
}
