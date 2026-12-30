# 界面与宿主开发指南

English: [frontend-and-hosts.md](frontend-and-hosts.md)

圆桌有两套界面：macOS 使用原生 Swift 应用，网页、Windows 桌面版和 Orca 插件共用 `ui/` 中的 React 界面。业务规则都在 Rust 引擎中，界面只负责显示和提交命令。

- [macOS 应用](#macos-应用)
- [React 界面](#react-界面)
- [Windows 桌面版](#windows-桌面版)
- [Orca 插件](#orca-插件)

两套界面需要各自实现同一项功能。协议改动的同步位置见[同步清单](protocol-and-mcp.zh.md#修改协议时的同步清单)。

## 收敛 · 统一

收敛排在首位。macOS 用 `⌘1` 打开，`⌘2` 到 `⌘7` 切换其他工作区。两套界面都监听 `room.updated`，通过控制面 RPC 加载运行记录。新一轮运行时仍可用选择器查阅旧成果。

React 在 [FlowGraph.tsx](../ui/src/features/convergence/FlowGraph.tsx) 中用 SVG 绘制连线，SwiftUI 在 [ConvergenceFlowCanvas.swift](../hosts/macos/Sources/RoundtableMac/Components/ConvergenceFlowCanvas.swift) 中使用 Canvas。实线表示依赖，虚线表示咨询。选择提案、RFC 或任务即可查看证据，包括每版成果与复核意见。分歧表并排列出立场和裁决。统一 Markdown 可按章节追溯来源任务和复核者。「转为实施计划」把目标与摘要填入项目计划表单，用户另行启动起草。

## 模型与 CLI 设置

点击顶栏连接状态即可打开「设置 → 模型与 CLI」。两个客户端都将已连接和未连接的入口分组显示，可查看登录信息和版本、测试模型或编辑配置。启动时自动检测状态，点击「测试连接」才会发起模型测试请求。

- 网页、Windows 和 Orca Studio 共用 React 的 [SettingsModal](../ui/src/components/SettingsModal.tsx)，快捷键为 `⌘,` 或 `Ctrl+,`。[ProviderController](../ui/src/features/settings/provider-controller.ts) 在首次连接和重连后探测，共用进行中的刷新请求，按顺序保存修改。
- macOS 设置（`⌘,`）的第一个标签页是 [ProvidersSettingsView](../hosts/macos/Sources/RoundtableMac/App/ProvidersSettingsView.swift)。`StudioStore` 启动时读取状态。悬停在工具栏连接状态上可查看已连接的入口、认证方式和版本。菜单栏、成员页、收敛页及 `⌘K` 也能直接打开此页。

## macOS 应用

位于 `hosts/macos`，是一个 Swift Package，使用 Swift 6 语言模式，支持 macOS 14 及以上，没有第三方依赖，也不使用 WebView。

Swift 6.4 工具链可用 Swift 6 语言模式构建此包。

```sh
swift build --package-path hosts/macos
swift test --package-path hosts/macos
hosts/macos/.build/debug/RoundtableMac
```

直接运行可执行文件时没有应用包，系统通知不可用。

### 目录

以下路径相对于 `hosts/macos/Sources/RoundtableMac/`。

| 目录 | 职责 |
|---|---|
| `Models/` | 协议类型、`StudioCommand`，以及从快照推出的 `StudyView`、`PlanView`。不依赖界面 |
| `Engine/` | 查找、启动和停止引擎，RPC、事件流，用外部应用打开项目 |
| `State/` | `StudioStore`，所有视图共用一份，以及系统通知 |
| `Theme/` | 四种风格的配色、卡片和液态玻璃 |
| `Components/` | 通用控件：Markdown、公式、diff、依赖图、命令面板、胶囊选择器 |
| `Workspaces/` | 七个工作区的页面 |
| `App/` | 应用入口、主窗口、侧栏、席位栏、工具栏、菜单栏弹窗和设置 |

### 引擎的启动与连接

`DaemonSupervisor`、`EngineProcess` 和 `StudioStore` 在 `@MainActor` 上运行。`RpcClient` 是符合 `Sendable` 的值类型。

`DaemonSupervisor` 负责连接后台：

1. 请求 `/api/health`。已有圆桌后台时直接使用，退出应用时不停止它。
2. 没有时启动引擎。依次查找 `ROUNDTABLE_ENGINE_BIN`、应用旁边的 `roundtable`，以及从当前目录和程序所在目录逐级向上的 `target/release/roundtable`、`target/debug/roundtable`。
3. 首选端口被其他程序占用时，换用系统分配的空闲端口。
4. 引擎因租约未到期而拒绝启动时，每 0.5 秒重试一次，最长 20 秒。引擎正常退出会立即释放租约，只有被强制结束时才需要等待，最多 6 秒。

从访达启动的应用只有最小的 `PATH`，`EngineEnvironment.childEnvironment` 会补上命令行工具的常见安装目录。新增的安装位置加在这里。

退出应用、收到 `SIGTERM` 或 `SIGINT` 时，只停止自己启动的引擎。有工作在进行时，正常退出前会先询问。

连接成功后先加载数据，再等待事件流：后台在第一次心跳（15 秒）前可能不发送任何数据。断线后按 1、2、4 秒递增重连，最长间隔 30 秒，另外每 15 秒轮询一次。

### StudioStore

所有写操作都经过 `execute`。命令分为三类，互不等待：

| 类别 | 命令 | 规则 |
|---|---|---|
| `short` | 普通命令 | 同一房间一次一条，不同房间互不影响 |
| `draft` | 起草、修改计划 | 最长等待 1 小时，不阻塞其他命令 |
| `stop` | 停止计划、取消研究 | 随时可以提交 |

`snapshotVersion` 和 `navigationVersion` 用来丢弃过期的响应。新增异步加载时要核对版本，不要直接写入结果。未提交的输入保存在按房间区分的 `RoomDraft` 中。

### 风格

可从设置（`⌘,`）→ 外观、「外观」菜单、工具栏弹窗或命令面板（`⌘K`）修改偏好。这些控件共用三个 `UserDefaults` 键。

| 键 | 选项 | 行为 |
|---|---|---|
| `rt.mac.language` | 跟随系统、简体中文、English | 默认的 `AppLanguage.system` 检查首选语言，以 `zh` 开头时显示简体中文，否则显示英文 |
| `rt.mac.font` | 跟随风格、现代无衬线、人文衬线、温润圆体、工程等宽 | 默认跟随风格，纸墨学术和极简暖灰用衬线标题，冷峻工程和液态玻璃用系统标题，正文用系统字体。手动选择的字体同时作用于标题与正文 |
| `rt.mac.fontScale` | 紧凑、标准、舒展 | `AppFontScale` 分别调整 −1、0 或 +1.5 点。标准档为 `regular` |

`ThemedRoot` 为窗口、菜单栏弹窗和使用 `.themedPopover()` 的视图监听这些设置。它更新区域设置，并通过 `applying(font:scale:)` 生成主题。使用主题提供的字体，避免重复调整字号。代码和 diff 保持等宽。

四种风格由 `VisualStyle` 列出，配色在 `Palettes.swift` 中，视图通过 `@Environment(\.rtTheme)` 读取，不写固定颜色。选择保存在 `rt.mac.style`。

`ThemedRoot` 把主题注入每个窗口，并在切换时设置 `NSApplication.shared.appearance`，让系统控件和菜单一起改变深浅。首次外观在 `AppDelegate` 创建窗口之前设置。

新增风格：

1. 在 `VisualStyle` 中加一项，补齐名称、说明和 `palette`。
2. 在 `Palettes.swift` 中定义配色。
3. 更新 `ThemeTests`。测试要求正文与背景的对比度不低于 4.5:1。

设置、工具栏弹窗、「外观」菜单和命令面板会自动列出新风格。

### 液态玻璃

接口集中在 `Theme/LiquidGlass.swift`：

| 接口 | 用途 |
|---|---|
| `.liquidGlass(in:tint:isInteractive:)` | 把视图放在一块玻璃上 |
| `GlassGroup` | 一起绘制的玻璃，可以相互融合 |
| `.liquidGlassID(_:in:)` | 同组中相互替换的玻璃之间的流动动画 |
| `.rtButton(_:)` | 应用的按钮样式 |
| `.softScrollEdge(_:)` | 内容滚到悬浮条下方时淡出 |

每处都有两层判断：

- `#if compiler(>=6.2)`：较早的 Xcode 没有这些接口，编译时排除。
- `if #available(macOS 26.0, *)`：旧系统使用半透明材质和高光描边。

使用规则：

- 玻璃用于浮在内容上方的部分：输入区、`GlassPills`、命令面板、提示条和状态岛 `LiveIsland`。
- 长文、代码和数量多的卡片使用 `.card(isSolid: true)`，保持实底。只有「液态玻璃」风格的其余卡片和按钮使用玻璃。
- 文字放在玻璃视图里面。同一组中，玻璃会盖住不属于它的内容。
- 弹窗加 `.themedPopover()`。工具栏中的弹窗不会继承窗口的主题。

### 新增工作区

1. 在 `State/StudioStore.swift` 的 `Workspace` 枚举中加一项，补齐名称和图标。
2. 在 `Workspaces/` 新建视图，内容放在 `PageLayout` 中，底部输入区使用 `.floatingBar()`。
3. 在 `App/MainWindowView.swift` 的 `WorkspaceDetail` 中加入分支。

侧栏、菜单、快捷键和命令面板由枚举生成。

## React 界面

位于 `ui/`，使用 React 19 和 Tailwind CSS v4，由 esbuild 打包。

```sh
npm ci
npm run typecheck:ui
npm run build:ui
node ui/build.mjs --watch
```

产物在 `dist/ui`。最后一条在源码变化时重新构建，另开一个终端运行 `roundtable web` 查看，刷新页面生效。

### 外观与语言

网页、Windows 和 Orca 2.0 主页面共用顶栏「外观与语言」弹窗（`StylePicker.tsx`）和命令面板（`⌘K` 或 `Ctrl+K`，`palette-commands.tsx`）。两处都通过 `state/theme.ts` 和当前宿主的 `HostStorage` 管理偏好。

- `rt-ui-locale` 保存跟随系统（`system`，默认）、简体中文（`zh`）或 English（`en`）。跟随系统时按 `navigator.language` 判断是否为中文，否则显示英文。
- `rt-ui-font` 保存 `theme`、`sans`、`serif`、`rounded` 或 `mono`，分别对应风格默认、现代无衬线、编辑衬线、人文圆体和技术等宽。默认保留风格自带的字体。
- `rt-ui-font-scale` 保存紧凑（`compact`）、标准（`default`）或舒展（`large`）。

Orca 的 `panel.tsx` 初始值为 `system`。面板和 Worker 都使用 `sidebar-panel.ts` 的 `sidebarLocale`，未设置时调用 `resolveLocale("system")`，手动选择后以用户设置为准。语言改变时，Worker 刷新侧栏和状态栏摘要。

### 目录

| 目录（`ui/src/`） | 职责 |
|---|---|
| `protocol/` | 与 Rust 对应的类型 |
| `bridge/` | 各宿主的 `HostBridge` |
| `state/` | `StudioStore` 保存状态，`StudioController` 收发数据，`room-views.ts` 解析元数据 |
| `app/` | 服务的组装、React hooks 和窗口布局 |
| `components/` | 通用控件 |
| `features/` | 按业务分组的部件 |
| `pages/` | 七个页面 |
| `materials/` | 在浏览器内提取附件文字 |
| `styles/` | 设计变量和样式 |

### HostBridge

页面只通过 `HostBridge` 访问外部。`createHostBridge()` 按顺序检测：

| 顺序 | 宿主 | 通信方式 | 用编辑器打开 | 写入 MCP 配置 |
|---|---|---|---|---|
| 1 | Tauri | IPC：`rpc`、`open_in_editor`、`desktop_info` | 可以 | 可以 |
| 2 | Orca | 由插件 Worker 转发 | 不可以 | 不可以，插件清单已包含 |
| 3 | 网页 | HTTP 与 SSE | 不可以 | 可以 |

桌面版窗口显示的是已有后台的网页时，IPC 会被拒绝，此时整个会话改用 HTTP。通信方式只在启动时选择一次，不会逐条重试，避免命令重复执行。

页面根据 `capabilities` 决定显示哪些控件，不要在组件中判断宿主名称。

### 状态

数据单向流动：组件调用 `controller.execute`，结果写入 `StudioStore`，用到这部分状态的组件随之更新。命令的三种类别与 [macOS 端](#studiostore)相同。

- 用 `useStudio()` 取服务，用 `useStudioState(selector)` 读状态。selector 要返回稳定的值，不要每次新建对象或数组。
- 未提交的表单用 `useRoomForm(key, 初始值)`，按房间保存。
- 会丢失内容、消耗额度或向外发送材料的操作，先调用 `studio.confirm`。
- 模型的文字只作为 React 子节点输出，Markdown 使用 `components/Markdown.tsx`。不要使用 `dangerouslySetInnerHTML` 或 `innerHTML`。
- `.ts` 文件不要引用 `.tsx`。根目录的 `tsconfig.json` 会检查 `.ts` 文件，但没有开启 JSX。

### 计划页的两个部件

- `DiffViewer.tsx`：文件列表，以及双栏、单栏两种显示。解析在 `diff-parser.ts` 和 `split-diff.ts`，表格在 `DiffTables.tsx`。
- `TaskGraphView.tsx`：用 SVG 绘制依赖图。分层和坐标由 `task-graph.ts` 的纯函数计算。

对应的 Swift 实现是 `DiffParser.swift`、`NativeDiffViewer.swift`、`TaskGraphLayout.swift` 和 `TaskDAGCanvasView.swift`。

### 新增页面或风格

页面：

1. 在 `pages/` 新建 `XxxPage.tsx`，内容放在 `PageFrame` 中。
2. 在 `state/store.ts` 的 `StudioTab` 中加上标识。
3. 按类型检查的提示，补齐 `features/labels.ts` 的名称、`components/WorkspaceRail.tsx` 的图标和 `app/App.tsx` 的页面表。
4. 在 `features/labels.ts` 的 `TAB_ORDER` 中加入位置。类型检查不会提示这一处。

四种风格的标识为 `paper`、`minimal`、`obsidian` 和 `glass`。

风格：

1. 在 `styles/themes.css` 中加一组 `[data-style='名称']` 变量。
2. 在 `state/theme.ts` 的 `StyleId` 和 `VISUAL_STYLES` 中登记。

组件只使用 `bg-surface`、`text-muted` 这类映射到变量的类名。选择保存在 `HostBridge.storage` 的 `rt-ui-style` 中。标识 `glass` 在网页中名为「深邃微光」，在 macOS 应用中名为「液态玻璃」。

## Windows 桌面版

位于 `hosts/desktop`，使用 Tauri v2，是独立的 Cargo workspace，有自己的 `Cargo.lock`。代码也能在 macOS 上构建，发布时只提供 Windows 版。

```sh
npm ci
npm run desktop:dev
npm run desktop:build
```

默认启用 `desktop-shell` 特性，编译时需要 `dist/ui` 已经存在。加 `--no-default-features` 时不编译 Tauri，只检查托盘文字和编辑器启动等部分：

```sh
cargo check --manifest-path hosts/desktop/Cargo.toml --no-default-features
```

### 一个程序，三种用法

| 命令 | 作用 |
|---|---|
| `roundtable-desktop` | 打开窗口和托盘 |
| `roundtable-desktop mcp` | 标准输入输出上的 MCP 服务 |
| `roundtable-desktop status` | 输出托盘菜单中的三行状态 |

后两种可以加 `--data-dir`。外部工具可以直接用这个程序作为 MCP 命令，不需要另装 `roundtable`。Windows 发布版是图形程序，从终端运行 `status` 时看不到输出。

### 窗口与托盘

- 启动时检查 `ROUNDTABLE_PORT`（默认 4317）。已有后台时，窗口直接打开后台的网页。没有时，自己承担后台，窗口通过 IPC 调用进程内的 `AppService`。
- 端口被其他程序占用时，窗口仍可使用，其他入口暂时无法连接。
- 关闭窗口只会隐藏到托盘，从托盘菜单选「退出」才会结束进程。
- 有新的计划草案时发送系统通知。

打开编辑器使用固定的名单（Cursor、VS Code、Orca），页面不能指定任意程序，文件也必须在项目目录内。

### 安装包

`tauri.conf.json` 中的 NSIS 使用 `currentUser` 模式，不需要管理员权限。MSI 的版本号只能是数字，由 `bundle.windows.wix.version` 单独指定，发版时要一并增加。构建命令见[测试与发布](testing-and-release.zh.md#windows-安装包)。

## Orca 插件

位于 `hosts/orca`。它不含业务逻辑：Worker 把页面的请求转发给本机后台，并把事件转给侧栏和状态栏。

```sh
npm run build:ui
node hosts/orca/build.mjs
orca plugin check dist/orca --json
orca plugin dev load dist/orca --json
```

`orca-plugin.json` 中的路径以 `dist/orca` 为根目录，不能直接加载源码目录。Orca 打开编辑器时使用空白文档，所以构建时会把样式嵌入脚本。

| 文件 | 内容 |
|---|---|
| `worker.ts` | 注册面板请求和命令，更新侧栏与状态栏 |
| `daemon-client.ts` | HTTP 和 SSE 客户端，后台未运行时启动 `roundtable serve` |
| `open-studio.ts` | 打开主页面，并切换到 Orca 中聚焦的本机项目 |
| `sidebar-panel.ts`、`panel.tsx` | 只读的状态侧栏 |

- 后台以独立进程启动，停用插件不会结束它，因为其他入口可能正在使用。
- `roundtable` 必须在 `PATH` 中。`ROUNDTABLE_CLI` 只影响后台的启动，清单中的 MCP 命令固定为 `roundtable`。
- Orca 的单次请求最多等待 120 秒。起草计划可能更久，超时后桥接层抛出 `StillRunningError`，页面继续显示「起草中」，完成时由事件刷新。
- 请求失败后不会自动重发，因为命令可能已经执行。
- `sidebar-panel.ts` 引用了 `ui/src/features/labels.ts` 和 `ui/src/state/room-views.ts`，移动这两个文件时要一并修改。

仓库根目录的 `orca-plugin.json` 是 1.x 插件，与这里的清单无关。

1.x 插件的左侧导航栏（`#prefs`）和「成员」页修改同一组插件偏好。窄窗口隐藏导航栏控件时可从「成员」页进入。侧栏跟随主页面的语言，默认中文（简体中文），也可选 English。主页面提供上述四种具体字体和三档字号，默认现代无衬线和标准字号。
