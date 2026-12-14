import Foundation
import Darwin

@_silgen_name("proc_pidpath")
func wireProcessPath(_ pid: Int32, _ buffer: UnsafeMutableRawPointer, _ size: UInt32) -> Int32

enum WireError: Error { case unavailable, untrustedPeer, timedOut, invalidResponse }

enum LocalHTTP {
    private static let maxBytes = 8 * 1024 * 1024

    static func request(socketPath: String, expectedExecutable: String, path: String, method: String = "GET", body: Data? = nil, firstChunk: Bool = false) throws -> Data {
        guard ["GET", "PUT", "PATCH", "DELETE"].contains(method), path.hasPrefix("/"), !path.contains("\r"), !path.contains("\n") else { throw WireError.invalidResponse }
        var st = stat()
        guard lstat(socketPath, &st) == 0, st.st_uid == 0,
              st.st_mode & mode_t(S_IFMT) == mode_t(S_IFSOCK) else { throw WireError.untrustedPeer }
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw WireError.unavailable }
        defer { close(fd) }
        var noSigPipe: Int32 = 1
        guard setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, socklen_t(MemoryLayout<Int32>.size)) == 0,
              fcntl(fd, F_SETFL, O_NONBLOCK) != -1 else { throw WireError.unavailable }
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let bytes = Array(socketPath.utf8CString)
        guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else { throw WireError.unavailable }
        withUnsafeMutableBytes(of: &addr.sun_path) { buffer in
            bytes.withUnsafeBytes { source in buffer.copyBytes(from: source) }
        }
        let deadline = Date().addingTimeInterval(8)
        let status = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
        if status != 0 {
            guard errno == EINPROGRESS || errno == EAGAIN else { throw WireError.unavailable }
            try wait(fd, events: Int16(POLLOUT), deadline: deadline)
            var socketError: Int32 = 0
            var size = socklen_t(MemoryLayout<Int32>.size)
            guard getsockopt(fd, SOL_SOCKET, SO_ERROR, &socketError, &size) == 0 && socketError == 0 else { throw WireError.unavailable }
        }
        try verifyPeer(fd, expectedExecutable: expectedExecutable)
        let content = body ?? Data()
        var request = Data("\(method) \(path) HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: \(content.count)\r\n\r\n".utf8)
        request.append(content)
        try writeAll(fd, data: request, deadline: deadline)
        var buffer = Data()
        var headerEnd: Int?
        var contentLength: Int?
        var chunked = false
        while true {
            if let end = headerEnd {
                let responseBody = buffer.subdata(in: end..<buffer.count)
                if chunked, let decoded = try decodeChunks(responseBody, firstOnly: firstChunk) { return decoded }
                if let contentLength, responseBody.count >= contentLength { return responseBody.prefix(contentLength) }
            }
            try wait(fd, events: Int16(POLLIN), deadline: deadline)
            var bytes = [UInt8](repeating: 0, count: 16_384)
            let n = recv(fd, &bytes, bytes.count, 0)
            if n == 0 {
                guard let end = headerEnd else { throw WireError.invalidResponse }
                let bodyData = buffer.subdata(in: end..<buffer.count)
                if chunked { guard let decoded = try decodeChunks(bodyData, firstOnly: firstChunk) else { throw WireError.invalidResponse }; return decoded }
                if let length = contentLength, bodyData.count < length { throw WireError.invalidResponse }
                return bodyData
            }
            if n < 0 { if errno == EAGAIN || errno == EINTR { continue }; throw WireError.unavailable }
            buffer.append(contentsOf: bytes.prefix(n))
            guard buffer.count <= maxBytes else { throw WireError.invalidResponse }
            if headerEnd == nil, let range = buffer.range(of: Data("\r\n\r\n".utf8)) {
                let head = String(decoding: buffer.prefix(range.lowerBound), as: UTF8.self)
                let lines = head.components(separatedBy: "\r\n")
                let status = lines.first?.split(separator: " ").dropFirst().first.flatMap { Int($0) } ?? 0
                guard (200..<300).contains(status) else { throw WireError.invalidResponse }
                for line in lines.dropFirst() {
                    let pair = line.split(separator: ":", maxSplits: 1)
                    guard pair.count == 2 else { continue }
                    let name = pair[0].trimmingCharacters(in: .whitespaces).lowercased()
                    let value = pair[1].trimmingCharacters(in: .whitespaces).lowercased()
                    if name == "content-length" { contentLength = Int(value) }
                    if name == "transfer-encoding", value.contains("chunked") { chunked = true }
                }
                if status == 204 { return Data() }
                headerEnd = range.upperBound
            }
        }
    }

    private static func verifyPeer(_ fd: Int32, expectedExecutable: String) throws {
        var uid: uid_t = 1, gid: gid_t = 0
        guard getpeereid(fd, &uid, &gid) == 0, uid == 0 else { throw WireError.untrustedPeer }
        var pid: pid_t = 0
        var size = socklen_t(MemoryLayout<pid_t>.size)
        guard getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &pid, &size) == 0, pid > 0 else { throw WireError.untrustedPeer }
        var buffer = [CChar](repeating: 0, count: 4096)
        let count = wireProcessPath(pid, &buffer, UInt32(buffer.count))
        guard count > 0, String(cString: buffer) == expectedExecutable else { throw WireError.untrustedPeer }
    }

    private static func wait(_ fd: Int32, events: Int16, deadline: Date) throws {
        while true {
            let remaining = deadline.timeIntervalSinceNow
            guard remaining > 0 else { throw WireError.timedOut }
            var descriptor = pollfd(fd: fd, events: events, revents: 0)
            let result = poll(&descriptor, 1, Int32(min(remaining * 1000, 5000)))
            if result > 0 { return }
            if result == 0 { throw WireError.timedOut }
            if errno != EINTR { throw WireError.unavailable }
        }
    }

    private static func writeAll(_ fd: Int32, data: Data, deadline: Date) throws {
        var offset = 0
        while offset < data.count {
            try wait(fd, events: Int16(POLLOUT), deadline: deadline)
            let written = data.withUnsafeBytes { raw in send(fd, raw.baseAddress!.advanced(by: offset), raw.count - offset, 0) }
            if written < 0 { if errno == EAGAIN || errno == EINTR { continue }; throw WireError.unavailable }
            guard written > 0 else { throw WireError.unavailable }
            offset += written
        }
    }

    /// Parse HTTP/1.1 chunks without buffering an unbounded traffic stream.
    private static func decodeChunks(_ data: Data, firstOnly: Bool) throws -> Data? {
        let marker = Data("\r\n".utf8)
        var offset = 0
        var output = Data()
        while offset < data.count {
            guard let end = data.range(of: marker, in: offset..<data.count) else { return nil }
            let sizeText = String(decoding: data.subdata(in: offset..<end.lowerBound), as: UTF8.self).split(separator: ";", maxSplits: 1).first ?? ""
            guard let size = Int(sizeText, radix: 16), size >= 0, size <= maxBytes else { throw WireError.invalidResponse }
            let start = end.upperBound
            guard size <= data.count - start, data.count - start - size >= 2 else { return nil }
            guard data.subdata(in: (start + size)..<(start + size + 2)) == marker else { throw WireError.invalidResponse }
            if size == 0 { return output }
            output.append(data.subdata(in: start..<(start + size)))
            guard output.count <= maxBytes else { throw WireError.invalidResponse }
            if firstOnly { return output }
            offset = start + size + 2
        }
        return nil
    }
}

