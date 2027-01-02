# Engine and provider development

中文文档: [backend-and-providers.zh.md](backend-and-providers.zh.md)

The Rust engine consists of nine crates in the Cargo workspace under `crates/`. See [Architecture](../ARCHITECTURE.md) for the layers and [Protocol and MCP](protocol-and-mcp.md) for the wire formats.

- [Crate dependencies](#crate-dependencies)
- [Storage](#storage)
- [Concurrency and locking](#concurrency-and-locking)
- [Plan execution](#plan-execution)
- [Auto mode](#auto-mode)
- [Adding a provider](#adding-a-provider)
- [Environment variables](#environment-variables)

## Crate dependencies

Each crate can depend only on crates listed earlier. All nine forbid `unsafe`.

### rt-protocol

This crate defines entities, roles, reasoning effort and commands. It performs no I/O and depends only on `serde` and `serde_json`.

| File | Contents |
|---|---|
| `entities.rs` | Entities such as `MemberRecord`, `RoomSnapshot`, `WorkflowTemplate` and `PlanGraphSpec` |
| `rpc.rs` | `StudioCommand` and commands for five domains |
| `effort.rs` | Effort levels and the automatic setting for each phase |
| `roles.rs` | Names and prompts for ten roles, plus system instructions for discussion participants |

### rt-infra

| File | Contents |
|---|---|
| `storage/rooms_repo.rs` | Messages and tasks in `rooms.db`, including task transition rules |
| `storage/reports.rs` | Publishing and reading research reports |
| `storage/state_repo.rs` | Key-value storage in `scheduler.db` for leases, members, permissions, studies and plans |
| `git.rs` | `GitRepo` operations on worktrees, diffs and fast-forward merges |
| `process.rs` | Direct subprocess execution without a shell, with timeouts and cancellation |
| `platform.rs` | Executable lookup on `PATH` and child environment filtering |
| `workspace.rs` | Opening or creating directories and deriving room IDs from paths |
| `documents.rs` | Reading text and `.docx` files and retaining the beginning and end of long documents |
| `data_dir.rs` | Data directory selection |

### rt-providers

| File | Contents |
|---|---|
| `trait_def.rs` | `ProviderAdapter`, `Request`, `SessionMode`, capability `profile` and provider `company` |
| `registry.rs` | `ProviderRegistry` registration for all providers |
| `adapters/` | One file per provider (six in total). `Builtin` in `mod.rs` dispatches by ID |
| `reply_parser.rs` | Extraction of a JSON object or a final answer inside `<roundtable-final>` tags |
| `quota.rs` | Detection of quota errors in diagnostic text |

### rt-team

| File | Contents |
|---|---|
| `staffing.rs` | Pure functions for classifying questions, selecting research seats, budgeting input and choosing discussion respondents |
| `roster.rs` | Member commands for automatic team formation, additions, pauses and preset imports |
| `templates.rs` | Preset validation and compile-time inclusion of all 13 files under `templates/` |
| `discussion.rs` | `TurnTracker` limits each user message to four calls |

### rt-research

| File | Contents |
|---|---|
| `engine.rs` | `Study` state, phase transitions via `advance` and phase prompts |
| `runner.rs` | Concurrent seat calls, automatic and manual retries, skips and cancellation |
| `prompt_budget.rs` | Anonymizing drafts and fitting input into 32, 64 or 96 KiB |
| `continuation.rs` | Reading published drafts from the source phase for follow-up research |
| `workflows.rs` | Four built-in workflows and validation and storage of custom workflows |

### rt-plan

| File | Contents |
|---|---|
| `schema.rs` | Path safety, topological sorting, read/write conflicts and `spec_hash` |
| `scheduler.rs` | Implementer and reviewer selection and duration estimates |
| `sandbox.rs` | Exporting isolated copies and detecting changes by file digest |
| `gates.rs` | Acceptance checks, project tests and the baseline test run |
| `baseline.rs` | Comparing failed tests with those that failed before the plan |
| `failure.rs` | Failure kinds, review verdicts, log truncation and key redaction |
| `runner.rs` | One attempt at a task, from implementation through checks and review to the commit |
| `delivery.rs` | Delivery diff and local merge |
| `collaboration.rs` | Requests between implementers. Tests cover these requests, but the runner does not use them yet |

### rt-control

Each resource has `meta` (kind, name, generation and resource version), `spec` and `status`. [The schema](../crates/rt-control/src/crd.rs) groups the charter, peer nodes, proposals, RFC, work items, delivery and timestamped events in a `RunSnapshot`.

- `room.rs` and `seats.rs` resolve explicit nodes first, including role aliases such as `claude-skeptic`. Otherwise the service uses all available room members except paused or excluded seats. With fewer than two it defaults to Claude (`claude-opus-5-6`) and Codex (`gpt-6.3-astra`). Empty model fields use these defaults. Roles on one runtime retain their provider affiliation. Each call uses a fresh session, room permissions and the project directory or current directory.
- `controllers.rs` leases ready peers for independent proposals and anonymous critiques. A synthesizer resolves disputes and produces a contract. `parse.rs` rejects missing dependencies and cycles in the two or three tasks.
- `work.rs` schedules independent tasks concurrently. A dependent worker can consult an upstream owner. Review waits for another company if healthy, then falls back to another seat or a fresh self-review if only one survives. A second dispute records `ReviewLimit` and the output proceeds without a passing verification credit. Provider failure releases the lease and degrades the node. Final synthesis preserves section lineage.
- `store.rs` atomically replaces `control-runs/<room>/<runId>.json` under the data directory before each notification. A file lock limits each room to one active run across processes. Different rooms can run concurrently. `main` also reads legacy `control-runs/<runId>.json` files. An interrupted run without an owner appears as failed.

- `project.rs` scans a project for at most 20 ms to build `ProjectBrief` and copies a finished run into a new project. Analysis runs always use read-only access.
- `stages.rs` answers questions about one stage in a fresh read-only session. `revision.rs` resets a stage and everything that depends on it, then launches a new run with `parentRunId` and `revisedTarget`.

#### Seats for a revision

`control.revise_stage` uses the first rule that yields seats.

1. The `nodes` in the request.
2. The active seats of the room, if there are at least two.
3. The nodes of the original run, except providers that have since been disabled or removed.
4. All connected providers that can converge. A single one takes the `architect` and `skeptic` roles.

If none is connected, the request fails with “没有已连接的模型” (no connected models).

### rt-server

| File | Contents |
|---|---|
| `service.rs` | `AppService` shared state, command dispatch, snapshots and event broadcasts |
| `rpc.rs` | RPC method table |
| `http_rpc.rs` | HTTP, SSE, static assets, daemon lease and shutdown signals |
| `discussion.rs` | Posting messages, calling selected members and applying their actions |
| `studies.rs` | Starting research and saving progress |
| `drafting.rs`, `draft.rs`, `plans.rs` | Plan drafting, revision, approval and merge |
| `plan_recovery.rs` | Retrying or dropping blocked tasks and rewriting failed plans |
| `execution.rs` | Starting and resuming approved plans |
| `repairs.rs`, `attempt.rs` | The task loop, repair limits and seats for one attempt |
| `automation.rs`, `draft_review.rs` | Auto mode state, model calls with retries and the independent draft review |
| `mcp_stdio.rs`, `tools.rs` | MCP transport and 11 tools |
| `config.rs` | Detecting and writing MCP configuration for external clients |

### rt-cli

`main.rs` parses commands for `roundtable`. `demo.rs` runs `converge` or its alias `demo`. Web mode starts the full `rt-server` app.

## Provider connections

Finder and Explorer can start an app with a shorter `PATH` than a terminal. In `rt-infra/src/platform.rs`, `resolve_executable` uses a configured absolute path or expands `~/`. If that file is missing, the probe reports it missing. Without an override, the engine searches absolute `PATH` entries, then `/opt/homebrew/bin` and `/usr/local/bin` on Unix, then `~/.local/bin`, `~/.cargo/bin` and `~/.npm-global/bin`. Windows also checks `~/AppData/Roaming/npm`.

`rt-providers/src/config.rs` stores settings by provider ID in `<data_dir>/providers.local.json`. Updates take a file lock and atomically replace the file with mode `0600` on Unix. Keys are plaintext on disk. After filtering the child environment, the engine sets only the configured key for that CLI (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY`). Local HTTP uses Bearer authentication. A request port overrides the port in `baseUrl`.

- `providers.status` probes enabled providers concurrently, allowing four seconds per provider. It checks CLI versions and runs `claude auth status`, `codex login status` or `agy models`. Local HTTP calls `GET <baseUrl>/models` with a 2.5 second timeout. ChatGPT checks its separate OAuth session.
- `providers.configure` saves a partial update and probes that provider again. Auto Team and convergence skip disabled providers. Unless overridden, Claude uses `claude-opus-5-6` and Codex uses `gpt-6.3-astra`.
- `providers.test` allows 25 seconds for a short request. CLI tests use a fresh, read-only session in the temporary directory. See the [RPC fields](protocol-and-mcp.md#provider-diagnostics).

### Custom adapters

`ProviderRegistry::get` and `iter` read the current data directory. Creating, editing or deleting a provider with `providers.configure` or `providers.remove` affects subsequent lookups, including Auto Team and convergence nodes such as `my-agent:skeptic`. The engine maps `company` to a known vendor or `CompanyId::Other`. Seats that share a vendor count as one company for review.

- HTTP adapters use `GET /models` and `POST /chat/completions` relative to the configured base URL. OpenRouter, DeepSeek and vLLM use this format. The catalog merges remote IDs with `customModels` and removes duplicates. A 404 with a key and manual or default model permits a connection test using that model. A 401 or 403 requires authentication. Network failures remain visible as `unreachable`.
- CLI adapters launch OpenCode, Aider or another executable directly. The engine expands `{model}` in each argument. With no model it drops a standalone `{model}` and the preceding `-m` or `--model`. In `stdin` mode it writes the prompt to standard input. In `arg` mode it replaces `{prompt}` or appends the prompt as one argument. Only the configured `apiKeyEnv` receives the key after environment filtering. Custom tools enforce their own file permissions.

## Storage

The data directory defaults to `~/.orca-roundtable`. Override it with `--data-dir` or `ROUNDTABLE_DATA_DIR`. On Unix the engine creates it with mode 0700.

```
~/.orca-roundtable/
  rooms.db              Messages, tasks and published reports
  scheduler.db          Key-value store
  oauth/session.json    ChatGPT credentials written by the 1.x login script
  scratch/              Working directory for rooms without a project
  plan-<room>.lock      Held by the process that drafts or runs the plan
```

Both SQLite databases use WAL mode and wait up to five seconds for a lock.

### rooms.db

| Table | Contents |
|---|---|
| `events` | Room timeline. The increasing `seq` value doubles as a read cursor |
| `tasks` | Task board with states `open`, `working`, `review` and `done` |
| `reports` | Published research phases keyed by `(round, phase)`. Published rows are immutable |
| `research_links` | Source round, phase and type for follow-up research |

Publishing writes the report, source link and timeline summary in one transaction. A snapshot includes at most 30 events and 50 tasks.

### scheduler.db

The only table, `kv(k, v)`, stores JSON values.

| Key | Contents |
|---|---|
| `rust/lease` | Daemon lease with `owner` and `expires_ms` |
| `rust/members/<room>` | Member list |
| `rust/notes/<room>/<member>` | Member notes, up to 480 characters |
| `rust/permission/<room>` | Project permissions. The daemon deletes all these keys on startup to restore read-only access |
| `rust/study/<room>` | Latest research round |
| `rust/plan/<room>` | Latest plan version |
| `rust/plan-lease/<room>` | Generation number of the plan lease |
| `rust/automation/<room>` | Whether auto mode is on for the room |
| `rust/automation/allow_auto_approve` | Whether drafts may be approved automatically, for all rooms |
| `rust/workflows/<room>` | Custom workflows |
| `project/<room>` | Project path |
| `recent-projects` | Eight most recently opened directories |

Only 2.0 uses keys under `rust/`. Changes to `project/`, `recent-projects` or any of the four tables in `rooms.db` also affect 1.x.

A project room ID consists of `proj_` followed by the first 24 hexadecimal digits of the SHA-256 hash of the canonical path. Room and member names must contain 1 to 48 characters. Letters (including Chinese characters), digits, `_` and `-` are allowed.

## Concurrency and locking

`AppService` wraps shared state in an `Arc`. Clone it into tasks as needed.

| Mechanism | Purpose |
|---|---|
| `room_lock(room)` | Serializes ordinary writes and workflow edits within one room. The `mutations` map holds weak references to these locks |
| `installs` | Serializes `mcp.install` independently |
| `studies` and `plans` | Hold control channels or cancellation tokens for active work by room. Busy rooms reject member commands and new studies or plans |
| `events` (broadcast capacity 256) | Notifies SSE subscribers and the desktop app of room changes |

- Snapshot reads, workflow and MCP target lists, room switches, plan stops and research controls (cancel, skip, retry) bypass the room lock. Directory opening and parallel provider discovery finish before the service locks the room.
- Keep model calls outside the lock. Discussion and research use background tasks. For drafts, `DraftReservation` reserves the room and records `planning`. The service releases the room lock during the call and reacquires it to save the draft. Other rooms stay available and the user can stop drafting in the same room.
- Save results only if `requestId` still matches the reservation. Discard results from stopped or superseded requests. If the draft future is dropped, `Drop` records `cancelled` or restores the draft from before the revision.
- Serialize Git commands by repository. All `GitRepo` instances for the same canonical path share a lock. Each command has a 90-second timeout.
- Use an `Immediate` transaction to check and update leases, task transitions, study cancellations and plan stops. The daemon and `roundtable mcp` can open the same database concurrently.

### Daemon lease

Only one HTTP daemon can hold the lease for a data directory. It renews every two seconds and the lease expires after six seconds. A second daemon fails at startup with “后台已运行” (daemon already running). `SIGTERM` and Ctrl+C release the lease immediately so the daemon can restart at once. After `SIGKILL`, wait for expiry.

### Plan lease

Before drafting, running or merging, a process locks `plan-<room>.lock` and increments the generation number in `rust/plan-lease/<room>`. The operating system releases the lock if the process dies. A save fails with “计划执行权已变更” (plan ownership changed) if the generation has moved on, so an old process cannot overwrite a newer one.

### Recovery after restart

Studies and plans run only in the process that started them. They do not resume by themselves after a restart. Clear a stale study with `research.cancel`, which marks it `cancelled`.

A plan marked `running` or `planning` without a lease holder becomes `stopped` at the next snapshot. An interrupted revision restores the previous draft. A stopped plan with a `building` branch can continue. Send `approve` with the same version and hash, or `decide_blocked_task` if a task is blocked. Integrated commits are kept. The unfinished attempt starts again without using up a repair.

## Plan execution

`AppService::start_plan` verifies `spec_hash` and the current commit, estimates usage and runs `build` in the background.

1. Create a worktree in the system temporary directory and a branch named `roundtable/<uuid>`.
2. Run the project tests on the unchanged code. If they fail, the plan stops before any model call, unless `spec.repairBaseline` is true or the goal contains `[修复已有测试]`. Then only failures named in that first run may remain between tasks, and all tests must pass before delivery.
3. Run tasks one at a time in topological order. `repairs.rs` calls `rt_plan::runner::run_attempt` for each attempt.
   1. Run `checks` on an unchanged copy. Each `new` check must fail and each `keep` check must pass.
   2. Export only `inputs` and `files` for the implementer to work on. A repair starts from the previous attempt and includes the reason it failed.
   3. Reject changes outside `files`. Freeze the resulting file contents.
   4. Apply the changes to a copy containing all tracked files. Run `checks` and the project tests.
   5. Have the reviewer inspect the frozen contents. `[OK]` passes. `[OK_WITH_NOTES]` passes and stores the suggestions in `notes`. `[DISPUTE]` fails the attempt.
   6. Write those exact contents to the worktree and commit.
4. After all tasks finish, remove the worktree, keep the branch and set the status to `done`.

### Repairs

| Failure | Handling |
|---|---|
| `implementation`, `check`, `test`, `review` | Repair the same task with the log, up to the limit |
| `temporary` | Repeat the call up to two more times, then stop the plan. Does not count as a repair |
| `format` (no review verdict) | Ask the reviewer again up to two more times, then stop the plan |
| `defect`, `environment`, `quota`, `login`, `safety` | Stop the plan and wait for the user |

- Each task gets one repair in manual mode and three in auto mode. The whole plan gets eight. Retrying from the UI resets both counts.
- Three attempts in a row with the same error or the same content count as no progress and end the repairs early.
- When a task runs out of repairs, the engine continues with tasks that do not depend on it and marks its dependents `waiting_dependency`. The plan then becomes `blocked`.
- Logs keep the last 8 KiB. Configured keys are removed before a log is stored or sent to a model.

The worktree remains available while the plan is `blocked` or `stopped`.

Each draft has 1 to 24 tasks, up to eight checks per task and at most 4,000 characters per script. The drafting prompt asks for at most four checks per task. Paths must avoid `.git`, `.env*` and `.roundtable-checks` and cannot traverse symlinks. Drafting adds dependencies to resolve read/write conflicts. Approval checks again and rejects unresolved conflicts.

Only `codex`, `claude` and `agy` can implement tasks (see `assign` in `scheduler.rs`). The reviewer must be a different member, preferably from another company.

## Auto mode

Two settings control it, both off by default. `enabled` belongs to a room. `allowAutoApprove` applies to all rooms and requires a confirmation in Settings. Commands must also send `auto: true`, which both clients do while the switch is on. MCP never does.

With auto mode on:

- Convergence runs use read-only access and allow up to four drafts per work item instead of two.
- A draft that fails validation goes back to its author up to two times. This also applies in manual mode.
- A second model reviews the draft. It must differ from the author's model, and another company is preferred. Model aliases such as `opus` or an empty model cannot prove independence, so they do not qualify. Each `[DISPUTE]` sends the draft back, up to two times.
- The plan then stops at `draft` for the user unless `allowAutoApprove` is on.

The engine approves a draft itself only if all of these hold.

- Both settings are still on, and the draft is still the version the engine just wrote.
- The review verdict is `OK` or `OK_WITH_NOTES`, and its `specHash` matches the draft.
- Author and reviewer are still enabled with the same models.
- No `files` or `inputs` path looks like CI, release or deployment configuration (`sensitive` in `draft_review.rs`).
- The source convergence run is completed and the last review of every work item is `OK`.
- The project is on the branch and commit the draft was written for, with a clean working tree.

Turning auto mode off lets the current attempt finish, then the plan becomes `stopped`. A plan the user approved in manual mode keeps running. Merging always waits for the user.

## Adding a provider

Implement `ProviderAdapter` from `crates/rt-providers/src/trait_def.rs`.

| Method | Requirements |
|---|---|
| `metadata` | Return the ID, display name, default role, default effort and capability profile |
| `resolve_company` | Identify the model company for review pairings. The default uses `company()` and maps unknown IDs to `Other` |
| `discover` | Check local availability with a lightweight probe that makes no model calls |
| `list_models` | Return the available models. An empty list is valid |
| `build_invocation` | Convert a request to an executable name, arguments and standard input |
| `invoke` | Run the call, honor cancellation and return text |

Handle these `Request` fields explicitly.

- `blind` requires `SessionMode::Ephemeral`. Return an error for any other mode.
- `session` selects `Ephemeral` for a disposable session or `Persistent { session_id, resume }` for discussion. Start a session when `resume` is false and continue it when true.
- Enforce `permission` through the CLI's own restrictions. Prompt instructions alone cannot enforce permissions.
- When `effort` is `None`, omit the option so the model can decide.

### CLI permissions and response parsing

| Permission | Claude | Codex | agy |
|---|---|---|---|
| Read-only | `--permission-mode plan --tools Read,Glob,Grep` | `read-only` | `--mode plan`, deny commands and file writes |
| Workspace read/write | `--permission-mode acceptEdits` | `workspace-write` | `--mode accept-edits` |
| Full access | Same as workspace read/write | `danger-full-access` | Also allow files outside the project |

- Claude uses `-p --strict-mcp-config` and `--output-format text`. It selects `--no-session-persistence`, `--session-id` or `--resume`. Blind calls extract only the complete tagged final answer.
- Codex uses `exec`, `--skip-git-repo-check` and `-` for stdin. Disposable calls add `--ephemeral`. New sessions use `-s` for the sandbox, resumed ones use `resume <id> -c sandbox_mode=...`. For persistent sessions, `--json` produces one event per line. `parse_events` saves the thread ID from `thread.started`, takes the last `agent_message` from `item.completed` and rejects `turn.failed` or a missing answer.
- agy uses `--sandbox`, `--disable-slash-commands`, `--output-format text` and JSON `--settings`. It passes the prompt with `-p`. The shared options helper adds `--model` when specified and sets effort with `--effort` or Codex's `-c model_reasoning_effort=...`.
- Local HTTP sets `stream` to false. ChatGPT OAuth reads SSE `data:` lines, concatenates `response.output_text.delta` values and requires nonempty text at `response.completed`. A lone `[DONE]` cannot complete the response.

### 1. Write the adapter

Create `crates/rt-providers/src/adapters/example_cli.rs`. This skeleton compiles as written. Replace the sample flags with the ones your CLI accepts.

```rust
use super::*;

pub struct ExampleCli;

impl ProviderAdapter for ExampleCli {
    fn metadata(&self) -> ProviderMetadata {
        ProviderMetadata {
            id: "example".into(),
            label: "Example CLI".into(),
            is_native_cli: true,
            default_role: RoleId::Reviewer,
            default_effort: EffortMode::Auto,
            base_profile: profile("example"),
        }
    }

    fn discover(&self) -> Pending<'_, bool> {
        Box::pin(async { Ok(rt_infra::platform::executable("example").is_some()) })
    }

    fn list_models(&self, _port: Option<u16>) -> Pending<'_, Vec<String>> {
        Box::pin(async { Ok(vec![]) })
    }

    fn build_invocation(&self, request: &Request) -> Result<Invocation> {
        ensure!(
            !request.blind || matches!(request.session, SessionMode::Ephemeral),
            "盲审必须使用独立会话"
        );
        let mut args = vec!["--print".to_owned()];
        if request.permission == WorkspacePermission::Read {
            args.push("--read-only".into());
        }
        match &request.session {
            SessionMode::Ephemeral => args.push("--no-session".into()),
            SessionMode::Persistent { session_id, resume } => {
                args.extend([if *resume { "--resume" } else { "--session" }.into(), session_id.clone()])
            }
        }
        options(request, &mut args, false);
        Ok(Invocation { program: "example".into(), args, stdin: request.prompt.clone() })
    }

    fn invoke(&self, request: Request, cancel: CancellationToken) -> Pending<'_, String> {
        Box::pin(async move {
            let call = self.build_invocation(&request)?;
            let limit = Duration::from_secs(600);
            let output =
                rt_infra::process::run(&call.program, &call.args, &request.cwd, &call.stdin, limit, &cancel)
                    .await?;
            let diagnostics = String::from_utf8_lossy(&output.stderr);
            if !output.status.success() && quota::quota_error(&diagnostics) {
                bail!("额度不足")
            }
            ensure!(output.status.success(), "example 调用失败 {}", output.status);
            let text = String::from_utf8(output.stdout)?;
            ensure!(!text.trim().is_empty(), "空回复");
            Ok(text.trim().into())
        })
    }
}
```

Pass prompts through stdin to avoid argument length limits and exposure in process listings. `process::run` calls `platform::clean_env` to remove the following variables so the CLI uses its own login.

- Names ending in `_API_KEY` or `_TOKEN`
- Names starting with `ANTHROPIC_`, `OPENAI_`, `GEMINI_`, `CLAUDECODE` or `GIT_`
- `GOOGLE_APPLICATION_CREDENTIALS`

Extend the filter if your provider uses other credential names.

For exhausted quota, return an error containing `额度不足`. The research retry loop recognizes it through `quota::quota_error` and stops retrying. Add a regex and tests in `quota.rs` if the existing patterns miss your CLI's diagnostics.

### 2. Register the adapter

1. Add `pub mod example_cli;` to `adapters/mod.rs`.
2. Register the adapter before `ProviderRegistry::at` returns in `registry.rs`.

   ```rust
   registry.register(Arc::new(crate::adapters::example_cli::ExampleCli));
   ```

3. Update the provider count in the `sessions` test in `reply_parser.rs` from 6 to 7.

The UI reads `providers.list` automatically. To show the new provider in Settings, also register it in `config::IDS` and add a probe in `diagnostics.rs`.

### 3. Extend provider support as needed

| Feature | Where to change it |
|---|---|
| More accurate staffing and estimates | `profile` in `trait_def.rs` uses conservative defaults for unknown IDs |
| Company affiliation | Update `company` in `trait_def.rs`. Staffing and scheduling call it directly, bypassing overrides of `resolve_company` |
| Plan implementation | Add the ID to the implementer list in `assign` in `rt-plan/src/scheduler.rs` |
| Persistent discussion sessions | Update the `codex` and `claude` checks in `rt-server/src/discussion.rs` |

### 4. Test the adapter

Argument construction is a pure function. Assert on its output without launching the CLI.

```rust
#[test]
fn blind_calls_never_reuse_a_session() {
    let mut request = Request { blind: true, ..Default::default() };
    assert!(ExampleCli.build_invocation(&request).unwrap().args.contains(&"--no-session".into()));
    request.session = SessionMode::Persistent { session_id: "abc".into(), resume: true };
    assert!(ExampleCli.build_invocation(&request).is_err());
}
```

For service tests, inject a mock adapter through `AppService::with_registry`. The `Simulated` implementation of `ProviderAdapter` in `crates/rt-server/src/tests.rs` covers research, drafting and delivery end to end. For HTTP providers, follow the tests in `local_http.rs` and start a temporary server on a random port.

```sh
cargo test -p rt-providers
cargo test -p rt-server
```

## Environment variables

| Variable | Read by | Purpose |
|---|---|---|
| `ROUNDTABLE_DATA_DIR` | Engine, Orca plugin | Data directory |
| `ROUNDTABLE_PORT` | macOS app, Windows desktop app, Orca plugin | Daemon port, default 4317. Use `--port` on the CLI |
| `ROUNDTABLE_ENGINE_BIN` | macOS app | Engine executable |
| `ROUNDTABLE_CLI` | Orca plugin | Path to `roundtable` |
| `CODEX_HOME` | Engine | Codex model cache directory, default `~/.codex` |
| `ORCA_CLI_COMMAND` | Engine, Orca plugin | Orca CLI |
