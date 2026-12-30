import SwiftUI

extension View {
    /// A folder dropped anywhere on the window opens as a project, files join the composer.
    func acceptsProjectsAndFiles() -> some View { modifier(FileDrop()) }
}

private struct FileDrop: ViewModifier {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    @State private var isOverWindow = false
    @State private var isOverPanel = false
    @State private var isShown = false

    func body(content: Content) -> some View {
        content
            .dropDestination(for: URL.self) { urls, _ in receive(urls) } isTargeted: { isOverWindow = $0 }
            .overlay {
                // Covers the text editor, which would insert the path of a file as text.
                if isShown {
                    panel.dropDestination(for: URL.self) { urls, _ in receive(urls) } isTargeted: { isOverPanel = $0 }
                }
            }
            .task(id: isOverWindow || isOverPanel) {
                if isOverWindow || isOverPanel {
                    isShown = true
                } else {
                    // The drag moves from the window to the panel without being over either for a moment.
                    try? await Task.sleep(for: .milliseconds(200))
                    if !Task.isCancelled { isShown = false }
                }
            }
    }

    private var panel: some View {
        VStack(spacing: 10) {
            Image(systemName: "square.and.arrow.down").font(theme.heading(30)).foregroundStyle(theme.accent)
            Heading(tr("松开以添加", "Drop to add"), size: 18)
            Hint(tr("文件夹会作为项目打开，文本和代码文件会附到输入框", "Folders open as projects. Text and code files join the composer."))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(theme.canvas.opacity(0.92))
        .ignoresSafeArea()
    }

    private func receive(_ urls: [URL]) -> Bool {
        isShown = false
        return store.receive(urls)
    }
}
