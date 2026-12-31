import Foundation

struct DiffLine: Hashable {
    enum Kind: Hashable { case added, removed, context, hunk, meta }
    var kind: Kind
    var text: String
    var oldNumber: Int?
    var newNumber: Int?
}

struct DiffFile: Hashable, Identifiable {
    var path: String
    var lines: [DiffLine] = []
    var added = 0
    var removed = 0
    var id: String { path }

    /// The changes as text, with the markers of a unified diff.
    var copyText: String {
        lines.map { line in
            switch line.kind {
            case .added: "+" + line.text
            case .removed: "-" + line.text
            case .context: " " + line.text
            case .hunk, .meta: line.text
            }
        }.joined(separator: "\n")
    }
}

/// One line of the side-by-side view.
enum SplitRow: Hashable {
    /// A hunk or file header across both sides.
    case full(DiffLine)
    case pair(left: DiffLine?, right: DiffLine?)
}

/// Splits a unified Git patch into files and numbered lines.
struct DiffParser {
    private var files: [DiffFile] = []
    private var oldNumber = 0
    private var newNumber = 0
    /// Lines the current hunk still owes. Counting them tells a removed `-- comment`,
    /// shown as `--- comment`, apart from a real file header.
    private var oldRemaining = 0
    private var newRemaining = 0

    static func parse(_ patch: String) -> [DiffFile] {
        var parser = DiffParser()
        // Split on the scalar: "\r\n" is one Character and would not match "\n".
        var lines = patch.unicodeScalars.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        if lines.last == "" { lines.removeLast() }
        for line in lines {
            let isInHunk = parser.oldRemaining > 0 || parser.newRemaining > 0
            isInHunk ? parser.readHunkLine(line) : parser.readHeader(line)
        }
        return parser.files
    }

    /// Pairs removed and added lines for the side-by-side view.
    static func split(_ lines: [DiffLine]) -> [SplitRow] {
        var rows: [SplitRow] = []
        var removed: [DiffLine] = []
        var added: [DiffLine] = []
        func flush() {
            for index in 0..<max(removed.count, added.count) {
                rows.append(
                    .pair(
                        left: index < removed.count ? removed[index] : nil,
                        right: index < added.count ? added[index] : nil))
            }
            removed = []
            added = []
        }
        for line in lines {
            switch line.kind {
            case .removed:
                // A removal after additions starts a new change.
                if !added.isEmpty { flush() }
                removed.append(line)
            case .added:
                added.append(line)
            case .context:
                flush()
                rows.append(.pair(left: line, right: line))
            case .hunk, .meta:
                flush()
                rows.append(.full(line))
            }
        }
        flush()
        return rows
    }

    private mutating func readHeader(_ line: String) {
        if line.hasPrefix("diff --git ") {
            let path = line.range(of: " b/", options: .backwards).map { String(line[$0.upperBound...]) }
            files.append(DiffFile(path: Self.cleanPath(path ?? String(line.dropFirst(11)))))
        } else if line.hasPrefix("--- "), files.last.map({ $0.lines.contains { $0.kind == .hunk } }) ?? true {
            // A plain patch without `diff --git` lines starts each file here.
            files.append(DiffFile(path: Self.cleanPath(String(line.dropFirst(4)))))
        } else if line.hasPrefix("+++ ") {
            let path = String(line.dropFirst(4))
            if path != "/dev/null", !files.isEmpty { files[files.count - 1].path = Self.cleanPath(path) }
        } else if let hunk = line.prefixMatch(of: /@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/) {
            oldNumber = Int(hunk.1) ?? 0
            oldRemaining = hunk.2.flatMap { Int($0) } ?? 1
            newNumber = Int(hunk.3) ?? 0
            newRemaining = hunk.4.flatMap { Int($0) } ?? 1
            append(.hunk, line)
        } else if line.prefixMatch(of: /new file|deleted file|rename |old mode|new mode|Binary files|GIT binary|\\/)
            != nil
        {
            append(.meta, line)
        }
    }

    private mutating func readHunkLine(_ raw: String) {
        let line = raw.hasSuffix("\r") ? String(raw.unicodeScalars.dropLast()) : raw
        let text = String(line.dropFirst())
        switch line.first {
        case "+":
            append(.added, text, new: newNumber)
            newNumber += 1
            newRemaining -= 1
        case "-":
            append(.removed, text, old: oldNumber)
            oldNumber += 1
            oldRemaining -= 1
        case "\\":
            append(.meta, line)
        default:
            append(.context, text, old: oldNumber, new: newNumber)
            oldNumber += 1
            newNumber += 1
            oldRemaining -= 1
            newRemaining -= 1
        }
    }

    private mutating func append(_ kind: DiffLine.Kind, _ text: String, old: Int? = nil, new: Int? = nil) {
        if files.isEmpty { files.append(DiffFile(path: tr("未命名文件", "Untitled file"))) }
        let last = files.count - 1
        files[last].lines.append(DiffLine(kind: kind, text: text, oldNumber: old, newNumber: new))
        if kind == .added { files[last].added += 1 }
        if kind == .removed { files[last].removed += 1 }
    }

    /// Git quotes unusual paths and prefixes them with `a/` or `b/`.
    private static func cleanPath(_ raw: String) -> String {
        let path = raw.split(separator: "\t").first.map(String.init) ?? raw
        return path.trimmingCharacters(in: ["\""]).replacing(/^[ab]\//, with: "")
    }
}
