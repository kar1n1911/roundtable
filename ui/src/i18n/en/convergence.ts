/** Convergence runs: goal, flow graph, unified result and evidence. */
export const CONVERGENCE = {
  '收敛 · 统一': 'Convergence',
  收敛中: 'Converging',
  '正在读取收敛记录…': 'Loading convergence runs…',

  // Goal and seats
  把多个模型的意见收敛成一个结果: 'Turn the views of several models into one result',
  '成员先独立提案，再匿名互评、消解分歧，然后分工执行并互相复核，最后合成一份结果。':
    'Members first propose independently, review each other anonymously and settle their disagreements. Then they share the work, check it and write one result.',
  '将由 {seats} 参与。': 'Taking part: {seats}.',
  '本房间还没有可用的成员。': 'This room has no available members yet.',
  运行记录: 'Saved runs',
  参与成员: 'Members taking part',
  目标: 'Goal',
  请先写下目标: 'Write a goal first',
  '写下目标，成员会独立作答，再收敛成一个结果':
    'Describe a goal. Members answer independently, then converge on one result',
  '使用当前项目和本房间的成员，会消耗对应账号的额度。':
    'Uses the current project and the members of this room, and spends the quota of their accounts.',
  开始收敛: 'Start convergence',
  停止运行: 'Stop run',
  '运行进行中，可以切换页面或项目，不会中止。':
    'The run is in progress. It continues when you switch pages or projects.',

  // Phases
  未开始: 'Not started',
  独立提案: 'Proposals',
  收敛分歧: 'Converge',
  执行任务: 'Work items',
  统一结果: 'Unified result',
  未完成: 'Not completed',
  就绪: 'Ready',
  不可用: 'Unavailable',
  作答中: 'Writing',
  已提交: 'Submitted',
  失败: 'Failed',
  等待提案: 'Waiting for proposals',
  互相评审: 'Reviewing',
  合成约定: 'Synthesizing',
  已达成约定: 'Ratified',
  撰写中: 'Writing',
  咨询同伴: 'Asking a peer',
  同伴复核: 'Peer reviews',
  退回修改: 'Sent back',
  等待任务: 'Waiting for work',
  统一中: 'Unifying',

  // Flow graph
  收敛过程: 'How the result converged',
  '实线是结果的流向，虚线是成员之间的提问。点击任一步骤查看原文。':
    'Solid lines carry results, dashed lines are questions between members. Select a step to read it.',
  分工与复核: 'Work and review',
  '评审 {count} 份': 'Reviews: {count}',
  '消解分歧 {count} 处': 'Resolved: {count}',
  '共 {count} 节': 'Sections: {count}',
  没有产出: 'No result',
  '退回修改 {count} 次': 'Times sent back: {count}',
  复核者仍有异议: 'Reviewer still disagrees',

  // Result
  '所有任务完成复核后，统一结果会出现在这里。':
    'The unified result appears here once every work item has been reviewed.',
  '这次运行没有产出统一结果。流程图和协调事件里可以看到停在哪一步。':
    'This run ended without a unified result. The graph and the events show where it stopped.',
  提案: 'proposals',
  互评: 'critiques',
  消解分歧: 'disputes resolved',
  集成任务: 'items integrated',
  其中跨公司: 'cross-company',
  仍有异议: 'still contested',
  分歧消解对照表: 'How disagreements were resolved',
  '这次运行没有需要消解的分歧。': 'This run had no disagreements to resolve.',
  议题: 'Topic',
  各方立场: 'Positions',
  统一决定: 'Decision',
  '达成一致的 {count} 点': 'Points of agreement: {count}',
  '由 {who} 统一': 'Unified by {who}',
  统一结果已复制: 'Unified result copied',
  章节溯源: 'Where each section comes from',
  来源任务: 'Source items',
  复核通过: 'Verified by',
  涉及分歧: 'Settled disputes',

  // Handing over to a plan
  转为实施计划: 'Draft plan',
  '把目标和结论填入计划，由你确认后起草':
    'Fills the goal and the conclusion into the plan page. You start the draft there',
  请先处理当前计划: 'Finish the current plan first',
  收敛结论: 'Converged conclusion:',
  '计划页还有未提交的想法，用收敛结论替换它？':
    'The plan page has an idea you have not submitted. Replace it with the converged conclusion?',
  替换: 'Replace',

  // Evidence
  中间流程详情: 'Evidence for the selected step',
  '这一步还没有内容。': 'Nothing from this step yet.',
  开始: 'Started',
  结束: 'Finished',
  用时: 'Duration',
  格式: 'Format',
  统一者: 'Unified by',
  原文: 'Full text',
  对比提案: 'Compare proposals',
  核心主张: 'Thesis',
  建议的任务: 'Proposed tasks',
  盲审互评: 'Blind critiques',
  认同: 'Agrees',
  异议: 'Disputes',
  共同约定: 'Shared contract',
  '由 {who} 合成': 'Synthesized by {who}',
  范围: 'Scope',
  任务约定: 'Contract',
  向同伴提问: 'Questions to peers',
  等待回答: 'Waiting for an answer',
  撰写与复核: 'Drafts and reviews',
  '第 {count} 稿': 'Draft {count}',
  跨公司: 'Cross-company',
  等待复核: 'Waiting for review',
  '协调事件 {count} 条': 'Reconcile events: {count}',
} as const
