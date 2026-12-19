# Roundtable 1.2.0 · Linux 与 Windows 兼容

- 系统差异集中到 `src/platform.mjs`：PATH 按系统分隔符拼接并补充常见安装位置，Node、各家 CLI 与 Orca CLI 按系统查找。所有子进程都不经过 shell。Windows 上的 npm `.cmd` 包装和 `orca.cmd` 直接改为启动其脚本，模型文本不会经过 cmd.exe。
- MCP 启动器改为 `node -e`，按各系统的 Orca 用户数据目录定位已安装版本，在旧版 Node 上给出版本提示。
- .docx 改为插件内置解析，各系统通用。目录与团队文件对话框在 Windows 使用 PowerShell，在 Linux 使用 zenity 或 kdialog；浏览器授权使用 rundll32 或 xdg-open。Windows 上拒绝设备名和以点、空格结尾的路径，超长命令行会提示降低预算。
- Windows CI 发现并修复两处问题：Git 根目录检查未展开 8.3 短路径（如 RUNNER~1），以及 Node 22.13 的 lstat 在 Windows 上返回设备号 0，导致项目文件读取被拒。
- 测试辅助 `tests/fixtures.mjs` 让模拟 CLI 和 Word 样例跨平台可用，并修复了模拟 CLI 在 Node 22.13 上因顶层 await 失败、在 macOS 上退出过早截断输出的问题。新增 `verify-platform.mjs` 和 GitHub Actions `verify` 工作流，覆盖 Ubuntu、Windows、macOS 以及 Node 22.13 与最新 22.x，六项全部通过。

## Roundtable 1.1.0 · 市场版 MCP

- 市场版和 GitHub 安装版的清单加入可移植的 MCP 启动器。它在 Orca 数据目录中按 `plugins/kar1n1911.roundtable/current` 找到已安装版本，再依次在 Homebrew、/usr/local/bin 和 PATH 中寻找 Node。清单仍不含本机路径。更新后 Orca 会要求重新批准，新建会话后可用团队工具。
- 用户身份改为「用户」，不再使用写死的英文名。`rooms.db` 首次打开时把旧记录中的用户发言和任务归属改为新身份，只迁移一次。「用户」仍是保留名，成员不能使用。
- `verify-mcp.mjs` 检查启动器、HOME 回退、工具列表，以及缺失或过期安装时的报错；`verify-upgrade.mjs` 增加身份迁移检查。

## Roundtable 1.0.0 · 首个本机正式版

本版将 v0.20.0 的续研功能与研究工作流、材料导入、预算控制和断点恢复一起定版。发布范围为 macOS 上的 Orca 本机插件。源码包解压后先运行 `node configure.mjs` 生成当前机器的 Node 与 MCP 路径，再按 README 安装。

### 首版验收

- 自动回归覆盖 23 个验证脚本、20 项 Orca 测试、插件检查与 TypeScript 检查。涉及模型的常规回归主要使用模拟席位。
- 隔离房间实测使用 Claude 和 Codex 各独立作答一次，由 Claude 汇总。上轮综合报告含随机编号与两批数据，其他阶段另放干扰内容。本轮只问编号及总数。按明确的单行格式，终稿正确保留编号和 17+26=43，且未出现额外英文说明。该结果针对两席快速汇总；七席全流程使用模拟测试。
- 首次实测发现 CLI 文本夹带起草说明。研究阶段现在只接收 Claude 明确标记的终稿，缺少完整标记则进入失败恢复。自由文本的语言和排版仍可能波动，格式重要时请提供示例。
- 模拟长文验证了 32 KiB 输入预算、节选、跨房间拒绝、原稿不变及来源记录。后台集成测试覆盖续研发布、历史回查和 Markdown 导出。

本版保留旧报告。首次发布时增加来源关系表，无需重写旧报告。插件数据与登录状态仍在本机用户目录，源码包不包含这些数据。研究输出需要人工核实，计划批准和合并仍由用户控制。
