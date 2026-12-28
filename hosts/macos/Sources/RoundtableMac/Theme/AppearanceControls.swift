import SwiftUI

struct AppearanceControls: View {
    @AppStorage(AppLanguage.storageKey) private var language = AppLanguage.system
    @AppStorage(AppFont.storageKey) private var family = AppFont.theme
    @AppStorage(AppFontScale.storageKey) private var scale = AppFontScale.regular
    @Environment(\.rtTheme) private var theme

    var body: some View {
        Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 12) {
            GridRow {
                Text(tr("语言", "Language"))
                Picker(tr("语言", "Language"), selection: $language) {
                    ForEach(AppLanguage.allCases) { Text($0.name).tag($0) }
                }
                .labelsHidden()
            }
            GridRow {
                Text(tr("字体", "Font Family"))
                HStack {
                    Picker(tr("字体", "Font Family"), selection: $family) {
                        ForEach(AppFont.allCases) { Text($0.name).tag($0) }
                    }
                    .labelsHidden()
                    Text("Aa 圆桌").font(theme.heading(17)).fixedSize()
                }
            }
            GridRow {
                Text(tr("字号", "Text Size"))
                Picker(tr("字号", "Text Size"), selection: $scale) {
                    ForEach(AppFontScale.allCases) { Text($0.name).tag($0) }
                }
                .labelsHidden()
                .pickerStyle(.segmented)
            }
        }
        .card()
    }
}
