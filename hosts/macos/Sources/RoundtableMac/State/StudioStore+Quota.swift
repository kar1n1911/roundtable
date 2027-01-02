import Foundation

/// Work that waits for quota: continuing, stopping and handing it over, and the setting for all projects.
extension StudioStore {
    var planWait: QuotaWait? { isDrafting ? nil : snapshot?.wait(for: plan) }
    var studyWait: QuotaWait? { study.flatMap { snapshot?.wait(for: $0) } }
    /// A new run ends the one that waits.
    var hasWaitingRun: Bool { controlSnapshot?.waiting != nil || controlRuns.contains { $0.waiting != nil } }

    func resume(_ wait: QuotaWait) async throws {
        try await change(wait) { try await $0.resumeQuota(room: wait.room, waitID: wait.id) }
    }

    func stopWaiting(_ wait: QuotaWait) async throws {
        try await change(wait) { try await $0.stopQuota(room: wait.room, waitID: wait.id) }
    }

    /// The engine checks that the member is independent and goes on at once.
    func requestReplacement(_ wait: QuotaWait, by member: String) {
        confirmation = ConfirmRequest(
            title: tr("换成员并继续？", "Replace and resume?"), message: wait.replaceText(member),
            actionLabel: tr("换成员并继续", "Replace and Resume"), place: wait.kind == .study ? .archive : .main
        ) {
            try await self.change(wait) { try await $0.replaceQuota(room: wait.room, waitID: wait.id, member: member) }
        }
    }

    func requestCancelRun() {
        confirmation = ConfirmRequest(
            title: tr("取消这次运行？", "Cancel this run?"),
            message: tr("已完成的步骤仍可查看，但不会再继续。", "Finished steps stay readable, but the run cannot be resumed."),
            actionLabel: tr("取消运行", "Cancel Run"), isDestructive: true
        ) { try await self.submitControl(.stop) }
    }

    private func change(_ wait: QuotaWait, _ request: @MainActor (RpcClient) async throws -> RoomSnapshot) async throws {
        guard wait.room == room else { return }
        let client = rpc
        do { try await submit(.short) { try await request(client) } } catch {
            // A refusal changes the wait as well.
            try? await loadSnapshot()
            if wait.kind == .converge { try? await refreshControl(wait.room) }
            throw error
        }
        // A run is read apart from its room.
        if wait.kind == .converge { try? await refreshControl(wait.room) }
    }

    /// Engines from before the cooldowns do not know the method, and the settings work without it.
    func loadQuotaStatus() async {
        let status = try? await rpc.quotaStatus()
        update(\.restingAccounts, status?.accounts ?? [])
    }

    func setAutoResume(_ isEnabled: Bool) async throws {
        update(\.restingAccounts, try await rpc.setAutoResumeQuota(isEnabled).accounts)
        try await loadSnapshot()
    }

    // MARK: Members

    struct Replacement: Identifiable, Equatable {
        var id: String
        var label: String
    }

    /// Who can take over. Whether somebody is independent enough is up to the engine.
    func replacements(for wait: QuotaWait) -> [Replacement] {
        let taken = Set([wait.who] + participants(of: wait))
        let members: [Replacement]
        if wait.kind == .converge, seatChoice.pinned.isEmpty {
            // Without seats of its own, a room converges with the connected providers.
            members = seatChoice.usable.map { Replacement(id: $0.id, label: $0.label) }
        } else {
            members = (snapshot?.enabledMembers ?? []).map { member in
                let isResting = member.health == "cooldown"
                return Replacement(
                    id: member.who,
                    label: isResting ? tr("\(member.who)（冷却中）", "\(member.who) (cooling down)") : member.who)
            }
        }
        return members.filter { !taken.contains($0.id) }
    }

    /// Those who take part already would be refused, so they are not offered.
    private func participants(of wait: QuotaWait) -> [String] {
        switch wait.kind {
        case .converge: controlSnapshot?.nodes.map(\.id) ?? []
        case .study: wait.stage == "summary" ? [] : study?.seats.map(\.who) ?? []
        case .draft, .plan: []
        }
    }

    // MARK: Starting something new

    /// Starting something new ends the work that waits, so the user is asked first.
    func askToReplaceRun(_ start: @escaping @MainActor () async throws -> Void) {
        askToReplace(
            tr(
                "有一次收敛正在等待额度。开始新的运行会取消它，已完成的部分不再继续。",
                "A convergence run is waiting for quota. Starting a new one cancels it, and it cannot be resumed."), start)
    }

    func askToReplacePlan(_ start: @escaping @MainActor () async throws -> Void) {
        askToReplace(
            tr(
                "当前代码计划正在等待额度。起草新计划会取消它，未完成的部分不再继续。",
                "The current code plan is waiting for quota. Drafting a new one cancels it, and it cannot be resumed."), start)
    }

    private func askToReplace(_ message: String, _ start: @escaping @MainActor () async throws -> Void) {
        confirmation = ConfirmRequest(
            title: tr("取消等待中的工作？", "Cancel the waiting work?"), message: message,
            actionLabel: tr("取消等待并开始", "Cancel It and Start"), isDestructive: true, action: start)
    }
}
