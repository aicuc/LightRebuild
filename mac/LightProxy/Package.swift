// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "LightProxy",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "LightProxy", targets: ["LightProxy"])],
    targets: [.executableTarget(name: "LightProxy")]
)
