import Foundation

func XCTAssertEqual<T: Equatable>(_ a: T, _ b: T, _ label: String = "") { precondition(a == b, "Expected \(b), got \(a) \(label)") }
func XCTAssertTrue(_ a: Bool) { precondition(a) }
func XCTAssertFalse(_ a: Bool) { precondition(!a) }
func XCTAssertNil<T>(_ a: T?) { precondition(a == nil) }
func XCTAssertLessThan<T: Comparable>(_ a: T, _ b: T) { precondition(a < b) }
func XCTAssertThrowsError<T>(_ expression: @autoclosure () throws -> T, _ label: String = "") {
    do { _ = try expression(); preconditionFailure("Expected failure: " + label) } catch {}
}
@main struct CoreTests {
    static func main() throws {
        let suite = CoreTests()
        try suite.testURLValidation()
        try suite.testShellMetacharactersAreOneURLArgument()
        suite.testDownloadLocationAndFormat()
        suite.testBrowserCookiesRequireOptIn()
        suite.testOutputCannotEscapeDownloadDirectory()
        try suite.testDurationAndUnknownMetadata()
        try suite.testProcessStreamsOutputAndExit()
        try suite.testCancellationBeforeStart()
        try suite.testTimeoutStopsProcess()
        try suite.testGroupedTimeoutStopsChildren()
        print("10 core checks passed")
    }
    func testURLValidation() throws {
        XCTAssertEqual(try Commands.validatedURL(" https://www.youtube.com/watch?v=test&list=abc \n"), "https://www.youtube.com/watch?v=test&list=abc")
        for input in ["file:///etc/passwd", "--exec=bad", "https://user:pass@example.com/a", "https://", "https://example.com/a\n--exec=bad", "https://example.com/a b"] {
            XCTAssertThrowsError(try Commands.validatedURL(input), input)
        }
    }
    func testShellMetacharactersAreOneURLArgument() throws {
        let input = "https://example.com/video?name=$(touch%20/tmp/bad);x=1&foo=bar"
        let args = Commands.info(url: try Commands.validatedURL(input), toolDirectory: URL(fileURLWithPath: "/Applications/拾影.app/Contents/Resources/Tools"))
        XCTAssertEqual(Array(args.suffix(2)), ["--", input])
        XCTAssertTrue(args.contains("--ignore-config"))
        XCTAssertTrue(args.contains("--no-plugin-dirs"))
        XCTAssertTrue(args.contains("--no-playlist"))
    }
    func testBrowserCookiesRequireOptIn() {
        let tools = URL(fileURLWithPath: "/tmp/tools")
        XCTAssertFalse(Commands.info(url: "https://example.com/v", toolDirectory: tools).contains("--cookies-from-browser"))
        let args = Commands.info(url: "https://example.com/v", toolDirectory: tools, browser: .chrome)
        XCTAssertEqual(args[args.firstIndex(of: "--cookies-from-browser")! + 1], "chrome")
    }
    func testDownloadLocationAndFormat() {
        let dir = URL(fileURLWithPath: "/tmp/download folder")
        let args = Commands.download(url: "https://example.com/v", folder: dir, quality: .high, toolDirectory: dir)
        XCTAssertEqual(args[args.firstIndex(of: "--paths")! + 1], dir.path)
        XCTAssertTrue(args.contains("--no-overwrites"))
        XCTAssertTrue(Quality.high.format.contains("[height<=?1080]"))
        XCTAssertFalse(Quality.best.format.contains("height<="))
    }
    func testOutputCannotEscapeDownloadDirectory() {
        let dir = URL(fileURLWithPath: "/tmp/videodock-test")
        XCTAssertNil(Commands.outputURL(line: "VD_FILE:\"/tmp/elsewhere.mp4\"", folder: dir))
        XCTAssertNil(Commands.outputURL(line: "VD_FILE:\"/tmp/videodock-test/../../outside.mp4\"", folder: dir))
        XCTAssertNil(Commands.outputURL(line: "VD_FILE:\"/tmp/videodock-test/evil.command\"", folder: dir))
        XCTAssertEqual(Commands.outputURL(line: "VD_FILE:\"/tmp/videodock-test/你好.mp4\"", folder: dir)?.lastPathComponent, "你好.mp4")
    }
    func testDurationAndUnknownMetadata() throws {
        let info = try JSONDecoder().decode(VideoInfo.self, from: Data("{\"title\":\"Demo\",\"duration\":3661,\"is_live\":false}".utf8))
        XCTAssertEqual(info.durationText, "1:01:01")
        let unknown = try JSONDecoder().decode(VideoInfo.self, from: Data("{\"title\":\"Demo\"}".utf8))
        XCTAssertEqual(unknown.durationText, "时长未知")
    }
    func testProcessStreamsOutputAndExit() throws {
        let task = ProcessTask()
        let result = try task.run(executable: URL(fileURLWithPath: "/usr/bin/printf"), arguments: ["first\nsecond\n"], timeout: 5) { _ in }
        XCTAssertEqual(result.status, 0)
        XCTAssertEqual(result.lines, ["first", "second"])
        XCTAssertFalse(result.cancelled)
    }
    func testCancellationBeforeStart() throws {
        let task = ProcessTask(); task.cancel()
        let result = try task.run(executable: URL(fileURLWithPath: "/usr/bin/false"), arguments: [], timeout: 5) { _ in }
        XCTAssertTrue(result.cancelled)
        XCTAssertEqual(result.status, -1)
    }
    func testGroupedTimeoutStopsChildren() throws {
        let task = ProcessTask()
        let host = URL(fileURLWithPath: CommandLine.arguments[1])
        let start = Date()
        let result = try task.run(executable: host, arguments: ["/bin/sh", "-c", "sleep 30 & wait"], timeout: 0.2, grouped: true) { _ in }
        XCTAssertTrue(result.cancelled)
        XCTAssertTrue(result.timedOut)
        XCTAssertLessThan(Date().timeIntervalSince(start), 6)
    }
    func testTimeoutStopsProcess() throws {
        let task = ProcessTask()
        let before = Date()
        let result = try task.run(executable: URL(fileURLWithPath: "/bin/sleep"), arguments: ["30"], timeout: 0.1) { _ in }
        XCTAssertTrue(result.timedOut)
        XCTAssertTrue(result.cancelled)
        XCTAssertLessThan(Date().timeIntervalSince(before), 6)
    }
}
