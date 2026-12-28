import Foundation
import Observation

/// Connects to a running Roundtable engine, or starts the bundled one and stops it on quit.
@MainActor
@Observable
final class DaemonSupervisor {
    enum Status: Equatable {
        case stopped, starting, online
        case failed(String)
    }

    private(set) var status = Status.stopped
    private(set) var port: UInt16
    private(set) var version = ""
    let binary: URL?

    @ObservationIgnored private var process: EngineProcess?
    @ObservationIgnored private var starting: Task<Void, any Error>?

    private static let startTimeout: Duration = .seconds(20)

    init(port: UInt16 = EngineEnvironment.preferredPort(), binary: URL? = EngineEnvironment.locateBinary()) {
        self.port = port
        self.binary = binary
    }

    /// True when this app started the engine and therefore stops it on quit.
    var ownsEngine: Bool { process?.isRunning == true }

    /// Returns once the engine answers. Callers that arrive meanwhile share one attempt.
    func ensureRunning() async throws {
        if let starting { return try await starting.value }
        let attempt = Task { try await self.connectOrStart() }
        starting = attempt
        defer { starting = nil }
        do {
            try await attempt.value
            status = .online
        } catch {
            status = .failed(error.localizedDescription)
            throw error
        }
    }

    func markUnreachable() {
        if status == .online { status = .starting }
    }

    /// Stops only the engine this app started.
    func stop() {
        process?.terminate()
        process = nil
        status = .stopped
    }

    private func connectOrStart() async throws {
        if await isHealthy() { return }
        status = .starting
        if let process, process.isRunning { return try await waitUntilHealthy(process) }
        guard let binary else {
            throw UserError(
                tr(
                    "没有找到圆桌引擎。请先构建 roundtable，或用 ROUNDTABLE_ENGINE_BIN 指定位置",
                    "Engine missing. Build roundtable or set ROUNDTABLE_ENGINE_BIN."))
        }
        if !LoopbackPort.isFree(port) {
            // Another program answers there, so the engine gets its own port.
            guard let free = LoopbackPort.pickFree() else {
                throw UserError(tr("没有可用的本机端口", "No local ports available."))
            }
            port = free
        }
        let deadline = ContinuousClock.now + Self.startTimeout
        while true {
            let started = try EngineProcess(binary: binary, port: port)
            process = started
            do {
                return try await waitUntilHealthy(started)
            } catch  where started.isRefusedByLease && ContinuousClock.now < deadline {
                try await Task.sleep(for: .milliseconds(500))
            }
        }
    }

    private func waitUntilHealthy(_ process: EngineProcess) async throws {
        let deadline = ContinuousClock.now + Self.startTimeout
        while ContinuousClock.now < deadline {
            if await isHealthy() { return }
            guard process.isRunning else {
                if process.isRefusedByLease {
                    throw UserError(
                        tr("另一个圆桌引擎正在使用同一份数据，请先退出它", "Another engine is using this data directory. Quit it first."))
                }
                let reason = process.lastError
                throw UserError(
                    reason.isEmpty
                        ? tr("圆桌引擎启动后立即退出", "The engine exited immediately.")
                        : tr("圆桌引擎未能启动：\(reason)", "Engine startup failed: \(reason)"))
            }
            try await Task.sleep(for: .milliseconds(150))
        }
        throw UserError(tr("圆桌引擎启动超时", "Engine startup timed out."))
    }

    private func isHealthy() async -> Bool {
        guard let health = await HttpTransport(port: port).health() else { return false }
        version = health.version ?? ""
        return true
    }
}
