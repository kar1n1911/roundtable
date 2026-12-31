import Foundation
import os

/// A daemon started by this app. It keeps the end of the daemon's error output for messages.
@MainActor
final class EngineProcess {
    private let process = Process()
    private let errorOutput = Pipe()
    private let errorTail = OSAllocatedUnfairLock(initialState: "")

    var isRunning: Bool { process.isRunning }
    var lastError: String { errorTail.withLock { $0.trimmed } }
    /// The engine keeps its claim on the data for six seconds after it ended, so a quick restart is refused.
    var isRefusedByLease: Bool { !isRunning && lastError.contains("后台已运行") }

    init(binary: URL, port: UInt16) throws {
        process.executableURL = binary
        process.arguments = ["serve", "--port", String(port)]
        process.environment = EngineEnvironment.childEnvironment()
        process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = FileHandle.nullDevice
        process.standardError = errorOutput
        errorOutput.fileHandleForReading.readabilityHandler = { [errorTail] handle in
            let data = handle.availableData
            if data.isEmpty {
                handle.readabilityHandler = nil
                return
            }
            errorTail.withLock { $0 = String(($0 + String(decoding: data, as: UTF8.self)).suffix(2000)) }
        }
        try process.run()
    }

    func terminate() {
        errorOutput.fileHandleForReading.readabilityHandler = nil
        if process.isRunning { process.terminate() }
    }

    deinit { errorOutput.fileHandleForReading.readabilityHandler = nil }
}
