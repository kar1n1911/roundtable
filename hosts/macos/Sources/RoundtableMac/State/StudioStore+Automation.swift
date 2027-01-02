import Foundation

/// Automatic mode: the switch, the setting, and the commands it authorizes.
extension StudioStore {
    /// Every plan command the user gives while the switch is on lets the engine go on by itself.
    var automation: AutomationView { AutomationView(snapshot) }

    /// The switch belongs to the open room. It never starts a plan.
    func setAutoMode(_ isEnabled: Bool) async throws {
        try await execute(.workspace(.setAutoMode(room: room, enabled: isEnabled)))
    }

    /// Giving up the approval needs a confirmation. Taking it back does not.
    func requestAutoApprove(_ isAllowed: Bool) {
        guard isAllowed != automation.allowsAutoApprove else { return }
        let command = StudioCommand.workspace(.setAutoMode(room: room, allowAutoApprove: isAllowed))
        guard isAllowed else { return perform { try await self.execute(command) } }
        confirmation = ConfirmRequest(
            title: tr("允许免人工批准？", "Allow automatic approval?"),
            message: tr(
                "目前还没有系统级沙箱。模型编写的检查脚本和项目测试会以你的本机权限运行，可以访问本机文件和网络。成员可以读取项目中已跟踪的源码并发送给对应模型。开启后，所有启用自动模式的项目中，只有独立审稿通过并满足安全条件的草案才会免人工批准。最终合入仍由你决定。",
                "There is no system sandbox yet. Check scripts written by models and project tests run with your privileges and can access your files and the network. Members can read the tracked source files of the project and send them to their models. In all projects using auto mode, only drafts that pass independent review and meet the safety conditions can skip manual approval. You still decide on the merge."
            ),
            actionLabel: tr("允许免人工批准", "Allow Automatic Approval"), isDestructive: true, place: .settings
        ) { try await self.execute(command) }
    }

    /// Approves exactly the version and hash on screen. The same command resumes a plan that stopped.
    func approve(_ plan: PlanView) async throws {
        guard let project else { throw UserError(tr("计划需要一个 Git 项目", "Plans require a Git project.")) }
        try await execute(
            .plan(
                .approve(
                    room: room, repo: project.path, version: plan.version, specHash: plan.specHash,
                    auto: automation.isEnabled)))
    }
}

extension PlanView {
    /// The engine keeps finished tasks and the used budget as long as the branch of the plan is unfinished.
    var canResume: Bool {
        ["stopped", "blocked"].contains(status) && !specHash.isEmpty && branch?.state == "building"
            && !progress.values.contains { $0.state == "blocked" }
    }

    /// Stopped halfway. Without a way back to it, the finished tasks would be forgotten.
    var isHalfway: Bool { status == "stopped" && branch?.state == "building" }
}
