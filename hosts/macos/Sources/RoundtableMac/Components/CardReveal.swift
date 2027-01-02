import SwiftUI

/// Brings a card of a long page into view, for the graph and for the recovery card.
///
/// Cards further down are laid out only once they come close, so the first scroll uses estimated heights.
/// The card then reports its real place, and the page is corrected.
@MainActor @Observable
final class CardReveal {
    /// Choosing the same card again is a new target.
    struct Target: Equatable {
        var id: String
        var sequence: Int
    }

    /// Where a card is within the visible part of the page.
    struct Place: Equatable {
        var minY: CGFloat
        var height: CGFloat
        var viewport: CGFloat

        /// A card that does not fit starts at the top, so its title stays visible.
        var anchor: UnitPoint { height > viewport ? .top : .center }

        var isSettled: Bool {
            abs(anchor == .top ? minY : minY + height / 2 - viewport / 2) < 2
        }
    }

    static let maxCorrections = 2
    /// Later changes of the layout have other causes, such as the user scrolling.
    static let duration = Duration.milliseconds(500)

    private(set) var target: Target?
    /// Where each card that was shown is. A card that returns to the same place does not report it again.
    @ObservationIgnored private(set) var places: [String: Place] = [:]
    @ObservationIgnored private(set) var corrections = 0
    @ObservationIgnored private var deadline = ContinuousClock.now

    /// Replaces the card that was chosen before, including its corrections.
    func show(_ id: String) {
        target = Target(id: id, sequence: (target?.sequence ?? 0) + 1)
        corrections = 0
        deadline = .now + Self.duration
    }

    /// The anchor to scroll to again, or nil if the card is in place or the time is over.
    func correction(for id: String, at place: Place, now: ContinuousClock.Instant = .now) -> UnitPoint? {
        guard id == target?.id else { return nil }
        places[id] = place
        guard corrections < Self.maxCorrections, now < deadline, !place.isSettled else { return nil }
        corrections += 1
        return place.anchor
    }
}

extension View {
    /// Marks a card that `reveal` can show.
    func revealed(as id: String, by reveal: CardReveal, in page: ScrollViewProxy) -> some View {
        onGeometryChange(for: CardReveal.Place.self) { geometry in
            let frame = geometry.frame(in: .scrollView)
            let viewport = geometry.bounds(of: .scrollView)?.height ?? 0
            return .init(minY: frame.minY, height: frame.height, viewport: viewport)
        } action: { place in
            if let anchor = reveal.correction(for: id, at: place) { page.scrollTo(id, anchor: anchor) }
        }
        .id(id)
    }
}
