/** Automatic mode: the switch, the setting, progress, reviews and attempts. */
export const AUTOMATION = {
  自动模式: 'Auto mode',
  '自动独立审稿。检查或复核未通过时，保留上一稿自动返工，最多 3 次。在设置中允许免人工批准后，还会自动批准并执行。最终合入始终由你决定。':
    'Has a second model review each draft. When checks or a review fail, it keeps the last attempt and repairs it, up to 3 times. If you allow it in the settings, it also approves and runs plans. You always decide on the merge.',
  '关闭后，自动推进的计划会在当前步骤结束时停下，可以随时继续。':
    'Turning it off stops an automatic plan after the current step. You can resume it at any time.',

  // Setting
  自动模式下免人工批准代码计划: 'Let auto mode approve code plans without me',
  '对所有项目生效，默认关闭。系统级沙箱完成前，模型编写的检查脚本和项目测试会以你的本机权限运行。勾选后，经另一位独立模型审稿通过，且不含 CI、发布或部署配置的草案会自动批准并执行。最终合入仍由你决定。':
    'Applies to all projects and is off by default. Until there is a system sandbox, check scripts written by models and project tests run with your local permissions. When this is on, drafts that a second, independent model passed and that touch no CI, release or deployment files are approved and run automatically. You still decide on the merge.',
  '目前还没有系统级沙箱。模型编写的检查脚本和项目测试会以你的本机权限运行，可以访问本机文件和网络。成员可以读取项目中已跟踪的源码并发送给对应模型。开启后，所有启用自动模式的项目中，只有独立审稿通过并满足安全条件的草案才会免人工批准。最终合入仍由你决定。':
    'There is no system sandbox yet. Check scripts written by models and project tests run with your local permissions and can access your files and the network. Members can read the tracked source files of the project and send them to their models. In all projects using auto mode, only drafts that pass independent review and meet the safety conditions can skip manual approval. You still decide on the merge.',
  允许免人工批准: 'Allow automatic approval',
  '自动模式会在这里停一次，等你批准。': 'Auto mode stops here once for your approval.',
  设置免人工批准: 'Set up automatic approval',

  // Progress
  正在起草: 'Drafting',
  正在独立审稿: 'Independent review of the draft',
  '正在核对批准条件': 'Checking approval conditions',
  正在检查改动前的测试: 'Testing the code before the change',
  正在实现: 'Implementing',
  正在修复: 'Repairing',
  正在复核: 'Reviewing',
  '自动修复 {attempt}/{limit}': 'Auto repair {attempt}/{limit}',
  '返工 {used}/{limit}': 'Repairs {used}/{limit}',
  '调用 {count} 次': 'Model calls: {count}',
  推进记录: 'Activity log',
  '模型与检查用时 {time}': 'Time for models and checks: {time}',
  由你批准: 'Approved by you',
  '自动批准 · {reviewer} 独立审稿通过，草案和基线未变，不含 CI 或部署配置':
    'Approved automatically · {reviewer} passed the draft, draft and base are unchanged, no CI or deployment files',
  '{id} 第 {number} 稿：{kind}': '{id}, attempt {number}: {kind}',
  '{reviewer}：{verdict}': '{reviewer}: {verdict}',
  '修复中 · 第 {number} 稿': 'Repairing · attempt {number}',
  '第 {number} 稿': 'Attempt {number}',

  // Review of the draft
  独立审稿: 'Independent review',
  审稿通过: 'Passed',
  通过并附建议: 'Passed with suggestions',
  建议修改: 'Changes suggested',
  '涉及 CI、发布或部署配置，只能由你批准。': 'Touches CI, release or deployment files, so only you can approve it.',
  '这份草案没有经过独立审稿：起草时未开自动模式，或没有第二个可确认的模型。':
    'This draft had no independent review: auto mode was off while it was written, or no second model could be identified.',
  '批准也包含任务内的自动返工：检查或复核未通过时，每项任务最多返工 {count} 次，仍不通过才交给你。':
    'Approval also covers automatic repairs. When checks or a review fail, the limit per task is {count}. After that the task comes back to you.',

  // Attempts
  '复核建议（不影响通过）': 'Reviewer suggestions (not blocking)',
  '尝试记录 · {count} 稿': 'Attempts · {count}',
  '已尝试 {attempts} 稿，本计划返工 {used}/{limit} 次。': 'Attempts so far: {attempts}. Repairs in this plan: {used}/{limit}.',
  完整日志: 'Full log',
  继续执行: 'Resume',
  '计划已停止 · 可以继续执行': 'Plan stopped · You can resume it',
  '计划未能继续 · 处理后可以继续执行': 'Plan could not go on · Resume it once the cause is fixed',
  '备注（可选）：重新写方案时的补充要求，继续执行不使用备注…':
    'Optional note for a rewrite. Resuming does not use it…',
  草案已生成: 'The draft is ready',

  // States and failures
  等待前置: 'Waiting on dependency',
  已中断: 'Interrupted',
  临时故障: 'Temporary failure',
  输出格式无效: 'Invalid output format',
  没有有效改动: 'No usable change',
  检查未通过: 'Checks failed',
  测试未通过: 'Tests failed',
  复核未通过: 'Review did not pass',
  检查脚本有误: 'Faulty check script',
  环境无法运行: 'Environment cannot run',
  额度不足: 'Out of quota',
  登录失效: 'Not signed in',
  安全检查未通过: 'Safety check failed',
} as const
