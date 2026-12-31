/** Texts of the window shell, the composer and the reading view. */
export const WORKBENCH = {
  新想法: 'New Idea',
  恢复上次草稿: 'Restore Previous Draft',
  新想法与项目: 'New idea and projects',
  以往想法: 'Earlier ideas',
  项目列表: 'Projects',
  点击重新连接后台: 'Click to reconnect to the daemon',
  '项目权限：{label}': 'Project permission: {label}',
  高级席位: 'Advanced seats',
  高级席位与项目权限: 'Advanced seats and project permission',
  '已连接的模型会自动参与，通常不用设置。只有想固定角色、型号或思考等级时，才在这里为当前项目指定席位。':
    'Connected models take part automatically, so there is usually nothing to set up. Add seats here only to fix roles, models or reasoning levels for this project.',
  '还没有指定席位。指定两个以上后，本项目只用这些席位。':
    'No seats yet. With two or more, this project uses only these seats.',
  '这里只供查阅。新的目标和提问从工作台输入。': 'For reading only. New goals and questions start in the studio.',

  代码执行计划: 'Code plan',
  '代码执行计划 v{version}': 'Code plan v{version}',
  查看与审批: 'Review and approve',
  查看计划: 'View plan',
  返回工作台: 'Back to studio',

  '点击任一步骤，查看原文、追问或修改': 'Click any step to read it, ask about it or change it',
  '关闭阶段详情（Esc）': 'Close stage details (Esc)',
  '已消解 {resolved} 处分歧 · {verified} 项分工核验': '{resolved} disagreements resolved · {verified} work items verified',
  '仍有异议 {count} 项': '{count} still disputed',
  '章节溯源 · {count} 节': 'Section lineage · {count} sections',
  参考文件: 'Reference files',

  '几个模型各自提案、互相质疑，收敛成一份蓝图。你确认之前，不会在磁盘上创建任何文件。':
    'Several models propose, challenge each other and converge on one blueprint. Nothing is written to disk until you confirm it.',
  一个把会议录音整理成待办的小工具: 'A small tool that turns meeting recordings into to-dos',
  给小团队用的轻量库存和订单系统: 'A light inventory and order system for small teams',
  一个比较多份合同差异的命令行程序: 'A command-line program that compares several contracts',

  '描述想做的东西：给谁用，解决什么问题': 'Describe what you want to build: who it is for and what it solves',
  '想重点了解什么？留空则分析整个项目，也可以直接写新目标':
    'What should the analysis focus on? Leave empty for the whole project, or write a new goal',
  '写下新目标，几个模型会独立作答，再收敛成一个结果':
    'Write a new goal. Several models answer independently, then converge on one result',
  会消耗所选模型账号的额度: 'Uses the quota of the selected model accounts',
  作为新目标执行: 'Run as a new goal',
  '正在收敛，切换项目不会中止。': 'Converging. Switching projects does not stop it.',
  '去连接 Claude / Codex': 'Connect Claude / Codex',
  '本房间使用自定的席位，点击修改': 'This project uses its own seats. Click to change them',
  '只有一个模型时，由它分饰两个角色互相质疑': 'A single model plays two roles that challenge each other',
  点击选择是否参与: 'Click to include or leave out',
  '添加参考文件（也可拖入，每个小于 32 KiB）': 'Add reference files (or drop them here, each under 32 KiB)',
  '移除 {name}': 'Remove {name}',
  '{name}：只支持文本和代码文件': '{name}: only text and code files are supported',
  '{name}：文件需小于 32 KiB': '{name}: the file must be smaller than 32 KiB',
  '{name}：不是 UTF-8 文本': '{name}: not UTF-8 text',
  '最多添加 {count} 个文件': 'You can add up to {count} files',

  '针对：{stage}': 'About: {stage}',
  不再针对此阶段: 'Stop talking about this stage',
  问题或修改要求: 'Question or change',
  '追问这一阶段，或写下想怎么改': 'Ask about this stage, or describe a change',
  '为什么这样取舍？': 'Why this trade-off?',
  '有哪些边界风险？': 'What are the edge-case risks?',
  '依据来自哪里？': 'What is this based on?',
  追问解释: 'Explain',
  按此修改重算: 'Modify and re-run',
  '修改：{impact}': 'Modify: {impact}',
  '{impact}。原来的结果会保留。': '{impact}. The previous result is kept.',
  '由一位成员只读作答，不改变结果（Enter）': 'One member answers read-only. The result does not change (Enter)',
} as const
