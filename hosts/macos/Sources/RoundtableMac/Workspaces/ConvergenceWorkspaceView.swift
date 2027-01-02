import SwiftUI

/// 「工作台」: the result to read, the way it came about, and one input for everything.
struct ConvergenceWorkspaceView: View {
    /// Below this width the stage covers the result instead of standing beside it.
    private static let splitWidth: CGFloat = 780
    /// Banner, header, text and input share these edges, however wide the window is.
    private static let columnWidth: CGFloat = 900

    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    @State private var selection = StageSelection()

    var body: some View {
        let run = store.shownRun
        let drawer = run.flatMap(selection.drawer)
        GeometryReader { bounds in
            let isSplit = bounds.size.width >= Self.splitWidth
            HStack(spacing: 0) {
                main(run, covering: isSplit ? nil : drawer, width: bounds.size.width)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                if isSplit, let run, let drawer {
                    Divider()
                    stage(drawer, in: run).frame(width: min(560, bounds.size.width * 0.42))
                }
            }
            .frame(width: bounds.size.width, height: bounds.size.height)
        }
        .onExitCommand { if let run, drawer != nil { selection.close(in: run) } }
        .animation(.spring(duration: 0.28), value: drawer == nil)
        .task { do { try await store.refreshControl(store.room) } catch { store.report(error) } }
    }

    /// The page and the input below it. In a narrow window the stage covers the page, not the input.
    private func main(_ run: RunSnapshot?, covering drawer: Evidence?, width: CGFloat) -> some View {
        page(run)
            .overlay(alignment: .trailing) {
                if let run, let drawer {
                    stage(drawer, in: run)
                        .frame(width: min(520, width * 0.86))
                        .compositingGroup()
                        .shadow(color: .black.opacity(0.18), radius: 14)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                OmniComposerView(run: run, target: run.flatMap(selection.target)) { if let run { selection.close(in: run) } }
                    .frame(maxWidth: Self.columnWidth)
                    .padding([.horizontal, .bottom], theme.spacing)
                    .frame(maxWidth: .infinity)
            }
    }

    private func page(_ run: RunSnapshot?) -> some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: theme.spacing) {
                    PlanBanner().column(Self.columnWidth).id("top")
                    if let run {
                        RunHeader(run: run).column(Self.columnWidth)
                        ConvergenceFlowCanvas(run: run, selection: selection.shown(in: run)) { stage in
                            selection.toggle(stage, in: run)
                            if stage == .result { withAnimation { reader.scrollTo("result", anchor: .top) } }
                        }
                        ConvergenceResult(run: run) { selection.toggle($0, in: run) }
                            .column(Self.columnWidth)
                            .id("result")
                    } else if let brief = store.projectBrief {
                        ProjectBriefView(brief: brief).column(Self.columnWidth)
                    } else {
                        ProgressView().controlSize(.small).frame(maxWidth: .infinity)
                    }
                }
                .padding(theme.spacing)
            }
            .softScrollEdge(.bottom)
            .onChange(of: run?.runId) { reader.scrollTo("top", anchor: .top) }
        }
    }

    private func stage(_ evidence: Evidence, in run: RunSnapshot) -> some View {
        ConvergenceEvidence(run: run, evidence: evidence) {
            selection.toggle($0, in: run)
        } onClose: {
            selection.close(in: run)
        }
    }
}

extension View {
    /// A centered column that starts at the left edge of its own width.
    fileprivate func column(_ width: CGFloat) -> some View {
        frame(maxWidth: width, alignment: .leading).frame(maxWidth: .infinity)
    }
}

/// The state of the run, and other versions when there are any.
private struct RunHeader: View {
    @Environment(StudioStore.self) private var store
    var run: RunSnapshot

    var body: some View {
        let phase = run.charter.status.phase
        FlowLayout(spacing: 6) {
            if run.waiting != nil { Badge(RoomStatus.waiting.label) }
            Badge(controlLabel(phase), run.running || run.waiting != nil ? \.info : phase == "Failed" ? \.danger : \.good)
            if let revised = run.revisedTitle {
                Badge(tr("增量修订 · ", "Revised · ") + revised, \.info).help(run.parentRunId ?? "")
            }
            ForEach(run.nodes) { node in
                let state = node.status.state
                let detail = [node.id, state == "Ready" ? nil : controlLabel(state)].compactMap { $0 }
                Badge(detail.joined(separator: " · "), state == "Degraded" ? \.danger : state == "Busy" ? \.info : \.neutral)
                    .help([node.spec.model, node.status.lastError].compactMap { $0 }.joined(separator: "\n"))
            }
            if store.controlRuns.count > 1 { versions }
            if phase == "Completed", store.projectBrief?.hasProject == false { BlueprintButton(run: run) }
        }
    }

    private var versions: some View {
        let selection = Binding(get: { store.selectedControlRunId ?? "" }, set: { id in
            store.perform { try await store.selectControl(id.isEmpty ? nil : id) }
        })
        return Picker(tr("运行记录", "Saved runs"), selection: selection) {
            Text(tr("当前 · 最新", "Current / latest")).tag("")
            ForEach(store.controlRuns, id: \.runId) { item in
                Text(item.menuTitle).tag(item.runId)
            }
        }
        .labelsHidden()
        .frame(maxWidth: 250)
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
    case "CoolingDown": tr("冷却中", "Cooling down")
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
