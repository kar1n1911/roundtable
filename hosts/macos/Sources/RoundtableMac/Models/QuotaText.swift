import Foundation

extension Labels {
    /// A time of the engine. Today shows only the clock.
    static func time(_ milliseconds: Int, now: Date = .now) -> String {
        let date = Date(timeIntervalSince1970: Double(milliseconds) / 1000)
        let isToday = Calendar.current.isDate(date, inSameDayAs: now)
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: tr("zh_CN", "en_GB"))
        formatter.dateFormat = isToday ? "HH:mm" : tr("M月d日 HH:mm", "d MMM HH:mm")
        return formatter.string(from: date)
    }

    static func returns(at milliseconds: Int) -> String {
        tr("约 \(time(milliseconds)) 恢复", "back around \(time(milliseconds))")
    }
}

/// What the cards say. `ui/src/features/quota/quota-text.ts` has the same rules.
extension QuotaWait {
    var title: String {
        if state == .resuming { return tr("正在继续", "Resuming") }
        return billing ? tr("\(who) 余额不足", "\(who) is out of credit") : tr("\(who) 额度已用完", "\(who) is out of quota")
    }

    /// When the work goes on, or why it does not. `autoResume` is the setting for all rooms.
    func line(autoResume: Bool?, now: Date = .now) -> String {
        switch state {
        case .resuming: return tr("从保留的进度接着做。", "Picking up from the saved progress.")
        case .needsUser:
            return reason.isEmpty ? tr("需要你决定如何继续。", "You have to decide how to go on.") : Labels.diagnostic(reason)
        case .waiting: break
        }
        if let resumeAtMs {
            let time = Labels.time(resumeAtMs, now: now)
            return resetAtMs == nil
                ? tr("没有给出重置时间，约 \(time) 再试一次。", "No reset time was given. Next attempt around \(time).")
                : tr("约 \(time) 自动继续。", "Resumes automatically around \(time).")
        }
        let off = autoResume == false ? tr("自动继续已关闭。", "Automatic resuming is off. ") : ""
        guard let resetAtMs else {
            return off + tr("没有给出重置时间，需要你点击继续。", "No reset time was given. Resume it yourself.")
        }
        if Double(resetAtMs) <= now.timeIntervalSince1970 * 1000 {
            return off + tr("额度应已恢复，点击继续即可。", "The quota should be back. You can resume now.")
        }
        let time = Labels.time(resetAtMs, now: now)
        return off + tr("约 \(time) 恢复，届时需要你点击继续。", "Quota returns around \(time). Resume it yourself then.")
    }

    /// Empty when nothing was finished yet. Names of a newer engine are left out.
    var keptText: String {
        let labels = kept.compactMap(keptLabel)
        guard !labels.isEmpty else { return "" }
        let list = labels.joined(separator: tr("、", ", "))
        return tr("已保留：\(list)", "Kept: \(list)")
    }

    private func keptLabel(_ name: String) -> String? {
        switch name {
        case "draft": tr("已写好的草案", "the finished draft")
        case "task_frozen":
            tr(
                "子任务 \(taskID) 的实现，检查和测试已通过，待复核",
                "the implementation of task \(taskID), which passed checks and tests and waits for review")
        case "task_partial": tr("子任务 \(taskID) 的部分修改", "partial changes of task \(taskID)")
        case "answers": tr("本阶段已交的稿件", "the answers submitted in this stage")
        case "proposals": tr("已提交的提案", "the submitted proposals")
        case "critiques": tr("互评意见", "the critiques")
        case "contract": tr("共同约定", "the shared contract")
        case "work_items": tr("已有的任务成果", "the finished work so far")
        default: nil
        }
    }

    /// Asked before another member takes over. Only the implementation of a task has to start again.
    func replaceText(_ member: String) -> String {
        let question = tr(
            "由 \(member) 接手 \(who) 未完成的步骤并立即继续？",
            "Let \(member) take over the unfinished step of \(who) and resume now?")
        guard kind == .plan, stage != "reviewing" else { return question }
        return question
            + tr(
                "子任务 \(taskID) 会从头实现，已有的修改不保留。",
                " Task \(taskID) starts over, and its changes so far are discarded.")
    }
}

extension AccountCooldown {
    /// Whether the account belongs to the provider with this ID.
    func belongs(to provider: String) -> Bool {
        let owner = key.prefix { $0 != "/" }
        return (owner == "gemini" ? "agy" : owner) == provider
    }

    /// Some providers keep separate quotas for groups of models.
    private var pool: String {
        let name = key.drop { $0 != "/" }.dropFirst()
        return switch name {
        case "*": ""
        case "gemini": tr("Gemini 模型", "Gemini models")
        case "other": tr("其他模型", "Other models")
        default: String(name)
        }
    }

    var label: String {
        let state = billing ? tr("余额不足", "Out of credit") : tr("额度冷却中", "Out of quota")
        let time = Labels.time(sleepUntilMs)
        let until = resetAtMs.map(Labels.returns) ?? tr("约 \(time) 再试", "next attempt around \(time)")
        return [pool, state, billing ? "" : until].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}
