import Foundation

/// Localized labels and formatting shared by several views.
enum Labels {
    static var phases: [String: String] {
        [
            "answer": tr("独立作答", "Answers"), "review": tr("交叉审查", "Cross-review"), "verify": tr("分歧复核", "Verification"),
            "summary": tr("综合报告", "Summary"),
            "done": tr("已完成", "Done"), "cancelled": tr("已取消", "Cancelled"),
        ]
    }

    /// In the order they are offered.
    static var roles: KeyValuePairs<String, String> {
        [
            "researcher": tr("研究员", "Researcher"), "reviewer": tr("审稿人", "Reviewer"), "analyst": tr("分析员", "Analyst"),
            "theorist": tr("数学研究员", "Math researcher"),
            "skeptic": tr("数学审稿人", "Math reviewer"), "architect": tr("架构师", "Architect"),
            "engineer": tr("工程师", "Engineer"), "auditor": tr("独立审查员", "Independent auditor"),
            "experimenter": tr("实验分析员", "Experiment analyst"), "recorder": tr("研究助手", "Research assistant"),
        ]
    }

    static var planStates: [String: String] {
        [
            "planning": tr("起草中", "Drafting"), "draft": tr("待批准", "Awaiting approval"), "running": tr("执行中", "Running"),
            "blocked": tr("受阻", "Blocked"),
            "cancelled": tr("已停止", "Stopped"), "stopped": tr("已停止", "Stopped"), "failed": tr("起草失败", "Draft failed"),
            "done": tr("已交付", "Delivered"),
            "pending": tr("待依赖", "Waiting on dependencies"), "waiting": tr("上游受阻", "Dependency blocked"),
            "consulting": tr("咨询中", "Consulting"), "claimed": tr("已领取", "Claimed"),
            "working": tr("实现中", "Implementing"), "testing": tr("测试中", "Testing"), "review": tr("审查中", "Reviewing"),
            "approved": tr("已通过", "Approved"),
            "integrated": tr("已集成", "Integrated"), "replaced": tr("已拆分", "Split"), "dropped": tr("已放弃", "Dropped"),
            "waiting_dependency": tr("等待前置", "Waiting on dependency"), "interrupted": tr("已中断", "Interrupted"),
        ]
    }

    /// Kinds of failure, as `rt-plan/src/failure.rs` names them.
    private static var failures: [String: String] {
        [
            "temporary": tr("临时故障", "Temporary failure"), "format": tr("输出格式无效", "Invalid output format"),
            "implementation": tr("没有有效改动", "No usable change"), "check": tr("检查未通过", "Checks failed"),
            "test": tr("测试未通过", "Tests failed"), "review": tr("复核未通过", "Review did not pass"),
            "defect": tr("检查脚本有误", "Faulty check script"), "environment": tr("环境无法运行", "Environment cannot run"),
            "quota": tr("额度不足", "Out of quota"), "login": tr("登录失效", "Not signed in"),
            "safety": tr("安全检查未通过", "Safety check failed"),
        ]
    }

    static let effortTiers = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"]
    private static var efforts: [String: String] {
        [
            "auto": tr("自动", "Auto"), "default": tr("模型默认", "Model default"), "low": tr("低", "Low"),
            "medium": tr("中", "Medium"), "high": tr("高", "High"),
            "xhigh": tr("超高", "Extra high"), "max": "Max", "ultra": "Ultra", "persistent": tr("持续", "Persistent"),
        ]
    }

    static func phase(_ id: String) -> String { phases[id] ?? id }
    static func role(_ id: String) -> String { roles.first { $0.key == id }?.value ?? id }
    static func planState(_ id: String) -> String { planStates[id] ?? id }
    static func failure(_ kind: String) -> String { failures[kind] ?? kind }
    static func effort(_ key: String) -> String { efforts[key] ?? key }
    static func shortRound(_ round: String) -> String { String(round.prefix(8)) }

    /// `auto` never exceeds the high tier; anything above has to be picked by hand.
    static func effortKeys(supported: [String]? = nil) -> [String] {
        let tiers = supported.flatMap { $0.isEmpty ? nil : $0 } ?? effortTiers
        return ["auto", "default"] + tiers
    }

    static func source(_ source: ContinuationSource) -> String {
        "\(source.kind.label) · \(shortRound(source.round)) / \(phase(source.phase))"
    }

    static func company(of member: MemberRecord, providers: [ProviderInfo]) -> String {
        // The model decides when one provider offers several companies' models.
        if member.model.hasPrefix("claude-") { return "Anthropic" }
        if member.model.hasPrefix("gpt-") { return "OpenAI" }
        return providers.first { $0.id == member.runtime }?.company ?? ""
    }

    static func clock(_ totalSeconds: Double) -> String {
        let seconds = max(0, Int(totalSeconds))
        return String(format: "%02d:%02d", seconds / 60, seconds % 60)
    }
}

extension ContinuationKind {
    var label: String {
        switch self {
        case .ask: tr("追问", "Follow-up")
        case .experiment: tr("补充实验", "Design Experiment")
        case .review: tr("二次审查", "Review Again")
        case .revise: tr("修订", "Revise")
        }
    }
}

extension WorkspacePermission {
    var label: String {
        switch self {
        case .read: tr("只读", "Read-only")
        case .workspace: tr("工作区读写", "Workspace write")
        case .full: tr("完全访问", "Full access")
        }
    }

    var explanation: String {
        switch self {
        case .read: tr("成员不会直接修改项目", "Members cannot edit the project directly.")
        case .workspace: tr("成员可以修改项目目录内的文件", "Members can edit files in the project folder.")
        case .full:
            tr("成员可以访问整台电脑，后台重启后恢复只读", "Members can access the entire computer. Restarting restores read-only access.")
        }
    }
}

extension MemberRecord {
    var statusLabel: String {
        if paused { return excluded ? tr("已排除", "Excluded") : tr("已暂停", "Paused") }
        switch health {
        case "cooldown":
            let label = tr("冷却中", "Cooling down")
            return sleepUntil.map { "\(label) · \(Labels.returns(at: $0))" } ?? label
        case "failed": return tr("调用失败", "Call failed")
        case "confirm": return tr("待确认", "Pending")
        default:
            return state.isEmpty
                ? tr("正常", "Healthy") : state == "idle" ? tr("空闲", "Idle") : isWorking ? tr("工作中", "Working") : state
        }
    }

    var isHealthy: Bool { health == "ok" }
    var isWorking: Bool { state == "工作中" }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }

    /// The engine counts Unicode scalars.
    func limited(to count: Int, note: String = "") -> String {
        guard unicodeScalars.count > count else { return self }
        return String(String.UnicodeScalarView(unicodeScalars.prefix(count - note.unicodeScalars.count))) + note
    }

    /// Collapses whitespace and cuts long text for one-line summaries.
    func shortened(to length: Int = 90) -> String {
        let line = split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return line.count > length ? line.prefix(length) + "…" : line
    }
}
