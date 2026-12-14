// swift-tools-version: 6.0
import PackageDescription
let package = Package(name: "VideoDock", platforms: [.macOS(.v14)], products: [.executable(name: "VideoDock", targets: ["VideoDock"])], targets: [.executableTarget(name: "VideoDock")])
