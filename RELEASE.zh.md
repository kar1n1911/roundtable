# 2.0 发版验收清单

English: [RELEASE.md](RELEASE.md)

适用于 `app-v*` 标签发布的应用和引擎。命令的说明见[测试与发布](docs/testing-and-release.zh.md)。

发布需要用户授权。逐项完成后再打标签，未做的项目写进发布说明。

本次验收目标为 `2.0.0-alpha.5`，对应的应用标签为 `app-v2.0.0-alpha.5`。

## 1. 代码

- [ ] 版本号已在[全部位置](docs/testing-and-release.zh.md#版本号)更新，锁文件同步。
- [ ] `cargo test --workspace --locked` 通过。
- [ ] `cargo clippy --workspace -- -D warnings` 没有警告。
- [ ] `swift test --package-path hosts/macos` 通过，构建没有警告。
- [ ] `npm run typecheck:ui`、`npx tsc -p tsconfig.json`、`npm run build:ui` 通过。
- [ ] `cargo test --manifest-path hosts/desktop/Cargo.toml --locked` 通过。
- [ ] `node --test` 通过，1.x 插件没有受影响。
- [ ] 已提交的文件中没有本机路径、凭据和数据库。
- [ ] 当前提交的 `verify` 工作流通过。
- [ ] 手动触发一次 `release-desktop`，两个平台都构建成功。

## 2. 引擎与命令行

用锁定依赖的工作区测试验证 9 个 crate。确认 11 个 MCP 工具中包含 `converge`。在两套界面中分别打开新想法、没有运行记录的项目和已有记录的项目。选择一条记录，从成果章节追溯到已复核的任务，追问该任务，再修改重算。

使用临时数据目录。

- [ ] `roundtable status` 在后台运行时显示 `online: true`，退出后显示 `false`。
- [ ] 用 Ctrl+C 或 `SIGTERM` 停止后可以立即重新启动。`SIGKILL` 之后，6 秒内启动提示「后台已运行」。
- [ ] 同一数据目录的第二个后台被拒绝。
- [ ] `roundtable web --open` 打开页面，目标收敛、阶段追问、修改重算和席位设置正常。
- [ ] 后台重启后，项目权限恢复为只读。
- [ ] 获准使用模型额度时，用两家公司的模型完成一轮研究和一个单任务计划。

## 3. macOS 应用

使用打包后的 `Roundtable.app`，不要用源码目录中的可执行文件。

- [ ] `codesign --verify --deep --strict dist/macos/Roundtable.app` 通过。
- [ ] 从 DMG 拖入「应用程序」后，从访达启动，能找到 `claude`、`codex` 等命令行。
- [ ] 引擎自动启动。端口 4317 被其他程序占用时仍能使用。
- [ ] 关闭窗口后留在菜单栏，点 Dock 图标能重新打开。
- [ ] 退出应用后，自己启动的引擎随之结束。有工作在进行时会先询问。
- [ ] 四种风格切换后，工作台、抽屉、代码计划、过往记录、设置、弹窗和系统控件的颜色都正确。
- [ ] 菜单栏弹窗、⌘K 命令面板、拖入文件夹和文件、完全访问确认和系统通知正常。
- [ ] 发布说明写明签名状态、支持的芯片和 macOS 版本。

## 4. Windows 桌面版

- [ ] `Roundtable_x64-setup.exe` 不需要管理员权限即可安装，`.msi` 能安装和卸载。
- [ ] 从上一个版本覆盖安装后，数据保留。
- [ ] 关闭窗口后留在托盘，托盘菜单的状态正确，「退出」能结束进程。
- [ ] 四种风格下，工作台、代码计划、过往记录和设置显示正常。
- [ ] 外部客户端能以 `roundtable-desktop mcp` 连接。

## 5. MCP 与权限边界

- [ ] `tools/list` 返回 11 个工具，没有批准计划、决定受阻任务和合并的工具。
- [ ] `permission` 与房间权限不一致时报错，房间权限不变。
- [ ] `roundtable` 工具不能冒用「用户」和已有成员的名字，不能收回或关闭任务。
- [ ] 一键写入 Claude Code、Codex 和 Cursor 时，保留原有设置，重复写入不产生重复条目。在临时主目录中测试。
- [ ] 计划只在用户批准当前版本后执行，合入只做本地快进，不推送。

## 6. Orca 插件

- [ ] `node hosts/orca/build.mjs` 和 `orca plugin check dist/orca --json` 通过。
- [ ] 在 Orca 中加载 `dist/orca`，后台自动启动，主页面切换到当前项目。
- [ ] 起草计划超过 120 秒时，页面仍显示起草中，完成后自动更新。
- [ ] 1.x 市场版仍能安装和使用，没有与 2.0 插件同时启用。

## 7. 发布

- [ ] 推送 `app-vX.Y.Z` 标签。预览版带 `-alpha.N`、`-beta.N` 或 `-rc.N`。不要使用 `vX.Y.Z`，它属于 Orca 市场。
- [ ] Release 含 DMG、macOS 压缩包、`Roundtable_x64-setup.exe` 和 `Roundtable_x64.msi`，预览版标为 Pre-release。
- [ ] 下载发布的文件，在干净的环境中安装并打开一次。
- [ ] 发布说明列出变化、已知问题和未验证的部分。

---

## 1.x 历史

1.x 是 Node.js 编写的 Orca 插件，仍通过 `vX.Y.Z` 标签发布。各版本的完整说明见 [GitHub Releases](https://github.com/kar1n1911/roundtable/releases)，也可以运行 `git show v1.7.0-beta.2:RELEASE.md` 查看。

| 版本 | 主要变化 |
|---|---|
| 1.7.0-beta.2 | 用文字修改计划，识别交付是否已合入 |
| 1.7.0-beta.1 | 需要决定的内容放在最前面，MCP 新增 `goal`，`run_team` 并入 `research` |
| 1.6.0 | 自动分工，计划任务可附验收检查，后台意外退出后自动重启 |
| 1.5.0 | 计划按额度调度，完成后提交到本地分支 |
| 1.4.0 | 主页面在当前项目中打开 |
| 1.3.0 | 操作集中到主页面，侧栏改为只读 |
| 1.2.0 | 兼容 Linux 与 Windows |
| 1.1.0 | 市场版加入 MCP |
| 1.0.0 | 首个正式版，包含续研、工作流、材料和断点恢复 |

发布 1.x 时，同步 `orca-plugin.json`、`mcp.mjs` 和 `listing/index.html` 的版本，用干净的导出副本运行 `orca plugin validate . --json` 和 `node --test`。1.x 的测试版不合并到 `main`。
