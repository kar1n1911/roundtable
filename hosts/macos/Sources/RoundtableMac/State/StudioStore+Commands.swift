import Foundation

/// Writing: every change goes through `execute`, one short command per room at a time.
extension StudioStore {
    /// Drafts take minutes and stops must get through, so neither waits for the others.
    func execute(_ command: StudioCommand) async throws {
        let client = rpc
        try await submit(command.kind) { try await client.command(command) }
    }

    /// `request` returns the room after the change.
    func submit(_ kind: StudioCommand.Kind, _ request: @MainActor () async throws -> RoomSnapshot) async throws {
        let room = room
        try reserve(room, kind)
        defer { release(room, kind) }
        snapshotVersion += 1
        let version = snapshotVersion
        let loaded = try await request()
        guard room == self.room else { return }
        // Something else was read or changed meanwhile, so this answer may already be old.
        if version == snapshotVersion && loaded.room == room { accept(loaded) } else { try? await loadSnapshot() }
    }

    func selectRoom(_ room: String) async throws {
        workspace = .convergence
        guard room != self.room else { return }
        try await open(.switchRoom(room))
    }

    /// Like a new chat: an empty page for the next idea, or the idea that is still being worked on.
    func startNewIdea() async throws {
        let idea = RoomListEntry.ideaRoom
        isArchiveOpen = false
        isPaletteOpen = false
        updateDraft(in: idea) { draft in
            draft.editingPlan = false
            if !draft.controlGoal.isEmpty || !draft.files.isEmpty {
                previousIdea = (draft.controlGoal, draft.files)
                draft.controlGoal = ""
                draft.files = []
            }
        }
        // Entering the room starts a new idea by itself.
        guard room == idea else { return try await selectRoom(idea) }
        workspace = .convergence
        selectedControlRunId = nil
        navigationVersion += 1
        isNewIdea = true
        ideaVisits += 1
        try await refreshControl(idea)
    }

    func openDirectory(_ url: URL, mode: DirectoryMode = .existing) async throws {
        try await open(.openDirectory(path: url.path, mode: mode))
    }

    private func open(_ command: WorkspaceCommand) async throws {
        navigationVersion += 1
        let navigation = navigationVersion
        let loaded = try await rpc.command(.workspace(command))
        guard navigation == navigationVersion else { return }
        workspace = .convergence
        enter(loaded.room)
        // Coming back for an idea means a new one. Only a restart shows the last result again.
        isNewIdea = loaded.room == RoomListEntry.ideaRoom
        accept(loaded)
        try await refresh()
    }

    /// Asks before giving members access to the whole computer.
    func requestPermission(_ permission: WorkspacePermission) {
        guard let snapshot, permission != snapshot.permission else { return }
        let command = StudioCommand.workspace(.setPermission(room: room, permission: permission))
        guard permission == .full else { return perform { try await self.execute(command) } }
        confirmation = ConfirmRequest(
            title: tr("允许完全访问？", "Allow full access?"),
            message: tr(
                "成员的命令行可以读写整台电脑并联网，不再受沙箱限制。后台重启后恢复只读。",
                "Member CLIs can read and write across this computer and access the network without sandbox limits. Restarting the daemon restores read-only access."
            ),
            actionLabel: tr("允许完全访问", "Allow Full Access"), isDestructive: true, place: .settings
        ) { try await self.execute(command) }
    }

    func formTeam() async throws {
        notify(tr("正在检测本机可用的模型…", "Checking local models…"))
        try await execute(.member(.autoFormTeam(room: room)))
        notify(tr("已完成组队，共 \(snapshot?.peers.count ?? 0) 位成员", "Team ready. Members: \(snapshot?.peers.count ?? 0)"))
    }

    // MARK: Files

    /// Folders open as a project, files join the next text. Returns false when there is nothing to use.
    func receive(_ urls: [URL]) -> Bool {
        let files = urls.filter(\.isFileURL)
        if let folder = files.first(where: \.hasDirectoryPath) ?? files.first(where: Self.isFolder) {
            perform { try await self.openDirectory(folder) }
            return true
        }
        guard !files.isEmpty else { return false }
        perform { try self.attach(files) }
        return true
    }

    func attach(_ files: [URL]) throws {
        draft.files = try Attachment.adding(files.map(Attachment.init(reading:)), to: draft.files)
    }

    private static func isFolder(_ url: URL) -> Bool {
        (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
    }

    /// Carries the conclusion of an old report to the composer. The user still reads and sends it.
    func continueFromReport(_ item: StudyHistoryItem) async throws {
        let room = room
        let documents = try await loadReport(round: item.round, phase: item.phases.last ?? "summary")
        guard room == self.room else { return }
        let conclusion = documents.map(\.body).joined(separator: "\n\n")
        let goal = tr(
            "基于这份研究继续。\n\n研究题目：\(item.question)\n\n研究结论：\n\(conclusion)",
            "Continue from this research.\n\nQuestion: \(item.question)\n\nFindings:\n\(conclusion)")
        draft.controlGoal = goal.limited(to: 4000)
        draft.editingPlan = false
        workspace = .convergence
        isArchiveOpen = false
    }

    // MARK: Plan

    /// `source` is the converged run behind the goal.
    func generateDraft(from source: String? = nil) async throws {
        guard let project else { throw UserError(tr("计划需要一个 Git 项目", "Plans require a Git project.")) }
        let room = room
        let goal = draft.goal.trimmed
        guard !goal.isEmpty else { throw UserError(tr("请先写下想改善什么", "Describe what you want to improve.")) }
        let command = PlanCommand.generateDraft(
            room: room, repo: project.path, goal: goal, testRunner: "", sourceRunID: source,
            auto: automation.isEnabled)
        if try await runDraft(command, in: room) { clearSent(\.goal, goal, in: room) }
    }

    func reviseDraft() async throws {
        guard let project else { return }
        let room = room
        let change = draft.change.trimmed
        guard !change.isEmpty else { throw UserError(tr("请写下想怎么改", "Describe your changes.")) }
        let command = PlanCommand.reviseDraft(
            room: room, repo: project.path, change: change, auto: automation.isEnabled)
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
    func runDraft(_ command: PlanCommand, in room: String) async throws -> Bool {
        defer { stoppingDrafts.remove(room) }
        // The user may have moved on to another project by the time the answer arrives.
        func addressed(_ text: String) -> String { room == self.room ? text : "\(roomTitle(room))：\(text)" }
        do {
            try await execute(.plan(command))
        } catch {
            guard stoppingDrafts.contains(room) else { throw UserError(addressed(error.localizedDescription)) }
            notify(addressed(tr("已停止起草", "Drafting stopped")))
            return false
        }
        // With automatic mode the draft may be running by now.
        if room != self.room { notify(addressed(tr("草案已生成", "Draft ready"))) }
        return true
    }

    // MARK: Reservations

    private func reserve(_ room: String, _ kind: StudioCommand.Kind) throws {
        switch kind {
        case .short:
            guard submitting.insert(room).inserted else {
                throw UserError(tr("正在提交，请稍后再试", "Submission in progress. Try again shortly."))
            }
        case .draft:
            guard drafting.insert(room).inserted else {
                throw UserError(tr("正在起草计划，请等待完成或先停止", "Wait for drafting to finish or stop it first."))
            }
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
