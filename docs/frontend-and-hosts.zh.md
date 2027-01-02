# 界面与宿主开发指南

English: [frontend-and-hosts.md](frontend-and-hosts.md)

圆桌有两套界面：macOS 使用原生 Swift 应用，网页、Windows 桌面版和 Orca 插件共用 `ui/` 中的 React 界面。业务规则都在 Rust 引擎中，界面只负责显示和提交命令。

- [macOS 应用](#macos-应用)
- [React 界面](#react-界面)
- [Windows 桌面版](#windows-桌面版)
- [Orca 插件](#orca-插件)

两套界面需要各自实现同一项功能。协议改动的同步位置见[同步清单](protocol-and-mcp.zh.md#修改协议时的同步清单)。

## 收敛 · 统一

两套界面都分两栏。左侧最上面是「新想法」（房间 `main`），项目列表自成一节，底部是设置。右侧是当前项目的统一工作台，没有其他页面需要选择。代码计划会临时盖住工作台，「过往记录」在工作台上方打开。

两端的「新想法」入口都调用 `startNewIdea()`。它打开空白页并设置 `isNewIdea`，后台刷新时不会重新打开上次完成的结果。有运行正在进行时，这个标记会被清除并显示该运行，运行结束后仍停留在它的结果上。空白页上可以选择以往的运行。重启应用后，显示所在房间上次的结果。

`control.project_brief` 返回项目状态，工作台据此显示：

| `projectState` | 工作台 |
|---|---|
| `idea_only` | 目标输入框。完成后可调用 `control.materialize_project` 落地为项目 |
| `untouched_project` | 项目简介和 `control.analyze_project`，也可以直接写目标 |
| `worked_project` | 最近一次运行，多于一次时显示版本选择器 |

任何状态下都只有一个输入框，由 `OmniComposer.tsx` 和 `OmniComposerView.swift` 决定可用的操作。

- **模型**：已连接的入口显示为标签，由 `seat-choice.ts` 和 `SeatChoice.swift` 转成 `nodes`。只有一个模型时转成 `:architect` 和 `:skeptic`。房间有两个以上启用的席位时，由席位代替标签。
- **附件**：最多 5 个 UTF-8 文本或代码文件，每个小于 32 KiB，写进目标、问题或修改要求的正文。两套界面读写相同的标记，`attachments.ts` 和 `Attachments.swift` 要保持一致。
- **针对阶段**：在流程图中选择阶段，抽屉显示证据，输入框随之针对该阶段。「追问解释」调用 `control.explain`，「按此修改重算」调用 `control.revise_stage`。重算范围的提示只用来说明引擎的规则。再次点击该阶段、点关闭按钮或按 `Esc` 取消选择。
- **自动模式开关**：位于新目标输入框的工具栏和计划标题旁，两处都为当前房间发送 `workspace.set_auto_mode`。开启时，计划命令带上 `auto: true`。见 `features/automation/` 和 `AutomationControls.swift`。
- **计划横幅**：计划在起草、执行、等待用户或中途停止时，工作台上方显示横幅，点击进入计划。其中一行显示当前步骤、返工和调用次数，展开后是推进记录和批准依据。
- **恢复卡片**：复核未通过时，一张卡片给出两种处理方式和一个可选备注。「只修改未通过的内容」保留已通过的部分，「重新写整个方案」从头开始。卡片说明已尝试的稿数和返工次数。受阻的计划发送 `decide_blocked_task`（`*`）或 `revise_draft`。分支仍是 `building` 的停止计划，以及没有受阻任务的受阻计划，提供「继续执行」，用相同的版本和哈希发送 `approve`。已结束的收敛发送 `control.revise_stage`（`unpassed` 或 `charter`）。其他失败或停止的计划，以及没有未通过项的失败运行，只提供重写。未发送的备注在切换房间后保留，提交成功后清空。见 `RecoveryCard.tsx` 和 `RecoveryCard.swift`。

运行中，流程图和证据跟随当前阶段，直到用户选择其他阶段。完成后页面以统一文档为主，分歧默认收起。工作台宽度达到 780 点时抽屉与文档并排，否则上下排列。

两套界面都监听 `room.updated`，通过控制面 RPC 加载运行记录。新一轮运行时仍可用选择器查阅旧成果。

React 在 [FlowGraph.tsx](../ui/src/features/convergence/FlowGraph.tsx) 中用 SVG 绘制连线，SwiftUI 在 [ConvergenceFlowCanvas.swift](../hosts/macos/Sources/RoundtableMac/Components/ConvergenceFlowCanvas.swift) 中使用 Canvas。实线表示依赖，虚线表示咨询。证据包括每版成果与复核意见。分歧表并排列出立场和裁决。统一 Markdown 可按章节追溯来源任务和复核者。「转为代码实施计划」在房间没有席位时先自动组队，再用目标和结果起草计划。除非符合[自动批准](backend-and-providers.zh.md#自动模式)的条件，执行需要用户批准。合入始终由用户操作。

## 等待额度的界面

草案、计划、收敛和研究因额度中断后，共用一张卡片，两端都叫 `QuotaWaitCard`。由谁接手、何时继续都由引擎判断，见[等待额度](backend-and-providers.zh.md#等待额度)，界面只显示结果。

| 部分 | 内容 |
|---|---|
| 标题 | 谁的额度或余额用完了，或者正在继续 |
| 说明 | 何时自动继续、何时再试，或者为什么需要用户决定。不在当天的时间带日期 |
| 已保留 | `kept` 中的名称。客户端不认识的名称不显示 |
| 立即继续 | `quota.resume` |
| 换成员 | 确认后发送 `quota.replace`，任务需要从头实现时会提示。已参与本次运行或研究的成员不列出 |
| 停止等待 | `quota.stop`，只在 `resumeAtMs` 有值时显示 |
| 其他按钮 | 收敛有「取消运行」，计划和草案在 `needs_user` 时有「重新起草」 |

- 等待时卡片为中性色，`needs_user` 时用警告色。房间状态相应显示「等待额度」或「需处理」。
- 计划的卡片出现在横幅和计划页，并代替恢复卡片。计划为 `blocked` 时两张都显示，因为受阻的任务仍要用户决定。
- 等待中的运行保留原来的阶段，判断它是否在运行或已失败前先看 `waiting`。各阶段可以查看，但不能追问或修改。`quotaWaits` 中缺少记录时，卡片仍可取消运行。
- 等待中的研究不锁定房间。它的卡片在「过往记录」中，可以跳过正在冷却的席位。
- 开始新的运行或起草新计划会结束等待中的那一个，两端都先确认（`replacing.ts`、`askToReplace`）。
- 结果页列出 `absentSeats`，入口卡片显示 `quota.status` 中冷却的账号，「高级席位」中有自动继续的复选框，对所有项目生效。
- `quota-text.ts` 和 `QuotaText.swift` 的文字要保持一致。引擎原因的英文在 `engine-quota.ts` 和 `QuotaDiagnostics.swift`。

## 模型与 CLI 设置

点击顶栏连接状态即可打开「设置 → 模型与 CLI」。两个客户端都将已连接和未连接的入口分组显示，可查看登录信息和版本、测试模型或编辑配置。启动时自动检测状态，点击「测试连接」才会发起模型测试请求。

- 网页、Windows 和 Orca Studio 共用 React 的 [SettingsModal](../ui/src/components/SettingsModal.tsx)，快捷键为 `⌘,` 或 `Ctrl+,`。[ProviderController](../ui/src/features/settings/provider-controller.ts) 在首次连接和重连后探测，共用进行中的刷新请求，按顺序保存修改。
- macOS 设置（`⌘,`）的第一个标签页是 [ProvidersSettingsView](../hosts/macos/Sources/RoundtableMac/App/ProvidersSettingsView.swift)。`StudioStore` 启动时读取状态。悬停在工具栏连接状态上可查看已连接的入口、认证方式和版本。菜单栏、工作台及 `⌘K` 也能直接打开此页。

[AddCustomProvider](../ui/src/features/settings/AddCustomProvider.tsx) 和 [AddCustomProviderView](../hosts/macos/Sources/RoundtableMac/App/AddCustomProviderView.swift) 提供 OpenRouter、DeepSeek、SiliconFlow、Ollama、vLLM / LiteLLM 等 HTTP 预设，以及 OpenCode、Aider 和通用标准输入模板。切换预设会清空密钥。两个编辑器都会保留引号内的空格，将 `{model}` 和 `{prompt}` 原样交给引擎。CLI 可选择 `stdin` 或 `arg`，并指定密钥环境变量（`apiKeyEnv`）。手动模型列表对应 `customModels`，厂商分组用于跨公司复核。保存或确认移除（`providers.remove`）后，添加成员时即可看到更新后的入口列表。

「高级席位」是另一个设置页，用于添加、暂停、修改席位，套用预设并设置项目权限。React 实现在 [SeatsSettings.tsx](../ui/src/features/members/SeatsSettings.tsx)，SwiftUI 实现在 [SeatsSettingsView.swift](../hosts/macos/Sources/RoundtableMac/App/SeatsSettingsView.swift)。只有权限超出只读时，顶栏才显示徽章，点击即可打开此页。免人工批准的复选框排在最前，没有项目时也能使用。勾选时需要确认，取消勾选立即生效。其后是额度恢复后自动继续的复选框，不需要确认。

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
| `Models/` | 协议类型、`StudioCommand`，从快照推出的 `StudyView`、`PlanView`、`AutomationView`、`QuotaWait`，以及席位、阶段和附件的纯规则。不依赖界面 |
| `Engine/` | 查找、启动和停止引擎，RPC、事件流，用外部应用打开项目 |
| `State/` | `StudioStore`，所有视图共用一份，以及系统通知 |
| `Theme/` | 四种风格的配色、卡片和液态玻璃 |
| `Components/` | 通用控件：Markdown、公式、diff、依赖图、命令面板、胶囊选择器 |
| `Workspaces/` | 工作台的输入框、结果、证据和计划横幅，以及代码计划和过往记录 |
| `App/` | 应用入口、主窗口、项目侧栏、工具栏、菜单栏弹窗、文件拖放和设置 |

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

所有写操作都经过 `execute`。`quota.*` 方法没有对应的 `StudioCommand`，改用规则相同的 `submit(_:_:)`。命令分为三类，互不等待：

| 类别 | 命令 | 规则 |
|---|---|---|
| `short` | 普通命令 | 同一房间一次一条，不同房间互不影响 |
| `draft` | 起草、修改计划 | 最长等待 1 小时，不阻塞其他命令 |
| `stop` | 停止计划、取消研究 | 随时可以提交 |

`snapshotVersion` 和 `navigationVersion` 用来丢弃过期的响应。新增异步加载时要核对版本，不要直接写入结果。未提交的输入保存在按房间区分的 `RoomDraft` 中。

刷新得到的数据用 `update(_:_:)` 写入。值没有变化时它不写，轮询就不会重绘没有变化的视图。

- 后台读取都经过 `background`（`Coalescer`）。同一个键同时只运行一次，期间到达的变化合并成之后的一次。
- 没有打开的房间用 `refreshLiveControl` 读取，它只请求 `control.runs`。完整的 `RunSnapshot` 可能有几百 KB。
- 停止运行、追问阶段、开始或修订运行，各用一个集合记录忙碌的房间。不要让停止等待其他操作。
- `cancelExplain` 只结束等待。引擎仍会完成回答，照常消耗额度，并把回答加入运行记录。

### 主窗口

- `WindowFrames.swift` 只做几何计算。`MainWindowCoordinator` 负责配置窗口、记住最近的普通尺寸和重新打开窗口。显示主窗口时调用 `AppDelegate.showMainWindow()`，这样会复用已有的窗口。
- 窗口一打开就铺满屏幕时，AppKit 没有可还原的较小尺寸。协调器先补上一个，之后的缩放仍由 AppKit 处理。不要替换 SwiftUI 的窗口 delegate。
- 不要给 `.toolbarBackground` 传颜色，否则 AppKit 收不到标题栏双击。隐藏背景也有同样的问题，所以 `TitleBarBehavior.swift` 会补上 AppKit 没有处理的双击，并遵循系统设置中选择的动作。
- `TitleBarBehavior.swift` 还会隐藏全屏工具栏后面的材质，查找时用到 AppKit 的私有类名。如果 macOS 更新后改了类名，只会重新出现灰带，其他功能不受影响。

### 页面与布局

- 页面有页脚时才给 `PageLayout` 传页脚，它会随之加上柔和边缘和底部留白。没有页脚却加留白，会挡住页面内容的点击。
- `ProjectApp.installed` 每次启动只查询一次编辑器，因为视图绘制时会读取它。新安装的编辑器在重启应用后出现。
- 不要让 diff 的每一行都可选中。每个可选中的 `Text` 都会增加一个 AppKit 视图，改动较大时滚动会变慢。复制改动用文件标题栏的按钮。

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

- 玻璃用于浮在内容上方的部分：输入区、`GlassPills`、命令面板和提示条。
- 长文、代码和数量多的卡片使用 `.card(isSolid: true)`，保持实底。只有「液态玻璃」风格的其余卡片和按钮使用玻璃。
- 文字放在玻璃视图里面。同一组中，玻璃会盖住不属于它的内容。
- 弹窗加 `.themedPopover()`。工具栏中的弹窗不会继承窗口的主题。

### 扩展工作台

优先扩展现有工作台，不要新增工作区。

- 运行的细节放进抽屉。选择规则在 `Models/StageSelection.swift`，内容在 `Workspaces/ConvergenceEvidence.swift`。
- 新的输入操作放在 `OmniComposerView.swift`，逻辑写在 `StudioStore` 的扩展中。
- 不常用的选项做成 `App/SettingsView.swift` 的标签页，并在 `SettingsTab` 中加一项。
- `Workspace` 只有 `convergence` 和 `plan` 两项。侧栏、「项目」菜单和 `⌘1` 到 `⌘9` 通过 `projectRooms` 列出项目，其中不含「新想法」的房间。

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

网页、Windows 和 Orca 2.0 主页面共用「设置 → 外观与语言」（`AppearanceSettings.tsx`）和命令面板（`⌘K` 或 `Ctrl+K`，`palette-commands.tsx`）。两处都通过 `state/theme.ts` 和当前宿主的 `HostStorage` 管理偏好。

- `rt-ui-locale` 保存跟随系统（`system`，默认）、简体中文（`zh`）或 English（`en`）。跟随系统时按 `navigator.language` 判断是否为中文，否则显示英文。
- `rt-ui-font` 保存 `theme`、`sans`、`serif`、`rounded` 或 `mono`，分别对应风格默认、现代无衬线、编辑衬线、人文圆体和技术等宽。默认保留风格自带的字体。
- `rt-ui-font-scale` 保存紧凑（`compact`）、标准（`default`）或舒展（`large`）。

Orca 的 `panel.tsx` 初始值为 `system`。面板和 Worker 都使用 `sidebar-panel.ts` 的 `sidebarLocale`，未设置时调用 `resolveLocale("system")`，手动选择后以用户设置为准。语言改变时，Worker 刷新侧栏和状态栏摘要。

### 目录

| 目录（`ui/src/`） | 职责 |
|---|---|
| `protocol/` | 与 Rust 对应的类型 |
| `bridge/` | 各宿主的 `HostBridge` |
| `state/` | `StudioStore` 保存状态，`StudioController` 收发数据，`room-views.ts`、`automation.ts` 和 `quota.ts` 解析元数据 |
| `app/` | 服务的组装、React hooks 和窗口布局 |
| `components/` | 通用控件 |
| `features/` | 按业务分组的部件。`convergence` 是工作台，`records` 是过往记录，`settings` 是模型接入 |
| `pages/` | `ConvergencePage.tsx` 是工作台，`PlanPage.tsx` 是代码计划 |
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

### 计划页的部件

- `ApprovalGate.tsx`：显示审稿结果、敏感路径提示、返工上限，以及免人工批准设置的入口。`TaskAttempts.tsx` 列出任务之前的各稿，以及每稿由谁参与。任务卡片和依赖图节点显示当前是第几稿。
- `metadata.automation` 只由 `state/automation.ts` 解析，`automation-text.ts` 把阶段和记录转成文字。界面如实显示引擎的结论，不重复判断批准条件。
- `DiffViewer.tsx`：文件列表，以及双栏、单栏两种显示。解析在 `diff-parser.ts` 和 `split-diff.ts`，表格在 `DiffTables.tsx`。
- `TaskGraphView.tsx`：用 SVG 绘制依赖图。分层和坐标由 `task-graph.ts` 的纯函数计算。跳转目标保存在 `PlanPage.tsx`，选中的任务保存在 `PlanTasks.tsx`：点节点或卡片标题，两处会一起高亮，与直接上下游之间的连线也会高亮。依赖图只横向滚动，纵向滚轮仍然滚动页面。
- `WorkloadLine.tsx`：在任务标题和依赖图之间显示分工。草案标为「预计分工」，参与的成员不足两位时不显示。悬停提示列出百分比，并说明它不是账号额度。
- `state/plan-workload.ts` 生成分工和每稿的文字。有 `verdict` 才算复核过，否则写「复核未完成」或「未到复核」。`PlanWorkload.swift` 的规则相同，两端测试使用相同的数据。

对应的 Swift 实现是 `ApprovalGate.swift`、`WorkloadLine.swift`、`TaskAttemptsView.swift`、`AutomationView.swift`、`DiffParser.swift`、`NativeDiffViewer.swift`、`TaskGraphLayout.swift` 和 `TaskDAGCanvasView.swift`。macOS 端另有逐列移动依赖图的按钮。

### 长页面

一份计划可能有 24 个任务、数页长的目标和数千行改动。两端都先显示开头，其余随滚动加载。已加载的内容不会收回，收到新快照时也一样。

| 内容 | 网页 | macOS |
|---|---|---|
| 任务卡片 | 首批 6 张，每批 6 张 | `PlanTasksView.swift` 中的 `LazyVStack` |
| 超过 40 块的统一结果和研究报告 | 每批 40 块（`LongMarkdown`） | `NativeMarkdownView.swift` 中的 `LazyVStack` |
| diff | 显示全部文件头，展开一个文件。首批 240 行，2000 行后改用按钮 | `NativeDiffViewer.swift`，按行懒加载 |
| 超过 1200 字或 12 块的目标 | 只显示开头，可「显示全部」 | 相同，见 `PlanGoalView.swift` |

- 批次大小在 `progressive-rules.ts`，加载在 `Progressive.tsx`。触发加载的那一行同时是按钮，供键盘和不支持 `IntersectionObserver` 的浏览器使用。
- 打开页面时已完成的任务默认折叠，阅读期间完成的任务保持展开。错误、待决问题和按钮始终可见。
- 跳转时先加载并展开目标，无动画滚动，得到真实高度后再校正位置。新的选择会取代旧的。React 端见 `useReveal`，SwiftUI 端见 `CardReveal.swift`。
- 在 SwiftUI 中，依赖图节点的标识必须与卡片不同，`ForEach` 的标识也一样。否则目标卡片尚未排版时，`scrollTo` 会找到图中的节点。
- `markdown-index.ts` 按标题和出现次序查找尚未加载的章节。macOS 端的章节溯源没有跳转到正文的链接。
- `step-preview.ts` 与 `StepPreview.swift` 按相同规则截取长目标。复制的始终是全文。
- 浏览器的页内查找只覆盖已加载的内容。

### 密集文字中的步骤

模型常把整份要求写成一段。`StepText.tsx` 和 `StepTextView.swift` 让每个编号步骤、分组小标题和附注（如 `Windows 手测：`）各占一行。任务要求、待决问题、交付摘要、计划目标与约束，以及阶段的范围、约定和主张都用它们显示。

- 规则在 `step-text.ts`，以及 `StepText.swift` 和 `StepScanner.swift`。步骤只能从句末、换行或小标题之后开始，编号必须连续递增。括号和代码内部不拆分。只改变排版，保存的文字不变。
- 两端的测试都读取 `ui/tests/fixtures/step-text.json`。修改规则时两种语言一起改，并在这里增加用例。
- 计划按纯文本显示，因为路径中常有 `*` 和 `\`。React 端只在收敛证据中传 `markdown`。

### 新增页面或风格

优先使用工作台的抽屉或设置页，不要新增页面。新增设置页时，在 `state/store.ts` 的 `SettingsTab` 中加上标识，并在 `components/SettingsModal.tsx` 的 `PAGES` 中登记。

确实需要整页时：

1. 在 `pages/` 新建 `XxxPage.tsx`，内容放在 `PageFrame` 中。
2. 在 `state/store.ts` 的 `StudioView` 中加上标识。
3. 在 `app/App.tsx` 的 `ActivePage` 中选择该页面，用 `navigate` 打开。

`app/shortcuts.tsx` 处理 `⌘K` 和 `⌘,`（Windows 用 `Ctrl`）。数字 1 到 9 只在桌面窗口中切换项目，因为浏览器和 Orca 用它们切换标签页。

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
- 在 macOS 上，`TitleBar.tsx` 为窗口按钮留出位置，全屏时取消。在刘海屏上，最大化窗口可能和全屏窗口一样高，所以 `bridge/tauri-window.ts` 向 Tauri 查询全屏状态，不靠高度判断。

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
