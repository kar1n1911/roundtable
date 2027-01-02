import Foundation

extension Labels {
    static func preset(_ name: String) -> String {
        tr(
            name,
            name.replacing("7 人 · ", with: "7 seats · ")
                .replacing(" 单入口", with: " only")
                .replacing("混合", with: "Mixed")
                .replacing("联合研发", with: "Joint development")
                .replacing("本地助手", with: "Local assistant")
                .replacing("纯云端", with: "Cloud only"))
    }

    // Only translate recognized engine diagnostics. Preserve unknown provider details.
    static func diagnostic(_ message: String) -> String {
        tr(message, diagnostics[message] ?? QuotaDiagnostics.english(message) ?? message)
    }

    private static let diagnostics = [
        "名称无效或重复": "Invalid or duplicate name",
        "没有可用模型": "No models available",
        "找不到成员": "Member not found",
        "成员重名": "Duplicate member name",
        "房间忙": "Room busy",
        "没有计划": "No plan",
        "没有交付": "No delivery",
        "没有架构师": "No architect available",
        "没有在研任务": "No active research",
        "正在研究": "Research in progress",
        "计划正在运行": "Plan in progress",
        "请先关联项目": "Open a project first.",
        "项目不符": "Project mismatch",
        "不可合入": "Cannot merge",
        "已合入": "Already merged",
        "轮次已变化": "The round has changed.",
        "想法无效": "Invalid idea",
        "供应商不可用": "Provider unavailable",
        "未知供应商": "Unknown provider",
        "成员已移除": "Member removed",
        "无权操作": "Permission denied",
        "起草已停止": "Drafting stopped",
        "起草已停止或被替换": "Drafting stopped or superseded",
        "材料不足": "More materials required",
        "研究问题无效": "Invalid research question",
        "参与者过多": "Too many participants",
        "额度不足": "Insufficient quota",
        "成员不存在": "Member not found",
        "没有已连接的模型": "No models are connected",
        "无效房间": "Invalid room",
        "计划已停止": "Plan stopped",
        "草案已变化": "The draft has changed.",
        "基线已变化": "The repository has new commits since the draft.",
        "没有交付修改": "The worker made no changes.",
        "cargo 测试未通过": "The cargo tests failed.",
        "go 测试未通过": "The go tests failed.",
        "node 测试未通过": "The node tests failed.",
        "npm 测试未通过": "The npm tests failed.",
        "python 测试未通过": "The python tests failed.",
        "复核格式无效": "The review has no valid verdict.",
        "不得移除已有测试脚本": "Existing test scripts must not be removed.",
        "自动模式已关闭，等待继续": "Auto mode was turned off. Resume when you are ready.",
        "本次授权的返工预算已耗尽": "All approved repairs are used up.",
        "等待前置任务": "Waiting for other tasks",
        "工作树已变化": "The worktree of the plan has changed.",
        "交付分支已变化": "The delivery branch has changed.",
        "交付分支正被其他工作树使用": "Another worktree is using the delivery branch.",
        "无法保留原工作树": "The old worktree could not be set aside.",
        "交付工作树多次被改动，已停止": "The delivery worktree was changed repeatedly, so the plan stopped.",
        "复核者改动了项目副本": "The reviewer changed the project copy.",
        "提交内容与固定稿不符": "The commit does not match the reviewed draft.",
        "交付分支不存在": "The delivery branch no longer exists.",
        "审稿成员已变化": "The members of the review have changed.",
        "自动批准需要干净的项目分支": "Automatic approval needs a branch without uncommitted changes.",
        "自动批准已关闭": "Automatic approval was turned off.",
        "计划执行权已变更": "Another process took over the plan.",
        "请先恢复中断的计划": "Resume the interrupted plan first.",
        "没有交出终稿，只返回了过程说明": "No final text, only notes about the process",
        "读取文件的请求被拒绝，没有交出终稿": "A request to read files was denied, so there is no final text",
        "命令请求被拒绝，没有交出终稿": "A request to run a command was denied, so there is no final text",
        "工具请求被拒绝，没有交出终稿": "A request to use a tool was denied, so there is no final text",
        "已调整任务粒度": "Adjusted the size of the tasks",
        "重拆未通过，保留原草案": "The resized plan did not pass, so the earlier draft stays",
        "指定的复核者不再符合独立性要求": "The chosen reviewer is no longer independent of the worker",
        "指定的执行者不可用": "The chosen worker is not available",
        "请选择符合独立性和额度要求的复核者": "Choose a reviewer that is independent and has enough quota",
        "缺少提案内容": "The proposal is empty",
        "工作项缺失": "The work item is missing",
        "上游缺失": "A task it depends on is missing",
        "步骤租约丢失": "The step lost its seat",
        "任务丢失": "A step ended unexpectedly",
        "缺少原草案": "The earlier draft is missing",
        "空回复": "The model returned an empty reply",
        "工作项缺少成果": "The work item has no output",
        "工作项缺少咨询": "The work item has no consultation",
        "没有独立模型，需人工批准": "No independent model for a review, so you have to approve.",
        "已记录原有失败，交付前须全部通过": "Recorded the failures that were there before. All tests must pass before delivery.",
    ]
}
