/// Shows LaTeX as Unicode text: `\frac{a}{b} \le x^2` becomes `a⁄b ≤ x²`.
/// It covers what models usually write; unknown commands keep their name.
/// A formula that ends too early is shown as it was written.
struct MathText {
    private var rest: Substring
    private var isIncomplete = false

    private init(_ tex: String) { rest = tex[...] }

    static func render(_ tex: String) -> String {
        var renderer = MathText(tex)
        let text = renderer.sequence(until: nil)
        if renderer.isIncomplete { return tex }
        return text
            .replacing(/[ \t]{2,}/, with: " ")
            .trimmed
    }

    private mutating func sequence(until end: Character?) -> String {
        var output = ""
        while let character = rest.first {
            if character == end {
                rest.removeFirst()
                return output
            }
            switch character {
            case "^", "_":
                rest.removeFirst()
                output += Self.script(argument(), isSuperscript: character == "^")
            case "&":
                rest.removeFirst()
            case "~":
                rest.removeFirst()
                output += " "
            default:
                output += atom()
            }
        }
        if end != nil { isIncomplete = true }
        return output
    }

    /// One character, group or command.
    private mutating func atom() -> String {
        switch rest.first {
        case nil:
            isIncomplete = true
            return ""
        case "{":
            rest.removeFirst()
            return sequence(until: "}")
        case "\\":
            rest.removeFirst()
            return command()
        default:
            return String(rest.removeFirst())
        }
    }

    private mutating func argument() -> String {
        rest = rest.drop(while: \.isWhitespace)
        return atom()
    }

    private mutating func command() -> String {
        let name = rest.prefix { $0.isASCII && $0.isLetter }
        guard !name.isEmpty else {
            // `\\` ends a line, `\,` and its relatives are spaces, `\{` is a brace.
            guard let symbol = rest.popFirst() else { return "" }
            return symbol == "\\" ? "\n" : ",;:! ".contains(symbol) ? " " : String(symbol)
        }
        rest = rest.dropFirst(name.count)
        switch name {
        case "frac", "dfrac", "tfrac":
            return "\(Self.grouped(argument()))⁄\(Self.grouped(argument()))"
        case "binom":
            return "C(\(argument()), \(argument()))"
        case "sqrt":
            var degree = ""
            if rest.first == "[" {
                rest.removeFirst()
                degree = Self.script(sequence(until: "]"), isSuperscript: true)
            }
            let radicand = argument()
            return "\(degree)√\(radicand.count > 1 ? "(\(radicand))" : radicand)"
        case "hat", "bar", "overline", "tilde", "vec", "dot":
            // Combining marks follow the letter they sit on.
            return argument() + (MathSymbols.accents[String(name)] ?? "")
        case "mathbb":
            return argument().map { MathSymbols.doubleStruck[$0] ?? String($0) }.joined()
        case "mathbf", "mathrm", "mathcal", "mathit", "mathsf", "boldsymbol", "text", "textbf", "textit",
            "operatorname":
            return argument()
        case "begin", "end":
            _ = argument()
            return ""
        case "left", "right", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "displaystyle", "limits", "nolimits":
            // `\left.` stands for no delimiter at all.
            if ["left", "right"].contains(name), rest.first == "." { rest.removeFirst() }
            return ""
        default:
            return MathSymbols.commands[String(name)] ?? String(name)
        }
    }

    private static func grouped(_ text: String) -> String {
        text.contains { " +-−·×".contains($0) } ? "(\(text))" : text
    }

    /// Falls back to `^(…)` when Unicode has no raised form of a character.
    private static func script(_ text: String, isSuperscript: Bool) -> String {
        let table = isSuperscript ? MathSymbols.superscripts : MathSymbols.subscripts
        let compact = text.filter { !$0.isWhitespace }
        let characters = compact.compactMap { table[$0] }
        if characters.count == compact.count { return String(characters) }
        let mark = isSuperscript ? "^" : "_"
        return text.count == 1 ? mark + text : "\(mark)(\(text))"
    }
}
