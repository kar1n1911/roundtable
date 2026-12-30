# Roundtable 2.0 · 圆桌

中文文档: [README.zh.md](README.zh.md)

Roundtable asks models to answer independently, review each other's work anonymously and summarize the evidence and disagreements. You decide what to conclude, which plans to approve and what to merge.

The first workspace, [Convergence](#convergence), turns one goal into a reviewed document. Select any section to trace the proposals, decisions and revisions behind it.

![Roundtable research workspace](listing/cover.png)

Roundtable runs locally and uses the model accounts you've already signed into. A research round has four phases.

1. **Independent answers.** Each seat sees only the question and materials. Other answers stay hidden.
2. **Cross-review.** Each seat reviews the other anonymous submissions and starts its verdict with `[OK]` or `[DISPUTE]`.
3. **Verification.** If anyone disputes a finding or omits an explicit `[OK]`, all seats check the evidence again.
4. **Synthesis.** One seat summarizes agreement, disagreements and gaps in the evidence.

Ask a follow-up question or turn the report into an implementation plan. Once you approve the plan, Roundtable runs it in isolated copies and delivers the result on a local branch. You choose whether to merge it.

![Demo report comparing two experimental conditions with four follow-up options](listing/report.png)

In this example, median search latency fell from 120 ms to 84 ms with caching enabled. The second group also ran 100 extra warm-up requests. Attach the CSV and experiment log and select Experiment Design. Each seat checks the data independently and reviews the others' findings. Choose Follow-up Experiment to design a controlled comparison based on the report.

**Current version: 2.0.0-alpha.4.** The engine has been rewritten in Rust. The [1.x plugin](#1x-plugin) still runs on Node.js and lives at the repository root.

**Data sharing and quota.** Adding a member authorizes Roundtable to send the room's discussions, materials and tasks to that model provider whenever it selects the member. Calls consume your account quota. Try a room without sensitive content first.

[Install](#local-installation) · [User guide](#user-guide) · [Permissions and trust boundaries](#permissions-and-trust-boundaries) · [2.0 limitations](#20-limitations) · [Developer documentation](#developer-documentation)

## Local installation

All four entry points use the same engine and share rooms, research history and plans through `~/.orca-roundtable` by default.

Install and sign in to each model CLI you want to use. Roundtable finds `claude`, `codex` and `agy` on `PATH`. Plan execution also requires `git`, and acceptance checks require `node`.

### macOS app

The native Swift app requires macOS 14 or later. It uses system Liquid Glass effects on macOS 26 and later.

- **Download.** Find an `app-v` release on [GitHub Releases](https://github.com/kar1n1911/roundtable/releases), download `Roundtable-*.dmg` and drag Roundtable into Applications. Downloads currently support Apple silicon only.
- **Build from source.** With the Rust and Swift toolchains installed, run `bash scripts/package-macos-app.sh` in the repository. It creates `dist/macos/Roundtable.app` and a DMG in the same directory.

The distributed app has an ad hoc signature and lacks Apple notarization. If macOS blocks the first launch, go to System Settings → Privacy & Security and choose Open Anyway.

The left column lists workspaces and projects. The current page occupies the center. The seat panel on the right shows each member's model, role, reasoning effort and status. Closing the window keeps the app running in the menu bar. Its popover shows active research and plans awaiting your decision. The app starts the engine automatically and stops the engine it started when you quit.

| Shortcut | Action |
|---|---|
| `⌘1` to `⌘7` | Switch among the seven workspaces |
| `⌘K` | Open the command palette to switch workspaces, projects or styles, or form a team automatically |
| `⌘O` | Open a project directory |
| `⌘N` | Create a Git project |
| `⌥⌘I` | Show or hide the seat panel |
| `⇧⌘R` | Refresh the current room |
| `⌘↩` | Send the contents of the active input area |
| `⌘,` | Open settings for providers, appearance, engine and MCP integration |

Switch styles at any time. The choices are Editorial Paper (纸墨学术, default), Utilitarian Minimal (极简暖灰), Linear Obsidian (冷峻工程) and Liquid Glass (液态玻璃).

### Windows desktop app

Choose one installer from the same GitHub release.

- `Roundtable_x64-setup.exe` installs for the current user without administrator privileges.
- `Roundtable_x64.msi` provides an MSI package.

Both installers are unsigned, so Windows may display a SmartScreen warning.

Closing the window leaves the app in the system tray. The tray menu shows active research and plans awaiting approval. Choose Quit to exit. Windows shares the web UI and its four styles. The fourth style is Midnight Glass (深邃微光). The app includes an MCP server, so you can use MCP without installing a separate CLI.

### CLI and web app

Build the CLI from source. There is no standalone CLI release yet. The macOS bundle includes the same executable at `Roundtable.app/Contents/MacOS/roundtable` without the web assets.

```sh
git clone https://github.com/kar1n1911/roundtable.git
cd roundtable
npm ci
npm run build:ui
cargo build --release -p rt-cli
target/release/roundtable web --port 4317 --open
```

The server looks for `dist/ui` under the working directory. When starting it elsewhere, pass `--ui-dir <repo>/dist/ui`. Without those files, the page returns 404 while the API remains available.

| Command | Action |
|---|---|
| `roundtable web`, `roundtable serve` | Start the daemon and web UI. Both commands are equivalent. `--port` defaults to 4317, `--open` launches the browser and `--ui-dir` selects the web directory |
| `roundtable converge` (alias `demo`) | Run a fixed offline example. Add `--goal` for live calls or `--web --open` for the full app on port 4318 using `dist/ui` |
| `roundtable status` | Show version, data directory, daemon availability and rooms |
| `roundtable providers` | List providers, default roles and capability profiles |
| `roundtable templates` | List the 13 team presets |
| `roundtable reports <room> [round]` | Read published research reports |
| `roundtable mcp` | Run the MCP server over standard input and output |

All commands except `converge`, `demo`, `web`, `serve` and `mcp` print JSON. Every command accepts `--data-dir`. You can also set `ROUNDTABLE_DATA_DIR`. Only one daemon can run per data directory.

### Connecting Claude Code, Codex and Cursor

On Members and Integrations (成员与接入), choose One-click Setup (一键接入) to register Roundtable as an MCP server.

| Client | Configuration file |
|---|---|
| Claude Code | `~/.claude.json` |
| Codex | `~/.codex/config.toml` |
| Cursor | `~/.cursor/mcp.json` |

Roundtable preserves other settings and leaves existing `roundtable` entries unchanged. If you move the executable, update the path manually. For manual setup in JSON clients, use this configuration.

```json
{
  "mcpServers": {
    "roundtable": {
      "command": "/Applications/Roundtable.app/Contents/MacOS/roundtable",
      "args": ["mcp"]
    }
  }
}
```

For Codex, use TOML.

```toml
[mcp_servers.roundtable]
command = "/Applications/Roundtable.app/Contents/MacOS/roundtable"
args = ["mcp"]
```

Once connected, ask the agent to use Roundtable for a task. It submits the idea with `goal` and waits with `wait_result`. Ask it to pass the project's absolute path as `project`. Otherwise it uses `main`, which has no project. Tools cannot approve plans or merge changes. See the [MCP tool reference](docs/protocol-and-mcp.md#mcp-tools).

### Orca plugin

The 2.0 plugin forwards requests to the local `roundtable` process. It requires Orca 1.4.276 or later and `roundtable` on `PATH`.

```sh
npm ci
npm run build:ui
node hosts/orca/build.mjs
orca plugin dev load dist/orca --json
```

### 1.x plugin

The Orca Marketplace still distributes 1.x. It requires Node.js 22.13 or later and runs independently of the Rust engine. Its source lives in `src/`, `background.mjs` and `mcp.mjs`. To install from source, run these commands.

```sh
node configure.mjs
orca plugin types . --json
orca plugin dev load . --json
```

Both versions share a data directory. Discussions, tasks and published reports appear in both. Each version stores members, plans and custom workflows separately, so form your team again in 2.0. Never let both versions work on the same room simultaneously. For the full 1.x manual, see the README at tag `v1.7.0-beta.2`.

## User guide

### Convergence

Open Convergence with `⌘1` on macOS. The remaining shortcuts, `⌘2` through `⌘7`, open Research, Plans & Delivery, Discussion, Task Board, History and Members in order.

Enter a goal and start a run. Seats propose solutions independently and review anonymous proposals. A synthesizer records the competing positions and decisions in a shared RFC. Idle peers claim work as its dependencies finish. They can consult upstream authors. A reviewer from another company checks each result when available. A dispute triggers one revision. The final document links each section to its source tasks and reviewers.

The following command uses account quota. Progress goes to stderr and the summary and Markdown go to stdout. Use `--room` to select a room and `--cwd` to set the working directory.

```sh
roundtable converge --nodes claude,codex --goal "Compare two cache policies and recommend one with measurable acceptance criteria."
```

### Language, font and text size

In 2.0, choose System (the default), 简体中文 or English. System uses Simplified Chinese for a Chinese language preference and English otherwise. On macOS these choices appear as System Default, Chinese (Simplified) and English.

Choose Style Default to keep the current style’s fonts, or select Modern Sans, Editorial Serif, Rounded or Monospace. The React UI calls the last two Humanist rounded and Technical mono. Text sizes are Compact, Default and Large. Changes take effect immediately.

| Client | Where to change preferences | Where they are saved |
|---|---|---|
| Native macOS | Settings (`⌘,`) → Appearance, the Appearance menu, the toolbar or the command palette (`⌘K`) | `UserDefaults` keys `rt.mac.language`, `rt.mac.font`, `rt.mac.fontScale` |
| Web, Windows and Orca Studio 2.0 | Open Appearance and language in the top bar or use the command palette (`⌘K` or `Ctrl+K`) | Each host’s `HostStorage` keys `rt-ui-locale`, `rt-ui-font`, `rt-ui-font-scale` |

The Orca 2.0 sidebar follows Studio’s language. In the 1.x plugin, use the left rail (`#prefs`) or the Members tab, which stays available in narrow windows. Choose 中文 (简体中文, the default) or English. The sidebar follows that choice. The main page offers the four explicit font families, starting with Modern Sans, and the same three sizes.

### Open a project

Each directory has its own room. Open an existing directory, create an empty one or create a Git project. The Git option initializes `main` with an empty commit. Without a project, use Project-free Discussion (无项目讨论) for discussion and research. Plans require a project.

### Check your model connections

Click the connection indicator in the top bar or open **Settings → Providers** with `⌘,` on macOS or `Ctrl+,` on Windows. Expand Claude Code (`claude`), Codex CLI (`codex`) or Gemini (`agy`) to check the executable path, version, login method and account details when available. If you just signed in, click **Refresh**. **Test Connection** sends a short request to the model and may use quota.

You can choose a different executable, set the default model and hide models from pickers. For a local OpenAI-compatible service, set the base URL to `http://127.0.0.1:11434/v1` for Ollama or `http://127.0.0.1:1234/v1` for LM Studio. Add an API key if the service requires one. The engine saves keys in [providers.local.json](docs/backend-and-providers.md#provider-connections) on this machine. Keep that file private.

### Form a team

On Members and Integrations, choose Auto Team (自动组队). Roundtable detects local providers and assigns roles without calling a model. If only one provider is available, it adds a second seat from that provider for review.

| Provider | Connection |
|---|---|
| Claude Code | Local `claude` login |
| Codex | Local `codex` login |
| Gemini | Local `agy` login |
| ChatGPT | Separate browser authorization, described below |
| Local HTTP | OpenAI-compatible service on `127.0.0.1`, default port 1234 |
| Orca session | The engine retains the adapter. Version 2.0 cannot add these members yet |

The 2.0 UI has no ChatGPT sign-in flow yet. Run `node scripts/chatgpt.mjs login` from the source directory. The script saves authorization in `~/.orca-roundtable/oauth/session.json`. The engine cannot refresh expired credentials. When you see “登录已过期” (login expired), run `node scripts/chatgpt.mjs models` to refresh them.

You can add multiple seats from one provider and set each seat's model, role and reasoning effort separately. They share account quota. Identical models may share blind spots, so involve models from different companies for important conclusions.

The 13 presets include six three-person teams and seven seven-person teams. You can also import and export JSON. A duplicate member name causes the entire import to fail.

Reasoning effort defaults to automatic. Discussion uses low effort, implementation and synthesis use medium, and answers, review, verification and plan drafting use high. Select higher levels manually. Gemini defaults to fixed medium effort.

### Discussion

Post on Discussion and Collaboration (讨论 · 协同). Roundtable chooses respondents in this order.

1. Members you mention with `@name`.
2. All enabled members if you address everyone with words such as 大家 or 所有人.
3. The assignee of a task referenced by `#id`.
4. The member continuing the conversation.
5. The member whose expertise best fits the message.

One message triggers at most four calls. Member replies never start another round. Claude and Codex each reuse their discussion session to retain context. Members can also leave notes of up to 480 characters for the next call. Clearing notes ends the session too.

Research runs separately. Each blind call starts a fresh session without discussion history or notes.

### Independent research

Enter a question on Ideas and Blind Review (想法 · 盲审), attach materials if needed and choose Start Research (开始研究). Enable at least two members. Roundtable selects seats by question type and member strengths, favoring different companies. It usually selects two seats, or three for comprehensive audits and mandatory verification. You can also select members manually.

| Built-in workflow | Phases | Materials |
|---|---|---|
| Paper review | Answer → Review → Mandatory verification → Synthesis | At least one file |
| Project audit | Answer → Review → Mandatory verification → Synthesis | Optional |
| Experiment design | Answer → Review → Verify disputes → Synthesis | Optional |
| Document drafting | Answer → Synthesis | Optional |

Without a workflow, verification runs on disputes. For N seats, skipping review costs N+1 calls. Mandatory verification costs 3N+1. Conditional verification costs 2N+1 or 3N+1. These counts exclude retries. Each room can store 30 custom workflows.

**Materials.** Attach up to six `.docx` or UTF-8 text files, each at most 6 MiB. Extraction ignores images and layout. For files over 16,000 characters, Roundtable keeps the first 9,600 and last 6,400 characters. The combined limit is 192 KiB.

**Input budget.** Choose 32, 64 or 96 KiB per call, or automatic sizing. The question stays intact. If materials exceed the budget, Roundtable takes excerpts from both ends. The budget counts UTF-8 bytes, independent of token count. It excludes project files members read with their own tools.

**Failures.** Failed calls retry automatically after 2 seconds and then 8 seconds, except for quota errors. You can retry manually afterward. With more than two seats, you can skip a seat outside the synthesis phase. The report then indicates incomplete coverage (覆盖不完整). Research stops on daemon restart. Choose Cancel Research (取消研究) to clear the round and start another. Published phases remain available.

**Follow-up research.** From any published phase, ask a follow-up question, design an additional experiment, request another review or revise the work. The new round inherits the original question and the selected phase's published drafts. It excludes old attachments and unpublished drafts. Follow-up Experiment produces a design only. It never runs the experiment.

Research History (研究历史) lets you inspect original submissions for each phase of each round and export Markdown.

### From idea to plan

Open a Git project with at least one commit and enable at least two members. The implementer must use Claude, Codex or Gemini. Any provider except an Orca session can review.

1. **Draft.** Describe what to improve on Plans and Delivery (计划 · 交付), or choose Generate Plan from This Report (据此生成计划). The member with the strongest design skills proposes a goal, tasks and acceptance criteria. Drafting takes a few minutes. You can switch projects or stop drafting in the meantime.
2. **Revise.** Describe the change in a sentence. Roundtable requests a new version that preserves everything you left unspecified.
3. **Approve.** Inspect the dependency graph. Each task lists read-only `inputs`, writable `files`, dependencies and acceptance checks. Approval covers only the current version. If the repository gains a commit before approval, draft again.
4. **Execute.** Tasks run one at a time in dependency order. The implementer works in a copy containing only `inputs` and `files`. Changes outside `files` fail the task.
5. **Check and review.** Acceptance checks and project tests run first. Another member reviews the changes, preferably using a model from a different company. Each passing task gets one commit.
6. **Deliver.** Inspect the side-by-side or unified diff on the local `roundtable/<id>` branch. Choose Merge into Current Branch (合入当前分支) when ready.

You approve up to four Node acceptance scripts per task as part of the plan. A `new` check must fail before the change and pass afterward. A `keep` check must pass both times.

Let Roundtable detect the test runner or choose one explicitly.

| Option | Command |
|---|---|
| `node` | `node --test` |
| `npm` | `npm test` |
| `python` | `python -m unittest discover` |
| `cargo` | `cargo test --workspace --offline` |
| `go` | `go test ./...` |

Tests have a ten-minute timeout and run in a temporary copy containing only tracked files. Untracked dependencies such as `node_modules` are absent. The project must support testing directly from a clean checkout.

A failed task pauses the plan. Retry it or drop it if no other task depends on it. Merging performs a local fast-forward without pushing. The current branch and commit must match those at draft time, and the working tree must be clean.

## Permissions and trust boundaries

Set permissions per project. Each daemon startup restores read-only access.

| Permission | Effect |
|---|---|
| Read-only | Members can read the project without editing it directly |
| Workspace read/write | Claude, Codex and Gemini can edit the project directly during discussion |
| Full access | Codex disables its sandbox. Gemini can access files outside the project. Claude retains workspace read/write behavior. Requires separate confirmation |

Research, drafting and review always run read-only. Plan approval grants write access to that plan's isolated copy alone. Project permissions stay unchanged.

- Isolated copies and worktrees limit file changes. They provide no OS-level sandbox. Tests and check scripts run with your local privileges and can access the network. Run untrusted projects in a virtual machine.
- The daemon binds only to `127.0.0.1` and rejects cross-origin browser requests. Other local programs can access it without authentication.
- Before launching provider CLIs, Roundtable strips API keys and tokens from the environment and passes only the key you explicitly saved for that CLI. Without a key, the CLI uses its own login.
- Local discussions, reports and notes use plain text storage. Keep secrets out of Roundtable.
- Stopping or cancelling work cannot retract requests already sent to a model.

## 2.0 limitations

Version 2.0 is a preview. The following capabilities from 1.x are still missing.

- The engine cannot read account quotas. Staffing and scheduling assume each member has 50% remaining. Work does not resume automatically after a quota reset.
- Tasks run sequentially. A failed review does not trigger automatic rework.
- Research and plans do not resume after a daemon restart.
- Materials cannot include PDFs or legacy `.doc` files.
- The UI cannot sign in to ChatGPT or bind Orca sessions.

## Developer documentation

| Document | Coverage |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Start here for layers, data flow and component boundaries |
| [docs/backend-and-providers.md](docs/backend-and-providers.md) | Rust engine, storage, concurrency and adding providers |
| [docs/protocol-and-mcp.md](docs/protocol-and-mcp.md) | HTTP endpoints, all RPC methods, command formats and MCP tools |
| [docs/frontend-and-hosts.md](docs/frontend-and-hosts.md) | macOS app, web UI, Windows desktop app and Orca plugin |
| [docs/testing-and-release.md](docs/testing-and-release.md) | Prerequisites, tests, packaging and CI |
| [RELEASE.md](RELEASE.md) | Release acceptance checklist |
| [AGENTS.md](AGENTS.md) | Repository rules for coding agents |

## License

Roundtable uses the [MIT License](LICENSE). Temml, the math rendering library bundled with 1.x, retains its [original MIT license](src/orca/vendor/temml.LICENSE).
