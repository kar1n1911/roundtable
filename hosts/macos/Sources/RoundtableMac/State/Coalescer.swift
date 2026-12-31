/// Runs one job per key at a time. Calls that arrive meanwhile lead to a single further run.
/// A long run reports changes faster than they can be read.
@MainActor
final class Coalescer {
    private var running: Set<String> = []
    private var stale: Set<String> = []

    var isIdle: Bool { running.isEmpty }

    func run(_ key: String, _ job: @escaping @MainActor () async -> Void) {
        guard running.insert(key).inserted else {
            stale.insert(key)
            return
        }
        Task {
            repeat {
                stale.remove(key)
                await job()
            } while stale.contains(key)
            running.remove(key)
        }
    }
}
