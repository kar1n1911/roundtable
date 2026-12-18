# Roundtable 开发交接

当前基线是 macOS Orca 插件 v1.0.0。此目录是源码根目录。用中文与用户沟通。完整安装流程、运行边界、角色和测试见 README.md。

## 产品与现有行为

- 多模型圆桌覆盖想法讨论、独立研究、交叉审查、生成计划、批准、并行实现、跨任务协调、复核和补丁交付。保留用户对计划执行和最终合并的控制。
- 模型、角色和运行环境独立，允许一家供应商多个席位。13 个团队模板在 templates 下，含 7 人团队。自动思考只在低中高之间选择，Max 必须手动设置。
- ChatGPT OAuth 独立于 Codex CLI。Claude 使用自定义系统提示词。Gemini 使用 agy。支持本地 HTTP 和绑定的 Orca 会话。
- 项目以目录区分，可以无项目。原生 CLI 在项目内使用原生文件工具，Word 等二进制文件交给成员自行处理。OAuth 和本地 HTTP 走插件文本接口。不要把所有入口统一改回临时空目录。
- 只读、工作区读写、完全访问按房间同步至 CLI。完全访问手动确认，重启恢复只读。批准后的执行使用隔离副本。不要把完整工作区权限带入任务复核。
- 最新修复包括旧后台导入检测、agy 非交互 Bash 确认被拒、权限同步、普通长回复全文保存与分页、失败退回本轮发言次数。界面的剩余次数指圆桌调度次数。

## 开发入口

- 连续研究见 src/continuation.mjs、src/core.mjs，验证用 node verify-continuation.mjs。仅在获准消耗模型额度时使用 --live。工作流模板见 src/workflows.mjs，验证用 node verify-workflows.mjs。研究材料提取与分片见 src/materials.mjs，验证用 node verify-materials.mjs 及 node verify-research.mjs。主页面见 src/studio.ts 与 Roundtable.roundtable，侧栏保留权限及审批。MCP 团队入口见 src/team-tools.mjs，研究预算见 src/research-budget.mjs。恢复与节选验证运行 node verify-recovery.mjs。

- 面板和请求在 src/panel.tsx、src/protocol.ts 和 src/worker.mjs。background.mjs 与 src/bus.mjs 管理本机调度进程。src/team.mjs 调度席位，src/core.mjs 保存房间事件。
- 运行时与权限见 src/runtime.mjs、src/cli-permissions.mjs、src/permissions.mjs、src/agy.mjs。研究和执行见 src/research.mjs、src/plans.mjs、src/build.mjs 和 src/collaboration.mjs。
- 从本目录运行 node configure.mjs 更新 src/paths.mjs 与 orca-plugin.json 的本机绝对路径。运行 orca plugin types . --json 生成 .orca 类型。机器路径不适合发布。
- 快速回归用 node verify-long.mjs、node verify-agy.mjs、node verify-native.mjs、node verify-service.mjs、orca plugin check . --json、orca plugin test . --json。verify 脚本主要用模拟成员。不要将模拟测试当作真实模型验收。
- 数据和登录信息在用户主目录的 .orca-roundtable 中，由本机各版本共用，不随项目复制。不要把凭据、数据库或私有讨论记录提交到仓库。更换运行插件前先确认没有进行中的工作，再停止旧后台、从此目录重新加载，并在 Orca 确认权限。
- 上次完整回归通过，包括 20 项面板和 Worker 测试。真实 agy 在用户工作区的权限和长回复仍待实际使用验证。迁移副本本身不会切换已有 Orca 实例。
