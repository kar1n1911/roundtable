import SwiftUI

/// Changes to the seats of the open room. They are made in the settings window.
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
            isDestructive: true, place: .settings
        ) { try await self.execute(.member(.clearNotes(room: member.room, who: member.who))) }
    }

    func requestRemoval(_ member: MemberRecord) {
        confirmation = ConfirmRequest(
            title: tr("解绑 \(member.who)？", "Remove \(member.who)?"),
            message: tr("其历史任务会保留，笔记会清空。", "Past tasks remain available. Notes will be deleted."),
            actionLabel: tr("解绑", "Remove"), isDestructive: true, place: .settings
        ) { try await self.execute(.member(.remove(room: member.room, who: member.who))) }
    }
}
