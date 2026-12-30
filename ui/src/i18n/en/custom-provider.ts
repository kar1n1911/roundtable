/** Adding, editing and removing custom providers. */
export const CUSTOM_PROVIDER = {
  添加自定义接入: 'Add custom provider',
  自定义: 'Custom',
  接入类型: 'Connection type',
  'OpenAI 兼容接口': 'OpenAI-compatible API',
  '自定义 CLI 工具': 'Custom CLI tool',
  快速模板: 'Templates',
  空白: 'Blank',
  '通用 Stdin 脚本': 'Generic stdin CLI',

  // Fields
  显示名称: 'Name',
  '标识 ID': 'ID',
  按名称自动生成: 'Follows the name',
  厂商分组: 'Vendor group',
  留空则与名称相同: 'Leave empty to use the name',
  '不同分组的模型可以互相复核。同一家的模型请填同一个分组。':
    'Models of different groups can review each other. Give models of one vendor the same group.',
  可执行程序或路径: 'Executable or path',
  参数模板: 'Arguments',
  '用空格分隔，含空格的参数加引号。{model} 会替换成模型，{prompt} 会替换成提示词；按命令行参数传入而没写 {prompt} 时，提示词附在最后。':
    'Separate with spaces and quote arguments that contain spaces. {model} becomes the model and {prompt} the prompt. When the prompt is passed as an argument and {prompt} is missing, it is added at the end.',
  提示词传入方式: 'Prompt passing',
  '标准输入（stdin）': 'Standard input (stdin)',
  命令行参数: 'Argument',
  '密钥的环境变量名（可选）': 'API key variable (optional)',
  本机服务通常不需要: 'Usually not needed for local servers',
  '模型列表（可选，用逗号分隔）': 'Models (optional, comma-separated)',
  '手动添加的模型（用逗号分隔）': 'Models added by hand (comma-separated)',
  留空则向服务查询: 'Leave empty to ask the server',
  可以稍后再选: 'You can choose it later',
  保存并检测: 'Save and check',
  '已添加 {name}': 'Added {name}',

  // Problems
  请填写显示名称: 'Enter a name',
  '标识需要 2 到 32 个字符，只用小写字母、数字、连字符和下划线，并以字母或数字开头':
    'The ID needs 2 to 32 characters: lowercase letters, digits, hyphens and underscores, starting with a letter or digit',
  '标识 {id} 已被使用，请换一个': 'The ID {id} is already used. Choose another one',
  '请填写以 http:// 或 https:// 开头的服务地址': 'Enter an endpoint URL that starts with http:// or https://',
  请填写可执行程序的名称或路径: 'Enter the name or path of the executable',
  请填写用来传递密钥的环境变量名: 'Enter the environment variable that passes the API key',
  参数里的引号没有成对: 'A quote in the arguments is not closed',

  // Existing custom providers
  '需要有效的 API 密钥。展开后填写并保存。': 'A valid API key is needed. Expand this card to enter it.',
  '{endpoint} 没有正常响应。请检查地址、密钥和服务状态，再点「重新检测」。':
    '{endpoint} did not answer as expected. Check the URL, the API key and the service, then choose Refresh.',
  移除此接入: 'Remove provider',
  '移除 {name}？它的设置和密钥会被删除，使用它的成员将无法回应。':
    'Remove {name}? Its settings and API key are deleted, and members that use it can no longer reply.',
  '已移除 {name}': 'Removed {name}',
} as const
