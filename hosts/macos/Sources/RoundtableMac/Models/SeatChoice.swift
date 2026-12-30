import Foundation

/// Which models a new run uses.
struct SeatChoice: Equatable {
    /// Seats set by hand for the room. They take the place of the choice.
    var pinned: [String] = []
    var usable: [ProviderStatus] = []
    var selected: [String] = []
    /// Whether the providers have been checked yet.
    var isChecked = false

    /// The engine converges with these and with custom providers. Others only serve as room seats.
    private static let builtIn: Set = ["claude", "codex", "agy"]

    init(members: [MemberRecord], providers: [ProviderStatus], leftOut: Set<String>) {
        let disabled = Set(providers.filter { !$0.enabled }.map(\.id))
        let active = members.filter { !$0.paused && !$0.excluded && !disabled.contains($0.runtime) }
        // From two active seats on, the engine uses the seats of the room.
        pinned = active.count > 1 ? active.map(\.who) : []
        usable = providers.filter { $0.connected && ($0.isCustom || Self.builtIn.contains($0.id)) }
        let ids = usable.map(\.id)
        let chosen = ids.filter { !leftOut.contains($0) }
        // The last selected model may have disconnected.
        selected = chosen.isEmpty ? ids : chosen
        isChecked = !providers.isEmpty
    }

    /// Known to have nobody to work with.
    var hasNobody: Bool { isChecked && pinned.isEmpty && usable.isEmpty }

    /// Nil leaves the choice to the engine. A model that works alone takes two opposing roles,
    /// so that there still is a second opinion.
    var nodes: [String]? {
        guard pinned.isEmpty, let first = selected.first else { return nil }
        return selected.count == 1 ? ["\(first):architect", "\(first):skeptic"] : selected
    }

    /// The models left out after a click on `id`. At least one always stays.
    func leftOut(toggling id: String) -> Set<String> {
        var out = Set(usable.map(\.id)).subtracting(selected)
        if !selected.contains(id) { out.remove(id) } else if selected.count > 1 { out.insert(id) }
        return out
    }
}
