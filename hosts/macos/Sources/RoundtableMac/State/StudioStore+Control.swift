import Foundation

extension StudioStore {
    var controlRunning: Bool { liveControls[room] != nil || controlSnapshot?.running == true }

    func refreshControl(_ target: String) async throws {
        controlVersions[target, default: 0] += 1
        let version = controlVersions[target]
        let selected = target == room ? selectedControlRunId : nil
        let latest = try await rpc.controlSnapshot(room: target)
        guard version == controlVersions[target] else { return }
        liveControls[target] = latest.running ? latest.charter.spec.title : nil
        guard target == room, selected == selectedControlRunId else { return }
        let shown: RunSnapshot
        if let selected, selected != latest.runId {
            shown = try await rpc.controlSnapshot(room: target, runId: selected)
        } else {
            shown = latest
        }
        let list = try await rpc.controlRuns(room: target)
        guard target == room, version == controlVersions[target], selected == selectedControlRunId else { return }
        controlRuns = list
        controlSnapshot = shown
    }

    func selectControl(_ id: String?) async throws {
        selectedControlRunId = id
        try await refreshControl(room)
    }

    func changeControl() async throws {
        let target = room
        guard controlPending.insert(target).inserted else { return }
        defer { controlPending.remove(target) }
        let response: RunSnapshot
        if controlRunning {
            response = try await rpc.controlCancel(room: target)
        } else {
            let goal = draft.controlGoal.trimmed
            guard !goal.isEmpty else { return }
            response = try await rpc.controlStart(room: target, goal: goal)
            clearSent(\.controlGoal, goal, in: target)
        }
        if target == room {
            selectedControlRunId = nil
            controlSnapshot = response
        }
        try await refreshControl(target)
    }
}
