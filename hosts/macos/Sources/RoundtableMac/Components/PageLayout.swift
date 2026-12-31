import SwiftUI

/// Scrolling content with an optional composer that floats above its lower end.
struct PageLayout<Content: View, Footer: View>: View {
    var maxWidth: CGFloat = 1080
    var startsAtBottom = false
    @ViewBuilder var content: Content
    @ViewBuilder var footer: Footer

    var body: some View {
        if Footer.self == EmptyView.self {
            scrollView
        } else {
            scrollView
                .softScrollEdge(.bottom)
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    footer
                        .frame(maxWidth: maxWidth)
                        .padding(.horizontal, 20)
                        .padding(.bottom, 16)
                }
        }
    }

    // On macOS 27 an inset without content takes every click in the page and keeps it from scrolling.
    // So a page without a footer gets none, and the scroll anchor is set only where it is needed.
    @ViewBuilder private var scrollView: some View {
        let page = ScrollView {
            VStack(alignment: .leading, spacing: 16) { content }
                .frame(maxWidth: maxWidth, alignment: .leading)
                .padding(20)
                .frame(maxWidth: .infinity)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        if startsAtBottom { page.defaultScrollAnchor(.bottom) } else { page }
    }
}

extension PageLayout where Footer == EmptyView {
    init(maxWidth: CGFloat = 1080, @ViewBuilder content: () -> Content) {
        self.init(maxWidth: maxWidth, content: content) { EmptyView() }
    }
}

/// The pane under a composer. Content scrolls below it.
struct FloatingBar: ViewModifier {
    static let radius: CGFloat = 20

    @Environment(\.rtTheme) private var theme
    var needsAttention: Bool

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: Self.radius, style: .continuous)
        content
            .padding(14)
            .overlay { if needsAttention { shape.strokeBorder(theme.warn.ink.opacity(0.55)) } }
            .liquidGlass(in: shape, tint: theme.surface.opacity(0.6))
    }
}

extension View {
    func floatingBar(needsAttention: Bool = false) -> some View {
        modifier(FloatingBar(needsAttention: needsAttention))
    }
}

/// Loads a value and shows progress, the failure or the content. A new `key` loads again.
struct Loaded<Value, Content: View>: View {
    var key: String
    var loadingText: String
    var load: @MainActor () async throws -> Value
    @ViewBuilder var content: (Value) -> Content

    @State private var result: Result<Value, any Error>?
    @State private var attempt = 0

    var body: some View {
        Group {
            switch result {
            case .success(let value):
                content(value)
            case .failure(let error):
                HStack {
                    Warning(error.localizedDescription)
                    Button(tr("重试", "Retry")) { attempt += 1 }.rtButton()
                }
            case nil:
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Hint(loadingText)
                }
            }
        }
        .task(id: "\(key)#\(attempt)") {
            result = nil
            do {
                let value = try await load()
                if !Task.isCancelled { result = .success(value) }
            } catch {
                if !Task.isCancelled { result = .failure(error) }
            }
        }
    }
}
