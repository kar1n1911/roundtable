import Foundation

/// One function per method in `crates/rt-server/src/rpc.rs`.
extension RpcClient {
    private typealias Params = [String: JSONValue]
    private struct Items<Item: Decodable>: Decodable { var items: [Item] }
    private struct Documents: Decodable { var documents: [PublishedDocument] }
    private struct Providers: Decodable { var providers: [ProviderInfo] }
    private struct Targets: Decodable { var targets: [McpTarget] }
    private struct Materials: Decodable { var materials: [StudyMaterial] }
    private struct Presets: Decodable { var presets: [TeamFile] }

    func command(_ command: StudioCommand) async throws -> RoomSnapshot {
        let timeout = command.kind == .draft ? Self.draftTimeout : Self.defaultTimeout
        return try await call("studio.command", command, timeout: timeout)
    }

    func rooms() async throws -> RoomList {
        try await call("studio.rooms", Params())
    }

    func history(room: String) async throws -> [StudyHistoryItem] {
        let result: Items<StudyHistoryItem> = try await call("studio.history", ["room": room])
        return result.items
    }

    func report(room: String, round: String, phase: String) async throws -> [PublishedDocument] {
        let params = ["room": room, "round": round, "phase": phase]
        let result: Documents = try await call("studio.report", params)
        return result.documents
    }

    func providers() async throws -> [ProviderInfo] {
        let result: Providers = try await call("providers.list", Params())
        return result.providers
    }

    func models(provider: String, port: Int?) async throws -> ModelCatalog {
        var params: Params = ["provider": .string(provider)]
        if let port { params["port"] = .integer(port) }
        return try await call("providers.models", params)
    }

    func workflows(room: String) async throws -> [WorkflowTemplate] {
        let result: Items<WorkflowTemplate> = try await call("workflows.list", ["room": room])
        return result.items
    }

    func saveWorkflow(_ workflow: WorkflowTemplate, room: String) async throws -> [WorkflowTemplate] {
        let params: Params = ["room": .string(room), "workflow": try .encoding(workflow)]
        let result: Items<WorkflowTemplate> = try await call("workflows.save", params)
        return result.items
    }

    func deleteWorkflow(id: String, room: String) async throws -> [WorkflowTemplate] {
        let result: Items<WorkflowTemplate> = try await call("workflows.delete", ["room": room, "id": id])
        return result.items
    }

    func planDiff(room: String) async throws -> PlanDiff {
        try await call("plan.diff", ["room": room])
    }

    /// `engine` is the binary other tools should start, so that they do not get this app's path.
    func mcpTargets(engine: URL?) async throws -> [McpTarget] {
        let result: Targets = try await call("mcp.targets", mcpParams(engine))
        return result.targets
    }

    func installMcp(target: String, engine: URL?) async throws -> [McpTarget] {
        var params = mcpParams(engine)
        params["target"] = .string(target)
        let result: Targets = try await call("mcp.install", params)
        return result.targets
    }

    private func mcpParams(_ engine: URL?) -> Params {
        engine.map { ["binaryPath": .string($0.path)] } ?? [:]
    }

    /// Reads attachments in the engine, or in this app when the engine is too old to do it.
    func extractMaterials(_ files: [URL]) async throws -> [StudyMaterial] {
        do {
            let result: Materials = try await call("materials.extract", ["paths": files.map(\.path)])
            return result.materials
        } catch let error as ServerError where error.isUnknownMethod {
            return try files.map(MaterialReader.read)
        }
    }

    /// Lists the team presets, reading the bundled files when the engine is too old to do it.
    func presets() async throws -> [TeamFile] {
        do {
            let result: Presets = try await call("templates.presets", Params())
            return result.presets
        } catch let error as ServerError where error.isUnknownMethod {
            return PresetFiles.load()
        }
    }
}

extension RpcClient {
    private struct Runs: Decodable { let runs: [RunSummary] }

    func controlRuns(room: String) async throws -> [RunSummary] {
        let response: Runs = try await call("control.runs", ["room": room])
        return response.runs
    }