/// Bounded length-prefixed IPC. Neither commands nor credentials enter argv.
enum ServiceWire {
    static let socketPath = "/var/run/lightproxy-control.sock"
    static let helperPath = "/Library/PrivilegedHelperTools/local.lightproxy/LightProxyService"
    static let maximum = 96 * 1024 * 1024
    static func startRequest(configuration: [String: Any], files: [String: String], tun: Bool, port: UInt16, mode: String) throws -> [String: Any] {
        guard ["rule", "global", "direct"].contains(mode) else { throw WireError.invalidResponse }
        var config = configuration
        config["mode"] = mode
        let request: [String: Any] = ["action": "start", "configuration": config, "files": files, "tun": tun, "port": Int(port)]
        guard JSONSerialization.isValidJSONObject(request) else { throw WireError.invalidResponse }
        return request
    }
    static func configure(_ fd: Int32) {
        var t = timeval(tv_sec: 25, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &t, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &t, socklen_t(MemoryLayout<timeval>.size))
        var flag: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &flag, socklen_t(MemoryLayout<Int32>.size))
    }
    static func peer(_ fd: Int32) throws -> (uid_t, String) {
        var uid: uid_t = 0, gid: gid_t = 0, pid: pid_t = 0
        var size = socklen_t(MemoryLayout<pid_t>.size)
        guard getpeereid(fd, &uid, &gid) == 0,
              getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &pid, &size) == 0 else { throw WireError.untrustedPeer }
        var chars = [CChar](repeating: 0, count: 4096)
        guard wireProcessPath(pid, &chars, UInt32(chars.count)) > 0 else { throw WireError.untrustedPeer }
        return (uid, String(cString: chars))
    }
    static func send(_ value: [String: Any], fd: Int32) throws {
        guard JSONSerialization.isValidJSONObject(value) else { throw WireError.invalidResponse }
        let payload = try JSONSerialization.data(withJSONObject: value)
        guard payload.count < maximum else { throw WireError.invalidResponse }
        var length = UInt32(payload.count).bigEndian
        var data = withUnsafeBytes(of: &length) { Data($0) }; data.append(payload)
        var offset = 0
        while offset < data.count {
            let n = data.withUnsafeBytes { Darwin.send(fd, $0.baseAddress!.advanced(by: offset), $0.count-offset, 0) }
            guard n > 0 else { throw WireError.unavailable }; offset += n
        }
    }
    private static func receive(_ count: Int, fd: Int32) throws -> Data {
        var data = Data(count: count); var offset = 0
        while offset < count {
            let n = data.withUnsafeMutableBytes { recv(fd, $0.baseAddress!.advanced(by: offset), count-offset, 0) }
            guard n > 0 else { throw WireError.unavailable }; offset += n
        }
        return data
    }
    static func read(fd: Int32) throws -> [String: Any] {
        let head = try receive(4, fd: fd)
        let size = head.reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        guard size > 0 && size < maximum else { throw WireError.invalidResponse }
        let data = try receive(Int(size), fd: fd)
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw WireError.invalidResponse }
        return object
    }
    static func call(_ request: [String: Any]) throws -> [String: Any] {
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw WireError.unavailable }; defer { close(fd) }
        configure(fd)
        var addr = sockaddr_un(); addr.sun_family = sa_family_t(AF_UNIX)
        addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let name = Array(socketPath.utf8CString)
        withUnsafeMutableBytes(of: &addr.sun_path) { dst in name.withUnsafeBytes { dst.copyBytes(from: $0) } }
        let result = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
        guard result == 0 else { throw WireError.unavailable }
        let identity = try peer(fd)
        guard identity.0 == 0 && identity.1 == helperPath else { throw WireError.untrustedPeer }
        try send(request, fd: fd)
        return try read(fd: fd)
    }
}
