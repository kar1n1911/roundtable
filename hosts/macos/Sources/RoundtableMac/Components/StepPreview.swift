/// The beginning of a long text. `step-preview.ts` follows the same rules.
enum StepPreview {
    static let maxBlocks = 12
    static let maxLength = 1200

    static func isLong(_ blocks: [StepBlock]) -> Bool {
        blocks.count > maxBlocks || blocks.reduce(0) { $0 + $1.content.count } > maxLength
    }

    static func beginning(of blocks: [StepBlock]) -> [StepBlock] {
        var preview: [StepBlock] = []
        var left = maxLength
        for block in blocks.prefix(maxBlocks) {
            let content = block.content
            guard content.count <= left else {
                if left > 0 { preview.append(block.with(String(content.prefix(left)).trimmed + "…")) }
                break
            }
            preview.append(block)
            left -= content.count
        }
        return preview
    }
}

extension StepBlock {
    var content: String {
        switch self {
        case .text(let text), .heading(let text), .step(_, _, let text), .callout(_, let text): text
        }
    }

    fileprivate func with(_ content: String) -> StepBlock {
        switch self {
        case .text: .text(content)
        case .heading: .heading(content)
        case .step(let marker, let depth, _): .step(marker: marker, depth: depth, text: content)
        case .callout(let label, _): .callout(label: label, text: content)
        }
    }
}
