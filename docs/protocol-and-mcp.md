# Protocol and MCP reference

中文文档: [protocol-and-mcp.zh.md](protocol-and-mcp.zh.md)

The reference implementations are `rpc.rs`, `http_rpc.rs` and `mcp_stdio.rs` under `crates/rt-server/src/` and `crates/rt-protocol/src/rpc.rs`.

- [HTTP endpoints](#http-endpoints)
- [RPC methods](#rpc-methods)
- [StudioCommand](#studiocommand)
- [RoomSnapshot](#roomsnapshot)
- [Protocol sync checklist](#protocol-sync-checklist)
- [MCP tools](#mcp-tools)

## HTTP endpoints

The daemon listens only on `127.0.0.1`. The default port is 4317.

| Request | Response |
|---|---|
| `GET /api/health` | `{"ok":true,"online":true,"version":"2.0.0-alpha.5"}` |
| `POST /api/rpc` | See [RPC methods](#rpc-methods) |
| `GET /api/events` | Server-sent events (SSE) |
| `GET /`, `/app.js`, `/app.css`, `/assets/*` | Static files from `--ui-dir`, defaulting to `dist/ui` under the working directory. Missing files return 404 |

The server returns 400 for requests that violate these rules.

- Set `Host` to `127.0.0.1` or `localhost`, optionally with a port.
- If present, `Origin` must equal `http://<Host>`.
- Use `Content-Type: application/json` for `POST`.
- Send the entire request within 10 seconds. Headers can occupy up to 32 KiB and the body up to 8 MiB. Chunked transfer encoding is unsupported.

The daemon accepts unauthenticated requests from other local programs.

### Event stream

When a room changes, the server sends this event.

```
event: room.updated
data: {"type":"room.updated","room":"main"}
```

The event identifies the room. Fetch a fresh snapshot for its contents. During idle periods the server sends a `: ping` comment every 15 seconds. The server sends no initial payload, and some clients wait for the first byte before reporting a connection. Load the snapshot before waiting for events.

`roundtable mcp` runs in a separate process. Poll periodically to pick up its changes, which bypass the daemon's event stream.

## RPC methods

Send a JSON body with `method` and `params`.

```sh
curl -s http://127.0.0.1:4317/api/rpc \
  -H 'Content-Type: application/json' \
  -d '{"method":"studio.rooms","params":{}}'
```

```json
{"ok":true,"result":{"current":"main","rooms":[{"project":null,"room":"main"}]}}
```

Application errors still return HTTP 200.

```json
{"ok":false,"error":"未知方法 nope"}
```

The API has 32 methods. Where optional, `room` defaults to `main`.

| Method | Parameters | Result |
|---|---|---|
| `studio.command` | [`StudioCommand`](#studiocommand) | [`RoomSnapshot`](#roomsnapshot) |
| `control.runs` | Optional `room` | `{runs: RunSummary[]}`, newest first |
| `control.snapshot` | Optional `room`, `runId` | Requested, active, latest saved or idle `RunSnapshot` |
| `control.start` | `goal`, optional `room`, `title`, `kind`, `nodes: string[]` | Initial `RunSnapshot`. Rejects a second active run in the room |
| `control.cancel` | Optional `room` | Stopped `RunSnapshot` with phase `Failed` and a cancellation event. Also ends a run that waits for quota |
| `control.project_brief` | Optional `room` | `ProjectBrief` from local files, without a model call |
| `control.analyze_project` | Optional `room`, `focus`, `nodes: string[]` | Initial `RunSnapshot` of a read-only analysis. The room must have a project directory |
| `control.explain` | `targetKind`, `targetId`, `question`, optional `room`, `runId` | `RunSnapshot` with one more entry in `explanations`, returned after the model answers |
| `control.revise_stage` | `targetKind`, `targetId`, `instruction`, optional `room`, `runId`, `nodes: string[]` | Initial `RunSnapshot` of a new run |
| `control.materialize_project` | `path`, optional `sourceRoom`, `runId` | `{room, project, runId}`. The new room becomes current |
| `studio.rooms` | None | `current`, `rooms[]` (`room`, `project`) |
| `studio.history` | `room` | `items[]` (`round`, `question`, `phases`, `source`), newest first |
| `studio.report` | `room`, `round`, `phase` | `documents[]` (`label`, `who`, `body`) |
| `providers.list` | None | `providers[]` |
| `quota.status` | None | `{accounts: AccountCooldown[], autoResumeQuota}`. Only accounts that are resting now |
| `quota.resume` | `room`, `waitId` | Room snapshot. Goes on now and lets the account be tried before its reset time |
| `quota.stop` | `room`, `waitId` | Room snapshot. Ends automatic resuming but keeps the work |
| `quota.replace` | `room`, `waitId`, `member` | Room snapshot. Hands the waiting step to another member and goes on. Rejects a member that is resting or not independent, see [Replacing a member](backend-and-providers.md#replacing-a-member) |
| `quota.set_auto_resume` | `enabled` | Same as `quota.status`. Applies to every room and to existing waits |
| `providers.status` | Optional `force: bool`, default `false` | `{providers: ProviderStatus[]}` |
| `providers.configure` | `id` and optional changes | `{provider: ProviderStatus}` |
| `providers.remove` | `id` (custom only) | `{ok: true, providers: ProviderStatus[]}` |
| `providers.test` | `id`, optional `model` (string or null) | `{ok, latencyMs, model, reply, error}` |
| `providers.models` | `provider`, optional `port` for local HTTP | `ids`, `source`, `efforts` (currently an empty object) |
| `workflows.list` | `room` | `items[]`, built-in workflows first |
| `workflows.save` | `room`, `workflow` | Updated `items[]`. An empty `id` creates a workflow |
| `workflows.delete` | `room`, `id` | Updated `items[]` |
| `plan.diff` | `room` | `branch`, `patch`, `files[]` (`path`, `added`, `removed`) |
| `materials.extract` | `paths`, up to six absolute paths | `materials[]` (`name`, `text`, `clipped`) |
| `templates.presets` | None | `presets[]` (`version`, `name`, `members`, `json`) |
| `mcp.targets` | None | `targets[]` (`id`, `label`, `configPath`, `installed`, `binaryPath`). Reads configuration only |
| `mcp.install` | `target` (`claude`, `codex` or `cursor`), optional `binaryPath` | Writes configuration and returns the same fields as `mcp.targets` |

### Provider diagnostics

These methods share the engine's data directory across rooms. `providers.status` checks `claude`, `codex`, `agy`, `local` and `chatgpt` concurrently. Results are shared for 12 seconds, or until the settings or the OAuth session change. Pass `force: true` when the user asks for a new check. Each `ProviderStatus` reports `id`, `label`, `company`, `kind`, `enabled`, `installed`, `authenticated` and `state` (`connected`, `needs_auth`, `not_installed`, `unreachable` or `disabled`). Details include `binaryPath`, `version`, `authMethod`, `account`, `expiresAt`, `endpoint`, `loginCommand`, `installHint` and `diagnostic`. The response includes `hasApiKey` and `maskedApiKey` only. Use `defaultModel`, `models` and `disabledModels` for visibility controls. The picker uses the filtered `providers.models` list.

`providers.configure` requires `id`. Omit unchanged fields. Optional fields are `enabled` (boolean), `binaryPath`, `defaultModel`, `baseUrl`, `apiKey` (strings), `clearApiKey` (boolean) and `disabledModels` (string array). Send `clearApiKey: true` to remove a key. The engine saves the changes and returns a fresh probe.

```json
{"method":"providers.configure","params":{"id":"local","baseUrl":"http://127.0.0.1:11434/v1","enabled":true}}
```

`providers.test` uses the requested model or the configured default. With neither, local HTTP tries the first model from `/models`. A reachable empty catalog succeeds with a count of zero. Check `result.ok` even when HTTP returns 200 and the outer RPC call succeeds. On failure, `result.error` contains the diagnostic. On success it is null.

### Custom providers

To create a provider, send `custom: true`, a unique `id` matching `^[a-z0-9][a-z0-9_-]{1,31}$`, a nonempty `label` and a `kind`. Built-in IDs, `orca-session`, `gemini` and `oauth` are reserved. Use `baseUrl` for `http` (OpenRouter, DeepSeek or vLLM) or `binaryPath` for `cli` (OpenCode or Aider). Set `company` for cross-company review. Later edits need only the ID and changed fields.

Status adds `isCustom`, `args`, `promptMode`, `apiKeyEnv` and `customModels`. Configure accepts those last four fields. Pass arguments as a string array. The engine substitutes `{model}` and, in `arg` mode, `{prompt}`. The default mode is `stdin`. The built-in `local` also accepts `customModels`. Calling `providers.remove` deletes a custom entry and returns the remaining statuses.

```json
{"method":"providers.configure","params":{"id":"my-agent","custom":true,"label":"OpenCode","company":"OpenCode","kind":"cli","binaryPath":"opencode","args":["run","-m","{model}"],"promptMode":"arg"}}
```

### Convergence snapshots

Control methods default to room `main`. Start, analysis and revision requests return immediately. Subscribe to `room.updated` on `/api/events` and fetch the snapshot again for that room. For a run owned by a separate CLI or MCP process, poll for changes. The owner must stay alive until delivery.

A summary contains `runId`, `title`, `phase`, `startedAt` and nullable `finishedAt`. A snapshot contains `runId`, `running`, `charter`, `nodes`, `proposals`, `rfc`, `workItems`, `delivery`, `events`, `explanations`, `parentRunId` and `revisedTarget`. An idle snapshot has an empty ID. For completed runs, read `delivery.status.unifiedMarkdown` and follow each `lineage[].sourceWorkItems` entry to a work item’s `meta.name`. Only an OK final review contributes to `verifiedBy`.

While a run waits for quota, `RunSnapshot` and `RunSummary` carry the optional `waiting` with `waitId`, `who`, `stage`, `since` and `resetAtMs`. `running` is then false and `finishedAt` is empty, so show the run neither as active nor as failed. The next attempt and the present state can change. Read them from the record with the same `id` in `metadata.quotaWaits`. A node is `Ready`, `Busy`, `CoolingDown` or `Degraded`. `delivery.status.absentSeats` lists seats that missed a step because of their quota, and is omitted when there are none.

### Project states and stage actions

`ProjectBrief` contains `room`, `projectState`, `hasProject`, `projectName`, `projectPath`, `gitBranch`, `fileCount`, `manifests`, `topEntries`, `readmeSummary` and `runCount`. The studio chooses its layout from `projectState`.

| Value | Meaning |
|---|---|
| `idea_only` | The room has no usable project directory |
| `untouched_project` | The project has no runs yet |
| `worked_project` | The project has saved runs or an active one |

`control.explain` and `control.revise_stage` address a stage with `targetKind` and `targetId`. The kind is `charter`, `proposal`, `rfc`, `work_item` or `delivery`. The ID is the resource's `meta.name`. Without `runId` they use the active or latest saved run.

- The author of the stage answers an explanation when available. Each entry stores `id`, `targetKind`, `targetId`, `question`, `answerMarkdown`, `answeredBy`, `company`, `durationMs` and `at`. Explaining changes no stage.
- A revision requires a finished run and no other active run in the room. The new run stores the original ID in `parentRunId` and a target such as `work_item:wi-2` in `revisedTarget`. The original run stays unchanged.

| Revised stage | Recomputed | Kept |
|---|---|---|
| `charter` | Everything | Nothing |
| `proposal` | That proposal, RFC, work items and delivery | Other proposals |
| `rfc` | RFC, work items and delivery | All proposals and critiques |
| `work_item` | That item, its dependents and the delivery | Proposals, RFC and other items |
| `delivery` | Delivery | Everything else |
| `unpassed` | Items that did not pass, their dependents and the delivery | Charter, proposals, RFC and passed items |

`unpassed` applies only to `control.revise_stage`. Its `targetId` is always `work_items`. An item has not passed if its phase is not `Integrated` or its last review is not `OK`. The new run reports `unpassed:work_items` in `revisedTarget`. `instruction` may be empty for `unpassed` and `charter`. Every other kind requires it.

Use `nodes` to choose the models that recompute the stage. See [Seats for a revision](backend-and-providers.md#seats-for-a-revision) for the rules when it is absent.

`control.materialize_project` accepts a completed run. It initializes a Git repository, writes and commits `BLUEPRINT.md`, registers the project room and copies the run into it. Without `runId` it uses the latest completed run of the source room.

```json
{"method":"control.revise_stage","params":{"room":"main","targetKind":"work_item","targetId":"wi-2","instruction":"Measure p95 latency instead"}}
```

### Examples

Read the published drafts for one phase.

```json
{"method":"studio.report","params":{"room":"main","round":"<轮次>","phase":"summary"}}
```

Save a custom workflow.

```json
{
  "method": "workflows.save",
  "params": {
    "room": "main",
    "workflow": {
      "id": "", "builtin": false, "name": "接口评审",
      "brief": "检查接口是否兼容旧客户端", "requirement": "接口定义",
      "minFiles": 1, "mode": "auto", "output": "按严重程度列出问题",
      "participants": [], "budget": 0, "recover": true
    }
  }
}
```

Set `mode` to `quick`, `auto` or `full`. Valid `budget` values are 0 (automatic), 32, 64 and 96. Leave `participants` empty or supply at least two names. Each room supports up to 30 custom workflows.

Extract text from a local file.

```json
{"method":"materials.extract","params":{"paths":["/path/to/paper.docx"]}}
```

A `providers.models` query for Claude returns this response.

```json
{"ok":true,"result":{"efforts":{},"ids":["claude-opus-5-6","opus","sonnet","haiku","fable"],"source":"claude"}}
```

`mcp.install` preserves existing `roundtable` entries, rejects symlinks and checks for concurrent edits before writing. If you omit `binaryPath`, it uses the current executable. When the caller is the macOS app executable, it uses the adjacent `roundtable` binary.

## StudioCommand

Wrap each command in `{"domain", "payload"}`. Set `payload.action` to the command name and use snake_case for command fields. Every action except `open_directory` requires `room`.

```json
{
  "method": "studio.command",
  "params": {
    "domain": "member",
    "payload": {
      "action": "add", "room": "main", "who": "架构师", "provider": "claude",
      "role": "architect", "model": "opus", "effort": "auto", "port": null
    }
  }
}
```

### discussion

| `action` | Other fields | Behavior |
|---|---|---|
| `read` | `after` (default 0) | Reads a snapshot without waiting for other commands. Zero returns the latest 30 events. Other values return up to 30 events after that sequence number |
| `say` | `body` | Post a user message of up to 4,000 characters |
| `create_task` | `title` | Post a task |
| `transition_task` | `task_id`, `op`, `body` | Apply an `op` from the table below |

| `op` | Transition | Conditions |
|---|---|---|
| `claim` | `open` → `working` | Anyone |
| `release` | `working` → `open` | Assignee only |
| `submit` | `working` → `review` | Assignee only. Requires `body` |
| `approve` | `review` → `done` | Anyone except the assignee |
| `reject` | `review` → `working` | Anyone except the assignee. Requires `body` |
| `reclaim` | `working`, `review` → `open` | User only |
| `close` | Any state → `done` | User only |

### research

| `action` | Other fields | Behavior |
|---|---|---|
| `start` | `question`, `participants`, `materials`, `workflow`, `continuation`, `budget_kib`, `recover` (default true) | Returns immediately and runs research in the background. An empty `participants` list triggers automatic selection |
| `retry_seat` | `round`, `member` | Retry a failed seat |
| `skip_seat` | `round`, `member` | Skip an unfinished seat |
| `cancel` | `round` | Cancel the round or clear stale state after a daemon restart |

`continuation` contains `round`, `phase` and `kind`. Valid kinds are `ask`, `experiment`, `review` and `revise`. The `ask` kind requires a nonempty `question`.

### plan

| `action` | Other fields | Behavior |
|---|---|---|
| `generate_draft` | `repo`, `goal`, `test_runner`, optional `auto`, `source_run_id` | Wait for the draft, which may take several minutes. An empty `test_runner` string enables automatic detection. `source_run_id` names the convergence run the goal came from |
| `revise_draft` | `repo`, `change`, optional `auto` | Wait for the revised draft. A `draft` requires a nonempty `change`. For a `blocked`, `failed` or `stopped` plan it is an optional note, and the engine writes a new draft even if the old one has no `spec` |
| `approve` | `repo`, `version`, `spec_hash`, optional `auto` | Run only if the supplied values match the current draft exactly. Also resumes a `stopped` or `blocked` plan whose branch is still `building` and which has no blocked task |
| `decide_blocked_task` | `task_id`, `choice` (`retry` or `drop`), optional `note`, `auto` | The plan must be `blocked` or `stopped`. `retry` restores the repair budget, resumes the blocked tasks, keeps integrated commits and passes the last failure and `note` to the worker and the reviewer. Use `*` as `task_id` to retry all of them. `drop` needs the ID of a task that no other task depends on |
| `stop` |  | Stop drafting or execution |
| `fast_forward_merge` | `version` | Merge locally by fast-forward |

`repo` must match the room's project path.

`auto` defaults to false and takes effect only while auto mode is on for the room. It lets the engine review the draft and use the larger repair budget. See [Auto mode](backend-and-providers.md#auto-mode).

### member

| `action` | Other fields |
|---|---|
| `auto_form_team` | None |
| `add` | `who`, `provider`, `role`, `model`, `effort`, `port` |
| `set_paused` | `who`, `paused` |
| `remove` | `who` |
| `change_effort` | `who`, `effort` |
| `clear_notes` | `who`. Also ends the discussion session |
| `import_preset` | `preset_json`, `activate_only_imported` |

Member commands return “房间忙” (room busy) during research, drafting or execution.

- `provider` accepts `claude`, `codex`, `agy`, `chatgpt`, `local` and `orca-session`. The aliases `gemini` and `oauth` map to `agy` and `chatgpt` respectively.
- `role` accepts `theorist`, `skeptic`, `architect`, `engineer`, `auditor`, `experimenter`, `recorder`, `researcher`, `reviewer` and `analyst`.
- `effort` accepts `"auto"`, `"default"` or a fixed value such as `{"fixed": "high"}`. Fixed levels are `low`, `medium`, `high`, `xhigh`, `max`, `ultra` and `persistent`.

### workspace

| `action` | Other fields | Behavior |
|---|---|---|
| `open_directory` | `path`, `create_mode` | Set `create_mode` to `existing`, `create_empty_folder` or `init_git_repo`. Returns the project room |
| `switch_room` | `room` | The daemon keeps the current room in memory and resets it to `main` on restart |
| `set_permission` | `permission` | Choose `read`, `workspace` or `full` |
| `set_auto_mode` | Optional `enabled`, `allow_auto_approve`, `auto_resume_quota` | `enabled` applies to the room, the other two to every room. An omitted field stays unchanged. All persist across restarts. `auto_resume_quota` defaults to true, the others to false |

## RoomSnapshot

Snapshot fields use camelCase.

```json
{
  "room": "main", "online": true, "permission": "read", "project": null,
  "peers": [], "events": [], "tasks": [], "cursor": 0,
  "activeStudyPhase": null, "metadata": {}
}
```

`rt-server` writes `metadata.study`, `metadata.plan` and `metadata.automation` directly. None has a dedicated Rust entity type. `automation` is always present.

| Field | Contents |
|---|---|
| `study` | `round`, `question`, `phase`, `mode`, `participants`, `editor`, `budget`, `source`, `failed`, `incomplete`, `staffing` (selection rationale), `published` (published phases), `submitted` and `total` (answers of the current phase, omitted at the end), `seats[]` (`who`, `state`, `submitted`, `resetAtMs`, `reason`). The `state` of a seat is the current phase, `failed` or `cooldown`. `reason` tells why a seat handed in no final text, and is null otherwise. It is one of four fixed texts and never quotes the model. No answer text appears before publication |
| `plan` | `version`, `status`, `goal` (the user's original words), `spec`, `specHash`, `repo`, `runner`, `base`, `target`, `branch`, `tasks[]`, `error`, `forecast`, `workload[]`, `automation` (stored state, including `sourceRunId`) |
| `automation` | `enabled`, `allowAutoApprove`, `state`, `phase`, `taskId`, `attempt`, `attemptLimit`, `repairsUsed`, `repairLimit`, `callsUsed`, `elapsedMs`, `draftReview`, `log[]`, `needsUser`, `approval` |
| `quotaWaits` | `QuotaWait[]` from `crates/rt-protocol/src/quota.rs`. Always present, usually empty. `kind` is `draft`, `plan`, `study` or `converge`, and `target` is the plan version, the study round or the `runId` |
| `autoResumeQuota` | Boolean. Always present |

- Research phases are `answer`, `review`, `verify`, `summary`, `done` and `cancelled`.
- Plan states are `planning`, `draft`, `running`, `blocked`, `done`, `stopped`, `failed` and `cancelled`.
- Delivery branch states are `building`, `open` and `merged`.

### Plan tasks

Each entry in `plan.tasks[]` has `id`, `state`, `attempt`, `attempts[]` and `notes[]`, plus `worker`, `reviewer`, `feedback`, `error` and `awaitingDecision` when they apply. `reviewer` is the assigned member and does not prove that a review took place. A task the engine has not reached has no entry.

- Task states are `pending`, `working`, `interrupted`, `blocked`, `waiting_dependency`, `integrated` and `dropped`.
- An `attempts[]` entry has `attempt`, `state` (`integrated`, `failed` or `interrupted`), `calls`, `elapsedMs` and `digest`. Unsuccessful ones add `kind`, `error` and `fingerprint`.
- `kind` is `temporary`, `format`, `implementation`, `check`, `test`, `review`, `defect`, `environment`, `quota`, `login` or `safety`.
- `notes[]` holds review suggestions that did not block the task.
- `attempts[].work[]` lists the model calls of an attempt in order: `who`, `model`, `account`, `kind` (`implement` or `review`), `calls`, `elapsedMs` and `load`. `verdict` (`OK`, `OK_WITH_NOTES` or `DISPUTE`) is present only after a valid review. A repeated request has its own entry. `calls` is above 1 when the engine called the model again by itself after a rate limit. Attempts from older versions have no `work`.
- `plan.automation.drafting[]` has the same structure with the kinds `draft` and `draft_review`.

### Plan workload

`plan.workload[]` shows how the work is split. Each entry has `who`, `drafted`, `implemented`, `reviewed` and `share`, sorted by `share` in descending order.

- For a `draft` it is the expected split from the forecast. Afterwards the engine derives it from the recorded calls for every snapshot and does not store it.
- `drafted` counts calls, including corrections and a resize. `implemented` counts the tasks a member implemented last, without dropped ones. `reviewed` counts the tasks it gave at least one verdict on.
- `share` is a percentage of the estimated work and says nothing about the quota of an account.

### Automation fields

- `state` is the plan status. It is `idle` without a plan and `awaiting_user` for `draft`, `blocked`, `failed` and `stopped`.
- While a draft or a stopped plan waits for quota, `state` is `waiting_quota`, `needsUser` is false and `phase` is the `stage` of the wait: `planning`, `draft_review`, `implementing` or `reviewing`. A wait in the state `needs_user` gives `awaiting_user`.
- `quotaWaits[].stage` is the current phase for research. For convergence it is the interrupted step: `proposal`, `critique`, `rfc`, `work`, `consult`, `finalize`, `review` or `delivery`. Neither affects `automation`.
- `quotaWaits[].kept` names what was saved: `draft`, `task_frozen` or `task_partial`, `answers` for research, and `proposals`, `critiques`, `contract` or `work_items` for convergence. `reason` is set when the work cannot go on by itself.
- While a plan is active, `phase` is `planning`, `draft_review`, `baseline`, `implementing`, `repairing` or `reviewing`. During the checks before an automatic approval the plan is still a `draft`, but `state` is `planning` and `phase` is `preflight`.
- `draftReview` has `author`, `authorModel`, `authorProvider`, `reviewer`, `model`, `reviewerProvider`, `verdict` (`OK`, `OK_WITH_NOTES` or `DISPUTE`), `notes`, `sensitive` and `specHash`. It is null if no independent review took place.
- `approval` has `by` (`user` or `auto`), `specHash` and `base`, plus `reviewer` for an automatic approval.
- `attemptLimit` counts drafts per task, including the first. `repairsUsed` and `repairLimit` count repairs across the plan.

## Protocol sync checklist

The project maintains all three implementations by hand. Update the corresponding files together.

| Change | Rust | Web | macOS |
|---|---|---|---|
| Convergence | `crates/rt-control/src/crd.rs` | `ui/src/protocol/control.ts` | `Models/ControlModels.swift` |
| Entities | `crates/rt-protocol/src/entities.rs` | `ui/src/protocol/types.ts` | `Models/Entities.swift`, `Research.swift`, `Catalog.swift` |
| Commands | `crates/rt-protocol/src/rpc.rs` | `ui/src/protocol/commands.ts` | `Models/StudioCommand.swift` |
| RPC methods | `crates/rt-server/src/rpc.rs` | `ui/src/protocol/rpc.ts` | `Engine/RpcMethods.swift` |
| `metadata.study`, `metadata.plan` | `crates/rt-server/src/studies.rs`, `plans.rs`, `drafting.rs`, `repairs.rs` | `ui/src/state/room-views.ts` | `Models/StudyView.swift`, `PlanView.swift` |
| `plan.workload`, `attempts[].work` | `crates/rt-plan/src/balance.rs`, `crates/rt-server/src/service.rs`, `task_loop.rs` | `ui/src/state/plan-workload.ts` | `Models/PlanWorkload.swift` |
| Reasons in `seats[].reason` | `crates/rt-providers/src/final_reply.rs` | `ui/src/i18n/engine.ts` | `Models/EngineLabels.swift` |
| `metadata.automation` | `crates/rt-server/src/automation.rs`, `draft_review.rs` | `ui/src/state/automation.ts` | `Models/AutomationView.swift` |
| `waiting`, `absentSeats` and the node state `CoolingDown` in convergence | `crates/rt-control/src/crd.rs`, `waiting.rs` | `ui/src/protocol/control.ts` | `Models/ControlModels.swift`, `QuotaModels.swift` |
| `quota.*`, `metadata.quotaWaits`, `metadata.autoResumeQuota` | `crates/rt-protocol/src/quota.rs`, `crates/rt-server/src/quota/` | `ui/src/protocol/quota.ts`, `rpc.ts`, `ui/src/state/quota.ts` | `Models/QuotaModels.swift`, `Engine/RpcMethods.swift` |

macOS paths are relative to `hosts/macos/Sources/RoundtableMac/`.

1. Update Rust and its tests first, then both clients.
2. Add `#[serde(default)]` to new fields for compatibility with older data and clients.
3. `rename_all` affects variant names only. Multiword command fields retain snake_case in JSON.
4. The web client reads attachments in the browser and bundles presets in JavaScript. It skips `materials.extract` and `templates.presets`.
5. Run `cargo test --workspace`, `npm run typecheck:ui` and `swift test --package-path hosts/macos`.

## MCP tools

`roundtable mcp` exchanges one JSON-RPC message per line over standard input and output. It supports protocol version `2025-06-18`, `initialize`, `ping`, `tools/list`, `tools/call` and cancellation notifications. On Windows, `roundtable-desktop mcp` provides the same service.

| Tool | Required | Common options | Behavior |
|---|---|---|---|
| `converge` | `action`, plus `goal` for `start` | `room`, `nodes`, `run_id` | `start`, `status`, `runs` and `cancel` map to `control.start`, `control.snapshot`, `control.runs` and `control.cancel` |
| `goal` | `goal` | `project`, `kind`, `replace` | Draft a plan or start research. Form a team automatically if the room has no members |
| `wait_result` |  | `round`, `seconds` | Wait for a result. Defaults to 45 seconds, maximum 600 |
| `plan_revise` | `round`, `change` |  | Revise a draft awaiting approval using the user's feedback |
| `delivery_status` | `round` |  | Read plan status, delivery branch and changed files |
| `ask_team` | `body` |  | Ask a discussion question in a read-only room |
| `research` | `body` | `participants`, `budget`, `recover` | Start research |
| `team_status` |  |  | Read members, permissions, research and plan status |
| `list_teams` |  |  | List all rooms and projects |
| `research_control` | `round`, `operation` | `member` | Set `operation` to `retry`, `skip` or `cancel` |
| `roundtable` | `room`, `who`, `op` | `body`, `id`, `after` | Read and write the task board directly |

The 11 tools include a dedicated schema for `converge`. It defaults to `main`. Use `status` with `run_id` for a saved run. RPC uses `runId` instead. The ten other tools share the properties below. Each `inputSchema` is an object with `additionalProperties: false` and the required fields listed above.

- Strings include `room`, `project`, `goal`, `kind`, `round`, `change`, `body`, `who`, `op`, `operation` and `member`. The string `permission` accepts `read`, `workspace` or `full`.
- `seconds`, `budget`, `id` and `after` are integers. `participants` is an array of strings. `recover` and `replace` are booleans.

### Room selection and routing

Supply `room` or `project`, or omit both to use `main`. The client working directory has no effect. An absolute project path registers the directory on first use. A registered directory name also works if unique.

Set `kind` to `plan` to draft a plan with `goal`. With no `kind`, drafting requires a project and a keyword such as 实现 (implement), 添加 (add), 修改 (change), 修复 (fix) or 重构 (refactor). Otherwise the tool starts research. An existing draft awaiting approval blocks replacement. Pass `replace: true` only with the user's consent.

### Round IDs and results

Plans use `plan-<version>`, discussions use `discussion-<sequence>` and studies use UUIDs. For plans, `goal` waits for the draft and returns `needs_approval`, or `waiting_quota` if the author ran out of quota. `wait_result` reports `waiting_quota` too, also for a study. Without `resumeAtMs` only the user can go on, and `reason` says why.

When `wait_result` returns `pending`, keep waiting on the same round. Starting another round would duplicate the work. Keep `seconds` below the client's timeout, which is 60 seconds in some clients. Plan results omit check scripts.

For `roundtable`, choose a `who` other than 用户 (user) or an existing member name. Valid `op` values include `read`, `wait` (about 20 seconds maximum), `say`, `task` and all task operations except `reclaim` and `close`.

### Permission boundaries

- MCP tools cannot approve plans, decide blocked tasks, merge branches, turn on auto mode or use any `quota.*` method. Drafts started through MCP always wait for the user, even in a room with auto mode on. A call that passes `auto` returns an error. While research or convergence waits for quota, MCP can only read or cancel it. It cannot retry or skip a seat, or start another round in its place. Keep these operations out of MCP when adding tools. The `mcp_boundary` test in `crates/rt-server/src/tests/transport.rs` checks this restriction.
- `permission` checks the room's current setting. A mismatch returns an error. The argument never changes access.

The MCP process opens the database directly and works while the daemon is offline. Research it starts runs in that process alone. The UI can display progress. Use `research_control` to retry or skip seats. Research stops when the client terminates the MCP process.
