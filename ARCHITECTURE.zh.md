# 圆桌架构

English: [ARCHITECTURE.md](ARCHITECTURE.md)

圆桌 2.0 由一个 Rust 引擎、两套界面和几个薄宿主组成。macOS 使用原生 Swift 界面，网页、Windows 桌面版和 Orca 插件共用一套 React 界面。业务规则只写在引擎里，界面负责显示和收集操作，宿主负责把界面接到本机。

`src/`、`background.mjs` 和 `mcp.mjs` 是 1.x 的 Node.js 插件，仍可单独运行，不属于下面的分层。

| 专项文档 | 内容 |
|---|---|
| [引擎与模型入口](docs/backend-and-providers.zh.md) | 各 crate 的文件、存储、并发、计划执行过程、新增模型入口 |
| [协议与 MCP](docs/protocol-and-mcp.zh.md) | HTTP 接口、RPC 方法、命令格式、MCP 工具 |
| [界面与宿主](docs/frontend-and-hosts.zh.md) | macOS 应用、React 界面、Windows 桌面版、Orca 插件 |
| [测试与发布](docs/testing-and-release.zh.md) | 环境、测试、打包、CI、版本号 |

## 分层

依赖只能从右往左指，左侧的层不知道右侧的存在。

```
rt-protocol → rt-infra → rt-providers → rt-team     ┐
                                        rt-research ├→ rt-server → ui 与 hosts
                                        rt-plan     ┤
                                        rt-control  ┘
```

| 层 | 位置 | 职责 |
|---|---|---|
| 0 协议 | `crates/rt-protocol` | 实体、角色、思考等级和 RPC 命令。不做任何 I/O |
| 1 基础设施 | `crates/rt-infra` | SQLite 存储、数据目录、Git、文档提取、子进程 |
| 2 模型入口 | `crates/rt-providers` | 各家 CLI 和 HTTP 接口的统一适配 |
| 3 领域 | `crates/rt-team`、`rt-research`、`rt-plan`、`crates/rt-control` | 选人与讨论、盲审研究、计划与交付。`rt-research` 会用到 `rt-team` 的选人规则 |
| 4 服务 | `crates/rt-server` | `AppService`、本地 HTTP 与 SSE（`http_rpc.rs`）、方法表（`rpc.rs`）、MCP（`mcp_stdio.rs` 与 `tools.rs`） |
| 5 入口 | `ui/`、`hosts/`、`crates/rt-cli` | 界面、macOS 应用、Windows 桌面版、Orca 插件和命令行 |

计算尽量写成纯函数（选人、调度、状态转换），读写数据库和启动进程放在外层。

工作区共有 9 个 Rust crate。领域层的 [rt-control](crates/rt-control/src/controllers.rs) 比较资源的目标规格 `spec` 和实际状态 `status`，据此选择下一步。章程驱动独立提案、RFC 裁决、任务依赖图和统一交付。每次变更都会更新资源版本、保存房间运行快照并通知订阅者。`AppService` 向两套界面和 MCP 提供同一份运行记录，命令行也能直接运行调和器。

## 通信约定

React 界面只通过 `HostBridge`（`ui/src/bridge/types.ts`）访问外部，macOS 应用通过 `RpcClient` 访问。

- `POST /api/rpc`，请求体为 `{"method", "params"}`，返回 `{"ok": true, "result"}` 或 `{"ok": false, "error"}`。
- `GET /api/events` 是 SSE 流，房间变化时发送 `room.updated`，数据含 `room`。界面收到后重新读取快照，不靠事件传递内容。
- 房间状态通过 `studio.command` 读写，参数为 `StudioCommand`，返回最新的 `RoomSnapshot`。工作流模板和 MCP 配置另有 `workflows.*` 与 `mcp.*` 方法。
- 读取快照（`discussion` 的 `read`）不加锁，其他命令逐条执行。起草计划时会释放锁，只占用所在房间，其他房间不受影响。

