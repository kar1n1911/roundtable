/** Rules of the form for custom providers. Pure functions only; the engine checks everything again. */
import { type Message, t } from '../../i18n'
import type { ConfigureProviderInput, PromptMode } from '../../protocol/types'

export type CustomKind = 'http' | 'cli'

export interface CustomProviderForm {
  kind: CustomKind
  /** The template the form was filled from. */
  templateId: string
  name: string
  /** Null follows the name. */
  id: string | null
  /** Empty means the provider is a group of its own. */
  company: string
  baseUrl: string
  binaryPath: string
  argsText: string
  promptMode: PromptMode
  apiKeyEnv: string
  apiKey: string
  modelsText: string
  defaultModel: string
}

const EMPTY_FORM: CustomProviderForm = {
  kind: 'http',
  templateId: '',
  name: '',
  id: null,
  company: '',
  baseUrl: '',
  binaryPath: '',
  argsText: '',
  promptMode: 'stdin',
  apiKeyEnv: '',
  apiKey: '',
  modelsText: '',
  defaultModel: '',
}

export interface CustomTemplate {
  /** Also the provider ID, unless it is taken or the user changes the name. */
  id: string
  kind: CustomKind
  /** For the button, when it differs from the name that is filled in. */
  title?: string
  message?: Message
  values: Partial<CustomProviderForm>
}

const http = (id: string, name: string, company: string, baseUrl: string): CustomTemplate => ({
  id,
  kind: 'http',
  values: { name, company, baseUrl },
})

export const CUSTOM_TEMPLATES: readonly CustomTemplate[] = [
  http('openrouter', 'OpenRouter', 'OpenRouter', 'https://openrouter.ai/api/v1'),
  {
    id: 'deepseek',
    kind: 'http',
    values: {
      name: 'DeepSeek',
      company: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      modelsText: 'deepseek-reasoner, deepseek-chat',
      defaultModel: 'deepseek-reasoner',
    },
  },
  http('siliconflow', 'SiliconFlow', 'SiliconFlow', 'https://api.siliconflow.cn/v1'),
  http('ollama', 'Ollama', 'Local', 'http://127.0.0.1:11434/v1'),
  { ...http('vllm', 'vLLM Gateway', 'Local', 'http://127.0.0.1:8000/v1'), title: 'vLLM / LiteLLM' },
  { id: '', kind: 'http', message: '空白', values: {} },
  {
    id: 'opencode',
    kind: 'cli',
    values: {
      name: 'OpenCode',
      company: 'OpenCode',
      binaryPath: 'opencode',
      argsText: 'run -m {model}',
      promptMode: 'arg',
    },
  },
  {
    id: 'aider',
    kind: 'cli',
    values: {
      name: 'Aider',
      company: 'Aider',
      binaryPath: 'aider',
      argsText: '--model {model} --yes-always --message {prompt}',
      promptMode: 'arg',
    },
  },
  { id: '', kind: 'cli', message: '通用 Stdin 脚本', values: { argsText: '--model {model}' } },
]

/** Starts over, so a key typed for one service is never sent to another. */
export function formFromTemplate({ id, kind, values }: CustomTemplate): CustomProviderForm {
  return { ...EMPTY_FORM, kind, templateId: id, ...values }
}

export function blankForm(kind: CustomKind): CustomProviderForm {
  const blank = CUSTOM_TEMPLATES.find((template) => template.kind === kind && !template.id)
  return blank ? formFromTemplate(blank) : { ...EMPTY_FORM, kind }
}

/** Names the engine keeps for itself without listing them as providers. */
export const RESERVED_IDS: readonly string[] = ['orca-session', 'gemini', 'oauth']

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,31}$/
const MAX_ID_LENGTH = 32

export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+/, '')
    .slice(0, MAX_ID_LENGTH)
    .replace(/[-_]+$/, '')
  // Nothing useful is left of names in other scripts.
  return slug.length < 2 ? 'custom' : slug
}

function freeId(base: string, taken: ReadonlySet<string>): string {
  let candidate = base
  for (let number = 2; taken.has(candidate); number += 1) {
    const suffix = `-${number}`
    candidate = base.slice(0, MAX_ID_LENGTH - suffix.length) + suffix
  }
  return candidate
}

export function providerId(form: CustomProviderForm, taken: ReadonlySet<string>): string {
  if (form.id !== null) return form.id.trim()
  const template = CUSTOM_TEMPLATES.find(({ id, kind }) => id === form.templateId && kind === form.kind)
  const isUnchanged = template?.id && template.values.name === form.name
  return freeId(isUnchanged ? template.id : slugify(form.name), taken)
}

export function idProblem(id: string, taken: ReadonlySet<string>): string {
  if (!ID_PATTERN.test(id)) {
    return t('标识需要 2 到 32 个字符，只用小写字母、数字、连字符和下划线，并以字母或数字开头')
  }
  return taken.has(id) ? t('标识 {id} 已被使用，请换一个', { id }) : ''
}

export function parseModels(text: string): string[] {
  const models = text.split(/[,，、\n]+/).map((model) => model.trim())
  return [...new Set(models.filter(Boolean))]
}

/** Splits at spaces and line breaks. Quotes keep a token together; a backslash is just a character. */
export function parseArgs(text: string): string[] {
  const tokens: string[] = []
  let token: string | null = null
  let quote = ''
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = ''
      else token += char
    } else if (char === '"' || char === "'") {
      quote = char
      token ??= ''
    } else if (/\s/.test(char)) {
      if (token !== null) tokens.push(token)
      token = null
    } else {
      token = (token ?? '') + char
    }
  }
  if (quote) throw new Error(t('参数里的引号没有成对'))
  if (token !== null) tokens.push(token)
  return tokens
}

/** The reverse of `parseArgs`. */
export function formatArgs(args: string[]): string {
  const quoted = (arg: string) => {
    if (arg && !/[\s"']/.test(arg)) return arg
    if (!arg.includes('"')) return `"${arg}"`
    // Text next to a quoted part belongs to the same token.
    return arg
      .split(/(")/)
      .filter(Boolean)
      .map((part) => (part === '"' ? `'"'` : `"${part}"`))
      .join('')
  }
  return args.map(quoted).join(' ')
}

/** Throws the first problem the user has to fix. */
export function toConfigureInput(
  form: CustomProviderForm,
  taken: ReadonlySet<string>,
): ConfigureProviderInput {
  const label = form.name.trim()
  if (!label) throw new Error(t('请填写显示名称'))
  const id = providerId(form, taken)
  const problem = idProblem(id, taken)
  if (problem) throw new Error(problem)
  const apiKey = form.apiKey.trim()
  const common = {
    id,
    custom: true,
    label,
    company: form.company.trim() || label,
    kind: form.kind,
    enabled: true,
    customModels: parseModels(form.modelsText),
    defaultModel: form.defaultModel.trim() || null,
    ...(apiKey && { apiKey }),
  }
  if (form.kind === 'http') {
    const baseUrl = form.baseUrl.trim()
    if (!/^https?:\/\/\S+$/i.test(baseUrl)) throw new Error(t('请填写以 http:// 或 https:// 开头的服务地址'))
    return { ...common, baseUrl }
  }
  const binaryPath = form.binaryPath.trim()
  if (!binaryPath) throw new Error(t('请填写可执行程序的名称或路径'))
  const apiKeyEnv = form.apiKeyEnv.trim() || null
  if (apiKey && !apiKeyEnv) throw new Error(t('请填写用来传递密钥的环境变量名'))
  return { ...common, binaryPath, args: parseArgs(form.argsText), promptMode: form.promptMode, apiKeyEnv }
}
