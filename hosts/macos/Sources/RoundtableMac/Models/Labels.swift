import Foundation

/// Chinese labels and formatting shared by several views.
enum Labels {
    static let phases = [
        "answer": "独立作答", "review": "交叉审查", "verify": "分歧复核", "summary": "综合报告",
        "done": "已完成", "cancelled": "已取消",
    ]

    /// In the order they are offered.
    static let roles: KeyValuePairs = [
        "researcher": "研究员", "reviewer": "审稿人", "analyst": "分析员", "theorist": "数学研究员",
        "skeptic": "数学审稿人", "architect": "架构师", "engineer": "工程师", "auditor": "独立审查员",
        "experimenter": "实验分析员", "recorder": "研究助手",
    ]

    static let planStates = [
        "planning": "起草中", "draft": "待批准", "running": "执行中", "blocked": "受阻",
        "cancelled": "已停止", "stopped": "已停止", "failed": "起草失败", "done": "已交付",
        "pending": "待依赖", "waiting": "上游受阻", "consulting": "咨询中", "claimed": "已领取",
        "working": "实现中", "testing": "测试中", "review": "审查中", "approved": "已通过",
        "integrated": "已集成", "replaced": "已拆分", "dropped": "已放弃",
    ]

    static let effortTiers = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"]
    private static let efforts = [
        "auto": "自动", "default": "模型默认", "low": "低", "medium": "中", "high": "高",
        "xhigh": "超高", "max": "Max", "ultra": "Ultra", "persistent": "持续",
    ]

    private static let events = [
        "task": "新任务", "question": "研究题目", "claim": "领取", "release": "退回", "submit": "提交",
        "approve": "通过", "reject": "需修改", "reclaim": "收回", "close": "关闭",
    ]

    static func phase(_ id: String) -> String { phases[id] ?? id }
    static func role(_ id: String) -> String { roles.first { $0.key == id }?.value ?? id }
    static func planState(_ id: String) -> String { planStates[id] ?? id }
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

    /// Label of a timeline entry, or nil for an ordinary message.
    static func event(_ event: BoardEvent) -> String? {
        guard event.op != "say" else { return nil }
        let label = events[event.op] ?? phases[event.op] ?? event.op
        return event.task.map { "\(label) #\($0)" } ?? label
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

    /// Board timestamps are UTC without a zone. Entries of today show only the time.
    static func eventTime(_ timestamp: String, now: Date = .now, calendar: Calendar = .current) -> String {
        let normalized = timestamp.replacing(" ", with: "T")
        let hasZone = normalized.hasSuffix("Z") || normalized.contains(/[+-]\d{2}:?\d{2}$/)
        guard let date = try? Date(hasZone ? normalized : normalized + "Z", strategy: .iso8601) else {
            return timestamp
        }
        let parts = calendar.dateComponents([.month, .day, .hour, .minute], from: date)
        let time = String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
        if calendar.isDate(date, inSameDayAs: now) { return time }
        return "\(parts.month ?? 0)月\(parts.day ?? 0)日 \(time)"
    }
}

extension RoomListEntry {
    var title: String { project?.name ?? (room == "main" ? "无项目讨论" : room) }
}

extension ContinuationKind {
    var label: String {
        switch self {
        case .ask: "追问"
        case .experiment: "补充实验"
        case .review: "二次审查"
        case .revise: "修订"
        }
    }
}

extension WorkspacePermission {
    var label: String {
        switch self {
        case .read: "只读"
        case .workspace: "工作区读写"
        case .full: "完全访问"
        }
    }

    var explanation: String {
        switch self {
        case .read: "成员不会直接修改项目"
        case .workspace: "成员可以修改项目目录内的文件"
        case .full: "成员可以访问整台电脑，后台重启后恢复只读"
        }
    }
}

extension MemberRecord {
    var statusLabel: String {
        if paused { return excluded ? "已排除" : "已暂停" }
        switch health {
        case "cooldown": return "冷却中"
        case "failed": return "调用失败"
        case "confirm": return "待确认"
        default: return state.isEmpty ? "正常" : state == "idle" ? "空闲" : state
        }
    }

    var isHealthy: Bool { health == "ok" }
    var isWorking: Bool { state == "工作中" }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Collapses whitespace and cuts long text for one-line summaries.
    func shortened(to length: Int = 90) -> String {
        let line = split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return line.count > length ? line.prefix(length) + "…" : line
    }
}
