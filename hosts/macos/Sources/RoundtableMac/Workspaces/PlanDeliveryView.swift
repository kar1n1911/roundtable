import SwiftUI

/// Delivered work: summary, fast-forward merge and the changes.
struct PlanDeliveryView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    var plan: PlanView
    var project: ProjectRef

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            Heading(tr("交付结果", "Delivery"))
            if !plan.summary.isEmpty { StepTextView(plan.summary) }
            if let branch = plan.branch {
                Label(status(of: branch), systemImage: "arrow.triangle.branch")
                    .foregroundStyle(branch.state == "deleted" ? theme.warn.ink : theme.good.ink)
                    .textSelection(.enabled)
            }
            if plan.canMerge {
                ActionButton(
                    tr("合入当前分支", "Merge into Current Branch"), symbol: "arrow.triangle.merge", kind: .primary,
                    action: requestMerge
                )
                .disabled(!store.isOnline)
                Hint(
                    tr(
                        "仅在可以快进时合入，只改本地，不推送。合入前，新计划仍从当前代码开始。",
                        "Local fast-forward only. Nothing gets pushed. Until you merge, new plans start from the current code."
                    ))
            }
        }
        .card(needsAttention: plan.canMerge)
        if let branch = plan.branch {
            let room = store.room
            Loaded(
                key: "\(room)/\(plan.version)/\(branch.commit)", loadingText: tr("正在读取改动…", "Loading changes…")
            ) {
                let diff = try await store.rpc.planDiff(room: room)
                let files = await Task.detached { DiffParser.parse(diff.patch) }.value
                return (diff, files)
            } content: { parsed in
                NativeDiffViewer(diff: parsed.0, project: project, files: parsed.1)
            }
        }
    }

    private func status(of branch: PlanView.Branch) -> String {
        switch branch.state {
        case "merged": tr("已合入当前代码 · 分支 \(branch.name)", "Merged · Branch \(branch.name)")
        case "deleted": tr("分支 \(branch.name) 已删除，改动没有合入", "Branch \(branch.name) deleted without merging")
        default: tr("已提交到分支 \(branch.name)（未合并）", "Committed to \(branch.name) (unmerged)")
        }
    }

    private func requestMerge() {
        guard let branch = plan.branch else { return }
        let target = branch.target.replacing("refs/heads/", with: "")
        let room = store.room
        let version = store.plan?.version
        store.confirmation = ConfirmRequest(
            title: tr(
                "合入 \(target.isEmpty ? "当前分支" : target)？", "Merge into \(target.isEmpty ? "current branch" : target)?"),
            message: tr("将 \(branch.name) 快进合入，只改本地，不推送。", "Fast-forward to \(branch.name) locally without pushing."),
            actionLabel: tr("合入", "Merge")
        ) {
            guard store.room == room, store.plan?.version == version else { return }
            try await store.execute(.plan(.merge(room: store.room, version: plan.version)))
        }
    }
}
