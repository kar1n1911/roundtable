import SwiftUI

/// Why something failed. Logs of tests and checks can have hundreds of lines and stay folded.
struct FailureText: View {
    var text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        let failure = Failure(text)
        VStack(alignment: .leading, spacing: 6) {
            Warning(failure.localizedSummary)
            if !failure.log.isEmpty {
                DisclosureGroup(tr("完整日志", "Full log")) {
                    CodeBlock(text: failure.log, language: tr("日志", "Log")).padding(.top, 6)
                }
            }
        }
    }
}

/// A failure from the engine: one line that says what happened, often followed by a log.
struct Failure: Equatable {
    private static let shortLines = 4
    private static let shortLength = 400

    var summary: String
    /// Empty for short messages, which are shown whole.
    var log = ""

    init(_ text: String) {
        let message = text.trimmed
        let lines = message.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        let first = lines.first ?? ""
        let rest = lines.count > 1 ? lines[1] : ""
        let count = rest.isEmpty ? 0 : rest.count { $0 == "\n" } + 1
        if count < Self.shortLines, message.count <= Self.shortLength {
            summary = message
        } else if first.count > Self.shortLength {
            // A single endless line has to stay readable as a whole.
            summary = first.prefix(Self.shortLength) + "…"
            log = message
        } else {
            summary = first
            log = rest.trimmed
        }
    }

    /// Only the first line is a text the engine writes itself.
    var localizedSummary: String {
        let lines = summary.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        return ([Labels.diagnostic(lines.first ?? "")] + lines.dropFirst()).joined(separator: "\n")
    }
}
