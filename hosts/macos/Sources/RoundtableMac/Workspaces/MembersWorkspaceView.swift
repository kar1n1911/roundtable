import SwiftUI

/// 「成员与接入」: the room's seats, adding models, team presets and external tools.
struct MembersWorkspaceView: View {
    @Environment(StudioStore.self) private var store
    var snapshot: RoomSnapshot

    var body: some View {
        let isLocked = store.isRoomLocked || !snapshot.online
        PageLayout {
            if store.isRoomLocked { Hint("研究或计划进行中，成员配置暂不可改。") }
            HStack {
                Heading("成员 · \(snapshot.peers.count)", size: 21)
                Spacer()
                ActionButton(
                    "自动组队", symbol: "wand.and.stars", kind: snapshot.peers.isEmpty ? .primary : .secondary,
                    action: store.formTeam
                )
                .disabled(isLocked)
                .help("检测本机已登录的模型并分配角色")
            }
            if snapshot.peers.isEmpty { Hint("还没有成员。自动组队会检测本机已登录的模型并分配角色，也可以手动添加。") }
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
                    Picker("思考", selection: store.effortBinding(for: member)) {
                        ForEach(Labels.effortKeys(), id: \.self) { Text(Labels.effort($0)).tag($0) }
                    }
                    .fixedSize()
                }
                ActionButton(member.paused ? "启用" : "暂停", kind: member.paused ? .primary : .secondary) {
                    store.setPaused(member, !member.paused)
                }
                ActionButton("清空笔记") { store.requestClearNotes(member) }
                ActionButton("解绑", kind: .danger) { store.requestRemoval(member) }
            }
            .disabled(isLocked)
        }
        .card()
    }

    private var details: String {
        let runtime = member.port.map { "\(member.runtime) :\($0)" } ?? member.runtime
        let model = member.session != nil ? "沿用已有会话" : member.model.isEmpty ? "默认模型" : member.model
        return "\(runtime) · \(model) · 剩余 \(member.credit) 次"
    }
}
