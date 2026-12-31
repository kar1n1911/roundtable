import SwiftUI
import UniformTypeIdentifiers

/// The pane at the bottom of the studio: a remark or shortcuts, files, text, tools and actions.
struct ComposerBox<Header: View, Tools: View, Actions: View>: View {
    @Environment(StudioStore.self) private var store
    @Binding var text: String
    var placeholder: String
    var takesFiles = true
    var focusesOnAppear = false
    @ViewBuilder var header: Header
    @ViewBuilder var tools: Tools
    @ViewBuilder var actions: Actions

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            header
            if takesFiles, !store.draft.files.isEmpty { FileChips() }
            // Runs take long goals. Only the ideas behind code plans are limited.
            ComposerEditor(
                text: $text, placeholder: placeholder, minHeight: 34, maxHeight: 120, limit: .max / 10,
                focusesOnAppear: focusesOnAppear)
            HStack(alignment: .bottom, spacing: 8) {
                if takesFiles {
                    Button(tr("添加文件", "Attach files"), systemImage: "paperclip", action: chooseFiles)
                        .labelStyle(.iconOnly)
                        .rtButton(.ghost)
                        .help(tr("添加文本或代码文件，每个小于 32 KiB，也可以拖进窗口", "Attach text or code files under 32 KiB each, or drop them onto the window"))
                }
                tools
                Spacer(minLength: 4)
                if store.controlPending.contains(store.room) { ProgressView().controlSize(.small) }
                actions
            }
        }
        .floatingBar()
    }

    private func chooseFiles() {
        let types = Attachment.extensions.compactMap { UTType(filenameExtension: $0) }
        let files = FilePanels.chooseFiles(message: tr("选择参考文件", "Choose reference files"), types: types, allowsMany: true)
        if !files.isEmpty { store.perform { try store.attach(files) } }
    }
}

private struct FileChips: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        FlowLayout(spacing: 6) {
            ForEach(store.draft.files) { file in
                Button {
                    store.draft.files.removeAll { $0.id == file.id }
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "doc.text").imageScale(.small)
                        Text(file.name)
                        Image(systemName: "xmark").imageScale(.small)
                    }
                }
                .rtButton()
                .help(tr("移除 \(file.name)", "Remove \(file.name)"))
            }
        }
    }
}

/// The connected models that take part, all of them unless the user leaves some out.
struct SeatChips: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme

    var body: some View {
        let seats = store.seatChoice
        if !seats.pinned.isEmpty {
            SettingsTabButton(tab: .seats) {
                Label(seats.pinned.joined(separator: tr("、", ", ")), systemImage: "person.2").lineLimit(1)
            }
            .rtButton(.ghost)
            .help(tr("本项目使用自定的席位，点击修改", "This project uses its own seats. Click to change them."))
        } else if seats.hasNobody {
            SettingsTabButton(tab: .providers) {
                Label(tr("去连接 Claude / Codex", "Connect Claude / Codex"), systemImage: "arrow.right")
            }
            .rtButton()
        } else {
            FlowLayout(spacing: 6) { ForEach(seats.usable) { chip($0, seats: seats) } }
        }
    }

    private func chip(_ provider: ProviderStatus, seats: SeatChoice) -> some View {
        let isSelected = seats.selected.contains(provider.id)
        let isOnly = isSelected && seats.selected.count == 1
        return Button {
            store.draft.leftOut = seats.leftOut(toggling: provider.id)
        } label: {
            HStack(spacing: 4) {
                if isSelected { Image(systemName: "checkmark").imageScale(.small) }
                Text(provider.label).lineLimit(1)
            }
            .font(theme.small)
            .foregroundStyle(isSelected ? theme.ink : theme.muted)
            .padding(.horizontal, 10)
            .frame(height: 26)
            .background(isSelected ? theme.accent.opacity(0.14) : .clear, in: .capsule)
            .overlay(Capsule().strokeBorder(isSelected ? theme.accent.opacity(0.5) : theme.line))
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .help(
            isOnly
                ? tr("只有一个模型时，由它分饰两个角色互相质疑", "A single model takes two roles that challenge each other")
                : tr("点击选择是否参与", "Click to include or leave out"))
    }
}
