import Foundation

extension StudioStore {
    var controlRunning: Bool { liveControls[room] != nil || controlSnapshot?.running == true }

    /// The run on the page. None before the first one and for a new idea.
    var shownRun: RunSnapshot? {
        guard !isNewIdea, let run = controlSnapshot, !run.runId.isEmpty else { return nil }
        return run
    }

    func refreshControl(_ target: String) async throws {
        controlVersions[target, default: 0] += 1
        let version = controlVersions[target]
        let selected = target == room ? selectedControlRunId : nil
        let latest = try await rpc.controlSnapshot(room: target)
        guard version == controlVersions[target] else { return }
        update(\.liveControls[target], latest.running ? latest.charter.spec.title : nil)
        guard target == room, selected == selectedControlRunId else { return }
        let shown: RunSnapshot
        if let selected, selected != latest.runId {
            shown = try await rpc.controlSnapshot(room: target, runId: selected)
        } else {
            shown = latest
        }
        // The engine walks the project to describe it, and a run changes only its own files.
        let known = latest.running && projectBrief?.room == target ? projectBrief : nil
        async let brief = readBrief(of: target, known: known)
        let list = try await rpc.controlRuns(room: target)
        let project = try await brief
        guard target == room, version == controlVersions[target], selected == selectedControlRunId else { return }
        update(\.projectBrief, project)
        update(\.controlRuns, list)
        update(\.controlSnapshot, shown)
        if latest.running { update(\.isNewIdea, false) }
    }

    private func readBrief(of room: String, known: ProjectBrief?) async throws -> ProjectBrief {
        if let known { return known }
        return try await rpc.projectBrief(room: room)
    }

    /// Which run is active in a room that is not open. The run itself is not needed for that.
    func refreshLiveControl(_ target: String) async throws {
        controlVersions[target, default: 0] += 1
        let version = controlVersions[target]
        let active = try await rpc.controlRuns(room: target).first(where: \.isActive)
        guard version == controlVersions[target] else { return }
        update(\.liveControls[target], active?.title)
    }

    func selectControl(_ id: String?) async throws {
        selectedControlRunId = id
        // Behind a new idea waits the latest run, which must not flash up before the chosen one.
        if isNewIdea, id != nil { controlSnapshot = nil }
        isNewIdea = false
        try await refreshControl(room)
    }

    enum ControlAction {
        case start, analyze, stop
        case explain(StageTarget), revise(StageTarget)

        /// The rooms where such an action is under way. Only actions that share a set wait for each other.
        @MainActor fileprivate var pending: ReferenceWritableKeyPath<StudioStore, Set<String>> {
            switch self {
            case .stop: \.stoppingControls
            case .explain: \.explaining
            case .start, .analyze, .revise: \.controlPending
            }
        }

        fileprivate var startsRun: Bool {
            switch self {
            case .start, .analyze, .revise: true
            case .stop, .explain: false
            }
        }
    }

