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
            Heading("新建 Git 项目", size: 18)
            FormField(label: "项目名称") { TextField("my-project", text: $name).fieldStyle() }
            FormField(label: "位置") {
                HStack {
                    Chip(text: parent.path)
                    Button("选择…") {
                        if let folder = FilePanels.chooseFolder(title: "选择存放位置", prompt: "选择") { parent = folder }
                    }
                    .rtButton()
                }
            }
            if let failure { Warning(failure) }
            HStack {
                Spacer()
                Button("取消", role: .cancel) { dismiss() }
                    .rtButton()
                    .keyboardShortcut(.cancelAction)
                Button("创建并打开", action: create)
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
            failure = "名称不能包含斜杠或以点开头"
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
