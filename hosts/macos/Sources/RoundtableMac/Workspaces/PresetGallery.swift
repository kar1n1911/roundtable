import SwiftUI
import UniformTypeIdentifiers

/// The bundled teams, and import and export of team files.
struct PresetGallery: View {
    @Environment(StudioStore.self) private var store
    var snapshot: RoomSnapshot
    var isLocked: Bool
    @State private var previewed: TeamFile?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Heading("团队预设")
                Spacer()
                ActionButton("导入 JSON…", symbol: "square.and.arrow.down", action: importFile)
                ActionButton("导出当前团队…", symbol: "square.and.arrow.up", action: exportTeam)
                    .disabled(snapshot.peers.isEmpty)
            }
            Loaded(key: "presets/\(snapshot.online)", loadingText: "正在读取预设…", load: store.rpc.presets) { presets in
                if presets.isEmpty { Hint("没有找到内置预设，可以导入 JSON 文件。") }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 210), spacing: 10)], spacing: 10) {
                    ForEach(presets) { team in PresetCard(team: team) { previewed = team } }
                }
            }
        }
        .card()
        .sheet(item: $previewed) { TeamPreviewSheet(team: $0, snapshot: snapshot, isLocked: isLocked) }
    }

    private func importFile() throws {
        guard let file = FilePanels.chooseFiles(message: "选择团队 JSON 文件", types: [.json]).first else { return }
        previewed = try TeamFile.parse(String(contentsOf: file, encoding: .utf8))
    }

    private func exportTeam() throws {
        let team = try TeamFile(exporting: snapshot.peers, name: "\(store.roomTitle(snapshot.room)) 团队")
        if try FilePanels.save(team.json(), name: "\(team.name).json", type: .json) { store.notify("已导出当前团队") }
    }
}

private struct PresetCard: View {
    @Environment(\.rtTheme) private var theme
    var team: TeamFile
    var action: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: theme.controlRadius + 2)
        Button(action: action) {
            VStack(alignment: .leading, spacing: 8) {
                Text(team.name).fontWeight(.medium).lineLimit(2, reservesSpace: true).multilineTextAlignment(.leading)
                HStack {
                    Badge("\(team.members.count) 人")
                    Text(Set(team.members.map(\.provider)).sorted().joined(separator: " · "))
                        .font(theme.small)
                        .foregroundStyle(theme.muted)
                        .lineLimit(1)
                }
            }
            .padding(11)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(theme.raised, in: shape)
            .overlay(shape.strokeBorder(theme.line))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
    }
}

private struct TeamPreviewSheet: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.rtTheme) private var theme
    var team: TeamFile
    var snapshot: RoomSnapshot
    var isLocked: Bool
    @State private var onlyImported = false
    @State private var failure: String?
    @State private var isImporting = false

    var body: some View {
        let conflicts = team.conflicts(with: snapshot.peers)
        VStack(alignment: .leading, spacing: 12) {
            Heading(team.name, size: 18)
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(team.members.enumerated()), id: \.offset) { _, member in
                        HStack {
                            Text(member.who).fontWeight(.medium)
                            Badge(Labels.role(member.role))
                            if conflicts.contains(member.who) { Badge("已有同名成员", \.warn) }
                            Spacer()
                            Text(details(member)).font(theme.small.monospacedDigit()).foregroundStyle(theme.muted).lineLimit(1)
                        }
                    }
                }
            }
            .frame(maxHeight: 280)
            if !conflicts.isEmpty { Warning("有重名成员，请先解绑原成员，或在 JSON 中改名。") }
            Toggle("仅启用这支团队，暂停其他成员", isOn: $onlyImported).toggleStyle(.checkbox)
            Hint("成员回应时会消耗对应账号的额度。")
            if let failure { Warning(failure) }
            HStack {
                Spacer()
                Button("取消") { dismiss() }.rtButton().keyboardShortcut(.cancelAction)
                Button("导入 \(team.members.count) 位成员", action: importTeam)
                    .rtButton(.primary)
                    .keyboardShortcut(.defaultAction)
                    .disabled(isLocked || isImporting || !conflicts.isEmpty)
            }
        }
        .padding(22)
        .frame(width: 560)
    }

    private func details(_ member: TeamFile.Member) -> String {
        let model = member.model.isEmpty ? "默认模型" : member.model
        return "\(member.provider) · \(model) · \(Labels.effort(member.effort))"
    }

    private func importTeam() {
        isImporting = true
        Task {
            defer { isImporting = false }
            do {
                let command = MemberCommand.importPreset(
                    room: snapshot.room, json: try team.json(), activateOnlyImported: onlyImported)
                try await store.execute(.member(command))
                store.notify("已导入「\(team.name)」")
                dismiss()
            } catch { failure = error.localizedDescription }
        }
    }
}
