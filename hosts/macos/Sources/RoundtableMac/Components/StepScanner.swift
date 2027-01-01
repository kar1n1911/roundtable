import Foundation

/// A place where a step or a note may begin. Positions count characters.
struct StepCut {
    enum Style: CaseIterable { case bothParentheses, closingParenthesis, dot, comma, circled }
    enum Kind {
        case marker(Style, number: Int)
        case callout(String)
    }

    var kind: Kind
    var start: Int
    var end: Int
    var isLineStart = false
    /// Start of the sentence before it, or nil when that belongs to the marker before.
    var sentence: Int?
}

/// Goes once through the text and looks for cuts where a sentence, a line or a heading ends.
struct StepScanner {
    /// What may begin at a position: nothing, a step, or also a note.
    private enum Boundary { case none, step, any }

    private static let brackets: [Character: Character] = ["(": ")", "（": ")", "[": "]", "【": "]"]
    private static let closing: [Character: Character] = [")": ")", "）": ")", "]": "]", "】": "]"]
    private static let notes = [
        "手测", "手动测试", "手动验证", "手工测试", "手工验证", "人工测试", "人工验证", "实测", "整体验收", "验收标准", "验收方式", "验收",
        "注意事项", "注意", "备注", "约束",
    ]
    private static let englishNotes: Set = [
        "manual test", "manual tests", "manual check", "manual checks", "manual verification", "manual verifications",
        "verification", "acceptance", "acceptance criteria", "note", "notes", "constraint", "constraints",
    ]

    private let text: [Character]

    init(_ text: [Character]) { self.text = text }

    mutating func scan() -> [StepCut] {
        let spans = findSpans()
        var cuts: [StepCut] = []
        var boundary = Boundary.any
        var isLineStart = true
        var sentence: Int? = 0
        var index = 0
        while index < text.count {
            let char = text[index]
            if isLineStart, let fence = fence(at: index) {
                index = endOfFence(from: index, fence: fence)
                isLineStart = false
                boundary = .none
            } else if char == "\n" {
                index += 1
                sentence = index
                isLineStart = true
                boundary = .any
            } else if char.isWhitespace || (boundary != .none && "”」』".contains(char)) {
                // A closing quote belongs to the sentence before it.
                index += 1
            } else if boundary != .none, let (style, number, end) = marker(at: index) {
                cuts.append(StepCut(
                    kind: .marker(style, number: number), start: index, end: end, isLineStart: isLineStart, sentence: sentence))
                index = end
                sentence = nil
                isLineStart = false
                boundary = .none
            } else if boundary == .any, let (label, end) = callout(at: index) {
                cuts.append(StepCut(kind: .callout(label), start: index, end: end))
                index = end
                sentence = nil
                isLineStart = false
                boundary = .step
            } else {
                let end = spans[index]
                boundary = end == nil ? self.boundary(after: index) : .none
                index = (end ?? index) + 1
                isLineStart = false
                if boundary == .any || char == "；" || char == ";" { sentence = index }
            }
        }
        return cuts
    }

    private func at(_ index: Int) -> Character? { text.indices.contains(index) ? text[index] : nil }

    private func isDigit(_ char: Character?) -> Bool { char.map { ("0"..."9").contains($0) } ?? false }

    private func boundary(after index: Int) -> Boundary {
        switch text[index] {
        case "。", "！", "？", "!", "?": return .any
        case "；", ";", "：", ":": return .step
        case ".":
            if at(index + 1)?.isWhitespace == true { return .any }
            // `4.1)` is one number.
            return isDigit(at(index - 1)) ? .none : .step
        default: return .none
        }
    }

    private func marker(at start: Int) -> (StepCut.Style, number: Int, end: Int)? {
        if let scalar = text[start].unicodeScalars.first?.value, (0x2460...0x2473).contains(scalar) {
            return (.circled, Int(scalar) - 0x245F, start + 1)
        }
        let isOpen = "(（".contains(text[start])
        var index = isOpen ? start + 1 : start
        var digits = ""
        while digits.count < 2, let digit = at(index), isDigit(digit) {
            digits.append(digit)
            index += 1
        }
        guard let number = Int(digits), number > 0, let mark = at(index) else { return nil }
        let end = index + 1
        switch mark {
        case ")", "）": return (isOpen ? .bothParentheses : .closingParenthesis, number, end)
        case "、" where !isOpen: return (.comma, number, end)
        case "." where !isOpen:
            guard let next = at(end), next.isWhitespace || ("\u{4E00}"..."\u{9FFF}").contains(next) else { return nil }
            return (.dot, number, end)
        default: return nil
        }
    }

    /// A known label up to its colon, also with a platform before it as in `Windows 手测：`.
    private func callout(at start: Int) -> (label: String, end: Int)? {
        let limit = min(text.count, start + 32)
        guard let colon = text[start..<limit].firstIndex(where: { "：:\n".contains($0) }), text[colon] != "\n" else { return nil }
        let label = String(text[start..<colon])
        let isKnown = Self.englishNotes.contains(label.lowercased()) || Self.notes.contains { note in
            label.hasSuffix(note) && isPlatform(label.dropLast(note.count))
        }
        return isKnown ? (label, colon + 1) : nil
    }

    private func isPlatform(_ name: Substring) -> Bool {
        guard let first = name.first else { return true }
        return name.count <= 19 && first.isASCII && first.isLetter
            && name.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || "_.+/ -".contains($0)) }
    }

    // MARK: Protected text

    private func fence(at index: Int) -> Character? {
        let c = text[index]
        guard c == "`" || c == "~", at(index + 1) == c, at(index + 2) == c else { return nil }
        return c
    }

    private func endOfFence(from start: Int, fence: Character) -> Int {
        var index = start + 3
        while index < text.count {
            if text[index] == "\n" {
                index += 1
                while at(index) == " " || at(index) == "\t" { index += 1 }
                if index < text.count, self.fence(at: index) == fence { return index + 3 }
            } else {
                index += 1
            }
        }
        return text.count
    }

    /// The end of every bracket and code span that closes on its own line. Nothing is split inside them.
    private func findSpans() -> [Int: Int] {
        var spans: [Int: Int] = [:]
        var open: [(index: Int, closer: Character)] = []
        var index = 0
        while index < text.count {
            let char = text[index]
            if char == "\n" {
                open = []
            } else if char == "`" {
                if let end = text[(index + 1)...].firstIndex(where: { "`\n".contains($0) }), text[end] == "`" {
                    spans[index] = end
                    index = end
                }
            } else if let closer = Self.brackets[char] {
                open.append((index, closer))
            } else if let closer = Self.closing[char], let level = open.lastIndex(where: { $0.closer == closer }) {
                spans[open[level].index] = index
                open.removeSubrange(level...)
            }
            index += 1
        }
        return spans
    }
}
