/** Plans: drafting, approval, tasks, delivery and the diff viewer. */
export const PLAN = {
  // Drafting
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
  修改要求: 'Requested change',
  '想怎么改？例如：先不做第二个任务。没提到的部分保持不变。':
    'What should change? For example: leave out the second task for now. Everything you do not mention stays as it is.',
  请写下想怎么改: 'Describe what should change',
  重新起草: 'Draft again',

  // Header and approval
  '计划 v{version}': 'Plan v{version}',
  '计划 v{version} {label}': 'Plan v{version} · {label}',
  约束: 'Constraints',
  '约束 · {constraints}': 'Constraints · {constraints}',
  最初的想法: 'Original idea',
  显示全部: 'Show all',
  收起: 'Show less',
  等你批准: 'Waiting for your approval',
  '批准后，成员可以读取项目中已跟踪的源码（不含 .env 等保留文件），并把源码、改动和测试日志发送给对应模型，但只能修改所列文件。测试以你的本机权限运行，新代码可访问本机和网络。改动只写入隔离副本，完成后提交到新的本地分支，不会自动推送或合并。':
    'After you approve, members can read the tracked source files of this project, except reserved files such as .env, and send source code, changes and test logs to their models. They can change only the listed files. Tests run with your local permissions, and new code can access this machine and the network. Changes are written only to isolated copies and then committed to a new local branch. Nothing is pushed or merged automatically.',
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
  分工: 'Work split',
  预计分工: 'Planned split',
  '起草 {count}': 'drafts {count}',
  '实现 {count}': 'implements {count}',
  '复核 {count}': 'reviews {count}',
  '按任务大小和调用次数估算的工作量占比，不是账号额度':
    'Share of the work, estimated from task sizes and model calls. This is not account quota.',
  '{who} 实现': '{who} implemented',
  '{who} 复核': '{who} reviewed',
  '{who} 复核未完成': '{who} did not finish the review',
  未到复核: 'not reviewed yet',
  任务依赖图: 'Task dependency graph',
  在依赖图中标出: 'Show in the graph',
  依赖: 'Needs',
  '无，可并行': 'None, independent',
  写入: 'Writes',
  '自动检查 · {count} 项': 'Automatic checks · {count}',
  改动前后都要通过: 'has to pass before and after the change',
  改动前必须失败: 'has to fail before the change',
  查看要求: 'View requirements',
  最近反馈: 'Latest feedback',
  放弃该任务: 'Drop this task',
  放弃: 'Drop',
  '确认放弃任务 {id}？其余任务会继续执行。': 'Drop task {id}? The other tasks continue.',

  // Recovery, also of a convergence run
  '复核未通过 · 选择处理方式': 'Review did not pass · Choose how to proceed',
  '计划已停止 · 可以重新写方案': 'Plan stopped · You can rewrite it',
  '计划未能完成 · 可以重新写方案': 'Plan did not complete · You can rewrite it',
  备注: 'Note',
  '备注（可选）：补充修改说明、实现要求或复核边界…': 'Optional note: add fix instructions or review constraints…',
  '已完成的任务会保留。继续后，成员可以读取项目中已跟踪的源码，但只能修改所列文件。旧工作树中未确认的文件会另行保存，不计入交付。':
    'Finished tasks are kept. After you resume, members can read the tracked source files of this project but change only the listed files. Unconfirmed files in the old worktree are kept separately and are not part of the delivery.',
  '重试时，成员可以读取项目中已跟踪的源码，但只能修改所列文件。':
    'On a retry, members can read the tracked source files of this project but change only the listed files.',
  只修改未通过的内容: 'Fix unpassed items only',
  重新写整个方案: 'Rewrite entire plan',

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
  '没有可显示的改动。': 'There are no changes to show.',
  未命名文件: 'Unnamed file',
} as const
