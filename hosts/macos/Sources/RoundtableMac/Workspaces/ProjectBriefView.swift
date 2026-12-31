import SwiftUI

struct ProjectBriefView: View {
    @Environment(StudioStore.self) private var store
    @Environment(\.rtTheme) private var theme
    let brief: ProjectBrief

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if brief.projectState == "untouched_project" {
                Heading(brief.projectName ?? "", size: 20)
                Hint(tr("已有项目，圆桌还没有分析过", "An existing project that Roundtable has not analyzed yet"))
                Text(brief.projectPath ?? "").font(theme.mono).textSelection(.enabled)
                FlowLayout(spacing: 6) {
                    if let branch = brief.gitBranch { Badge(branch, \.good) }
                    Badge(tr("\(brief.fileCount) 个文件", "\(brief.fileCount) files"))
                    ForEach(brief.manifests, id: \.self) { Badge($0, \.info) }
                }
                if !brief.topEntries.isEmpty {
                    FlowLayout(spacing: 5) {
                        ForEach(brief.topEntries, id: \.self) { Badge($0) }
                    }
                }
                if let summary = brief.readmeSummary { NativeMarkdownView(source: summary) }
                Hint(tr("可在下方填写分析重点，或直接分析目录结构、数据流和风险。",
                        "Add a focus below or start with the structure, data flow and risks."))
                ActionButton(tr("先分析项目本身", "Analyze This Project"), symbol: "sparkle.magnifyingglass", kind: .primary) {
                    try await store.submitControl(.analyze, text: store.draft.controlGoal)
                }
                .disabled(!store.canStart)
                .help(tr("会消耗所选模型账号的额度", "Uses quota of the selected models"))
            } else {
                Image(systemName: "lightbulb").font(theme.heading(25)).foregroundStyle(theme.accent)
                Heading(tr("从一个想法开始", "Start with an idea"), size: 20)
                Text(tr("写下最初的想法。团队会独立提案、比较取舍，形成一份统一蓝图。确认蓝图后，你可以用它创建本地项目。",
                        "Describe your idea. Peers propose approaches independently, resolve trade-offs and agree on a blueprint. You choose when to create the project files."))
                    .foregroundStyle(theme.muted)
                if !store.controlRuns.isEmpty { EarlierIdeas() }
                if store.isNewIdea, let saved = store.previousIdea,
                   store.draft.controlGoal.isEmpty, store.draft.files.isEmpty {
                    Button(tr("恢复上次草稿", "Restore Previous Draft")) {
                        store.draft.controlGoal = saved.text
                        store.draft.files = saved.files
                        store.previousIdea = nil
                        store.ideaVisits += 1
                    }.rtButton(.ghost)
                }
            }
        }.frame(maxWidth: .infinity, alignment: .leading).card()
    }
}

/// The way back to the runs a new idea leaves behind.
private struct EarlierIdeas: View {
    @Environment(StudioStore.self) private var store

    var body: some View {
        Menu(tr("以往想法", "Earlier Ideas")) {
            ForEach(store.controlRuns, id: \.runId) { item in
                Button(item.menuTitle) {
                    // The latest run is followed rather than picked, so the next one replaces it.
                    let isLatest = item.runId == store.controlRuns.first?.runId
                    store.perform { try await store.selectControl(isLatest ? nil : item.runId) }
                }
            }
        }
        .fixedSize()
    }
}

struct BlueprintButton: View {
    @Environment(StudioStore.self) private var store
    let run: RunSnapshot

    var body: some View {
        Button(tr("落地创建为本地项目…", "Create Local Project from Blueprint…")) {
            let panel = NSSavePanel()
            panel.title = tr("创建本地 Git 项目", "Create Local Git Project")
            panel.message = tr("输入新文件夹名称，圆桌将提交 BLUEPRINT.md。", "Name a new folder. Roundtable will commit BLUEPRINT.md.")
            panel.nameFieldStringValue = "Roundtable"
            panel.canCreateDirectories = true
            panel.prompt = tr("创建", "Create")
            let room = store.room
            guard panel.runModal() == .OK, let url = panel.url else { return }
            store.perform {
                guard store.room == room else { return }
                try await store.createFromBlueprint(runId: run.runId, path: url.path)
            }
        }.rtButton(.primary).disabled(store.controlPending.contains(store.room))
    }
}
