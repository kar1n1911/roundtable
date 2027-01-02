/// English for what the engine writes about quotas and waiting work, as in `ui/src/i18n/engine-quota.ts`.
enum QuotaDiagnostics {
    private struct Pattern: Sendable {
        /// The fixed parts around `{0}` and `{1}`.
        let pieces: [String]
        let english: String
    }

    static func english(_ message: String) -> String? {
        if let exact = texts[message] { return exact }
        for pattern in patterns {
            guard let values = match(message, pattern.pieces) else { continue }
            return values.enumerated().reduce(pattern.english) { text, value in
                text.replacing("{\(value.offset)}", with: localized(value.element))
            }
        }
        return nil
    }

    /// Specific texts come first.
    private static let patterns = texts.filter { $0.key.contains("{0}") }
        .sorted { ($0.key.count, $0.key) > ($1.key.count, $1.key) }
        .map { text in
            let source = text.key.replacing("{1}", with: "{0}")
            return Pattern(pieces: source.split(separator: "{0}", omittingEmptySubsequences: false).map(String.init), english: text.value)
        }

    /// The varying parts, or nil when the fixed ones are not all there.
    private static func match(_ text: String, _ pieces: [String]) -> [String]? {
        guard let first = pieces.first, text.hasPrefix(first) else { return nil }
        var rest = text.dropFirst(first.count)
        var values: [String] = []
        for (index, piece) in pieces.enumerated().dropFirst() {
            let isLast = index == pieces.count - 1
            if isLast {
                guard rest.hasSuffix(piece) else { return nil }
                values.append(String(rest.dropLast(piece.count)))
            } else {
                guard let range = rest.firstRange(of: piece) else { return nil }
                values.append(String(rest[..<range.lowerBound]))
                rest = rest[range.upperBound...]
            }
        }
        return values.contains("") ? nil : values
    }

    /// Lists and dates inside a varying part.
    private static func localized(_ value: String) -> String {
        value.replacing("、", with: ", ").replacing(/(\d+) 月 (\d+) 日/) { "\($0.output.1)/\($0.output.2)" }
    }

