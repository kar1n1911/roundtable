# UI and host development

中文文档: [frontend-and-hosts.zh.md](frontend-and-hosts.zh.md)

Roundtable has two UIs. macOS uses a native Swift app. The web app, Windows desktop app and Orca plugin share the React UI in `ui/`. The Rust engine owns the business rules. Both UIs display state and submit commands.

- [macOS app](#macos-app)
- [React UI](#react-ui)
- [Windows desktop app](#windows-desktop-app)
- [Orca plugin](#orca-plugin)

Implement each UI feature in both clients. For protocol changes, follow the [protocol sync checklist](protocol-and-mcp.md#protocol-sync-checklist).

## Convergence

Both clients use two columns. The left has New Idea (room `main`) at the top, the projects in a section of their own and settings at the bottom. The right shows one studio for the selected project. There are no other pages to choose from. A code plan temporarily covers the studio, and the archive opens on top of it.

`startNewIdea()` in both clients handles every way to New Idea. It opens an empty page and sets `isNewIdea`, which keeps the last finished run closed during background reads. A run in progress clears the flag and is shown instead, and it stays on screen when it ends. Earlier runs are offered on the empty page. After a restart, the app shows the last result of the room it opens.

`control.project_brief` supplies the project state, and the studio follows it.

| `projectState` | Studio |
|---|---|
| `idea_only` | Goal input. A finished result offers `control.materialize_project` |
| `untouched_project` | Project summary and `control.analyze_project`, or a goal of the user's own |
| `worked_project` | Latest run and a version picker when there is more than one |

Every state has one input. `OmniComposer.tsx` and `OmniComposerView.swift` choose its actions.

- **Models.** Connected providers appear as chips. `seat-choice.ts` and `SeatChoice.swift` turn them into `nodes`. A single model becomes `:architect` and `:skeptic`. Two or more active seats in the room replace the chips.
- **Attachments.** Up to five UTF-8 text or code files, each smaller than 32 KiB, travel inside the goal, question or change. Both clients write and read the same markers, so keep `attachments.ts` and `Attachments.swift` identical.
- **Stage target.** Selecting a stage in the graph opens its evidence in a drawer and points the input at it. Explain calls `control.explain`. Modify & Re-run calls `control.revise_stage`. The hint about what will be recomputed only explains the engine's rules. Clicking the stage again, the close button or `Esc` clears the selection.
- **Auto mode switch.** It sits in the input toolbar for a new goal and beside the plan title. Both send `workspace.set_auto_mode` for the room. While it is on, plan commands carry `auto: true`. See `features/automation/` and `AutomationControls.swift`.
- **Plan banner.** While a plan drafts, runs, needs the user or has stopped halfway, a banner above the studio opens it. One line shows the current step, repairs and calls. It expands to the log and the grounds for approval.
- **Recovery card.** When review does not pass, one card offers two ways on with one optional note. Fix Unpassed Items Only keeps what has passed. Rewrite starts over. The card states how many drafts and repairs were used. Blocked plans send `decide_blocked_task` with `*` or `revise_draft`. Stopped plans with a `building` branch, and blocked plans without a blocked task, offer Continue, which sends `approve` with the same version and hash. Finished runs send `control.revise_stage` with `unpassed` or `charter`. Other failed or stopped plans, and failed runs without unpassed items, offer only the rewrite. Unsent notes survive room switches and clear after a successful submission. See `RecoveryCard.tsx` and `RecoveryCard.swift`.

During a run, the graph and the evidence follow the current stage until the user selects another. After it finishes, the unified document takes the page and disagreements stay collapsed. The drawer sits beside the document when the studio is at least 780 points wide and stacks otherwise.

Both clients follow `room.updated` and load saved runs through the control RPCs. The picker lets you inspect earlier results while a new run continues.

React draws SVG edges in [FlowGraph.tsx](../ui/src/features/convergence/FlowGraph.tsx). SwiftUI draws the graph in [ConvergenceFlowCanvas.swift](../hosts/macos/Sources/RoundtableMac/Components/ConvergenceFlowCanvas.swift). Solid lines show dependencies and dashed lines show consultations. The evidence includes each revision and review. The disagreement table pairs competing positions with decisions. Section lineage links the unified Markdown back to tasks and verifiers. Turn into Code Plan forms a team if the room has none, then drafts a plan from the goal and result. Execution requires the user's approval unless [automatic approval](backend-and-providers.md#auto-mode) applies. Merging always requires the user.

## Waiting work in the UI

Drafts, plans, convergence runs and studies that ran out of quota share one card, `QuotaWaitCard` in both clients. The engine decides who may take over and when work goes on, see [Waiting for quota](backend-and-providers.md#waiting-for-quota). The clients only show its answers.

| Part | Content |
|---|---|
| Title | Who ran out of quota or credit, or that the work is resuming |
| Line | When it resumes, when the next attempt is, or why the user has to decide. A time on another day includes the date |
| Kept | The names in `kept`. Names a client does not know are left out |
| Resume Now | `quota.resume` |
| Replace Member | `quota.replace` after a confirmation, which warns when a task has to start over. Participants of the run or study are not offered |
| Stop Waiting | `quota.stop`. Shown only while `resumeAtMs` is set |
| Further buttons | Cancel Run for convergence, Redraft for a plan or draft in the state `needs_user` |

- The card is neutral while the work waits and uses the warning color for `needs_user`. The room shows Waiting for quota or Action needed in the same way.
- Plans show the card in the banner and on the plan page, where it takes the place of the recovery card. A `blocked` plan shows both, because its task still needs a decision.
- A waiting run keeps its phase, so check `waiting` before treating it as active or failed. Its stages can be read, but not asked about or changed. If the record in `quotaWaits` is missing, the card still offers to cancel the run.
- A waiting study does not lock the room. Its card is in the archive, where a resting seat can be skipped.
- Starting a run or drafting a plan ends the one that waits. Both clients ask first (`replacing.ts`, `askToReplace`).
- Results list `absentSeats`. Provider cards show resting accounts from `quota.status`. Advanced Seats has the checkbox for automatic resuming, which applies to all projects.
- Keep the texts of `quota-text.ts` and `QuotaText.swift` the same. English for the reasons of the engine is in `engine-quota.ts` and `QuotaDiagnostics.swift`.

## Provider settings

Click the top-bar connection pill to open **Settings → Providers**. Both clients group connected and unavailable providers, show login and version details, and let users test a model or edit its configuration. The status check runs automatically. A model request runs only when the user clicks Test.

- React uses [SettingsModal](../ui/src/components/SettingsModal.tsx) for the web, Windows and Orca Studio. Press `⌘,` or `Ctrl+,` to open it. [ProviderController](../ui/src/features/settings/provider-controller.ts) probes on connection and reconnect, shares pending refreshes and serializes saves.
- macOS opens [ProvidersSettingsView](../hosts/macos/Sources/RoundtableMac/App/ProvidersSettingsView.swift) in the first Settings tab (`⌘,`). `StudioStore` loads status at startup. The toolbar tooltip lists connected providers, authentication methods and versions. The menu bar, the studio and `⌘K` also open this tab.

[AddCustomProvider](../ui/src/features/settings/AddCustomProvider.tsx) and [AddCustomProviderView](../hosts/macos/Sources/RoundtableMac/App/AddCustomProviderView.swift) offer HTTP presets for OpenRouter, DeepSeek, SiliconFlow, Ollama and vLLM / LiteLLM, plus OpenCode, Aider and generic stdin templates. Switching presets clears the key. Both editors preserve quoted arguments, including spaces, and pass `{model}` and `{prompt}` through to the engine. CLI fields select `stdin` or `arg` and name the key variable (`apiKeyEnv`). Manual Models edits `customModels`. Vendor Group controls cross-company review. After a save or confirmed removal (`providers.remove`), the member picker reflects the updated provider list.

Advanced Seats is another settings tab for adding, pausing and editing seats, applying presets and setting project permissions. React implements it in [SeatsSettings.tsx](../ui/src/features/members/SeatsSettings.tsx) and SwiftUI in [SeatsSettingsView.swift](../hosts/macos/Sources/RoundtableMac/App/SeatsSettingsView.swift). The top bar shows a badge only when access goes beyond read-only. Clicking it opens this tab. The automatic approval checkbox comes first and is available without a project. Checking it asks for confirmation. Clearing it takes effect at once. The checkbox for automatic resuming follows and needs no confirmation.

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
| `Models/` | Protocol types, `StudioCommand`, the snapshot projections `StudyView`, `PlanView`, `AutomationView` and `QuotaWait`, and pure rules for seats, stages and attachments. No UI dependencies |
| `Engine/` | Engine discovery, startup and shutdown, RPC, event streaming and opening projects in external apps |
| `State/` | One `StudioStore` shared by all views, plus system notifications |
| `Theme/` | Palettes for four styles, cards and Liquid Glass |
| `Components/` | Shared controls for Markdown, formulas, diffs, dependency graphs, the command palette and pill selectors |
| `Workspaces/` | The studio with its input, result, evidence and plan banner, plus the code plan and the archive |
| `App/` | App entry point, main window, project sidebar, toolbar, menu bar popover, file drops and settings |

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

Route all writes through `execute`. The `quota.*` methods have no `StudioCommand` and use `submit(_:_:)`, which has the same rules. The three command classes run independently.

| Class | Commands | Scheduling |
|---|---|---|
| `short` | Ordinary commands | One at a time per room. Other rooms proceed independently |
| `draft` | Draft or revise a plan | Wait up to one hour without blocking other commands |
| `stop` | Stop a plan or cancel research | Submit at any time |

Check `snapshotVersion` and `navigationVersion` before applying asynchronous results so stale responses cannot overwrite current state. Each room keeps unsent input in its own `RoomDraft`.

Write refreshed data through `update(_:_:)`, which skips equal values so polling does not redraw unchanged views.

- Run background reads through `background` (`Coalescer`). It runs one job per key and merges the changes that arrive meanwhile into one more run.
- Read rooms that are not open with `refreshLiveControl`, which asks for `control.runs` only. A whole `RunSnapshot` can take hundreds of kilobytes.
- Stopping a run, asking about a stage and starting or revising a run each have their own set of busy rooms. Never let a stop wait for another action.
- `cancelExplain` ends only the wait. The engine finishes the answer, uses the quota and adds it to the run.

### Main window

- `WindowFrames.swift` contains the pure geometry. `MainWindowCoordinator` configures the window, remembers its last ordinary size and reopens it. Call `AppDelegate.showMainWindow()` to show the window so an existing one is reused.
- When the window opens already filling the screen, AppKit has no smaller size to restore. The coordinator supplies one, then lets AppKit handle Zoom. Keep SwiftUI's window delegate in place.
- Avoid `.toolbarBackground` with a color. It stops title bar double-clicks from reaching AppKit. The hidden background has the same effect, so `TitleBarBehavior.swift` handles double-clicks that AppKit ignores and follows the action chosen in System Settings.
- `TitleBarBehavior.swift` also hides the material behind the full-screen toolbar by looking up a private AppKit class name. If a macOS update renames the class, the gray strip returns and everything else keeps working.

### Pages and layout

- Give `PageLayout` a footer only when the page has one. It then adds the soft edge and the bottom inset. Without a footer, the inset would swallow clicks meant for the page.
- `ProjectApp.installed` looks up editors once per launch because views read it while drawing. A newly installed editor appears after a restart.
- Do not make each diff row selectable. Every selectable `Text` adds an AppKit view, which makes large diffs slow to scroll. The file header copies the whole change instead.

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

Use glass for controls that float above content, including the input area, `GlassPills`, command palette and banners.

- Keep long text, code and large groups of cards on solid backgrounds with `.card(isSolid: true)`. Only the Liquid Glass style uses glass for other cards and buttons.
- Place text inside the glass view. Glass can cover sibling content in the same group.
- Apply `.themedPopover()` to popovers. Toolbar popovers do not inherit the window theme.

### Extending the studio

Prefer the existing studio over another workspace.

- Show details of a run in the drawer. Selection rules live in `Models/StageSelection.swift` and content in `Workspaces/ConvergenceEvidence.swift`.
- Put new input actions in `OmniComposerView.swift` and their logic in a `StudioStore` extension.
- Add rarely used options as a tab in `App/SettingsView.swift` with a case in `SettingsTab`.
- `Workspace` has two cases, `convergence` and `plan`. The sidebar, the Projects menu and `⌘1` to `⌘9` list projects through `projectRooms`, which leaves out the room for ideas.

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

Web, Windows and Orca Studio 2.0 use Settings → Appearance and language (`AppearanceSettings.tsx`) and the command palette (`⌘K` or `Ctrl+K`, `palette-commands.tsx`). Both use `state/theme.ts` and the current host’s `HostStorage`.

- `rt-ui-locale` stores System (`system`, default), 简体中文 (`zh`) or English (`en`). System checks `navigator.language` for Chinese and falls back to English.
- `rt-ui-font` stores `theme`, `sans`, `serif`, `rounded` or `mono`. The labels are Style default, Modern sans, Editorial serif, Humanist rounded and Technical mono. The default keeps each style’s font choices.
- `rt-ui-font-scale` stores Compact (`compact`), Default (`default`) or Large (`large`).

Orca’s `panel.tsx` starts with `system`. The panel and worker use `sidebarLocale` in `sidebar-panel.ts` to resolve unset preferences through `resolveLocale("system")`. Explicit choices override detection. The worker refreshes sidebar and status bar summaries when the language changes.

### Web source layout

| Directory under `ui/src/` | Responsibility |
|---|---|
| `protocol/` | Types matching Rust |
| `bridge/` | A `HostBridge` for each host |
| `state/` | `StudioStore` holds state, `StudioController` exchanges data `room-views.ts`, `automation.ts` and `quota.ts` parse metadata |
| `app/` | Service setup, React hooks and window layout |
| `components/` | Shared controls |
| `features/` | Components grouped by feature. `convergence` holds the studio, `records` the archive and `settings` the providers |
| `pages/` | `ConvergencePage.tsx` for the studio and `PlanPage.tsx` for the code plan |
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

- `ApprovalGate.tsx` shows the draft review, the sensitive path warning, the repair limit and a shortcut to the automatic approval setting. `TaskAttempts.tsx` lists the earlier drafts of a task and who worked on each. Task cards and graph nodes show the number of the current draft.
- Parse `metadata.automation` only in `state/automation.ts`. `automation-text.ts` turns phases and log entries into text. Show the engine's findings as they are and do not repeat its approval checks.
- `DiffViewer.tsx` lists files and offers side-by-side and unified views. `diff-parser.ts` and `split-diff.ts` parse changes. `DiffTables.tsx` renders the tables.
- `TaskGraphView.tsx` draws dependencies in SVG. Pure functions in `task-graph.ts` compute layers and coordinates. `PlanPage.tsx` holds the task to go to, and `PlanTasks.tsx` the selected one. Selecting a node or a card title highlights both and the edges between the task and its direct neighbors. The graph scrolls only sideways, so a vertical wheel still scrolls the page.
- `WorkloadLine.tsx` shows the split of the work between the task heading and the graph. It is labeled as planned for a draft, and hidden unless at least two members take part. The tooltip lists percentages and explains that they are not account quota.
- `state/plan-workload.ts` words the split and each attempt. A member counts as reviewer only with a `verdict`. Otherwise the text says that the review was not finished or not reached. `PlanWorkload.swift` has the same rules, and both test suites use the same data.

The Swift equivalents are `ApprovalGate.swift`, `WorkloadLine.swift`, `TaskAttemptsView.swift`, `AutomationView.swift`, `DiffParser.swift`, `NativeDiffViewer.swift`, `TaskGraphLayout.swift` and `TaskDAGCanvasView.swift`. macOS also has buttons that move the graph one column at a time.

### Long pages

A plan can have 24 tasks, a goal of many pages and thousands of changed lines. Both apps show the beginning first and load the rest while the user scrolls. What was loaded stays, also when a new snapshot arrives.

| Content | Web | macOS |
|---|---|---|
| Task cards | 6 at first, then 6 at a time | `LazyVStack` in `PlanTasksView.swift` |
| Unified results and reports of more than 40 blocks | 40 at a time (`LongMarkdown`) | `LazyVStack` in `NativeMarkdownView.swift` |
| Diff | All file headers, one file open. 240 rows at first, and a button after 2,000 | `NativeDiffViewer.swift`, lazy rows |
| Goal of more than 1,200 characters or 12 blocks | Beginning only, with Show all (显示全部) | The same, in `PlanGoalView.swift` |

- `progressive-rules.ts` has the sizes of the batches and `Progressive.tsx` the loading. The row that loads more is also a button, for the keyboard and for browsers without `IntersectionObserver`.
- Tasks that were finished when the page opened are folded. One that finishes while the page is open stays open. Errors, questions and buttons are never folded.
- To go to an item, mount and open it first, scroll without animation, then correct the position once its real height is known. A new choice replaces the old one. See `useReveal` in React and `CardReveal.swift` in SwiftUI.
- In SwiftUI, give the nodes of the graph identifiers that differ from those of the cards, also in `ForEach`. Otherwise `scrollTo` finds the node instead of a card that is not laid out yet.
- `markdown-index.ts` finds a section by its heading and occurrence before it is mounted. The macOS app has no links from the lineage to a section.
- `step-preview.ts` and `StepPreview.swift` cut long goals by the same rules. Copying always takes the whole text.
- Find in page of a browser covers only what has been loaded.

### Steps in dense text

Models often write a whole specification as one paragraph. `StepText.tsx` and `StepTextView.swift` give every numbered step, group heading and note, such as `Windows 手测：`, a row of its own. Use them for task requirements, decisions, delivery summaries, plan goals and constraints, and the scope, contract and thesis of a stage.

- `step-text.ts` and `StepText.swift` with `StepScanner.swift` hold the rules. A step starts after a sentence, a line break or a heading, and its numbers must count up. Nothing is split inside brackets or code. Only layout changes: the stored text stays as it is.
- Both test suites read `ui/tests/fixtures/step-text.json`. Change the rules in both languages and add a case there.
- Plans are shown as plain text because `*` and `\` are common in paths. Pass `markdown` in React only for convergence evidence.

### Adding a page or style

Prefer the studio drawer or a settings tab over a new page. For a settings tab, add the ID to `SettingsTab` in `state/store.ts` and an entry to `PAGES` in `components/SettingsModal.tsx`.

If a full page is unavoidable, follow these steps.

1. Create `XxxPage.tsx` in `pages/` and wrap its content in `PageFrame`.
2. Add the ID to `StudioView` in `state/store.ts`.
3. Select the page in `ActivePage` in `app/App.tsx` and open it with `navigate`.

`app/shortcuts.tsx` handles `⌘K` and `⌘,` (`Ctrl` on Windows). The digits 1 to 9 switch projects in the desktop window only, since browsers and Orca use them for tabs.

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
- On macOS, `TitleBar.tsx` leaves room for the window buttons and removes it in full screen. `bridge/tauri-window.ts` asks Tauri for the full-screen state because a maximized window can be as tall as a full-screen one on displays with a notch.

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
