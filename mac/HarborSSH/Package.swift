// swift-tools-version: 5.9
import PackageDescription
let package = Package(name: "HarborSSH", platforms: [.macOS(.v14)], products: [.executable(name: "HarborSSH", targets: ["HarborSSH"])], dependencies: [.package(url: "https://github.com/migueldeicaza/SwiftTerm.git", exact: "1.20.0")], targets: [.executableTarget(name: "HarborSSH", dependencies: [.product(name: "SwiftTerm", package: "SwiftTerm")]), .testTarget(name: "HarborSSHTests", dependencies: ["HarborSSH"])])
