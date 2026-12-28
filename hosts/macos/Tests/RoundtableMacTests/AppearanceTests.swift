import SwiftUI
import Testing

@testable import RoundtableMac

@Suite struct AppearanceTests {
    @Test func languageResolution() {
        #expect(AppLanguage.system.resolve(["zh-Hant-TW", "en"]) == .zh)
        #expect(AppLanguage.system.resolve(["zh_CN"]) == .zh)
        #expect(AppLanguage.system.resolve(["sv", "zh"]) == .en)
        #expect(AppLanguage.system.resolve([]) == .en)
        #expect(AppLanguage.en.resolve(["zh"]) == .en)
        #expect(AppLanguage.zh.resolve(["en"]) == .zh)
        #expect(ResolvedLanguage.zh.locale.identifier == "zh-Hans")
    }

    @Test func labelsFollowLanguage() {
        L10n.$override.withValue(.zh) {
            #expect(Workspace.research.title == "想法 · 盲审")
            #expect(Labels.role("architect") == "架构师")
            #expect(Labels.phase("answer") == "独立作答")
            #expect(AppFont.mono.name == "工程等宽")
            #expect(WorkspacePermission.full.label == "完全访问")
        }
        L10n.$override.withValue(.en) {
            #expect(Workspace.research.title == "Research")
            #expect(Labels.role("architect") == "Architect")
            #expect(Labels.phase("answer") == "Answers")
            #expect(Labels.effort("high") == "High")
            #expect(Labels.planState("draft") == "Awaiting approval")
            #expect(WorkspacePermission.full.label == "Full access")
            #expect(VisualStyle.glass.name == "Liquid Glass")
            #expect(AppFontScale.regular.name == "Default")
            #expect(RoomStatus.blocked.label == "Action needed")
            #expect(Labels.phase("unknown") == "unknown")
        }
    }

    @Test(arguments: VisualStyle.allCases)
    func typography(style: VisualStyle) {
        let base = style.palette
        let heading: Font.Design = [.paper, .minimal].contains(style) ? .serif : .default
        #expect(base.headingDesign == heading)
        #expect(AppFontScale.allCases.map(\.delta) == [-1, 0, 1.5])
        #expect(AppFont.allCases.map(\.design) == [.default, .default, .serif, .rounded, .monospaced])
        for family in AppFont.allCases {
            for scale in AppFontScale.allCases {
                let theme = base.applying(font: family, scale: scale)
                let size = base.bodySize + scale.delta
                let design = family == .theme ? heading : family.design
                #expect(theme.bodySize == size)
                #expect(theme.bodyDesign == family.design)
                #expect(theme.headingDesign == design)
                #expect(theme.body == Font.system(size: size, design: family.design))
                #expect(theme.small == Font.system(size: size - 2, design: family.design))
                #expect(theme.mono == Font.system(size: size - 1.5, design: .monospaced))
                #expect(theme.heading(17) == Font.system(size: 17 + scale.delta, weight: .semibold, design: design))
                #expect(theme.applying(font: .theme, scale: .regular) == base)
            }
        }
    }

    @Test func localizedCatalogLeavesUserContentIntact() {
        let template = WorkflowTemplate(id: "paper", builtin: true, name: "论文审查")
        let custom = WorkflowTemplate(id: "paper", name: "我的计划")
        L10n.$override.withValue(.en) {
            #expect(template.displayCopy.name == "Paper review")
            #expect(template.name == "论文审查")
            #expect(custom.displayCopy == custom)
            #expect(Labels.diagnostic("房间忙") == "Room busy")
            #expect(Labels.diagnostic("custom") == "custom")
            #expect(Labels.preset("7 人 · Gemini 单入口") == "7 seats · Gemini only")
        }
    }
}