    /// `withFiles` is false for a question asked with one click, which leaves the draft alone.
    /// `endsWait` is set once the user agreed that the waiting run ends.
    func submitControl(
        _ action: ControlAction, text: String = "", withFiles: Bool = true, endsWait: Bool = false
    ) async throws {
        if action.startsRun, hasWaitingRun, !endsWait {
            return askToReplaceRun {
                try await self.submitControl(action, text: text, withFiles: withFiles, endsWait: true)
            }
        }
        let target = room
        let selection = selectedControlRunId
        let navigation = navigationVersion
        guard self[keyPath: action.pending].insert(target).inserted else { return }
        defer { self[keyPath: action.pending].remove(target) }
        let response: RunSnapshot
        let typed = text.trimmed
        let files = withFiles ? draft.files : []
        let input = Attachment.join(typed, files)
        let nodes = seatChoice.nodes
        var followLatest = true
        switch action {
        case .stop:
            response = try await rpc.controlCancel(room: target)
        case .start:
            guard !typed.isEmpty else { throw UserError(tr("请先写下目标", "Describe the goal first")) }
            response = try await rpc.controlStart(
                // The engine would make a title out of the files as well.
                room: target, goal: input, title: files.isEmpty ? nil : typed.shortened(to: 48), nodes: nodes,
                kind: project == nil ? "idea" : "goal")
            clearSent(\.controlGoal, typed, in: target)
        case .analyze:
            response = try await rpc.analyzeProject(room: target, focus: input.isEmpty ? nil : input, nodes: nodes)
            clearSent(\.controlGoal, typed, in: target)
        case .explain(let stage):
            guard !typed.isEmpty else { throw UserError(tr("请先写下问题", "Write a question first")) }
            asking[target] = PendingQuestion(stage: stage, text: typed)
            let client = rpc
            let request = Task { try await client.explain(room: target, stage: stage, question: input) }
            explainTasks[target] = request
            defer {
                asking[target] = nil
                explainTasks[target] = nil
            }
            do { response = try await request.value } catch is CancellationError { return }
            followLatest = false
        case .revise(let stage):
            guard stage.isRecovery || !typed.isEmpty else { throw UserError(tr("请写下想怎么改", "Describe the change first")) }
            response = try await rpc.reviseStage(room: target, stage: stage, instruction: input)
        }
        updateDraft(in: target) { draft in
            if withFiles, draft.files == files { draft.files = [] }
            // A question asked with one click must not remove what is being written.
            if case .explain(let stage) = action { draft.clear(stage, typed) }
            if case .revise(let stage) = action { draft.clear(stage, typed) }
        }
        guard target == room else { return try await refreshLiveControl(target) }
        if navigation == navigationVersion, selectedControlRunId == selection,
            followLatest || response.runId == controlSnapshot?.runId {
            if followLatest {
                selectedControlRunId = nil
                isNewIdea = false
            }
            // SSE can deliver the terminal snapshot before the start request returns.
            if controlSnapshot?.runId != response.runId || controlSnapshot?.running == true || !response.running {
                controlSnapshot = response
            }
        }
        try await refreshControl(target)
    }

    /// Stops waiting for the answer. The engine finishes a question it has begun, and the answer then appears in the run.
    func cancelExplain() { explainTasks[room]?.cancel() }

    /// Turns the result into a code plan. It runs once the user, or automatic mode if allowed, approves it.
    func draftPlan(from run: RunSnapshot, endsWait: Bool = false) async throws {
        if planWait != nil, !endsWait { return askToReplacePlan { try await self.draftPlan(from: run, endsWait: true) } }
        let room = room
        workspace = .plan
        // Runs work without seats, but the engine drafts and executes plans only with them.
        if snapshot?.enabledMembers.isEmpty != false { try await formTeam() }
        // The user may have moved on while the team was formed.
        guard room == self.room else { return }
        // The engine ties a revision to the run of the old draft, so another run needs a draft of its own.
        if let plan, plan.status == "draft", plan.sourceRunID == run.runId {
            draft.change = run.planIdea
            try await reviseDraft()
        } else {
            draft.goal = run.planIdea
            try await generateDraft(from: run.runId)
        }
    }

    func createFromBlueprint(runId: String, path: String) async throws {
        let source = room
        let navigation = navigationVersion
        guard controlPending.insert(source).inserted else { return }
        defer { controlPending.remove(source) }
        let result = try await rpc.materializeProject(sourceRoom: source, runId: runId, path: path)
        guard navigation == navigationVersion, source == room else { return }
        try await selectRoom(result.room)
        if room == result.room { try await selectControl(result.runId) }
    }
}

extension RoomDraft {
    fileprivate mutating func clear(_ stage: StageTarget, _ sent: String) {
        if stageTexts[stage.draftKey]?.trimmed == sent { stageTexts[stage.draftKey] = nil }
    }
}

extension RunSummary {
    /// A run that waits for quota keeps its phase, but does not work.
    var isActive: Bool { waiting == nil && !["Completed", "Failed"].contains(phase) }

    /// The engine reports UTC. The menus show the local time.
    var menuTitle: String {
        let label = waiting == nil ? title : "\(title) · \(RoomStatus.waiting.label)"
        guard let start = try? Date(startedAt, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) else {
            return label
        }
        let format = Date.FormatStyle(locale: L10n.shared.current.locale).month().day().hour().minute()
        return "\(label) · \(start.formatted(format))"
    }
}

extension RunSnapshot {
    /// The goal and the conclusion come first, so the limit of the engine only cuts the details.
    var planIdea: String {
        let parts = [Attachment.strip(charter.spec.goal), delivery.status.executiveSummary, delivery.status.unifiedMarkdown]
        return parts.filter { !$0.isEmpty }.joined(separator: "\n\n")
            .limited(to: 4000, note: tr("\n（后文已省略）", "\n(The rest is omitted.)"))
    }
}