协议类型在 Rust、TypeScript 和 Swift 中各有一份，需要手动同步，位置见[同步清单](docs/protocol-and-mcp.zh.md#修改协议时的同步清单)。实体字段用 camelCase，命令字段保持 snake_case（如 `task_id`、`spec_hash`）。固定思考等级的格式是 `{"fixed": "high"}`。

`RoomSnapshot.metadata` 没有静态类型。其中的 `study` 和 `plan` 在网页中只由 `ui/src/state/room-views.ts` 解析，在 macOS 应用中只由 `StudyView.swift` 和 `PlanView.swift` 解析。`automation` 只由 `ui/src/state/automation.ts` 和 `AutomationView.swift` 解析，`quotaWaits` 和 `autoResumeQuota` 只由 `ui/src/state/quota.ts` 和 `QuotaModels.swift` 解析。

## 新增模型入口

每个入口实现 `crates/rt-providers/src/trait_def.rs` 中的 `ProviderAdapter`：

| 方法 | 作用 |
|---|---|
| `metadata` | 标识、显示名、默认角色与思考等级、能力画像 |
| `resolve_company` | 模型属于哪家公司，选人时据此让不同公司互审。有默认实现 |
| `discover` | 本机能否使用，供自动组队判断 |
| `list_models` | 可选模型 |
| `build_invocation` | 把请求转成程序名、参数和标准输入，不经过 shell |
| `invoke` | 执行调用并返回文本，须响应取消 |

适配器写在 `crates/rt-providers/src/adapters/` 的一个新文件中，再到 `adapters/mod.rs` 和 `registry.rs` 登记。界面从 `providers.list` 读取列表，不用改。代码骨架和完整步骤见[新增模型入口](docs/backend-and-providers.zh.md#新增模型入口)。

盲审调用（`Request.blind`）必须互相隔离，不能沿用已有会话，也不能把作者身份带进提示词。

`Request.reply` 说明怎样才算完整的回复。研究和收敛必须交出带标签的终稿，过程说明不会被当成答卷，见[完整的回复](docs/backend-and-providers.zh.md#完整的回复)。

## 界面

本节介绍 `ui/` 中的 React 界面，使用 React 19 和 Tailwind CSS v4，网页、Windows 桌面版和 Orca 插件共用一份产物。macOS 应用见[宿主](#macos-应用)一节。

每个项目只有一个工作台和一个输入框，左栏只列出项目。项目状态、阶段追问和增量重算见[收敛 · 统一](docs/frontend-and-hosts.zh.md#收敛--统一)。

```
ui/src/
  protocol/     与 Rust 对应的类型
  bridge/       各宿主的 HostBridge，index.ts 依次检测 Tauri、Orca、网页
  state/        store.ts 保存状态，controller.ts 收发数据，room-views.ts 解析元数据，theme.ts 管理风格
  app/          create-studio.ts 汇总服务，studio.tsx 提供 hooks，App.tsx 是窗口布局
  components/   标题栏、侧栏、命令面板、表单、图标、Markdown、diff 等控件
  features/     按业务分组的部件：convergence、plan、projects、records、settings 等
  pages/        ConvergencePage 是工作台，PlanPage 是代码计划
  styles/       themes.css 是四种风格的设计变量，其余文件是控件和正文样式
```

数据单向流动：组件调用 `controller.execute`，结果写入 `StudioStore`，用到这部分状态的组件随之更新。

同一房间的普通命令逐条提交，不同房间互不等待。起草计划（`generate_draft`、`revise_draft`）要几分钟，记录在 `store.state.drafting`，不占用普通命令的位置；停止计划和取消研究随时可以提交。快照中计划状态为 `planning` 时，界面同样按起草中处理。

因额度中断的工作不算进行中，也不算失败。界面显示「等待额度」，房间可以做其他事。规则见[等待额度](docs/backend-and-providers.zh.md#等待额度)，界面见[等待额度的界面](docs/frontend-and-hosts.zh.md#等待额度的界面)。

### 修改界面

- 用 `useStudio()` 取服务，用 `useStudioState(selector)` 读状态，用 `useSnapshot()` 读当前房间。selector 要返回稳定的值，不要每次新建对象或数组。
- 未提交的表单内容用 `useRoomForm(key, 初始值)` 保存，按房间区分，切换页面后仍在。
- 按钮用 `components/ui.tsx` 的 `Button`，`onPress` 抛出的错误会显示在提示条中。
- 会丢失内容、消耗额度或向外发送材料的操作，先调用 `studio.confirm`。
- 用户和模型的文字只作为 React 子节点输出，Markdown 用 `components/Markdown.tsx`。不要使用 `dangerouslySetInnerHTML` 或 `innerHTML`。
- `.ts` 文件不要引用 `.tsx`。根目录的 `tsconfig.json` 会检查 `.ts` 文件，但没有开启 JSX。
- `hosts/orca` 引用了 `features/labels.ts` 和 `state/room-views.ts`，移动这两个文件时要一并修改。

### 界面风格

网页、Windows 桌面版和 Orca 2.0 主页面共用「设置 → 外观与语言」和命令面板（`⌘K` 或 `Ctrl+K`），两处都通过 `state/theme.ts` 更新偏好。macOS 原生应用的入口是设置（`⌘,`）→ 外观、「外观」菜单、工具栏和 `⌘K` 命令面板。

| 偏好 | 2.0 选项（默认值在前） | React `HostStorage` | macOS `UserDefaults` |
|---|---|---|---|
| 语言 | 跟随系统、简体中文、English | `rt-ui-locale` | `rt.mac.language` |
| 字体 | 跟随风格、现代无衬线、人文衬线、温润圆体、工程等宽 | `rt-ui-font` | `rt.mac.font` |
| 字号 | 标准、紧凑、舒展 | `rt-ui-font-scale` | `rt.mac.fontScale` |

React 将解析后的语言写到根元素的 `lang`，字体和字号分别写到 `data-font` 和 `data-font-scale`。Orca 面板和 Worker 读取主页面的语言键。未设置或值无效时，和选择「跟随系统」一样调用 `resolveLocale("system")`。macOS 的 `ThemedRoot` 向各场景和主题弹窗注入区域设置与调整后的 `ThemePalette`。

1.x 插件在 `src/orca/prefs.ts` 中单独定义默认值。左侧导航栏（`#prefs`）和「成员」页共用偏好设置，侧栏读取保存的语言，默认中文，也可选 English。字体和字号作用于主页面，默认现代无衬线，没有跟随风格选项。

四种风格为 `paper`（默认）、`minimal`、`obsidian` 和 `glass`，可在上述设置或命令面板（Cmd/Ctrl + K）切换。选择存在 `HostBridge.storage` 的 `rt-ui-style` 中，由根元素的 `data-style` 生效。

组件只使用 `bg-surface`、`text-muted` 这类映射到变量的类名，不写具体颜色。新增风格时：

1. 在 `styles/themes.css` 中加一组 `[data-style='名称']` 变量。
2. 在 `state/theme.ts` 的 `VISUAL_STYLES` 中登记名称和说明。设置和命令面板会自动列出。

### 新增页面

优先使用工作台的抽屉或设置页。确实需要整页时：

1. 在 `ui/src/pages/` 新建 `XxxPage.tsx`，内容放在 `PageFrame` 中。
2. 在 `state/store.ts` 的 `StudioView` 中加上标识。
3. 在 `app/App.tsx` 的 `ActivePage` 中选择该页面，用 `navigate` 打开。

### 构建

```
npm run typecheck:ui
npm run build:ui
```

产物是 `dist/ui/index.html`、`app.js` 和 `app.css`，脚本和样式在 `dist/ui/assets/` 中另有一份相同的副本。本地服务提供 `/`、`/app.js`、`/app.css` 和 `/assets/*`，两组地址都可用：页面加载 `/assets/` 下的文件，Orca 插件打包时读取根目录下的文件。

## 宿主

这些入口使用同一个数据目录 `~/.orca-roundtable`，可用 `ROUNDTABLE_DATA_DIR` 改到别处。房间、研究记录、计划和登录信息因此互通。

| 入口 | 启动方式 | 如何到达引擎 |
|---|---|---|
| 命令行与网页 | `roundtable serve`、`roundtable web` | 本进程就是后台，网页使用 HTTP 与 SSE |
| macOS 应用 | `hosts/macos`（SwiftUI） | 连接已有后台，没有时启动包内的 `roundtable serve`，见下文 |
| Windows 桌面版 | `hosts/desktop`（Tauri v2） | 见下文 |
| MCP | `roundtable mcp` | 标准输入输出，进程内直接打开 `AppService` |
| Orca 插件 | `hosts/orca` | Worker 转发到本地后台，没有运行时启动 `roundtable serve` |

后台监听 `127.0.0.1:4317`。Orca 插件、macOS 应用和桌面版可用 `ROUNDTABLE_PORT` 改端口，手动启动后台时用 `--port` 传入相同的值。

后台通过数据目录里的租约保证同时只有一个 HTTP 服务。正常退出（包括 `SIGTERM` 和 Ctrl+C）会立即释放租约，被强制结束时要等 6 秒过期。`roundtable mcp` 不参与租约，它发出的事件也不会传到后台，界面靠每 15 秒一次的轮询看到这些变化。

研究和计划由发起它的进程执行和控制。从 MCP 发起的研究，界面能看到进度，但不能重试、跳过或取消，要用 MCP 的 `research_control`。

计划只能由用户在界面中合入。批准同样由用户操作，除非用户开启了自动模式并确认了免人工批准，此时引擎会批准符合[自动模式](docs/backend-and-providers.zh.md#自动模式)条件的草案。MCP 工具可以提想法、转达修改和读结果，不能批准、合并或开启自动模式。新增工具和宿主都要保持这条边界。

### macOS 应用

原生 Swift 6 应用，支持 macOS 14 及以上，没有第三方依赖，也不使用 WebView。

```
swift build --package-path hosts/macos
swift test --package-path hosts/macos
hosts/macos/.build/debug/RoundtableMac
scripts/package-macos-app.sh
```

最后一条同时构建引擎，生成 `dist/macos/Roundtable.app` 和 DMG。

| 目录（`Sources/RoundtableMac/`） | 职责 |
|---|---|
| `Models/` | 协议类型和由快照推出的视图数据，不依赖界面 |
| `Engine/` | 查找、启动和停止引擎，RPC 与事件流 |
| `State/` | `StudioStore`：当前房间、草稿、命令和提示，所有视图共用一份 |
| `Theme/`、`Components/` | 四种风格的配色与通用控件，含 Markdown、公式、diff 和依赖图 |
| `App/`、`Workspaces/` | 窗口、项目侧栏、菜单栏、设置、工作台、代码计划和过往记录 |

#### 引擎连接

- 依次查找 `ROUNDTABLE_ENGINE_BIN`、应用旁边的 `roundtable`、源码目录的 `target/release` 和 `target/debug`。
- 端口上已有圆桌后台时直接连接，退出应用不会停止它。没有时自己启动一个，退出时停止。端口被其他程序占用时换一个空闲端口。
- 引擎正常退出会立即释放租约，应用可以马上重新启动它。只有引擎被强制结束时，应用才需要等待租约到期，最多 6 秒。
- 从访达启动的应用只有最小的 `PATH`，所以启动引擎时会补上命令行工具的常见安装目录。
- 事件流在收到第一个字节后才算接通，最长要等后台的第一次心跳（15 秒）。数据在此之前就要加载，不要等事件流。

关闭窗口后应用留在菜单栏，工作继续。有工作在进行时，退出前会先询问。

#### 修改原生客户端

- `crates/` 的协议变化要同步到 `Models/` 和 `ui/src/protocol/`。
- 新风格加在 `VisualStyle` 和 `Palettes.swift`，测试会检查文字对比度。
- 液态玻璃集中在 `Theme/LiquidGlass.swift`，macOS 26 起用系统的 `glassEffect`，更早的系统用半透明材质代替。这些接口外层有 `#if compiler(>=6.2)`，较早的 Xcode 也能编译。它只用于浮在内容上方的部分：输入区、胶囊选择器（`GlassPills`）、命令面板和弹窗。长文、diff 和数量多的卡片用 `.card(isSolid: true)` 保持实底。「液态玻璃」风格的其余卡片和按钮也是玻璃。
- 玻璃会盖住同组中不属于它的内容，所以文字要放在玻璃视图里面，不要把玻璃当背景叠在文字下面。
- 弹窗要加 `.themedPopover()`，工具栏里的弹窗不会继承窗口的主题。
- 优先扩展工作台，不要新增工作区。`Workspace` 只有 `convergence` 和 `plan` 两项，侧栏、「项目」菜单和 `⌘1` 到 `⌘9` 列出的是项目。

### Windows 桌面版

macOS 使用上面的原生应用，这个宿主只发布 Windows 版。

- 启动时先检查端口。已有后台时，窗口直接打开后台的网页；没有时，自己承担后台，窗口通过 IPC 调用进程内的 `AppService`。
- 打开的是后台网页时，页面没有 IPC 权限，会自动改用 HTTP，「用编辑器打开」不可用。
- 关闭窗口只会隐藏到托盘，从托盘菜单退出才会结束进程。
- `hosts/desktop/Cargo.toml` 是独立的 workspace，默认启用 `desktop-shell` 特性，编译 Tauri 窗口。加 `--no-default-features` 时只检查托盘文字和编辑器启动等部分。
- 同一个程序也提供 `mcp` 和 `status` 子命令。

### Orca 插件

```
npm run build:ui
node hosts/orca/build.mjs
orca plugin check dist/orca --json
```

`hosts/orca/orca-plugin.json` 中的路径以打包后的 `dist/orca` 为根目录，不能直接加载源码目录。插件需要本机已安装 `roundtable`，可用 `ROUNDTABLE_CLI` 指定位置。

Orca 的单次请求最多等待 120 秒。起草计划可能更久，超时后页面会提示仍在处理，完成时由事件刷新。
