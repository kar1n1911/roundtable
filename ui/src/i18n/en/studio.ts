/** The studio: its single composer, the three kinds of project, and questions about stages. */
export const STUDIO = {
  工作台: 'Studio',
  过往记录: 'Records',

  // Rooms
  打开已有项目: 'Open project',
  新建空项目: 'New project',
  房间名: 'Room name',

  // Composer for the project
  分析项目: 'Analyze project',

  // Composer for one stage
  请先写下问题: 'Write a question first',

  // What a change recomputes
  '目标改变后，提案、约定、任务和统一结果全部重算':
    'A new goal recomputes everything: proposals, contract, work items and the unified result',
  '只重写这份提案，保留其他提案，再重算约定、任务和统一结果':
    'Rewrites only this proposal and keeps the others, then recomputes the contract, work items and unified result',
  '保留全部独立提案，重算约定、任务和统一结果':
    'Keeps every proposal and recomputes the contract, work items and unified result',
  '保留全部任务成果，只重新整合统一结果':
    'Keeps the results of all work items and only unifies them again',
  '只重算 {items} 和统一结果，保留提案、约定和其余 {count} 项任务':
    'Recomputes only {items} and the unified result. Keeps the proposals, the contract and the other work items ({count})',
  '只重算 {items} 和统一结果，保留提案和约定':
    'Recomputes only {items} and the unified result. Keeps the proposals and the contract',

  // Stages, their answers and revisions
  '{who} 的提案': 'Proposal by {who}',
  阶段问答解释: 'Stage explanations',
  '正在解释…': 'Explaining…',
  解释中: 'Explaining',
  '仍在解释，完成后会自动显示': 'Still explaining. The answer appears when it is ready',
  '{count} 条解释': 'Explanations: {count}',
  已修改: 'Modified',
  '修改自 {stage}': 'Modified at {stage}',
  查看修改前: 'View before the change',

  // An idea without a project
  从一个想法开始: 'Start from an idea',
  统一蓝图: 'Unified blueprint',
  '蓝图已收敛，还没有对应的项目': 'The blueprint has converged but has no project yet',
  '选一个目录，把蓝图变成真正的 Git 项目。': 'Choose a folder to turn the blueprint into a Git project.',
  落地创建为本地项目: 'Create local project from blueprint',
  落地为本地项目: 'Create a local project',
  '绝对路径，新目录或空目录': 'Absolute path of a new or empty folder',
  '会在此目录初始化 Git 仓库，写入并提交 BLUEPRINT.md，然后切换到新项目。':
    'Creates a Git repository in this folder, writes and commits BLUEPRINT.md, then opens the new project.',
  创建并打开: 'Create and open',
  '项目已创建，蓝图和收敛过程已带入': 'Project created with its blueprint and convergence history',

  // A project without runs
  '发现已有项目 · 尚未建立圆桌基线': 'Existing project detected · Not yet analyzed',
  先分析项目本身: 'Analyze this project',
  '多个模型只读分析架构和风险，收敛成一份项目基线。之后的目标都可以以它为起点。':
    'Several models read the project, analyze its architecture and risks, and converge on one baseline. Later goals can start from it.',
  '没有 Git 分支': 'No Git branch',
  '扫描到 {count} 个文件': 'Files scanned: {count}',
  技术栈清单: 'Manifests',
  顶层内容: 'Top level',

  // Deliveries and records
  转为代码实施计划: 'Execute as code plan',
  '用统一结果起草代码计划，批准后才会执行':
    'Drafts a code plan from the unified result. Nothing runs before you approve it',
  '（后文已省略）': '(The rest is left out)',
  '新的代码计划从工作台的统一结果发起。': 'New code plans start from a unified result in the studio.',
  修改这份草案: 'Change this draft',
  '这个房间没有过往记录。': 'This room has no earlier records.',
  '讨论记录 · {count} 条': 'Discussion · {count} messages',
  带到工作台继续: 'Continue in the studio',
  '基于这份研究继续。\n\n研究题目：{question}\n\n研究结论：\n{conclusion}':
    'Continue from this study.\n\nQuestion: {question}\n\nConclusions:\n{conclusion}',
} as const
