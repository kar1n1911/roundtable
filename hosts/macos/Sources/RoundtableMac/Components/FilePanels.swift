import AppKit
import UniformTypeIdentifiers

/// Native open and save panels. Each returns nil when the user cancels.
@MainActor
enum FilePanels {
    static func chooseFolder(title: String, prompt: String) -> URL? {
        let panel = NSOpenPanel()
        panel.message = title
        panel.prompt = prompt
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        return panel.runModal() == .OK ? panel.url : nil
    }

    static func chooseFiles(message: String, types: [UTType]? = nil, allowsMany: Bool = false) -> [URL] {
        let panel = NSOpenPanel()
        panel.message = message
        panel.allowsMultipleSelection = allowsMany
        if let types { panel.allowedContentTypes = types }
        return panel.runModal() == .OK ? panel.urls : []
    }

    /// Returns true when the text was written.
    static func save(_ text: String, name: String, type: UTType) throws -> Bool {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name.replacing(/[\/:\n]/, with: "-")
        panel.allowedContentTypes = [type]
        guard panel.runModal() == .OK, let url = panel.url else { return false }
        try text.write(to: url, atomically: true, encoding: .utf8)
        return true
    }

    static func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }
}

extension UTType {
    static let markdown = UTType(filenameExtension: "md") ?? .plainText
}

extension StudioStore {
    /// The native panel behind `Cmd + O` and the sidebar button.
    func chooseProject() {
        guard
            let folder = FilePanels.chooseFolder(
                title: tr("选择项目目录", "Choose a project folder"), prompt: tr("打开", "Open"))
        else { return }
        perform { try await self.openDirectory(folder) }
    }
}
