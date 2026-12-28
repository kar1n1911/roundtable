import SwiftUI
import os

enum ResolvedLanguage: Sendable {
    case zh, en

    var locale: Locale { Locale(identifier: self == .zh ? "zh-Hans" : "en") }
}

enum AppLanguage: String, CaseIterable, Identifiable, Sendable {
    case system, zh, en
    static let storageKey = "rt.mac.language"
    var id: String { rawValue }

    func resolve(_ languages: [String] = Locale.preferredLanguages) -> ResolvedLanguage {
        switch self {
        case .system: languages.first?.lowercased().hasPrefix("zh") == true ? .zh : .en
        case .zh: .zh
        case .en: .en
        }
    }

    var name: String {
        switch self {
        case .system: tr("跟随系统", "System Default")
        case .zh: tr("简体中文", "Chinese (Simplified)")
        case .en: "English"
        }
    }
}

// Views observe reads even in nested model helpers. Background readers can also
// format errors without hopping to MainActor. Only the app changes the setting.
@Observable
final class L10n: Sendable {
    static let shared = L10n()
    @TaskLocal static var override: ResolvedLanguage?
    private let language = OSAllocatedUnfairLock(initialState: ResolvedLanguage.zh)

    var current: ResolvedLanguage {
        access(keyPath: \.current)
        return language.withLock { $0 }
    }

    @MainActor func select(_ choice: AppLanguage) {
        let next = choice.resolve()
        guard next != current else { return }
        withMutation(keyPath: \.current) {
            language.withLock { $0 = next }
        }
    }
}

func tr(_ zh: @autoclosure () -> String, _ en: @autoclosure () -> String) -> String {
    (L10n.override ?? L10n.shared.current) == .zh ? zh() : en()
}
