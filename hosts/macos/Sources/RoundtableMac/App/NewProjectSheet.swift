import SwiftUI

/// Creates a folder with an empty Git repository and opens it.
struct NewProjectSheet: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var parent = FileManager.default.homeDirectoryForCurrentUser
    @State private var failure: String?
    @State private var isCreating = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Heading(tr("新建 Git 项目", "New Git Project"), size: 18)
            FormField(label: tr("项目名称", "Project name")) { TextField("my-project", text: $name).fieldStyle() }
            FormField(label: tr("位置", "Location")) {
                HStack {
                    Chip(text: parent.path)
                    Button(tr("选择…", "Choose…")) {
                        if let folder = FilePanels.chooseFolder(
                            title: tr("选择存放位置", "Choose a location"), prompt: tr("选择", "Choose"))
                        {
                            parent = folder
                        }
                    }
                    .rtButton()
                }
            }
            if let failure { Warning(failure) }
            HStack {
                Spacer()
                Button(tr("取消", "Cancel"), role: .cancel) { dismiss() }
                    .rtButton()
                    .keyboardShortcut(.cancelAction)
                Button(tr("创建并打开", "Create and Open"), action: create)
                    .rtButton(.primary)
                    .keyboardShortcut(.defaultAction)
                    .disabled(name.trimmed.isEmpty || isCreating)
            }
        }
        .padding(22)
        .frame(width: 440)
    }

    private func create() {
        let folderName = name.trimmed
        guard !folderName.contains("/"), !folderName.hasPrefix(".") else {
            failure = tr("名称不能包含斜杠或以点开头", "Names cannot contain slashes or start with a dot.")
            return
        }
        isCreating = true
        Task {
            defer { isCreating = false }
            do {
                try await store.openDirectory(parent.appending(path: folderName), mode: .initGitRepo)
                dismiss()
            } catch { failure = error.localizedDescription }
        }
    }
}
