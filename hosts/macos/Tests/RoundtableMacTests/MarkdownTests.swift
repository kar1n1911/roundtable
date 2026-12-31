import Foundation
import Testing

@testable import RoundtableMac

@Suite struct MarkdownTests {
    @MainActor @Test func theCacheStaysSmall() {
        for index in 0..<(MarkdownParser.cacheLimit + 10) {
            #expect(MarkdownParser.cached("# \(index)") == [.heading(level: 1, text: "\(index)")])
        }
        #expect(MarkdownParser.cacheCount == MarkdownParser.cacheLimit)
        #expect(MarkdownParser.cached("# 0") == MarkdownParser.parse("# 0"))
    }

    @MainActor @Test func nestedListNumbering() {
        let items = [0, 1, 2, 0].map { MarkdownBlock.ListItem(text: "x", depth: $0) }
        #expect(NativeMarkdownView.markers(items, ordered: true, start: 7) == ["7.", "•", "•", "8."])
    }

    @Test func blocks() {
        let source = """
            ## 标题 ##
            正文 <script>x</script>

            > 引用一
            > 引用二

            | a | b |
            |---|:-:|
            | 1 | 2 |
            | 3 |

            ```swift
            let a = 1

            # 不是标题
            ```
            ---
            """
        #expect(MarkdownParser.parse(source) == [
            .heading(level: 2, text: "标题"),
            .paragraph("正文 <script>x</script>"),
            .quote("引用一\n引用二"),
            .table(header: ["a", "b"], rows: [["1", "2"], ["3", ""]]),
            .code(language: "swift", text: "let a = 1\n\n# 不是标题"),
            .rule,
        ])
    }

    @Test func lists() {
        let source = "3. 三\n4. 四\n   续行\n   - 子项\n\n- 甲\n* 乙"
        #expect(MarkdownParser.parse(source) == [
            .list(ordered: true, start: 3, items: [
                .init(text: "三", depth: 0), .init(text: "四 续行", depth: 0), .init(text: "子项", depth: 1),
            ]),
            .list(ordered: false, start: 1, items: [.init(text: "甲", depth: 0), .init(text: "乙", depth: 0)]),
        ])
    }

    @Test func mathBlocks() {
        #expect(MarkdownParser.parse("$$\na + b\n$$\n\\[ c \\]\n$$ d $$") == [.math("a + b"), .math("c"), .math("d")])
        // An unclosed formula or code block must not swallow or lose text.
        #expect(MarkdownParser.parse("$$\na") == [.paragraph("$$"), .paragraph("a")])
        #expect(MarkdownParser.parse("```\na") == [.code(language: "", text: "a")])
        #expect(MarkdownParser.parse("```") == [.code(language: "", text: "")])
    }

    @Test func inline() throws {
        let url = try #require(URL(string: "https://a.b/c"))
        #expect(InlineMarkdown.parse("[OK] **粗 $x$** `a*b*` [链接](https://a.b/c)") == [
            .verdict(isDispute: false), .text(" "), .strong([.text("粗 "), .math("x")]), .text(" "),
            .code("a*b*"), .text(" "), .link([.text("链接")], url),
        ])
        #expect(InlineMarkdown.parse("2 * 3 * 4，$5 和 $6") == [.text("2 * 3 * 4，$5 和 $6")])
        #expect(InlineMarkdown.parse("[x](file:///etc/passwd)") == [.text("[x](file:///etc/passwd)")])
        #expect(InlineMarkdown.parse(#"\*不是\*"#) == [.text("*不是*")])
    }

    @Test(arguments: [
        ("E = mc^2", "E = mc²"),
        (#"\sum_{i=1}^{n} x_i \le \frac{n(n+1)}{2}"#, "∑ᵢ₌₁ⁿ xᵢ ≤ (n(n+1))⁄2"),
        (#"\alpha \to \infty"#, "α → ∞"),
        (#"\sqrt{x+1} \cdot \sqrt[3]{y}"#, "√(x+1) · ³√y"),
        (#"\left( \mathbb{R} \right)"#, "( ℝ )"),
        (#"\mathbf{x} \in \text{集合}"#, "x ∈ 集合"),
        ("x^{Q}", "x^Q"),
        (#"\unknown{a}"#, "unknowna"),
        (#"\frac{"#, #"\frac{"#),
        ("a}b", "a}b"),
    ])
    func math(tex: String, expected: String) {
        #expect(MathText.render(tex) == expected)
    }

    @Test func verdicts() {
        #expect(Verdict("[OK] 可靠") == .ok)
        #expect(Verdict("前文 [DISPUTE] 分歧") == .dispute)
        #expect(Verdict("没有标记") == nil)
        #expect(Verdict.removingLeadingMark(from: "\n[OK]  可靠") == "可靠")
    }
}
