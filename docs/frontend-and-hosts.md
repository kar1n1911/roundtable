# UI and host development

中文文档: [frontend-and-hosts.zh.md](frontend-and-hosts.zh.md)

Roundtable has two UIs. macOS uses a native Swift app. The web app, Windows desktop app and Orca plugin share the React UI in `ui/`. The Rust engine owns the business rules. Both UIs display state and submit commands.

- [macOS app](#macos-app)
- [React UI](#react-ui)
- [Windows desktop app](#windows-desktop-app)
- [Orca plugin](#orca-plugin)

Implement each UI feature in both clients. For protocol changes, follow the [protocol sync checklist](protocol-and-mcp.md#protocol-sync-checklist).

## Convergence

Convergence opens first. On macOS, `⌘1` selects it and `⌘2` through `⌘7` select the other workspaces. Both clients follow `room.updated` and load saved runs through the control RPCs. The picker lets you inspect earlier results while a new run continues.

React draws SVG edges in [FlowGraph.tsx](../ui/src/features/convergence/FlowGraph.tsx). SwiftUI draws the graph in [ConvergenceFlowCanvas.swift](../hosts/macos/Sources/RoundtableMac/Components/ConvergenceFlowCanvas.swift). Solid lines show dependencies and dashed lines show consultations. Select a proposal, RFC or task to inspect its evidence, including each revision and review. The disagreement table pairs competing positions with decisions. Section lineage links the unified Markdown back to tasks and verifiers. Draft Plan copies the goal and summary into the project’s plan form. The user starts drafting separately.

## Provider settings

Click the top-bar connection pill to open **Settings → Providers**. Both clients group connected and unavailable providers, show login and version details, and let users test a model or edit its configuration. The status check runs automatically. A model request runs only when the user clicks Test.

- React uses [SettingsModal](../ui/src/components/SettingsModal.tsx) for the web, Windows and Orca Studio. Press `⌘,` or `Ctrl+,` to open it. [ProviderController](../ui/src/features/settings/provider-controller.ts) probes on connection and reconnect, shares pending refreshes and serializes saves.
- macOS opens [ProvidersSettingsView](../hosts/macos/Sources/RoundtableMac/App/ProvidersSettingsView.swift) in the first Settings tab (`⌘,`). `StudioStore` loads status at startup. The toolbar tooltip lists connected providers, authentication methods and versions. The menu bar, Members, Convergence and `⌘K` also open this tab.

## macOS app

The Swift package in `hosts/macos` uses Swift 6 language mode and targets macOS 14 or later. It has no third-party dependencies and uses native views without a WebView. Swift 6.4 can build the package in this mode.

```sh
swift build --package-path hosts/macos
swift test --package-path hosts/macos
hosts/macos/.build/debug/RoundtableMac
```

System notifications require an app bundle. They are unavailable when you run the executable directly.

### Source layout

Paths are relative to `hosts/macos/Sources/RoundtableMac/`.

| Directory | Responsibility |
|---|---|
| `Models/` | Protocol types, `StudioCommand` and the snapshot projections `StudyView` and `PlanView`. No UI dependencies |
| `Engine/` | Engine discovery, startup and shutdown, RPC, event streaming and opening projects in external apps |
| `State/` | One `StudioStore` shared by all views, plus system notifications |
| `Theme/` | Palettes for four styles, cards and Liquid Glass |
| `Components/` | Shared controls for Markdown, formulas, diffs, dependency graphs, the command palette and pill selectors |
| `Workspaces/` | Pages for the seven workspaces |
| `App/` | App entry point, main window, sidebar, seat bar, toolbar, menu bar popover and settings |

### Engine startup and connection

`DaemonSupervisor`, `EngineProcess` and `StudioStore` run on `@MainActor`. `RpcClient` is a `Sendable` value type. `DaemonSupervisor` connects to the daemon as follows.

1. Request `/api/health`. Reuse an existing Roundtable daemon and leave it running when the app quits.
2. Otherwise start the engine. Check `ROUNDTABLE_ENGINE_BIN`, then `roundtable` beside the app executable. Search upward from the working directory and the executable directory for `target/release/roundtable` and `target/debug/roundtable`.
3. If another program occupies the preferred port, let the OS allocate a free port.
4. If an unexpired lease prevents startup, retry every 0.5 seconds for up to 20 seconds. Normal shutdown releases the lease immediately. A forced termination can leave it in place for up to six seconds.

Finder launches apps with a minimal `PATH`. `EngineEnvironment.childEnvironment` adds common CLI installation directories. Add new locations there.

On quit, `SIGTERM` or `SIGINT`, the app stops only the engine it started. During a normal quit it asks for confirmation if work is in progress.

Load data before waiting for the event stream. The daemon may send nothing until the first heartbeat after 15 seconds. After a disconnect, retry after 1, 2, then 4 seconds, doubling the delay up to 30 seconds. The app also polls every 15 seconds.

### StudioStore

Route all writes through `execute`. The three command classes run independently.

| Class | Commands | Scheduling |
|---|---|---|
| `short` | Ordinary commands | One at a time per room. Other rooms proceed independently |
| `draft` | Draft or revise a plan | Wait up to one hour without blocking other commands |
| `stop` | Stop a plan or cancel research | Submit at any time |

Check `snapshotVersion` and `navigationVersion` before applying asynchronous results so stale responses cannot overwrite current state. Each room keeps unsent input in its own `RoomDraft`.

### Styles

Open Settings (`⌘,`) → Appearance, the Appearance menu, the toolbar popover or the command palette (`⌘K`). The controls share three `UserDefaults` keys.

| Key | Choices | Behavior |
|---|---|---|
| `rt.mac.language` | System Default, Chinese (Simplified), English | `AppLanguage.system` selects 简体中文 when the first preferred language starts with `zh`, otherwise English |
| `rt.mac.font` | Style Default, Modern Sans, Editorial Serif, Rounded, Monospace | Style Default keeps serif headings for Paper and Minimal, system headings for Obsidian and Glass, and system body text. An explicit family applies to both |
| `rt.mac.fontScale` | Compact, Default, Large | `AppFontScale` adjusts sizes by −1, 0 or +1.5 points. Default uses `regular` |

`ThemedRoot` observes these settings for windows, the menu bar popover and views using `.themedPopover()`. It updates the locale and derives the palette with `applying(font:scale:)`. Use the palette’s fonts to avoid applying the scale twice. Code and diffs retain monospaced text.

`VisualStyle` lists four styles. `Palettes.swift` defines their colors. Read colors through `@Environment(\.rtTheme)` and avoid hardcoded values. The app saves the selection under `rt.mac.style`.

`ThemedRoot` injects the theme into each window. On a style change it sets `NSApplication.shared.appearance` so system controls and menus follow the light or dark appearance. `AppDelegate` sets the initial appearance before window creation.

To add a style, follow these steps.

1. Add a case to `VisualStyle` with a name, description and `palette`.
2. Define its colors in `Palettes.swift`.
3. Update `ThemeTests`. Body text must have a contrast ratio of at least 4.5:1 against the background.

Settings, toolbar popovers, the Appearance menu and the command palette list new styles automatically.

### Liquid Glass

`Theme/LiquidGlass.swift` contains the shared APIs.

| API | Use |
|---|---|
| `.liquidGlass(in:tint:isInteractive:)` | Place a view on a glass surface |
| `GlassGroup` | Render glass surfaces together so they can blend |
| `.liquidGlassID(_:in:)` | Animate transitions between glass surfaces that replace each other in a group |
| `.rtButton(_:)` | Apply the app's button style |
| `.softScrollEdge(_:)` | Fade content as it scrolls under a floating bar |

Each use has two guards.

- `#if compiler(>=6.2)` excludes the APIs at compile time on older Xcode versions.
- `if #available(macOS 26.0, *)` selects native glass on supported systems. Older systems use translucent materials and highlighted borders.

Use glass for controls that float above content, including the input area, `GlassPills`, command palette, banners and `LiveIsland` status indicator.

- Keep long text, code and large groups of cards on solid backgrounds with `.card(isSolid: true)`. Only the Liquid Glass style uses glass for other cards and buttons.
- Place text inside the glass view. Glass can cover sibling content in the same group.
- Apply `.themedPopover()` to popovers. Toolbar popovers do not inherit the window theme.

### Adding a workspace

1. Add a case to `Workspace` in `State/StudioStore.swift` with a name and icon.
2. Create a view under `Workspaces/`. Wrap the content in `PageLayout` and apply `.floatingBar()` to the bottom input area.
3. Add a case to `WorkspaceDetail` in `App/MainWindowView.swift`.

The enum supplies the sidebar, menus, shortcuts and command palette.

## React UI

The UI in `ui/` uses React 19 and Tailwind CSS v4. esbuild bundles it.

```sh
npm ci
npm run typecheck:ui
npm run build:ui
node ui/build.mjs --watch
```

Build output goes to `dist/ui`. The last command rebuilds on source changes. Run `roundtable web` in a second terminal and refresh the browser to see changes.

### Appearance and language

Web, Windows and Orca Studio 2.0 use the top-bar Appearance and language popover (`StylePicker.tsx`) and command palette (`⌘K` or `Ctrl+K`, `palette-commands.tsx`). Both use `state/theme.ts` and the current host’s `HostStorage`.

- `rt-ui-locale` stores System (`system`, default), 简体中文 (`zh`) or English (`en`). System checks `navigator.language` for Chinese and falls back to English.
- `rt-ui-font` stores `theme`, `sans`, `serif`, `rounded` or `mono`. The labels are Style default, Modern sans, Editorial serif, Humanist rounded and Technical mono. The default keeps each style’s font choices.
- `rt-ui-font-scale` stores Compact (`compact`), Default (`default`) or Large (`large`).

Orca’s `panel.tsx` starts with `system`. The panel and worker use `sidebarLocale` in `sidebar-panel.ts` to resolve unset preferences through `resolveLocale("system")`. Explicit choices override detection. The worker refreshes sidebar and status bar summaries when the language changes.

### Web source layout

| Directory under `ui/src/` | Responsibility |
|---|---|
| `protocol/` | Types matching Rust |
| `bridge/` | A `HostBridge` for each host |
| `state/` | `StudioStore` holds state, `StudioController` exchanges data and `room-views.ts` parses metadata |
| `app/` | Service setup, React hooks and window layout |
| `components/` | Shared controls |
| `features/` | Components grouped by feature |
| `pages/` | Seven pages |
| `materials/` | Browser-side text extraction from attachments |
| `styles/` | Design tokens and styles |

### HostBridge

Pages access external services only through `HostBridge`. `createHostBridge()` checks hosts in this order.

| Order | Host | Transport | Open in editor | Write MCP configuration |
|---|---|---|---|---|
| 1 | Tauri | IPC via `rpc`, `open_in_editor` and `desktop_info` | Yes | Yes |
| 2 | Orca | Plugin worker forwards requests | No | No. The plugin manifest includes it |
| 3 | Web | HTTP and SSE | No | Yes |

When the desktop window loads a page from an existing daemon, IPC access fails and the session uses HTTP throughout. The bridge chooses the transport once at startup. Retrying individual commands over another transport could execute them twice.

Use `capabilities` to decide which controls to show. Keep host-name checks out of components.

### State

Components call `controller.execute`. Results flow into `StudioStore` and update components subscribed to that state. Commands use the same three classes as [StudioStore on macOS](#studiostore).

- Get services with `useStudio()` and read state with `useStudioState(selector)`. Return stable values from selectors. Avoid allocating a new object or array on every call.
- Use `useRoomForm(key, initialValue)` to keep unsent form data per room.
- Call `studio.confirm` before actions that discard content, consume quota or send materials externally.
- Render model text only as React children. Use `components/Markdown.tsx` for Markdown. Never use `dangerouslySetInnerHTML` or `innerHTML`.
- Keep `.tsx` imports out of `.ts` files. The root `tsconfig.json` checks `.ts` files with JSX disabled.

### Plan page components

- `DiffViewer.tsx` lists files and offers side-by-side and unified views. `diff-parser.ts` and `split-diff.ts` parse changes. `DiffTables.tsx` renders the tables.
- `TaskGraphView.tsx` draws dependencies in SVG. Pure functions in `task-graph.ts` compute layers and coordinates.

The Swift equivalents are `DiffParser.swift`, `NativeDiffViewer.swift`, `TaskGraphLayout.swift` and `TaskDAGCanvasView.swift`.

### Adding a page or style

To add a page, update these files.

1. Create `XxxPage.tsx` in `pages/` and wrap its content in `PageFrame`.
2. Add the ID to `StudioTab` in `state/store.ts`.
3. Follow type errors to add the label in `features/labels.ts`, the icon in `components/WorkspaceRail.tsx` and the page mapping in `app/App.tsx`.
4. Add the page to `TAB_ORDER` in `features/labels.ts`. Type checking will miss this step.

The four style IDs are `paper`, `minimal`, `obsidian` and `glass`. To add another style, make two changes.

1. Define a set of `[data-style='name']` variables in `styles/themes.css`.
2. Register it in `StyleId` and `VISUAL_STYLES` in `state/theme.ts`.

Components use only classes mapped to variables, such as `bg-surface` and `text-muted`. `HostBridge.storage` stores the selection under `rt-ui-style`. The `glass` label is “深邃微光” on the web and “液态玻璃” on macOS.

## Windows desktop app

`hosts/desktop` uses Tauri v2 in a separate Cargo workspace with its own `Cargo.lock`. It also builds on macOS. Releases target Windows only.

```sh
npm ci
npm run desktop:dev
npm run desktop:build
```

The default `desktop-shell` feature requires `dist/ui` at compile time. Use `--no-default-features` to skip Tauri and check components such as tray text and editor launchers.

```sh
cargo check --manifest-path hosts/desktop/Cargo.toml --no-default-features
```

### Three modes in one executable

| Command | Behavior |
|---|---|
| `roundtable-desktop` | Open the window and system tray |
| `roundtable-desktop mcp` | Run MCP over standard input and output |
| `roundtable-desktop status` | Print the three status lines from the tray menu |

The last two commands accept `--data-dir`. External tools can use this executable for MCP without installing `roundtable` separately. The Windows release runs as a GUI application, so `status` output is invisible in a terminal.

### Window and tray

- At startup, check `ROUNDTABLE_PORT` (default 4317). If a daemon exists, open its web page. Otherwise the app runs the daemon and the window calls the in-process `AppService` over IPC.
- If another program occupies the port, the window still works. Other clients cannot connect until the port is available.
- Closing the window hides it in the tray. Choose Quit from the tray menu to end the process.
- New plan drafts trigger system notifications.

The page can open project files only in Cursor, VS Code or Orca. It cannot launch arbitrary executables or open files outside the project.

### Installers

NSIS uses `currentUser` mode in `tauri.conf.json` and requires no administrator privileges. MSI requires a numeric version. Increment `bundle.windows.wix.version` separately for each release. See [Windows installers](testing-and-release.md#windows-installers) for build commands.

## Orca plugin

The worker in `hosts/orca` forwards page requests to the local daemon and routes events to the sidebar and status bar. Business logic stays in the engine.

```sh
npm run build:ui
node hosts/orca/build.mjs
orca plugin check dist/orca --json
orca plugin dev load dist/orca --json
```

Paths in `orca-plugin.json` resolve from `dist/orca`. Load the built directory. The source directory cannot load directly. Since Orca opens a blank editor document, the build embeds styles in the script.

| File | Contents |
|---|---|
| `worker.ts` | Registers panel requests and commands and updates the sidebar and status bar |
| `daemon-client.ts` | HTTP and SSE client that starts `roundtable serve` if needed |
| `open-studio.ts` | Opens the main page and switches to the local project focused in Orca |
| `sidebar-panel.ts`, `panel.tsx` | Read-only status sidebar |

- The daemon runs in a separate process. Disabling the plugin leaves it running for other clients.
- Keep `roundtable` on `PATH`. `ROUNDTABLE_CLI` affects daemon startup only. The manifest fixes the MCP command at `roundtable`.
- Orca waits up to 120 seconds per request. Drafting can take longer. On timeout, the bridge throws `StillRunningError`, the page keeps showing “起草中” (drafting) and the completion event refreshes it.
- Failed requests never retry automatically because the command may already have run.
- `sidebar-panel.ts` imports `ui/src/features/labels.ts` and `ui/src/state/room-views.ts`. Update those imports if you move either file.

The repository root's `orca-plugin.json` belongs to the separate 1.x plugin.

In the 1.x plugin, the left rail (`#prefs`) and Members tab edit the same plugin preferences. Use Members when the rail controls are hidden. The sidebar follows the language, 中文 (简体中文, default) or English. The main page offers the four explicit families above and the same three sizes. Defaults are Modern sans and Default.
