import SwiftUI

/// Who sits in the open room, and in which condition.
struct SeatInspectorView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme

    var body: some View {
        let members = store.snapshot?.peers ?? []
        // The title stays outside the scroll view, which would otherwise add the toolbar's height again.
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                Heading(tr("席位", "Seats"))
                Spacer()
                Text(
                    tr(
                        "\(members.count { !$0.paused }) / \(members.count) 启用",
                        "\(members.count { !$0.paused }) / \(members.count) active")
                )
                .font(theme.small.monospacedDigit())
                .foregroundStyle(theme.muted)
            }
            .padding([.horizontal, .top], 14)
            .padding(.bottom, 10)
            ScrollView { seats(members) }
        }
    }

    private func seats(_ members: [MemberRecord]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if members.isEmpty {
                Hint(tr("还没有成员。自动组队会检测本机已登录的模型。", "No members yet. Auto Team finds models signed in on this Mac."))
            }
            ForEach(members) { SeatRow(member: $0) }
            FlowLayout {
                ActionButton(tr("自动组队", "Auto Team"), symbol: "wand.and.stars", action: store.formTeam)
                    .disabled(store.isRoomLocked || !store.isOnline)
                ActionButton(tr("管理成员", "Manage Members")) { store.workspace = .members }
            }
            Hint(tr("剩余次数是圆桌的调度次数，不是账号额度。", "Turns count Roundtable calls, independent of account quota."))
        }
        .padding([.horizontal, .bottom], 14)
    }
}

private struct SeatRow: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var member: MemberRecord

    var body: some View {
        let company = Labels.company(of: member, providers: store.providers)
        VStack(alignment: .leading, spacing: 6) {
            Divider()
            HStack {
                Text(member.who).fontWeight(.medium).lineLimit(1)
                if member.isWorking { WorkingDot() }
                Spacer()
                Badge(member.statusLabel, member.paused ? \.neutral : member.isHealthy ? \.good : \.warn)
                SeatMenu(member: member)
            }
            FlowLayout(spacing: 4) {
                if !company.isEmpty { Badge(company, \.info) }
                Badge(Labels.role(member.role))
                Badge(tr("思考 \(Labels.effort(member.effort.key))", "Effort: \(Labels.effort(member.effort.key))"))
            }
            HStack {
                Text(member.model.isEmpty ? member.runtime : member.model).lineLimit(1)
                    .font(theme.mono)
                Spacer()
                Text(tr("剩 \(member.credit) 次", "\(member.credit) left")).font(theme.small.monospacedDigit())
            }
            .foregroundStyle(theme.muted)
            if let reason = member.reason { Warning(reason) }
        }
        .opacity(member.paused ? 0.6 : 1)
    }
}

/// Quick controls of a seat. The members workspace offers the same ones as buttons.
struct SeatMenu: View {
    @Environment(StudioStore.self) private var store
    var member: MemberRecord

    var body: some View {
        Menu(tr("\(member.who) 的操作", "Actions for \(member.who)"), systemImage: "ellipsis") {
            Button(member.paused ? tr("启用", "Enable") : tr("暂停", "Pause")) { store.setPaused(member, !member.paused) }
            if member.session == nil {
                Picker(tr("思考等级", "Reasoning effort"), selection: store.effortBinding(for: member)) {
                    ForEach(Labels.effortKeys(), id: \.self) { Text(Labels.effort($0)).tag($0) }
                }
            }
            Divider()
            Button(tr("清空笔记…", "Clear Notes…")) { store.requestClearNotes(member) }
            Button(tr("解绑…", "Remove…"), role: .destructive) { store.requestRemoval(member) }
        }
        .labelStyle(.iconOnly)
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .disabled(store.isRoomLocked || !store.isOnline)
    }
}

extension StudioStore {
    func setPaused(_ member: MemberRecord, _ paused: Bool) {
        perform { try await self.execute(.member(.setPaused(room: member.room, who: member.who, paused: paused))) }
    }

    func effortBinding(for member: MemberRecord) -> Binding<String> {
        Binding(get: { member.effort.key }) { key in
            let command = MemberCommand.changeEffort(room: member.room, who: member.who, effort: EffortMode(key: key))
            self.perform { try await self.execute(.member(command)) }
        }
    }

    func requestClearNotes(_ member: MemberRecord) {
        confirmation = ConfirmRequest(
            title: tr("清空 \(member.who) 的笔记？", "Clear notes for \(member.who)?"),
            message: tr("此操作不能撤销。", "You cannot undo this action."), actionLabel: tr("清空笔记", "Clear Notes"),
            isDestructive: true
        ) { try await self.execute(.member(.clearNotes(room: member.room, who: member.who))) }
    }

    func requestRemoval(_ member: MemberRecord) {
        confirmation = ConfirmRequest(
            title: tr("解绑 \(member.who)？", "Remove \(member.who)?"),
            message: tr("其历史任务会保留，笔记会清空。", "Past tasks remain available. Notes will be deleted."),
            actionLabel: tr("解绑", "Remove"), isDestructive: true
        ) { try await self.execute(.member(.remove(room: member.room, who: member.who))) }
    }
}
