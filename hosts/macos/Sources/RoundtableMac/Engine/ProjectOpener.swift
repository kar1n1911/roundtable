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
        case .finder: tr("访达", "Finder")
        case .terminal: tr("终端", "Terminal")
        }
    }

    var symbol: String {
        switch self {
        case .cursor: "cursorarrow.rays"
        case .vscode: "chevron.left.forwardslash.chevron.right"
        case .orca: "square.split.2x1"
        case .finder: "folder"
        case .terminal: "terminal"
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

    /// Asks the system, so call it for an action and not while drawing.
    private var applicationURL: URL? {
        NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleIdentifier)
    }

    /// Looked up once, because views ask while drawing. An app installed later appears after a restart.
    static let installed = allCases.filter { $0.applicationURL != nil }
    /// Only code editors can show a single file.
    static let fileEditors = installed.filter { [.cursor, .vscode].contains($0) }

    @MainActor
    func open(_ url: URL) async throws {
        guard let applicationURL else { throw UserError(tr("没有找到 \(label)", "Could not find \(label)")) }
        guard FileManager.default.fileExists(atPath: url.path) else {
            throw UserError(
                tr(
                    "\(url.lastPathComponent) 不在当前工作区中，合入后才能打开",
                    "\(url.lastPathComponent) is outside the current workspace. Merge before opening."))
        }
        _ = try await NSWorkspace.shared.open(
            [url], withApplicationAt: applicationURL, configuration: NSWorkspace.OpenConfiguration())
    }
}
