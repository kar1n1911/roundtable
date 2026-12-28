/** Plans: drafting, approval, tasks, delivery and the diff viewer. */
export const PLAN = {
  // Drafting
  从想法生成计划: 'Turn an idea into a plan',
  开始新计划: 'Start a new plan',
  想法: 'Idea',
  '哪里不方便，或者想做成什么样？圆桌会提出目标、任务和验收标准。':
    'What bothers you, or what should it become? Roundtable proposes a goal, tasks and acceptance criteria.',
  测试方式: 'Tests',
  自动推断: 'Detect automatically',
  生成草案: 'Create draft',
  请先写下想改善什么: 'Describe what you want to improve first',
  '正在起草计划…': 'Drafting the plan…',
  '通常需要几分钟，期间可以切换到其他项目。':
    'This usually takes a few minutes. You can switch to another project meanwhile.',
  '等待已超过 Orca 的单次请求时限，草案完成后会自动显示。长时间没有结果时，请停止后重试。':
    'The wait exceeded Orca’s limit for one request. The draft appears when it is ready. If nothing happens for a long time, stop it and try again.',
  '停止起草？本次结果会丢弃，已消耗的额度不会退回。':
    'Stop drafting? The result is discarded, and quota already used is not returned.',
  停止起草: 'Stop drafting',
  已停止起草: 'Drafting stopped',
  '草案已生成，等待批准': 'The draft is ready for your approval',
  '{room}：{text}': '{room}: {text}',
  '正在起草计划，请等待完成或先停止': 'A plan is being drafted. Wait for it or stop it first',
  回答或修改: 'Answer or change',
  提出修改: 'Request a change',
  修改要求: 'Requested change',
  '想怎么改？例如：先不做第二个任务。没提到的部分保持不变。':
    'What should change? For example: leave out the second task for now. Everything you do not mention stays as it is.',
  请写下想怎么改: 'Describe what should change',
  重新起草: 'Draft again',

  // Header and approval
  '计划 v{version}': 'Plan v{version}',
  '计划 v{version} {label}': 'Plan v{version} · {label}',
  查看计划: 'View plan',
  '约束 · {constraints}': 'Constraints · {constraints}',
  最初的想法: 'Original idea',
  等你批准: 'Waiting for your approval',
  '批准后，成员会把所列源码、改动和测试日志发送给对应模型，并以你的本机权限运行测试，新代码可访问本机和网络。改动只写入隔离副本，完成后提交到新的本地分支，不会自动推送或合并。':
    'After you approve, members send the listed source files, changes and test logs to their models and run tests with your local permissions. New code can access this machine and the network. Changes are written only to isolated copies and then committed to a new local branch. Nothing is pushed or merged automatically.',
  '草案缺少校验值，暂时不能批准，请重新起草。':
    'The draft has no checksum and cannot be approved. Draft it again.',
  '批准并执行 v{version}': 'Approve and run v{version}',
  '停止当前计划？已发出的请求可能继续运行。':
    'Stop the current plan? Requests already sent may keep running.',
  停止执行: 'Stop',
  '计划需要一个 Git 项目，请先在左侧打开项目目录。':
    'A plan needs a Git project. Open a project folder on the left first.',
  '独立研究结束后可生成或修订计划。': 'You can create or change a plan when the study ends.',

  // States
  受阻: 'Blocked',
  已停止: 'Stopped',
  起草失败: 'Draft failed',
  已交付: 'Delivered',
  待依赖: 'Waiting for tasks',
  上游受阻: 'Held up',
  咨询中: 'Consulting',
  已领取: 'Claimed',
  实现中: 'Implementing',
  测试中: 'Testing',
  审查中: 'Reviewing',
  已通过: 'Approved',
  已集成: 'Integrated',
  已拆分: 'Split',
  已放弃: 'Dropped',

  // Tasks
  '任务 · {count}': 'Tasks · {count}',
  '已完成 {finishedCount} / {countedCount}': '{finishedCount} of {countedCount} done',
  任务依赖图: 'Task dependency graph',
  依赖: 'Needs',
  '无，可并行': 'None, independent',
  写入: 'Writes',
  '自动检查 · {count} 项': 'Automatic checks · {count}',
  改动前后都要通过: 'has to pass before and after the change',
  改动前必须失败: 'has to fail before the change',
  查看要求: 'View requirements',
  最近反馈: 'Latest feedback',
  '需要你决定是否重试该任务。': 'Decide whether to retry this task.',
  再试一次: 'Try again',
  放弃该任务: 'Drop this task',
  放弃: 'Drop',
  '确认放弃任务 {id}？其余任务会继续执行。': 'Drop task {id}? The other tasks continue.',

  // Delivery and diff
  交付结果: 'Delivery',
  '已合入当前代码 · 分支 {name}': 'Merged into the current code · branch {name}',
  '分支 {name} 已删除，改动没有合入': 'Branch {name} was deleted without being merged',
  '已提交到分支 {name}（未合并）': 'Committed to branch {name} (not merged)',
  当前分支: 'the current branch',
  '将 {name} 快进合入{target}？只改本地，不推送。':
    'Fast-forward {target} to {name}? This changes only the local repository and does not push.',
  合入: 'Merge',
  合入当前分支: 'Merge into current branch',
  '仅在可以快进时合入。合入前，新计划仍从当前代码开始。':
    'Merges only when a fast-forward is possible. Until then, new plans start from the current code.',
  '未能读取改动 · {failure}': 'Could not load the changes · {failure}',
  '正在读取改动…': 'Loading changes…',
  '改动 {count} 个文件': 'Files changed: {count}',
  改动的显示方式: 'Diff layout',
  并排: 'Split',
  合并: 'Unified',
  '另有 {hiddenCount} 行未显示，请在编辑器中查看。':
    '{hiddenCount} more lines are not shown. View them in an editor.',
  '没有可显示的改动。': 'There are no changes to show.',
  未命名文件: 'Unnamed file',
} as const
