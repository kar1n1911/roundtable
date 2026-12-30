import SwiftUI

/// 「成员与接入」: the room's seats, adding models, team presets and external tools.
struct MembersWorkspaceView: View {
    @Environment(StudioStore.self) private var store
    var snapshot: RoomSnapshot

    var body: some View {
        let isLocked = store.isRoomLocked || !snapshot.online
        PageLayout {
            if store.isRoomLocked {
                Hint(tr("研究或计划进行中，成员配置暂不可改。", "Member settings are locked during research and plans."))
            }
            HStack {
                Heading(tr("成员 · \(snapshot.peers.count)", "Members · \(snapshot.peers.count)"), size: 21)
                Spacer()
                ProviderLink()
                ActionButton(
                    tr("自动组队", "Auto Team"), symbol: "wand.and.stars",
                    kind: snapshot.peers.isEmpty ? .primary : .secondary,
                    action: store.formTeam
                )
                .disabled(isLocked)
                .help(tr("检测本机已登录的模型并分配角色", "Find signed-in models and assign roles"))
            }
            if snapshot.peers.isEmpty {
                Hint(
                    tr(
                        "还没有成员。自动组队会检测本机已登录的模型并分配角色，也可以手动添加。",
                        "No members yet. Auto Team detects signed-in models and assigns roles, or you can add members manually."
                    ))
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 340), spacing: 14, alignment: .top)], spacing: 14) {
                ForEach(snapshot.peers) { MemberCard(member: $0, isLocked: isLocked) }
            }
            AddSeatForm(snapshot: snapshot, isLocked: isLocked)
            PresetGallery(snapshot: snapshot, isLocked: isLocked)
            McpInstallerView()
        }
    }
}

private struct MemberCard: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var member: MemberRecord
    var isLocked: Bool

    var body: some View {
        let company = Labels.company(of: member, providers: store.providers)
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(member.who).fontWeight(.semibold).lineLimit(1)
                Badge(Labels.role(member.role))
                if !company.isEmpty { Badge(company, \.info) }
                Spacer()
                Badge(member.statusLabel, member.paused ? \.neutral : member.isHealthy ? \.good : \.warn)
            }
            Text(details).font(theme.small.monospacedDigit()).foregroundStyle(theme.muted).lineLimit(1)
            if let reason = member.reason { Warning(reason) }
            FlowLayout {
                if member.session == nil {
                    Picker(tr("思考", "Effort"), selection: store.effortBinding(for: member)) {
                        ForEach(Labels.effortKeys(), id: \.self) { Text(Labels.effort($0)).tag($0) }
                    }
                    .fixedSize()
                }
                ActionButton(
                    member.paused ? tr("启用", "Enable") : tr("暂停", "Pause"), kind: member.paused ? .primary : .secondary
                ) {
                    store.setPaused(member, !member.paused)
                }
                ActionButton(tr("清空笔记", "Clear Notes")) { store.requestClearNotes(member) }
                ActionButton(tr("解绑", "Remove"), kind: .danger) { store.requestRemoval(member) }
            }
            .disabled(isLocked)
        }
        .card()
    }

    private var details: String {
        let runtime = member.port.map { "\(member.runtime) :\($0)" } ?? member.runtime
        let model =
            member.session != nil
            ? tr("沿用已有会话", "Reuse session") : member.model.isEmpty ? tr("默认模型", "Default model") : member.model
        return tr("\(runtime) · \(model) · 剩余 \(member.credit) 次", "\(runtime) · \(model) · \(member.credit) left")
    }
}