    private static let texts: [String: String] = [
        "额度不足，需要充值或更换付款方式": "Out of credit. Add credit or change the payment method",
        "额度不足，约 {0} 恢复": "Out of quota, back around {0}",
        "额度不足，没有给出恢复时间，请稍后再试": "Out of quota with no reset time given. Try again later",
        "服务限流，请稍后重试": "The service is limiting requests. Try again later",
        "额度不足，等待恢复": "Out of quota. Waiting for it to return",
        "余额不足，需要你处理": "The account is out of credit and needs your attention",
        "已连续等待 3 次，仍没有进展": "Waited three times in a row without progress",
        "自动继续已关闭": "Automatic resuming is off",
        "恢复时间超过 6 小时，届时请手动继续": "The quota takes more than 6 hours to return. Resume it yourself then",
        "已停止自动继续": "Automatic resuming was stopped",
        "断点缺失，没有自动继续": "The saved progress is missing, so the work did not resume",
        "断点无法读取，没有自动继续": "The saved progress could not be read, so the work did not resume",
        "计划已变化，没有继续": "The plan has changed, so the work did not resume",
        "交付分支已变化，没有继续": "The delivery branch has changed, so the work did not resume",
        "自动模式已关闭，没有继续": "Auto mode was turned off, so the work did not resume",
        "项目已更换，没有继续": "The project was replaced, so the work did not resume",
        "项目切换了分支，没有继续": "The project is on another branch, so the work did not resume",
        "项目分支有新提交，没有继续": "The project branch has new commits, so the work did not resume",
        "成员 {0} 已移除、停用或更换模型，没有继续":
            "Member {0} was removed, disabled or changed its model, so the work did not resume",
        "席位 {0} 已移除、停用或更换模型，没有继续":
            "Seat {0} was removed, disabled or changed its model, so the work did not resume",
        "运行已变化，没有继续": "The run has changed, so it did not resume",
        "已公开的阶段缺失，没有继续": "A published stage is missing, so the study did not resume",
        "研究阶段已变化，没有继续": "The stage of the study has changed, so it did not resume",
        "房间忙，请稍后再继续": "The room is busy. Resume again later",
        "房间忙，请稍后再换成员": "The room is busy. Replace the member later",
        "等待记录已变化": "The waiting work has changed meanwhile",
        "正在继续，请稍候": "It is already resuming. Wait a moment",
        "正在继续，请直接停止或取消这项工作": "It is already resuming. Stop or cancel the work itself",
        "成员不存在": "The member was not found",
        "请选择其他成员": "Choose another member",
        "该成员不能接手": "This member cannot take over",
        "该成员的额度也不足": "This member is out of quota too",
        "该成员已停用": "This member is disabled",
        "该供应商已停用": "This provider is disabled",
        "该成员不能执行任务": "This member cannot do the task",
        "执行者已变化": "The worker of the task has changed",
        "起草成员已变化": "The author of the draft has changed",
        "等待的席位已变化": "The waiting seat has changed",
        "席位不存在": "The seat was not found",
        "任务不匹配": "The task does not match the plan",
        "换成该成员后没有可用复核者": "With this member, nobody is left to review the work",
        "执行者不能复核自己的修改，请选择其他模型": "A worker cannot review its own changes. Choose another model",
        "起草者不能审阅自己的草案，请选择其他模型": "An author cannot review its own draft. Choose another model",
        "{0} 与席位 {1} 使用相同的模型，不能作为独立观点，请选择其他成员":
            "{0} uses the same model as seat {1} and would not be an independent view. Choose another member",
        "换成该成员后只剩一家公司，请选择其他公司的成员":
            "Only one company would be left. Choose a member from another company",
        "换成该成员后只剩一家公司，无法独立互评，请选择其他公司的成员":
            "Only one company would be left, so nobody could review independently. Choose a member from another company",
        "该成员已在本次收敛中，请选择其他成员": "This member already takes part in the run. Choose another one",
        "该成员已参与本轮盲审，不能再占一个席位，请选择其他成员":
            "This member already takes part in the study. Choose another one",
        "该席位已交卷或不存在": "The seat has submitted already or does not exist",
        "研究在另一个进程中运行，请在发起它的客户端中取消":
            "The study runs in another process. Cancel it in the client that started it",
        "{0} 额度不足，约 {1} 恢复。已完成的部分保留，恢复后在原处继续":
            "{0} is out of quota until around {1}. Finished parts are kept, and the run resumes where it stopped",
        "{0} 额度不足，没有给出恢复时间，请稍后再试。已完成的部分保留，恢复后在原处继续":
            "{0} is out of quota with no reset time given. Finished parts are kept, and the run resumes where it stopped",
        "{0} 额度不足，需要充值或更换付款方式。已完成的部分保留，恢复后在原处继续":
            "{0} is out of credit. Finished parts are kept, and the run resumes where it stopped",
        "从等待处继续，已完成的步骤不重做": "Resumed where it stopped. Finished steps are not repeated",
        "额度不足，其余公司继续，结果会注明该席位缺席":
            "Out of quota. The other companies go on, and the result names the absent seat",
        "额度不足，已由 {0} 接手": "Out of quota. {0} took over",
        "由 {0} 接手未完成的步骤": "{0} takes over the unfinished step",
        "已由新的运行替代": "Replaced by a new run",
        "统一交付已完成，曾因额度不足缺席：{0}": "The unified result is ready. Absent for lack of quota: {0}",
        "{0} 第 {1} 稿等待额度": "{0}, attempt {1}: waiting for quota",
        "{0} 额度不足，等待审稿": "{0} is out of quota. The review waits",
        // The size of planned tasks
        "预计 {0} 分钟": "About {0} minutes",
        "{0} 较大，涉及 {1} 个文件": "{0} is large and covers {1} files",
        "小任务过多：{0}": "Too many small tasks: {0}",
    ]
}
