/** Work that waits for quota, resting accounts and the setting. */
export const QUOTA = {
  等待额度: 'Waiting for quota',
  '{who} 额度已用完': '{who} is out of quota',
  '{who} 余额不足': '{who} is out of credit',
  正在继续: 'Resuming',

  // When it goes on
  '从保留的进度接着做。': 'Picking up from the saved progress.',
  '需要你决定如何继续。': 'You have to decide how to go on.',
  '约 {time} 自动继续。': 'Resumes automatically around {time}.',
  '没有给出重置时间，约 {time} 再试一次。': 'No reset time was given. Next attempt around {time}.',
  '自动继续已关闭。': 'Automatic resuming is off. ',
  '没有给出重置时间，需要你点击继续。': 'No reset time was given. Resume it yourself.',
  '额度应已恢复，点击继续即可。': 'The quota should be back. You can resume now.',
  '约 {time} 恢复，届时需要你点击继续。': 'Quota returns around {time}. Resume it yourself then.',

  // What was kept
  '已保留：{items}': 'Kept: {items}',
  已写好的草案: 'the finished draft',
  '子任务 {task} 的实现，检查和测试已通过，待复核':
    'the implementation of task {task}, which passed checks and tests and waits for review',
  '子任务 {task} 的部分修改': 'partial changes of task {task}',
  本阶段已交的稿件: 'the answers submitted in this stage',
  已提交的提案: 'the submitted proposals',
  互评意见: 'the critiques',
  已有的任务成果: 'the finished work so far',

  // Decisions
  立即继续: 'Resume now',
  停止等待: 'Stop waiting',
  '不再自动继续，已完成的部分保留，可以随时手动继续':
    'Turns off automatic resuming for this work. What is finished is kept, and you can resume at any time',
  换成员: 'Replace member',
  '换成员…': 'Replace member…',
  换成员并继续: 'Replace and resume',
  '{who}（冷却中）': '{who} (cooling down)',
  '由 {member} 接手 {who} 未完成的步骤并立即继续？': 'Let {member} take over the unfinished step of {who} and resume now?',
  '子任务 {task} 会从头实现，已有的修改不保留。': ' Task {task} starts over, and its changes so far are discarded.',
  取消运行: 'Cancel run',
  '取消这次运行？已完成的步骤仍可查看，但不会再继续。':
    'Cancel this run? Finished steps stay readable, but the run cannot be resumed.',
  取消等待并开始: 'Cancel it and start',
  '有一次收敛正在等待额度。开始新的运行会取消它，已完成的部分不再继续。':
    'A convergence run is waiting for quota. Starting a new one cancels it, and it cannot be resumed.',
  '当前代码计划正在等待额度。起草新计划会取消它，未完成的部分不再继续。':
    'The current code plan is waiting for quota. Drafting a new one cancels it, and it cannot be resumed.',

  // Runs and studies
  '{names} 因额度不足缺席，结果中没有它们后续的独立意见。':
    'Absent for lack of quota: {names}. The result lacks their later independent opinions.',
  '{who} 额度已用完，需要你处理': '{who} is out of quota and needs your decision',
  '约 {time} 恢复': 'back around {time}',
  '约 {time} 再试': 'next attempt around {time}',

  // Accounts and the setting
  额度冷却中: 'Out of quota',
  余额不足: 'Out of credit',
  'Gemini 模型': 'Gemini models',
  其他模型: 'Other models',
  '额度恢复后自动继续（6 小时内）': 'Resume automatically when quota returns (within 6 hours)',
  '对所有项目生效，默认开启。起草、计划、收敛和研究因额度中断后，从保留的进度接着做，不扩大已批准的范围。恢复时间超过 6 小时，或项目、计划、成员有变化时，等你点击继续。':
    'Applies to all projects and is on by default. Drafts, plans, convergence runs and studies that ran out of quota pick up from the saved progress, within what you approved. If the quota takes more than 6 hours to return, or the project, plan or members changed, the work waits for you.',
} as const
