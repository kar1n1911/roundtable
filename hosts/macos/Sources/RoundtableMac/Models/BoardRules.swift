/// Columns of the task board and what the user may do with a task. The engine enforces the same rules.
enum BoardColumn: String, CaseIterable, Identifiable {
    case open, working, review, done

    var id: String { rawValue }

    var label: String {
        switch self {
        case .open: tr("待领取", "Open")
        case .working: tr("进行中", "In progress")
        case .review: tr("待复核", "In review")
        case .done: tr("已完成", "Done")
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
        case .claim: tr("领取", "Claim")
        case .release: tr("退回", "Release")
        case .submit: tr("提交证据", "Submit Evidence")
        case .approve: tr("复核通过", "Approve")
        case .reject: tr("驳回需修改", "Request Changes")
        case .reclaim: tr("收回", "Reclaim")
        case .close: tr("关闭", "Close")
        }
    }

    var isMainStep: Bool { [.claim, .submit, .approve].contains(self) }

    /// Submitting needs evidence and sending work back needs a reason.
    var notePrompt: String? {
        switch self {
        case .submit: tr("完成了什么，如何验证", "What did you complete and how did you verify it?")
        case .reject: tr("哪里需要修改，为什么", "What needs to change and why?")
        default: nil
        }
    }

    var warning: String? {
        switch self {
        case .reclaim: tr("任务将恢复为待领取，原负责人不再拥有此任务。", "The task will reopen without an assignee.")
        case .close: tr("关闭后任务标记为已完成。", "Closing marks the task as done.")
        default: nil
        }
    }
}
