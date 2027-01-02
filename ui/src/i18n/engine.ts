/**
 * English for texts the engine writes in Chinese: errors, reasons, forecasts and built-in names.
 * `{0}` stands for a part that varies. Texts missing here are shown in Chinese, so a new engine
 * message never disappears. They come from `crates/`, mainly from `ensure!` and `bail!`.
 */
import { QUOTA_TEXTS } from './engine-quota'
import { getActiveLocale } from './index'

const ENGINE_TEXTS: Record<string, string> = {
  ...QUOTA_TEXTS,

  // Projects and stages
  请先打开有效的项目目录: 'Open a valid project folder first',
  蓝图尚未完成: 'The blueprint is not finished',
  没有已完成的蓝图: 'There is no finished blueprint',
  已有同名运行: 'This run already exists',
  修订要求不能为空: 'Describe the change first',
  问题不能为空: 'Write a question first',
  请选择已结束的运行: 'Choose a run that has ended',
  请选择运行和阶段: 'Choose a run and a stage',
  暂无已提交提案: 'There are no submitted proposals',
  工作项尚未完成: 'The work items are not finished',
  提案席位不可用: 'The member of this proposal is not available',
  没有该提案: 'The proposal was not found',
  没有该工作项: 'The work item was not found',
  阶段类型或编号无效: 'The stage is not valid',
  没有空闲节点: 'No member is available',
  解释为空: 'The model did not answer',
  没有可用节点: 'No members are available',
  该房间已有运行中的任务: 'A run is already in progress in this room',

  // Requests and rooms
  '缺少 {0}': 'Missing {0}',
  '未知方法 {0}': 'Unknown method {0}',
  没有已连接的模型: 'No models are connected',
  无效房间: 'Invalid room',
  无效名称: 'Invalid name',
  无效正文: 'Invalid text',
  限4000字符: 'The limit is 4,000 characters',
  房间忙: 'The room is busy',
  状态或身份不允许此操作: 'The state of the task or your role does not allow this',
  需要本地绝对路径: 'An absolute local path is required',
  目录非空: 'The folder is not empty',
  目录无效: 'The folder is not valid',

  // Members and providers
  名称无效或重复: 'The name is invalid or already used',
  找不到成员: 'The member was not found',
  成员已移除: 'The member was removed',
  成员重名: 'A member with this name already exists',
  成员重名或名称无效: 'A member name is invalid or used twice',
  模板无效: 'The team file is not valid',
  没有可用模型: 'No models are available',
  未知供应商: 'Unknown provider',
  'providers.local.json 格式无效': 'providers.local.json is not valid',
  无效的服务地址: 'The endpoint URL is not valid',
  密钥格式无效: 'The API key is not valid',
  模型列表无效: 'The model list is not valid',
  供应商已移除: 'The provider was removed',
  只能删除自定义供应商: 'Only custom providers can be removed',
  '自定义供应商 ID 无效或已保留': 'The provider ID is not valid or is reserved',
  缺少名称: 'The name is missing',
  缺少服务地址: 'The endpoint URL is missing',
  缺少程序路径: 'The path of the program is missing',
  不安全的密钥环境变量: 'This environment variable cannot be used for an API key',
  '需要配置 API Key': 'An API key is needed',
  'CLI 调用失败 {0}': 'The CLI failed: {0}',
  供应商已停用: 'The provider is disabled',
  配置的程序不可用: 'The configured program cannot be run',
  '未安装 CLI': 'The CLI is not installed',
  '未登录 {0}': 'Not signed in to {0}',
  连接探测超时: 'The connection check timed out',
  '连接测试超过 25 秒': 'The connection test took more than 25 seconds',
  '已连接，0 个模型': 'Connected, but no models are available',
  端口无效: 'The port is not valid',
  模型格式错误: 'The model list has an unexpected format',
  没有回复: 'The model did not reply',
  'Codex 会话失败': 'The Codex session failed',
  '没有收到 Codex 终稿': 'No final text was received from Codex',
  供应商不可用: 'The provider is not available',
  '本地 HTTP': 'Local HTTP',
  'Orca 会话': 'Orca session',
  '使用 CLI 默认模型或手动输入': 'Use the default model of the CLI, or enter one',
  '无法查询 agy 模型': 'Could not list the agy models',
  登录已过期: 'The login has expired',
  未登录: 'Not signed in',
  未加载模型: 'No model is loaded',
  无可用模型: 'No model is available',
  '{0} 调用失败 {1}': 'The call to {0} failed: {1}',
  额度不足: 'Not enough quota',
  空回复: 'The model returned an empty reply',
  缺少终稿: 'The reply has no final text',
  终稿不完整: 'The final text is incomplete',
  未收到完整终稿: 'No complete final text was received',
  已取消: 'Cancelled',

  // Studies
  '至少需要两位保留额度达到 25% 的成员': 'At least two members with 25% of their quota left are needed',
  指定成员不可用或额度不足: 'A chosen member is unavailable or low on quota',
  研究问题无效: 'The question is empty or too long',
  题目和材料名称超出预算: 'The question and file names exceed the input budget',
  请填写追问: 'Write your follow-up question',
  材料不足: 'Not enough materials for this workflow',
  轮次已变化: 'A different round is running now',
  没有在研任务: 'No study is running',
  研究已结束: 'The study has ended',
  未找到公开稿件: 'No published documents were found',
  工作流字段无效: 'A workflow field is empty or too long',
  重名模板: 'A template with this name already exists',
  内置模板不能覆盖: 'Built-in templates cannot be replaced',
  '每房间最多 30 个模板': 'A room can hold up to 30 templates',
  '按{0}能力和剩余额度选择 {1}，覆盖 {2} 家，由 {3} 综合。':
    'Selected {1} by skill and remaining quota. Companies covered: {2}. {3} writes the report.',

  // Built-in workflows
  论文审查: 'Paper review',
  论文正文: 'The text of the paper',
  项目审计: 'Project audit',
  项目目录或源码: 'A project folder or source code',
  实验设计: 'Experiment design',
  可附研究计划: 'You can attach a research plan',
  文档编写: 'Document writing',
  可附模板或初稿: 'You can attach a template or a first draft',

  // Plans
  请先关联项目: 'Open a project first',
  项目不符: 'The project does not match',
  正在研究: 'A study is running',
  计划正在运行: 'A plan is running',
  没有计划: 'There is no plan',
  没有架构师: 'No member is available to draft the plan',
  没有可用执行者: 'No member is available to do the work',
  没有可用复核者: 'No member is available to review the work',
  执行者额度不足: 'The worker is low on quota',
  复核者额度不足: 'The reviewer is low on quota',
  '额度不足，等待重置': 'Not enough quota. Wait for the reset',
  草案已变化: 'The draft has changed',
  计划已变化: 'The plan has changed',
  基线已变化: 'The repository has new commits since the draft',
  不能修改此计划: 'This plan cannot be changed',
  起草已停止: 'Drafting was stopped',
  起草已停止或被替换: 'Drafting was stopped or replaced',
  计划已停止: 'The plan was stopped',
  想法无效: 'The idea is empty or too long',
  不支持的测试命令: 'Unsupported test command',
  '预计 {0} 分钟': 'About {0} minutes',
  '计划需包含目标和 1–24 项任务': 'A plan needs a goal and 1 to 24 tasks',
  '依赖缺失、重复任务或循环依赖': 'Dependencies are missing, repeated or circular',
  任务说明不完整: 'A task description is incomplete',
  '并行读写冲突 {0} 与 {1}': 'Tasks {0} and {1} use the same files without depending on each other',
  '非法路径 {0}': 'Path not allowed: {0}',
  '保留路径 {0}': 'Reserved path: {0}',
  '禁止符号链接 {0}': 'Symbolic links are not allowed: {0}',
  '越界修改 {0}': 'Changed a file outside the task: {0}',
  没有交付修改: 'The worker made no changes',
  '契约检查未通过 {0}': 'Check failed: {0}',
  检查脚本语法错误: 'A check script has a syntax error',
  '{0} 测试未通过': 'The {0} tests failed',
  '复核未通过 {0}': 'Review rejected: {0}',
  不能丢弃依赖项: 'Other tasks depend on this one',
  没有阻塞任务: 'No task is blocked',
  不可合入: 'This plan cannot be merged',
  已合入: 'Already merged',
  接收分支变化: 'A different branch is checked out now',
  交付提交变化: 'The delivered commit has changed',
  工作区不干净: 'The working tree has uncommitted changes',

  // Automatic mode
  '没有独立模型，需人工批准': 'No independent model for a review, so you have to approve',
  '已记录原有失败，交付前须全部通过': 'Recorded the failures that were there before. All tests must pass before delivery',
  '草案校验：{0}': 'Draft check: {0}',
  '基线预检失败：{0}': 'The tests before the change could not pass: {0}',
  '{0} 无法运行：{1}': '{0} cannot run: {1}',
  '检查缺少依赖：{0}': 'A check is missing a dependency: {0}',
  '检查脚本语法错误：{0}': 'A check script has a syntax error: {0}',
  '检查脚本语法错误：': 'A check script has a syntax error:',
  '检查缺少依赖：': 'A check is missing a dependency:',
  '第 {0} 稿未通过：{1}': 'Attempt {0} did not pass: {1}',
  '连续两次无进展：{0}': 'No progress in two attempts: {0}',
  复核格式无效: 'The review has no valid verdict',
  不得移除已有测试脚本: 'Existing test scripts must not be removed',
  '自动模式已关闭，等待继续': 'Auto mode was turned off. Resume when you are ready',
  本次授权的返工预算已耗尽: 'All approved repairs are used up',
  等待前置任务: 'Waiting for other tasks',
  工作树已变化: 'The worktree of the plan has changed',
  交付分支已变化: 'The delivery branch has changed',
  交付分支不存在: 'The delivery branch no longer exists',
  审稿成员已变化: 'The members of the review have changed',
  自动批准需要干净的项目分支: 'Automatic approval needs a branch without uncommitted changes',
  自动批准已关闭: 'Automatic approval was turned off',
  计划执行权已变更: 'Another process took over the plan',
  请先恢复中断的计划: 'Resume the interrupted plan first',

  // Convergence runs
  已有运行中的任务: 'A run is already in progress',
  没有运行中的任务: 'No run is in progress',
  目标不能为空: 'The goal is empty',
  至少选择一个节点: 'Choose at least one member',
  工作目录无效: 'The project folder is not valid',
  用户取消: 'Stopped by the user',
  '控制面进程已退出，运行中断': 'The control plane exited, which cut the run off',
  所有节点均不可用: 'No member is available any more',
  没有可调度的任务: 'No work can be scheduled',
  '调用超过 {0} 秒': 'The call took longer than {0} seconds',
  空响应: 'The answer was empty',
  缺少审阅结论: 'The review has no verdict',
  审阅结论无效: 'The verdict of the review is not valid',
  缺少争议裁决: 'The contract leaves disputes open',
  依赖成环或引用了未知任务: 'Dependencies are circular or name an unknown item',
  任务重复或字段为空: 'A work item is repeated or incomplete',
  缺少工作成果: 'The draft is empty',
  缺少交付内容或来源: 'The result is incomplete or has no sources',
  开始独立提案: 'Independent proposals started',
  匿名交叉审阅: 'Anonymous cross-review',
  综合提案及分歧: 'Combining proposals and disputes',
  整合全部已复核成果: 'Combining all reviewed work',
  统一交付已完成: 'The unified result is ready',
  '仅剩一个节点，使用独立会话自审': 'Only one member is left, so it reviews in a separate session',

  // External tools and team presets
  '已有 Roundtable 配置': 'Roundtable is already configured',
  配置已变化: 'The configuration changed meanwhile. Try again',
  配置格式错误: 'The configuration file is not valid',
  '{0} 单入口': '{0} only',
  '混合 · {0}': 'Mixed · {0}',
  '7 人 · {0} 单入口': '7 members · {0} only',
  '7 人 · 联合研发 · 纯云端': '7 members · Joint development · cloud only',
  '7 人 · 联合研发 + 本地助手': '7 members · Joint development + local assistant',
  '7 人 · {0}': '7 members · {0}',
}

/** Texts with a varying part, as patterns. The first match wins, so specific ones come first. */
const PATTERNS = Object.entries(ENGINE_TEXTS)
  .filter(([source]) => source.includes('{0}'))
  .sort(([left], [right]) => right.length - left.length)
  .map(([source, english]) => {
    const literal = source.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
    return { pattern: new RegExp(`^${literal.replace(/\{\d\}/g, '([^]+?)')}$`), english }
  })

/** Lists and dates inside a varying part. */
const englishPart = (text: string): string => text.replaceAll('、', ', ').replace(/(\d+) 月 (\d+) 日/g, '$1/$2')

export function translateEngineText(text: string): string {
  if (getActiveLocale() === 'zh') return text
  const exact = Object.hasOwn(ENGINE_TEXTS, text) ? ENGINE_TEXTS[text] : undefined
  if (exact) return exact
  for (const { pattern, english } of PATTERNS) {
    const match = pattern.exec(text)
    if (match) return english.replace(/\{(\d)\}/g, (_, index: string) => englishPart(match[Number(index) + 1]))
  }
  return text
}
