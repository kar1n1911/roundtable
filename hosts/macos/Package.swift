// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "RoundtableMac",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "RoundtableMac", targets: ["RoundtableMac"])
    ],
    targets: [
        .executableTarget(name: "RoundtableMac"),
        .testTarget(name: "RoundtableMacTests", dependencies: ["RoundtableMac"]),
    ],
    swiftLanguageModes: [.v6]
)
