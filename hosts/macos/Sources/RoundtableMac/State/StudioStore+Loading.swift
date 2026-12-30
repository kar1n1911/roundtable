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
            rooms = list.rooms
            enter(list.current)
        }
        try await refresh()
    }

    func refresh() async throws {
        guard !room.isEmpty else { return try await loadAll() }
        let room = room
        async let rooms = rpc.rooms()
        async let workflows = rpc.workflows(room: room)
        async let providers = rpc.providers()
        try await loadSnapshot()
        try? await refreshControl(room)
        self.rooms = try await rooms.rooms
        let loadedWorkflows = try await workflows
        if room == self.room { self.workflows = loadedWorkflows }
        self.providers = try await providers
        if workspace == .history { try await loadHistory() }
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
        if room == self.room { history = items }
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
        snapshot = loaded
        setStatus(RoomStatus(loaded), of: loaded.room)
        if let study = StudyView(loaded), study.isActive, firstSeen[study.round] == nil {
            firstSeen[study.round] = .now
        }
    }

    /// Shows another room. Input of the previous one is kept in its draft.
    func enter(_ room: String) {
        guard room != self.room else { return }
        self.room = room
        snapshotVersion += 1
        controlRuns = []
        selectedControlRunId = nil
        controlSnapshot = nil
        snapshot = nil
        history = []
        workflows = []
        openedRound = nil
    }

    private func roomChanged(_ changed: String) {
        if changed == room {
            refreshInBackground()
        } else {
            Task { await loadStatus(of: changed) }
        }
    }

    private func refreshInBackground() {
        let current = room
        if !current.isEmpty { Task { try? await refreshControl(current) } }
        // A short command returns a newer snapshot itself.
        guard !room.isEmpty, !submitting.contains(room) else { return }
        Task {
            // A lost connection shows up in the event stream, which also reconnects.
            try? await loadSnapshot()
        }
    }

    private func markOffline() {
        supervisor.markUnreachable()
        snapshot?.online = false
    }

    private func loadOtherStatuses() async {
        for entry in rooms where entry.room != room { await loadStatus(of: entry.room) }
    }

    private func loadStatus(of room: String) async {
        try? await refreshControl(room)
        // Only the state matters here, so skip the whole timeline.
        let command = StudioCommand.discussion(.read(room: room, after: Int(Int32.max)))
        guard let loaded = try? await rpc.command(command) else { return }
        setStatus(RoomStatus(loaded), of: room)
        if !rooms.contains(where: { $0.room == room }), let list = try? await rpc.rooms() { rooms = list.rooms }
    }

    private func setStatus(_ status: RoomStatus?, of room: String) {
        let previous = statuses[room]
        statuses[room] = status
        guard let previous, previous.isWorking, status != previous else { return }
        let title = roomTitle(room)
        switch (previous, status) {
        case (_, .awaitsApproval): notifier.notify(title: title, body: tr("计划已起草，等你批准", "Plan ready for approval"))
        case (_, .awaitsMerge):
            notifier.notify(title: title, body: tr("计划已交付，可以合入", "Plan delivered and ready to merge"))
        case (_, .blocked):
            notifier.notify(title: title, body: tr("计划受阻，需要你决定", "Plan blocked. Your decision is needed."))
        case (.studying, _):
            notifier.notify(title: title, body: tr("研究已结束，可以查看报告", "Research complete. Read the report."))
        default: break
        }
    }
}
