# Roundtable architecture

中文文档: [ARCHITECTURE.zh.md](ARCHITECTURE.zh.md)

Roundtable 2.0 has a Rust engine, two UIs and several thin hosts. macOS uses native Swift views. The web app, Windows desktop app and Orca plugin share a React UI. The engine owns all business rules. The UIs display data and collect input. Hosts connect each UI to the local system.

The 1.x Node.js plugin in `src/`, `background.mjs` and `mcp.mjs` still runs independently, outside the layers below.

| Guide | Coverage |
|---|---|
| [Engine and providers](docs/backend-and-providers.md) | Files in each crate, storage, concurrency, plan execution and adding providers |
| [Protocol and MCP](docs/protocol-and-mcp.md) | HTTP endpoints, RPC methods, command formats and MCP tools |
| [UI and hosts](docs/frontend-and-hosts.md) | macOS app, React UI, Windows desktop app and Orca plugin |
| [Testing and releases](docs/testing-and-release.md) | Prerequisites, tests, packaging, CI and version numbers |

## Layers

The diagram shows build order. Dependencies run from right to left. Each layer has no knowledge of the layers to its right.

```
rt-protocol → rt-infra → rt-providers → rt-team     ┐
                                        rt-research ├→ rt-server → ui and hosts
                                        rt-plan     ┤
                                        rt-control  ┘
```

| Layer | Location | Responsibility |
|---|---|---|
| 0 Protocol | `crates/rt-protocol` | Entities, roles, reasoning effort and RPC commands. No I/O |
| 1 Infrastructure | `crates/rt-infra` | SQLite storage, data directories, Git, document extraction and child processes |
| 2 Providers | `crates/rt-providers` | Common adapters for provider CLIs and HTTP APIs |
| 3 Domain | `crates/rt-team`, `rt-research`, `rt-plan`, `crates/rt-control` | Staffing and discussion, blind research, planning and delivery. `rt-research` uses the staffing rules in `rt-team` |
| 4 Service | `crates/rt-server` | `AppService`, local HTTP and SSE (`http_rpc.rs`), method table (`rpc.rs`) and MCP (`mcp_stdio.rs` and `tools.rs`) |
| 5 Entry points | `ui/`, `hosts/`, `crates/rt-cli` | UIs, macOS app, Windows desktop app, Orca plugin and CLI |

Prefer pure functions for staffing, scheduling and state transitions. Keep database access and process launches in the outer layers.

The workspace contains nine Rust crates. The domain crate [rt-control](crates/rt-control/src/controllers.rs) reconciles each resource’s desired `spec` with its observed `status`. A charter drives independent proposals, RFC decisions, a work dependency graph and one delivery. Each change updates resource versions, saves a room snapshot and signals subscribers. `AppService` exposes the same run to both UIs and MCP. The CLI can also run the reconciler directly.

## Communication

React routes all external access through `HostBridge` (`ui/src/bridge/types.ts`). The macOS app uses `RpcClient`.

- `POST /api/rpc` accepts `{"method", "params"}` and returns `{"ok": true, "result"}` or `{"ok": false, "error"}`.
- `GET /api/events` opens an SSE stream. A `room.updated` event identifies the changed `room`. The UI fetches a fresh snapshot for the contents.
- `studio.command` reads or changes room state. It takes a `StudioCommand` and returns the latest `RoomSnapshot`. Use `workflows.*` for workflow templates and `mcp.*` for MCP settings.
- Snapshot reads (`read` in `discussion`) skip the lock. Other commands run serially. Drafting releases the lock and reserves only the current room, so other rooms remain available.