    func controlSnapshot(room: String, runId: String? = nil) async throws -> RunSnapshot {
        var params: Params = ["room": .string(room)]
        if let runId { params["runId"] = .string(runId) }
        return try await call("control.snapshot", params)
    }

    func controlStart(room: String, goal: String, title: String? = nil, nodes: [String]? = nil, kind: String? = nil) async throws -> RunSnapshot {
        var params: Params = ["room": .string(room), "goal": .string(goal)]
        if let title { params["title"] = .string(title) }
        if let nodes { params["nodes"] = .array(nodes.map(JSONValue.string)) }
        if let kind { params["kind"] = .string(kind) }
        return try await call("control.start", params)
    }

    func controlCancel(room: String) async throws -> RunSnapshot {
        try await call("control.cancel", ["room": room])
    }
}

extension RpcClient {
    private struct StatusList: Decodable { let providers: [ProviderStatus] }
    private struct UpdatedProvider: Decodable { let provider: ProviderStatus }

    func providerStatuses(force: Bool = false) async throws -> [ProviderStatus] {
        let result: StatusList = try await call("providers.status", ["force": force], timeout: 10)
        return result.providers
    }

    func removeProvider(id: String) async throws -> [ProviderStatus] {
        let result: StatusList = try await call("providers.remove", ["id": id], timeout: 10)
        return result.providers
    }

    func configureProvider(_ params: ConfigureProviderParams) async throws -> ProviderStatus {
        let result: UpdatedProvider = try await call("providers.configure", params, timeout: 10)
        return result.provider
    }

    func testProvider(id: String, model: String?) async throws -> ProviderTestResult {
        var params: Params = ["id": .string(id)]
        if let model { params["model"] = .string(model) }
        return try await call("providers.test", params, timeout: 32)
    }
}

/// Resting accounts and the work that waits for them. Only the user decides here, so MCP has none of it.
extension RpcClient {
    func quotaStatus() async throws -> QuotaStatus {
        try await call("quota.status", Params())
    }

    func setAutoResumeQuota(_ isEnabled: Bool) async throws -> QuotaStatus {
        try await call("quota.set_auto_resume", ["enabled": isEnabled])
    }

    func resumeQuota(room: String, waitID: String) async throws -> RoomSnapshot {
        try await call("quota.resume", ["room": room, "waitId": waitID])
    }

    func stopQuota(room: String, waitID: String) async throws -> RoomSnapshot {
        try await call("quota.stop", ["room": room, "waitId": waitID])
    }

    func replaceQuota(room: String, waitID: String, member: String) async throws -> RoomSnapshot {
        try await call("quota.replace", ["room": room, "waitId": waitID, "member": member])
    }
}

extension RpcClient {
    func projectBrief(room: String) async throws -> ProjectBrief {
        try await call("control.project_brief", ["room": room])
    }

    func analyzeProject(room: String, focus: String?, nodes: [String]? = nil) async throws -> RunSnapshot {
        var params: Params = ["room": .string(room)]
        if let focus { params["focus"] = .string(focus) }
        if let nodes { params["nodes"] = .array(nodes.map(JSONValue.string)) }
        return try await call("control.analyze_project", params)
    }

    func explain(room: String, stage: StageTarget, question: String) async throws -> RunSnapshot {
        try await call("control.explain", stage.params(room: room, "question", question), timeout: 200)
    }

    /// Without `nodes`, the engine keeps the models of the run that is changed.
    func reviseStage(room: String, stage: StageTarget, instruction: String, nodes: [String]? = nil) async throws -> RunSnapshot {
        var params = stage.params(room: room, "instruction", instruction).mapValues(JSONValue.string)
        if let nodes { params["nodes"] = .array(nodes.map(JSONValue.string)) }
        return try await call("control.revise_stage", params)
    }

    func materializeProject(sourceRoom: String, runId: String, path: String) async throws -> MaterializedProject {
        try await call("control.materialize_project", ["sourceRoom": sourceRoom, "runId": runId, "path": path])
    }
}
