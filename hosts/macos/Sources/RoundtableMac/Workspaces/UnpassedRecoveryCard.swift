import SwiftUI

/// Shown on a finished run with open objections, or on one that did not complete.
struct UnpassedRecoveryCard: View {
    @Environment(StudioStore.self) private var store
    var run: RunSnapshot
    var onSelect: (Evidence) -> Void

    var body: some View {
        let items = run.unpassed
        let key = run.recoveryTarget(.charter).draftKey
        RecoveryCard(
            title: items.isEmpty
                ? tr("本次收敛未能完成", "This run did not complete")
                : tr("\(items.count) 项内容复核未通过", "\(items.count) items did not pass review"),
            items: items,
            note: Binding(get: { store.draft.stageTexts[key] ?? "" }, set: { store.draft.stageTexts[key] = $0 }),
            placeholder: tr("备注（可选）：补充修改要求或复核说明…", "Optional note: add change requests or review notes…"),
            rewriteTitle: tr("重新写整个方案", "Rewrite Entire Scheme"),
            isDisabled: store.controlRunning || store.controlPending.contains(store.room),
            onSelect: { onSelect(.work($0)) },
            onFix: { try await store.recover(run, .unpassed) },
            onRewrite: { try await store.recover(run, .charter) })
    }
}
