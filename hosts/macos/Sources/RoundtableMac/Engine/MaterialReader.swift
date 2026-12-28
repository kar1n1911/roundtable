import AppKit

/// Turns a file into bounded plain text. The limits match the engine's own reader.
enum MaterialReader {
    static let maximumCount = 6
    private static let maximumFileSize = 6 * 1024 * 1024
    private static let maximumTotalSize = 192 * 1024
    private static let maximumCharacters = 16_000
    private static let headCharacters = 9_600
    private static let tailCharacters = 6_400

    static func read(_ file: URL) throws -> StudyMaterial {
        let data = try Data(contentsOf: file)
        guard !data.isEmpty, data.count <= maximumFileSize else {
            throw UserError(
                tr(
                    "\(file.lastPathComponent) · 请选择非空且不超过 6 MiB 的文件",
                    "\(file.lastPathComponent) · Choose a nonempty file up to 6 MiB."))
        }
        let text = try plainText(data, type: file.pathExtension.lowercased(), name: file.lastPathComponent)
        guard !text.isEmpty, !text.contains("\0") else {
            throw UserError(
                tr(
                    "\(file.lastPathComponent) · 未找到可读文字，扫描件请先做 OCR",
                    "\(file.lastPathComponent) · No readable text. Run OCR on scans first."))
        }
        let (clipped, isClipped) = clip(text)
        return StudyMaterial(name: file.lastPathComponent, text: clipped, clipped: isClipped)
    }

    /// Throws the reason the files cannot join the ones already attached.
    static func check(adding new: [StudyMaterial], to existing: [StudyMaterial]) throws {
        let all = existing + new
        guard all.count <= maximumCount else {
            throw UserError(tr("最多添加 \(maximumCount) 份材料", "Attach up to \(maximumCount) files."))
        }
        guard Set(all.map(\.name)).count == all.count else {
            throw UserError(tr("材料中有重名文件", "Duplicate attachment names."))
        }
        guard try JSONEncoder().encode(all).count <= maximumTotalSize else {
            throw UserError(tr("材料合计超过 192 KiB", "Attachments exceed 192 KiB."))
        }
    }

    private static func plainText(_ data: Data, type: String, name: String) throws -> String {
        let text: String?
        switch type {
        case "pdf", "doc":
            throw UserError(
                tr("\(name) · 暂不支持此格式，请另存为 .docx 或文本", "\(name) · Unsupported format. Save as .docx or text."))
        case "docx":
            text = try? NSAttributedString(
                data: data, options: [.documentType: NSAttributedString.DocumentType.officeOpenXML],
                documentAttributes: nil
            ).string
        default:
            text = String(data: data, encoding: .utf8)
        }
        guard let text else {
            throw UserError(tr("\(name) · 请使用 UTF-8 文本或 .docx", "\(name) · Use UTF-8 text or .docx."))
        }
        return text.replacing("\r\n", with: "\n").replacing("\r", with: "\n").trimmed
    }

    private static func clip(_ text: String) -> (String, Bool) {
        guard text.count > maximumCharacters else { return (text, false) }
        return (
            tr(
                "\(text.prefix(headCharacters))\n[导入节选，已省略中段]\n\(text.suffix(tailCharacters))",
                "\(text.prefix(headCharacters))\n[Excerpt: middle omitted]\n\(text.suffix(tailCharacters))"), true
        )
    }
}

/// The preset files that ship with Roundtable, from small teams to the ones with seven seats.
enum PresetFiles {
    private static let names = [
        "chatgpt", "codex", "claude", "gemini", "openai", "mixed", "seven-hybrid", "seven-cloud",
        "seven-openai", "seven-chatgpt", "seven-codex", "seven-claude", "seven-gemini",
    ]

    static func load(from folder: URL? = EngineEnvironment.templatesFolder()) -> [TeamFile] {
        guard let folder else { return [] }
        return names.compactMap { name in
            let file = folder.appending(path: "\(name).json")
            return (try? String(contentsOf: file, encoding: .utf8)).flatMap { try? TeamFile.parse($0) }
        }
    }
}
