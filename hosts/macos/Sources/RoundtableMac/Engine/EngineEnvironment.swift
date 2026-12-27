import Foundation

/// Finds the Rust engine and prepares the environment it runs in.
enum EngineEnvironment {
    static let defaultPort: UInt16 = 4317

    static func preferredPort(_ environment: [String: String] = ProcessInfo.processInfo.environment) -> UInt16 {
        environment["ROUNDTABLE_PORT"].flatMap(UInt16.init) ?? defaultPort
    }

    /// The configured binary, then the one bundled next to this app, then a build in the checkout.
    static func locateBinary(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        executable: URL? = Bundle.main.executableURL,
        currentDirectory: URL = URL(filePath: FileManager.default.currentDirectoryPath)
    ) -> URL? {
        if let configured = environment["ROUNDTABLE_ENGINE_BIN"], isExecutable(URL(filePath: configured)) {
            return URL(filePath: configured)
        }
        let folder = executable?.resolvingSymlinksInPath().deletingLastPathComponent()
        if let sibling = folder?.appending(path: "roundtable"), isExecutable(sibling) { return sibling }
        for start in [currentDirectory, folder].compactMap({ $0 }) {
            for folder in ancestors(of: start) {
                for build in ["target/release/roundtable", "target/debug/roundtable"] {
                    let candidate = folder.appending(path: build)
                    if isExecutable(candidate) { return candidate }
                }
            }
        }
        return nil
    }

    /// The bundled team presets: inside the app, or in the checkout.
    static func templatesFolder() -> URL? {
        let folder = Bundle.main.executableURL?.resolvingSymlinksInPath().deletingLastPathComponent()
        let starts = [URL(filePath: FileManager.default.currentDirectoryPath), folder].compactMap { $0 }
        let checkouts = starts.flatMap(ancestors)
        return ([Bundle.main.resourceURL].compactMap { $0 } + checkouts)
            .map { $0.appending(path: "templates", directoryHint: .isDirectory) }
            .first { FileManager.default.fileExists(atPath: $0.appending(path: "mixed.json").path) }
    }

    /// Apps opened from Finder get a minimal `PATH`, in which the engine could not find
    /// `claude`, `codex` or `git`. This adds the usual install locations that exist.
    static func childEnvironment(
        _ environment: [String: String] = ProcessInfo.processInfo.environment,
        home: URL = FileManager.default.homeDirectoryForCurrentUser
    ) -> [String: String] {
        var paths = (environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin").split(separator: ":").map(String.init)
        let personal = [".local/bin", ".cargo/bin", ".bun/bin", ".volta/bin", ".npm-global/bin", ".deno/bin"]
        let candidates =
            personal.map { home.appending(path: $0) }
            + ["/opt/homebrew/bin", "/usr/local/bin"].map { URL(filePath: $0) }
            + [newestNodeFolder(home: home)].compactMap { $0 }
        for path in candidates.map(\.path) where !paths.contains(path) {
            if FileManager.default.fileExists(atPath: path) { paths.append(path) }
        }
        return environment.merging(["PATH": paths.joined(separator: ":")]) { $1 }
    }

    private static func newestNodeFolder(home: URL) -> URL? {
        let versions = home.appending(path: ".nvm/versions/node")
        let names = (try? FileManager.default.contentsOfDirectory(atPath: versions.path)) ?? []
        let newest = names.max { $0.compare($1, options: .numeric) == .orderedAscending }
        return newest.map { versions.appending(path: $0).appending(path: "bin") }
    }

    private static func ancestors(of url: URL) -> [URL] {
        var folders = [url.standardizedFileURL]
        while let last = folders.last, last.path != "/" { folders.append(last.deletingLastPathComponent()) }
        return folders
    }

    private static func isExecutable(_ url: URL) -> Bool {
        var isFolder: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.path, isDirectory: &isFolder)
            && !isFolder.boolValue && FileManager.default.isExecutableFile(atPath: url.path)
    }
}
