import AppKit

/// Opens a project in another app. Apps that are not installed are left out.
enum ProjectApp: String, CaseIterable, Identifiable {
    case cursor, vscode, orca, finder, terminal

    var id: String { rawValue }

    var label: String {
        switch self {
        case .cursor: "Cursor"
        case .vscode: "VS Code"
        case .orca: "Orca"
        case .finder: "访达"
        case .terminal: "终端"
        }
    }

    private var bundleIdentifier: String {
        switch self {
        case .cursor: "com.todesktop.230313mzl4w4u92"
        case .vscode: "com.microsoft.VSCode"
        case .orca: "com.stablyai.orca"
        case .finder: "com.apple.finder"
        case .terminal: "com.apple.Terminal"
        }
    }

    var applicationURL: URL? {
        NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleIdentifier)
    }

    static var installed: [ProjectApp] { allCases.filter { $0.applicationURL != nil } }

    /// Only code editors can show a single file.
    var opensFiles: Bool { self == .cursor || self == .vscode }

    @MainActor
    func open(_ url: URL) async throws {
        guard let applicationURL else { throw UserError("没有找到 \(label)") }
        guard FileManager.default.fileExists(atPath: url.path) else {
            throw UserError("\(url.lastPathComponent) 不在当前工作区中，合入后才能打开")
        }
        _ = try await NSWorkspace.shared.open(
            [url], withApplicationAt: applicationURL, configuration: NSWorkspace.OpenConfiguration())
    }
}
