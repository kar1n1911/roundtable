import Foundation

/// Blocks of a Markdown document. Anything outside this subset, raw HTML included, stays text.
enum MarkdownBlock: Hashable {
    case heading(level: Int, text: String)
    case paragraph(String)
    case quote(String)
    case list(ordered: Bool, start: Int, items: [ListItem])
    case table(header: [String], rows: [[String]])
    case code(language: String, text: String)
    case math(String)
    case rule

    struct ListItem: Hashable {
        var text: String
        /// Nesting depth, 0 for the outermost list.
        var depth: Int
    }
}

struct MarkdownParser {
    private let lines: [Substring]
    private var index = 0

    static func parse(_ source: String) -> [MarkdownBlock] {
        var parser = MarkdownParser(source)
        var blocks: [MarkdownBlock] = []
        while let block = parser.next() { blocks.append(block) }
        return blocks
    }

    @MainActor private static var parsed: [String: [MarkdownBlock]] = [:]
    /// The cached sources, the oldest first.
    @MainActor private static var sources: [String] = []
    static let cacheLimit = 64
    @MainActor static var cacheCount: Int { parsed.count }

    /// Views ask again on every redraw, also when only something beside them changed.
    @MainActor static func cached(_ source: String) -> [MarkdownBlock] {
        if let blocks = parsed[source] { return blocks }
        let blocks = parse(source)
        if sources.count == cacheLimit { parsed[sources.removeFirst()] = nil }
        parsed[source] = blocks
        sources.append(source)
        return blocks
    }

    private init(_ source: String) {
        lines = source.replacing("\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false)
    }

    private mutating func next() -> MarkdownBlock? {
        while index < lines.count, isBlank(lines[index]) { index += 1 }
        guard index < lines.count else { return nil }
        return code() ?? math() ?? rule() ?? heading() ?? quote() ?? table() ?? list() ?? paragraph()
    }

    private func isBlank(_ line: Substring) -> Bool { line.allSatisfy(\.isWhitespace) }
    private func trimmed(_ line: Substring) -> String { String(line).trimmed }

    private mutating func code() -> MarkdownBlock? {
        let opening = trimmed(lines[index])
        guard let fence = ["```", "~~~"].first(where: opening.hasPrefix) else { return nil }
        let end = lines[(index + 1)...].firstIndex { trimmed($0).hasPrefix(fence) } ?? lines.count
        defer { index = end + 1 }
        return .code(
            language: String(opening.dropFirst(3)).trimmed,
            text: lines[(index + 1)..<end].joined(separator: "\n"))
    }

    /// Display math: `$$…$$` or `\[…\]`, on one line or several.
    private mutating func math() -> MarkdownBlock? {
        let opening = trimmed(lines[index])
        for (start, end) in [("$$", "$$"), (#"\["#, #"\]"#)] where opening.hasPrefix(start) {
            let rest = opening.dropFirst(2)
            if rest.hasSuffix(end), rest.count > 2 {
                index += 1
                return .math(String(rest.dropLast(2)).trimmed)
            }
            guard !rest.contains(end),
                let last = lines[(index + 1)...].firstIndex(where: { trimmed($0).hasSuffix(end) })
            else { continue }
            let body = [String(rest)] + lines[(index + 1)..<last].map(String.init) + [String(trimmed(lines[last]).dropLast(2))]
            index = last + 1
            return .math(body.joined(separator: "\n").trimmed)
        }
        return nil
    }

    private mutating func rule() -> MarkdownBlock? {
        guard trimmed(lines[index]).wholeMatch(of: /-{3,}|\*{3,}|_{3,}/) != nil else { return nil }
        index += 1
        return .rule
    }

    private mutating func heading() -> MarkdownBlock? {
        guard let match = trimmed(lines[index]).wholeMatch(of: /(#{1,6})\s+(.+?)\s*#*/) else { return nil }
        index += 1
        return .heading(level: match.1.count, text: String(match.2))
    }

    private mutating func quote() -> MarkdownBlock? {
        var quoted: [String] = []
        while index < lines.count, trimmed(lines[index]).hasPrefix(">") {
            quoted.append(String(trimmed(lines[index]).dropFirst()).trimmed)
            index += 1
        }
        return quoted.isEmpty ? nil : .quote(quoted.joined(separator: "\n"))
    }

    private mutating func table() -> MarkdownBlock? {
        guard lines[index].contains("|"), index + 1 < lines.count, lines[index + 1].contains("|"),
            cells(lines[index + 1]).allSatisfy({ $0.wholeMatch(of: /:?-+:?/) != nil })
        else { return nil }
        let header = cells(lines[index])
        index += 2
        var rows: [[String]] = []
        while index < lines.count, lines[index].contains("|") {
            // Every row gets as many cells as the header.
            let row = cells(lines[index]).prefix(header.count)
            rows.append(row + Array(repeating: "", count: header.count - row.count))
            index += 1
        }
        return .table(header: header, rows: rows)
    }

    private func cells(_ line: Substring) -> [String] {
        var row = Substring(trimmed(line))
        if row.hasPrefix("|") { row = row.dropFirst() }
        if row.hasSuffix("|") { row = row.dropLast() }
        return row.split(separator: "|", omittingEmptySubsequences: false).map { String($0).trimmed }
    }

    private mutating func list() -> MarkdownBlock? {
        guard let first = item(lines[index]) else { return nil }
        var items: [MarkdownBlock.ListItem] = []
        while index < lines.count {
            if let next = item(lines[index]), next.number != nil || first.number == nil || next.indent > first.indent {
                if (next.number == nil) != (first.number == nil), next.indent <= first.indent { break }
                items.append(.init(text: next.text, depth: max(0, next.indent - first.indent) / 2))
            } else if !isBlank(lines[index]), lines[index].first?.isWhitespace == true, !items.isEmpty {
                // An indented line continues the item above it.
                items[items.count - 1].text += " " + trimmed(lines[index])
            } else {
                break
            }
            index += 1
        }
        return .list(ordered: first.number != nil, start: first.number ?? 1, items: items)
    }

    private func item(_ line: Substring) -> (indent: Int, number: Int?, text: String)? {
        guard let match = line.wholeMatch(of: /(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(.+)/) else { return nil }
        return (match.1.count, match.2.flatMap { Int($0) }, String(match.3))
    }

    private mutating func paragraph() -> MarkdownBlock {
        // Models break lines on purpose, so every line stays its own paragraph.
        defer { index += 1 }
        return .paragraph(trimmed(lines[index]))
    }
}
