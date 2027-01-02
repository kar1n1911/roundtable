# Roundtable 2.0 · 圆桌

中文文档: [README.zh.md](README.zh.md)

Roundtable asks models to answer independently, review each other's work anonymously and summarize the evidence and disagreements. You decide what to conclude and what to merge. Plans wait for your approval unless you allow automatic approval.

Type a goal into the [studio](#convergence). Several models propose solutions, settle their disagreements and divide the work. You read one reviewed document and can trace every section to the proposals, decisions and revisions behind it.

![Roundtable research workspace](listing/cover.png)

Roundtable runs locally and uses the model accounts you've already signed into. The engine also offers blind research, which MCP clients can start. A research round has four phases.

1. **Independent answers.** Each seat sees only the question and materials. Other answers stay hidden.
2. **Cross-review.** Each seat reviews the other anonymous submissions and starts its verdict with `[OK]` or `[DISPUTE]`.
3. **Verification.** If anyone disputes a finding or omits an explicit `[OK]`, all seats check the evidence again.
4. **Synthesis.** One seat summarizes agreement, disagreements and gaps in the evidence.

You can turn a converged result into a code plan. Once the plan is approved, Roundtable runs it in isolated copies and delivers the result on a local branch. You choose whether to merge it.

![Demo report comparing two experimental conditions with four follow-up options](listing/report.png)

Both screenshots show demo data in the 1.x interface. Median search latency fell from 120 ms to 84 ms with caching enabled, but the second group also ran 100 extra warm-up requests. Each seat checked the data independently and reviewed the findings of the others.

**Current version: 2.0.0-alpha.5.** The engine has been rewritten in Rust. The [1.x plugin](#1x-plugin) still runs on Node.js and lives at the repository root.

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

The window has two columns. The sidebar has **New Idea** at the top, your projects below it and **Settings** at the bottom. New Idea works like a new chat. It opens an empty page, or the idea still being worked on. Finished ideas stay available under Earlier Ideas. The rest of the window is the studio for the selected project. Drop a folder on the window to open it as a project, or drop text files to attach them to your input.

Closing the window keeps the app running in the menu bar. Its popover shows work in progress and plans awaiting your decision. The app starts the engine automatically and stops the engine it started when you quit.

| Shortcut | Action |
|---|---|
| `⇧⌘N` | Start a new idea |
| `⌘1` to `⌘9` | Switch projects in sidebar order |
| `⌘K` | Open the command palette to start an idea, switch projects or styles, open settings or form a team |
| `⌘O` | Open a project directory |
| `⌘N` | Create a project |
| `⇧⌘R` | Refresh the current room |
| `⌘↩` | Submit the input |
| `Esc` | Close the detail drawer |
| `⌃⌘F` | Enter or exit full screen |
| `⌃⌘S` | Show or hide the sidebar |
| `⌘,` | Open settings for providers, appearance, advanced seats, engine and MCP |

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

Open **Settings → MCP** on macOS, or **Settings → MCP integrations** in the other apps, and connect your client. Roundtable registers itself as an MCP server.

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

Each project opens in one studio with a single input at the bottom. What the studio offers depends on the project.

| Project state | What you see |
|---|---|
| New Idea, no directory | Enter a goal and choose Start. When the result is ready, you can create a local project from it. Roundtable initializes a Git repository there, commits the result as `BLUEPRINT.md` and carries the run over |
| Project without runs | A short summary of the directory, its branch and manifests. Choose Analyze Project for a read-only baseline of its architecture and risks, or enter a goal of your own |
| Project with runs | The latest result, with earlier versions in a picker |

Connected models appear as chips under the input. All of them take part unless you switch some off. A single model takes two opposing roles. Attach up to five UTF-8 text or code files, each smaller than 32 KiB. The engine sends their contents to the participating models.

**While a run is active.** The flow graph follows the current stage. Seats propose solutions independently and review anonymous proposals. A synthesizer records the competing positions and decisions in a shared RFC. Idle peers claim work as its dependencies finish and can consult upstream authors. A reviewer from another company checks each result when available. A dispute triggers one revision.

**When it finishes.** The unified document comes first. Open the list of resolved disagreements when you need it, or follow a section to its source tasks and reviewers.

**Ask about a stage or change it.** Select the goal, a proposal, the RFC, a task or the result in the flow graph. Its evidence opens in a drawer beside the document, and the input now addresses that stage.

- **Explain** sends your question to the author of that stage, or to another available seat. The answer is saved with the run and changes nothing else.
- **Modify & Re-run** creates a new version. It recomputes the stage and everything that depends on it and keeps the rest. The input states what will be recomputed before you submit.

A changed run keeps the models of the original run unless you have set seats for the project.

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
| Web, Windows and Orca Studio 2.0 | Open Settings (`⌘,` or `Ctrl+,`) → Appearance and language or use the command palette (`⌘K` or `Ctrl+K`) | Each host’s `HostStorage` keys `rt-ui-locale`, `rt-ui-font`, `rt-ui-font-scale` |

The Orca 2.0 sidebar follows Studio’s language. In the 1.x plugin, use the left rail (`#prefs`) or the Members tab, which stays available in narrow windows. Choose 中文 (简体中文, the default) or English. The sidebar follows that choice. The main page offers the four explicit font families, starting with Modern Sans, and the same three sizes.

### Open a project

Each directory has its own room. Open an existing directory, or create an empty project with or without a Git repository. The Git option initializes `main` with an empty commit. Use New Idea (新想法) when you have no directory yet. Code plans require a project.

### Check your model connections

Click the connection indicator in the top bar or open **Settings → Providers** with `⌘,` on macOS or `Ctrl+,` on Windows. Expand Claude Code (`claude`), Codex CLI (`codex`) or Gemini (`agy`) to check the executable path, version, login method and account details when available. If you just signed in, click **Refresh**. **Test Connection** sends a short request to the model and may use quota.

You can choose a different executable, set the default model and hide models from pickers. For a local OpenAI-compatible service, set the base URL to `http://127.0.0.1:11434/v1` for Ollama or `http://127.0.0.1:1234/v1` for LM Studio. Add an API key if the service requires one. The engine saves keys in [providers.local.json](docs/backend-and-providers.md#provider-connections) on this machine. Keep that file private.

### Add a custom provider

In **Settings → Providers**, click **Add Custom**. Choose an OpenAI-compatible HTTP endpoint such as OpenRouter, DeepSeek or vLLM, or a CLI such as OpenCode or Aider. Check the URL or executable before entering a key. Save the provider and test it. Once connected, it joins the model chips under the input and the choices for new seats. Changes take effect without restarting the engine.

- For HTTP, fill in Manual Models (`customModels`) if the gateway cannot list models. You can also add model IDs to the built-in Local HTTP provider.
- For a CLI, use `{model}` in the argument template. Use `stdin` to pipe the prompt or `arg` to place it at `{prompt}` or at the end. Set `apiKeyEnv` to the variable the program reads. Only run trusted tools. The Aider preset accepts prompts automatically and may change files.
- Give models from the same vendor the same Vendor Group so Roundtable can choose a different vendor for review. **Remove Provider** calls `providers.remove` and deletes the saved configuration and key. Reassign any seats that used it.

### Form a team

Convergence needs no team. It uses your connected models. Set seats only if you want fixed roles, several seats from one provider or a particular reasoning effort. Two or more active seats replace the model chips for that project.

Open **Settings → Advanced Seats** (高级席位) to add, pause or edit seats and set project permissions. Auto Team (自动组队) detects local providers and assigns roles without calling a model. If only one provider is available, it adds a second seat from that provider for review. Code plans always need seats, so Roundtable forms a team when you draft a plan without one.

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

The 2.0 apps have no discussion page. MCP clients can ask the team with `ask_team`. The macOS archive covers research only, while the web, Windows and Orca archive also shows earlier discussions. Roundtable chooses respondents in this order.

1. Members you mention with `@name`.
2. All enabled members if you address everyone with words such as 大家 or 所有人.
3. The assignee of a task referenced by `#id`.
4. The member continuing the conversation.
5. The member whose expertise best fits the message.

One message triggers at most four calls. Member replies never start another round. Claude and Codex each reuse their discussion session to retain context. Members can also leave notes of up to 480 characters for the next call. Clearing notes ends the session too.

Research runs separately. Each blind call starts a fresh session without discussion history or notes.

### Independent research

Use the MCP `research` or `goal` tool to start a study. The 2.0 apps cannot start one. They show progress and published reports under **Archive** (过往记录), which appears in the sidebar when a project has records. The study needs at least two enabled members. Roundtable selects seats by question type and member strengths, favoring different companies. It usually selects two seats, or three for comprehensive audits and mandatory verification.

| Built-in workflow | Phases | Materials |
|---|---|---|
| Paper review | Answer → Review → Mandatory verification → Synthesis | At least one file |
| Project audit | Answer → Review → Mandatory verification → Synthesis | Optional |
| Experiment design | Answer → Review → Verify disputes → Synthesis | Optional |
| Document drafting | Answer → Synthesis | Optional |

The engine includes these workflows for RPC clients. The MCP tools do not select one, so verification runs on disputes. For N seats, skipping review costs N+1 calls. Mandatory verification costs 3N+1. Conditional verification costs 2N+1 or 3N+1. These counts exclude retries. Each room can store 30 custom workflows.

**Materials.** RPC clients can attach up to six `.docx` or UTF-8 text files, each at most 6 MiB. Extraction ignores images and layout. For files over 16,000 characters, Roundtable keeps the first 9,600 and last 6,400 characters. The combined limit is 192 KiB.

**Input budget.** Set 32, 64 or 96 KiB per call, or automatic sizing. The question stays intact. If materials exceed the budget, Roundtable takes excerpts from both ends. The budget counts UTF-8 bytes, independent of token count. It excludes project files members read with their own tools.

**Failures.** Failed calls retry automatically after 2 seconds and then 8 seconds, except for quota errors. When a model runs out of quota, the finished parts are kept and the work resumes by itself once the quota returns within six hours. Otherwise click Resume Now (立即继续). You can turn this off in **Settings → Advanced Seats**. You can retry other failures manually afterward. With more than two seats, you can skip a seat outside the synthesis phase. The report then indicates incomplete coverage (覆盖不完整). Research that waits for quota survives a daemon restart. Other running research stops. Choose Cancel Research (取消研究) to clear the round and start another. Published phases remain available.

**Follow-up research.** The engine can ask a follow-up question, design an additional experiment, request another review or revise the work from any published phase. The new round inherits the original question and the published drafts of that phase. It excludes old attachments and unpublished drafts. A follow-up experiment produces a design only.

In the archive you can read the original submissions for each phase and export Markdown. On macOS, **Continue in Studio** carries a report into the input as an attachment.

### From idea to plan

Open a Git project with at least one commit and at least two enabled members, or let Roundtable form the team. The implementer must use Claude, Codex or Gemini. Any provider except an Orca session can review.

1. **Draft.** Choose Turn into Code Plan (转为代码实施计划) below a finished result. The member with the strongest design skills proposes a goal, tasks and acceptance criteria. Drafting takes a few minutes. You can switch projects or stop drafting in the meantime. A banner above the studio links to the plan while it needs you or work continues.
2. **Revise.** Describe the change in a sentence. Roundtable requests a new version that preserves everything you left unspecified.
3. **Approve.** Inspect the dependency graph and, in auto mode, the independent review of the draft. Each task lists `inputs` to read first, writable `files`, dependencies and acceptance checks. Approval covers only the current version and lets members read all tracked source files, except reserved ones such as `.env`. If the repository gains a commit before approval, draft again.
4. **Execute.** Tasks run one at a time in dependency order. The implementer works in a private copy of the tracked files and may change only `files`. Any other change stops the plan.
5. **Check and review.** Acceptance checks and project tests run first. Another member reviews the changes, from a different company whenever the project has one. Roundtable spreads the work by skill, task size and what each account has already done. The line above the dependency graph shows the split. If a check, test or review fails, the implementer gets the log and repairs the same task once, or up to three times in auto mode. Each passing task gets one commit.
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

Project tests must pass before the first task starts, unless the plan is meant to fix them. When a task runs out of repairs, independent tasks still finish and the plan then waits for you. Retry the task, or drop it if no other task depends on it. If a member runs out of quota, independent tasks still finish and the plan then waits for the quota. You can also hand the step to another member. Problems with sign-in or the environment stop the plan at once. A stopped plan keeps its finished tasks and can continue. If files of unknown origin turned up in its worktree, Roundtable sets that worktree aside, leaves it out of the delivery and goes on from the last commit.

**Auto mode** (自动模式). The switch is in the input toolbar and beside the plan title, and applies to one project. A second model reviews each draft, and tasks get more repairs. The plan still stops once for your approval. To skip that stop, check Let auto mode approve code plans without me (自动模式下免人工批准代码计划) in **Settings → Advanced Seats**. Drafts that touch CI, release or deployment files, or that lack an independent review, still wait for you. So do drafts made from a result that only one company worked on. Model-written checks then run with your local privileges before you have read them.

You always merge yourself. Merging performs a local fast-forward without pushing. The current branch and commit must match those at draft time, and the working tree must be clean.

## Permissions and trust boundaries

Set permissions per project. Each daemon startup restores read-only access.

| Permission | Effect |
|---|---|
| Read-only | Members can read the project without editing it directly |
| Workspace read/write | Claude, Codex and Gemini can edit the project directly during discussion and convergence |
| Full access | Codex disables its sandbox. Gemini can access files outside the project. Claude retains workspace read/write behavior. Requires separate confirmation |

Research, drafting and review always run read-only. Plan approval, whether yours or automatic, grants write access to that plan's isolated copy alone. Project permissions stay unchanged. The models of the members involved may receive any tracked source file, except reserved ones such as `.env`.

Read-only means something different for each CLI. Claude gets reading tools only. Codex, and Gemini on macOS, can also run commands in a sandbox that blocks writes to the project.

- Isolated copies and worktrees limit which changes are delivered. Roundtable compares the files before and after each step and each commit. This is no OS-level sandbox. Tests and check scripts run with your local privileges and can access the network. Run untrusted projects in a virtual machine.
- The daemon binds only to `127.0.0.1` and rejects cross-origin browser requests. Other local programs can access it without authentication.
- Before launching provider CLIs, Roundtable strips API keys and tokens from the environment and passes only the key you explicitly saved for that CLI. Without a key, the CLI uses its own login.
- Local discussions, reports and notes use plain text storage. Keep secrets out of Roundtable.
- Stopping or cancelling work cannot retract requests already sent to a model.

## 2.0 limitations

Version 2.0 is a preview. The following capabilities from 1.x are still missing.

- The engine cannot read how much quota is left. Staffing assumes each member has 50% remaining and balances the work it has assigned itself, and the engine learns of a limit only when a call fails.
- Tasks run sequentially.
- Research and plans do not resume after a daemon restart, unless they were waiting for quota.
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
