import SwiftUI

/// Advanced: the permission and the hand-picked seats of the open project. Nothing here is required.
struct SeatsSettingsView: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        if let snapshot = store.snapshot {
            SeatsPage(snapshot: snapshot).id(snapshot.room)
        } else {
            ContentUnavailableView(tr("没有连接到圆桌引擎", "Engine disconnected"), systemImage: "bolt.horizontal.circle")
        }
    }
}

private struct SeatsPage: View {
    @Environment(StudioStore.self) private var store
    var snapshot: RoomSnapshot

    var body: some View {
        let isLocked = store.isRoomLocked || !snapshot.online
        PageLayout {
            Hint(
                tr(
                    "这里的设置只用于「\(store.roomTitle(snapshot.room))」。不设席位时，运行由已连接的模型完成。启用两个以上席位后，改由它们完成。",
                    "These settings only apply to \(store.roomTitle(snapshot.room)). Without seats, the connected models do the work. Two or more active seats take their place."
                ))
            AutoApproveCard()
            AutoResumeCard()
            if snapshot.project != nil { PermissionPicker(snapshot: snapshot) }
            if store.isRoomLocked {
                Hint(tr("研究或计划进行中，成员配置暂不可改。", "Member settings are locked during research and plans."))
            }
            HStack {
                Heading(tr("席位 · \(snapshot.peers.count)", "Seats · \(snapshot.peers.count)"))
                Spacer()
                ActionButton(tr("自动组队", "Auto Team"), symbol: "wand.and.stars", action: store.formTeam)
                    .disabled(isLocked)
                    .help(tr("检测本机已登录的模型并分配角色", "Find signed-in models and assign roles"))
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 330), spacing: 14, alignment: .top)], spacing: 14) {
                ForEach(snapshot.peers) { MemberCard(member: $0, isLocked: isLocked) }
            }
            AddSeatForm(snapshot: snapshot, isLocked: isLocked)
            PresetGallery(snapshot: snapshot, isLocked: isLocked)
        }
    }
}

private struct PermissionPicker: View {
    @Environment(StudioStore.self) private var store
    var snapshot: RoomSnapshot

    var body: some View {
        // The engine decides: the picker shows the new value once it has been accepted.
        let selection = Binding(get: { snapshot.permission }, set: { store.requestPermission($0) })
        VStack(alignment: .leading, spacing: 5) {
            Picker(selection: selection) {
                ForEach(WorkspacePermission.allCases, id: \.self) { Text($0.label).tag($0) }
            } label: {
                Label(tr("项目权限", "Project access"), systemImage: "lock.shield")
            }
            .fixedSize()
            Hint(snapshot.permission.explanation)
        }
        .disabled(!snapshot.online)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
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
                Badge(member.statusLabel, member.paused || member.health == "cooldown" ? \.neutral : member.isHealthy ? \.good : \.warn)
            }
            Text(details).font(theme.small.monospacedDigit()).foregroundStyle(theme.muted).lineLimit(1)
            if let reason = member.reason { Warning(Labels.diagnostic(reason)) }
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
