/**
 * English for texts the engine writes in Chinese: errors, reasons, forecasts and built-in names.
 * `{0}` stands for a part that varies. Texts missing here are shown in Chinese, so a new engine
 * message never disappears. They come from `crates/`, mainly from `ensure!` and `bail!`.
 */
import { getActiveLocale } from './index'

const ENGINE_TEXTS: Record<string, string> = {
  // Requests and rooms
  '缺少 {0}': 'Missing {0}',
  '未知方法 {0}': 'Unknown method {0}',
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

export function translateEngineText(text: string): string {
  if (getActiveLocale() === 'zh') return text
  const exact = Object.hasOwn(ENGINE_TEXTS, text) ? ENGINE_TEXTS[text] : undefined
  if (exact) return exact
  for (const { pattern, english } of PATTERNS) {
    const match = pattern.exec(text)
    if (match) return english.replace(/\{(\d)\}/g, (_, index: string) => match[Number(index) + 1].replaceAll('、', ', '))
  }
  return text
}
