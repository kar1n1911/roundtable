import SwiftUI

/// Inline parts of a line: emphasis, code, links, math and review verdicts.
indirect enum InlineNode: Hashable {
    case text(String)
    case strong([InlineNode])
    case emphasis([InlineNode])
    case code(String)
    case link([InlineNode], URL)
    case math(String)
    case verdict(isDispute: Bool)
}

enum InlineMarkdown {
    static func parse(_ source: String) -> [InlineNode] {
        var nodes: [InlineNode] = []
        var plain = ""
        var rest = Substring(source)
        while !rest.isEmpty {
            if let (node, length) = match(rest, after: plain.last) {
                if !plain.isEmpty { nodes.append(.text(plain)) }
                plain = ""
                nodes.append(node)
                rest = rest.dropFirst(length)
            } else if rest.first == "\\", let next = rest.dropFirst().first, "\\`*_[]#$".contains(next) {
                plain.append(next)
                rest = rest.dropFirst(2)
            } else {
                plain.append(rest.removeFirst())
            }
        }
        if !plain.isEmpty { nodes.append(.text(plain)) }
        return nodes
    }

    /// The construct that starts here and its length in characters.
    private static func match(_ text: Substring, after previous: Character?) -> (InlineNode, Int)? {
        switch text.first {
        case "`":
            guard let match = text.prefixMatch(of: /`([^`]+)`/) else { return nil }
            return (.code(String(match.1)), match.0.count)
        case "*":
            if let match = text.prefixMatch(of: /\*\*(\S(?:.*?\S)?)\*\*/) {
                return (.strong(parse(String(match.1))), match.0.count)
            }
            guard let match = text.prefixMatch(of: /\*([^*\s](?:[^*]*[^*\s])?)\*/) else { return nil }
            return (.emphasis(parse(String(match.1))), match.0.count)
        case "$":
            // Prices such as `$5 and $6` are not math: the inner edges must not be spaces.
            guard let match = text.prefixMatch(of: /\$([^$\s](?:[^$]*[^$\s])?)\$(?!\d)/) else { return nil }
            return (.math(String(match.1)), match.0.count)
        case "\\":
            guard let match = text.prefixMatch(of: /\\\((.+?)\\\)/) else { return nil }
            return (.math(String(match.1)), match.0.count)
        case "[":
            if text.hasPrefix("[OK]") { return (.verdict(isDispute: false), 4) }
            if text.hasPrefix("[DISPUTE]") { return (.verdict(isDispute: true), 9) }
            // Other schemes could open local files or other apps.
            guard previous != "!", let match = text.prefixMatch(of: /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/),
                let url = URL(string: String(match.2))
            else { return nil }
            return (.link(parse(String(match.1)), url), match.0.count)
        default:
            return nil
        }
    }

    static func attributed(_ source: String, theme: ThemePalette) -> AttributedString {
        attributed(parse(source), theme: theme)
    }

    private static func attributed(_ nodes: [InlineNode], theme: ThemePalette) -> AttributedString {
        nodes.reduce(into: AttributedString()) { $0 += attributed($1, theme: theme) }
    }

    private static func attributed(_ node: InlineNode, theme: ThemePalette) -> AttributedString {
        switch node {
        case .text(let text):
            return AttributedString(text)
        case .strong(let nodes):
            return attributed(nodes, theme: theme).adding(.stronglyEmphasized)
        case .emphasis(let nodes):
            return attributed(nodes, theme: theme).adding(.emphasized)
        case .code(let text):
            var result = AttributedString(text)
            result.font = theme.mono
            result.backgroundColor = theme.neutral.tint
            return result
        case .link(let nodes, let url):
            var result = attributed(nodes, theme: theme)
            result.link = url
            return result
        case .math(let tex):
            var result = AttributedString(MathText.render(tex))
            result.font = .system(size: theme.bodySize + 1, design: .serif).italic()
            return result
        case .verdict(let isDispute):
            let tone = isDispute ? theme.danger : theme.good
            var result = AttributedString(isDispute ? tr(" DISPUTE 有争议 ", " DISPUTE ") : tr(" OK 无争议 ", " OK "))
            result.font = theme.small.weight(.semibold)
            result.foregroundColor = tone.ink
            result.backgroundColor = tone.tint
            return result
        }
    }
}

extension AttributedString {
    /// Adds an intent to every run, keeping those already there.
    fileprivate func adding(_ intent: InlinePresentationIntent) -> AttributedString {
        var result = self
        for run in runs {
            result[run.range].inlinePresentationIntent = (run.inlinePresentationIntent ?? []).union(intent)
        }
        return result
    }
}
