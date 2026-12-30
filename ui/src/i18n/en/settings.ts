/** The settings dialog and the connection state of the providers. */
export const SETTINGS = {
  '设置（{shortcut}）': 'Settings ({shortcut})',
  关闭设置: 'Close settings',
  '模型与 CLI': 'Providers',
  '外部 MCP': 'MCP integrations',
  接入设置: 'Manage connections',
  '查看哪些 CLI 已连接，以及如何接入其他模型': 'See which CLIs are connected and how to add others',

  // Title bar and palette
  '模型与 CLI：{status}': 'Providers: {status}',
  '{count} 个已连接': '{count} connected',
  '未连接 CLI': 'Connect CLI',
  '正在检测 CLI': 'Checking CLIs',
  '无法检测 CLI': 'CLI check failed',
  '打开设置，查看如何登录或安装': 'Open the settings to see how to sign in or install one',
  '打开设置：模型与 CLI 接入': 'Settings: Providers & CLIs',
  '检测所有 CLI 连接状态': 'Refresh CLI connections',

  // Provider list
  '已连接 {n} / {total} 个模型入口': '{n} of {total} providers connected',
  '正在检测本机的 CLI 和登录状态…': 'Looking for CLIs and their logins on this machine…',
  '检测中…': 'Checking…',
  重新检测: 'Refresh',
  可接入与未连接: 'Available, not connected',
  '还没有连接任何模型。按下面的提示登录或安装其中一个即可开始。':
    'Nothing is connected yet. Sign in to or install one of the providers below to start.',
  已连接: 'Connected',
  待登录: 'Sign-in required',
  未安装: 'Not installed',
  未启动: 'Unreachable',
  已停用: 'Disabled',
  '{count} 个可用模型': 'Models: {count}',

  // How to connect
  '已找到 {path}，还没有登录。在终端运行下面的命令，完成后点「重新检测」。':
    'Found {path}, but it is not signed in. Run this command in a terminal, then choose Refresh.',
  '还没有登录，圆桌目前没有它的登录命令。':
    'Not signed in. Roundtable has no login command for this provider yet.',
  没有响应: 'No answer',
  '程序没有及时响应。可以点「重新检测」再试一次。':
    'The program did not answer in time. Choose Refresh to try again.',
  复制登录命令: 'Copy login command',
  '没有找到这个程序。安装后点「重新检测」；装在 PATH 之外时，展开后填写程序路径。':
    'The program was not found. Install it and choose Refresh. If it is installed outside PATH, expand this card and enter its path.',
  复制安装方法: 'Copy install instructions',
  '{endpoint} 没有响应。启动服务后点「重新检测」。': '{endpoint} does not answer. Start the server, then choose Refresh.',
  '服务没有响应。启动后点「重新检测」。': 'The server does not answer. Start it, then choose Refresh.',
  '已停用，圆桌不会调用它。': 'Disabled. Roundtable does not call it.',
  复制命令: 'Copy command',
  已复制: 'Copied',

  // Connection test
  测试连接: 'Test connection',
  '测试中…': 'Testing…',
  '发送一条很短的消息，会消耗少量额度': 'Sends a very short message and uses a little quota',
  '正在等待模型回复…': 'Waiting for the model to reply…',
  '（“{reply}”）': ' (“{reply}”)',
  '测试没有通过，但后台没有说明原因': 'The test failed, and the daemon gave no reason',

  // Details and settings of a provider
  未检测到: 'Not detected',
  程序路径: 'Binary path',
  版本: 'Version',
  登录方式: 'Auth method',
  账号: 'Account',
  登录有效期: 'Session expires',
  '{time}（已过期）': '{time} (expired)',
  服务地址: 'Endpoint URL',
  启用这个入口: 'Enable this provider',
  默认使用的模型: 'Default model',
  留空使用该入口自己的默认模型: 'Leave empty for the provider’s own default',
  可选模型: 'Models offered',
  点击隐藏: 'Click to hide',
  点击显示: 'Click to show',
  '这个入口没有提供模型列表，可以直接填写模型 ID。':
    'This provider does not list its models. You can enter a model ID above.',
  自定义程序路径: 'Custom binary path',
  '改回从 PATH 查找': 'Reset to PATH',
  恢复默认: 'Reset',
  保存: 'Save',
  'API 密钥（可选）': 'API key (optional)',
  已保存: 'Saved',
  未设置: 'Not set',
  保存密钥: 'Save key',
  清除: 'Clear',

  // MCP page in Orca
  'Orca 插件已自带圆桌的 MCP 服务，不需要另外接入。':
    'The Orca plugin already includes Roundtable’s MCP server. Nothing else to connect.',
  '其他工具可以把下面的命令登记为 stdio MCP 服务：':
    'Other tools can register this command as a stdio MCP server:',
} as const
