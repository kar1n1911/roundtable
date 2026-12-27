/// Columns of the task board and what the user may do with a task. The engine enforces the same rules.
enum BoardColumn: String, CaseIterable, Identifiable {
    case open, working, review, done

    var id: String { rawValue }

    var label: String {
        switch self {
        case .open: "待领取"
        case .working: "进行中"
        case .review: "待复核"
        case .done: "已完成"
        }
    }
}

extension BoardTask {
    var isMine: Bool { owner == userName }

    var operations: [TaskOperation] {
        switch BoardColumn(rawValue: state) {
        case .open: [.claim, .close]
        case .working: isMine ? [.submit, .release, .close] : [.reclaim, .close]
        // Nobody reviews their own work.
        case .review: isMine ? [.reclaim, .close] : [.approve, .reject, .reclaim, .close]
        case .done, nil: []
        }
    }
}

extension TaskOperation {
    var label: String {
        switch self {
        case .claim: "领取"
        case .release: "退回"
        case .submit: "提交证据"
        case .approve: "复核通过"
        case .reject: "驳回需修改"
        case .reclaim: "收回"
        case .close: "关闭"
        }
    }

    var isMainStep: Bool { [.claim, .submit, .approve].contains(self) }

    /// Submitting needs evidence and sending work back needs a reason.
    var notePrompt: String? {
        switch self {
        case .submit: "完成了什么，如何验证"
        case .reject: "哪里需要修改，为什么"
        default: nil
        }
    }

    var warning: String? {
        switch self {
        case .reclaim: "任务将恢复为待领取，原负责人不再拥有此任务。"
        case .close: "关闭后任务标记为已完成。"
        default: nil
        }
    }
}