Maintain the Rust, TypeScript and Swift protocol types manually using the [protocol sync checklist](docs/protocol-and-mcp.md#protocol-sync-checklist). Entity fields use camelCase. Command fields retain snake_case, including `task_id` and `spec_hash`. A fixed effort level looks like `{"fixed": "high"}`.

`RoomSnapshot.metadata` has no static schema. Parse `study` and `plan` only in `ui/src/state/room-views.ts` on the web and in `StudyView.swift` and `PlanView.swift` on macOS. Parse `automation` only in `ui/src/state/automation.ts` and `AutomationView.swift`, and `quotaWaits` and `autoResumeQuota` only in `ui/src/state/quota.ts` and `QuotaModels.swift`.

## Adding a provider

Each provider implements `ProviderAdapter` from `crates/rt-providers/src/trait_def.rs`.

| Method | Responsibility |
|---|---|
| `metadata` | Return the ID, display name, default role and effort, and capability profile |
| `resolve_company` | Identify the model company so that members of different companies review each other. A default implementation exists |
| `discover` | Check local availability for automatic team formation |
| `list_models` | List available models |
| `build_invocation` | Convert a request to an executable name, arguments and stdin without a shell |
| `invoke` | Run the call, honor cancellation and return text |

Create an adapter file under `crates/rt-providers/src/adapters/` and register it in `adapters/mod.rs` and `registry.rs`. The UI reads `providers.list` automatically. See [Adding a provider](docs/backend-and-providers.md#adding-a-provider) for a code skeleton and full instructions.

Isolate each blind call (`Request.blind`). Start a fresh session and omit author identities from the prompt.

`Request.reply` says what counts as a complete answer. Studies and convergence need a tagged final text, so notes about the process are never taken for an answer. See [Complete replies](docs/backend-and-providers.md#complete-replies).

## React UI

The web app, Windows desktop app and Orca plugin share one build of `ui/` using React 19 and Tailwind CSS v4. See [macOS app](#macos-app) for the native client.

Every project opens in one studio with one input. The left rail lists projects only. See [Convergence](docs/frontend-and-hosts.md#convergence) for project states, stage questions and incremental reruns.

```
ui/src/
  protocol/     Types matching Rust
  bridge/       HostBridge implementations. index.ts checks Tauri, Orca, then web
  state/        store.ts holds state, controller.ts exchanges data,
                room-views.ts parses metadata, theme.ts manages styles
  app/          create-studio.ts assembles services, studio.tsx provides hooks,
                App.tsx defines the window layout
  components/   Title bar, sidebar, command palette, forms, icons, Markdown and diffs
  features/     Components grouped by convergence, plan, projects, records, settings and more
  pages/        ConvergencePage is the studio, PlanPage is the code plan
  styles/       themes.css defines variables for four styles.
                Other files style controls and body text
```

Data flows in one direction. Components call `controller.execute`. Results update `StudioStore`, which refreshes components subscribed to the affected state.

Ordinary commands run serially within each room. Rooms proceed independently. Drafting (`generate_draft` and `revise_draft`) can take minutes. The UI tracks it separately in `store.state.drafting` so ordinary commands can proceed. Users can stop plans or cancel research at any time. A snapshot with plan status `planning` also indicates drafting in progress.

Work that ran out of quota counts neither as running nor as failed. The UI shows it as waiting and leaves the room free for other work. See [Waiting for quota](docs/backend-and-providers.md#waiting-for-quota) for the rules and [Waiting work in the UI](docs/frontend-and-hosts.md#waiting-work-in-the-ui) for the interface.

### Editing the UI

- Use `useStudio()` for services, `useStudioState(selector)` for state and `useSnapshot()` for the current room. Return stable selector values and avoid allocating new objects or arrays on each call.
- Store unsent form data with `useRoomForm(key, initialValue)`. Each room keeps its own values across page changes.
- Use `Button` from `components/ui.tsx`. Errors thrown by `onPress` appear in the banner.
- Call `studio.confirm` before discarding content, spending quota or sending materials externally.
- Render user and model text only as React children. Use `components/Markdown.tsx` for Markdown. Never use `dangerouslySetInnerHTML` or `innerHTML`.
- Keep `.tsx` imports out of `.ts` files. The root `tsconfig.json` checks `.ts` files with JSX disabled.
- `hosts/orca` imports `features/labels.ts` and `state/room-views.ts`. Update those imports if either file moves.

### Styles

The web app, Windows desktop app and Orca Studio 2.0 share Settings → Appearance and language and the command palette (`⌘K` or `Ctrl+K`). Both update preferences through `state/theme.ts`. On macOS, use Settings (`⌘,`) → Appearance, the Appearance menu, toolbar or `⌘K` command palette.

| Preference | 2.0 choices in default-first order | React `HostStorage` | macOS `UserDefaults` |
|---|---|---|---|
| Language | System, 简体中文, English | `rt-ui-locale` | `rt.mac.language` |
| Font | Style Default, Modern Sans, Editorial Serif, Rounded, Monospace | `rt-ui-font` | `rt.mac.font` |
| Text size | Default, Compact, Large | `rt-ui-font-scale` | `rt.mac.fontScale` |

React applies the resolved language to `lang` and the typography choices to `data-font` and `data-font-scale`. Orca’s panel and worker read the Studio language key. A missing or invalid value takes the same `resolveLocale("system")` path as System. On macOS, `ThemedRoot` supplies the locale and adjusted `ThemePalette` to each scene and themed popover.

The 1.x plugin keeps its own defaults in `src/orca/prefs.ts`. The left rail (`#prefs`) and Members tab share the same controls. The sidebar reads the saved language, 中文 by default or English. Typography applies to the main page, with Modern Sans as the default and no style-based option.

Choose `paper` (default), `minimal`, `obsidian` or `glass` in those settings or the command palette (Cmd/Ctrl + K). `HostBridge.storage` saves the choice under `rt-ui-style`. The root element applies it through `data-style`.

Use variable-backed classes such as `bg-surface` and `text-muted`. Avoid literal colors in components. To add a style, make two changes.

1. Add a set of `[data-style='name']` variables to `styles/themes.css`.
2. Register the name and description in `VISUAL_STYLES` in `state/theme.ts`. The settings and command palette list it automatically.

### Adding a page

Prefer the studio drawer or a settings tab. If a full page is unavoidable, follow these steps.

1. Create `XxxPage.tsx` under `ui/src/pages/` and wrap its contents in `PageFrame`.
2. Add the ID to `StudioView` in `state/store.ts`.
3. Select the page in `ActivePage` in `app/App.tsx` and open it with `navigate`.

### Build

```
npm run typecheck:ui
npm run build:ui
```

The build produces `dist/ui/index.html`, `app.js` and `app.css` with identical copies of the script and stylesheet in `dist/ui/assets/`. The local server exposes `/`, `/app.js`, `/app.css` and `/assets/*`. The page loads from `/assets/`. Orca packaging reads the files at the build root.

## Hosts

All entry points share rooms, research history, plans and login data through `~/.orca-roundtable`. Override the directory with `ROUNDTABLE_DATA_DIR`.

| Entry point | Launch | Engine connection |
|---|---|---|
| CLI and web | `roundtable serve`, `roundtable web` | This process runs the daemon. The browser uses HTTP and SSE |
| macOS app | `hosts/macos` (SwiftUI) | Connects to an existing daemon or starts the bundled `roundtable serve` |
| Windows desktop app | `hosts/desktop` (Tauri v2) | Uses the daemon's page or in-process IPC, as described below |
| MCP | `roundtable mcp` | Uses stdin and stdout and opens `AppService` in process |
| Orca plugin | `hosts/orca` | The worker forwards requests to the local daemon and starts `roundtable serve` if needed |

The daemon listens on `127.0.0.1:4317`. Set `ROUNDTABLE_PORT` for Orca, macOS or Windows. When starting the daemon manually, pass the same port with `--port`.

A lease allows one HTTP daemon per data directory. Normal shutdown, including `SIGTERM` and Ctrl+C, releases it immediately. After a forced termination the lease expires within six seconds. `roundtable mcp` runs outside the lease. Its events bypass the daemon, so the UI polls every 15 seconds to pick up changes.

The process that starts a study or plan runs and controls it. The UI can display progress for MCP research. Use MCP's `research_control` to retry, skip or cancel it.

Only the user in the UI can merge plans. The user also approves them, unless they have turned on auto mode and confirmed automatic approval. The engine then approves drafts that meet the conditions in [Auto mode](docs/backend-and-providers.md#auto-mode). MCP tools can submit ideas, relay revisions and read results. They cannot approve, merge or turn on auto mode. Keep these operations out of MCP when adding tools or hosts.

### macOS app

The native Swift 6 app supports macOS 14 and later. It uses no third-party dependencies or WebView.

```
swift build --package-path hosts/macos
swift test --package-path hosts/macos
hosts/macos/.build/debug/RoundtableMac
scripts/package-macos-app.sh
```

The last command also builds the engine and produces `dist/macos/Roundtable.app` and a DMG.

| Directory under `Sources/RoundtableMac/` | Responsibility |
|---|---|
| `Models/` | Protocol types and view data derived from snapshots, independent of the UI |
| `Engine/` | Engine lookup, startup and shutdown, RPC and event streaming |
| `State/` | One `StudioStore` shared by all views for the current room, drafts, commands and notices |
| `Theme/`, `Components/` | Four palettes and shared controls, including Markdown, formulas, diffs and dependency graphs |
| `App/`, `Workspaces/` | Windows, project sidebar, menu bar, settings, the studio, the code plan and the archive |

#### Engine connection

- Search `ROUNDTABLE_ENGINE_BIN`, the `roundtable` executable beside the app executable, then `target/release` and `target/debug` in the source tree.
- Reuse an existing Roundtable daemon and leave it running on quit. Otherwise start one and stop it on quit. If another program occupies the port, select a free one.
- Normal engine shutdown releases the lease immediately, allowing an immediate restart. Only forced termination requires waiting for expiry, up to six seconds.
- Finder supplies a minimal `PATH`. Add common CLI installation directories when launching the engine.
- Load data before waiting for the event stream. The connection registers only after the first byte, which can take until the first heartbeat at 15 seconds.

Closing the window leaves the app in the menu bar and work continues. The app asks before quitting if work is in progress.

#### Editing the native client

- Mirror protocol changes in `crates/` to `Models/` and `ui/src/protocol/`.
- Add styles in `VisualStyle` and `Palettes.swift`. Tests check text contrast.
- `Theme/LiquidGlass.swift` uses the system `glassEffect` on macOS 26 and later and translucent materials on earlier systems. The `#if compiler(>=6.2)` guard keeps older Xcode versions compatible. Use glass for floating elements such as the input area, pill selectors (`GlassPills`), command palette and popovers. Keep long text, diffs and large groups of cards solid with `.card(isSolid: true)`. The Liquid Glass style also applies glass to other cards and buttons.
- Place text inside the glass view. Glass layered behind text can obscure sibling content in the same group.
- Apply `.themedPopover()` to popovers. Toolbar popovers do not inherit the window theme.
- Extend the studio instead of adding workspaces. `Workspace` has two cases, `convergence` and `plan`. The sidebar, the Projects menu and `⌘1` to `⌘9` list projects.

### Windows desktop app

This host ships only on Windows. macOS uses the native app above.

- Check the port at startup. If a daemon exists, open its web page. Otherwise run the daemon and call the in-process `AppService` over IPC from the window.
- Pages loaded from the daemon lack IPC access. They switch to HTTP automatically and cannot use Open in Editor.
- Closing the window hides it in the tray. Choose Quit from the tray menu to end the process.
- `hosts/desktop/Cargo.toml` defines a separate workspace. The default `desktop-shell` feature builds the Tauri window. With `--no-default-features`, checks cover only components such as tray text and editor launchers.
- The same executable provides `mcp` and `status` subcommands.

### Orca plugin

```
npm run build:ui
node hosts/orca/build.mjs
orca plugin check dist/orca --json
```

Paths in `hosts/orca/orca-plugin.json` resolve from the packaged `dist/orca` directory. Load the build, since the source directory cannot load directly. Install `roundtable` locally and use `ROUNDTABLE_CLI` to specify its location if needed.

Orca waits up to 120 seconds per request. Drafting can take longer. On timeout, the page indicates that work continues and refreshes when the completion event arrives.
