import AppKit

/// Reading: the event stream, rooms, snapshots and reports.
extension StudioStore {
    /// Safety net for changes the event stream does not carry, such as those of `roundtable mcp`.
    private static let pollInterval: Duration = .seconds(15)
    private static let longestRetryDelay = 30.0

    /// Keeps the engine running and follows its events for as long as the app runs.
    func followEngine() async {
        var delay = 1.0
        while !Task.isCancelled {
            do {
                try await supervisor.ensureRunning()
                do { try await loadAll() } catch { report(error) }
                try await EventStream.listen(port: supervisor.port) {
                    delay = 1
                    // Catches up on changes made before the stream was open.
                    refreshInBackground()
                } onUpdate: { room in
                    roomChanged(room)
                }
            } catch {
                // The status shows why; the first failure is also explained in the empty window.
            }
            markOffline()
            try? await Task.sleep(for: .seconds(delay))
            delay = min(Self.longestRetryDelay, delay * 2)
        }
    }

    func pollInBackground() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: Self.pollInterval)
            if supervisor.status == .online { refreshInBackground() }
        }
    }

    func loadAll() async throws {
        Task { await refreshProviderStatuses() }
        if room.isEmpty {
            let navigation = navigationVersion
            let list = try await rpc.rooms()
            guard navigation == navigationVersion else { return }
            update(\.rooms, list.rooms)
            enter(list.current)
        }
        try await refresh()
    }

    func refresh() async throws {
        guard !room.isEmpty else { return try await loadAll() }
        let room = room
        let navigation = navigationVersion
        async let rooms = rpc.rooms()
        async let providers: Void = loadProviderList()
        try await loadSnapshot()
        guard room == self.room, navigation == navigationVersion else { return }
        try? await refreshControl(room)
        guard room == self.room, navigation == navigationVersion else { return }
        try? await loadHistory()
        let list = try await rooms.rooms
        try await providers
        guard room == self.room, navigation == navigationVersion else { return }
        update(\.rooms, list)
        await loadOtherStatuses()
    }

    func loadSnapshot() async throws {
        snapshotVersion += 1
        let version = snapshotVersion
        let room = room
        let loaded = try await rpc.command(.discussion(.read(room: room, after: 0)))
        if version == snapshotVersion && room == self.room { accept(loaded) }
    }

    func loadHistory() async throws {
        let room = room
        let items = try await rpc.history(room: room)
        if room == self.room { update(\.history, items) }
    }

    func loadReport(round: String, phase: String) async throws -> [PublishedDocument] {
        let key = "\(room)/\(round)/\(phase)"
        if let cached = reports[key] { return cached }
        let documents = try await rpc.report(room: room, round: round, phase: phase)
        reports[key] = documents
        return documents
    }

    /// All published stages of a round as one Markdown file.
    func markdown(of item: StudyHistoryItem) async throws -> String {
        var sections = ["# \(item.question.isEmpty ? "Roundtable" : item.question)"]
        for phase in item.phases {
            sections.append("## \(Labels.phase(phase))")
            for document in try await loadReport(round: item.round, phase: phase) {
                sections.append("### \(document.label) · \(document.who)\n\n\(document.body)")
            }
        }
        return sections.joined(separator: "\n\n") + "\n"
    }

    func accept(_ loaded: RoomSnapshot) {
        snapshotVersion += 1
        update(\.snapshot, loaded)
        setStatus(RoomStatus(loaded), of: loaded.room)
        if let study = StudyView(loaded), loaded.isStudying, firstSeen[study.round] == nil {
            firstSeen[study.round] = .now
        }
    }

    /// Shows another room. Input of the previous one is kept in its draft.
    func enter(_ room: String) {
        guard room != self.room else { return }
        confirmation = nil
        self.room = room
        controlVersions[room, default: 0] += 1
        snapshotVersion += 1
        controlRuns = []
        selectedControlRunId = nil
        isNewIdea = false
        projectBrief = nil
        controlSnapshot = nil
        snapshot = nil
        history = []
        openedRound = nil
    }

    private func roomChanged(_ changed: String) {
        if changed == room {
            refreshInBackground()
        } else {
            background.run("status/\(changed)") { [self] in await loadStatus(of: changed) }
        }
    }

    func refreshInBackground() {
        let current = room
        guard !current.isEmpty else { return }
        // A lost connection shows up in the event stream, which also reconnects.
        background.run("control/\(current)") { [self] in
            if current == room { try? await refreshControl(current) }
        }
        background.run("snapshot/\(current)") { [self] in
            // A short command returns a newer snapshot itself.
            if current == room, !submitting.contains(current) { try? await loadSnapshot() }
        }
    }

    private func markOffline() {
        supervisor.markUnreachable()
        if isOnline { snapshot?.online = false }
    }

    private func loadOtherStatuses() async {
        await withTaskGroup(of: Void.self) { group in
            for other in rooms.map(\.room) where other != room {
                group.addTask { await self.loadStatus(of: other) }
            }
        }
    }

    private func loadStatus(of room: String) async {
        if room == self.room { try? await refreshControl(room) } else { try? await refreshLiveControl(room) }
        // Only the state matters here, so skip the whole timeline.
        let command = StudioCommand.discussion(.read(room: room, after: Int(Int32.max)))
        guard let loaded = try? await rpc.command(command) else { return }
        guard room != self.room else { return }
        setStatus(RoomStatus(loaded), of: room)
        if !rooms.contains(where: { $0.room == room }), let list = try? await rpc.rooms() {
            update(\.rooms, list.rooms)
        }
    }

    private func setStatus(_ status: RoomStatus?, of room: String) {
        let previous = statuses[room]
        update(\.statuses[room], status)
        guard let previous, previous.isWorking || previous == .waiting, status != previous else { return }
        let title = roomTitle(room)
        switch (previous, status) {
        case (_, .awaitsApproval): notifier.notify(title: title, body: tr("计划已起草，等你批准", "Plan ready for approval"))
        case (_, .awaitsMerge):
            notifier.notify(title: title, body: tr("计划已交付，可以合入", "Plan delivered and ready to merge"))
        case (_, .waiting), (.waiting, nil): break
        case (.studying, .blocked), (.waiting, .blocked):
            notifier.notify(title: title, body: tr("额度不足，需要你决定如何继续", "Out of quota. Your decision is needed."))
        case (_, .blocked):
            notifier.notify(title: title, body: tr("计划受阻，需要你决定", "Plan blocked. Your decision is needed."))
        case (.studying, _):
            notifier.notify(title: title, body: tr("研究已结束，可以查看报告", "Research complete. Read the report."))
        default: break
        }
    }
}
