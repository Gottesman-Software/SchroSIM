// swift-tools-version: 5.9
import Foundation
import PackageDescription

let studioUISourcePath = "studio/core-swift/Sources/schrosim-studio"
let studioUITestsPath = "studio/core-swift/Tests/SchroSIMStudioTests"
let hasStudioUI = FileManager.default.fileExists(atPath: studioUISourcePath)

var products: [Product] = [
    .library(
        name: "SchroSIM",
        targets: ["SchroSIM"]
    ),
    .executable(
        name: "schrosim-cli",
        targets: ["schrosim-cli"]
    ),
]

if hasStudioUI {
    products.append(
        .executable(
            name: "schrosim-studio",
            targets: ["schrosim-studio"]
        )
    )
}

var targets: [Target] = [
    // =========================
    // Core library
    // =========================
    .target(
        name: "SchroSIM",
        path: "core-swift/Sources/SchroSIM"
    ),

    // =========================
    // CLI executable
    // =========================
    .executableTarget(
        name: "schrosim-cli",
        dependencies: ["SchroSIM"],
        path: "core-swift/Sources/schrosim-cli"
    ),

    // =========================
    // Tests
    // =========================
    .testTarget(
        name: "SchroSIMTests",
        dependencies: ["SchroSIM"],
        path: "core-swift/Tests/SchroSIMTests"
    ),
]

if hasStudioUI {
    targets.append(
        .executableTarget(
            name: "schrosim-studio",
            dependencies: ["SchroSIM"],
            path: studioUISourcePath
        )
    )

    if FileManager.default.fileExists(atPath: studioUITestsPath) {
        targets.append(
            .testTarget(
                name: "SchroSIMStudioTests",
                dependencies: ["schrosim-studio"],
                path: studioUITestsPath
            )
        )
    }
}

let package = Package(
    name: "SchroSIM",
    platforms: [
        .macOS(.v13)
    ],
    products: products,
    targets: targets
)
