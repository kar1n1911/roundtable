import SwiftUI

struct ConvergenceWorkspaceView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    @State private var selected = Evidence.charter
    @State private var showFlow = true

    var body: some View {
        GeometryReader { bounds in
            ScrollViewReader { reader in
                ScrollView {
                    VStack(alignment: .leading, spacing: theme.spacing) {
                        controls
                        if let run = store.controlSnapshot, !run.runId.isEmpty {
                            let pick = Binding(get: { selected }, set: { value in
                                selected = value
                                reader.scrollTo(value == .result ? "result" : "evidence", anchor: .top)
                            })
                            if run.charter.status.phase == "Failed", let last = run.events.last {
                                Text(last.message).foregroundStyle(theme.danger.ink).textSelection(.enabled)
                            }
                            DisclosureGroup(isExpanded: $showFlow) {
                                ConvergenceFlowCanvas(run: run, selection: pick)
                            } label: {
                                Heading(tr("收敛路径", "Convergence flow"))
                            }
                            let wide = bounds.size.width >= 700
                            let layout = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 14))
                                : AnyLayout(VStackLayout(alignment: .leading, spacing: 14))
                            layout {
                                ConvergenceResult(run: run, selection: pick).id("result")
                                ConvergenceEvidence(run: run, selection: pick)
                                    .frame(width: wide ? bounds.size.width * 0.39 : nil)
                                    .id("evidence")
                            }
                        } else {
                            ContentUnavailableView(
                                tr("收敛 · 统一", "Convergence"), systemImage: Workspace.convergence.symbol,
                                description: Text(tr("输入目标，查看独立提案、分歧裁决和统一成果。",
                                                     "Enter a goal to compare proposals, trace decisions and read the unified result.")))
                        }
                    }
                    .padding(theme.spacing)
                }
                .onChange(of: store.controlSnapshot?.runId) { _, _ in selected = .charter }
            }
        }
        .task { do { try await store.refreshControl(store.room) } catch { store.report(error) } }
    }

    private var controls: some View {
        @Bindable var store = store
        let live = store.controlRunning
        let run = store.controlSnapshot
        let selection = Binding(get: { store.selectedControlRunId ?? "" }, set: { id in
            store.perform { try await store.selectControl(id.isEmpty ? nil : id) }
        })
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Picker(tr("运行记录", "Saved runs"), selection: selection) {
                    Text(tr("当前 · 最新", "Current / latest")).tag("")
                    ForEach(store.controlRuns, id: \.runId) { item in
                        Text("\(item.title) · \(item.startedAt.prefix(16))").tag(item.runId)
                    }
                }
                .labelsHidden().frame(maxWidth: 270)
                Spacer()
                ProviderLink()
                if let run { Badge(controlLabel(run.charter.status.phase), run.running ? \.info : \.neutral) }
            }
            FlowLayout(spacing: 6) {
                ForEach(run?.nodes ?? []) { node in
                    let state = node.status.state
                    let detail = [node.id, controlLabel(state), node.status.activeLease].compactMap { $0 }
                    Badge(detail.joined(separator: " · "), state == "Degraded" ? \.danger : state == "Busy" ? \.info : \.good)
                        .help(node.status.lastError ?? node.spec.model)
                }
            }
            HStack {
                if live {
                    Text(store.liveControls[store.room] ?? run?.charter.spec.title ?? "").lineLimit(2)
                    Spacer()
                } else {
                    TextField(tr("想解决什么问题？", "What do you want to resolve?"),
                              text: $store.draft.controlGoal, axis: .vertical)
                        .lineLimit(1...5).textFieldStyle(.plain).font(theme.body)
                }
                Button(live ? tr("停止", "Stop") : tr("开始收敛", "Start Convergence")) {
                    store.perform(store.changeControl)
                }
                .rtButton(live ? .danger : .primary)
                .disabled(store.controlPending.contains(store.room) || (!live && store.draft.controlGoal.trimmed.isEmpty))
            }
        }
        .card()
    }
}

func controlLabel(_ phase: String) -> String {
    switch phase {
    case "Idle": tr("待开始", "Idle")
    case "Proposing": tr("独立提案", "Proposing")
    case "ConvergingRfc": tr("统一契约", "Reconciling proposals")
    case "ExecutingWork": tr("执行任务", "Executing work")
    case "Unifying": tr("汇总成果", "Unifying")
    case "Completed": tr("已完成", "Completed")
    case "Failed": tr("已中止", "Stopped")
    case "Ready": tr("就绪", "Ready")
    case "Busy": tr("工作中", "Busy")
    case "Degraded": tr("降级", "Degraded")
    case "Pending", "Open": tr("等待中", "Pending")
    case "Running", "InProgress": tr("进行中", "In progress")
    case "Submitted": tr("已提交", "Submitted")
    case "WaitingProposals": tr("等待提案", "Awaiting proposals")
    case "Critiquing": tr("交叉审阅", "Cross-review")
    case "Synthesizing": tr("综合分歧", "Resolving disputes")
    case "Ratified": tr("已通过", "Ratified")
    case "Claimed": tr("已认领", "Claimed")
    case "Consulting": tr("协商中", "Consulting")
    case "PeerReview": tr("同行复核", "Peer review")
    case "RevisionNeeded": tr("需要修订", "Revision needed")
    case "Integrated": tr("已整合", "Integrated")
    default: phase
    }
}
