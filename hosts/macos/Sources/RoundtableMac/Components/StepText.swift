import Foundation

/// A part of a dense paragraph as models write it, such as `Relay：1) …。2) …。Windows 手测：…`.
enum StepBlock: Equatable {
    case text(String)
    case heading(String)
    case step(marker: String, depth: Int, text: String)
    case callout(label: String, text: String)
}

/// Finds steps, group headings and notes. `step-text.ts` follows the same rules and shares the test cases.
struct StepText {
    static func split(_ source: String) -> [StepBlock] {
        let text = Array(source.replacing("\r\n", with: "\n").replacing("\r", with: "\n").trimmed)
        var scanner = StepScanner(text)
        let cuts = scanner.scan()
        let runs = findRuns(cuts)
        var builder = StepText(text: text)
        for (index, cut) in cuts.enumerated() {
            switch cut.kind {
            case .callout(let label):
                builder.fill(to: cut.start)
                builder.blocks.append(.callout(label: label, text: ""))
                builder.begin = cut.end
            case .marker:
                if let run = runs[index] { builder.add(cut, in: run) }
            }
        }
        builder.fill(to: text.count)
        return builder.blocks
    }

    static let cacheLimit = 128
    @MainActor private static var results: [String: [StepBlock]] = [:]
    /// The oldest is first and goes first.
    @MainActor private static var sources: [String] = []
    @MainActor static var cacheCount: Int { results.count }

    /// Views ask again on every redraw, also when only something beside them changed.
    @MainActor static func cached(_ source: String) -> [StepBlock] {
        if let blocks = results[source] { return blocks }
        let blocks = split(source)
        if sources.count == cacheLimit { results[sources.removeFirst()] = nil }
        results[source] = blocks
        sources.append(source)
        return blocks
    }

    /// False for plain prose, which needs no layout.
    static func hasSteps(_ blocks: [StepBlock]) -> Bool {
        blocks.contains { if case .text = $0 { false } else { true } }
    }

    // MARK: Numbering

    private struct Run: Equatable {
        var style: StepCut.Style
        var first: Int
        var last: Int
    }

    /// Only numbers that count up are steps. A lone `1)` is not. The keys are positions in `cuts`.
    private static func findRuns(_ cuts: [StepCut]) -> [Int: Run] {
        var runs: [Int: Run] = [:]
        for style in StepCut.Style.allCases {
            let candidates = cuts.indices.compactMap { index -> (index: Int, number: Int)? in
                guard case .marker(style, let number) = cuts[index].kind else { return nil }
                return (index, number)
            }
            var members: [(index: Int, number: Int)] = []
            func close() {
                guard members.count > 1, let first = members.first, let last = members.last else { return }
                let run = Run(style: style, first: cuts[first.index].start, last: cuts[last.index].start)
                for member in members { runs[member.index] = run }
            }
            for (position, marker) in candidates.enumerated() {
                let following = position + 1 < candidates.count ? candidates[position + 1].number : nil
                if let last = members.last, marker.number == last.number + 1 {
                    members.append(marker)
                } else if marker.number == 1 || (members.isEmpty && following == marker.number + 1) {
                    close()
                    members = [marker]
                }
            }
            close()
        }
        return runs
    }

    // MARK: Blocks

    private let text: [Character]
    private var blocks: [StepBlock] = []
    private var outer: [Run] = []
    private var begin = 0

    private init(text: [Character]) { self.text = text }

    private mutating func add(_ cut: StepCut, in run: Run) {
        enter(run, at: cut)
        let depth = outer.count - 1
        let sentence = depth == 0 ? cut.sentence : nil
        let lead = sentence.flatMap { Self.heading(String(text[$0..<cut.start])) }
        fill(to: lead == nil ? cut.start : sentence ?? cut.start)
        if let lead {
            blocks.append(.heading(lead))
        } else if depth == 0 {
            nameGroup()
        }
        if case .marker(_, let number) = cut.kind { blocks.append(.step(marker: "\(number)", depth: depth, text: "")) }
        begin = cut.end
    }

    /// A list inside a step is numbered in another style, and the outer one usually goes on after it.
    private mutating func enter(_ run: Run, at cut: StepCut) {
        if let level = outer.firstIndex(of: run) {
            outer.removeSubrange((level + 1)...)
            return
        }
        let level = outer.lastIndex { $0.last > cut.start || (!cut.isLineStart && $0.style != run.style) }
        outer = outer.prefix((level ?? -1) + 1) + [run]
    }

    /// `验收：1) …` and the line above a list name the steps after them.
    private mutating func nameGroup() {
        switch blocks.last {
        case .callout(let label, ""):
            blocks[blocks.count - 1] = .heading(label)
        case .text(let last):
            let lines = last.split(separator: "\n", omittingEmptySubsequences: false)
            guard let name = lines.last.flatMap({ Self.heading(String($0)) }) else { return }
            blocks.removeLast()
            addText(lines.dropLast().joined(separator: "\n"))
            blocks.append(.heading(name))
        default: break
        }
    }

    private static func heading(_ sentence: String) -> String? {
        let name = sentence.trimmed
        guard let colon = name.last, "：:".contains(colon), (2...31).contains(name.count) else { return nil }
        return name.contains { "，,、\n".contains($0) } ? nil : String(name.dropLast()).trimmed
    }

    /// Gives the text up to `end` to the block that is open.
    private mutating func fill(to end: Int) {
        let body = String(text[begin..<end])
        switch begin == 0 ? nil : blocks.last {
        case .step(let marker, let depth, _):
            let (own, rest) = Self.splitBody(body)
            blocks[blocks.count - 1] = .step(marker: marker, depth: depth, text: own)
            addText(rest)
        case .callout(let label, _):
            let (own, rest) = Self.splitBody(body)
            blocks[blocks.count - 1] = .callout(label: label, text: own)
            addText(rest)
        default: addText(body)
        }
    }

    private mutating func addText(_ part: String) {
        let lines = part.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        // The indentation of the first line stays.
        guard let first = lines.firstIndex(where: { !$0.trimmed.isEmpty }) else { return }
        var kept = Substring(lines[first...].joined(separator: "\n"))
        while kept.last?.isWhitespace == true { kept.removeLast() }
        blocks.append(.text(String(kept)))
    }

    /// An unindented line after a step or a note is a paragraph of its own.
    private static func splitBody(_ body: String) -> (own: String, rest: String) {
        let lines = body.trimmed.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        let next = lines.indices.dropFirst().first { lines[$0].trimmed.isEmpty || lines[$0].first?.isWhitespace != true }
        let own = lines[..<(next ?? lines.count)].map(\.trimmed).joined(separator: "\n")
        return (own, next.map { lines[$0...].joined(separator: "\n") } ?? "")
    }
}
