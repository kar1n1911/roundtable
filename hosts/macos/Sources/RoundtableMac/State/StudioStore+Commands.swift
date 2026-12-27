import Foundation

/// Writing: every change goes through `execute`, one short command per room at a time.
extension StudioStore {
    /// Drafts take minutes and stops must get through, so neither waits for the others.
    func execute(_ command: StudioCommand) async throws {
        let room = room
        try reserve(room, command.kind)
        defer { release(room, command.kind) }
        snapshotVersion += 1
        let version = snapshotVersion
        let loaded = try await rpc.command(command)
        guard room == self.room else { return }
        // Something else was read or changed meanwhile, so this answer may already be old.
        if version == snapshotVersion { accept(loaded) } else { try? await loadSnapshot() }
    }

    func selectRoom(_ room: String) async throws {
        guard room != self.room else { return }
        try await open(.switchRoom(room))
    }

    func openDirectory(_ url: URL, mode: DirectoryMode = .existing) async throws {
        try await open(.openDirectory(path: url.path, mode: mode))
    }

    private func open(_ command: WorkspaceCommand) async throws {
        navigationVersion += 1
        let navigation = navigationVersion
        let loaded = try await rpc.command(.workspace(command))
        guard navigation == navigationVersion else { return }
        enter(loaded.room)
        accept(loaded)
        try await refresh()
    }

    /// Asks before giving members access to the whole computer.
    func requestPermission(_ permission: WorkspacePermission) {
        guard let snapshot, permission != snapshot.permission else { return }
        let command = StudioCommand.workspace(.setPermission(room: room, permission: permission))
        guard permission == .full else { return perform { try await self.execute(command) } }
        confirmation = ConfirmRequest(
            title: "允许完全访问？",
            message: "成员的命令行可以读写整台电脑并联网，不再受沙箱限制。后台重启后恢复只读。",
            actionLabel: "允许完全访问", isDestructive: true
        ) { try await self.execute(command) }
    }

    func formTeam() async throws {
        notify("正在检测本机可用的模型…")
        try await execute(.member(.autoFormTeam(room: room)))
        notify("已完成组队，共 \(snapshot?.peers.count ?? 0) 位成员")
    }

    // MARK: Research

    /// Files and earlier reports leave this Mac, so the recipients are named first.
    func startStudy() throws {
        guard let snapshot else { return }
        let start = try draft.startCommand(in: snapshot)
        let send: @MainActor () async throws -> Void = {
            try await self.execute(.research(.start(start)))
            self.clearSent(\.question, start.question, in: start.room)
            self.updateDraft(in: start.room) {
                $0.materials = []
                $0.continuation = nil
                $0.setup = StudySetup()
            }
        }
        guard start.continuation != nil || !start.materials.isEmpty else { return perform(send) }
        let sent = [
            start.continuation.map { "\(Labels.source($0)) 的原题和公开稿" },
            start.materials.isEmpty ? nil : "\(start.materials.count) 份材料的提取文字",
        ].compactMap { $0 }.joined(separator: "，以及")
        let receivers = start.participants.isEmpty ? "圆桌自动选出的成员" : start.participants.joined(separator: "、")
        confirmation = ConfirmRequest(
            title: "发起研究？", message: "将把\(sent)发送给\(receivers)，可能按预算节选。", actionLabel: "发起研究",
            action: send)
    }

    func addMaterials(_ files: [URL]) async throws {
        guard !files.isEmpty else { return }
        let room = room
        let extracted = try await rpc.extractMaterials(files)
        var failure: (any Error)?
        updateDraft(in: room) { draft in
            do {
                try MaterialReader.check(adding: extracted, to: draft.materials)
                draft.materials += extracted
            } catch { failure = error }
        }
        if let failure { throw failure }
    }

    func continueStudy(round: String, phase: String, kind: ContinuationKind) {
        draft.continuation = ContinuationSource(round: round, phase: phase, kind: kind)
        workspace = .research
    }

    /// Fills in the idea, or a change request while a draft waits. The user still sends it.
    func planFromReport(_ item: StudyHistoryItem) async throws {
        let room = room
        let documents = try await loadReport(round: item.round, phase: item.phases.last ?? "summary")
        guard room == self.room else { return }
        let conclusion = documents.map(\.body).joined(separator: "\n\n")
        let goal = "根据研究结论制定计划。\n\n研究题目：\(item.question)\n\n研究结论：\n\(conclusion)"
        let isRevision = plan?.status == "draft"
        // The engine refuses longer ideas and counts Unicode scalars.
        let text = String(String.UnicodeScalarView(goal.unicodeScalars.prefix(4000)))
        if isRevision { draft.change = text } else { draft.goal = text }
        workspace = .plan
    }

    // MARK: Plan

    func generateDraft() async throws {
        guard let project else { throw UserError("计划需要一个 Git 项目") }
        let room = room
        let goal = draft.goal.trimmed
        guard !goal.isEmpty else { throw UserError("请先写下想改善什么") }
        let command = PlanCommand.generateDraft(
            room: room, repo: project.path, goal: goal, testRunner: draft.testRunner)
        if try await runDraft(command, in: room) { clearSent(\.goal, goal, in: room) }
    }

    func reviseDraft() async throws {
        guard let project else { return }
        let room = room
        let change = draft.change.trimmed
        guard !change.isEmpty else { throw UserError("请写下想怎么改") }
        let command = PlanCommand.reviseDraft(room: room, repo: project.path, change: change)
        if try await runDraft(command, in: room) { clearSent(\.change, change, in: room) }
    }

    func stopDraft() async throws {
        let room = room
        if drafting.contains(room) { stoppingDrafts.insert(room) }
        do {
            try await execute(.plan(.stop(room: room)))
        } catch {
            stoppingDrafts.remove(room)
            throw error
        }
    }

    /// Returns true when a draft was produced and false when the user stopped it.
    private func runDraft(_ command: PlanCommand, in room: String) async throws -> Bool {
        defer { stoppingDrafts.remove(room) }
        // The user may have moved on to another project by the time the answer arrives.
        func addressed(_ text: String) -> String { room == self.room ? text : "\(roomTitle(room))：\(text)" }
        do {
            try await execute(.plan(command))
        } catch {
            guard stoppingDrafts.contains(room) else { throw UserError(addressed(error.localizedDescription)) }
            notify(addressed("已停止起草"))
            return false
        }
        if room != self.room { notify(addressed("草案已生成，等你批准")) }
        return true
    }

    // MARK: Reservations

    private func reserve(_ room: String, _ kind: StudioCommand.Kind) throws {
        switch kind {
        case .short:
            guard submitting.insert(room).inserted else { throw UserError("正在提交，请稍后再试") }
        case .draft:
            guard drafting.insert(room).inserted else { throw UserError("正在起草计划，请等待完成或先停止") }
        case .stop: break
        }
    }

    private func release(_ room: String, _ kind: StudioCommand.Kind) {
        switch kind {
        case .short: submitting.remove(room)
        case .draft: drafting.remove(room)
        case .stop: break
        }
    }
}
