import Foundation

/// A text file added to a goal, a question or a change. It travels inside the text itself.
struct Attachment: Hashable, Identifiable, Sendable {
    static let maximumCount = 5
    static let maximumSize = 32 * 1024
    static let extensions = [
        "md", "txt", "json", "rs", "ts", "tsx", "js", "py", "swift", "csv", "toml", "yaml", "yml",
    ]
    /// Bilingual, because the marks stay in saved runs when the language of the interface changes.
    /// The web UI writes and reads the same ones.
    private static let start = "\n\n## 参考文件 / Reference files\n"
    private static let end = "\n（参考文件结束 / End of files）"

    var name: String
    var text: String
    var id: String { name }

    init(name: String, text: String) {
        self.name = name
        self.text = text
    }

    init(reading file: URL) throws {
        let name = file.lastPathComponent
        guard Self.extensions.contains(file.pathExtension.lowercased()) else {
            throw UserError(tr("\(name)：只支持文本和代码文件", "\(name): only text and code files are supported"))
        }
        // The size is checked first, so that a huge file is never loaded.
        guard let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size < Self.maximumSize else {
            throw UserError(tr("\(name)：文件需小于 32 KiB", "\(name): the file must be smaller than 32 KiB"))
        }
        guard let text = String(data: try Data(contentsOf: file), encoding: .utf8) else {
            throw UserError(tr("\(name)：不是 UTF-8 文本", "\(name): not UTF-8 text"))
        }
        self.init(name: name, text: text)
    }

    /// A new file replaces the one with the same name.
    static func adding(_ new: [Self], to current: [Self]) throws -> [Self] {
        let names = Set(new.map(\.name))
        let all = current.filter { !names.contains($0.name) } + new
        guard all.count <= maximumCount else {
            throw UserError(tr("最多添加 \(maximumCount) 个文件", "Attach up to \(maximumCount) files"))
        }
        return all
    }

    static func join(_ text: String, _ files: [Self]) -> String {
        files.isEmpty ? text : text + start + files.map(\.fenced).joined() + end
    }

    /// What the user wrote, without the files. The engine may append a change behind them.
    static func strip(_ source: String) -> String {
        guard let from = source.range(of: start), let to = source.range(of: end, options: .backwards),
            from.upperBound <= to.lowerBound
        else { return source }
        return (source[..<from.lowerBound] + source[to.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The fence is longer than any inside the file, so the file cannot end its own block.
    private var fenced: String {
        let longest = text.matches(of: /`+/).map(\.output.count).max() ?? 0
        let fence = String(repeating: "`", count: max(2, longest) + 1)
        return "\n### \(name)\n\(fence)\n\(text)\n\(fence)\n"
    }
}
