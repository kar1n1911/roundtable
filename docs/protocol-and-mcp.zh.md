# 协议与 MCP 参考

English: [protocol-and-mcp.md](protocol-and-mcp.md)

本文以 `crates/rt-server/src/rpc.rs`、`http_rpc.rs`、`mcp_stdio.rs` 和 `crates/rt-protocol/src/rpc.rs` 为准。

- [HTTP 接口](#http-接口)
- [RPC 方法](#rpc-方法)
- [StudioCommand](#studiocommand)
- [RoomSnapshot](#roomsnapshot)
- [修改协议时的同步清单](#修改协议时的同步清单)
- [MCP 工具](#mcp-工具)

## HTTP 接口

后台只监听 `127.0.0.1`，默认端口 4317。

| 请求 | 返回 |
|---|---|
| `GET /api/health` | `{"ok":true,"online":true,"version":"2.0.0-alpha.5"}` |
| `POST /api/rpc` | 见 [RPC 方法](#rpc-方法) |
| `GET /api/events` | SSE 事件流 |
| `GET /`、`/app.js`、`/app.css`、`/assets/*` | 网页文件，来自 `--ui-dir`，默认为当前目录的 `dist/ui`。文件不存在时返回 404 |

请求须满足以下条件，否则返回 400：

- `Host` 是 `127.0.0.1` 或 `localhost`，可带端口。
- 带有 `Origin` 时，必须等于 `http://<Host>`。
- `POST` 的 `Content-Type` 为 `application/json`。
- 请求头不超过 32 KiB，请求体不超过 8 MiB，10 秒内发送完毕。不支持分块传输。

后台没有身份验证，本机的其他程序可以访问它。

### 事件流

房间变化时发送：

```
event: room.updated
data: {"type":"room.updated","room":"main"}
```

事件只说明哪个房间变了，内容要重新读取快照。没有事件时每 15 秒发送一次注释行 `: ping`。连接建立后不会立即发送数据，有些客户端要收到第一个字节才算连接成功，所以应先加载快照，再等待事件。

`roundtable mcp` 是独立进程，它造成的变化不会进入后台的事件流，界面需要定时轮询。

## RPC 方法

请求体包含 `method` 和 `params` 两个字段。

```sh
curl -s http://127.0.0.1:4317/api/rpc \
  -H 'Content-Type: application/json' \
  -d '{"method":"studio.rooms","params":{}}'
```

```json
{"ok":true,"result":{"current":"main","rooms":[{"project":null,"room":"main"}]}}
```

业务错误的 HTTP 状态码仍是 200：

```json
{"ok":false,"error":"未知方法 nope"}
```

共 32 个方法。省略 `room` 时使用 `main`。

| 方法 | 参数 | 结果 |
|---|---|---|
| `studio.command` | [`StudioCommand`](#studiocommand) | [`RoomSnapshot`](#roomsnapshot) |
| `control.runs` | 可选 `room` | `{runs: RunSummary[]}`，最新在前 |
| `control.snapshot` | 可选 `room`、`runId` | 按指定编号、当前运行、最近记录、空闲状态的顺序返回 `RunSnapshot` |
| `control.start` | `goal`，可选 `room`、`title`、`kind`、`nodes: string[]` | 初始 `RunSnapshot`，同一房间已有运行时拒绝重复启动 |
| `control.cancel` | 可选 `room` | 停止后的 `RunSnapshot`，阶段为 `Failed`，事件注明取消。也可取消等待额度的运行 |
| `control.project_brief` | 可选 `room` | `ProjectBrief`，只读取本机文件，不调用模型 |
| `control.analyze_project` | 可选 `room`、`focus`、`nodes: string[]` | 只读项目分析的初始 `RunSnapshot`，房间必须有项目目录 |
| `control.explain` | `targetKind`、`targetId`、`question`，可选 `room`、`runId` | 增加一条 `explanations` 的 `RunSnapshot`，等模型回答后返回 |
| `control.revise_stage` | `targetKind`、`targetId`、`instruction`，可选 `room`、`runId`、`nodes: string[]` | 新运行的初始 `RunSnapshot` |
| `control.materialize_project` | `path`，可选 `sourceRoom`、`runId` | `{room, project, runId}`，新房间成为当前房间 |
| `studio.rooms` | 无 | `current`、`rooms[]`（`room`、`project`） |
| `studio.history` | `room` | `items[]`（`round`、`question`、`phases`、`source`），新的在前 |
| `studio.report` | `room`、`round`、`phase` | `documents[]`（`label`、`who`、`body`） |
| `providers.list` | 无 | `providers[]` |
| `quota.status` | 无 | `{accounts: AccountCooldown[], autoResumeQuota}`，只列出正在冷却的账号 |
| `quota.resume` | `room`、`waitId` | 房间快照。立即继续，账号可以在重置时间之前试一次 |
| `quota.stop` | `room`、`waitId` | 房间快照。停止自动继续，保留已有工作 |
| `quota.replace` | `room`、`waitId`、`member` | 房间快照。把等待的步骤交给另一名成员并继续。对方正在冷却或不够独立时拒绝，见[更换成员](backend-and-providers.zh.md#更换成员) |
| `quota.set_auto_resume` | `enabled` | 同 `quota.status`。对所有房间和已有的等待生效 |
| `providers.status` | 可选 `force: bool`，默认 `false` | `{providers: ProviderStatus[]}` |
| `providers.configure` | `id` 和要修改的字段 | `{provider: ProviderStatus}` |
| `providers.remove` | `id`（仅自定义入口） | `{ok: true, providers: ProviderStatus[]}` |
| `providers.test` | `id`，可选 `model`（字符串或 null） | `{ok, latencyMs, model, reply, error}` |
| `providers.models` | `provider`，本地 HTTP 可带 `port` | `ids`、`source`、`efforts`（目前为空对象） |
| `workflows.list` | `room` | `items[]`，内置工作流在前 |
| `workflows.save` | `room`、`workflow` | 更新后的 `items[]`。`id` 为空时新建 |
| `workflows.delete` | `room`、`id` | 更新后的 `items[]` |
| `plan.diff` | `room` | `branch`、`patch`、`files[]`（`path`、`added`、`removed`） |
| `materials.extract` | `paths`：绝对路径，最多 6 个 | `materials[]`（`name`、`text`、`clipped`） |
| `templates.presets` | 无 | `presets[]`（`version`、`name`、`members`、`json`） |
| `mcp.targets` | 无 | `targets[]`（`id`、`label`、`configPath`、`installed`、`binaryPath`），只读取配置 |
| `mcp.install` | `target`：`claude`、`codex` 或 `cursor`；可选 `binaryPath` | 与 `mcp.targets` 相同，并写入配置 |

### 入口诊断

各房间共用引擎数据目录中的配置。`providers.status` 并发检查 `claude`、`codex`、`agy`、`local` 和 `chatgpt`。结果共用 12 秒，配置或 OAuth 会话变化时提前失效。用户主动要求重新检测时传 `force: true`。每个 `ProviderStatus` 包含 `id`、`label`、`company`、`kind`、`enabled`、`installed`、`authenticated` 及 `state`（`connected`、`needs_auth`、`not_installed`、`unreachable` 或 `disabled`）。诊断信息包括 `binaryPath`、`version`、`authMethod`、`account`、`expiresAt`、`endpoint`、`loginCommand`、`installHint` 和 `diagnostic`。密钥只返回 `hasApiKey` 和 `maskedApiKey`。可见性控件使用 `defaultModel`、`models` 和 `disabledModels`，模型选择器使用过滤后的 `providers.models` 列表。

`providers.configure` 必填 `id`，未修改的字段可以省略。可选字段包括 `enabled`（布尔值）、`binaryPath`、`defaultModel`、`baseUrl`、`apiKey`（字符串）、`clearApiKey`（布尔值）和 `disabledModels`（字符串数组）。发送 `clearApiKey: true` 可清除密钥。引擎保存后重新探测并返回最新状态。

```json
{"method":"providers.configure","params":{"id":"local","baseUrl":"http://127.0.0.1:11434/v1","enabled":true}}
```

`providers.test` 使用指定模型或默认模型。两者都没有时，本地 HTTP 尝试 `/models` 返回的第一个模型。接口可达但列表为空时，测试成功并报告模型数为零。即使 HTTP 返回 200 且外层 RPC 成功，也要检查 `result.ok`。失败时 `result.error` 包含诊断信息，成功时为 null。

### 自定义入口

新建入口时发送 `custom: true`、匹配 `^[a-z0-9][a-z0-9_-]{1,31}$` 的唯一 `id`、非空 `label` 和 `kind`。内置 ID、`orca-session`、`gemini`、`oauth` 均为保留名称。`http`（OpenRouter、DeepSeek 或 vLLM）需填 `baseUrl`，`cli`（OpenCode 或 Aider）需填 `binaryPath`。`company` 指定跨公司复核的厂商分组。后续只需提交 ID 和变更字段。

状态新增 `isCustom`、`args`、`promptMode`、`apiKeyEnv` 和 `customModels`，后四项可通过配置接口设置。参数以字符串数组传递。引擎替换 `{model}`，在 `arg` 模式下还会替换 `{prompt}`。默认模式为 `stdin`。内置 `local` 也支持 `customModels`。`providers.remove` 删除自定义入口并返回剩余入口状态。

```json
{"method":"providers.configure","params":{"id":"my-agent","custom":true,"label":"OpenCode","company":"OpenCode","kind":"cli","binaryPath":"opencode","args":["run","-m","{model}"],"promptMode":"arg"}}
```

### 收敛快照

控制面方法的默认房间均为 `main`。启动、分析和修改请求立即返回。订阅 `/api/events` 的 `room.updated` 事件后，按房间重新读取快照。独立 CLI 或 MCP 进程发起的运行需轮询更新，发起进程需保持运行直至交付。

运行等待额度时，`RunSnapshot` 和 `RunSummary` 带有可选的 `waiting`：`waitId`、`who`、`stage`、`since` 和 `resetAtMs`。此时 `running` 为 false，`finishedAt` 为空，不应显示为运行中或失败。下次尝试的时间和当前状态会变化，要从 `metadata.quotaWaits` 中 `id` 相同的记录读取。节点状态为 `Ready`、`Busy`、`CoolingDown` 或 `Degraded`。`delivery.status.absentSeats` 列出曾因额度不足缺席的席位，没有时省略。

摘要包含 `runId`、`title`、`phase`、`startedAt` 和可为空的 `finishedAt`。快照包含 `runId`、`running`、`charter`、`nodes`、`proposals`、`rfc`、`workItems`、`delivery`、`events`、`explanations`、`parentRunId` 和 `revisedTarget`。空闲快照的编号为空字符串。完成后读取 `delivery.status.unifiedMarkdown`，用 `lineage[].sourceWorkItems` 对照各任务的 `meta.name`。只有末次复核为 OK 的复核者才计入 `verifiedBy`。

### 项目状态与阶段操作

`ProjectBrief` 包含 `room`、`projectState`、`hasProject`、`projectName`、`projectPath`、`gitBranch`、`fileCount`、`manifests`、`topEntries`、`readmeSummary` 和 `runCount`。`projectState` 决定工作台显示什么：

| 值 | 含义 |
|---|---|
| `idea_only` | 房间没有可用的项目目录 |
| `untouched_project` | 有项目目录，还没有运行记录 |
| `worked_project` | 有项目目录，并且有运行记录或正在运行 |

`control.explain` 和 `control.revise_stage` 用 `targetKind` 与 `targetId` 指定阶段。`targetKind` 为 `charter`、`proposal`、`rfc`、`work_item` 或 `delivery`，`targetId` 使用该资源的 `meta.name`。省略 `runId` 时使用正在运行或最近保存的记录。

- 解释优先由该阶段的作者回答，保存 `id`、`targetKind`、`targetId`、`question`、`answerMarkdown`、`answeredBy`、`company`、`durationMs` 和 `at`。它不改变任何阶段。
- 修改要求原运行已经结束，并且房间没有其他运行。新运行的 `parentRunId` 指向原运行，`revisedTarget` 形如 `work_item:wi-2`，原运行保持不变。

| 修改的阶段 | 重算 | 保留 |
|---|---|---|
| `charter` | 全部 | 无 |
| `proposal` | 该提案、RFC、任务和交付 | 其他提案 |
| `rfc` | RFC、任务和交付 | 全部提案与互评 |
| `work_item` | 该任务、下游任务和交付 | 提案、RFC 和其他任务 |
| `delivery` | 交付 | 其他全部内容 |
| `unpassed` | 未通过的任务、下游任务和交付 | 目标、提案、RFC 和已通过的任务 |

`unpassed` 只用于 `control.revise_stage`，`targetId` 固定为 `work_items`。阶段不是 `Integrated` 或末次复核不是 `OK` 的任务算作未通过。新运行的 `revisedTarget` 为 `unpassed:work_items`。`unpassed` 和 `charter` 的 `instruction` 可以为空，其他类型必须填写。

`nodes` 指定由哪些模型重算。省略时的规则见[修改运行的席位](backend-and-providers.zh.md#修改运行的席位)。

`control.materialize_project` 接受已完成的运行。它初始化 Git 仓库，写入并提交 `BLUEPRINT.md`，登记项目房间，并把运行复制过去。省略 `runId` 时使用源房间最近完成的运行。

```json
{"method":"control.revise_stage","params":{"room":"main","targetKind":"work_item","targetId":"wi-2","instruction":"改用 p95 延迟"}}
```

### 示例

读取一个阶段的公开稿件：

```json
{"method":"studio.report","params":{"room":"main","round":"<轮次>","phase":"summary"}}
```

保存自定义工作流：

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

`mode` 为 `quick`、`auto` 或 `full`，`budget` 为 0（自动）、32、64 或 96。`participants` 可以为空，不能只有一人。每个房间最多 30 个自定义工作流。

提取本机文件的文字：

```json
{"method":"materials.extract","params":{"paths":["/path/to/paper.docx"]}}
```

`providers.models` 查询 Claude 时返回：

```json
{"ok":true,"result":{"efforts":{},"ids":["claude-opus-5-6","opus","sonnet","haiku","fable"],"source":"claude"}}
```

`mcp.install` 的写入规则：已有 `roundtable` 条目时不改动；拒绝符号链接；写入前核对文件没有被其他程序修改。省略 `binaryPath` 时使用当前程序。由 macOS 应用的主程序调用时，使用同目录的 `roundtable`。

## StudioCommand

外层格式固定为 `{"domain", "payload"}`，`payload.action` 是具体命令。命令字段使用 snake_case。除 `open_directory` 外都需要 `room`。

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

| `action` | 其他字段 | 说明 |
|---|---|---|
| `read` | `after`（默认 0） | 读取快照，不等待其他命令。`after` 为 0 时返回最近 30 条事件，否则返回该序号之后最多 30 条 |
| `say` | `body` | 用户发言，最多 4000 字符 |
| `create_task` | `title` | 发布任务 |
| `transition_task` | `task_id`、`op`、`body` | `op` 见下表 |

| `op` | 转换 | 条件 |
|---|---|---|
| `claim` | `open` → `working` | |
| `release` | `working` → `open` | 只能由负责人执行 |
| `submit` | `working` → `review` | 只能由负责人执行，须有 `body` |
| `approve` | `review` → `done` | 不能是负责人 |
| `reject` | `review` → `working` | 不能是负责人，须有 `body` |
| `reclaim` | `working`、`review` → `open` | 只有用户可用 |
| `close` | 任意 → `done` | 只有用户可用 |

### research

| `action` | 其他字段 | 说明 |
|---|---|---|
| `start` | `question`、`participants`、`materials`、`workflow`、`continuation`、`budget_kib`、`recover`（默认 true） | 立即返回，研究在后台进行。`participants` 为空时自动选席 |
| `retry_seat` | `round`、`member` | 重试失败的席位 |
| `skip_seat` | `round`、`member` | 跳过未完成的席位 |
| `cancel` | `round` | 取消本轮。后台重启后也可用它清理残留状态 |

`continuation` 为 `{"round", "phase", "kind"}`。`kind` 取 `ask`、`experiment`、`review` 或 `revise`，其中 `ask` 要求 `question` 不为空。

### plan

| `action` | 其他字段 | 说明 |
|---|---|---|
| `generate_draft` | `repo`、`goal`、`test_runner`，可选 `auto`、`source_run_id` | 完成后才返回，可能需要几分钟。`test_runner` 为空字符串时自动识别。`source_run_id` 是目标所来自的收敛运行 |
| `revise_draft` | `repo`、`change`，可选 `auto` | 同上。`draft` 状态要求 `change` 不为空。计划为 `blocked`、`failed` 或 `stopped` 时，`change` 是可选备注，旧草案没有 `spec` 也能重写 |
| `approve` | `repo`、`version`、`spec_hash`，可选 `auto` | 与当前草案完全一致才会执行。计划为 `stopped` 或 `blocked`、分支仍是 `building` 且没有受阻任务时，用它继续执行 |
| `decide_blocked_task` | `task_id`、`choice`：`retry` 或 `drop`，可选 `note`、`auto` | 计划须为 `blocked` 或 `stopped`。`retry` 恢复返工次数，继续执行受阻任务，保留已集成的提交，并把上次失败原因和 `note` 交给执行者与复核者。`task_id` 为 `*` 时重试全部受阻任务。`drop` 需要具体编号，且没有其他任务依赖它 |
| `stop` | | 停止起草或执行 |
| `fast_forward_merge` | `version` | 本地快进合入 |

`repo` 必须等于房间关联的项目路径。

`auto` 默认为 false，只在房间开启自动模式时生效。它让引擎审阅草案，并使用更高的返工上限。见[自动模式](backend-and-providers.zh.md#自动模式)。

### member

| `action` | 其他字段 |
|---|---|
| `auto_form_team` | |
| `add` | `who`、`provider`、`role`、`model`、`effort`、`port` |
| `set_paused` | `who`、`paused` |
| `remove` | `who` |
| `change_effort` | `who`、`effort` |
| `clear_notes` | `who`。同时结束讨论会话 |
| `import_preset` | `preset_json`、`activate_only_imported` |

研究、起草或执行期间，成员命令返回「房间忙」。

- `provider`：`claude`、`codex`、`agy`、`chatgpt`、`local`、`orca-session`。`gemini` 和 `oauth` 是 `agy` 和 `chatgpt` 的别名。
- `role`：`theorist`、`skeptic`、`architect`、`engineer`、`auditor`、`experimenter`、`recorder`、`researcher`、`reviewer`、`analyst`。
- `effort`：`"auto"`、`"default"`，或 `{"fixed": "high"}`。固定档位可以是 `low`、`medium`、`high`、`xhigh`、`max`、`ultra` 或 `persistent`。

### workspace

| `action` | 其他字段 | 说明 |
|---|---|---|
| `open_directory` | `path`、`create_mode` | `create_mode` 为 `existing`、`create_empty_folder` 或 `init_git_repo`，返回该项目的房间 |
| `switch_room` | `room` | 当前房间只保存在后台内存中，重启后回到 `main` |
| `set_permission` | `permission`：`read`、`workspace` 或 `full` | |
| `set_auto_mode` | 可选 `enabled`、`allow_auto_approve`、`auto_resume_quota` | `enabled` 属于该房间，另外两项对所有房间生效。省略的字段保持不变，重启后保留。`auto_resume_quota` 默认为 true，其余默认为 false |

## RoomSnapshot

字段使用 camelCase：

```json
{
  "room": "main", "online": true, "permission": "read", "project": null,
  "peers": [], "events": [], "tasks": [], "cursor": 0,
  "activeStudyPhase": null, "metadata": {}
}
```

`metadata.study`、`metadata.plan` 和 `metadata.automation` 没有 Rust 实体类型，由 `rt-server` 直接写入。`automation` 始终存在。

| 字段 | 内容 |
|---|---|
| `study` | `round`、`question`、`phase`、`mode`、`participants`、`editor`、`budget`、`source`、`failed`、`incomplete`、`staffing`（选人理由）、`published`（已公开的阶段）、`submitted` 和 `total`（当前阶段的份数，结束后省略）、`seats[]`（`who`、`state`、`submitted`、`resetAtMs`、`reason`）。席位 `state` 为当前阶段、`failed` 或 `cooldown`。`reason` 说明席位为何没有交出终稿，没有原因时为空。它只有四种固定文案，不引用模型原文。答卷公开前不提供正文 |
| `plan` | `version`、`status`、`goal`（用户原话）、`spec`、`specHash`、`repo`、`runner`、`base`、`target`、`branch`、`tasks[]`、`error`、`forecast`、`workload[]`、`automation`（保存的推进状态，含 `sourceRunId`） |
| `automation` | `enabled`、`allowAutoApprove`、`state`、`phase`、`taskId`、`attempt`、`attemptLimit`、`repairsUsed`、`repairLimit`、`callsUsed`、`elapsedMs`、`draftReview`、`log[]`、`needsUser`、`approval` |
| `quotaWaits` | `QuotaWait[]`，定义在 `crates/rt-protocol/src/quota.rs`。始终存在，通常为空。`kind` 为 `draft`、`plan`、`study` 或 `converge`，`target` 分别为计划版本、研究轮次或 `runId` |
| `autoResumeQuota` | 布尔值，始终存在 |

- 研究阶段：`answer`、`review`、`verify`、`summary`、`done`、`cancelled`。
- 计划状态：`planning`、`draft`、`running`、`blocked`、`done`、`stopped`、`failed`、`cancelled`。
- 交付分支状态：`building`、`open`、`merged`。

### 计划中的任务

`plan.tasks[]` 的每一项有 `id`、`state`、`attempt`、`attempts[]` 和 `notes[]`，需要时还有 `worker`、`reviewer`、`feedback`、`error` 和 `awaitingDecision`。`reviewer` 是已安排的成员，不代表已经复核。引擎还没处理到的任务没有对应的项。

- 任务状态：`pending`、`working`、`interrupted`、`blocked`、`waiting_dependency`、`integrated`、`dropped`。
- `attempts[]` 每项有 `attempt`、`state`（`integrated`、`failed` 或 `interrupted`）、`calls`、`elapsedMs` 和 `digest`，未成功时另有 `kind`、`error` 和 `fingerprint`。
- `kind`：`temporary`、`format`、`implementation`、`check`、`test`、`review`、`defect`、`environment`、`quota`、`login`、`safety`。
- `notes[]` 是不影响通过的复核建议。
- `attempts[].work[]` 按先后列出这一稿的模型调用：`who`、`model`、`account`、`kind`（`implement` 或 `review`）、`calls`、`elapsedMs` 和 `load`。只有给出有效结论的复核才有 `verdict`（`OK`、`OK_WITH_NOTES` 或 `DISPUTE`）。重复的请求各占一项。遇到限流后由引擎自行重试时，`calls` 大于 1。旧版本的记录没有 `work`。
- `plan.automation.drafting[]` 结构相同，`kind` 为 `draft` 或 `draft_review`。

### 计划的分工

`plan.workload[]` 说明工作如何分配。每项有 `who`、`drafted`、`implemented`、`reviewed` 和 `share`，按 `share` 从高到低排列。

- 计划为 `draft` 时是预估得到的分工。此后每次生成快照时由调用记录推算，不落盘。
- `drafted` 是调用次数，包含修正和重拆。`implemented` 是最近一次由该成员实现的任务数，不含已放弃的任务。`reviewed` 是该成员至少给出过一次结论的任务数。
- `share` 是估算工作量的百分比，与账号额度无关。

### 自动推进字段

- `state` 取自计划状态。没有计划时为 `idle`，计划为 `draft`、`blocked`、`failed` 或 `stopped` 时为 `awaiting_user`。
- 草案或已停止的计划等待额度时，`state` 为 `waiting_quota`，`needsUser` 为 false，`phase` 为等待记录的 `stage`：`planning`、`draft_review`、`implementing` 或 `reviewing`。等待记录为 `needs_user` 时，`state` 仍是 `awaiting_user`。
- `quotaWaits[].stage` 在研究中为当前阶段，在收敛中为中断的步骤：`proposal`、`critique`、`rfc`、`work`、`consult`、`finalize`、`review` 或 `delivery`。研究和收敛的等待不影响 `automation`。
- `quotaWaits[].kept` 说明保留了什么：`draft`、`task_frozen`、`task_partial`，研究的 `answers`，以及收敛的 `proposals`、`critiques`、`contract`、`work_items`。不能自动继续时，`reason` 写明原因。
- 计划推进期间，`phase` 为 `planning`、`draft_review`、`baseline`、`implementing`、`repairing` 或 `reviewing`。自动批准前核对条件时，计划状态仍是 `draft`，但 `state` 为 `planning`，`phase` 为 `preflight`。
- `draftReview` 有 `author`、`authorModel`、`authorProvider`、`reviewer`、`model`、`reviewerProvider`、`verdict`（`OK`、`OK_WITH_NOTES` 或 `DISPUTE`）、`notes`、`sensitive` 和 `specHash`。没有经过独立审稿时为空。
- `approval` 有 `by`（`user` 或 `auto`）、`specHash` 和 `base`，自动批准时另有 `reviewer`。
- `attemptLimit` 是每项任务的稿数上限，包含首稿。`repairsUsed` 和 `repairLimit` 是整个计划的返工次数和上限。

## 修改协议时的同步清单

协议没有代码生成，以下位置需要手动保持一致：

| 改动 | Rust | 网页 | macOS |
|---|---|---|---|
| 收敛 | `crates/rt-control/src/crd.rs` | `ui/src/protocol/control.ts` | `Models/ControlModels.swift` |
| 实体 | `crates/rt-protocol/src/entities.rs` | `ui/src/protocol/types.ts` | `Models/Entities.swift`、`Research.swift`、`Catalog.swift` |
| 命令 | `crates/rt-protocol/src/rpc.rs` | `ui/src/protocol/commands.ts` | `Models/StudioCommand.swift` |
| RPC 方法 | `crates/rt-server/src/rpc.rs` | `ui/src/protocol/rpc.ts` | `Engine/RpcMethods.swift` |
| `metadata.study`、`metadata.plan` | `crates/rt-server/src/studies.rs`、`plans.rs`、`drafting.rs`、`repairs.rs` | `ui/src/state/room-views.ts` | `Models/StudyView.swift`、`PlanView.swift` |
| `plan.workload`、`attempts[].work` | `crates/rt-plan/src/balance.rs`、`crates/rt-server/src/service.rs`、`task_loop.rs` | `ui/src/state/plan-workload.ts` | `Models/PlanWorkload.swift` |
| `seats[].reason` 的文案 | `crates/rt-providers/src/final_reply.rs` | `ui/src/i18n/engine.ts` | `Models/EngineLabels.swift` |
| `metadata.automation` | `crates/rt-server/src/automation.rs`、`draft_review.rs` | `ui/src/state/automation.ts` | `Models/AutomationView.swift` |
| 收敛的 `waiting`、`absentSeats` 和节点状态 `CoolingDown` | `crates/rt-control/src/crd.rs`、`waiting.rs` | `ui/src/protocol/control.ts` | `Models/ControlModels.swift`、`QuotaModels.swift` |
| `quota.*`、`metadata.quotaWaits`、`metadata.autoResumeQuota` | `crates/rt-protocol/src/quota.rs`、`crates/rt-server/src/quota/` | `ui/src/protocol/quota.ts`、`rpc.ts`、`ui/src/state/quota.ts` | `Models/QuotaModels.swift`、`Engine/RpcMethods.swift` |

macOS 一列的路径相对于 `hosts/macos/Sources/RoundtableMac/`。

1. 先改 Rust 和它的测试，再改两个客户端。
2. 新增字段加 `#[serde(default)]`，使旧数据和旧客户端仍能读取。
3. `rename_all` 只影响变体名，命令的多词字段在 JSON 中保持 snake_case。
4. 网页在浏览器内读取附件，并把预设打包进脚本，不使用 `materials.extract` 和 `templates.presets`。
5. 分别运行 `cargo test --workspace`、`npm run typecheck:ui` 和 `swift test --package-path hosts/macos`。

## MCP 工具

`roundtable mcp` 在标准输入输出上收发 JSON-RPC，每行一条消息，协议版本 `2025-06-18`。支持 `initialize`、`ping`、`tools/list`、`tools/call` 和取消通知。Windows 桌面版的 `roundtable-desktop mcp` 提供同样的服务。

| 工具 | 必填 | 常用可选参数 | 行为 |
|---|---|---|---|
| `converge` | `action`，启动时还需 `goal` | `room`、`nodes`、`run_id` | `start`、`status`、`runs`、`cancel` 分别对应启动、快照、列表和取消 |
| `goal` | `goal` | `project`、`kind`、`replace` | 起草计划或发起研究。没有成员时自动组队 |
| `wait_result` | | `round`、`seconds` | 等待结果，默认 45 秒，最长 600 秒 |
| `plan_revise` | `round`、`change` | | 按用户的意见修改待批准的草案 |
| `delivery_status` | `round` | | 计划状态、交付分支和改动的文件 |
| `ask_team` | `body` | | 在讨论中提问，只能用于只读房间 |
| `research` | `body` | `participants`、`budget`、`recover` | 发起研究 |
| `team_status` | | | 成员、权限、研究和计划状态 |
| `list_teams` | | | 全部房间及项目 |
| `research_control` | `round`、`operation` | `member` | `operation` 为 `retry`、`skip` 或 `cancel` |
| `roundtable` | `room`、`who`、`op` | `body`、`id`、`after` | 直接读写任务看板 |

`converge` 有独立的参数定义，默认房间为 `main`。查询历史记录时传 `action: "status"` 和 `run_id`，RPC 中对应字段为 `runId`。其余工具共用下列参数。

这 11 个工具的 `inputSchema` 都是对象，`additionalProperties: false`，必填项见上表。

- 字符串包括 `room`、`project`、`goal`、`kind`、`round`、`change`、`body`、`who`、`op`、`operation` 和 `member`。`permission` 是字符串，取 `read`、`workspace` 或 `full`。
- `seconds`、`budget`、`id`、`after` 为整数，`participants` 为字符串数组，`recover` 和 `replace` 为布尔值。

### 房间选择与分流

传 `room`、`project`，或都不传。`project` 可以是绝对路径，首次使用会登记该目录；也可以是已登记且不重名的目录名。都不传时使用 `main`，不会根据客户端的工作目录判断。

**`goal` 的分流**　`kind` 为 `plan` 时起草计划。省略 `kind` 时，房间有项目且文字中含有「实现」「添加」「修改」「修复」「重构」等词，才会起草计划，其他情况发起研究。已有待批准的草案时会拒绝，经用户同意后传 `replace: true`。

### 轮次标识与结果

计划为 `plan-<版本>`，讨论为 `discussion-<序号>`，研究为 UUID。`goal` 起草计划时要等草案完成才返回，状态为 `needs_approval`。起草者额度不足时返回 `waiting_quota`，`wait_result` 也会报告这个状态，研究等待额度时同样如此。`resumeAtMs` 为空表示需要用户继续，`reason` 写明原因。

**`wait_result` 的状态**　`pending` 表示仍在进行，应继续等待同一轮，不要重新发起。有些客户端的工具调用时限为 60 秒，`seconds` 应低于客户端的时限。返回的计划不含检查脚本。

**`roundtable` 工具的身份**　`who` 由调用方填写，不能是「用户」或已有成员的名字。`op` 可以是 `read`、`wait`（最长约 20 秒）、`say`、`task`，以及除 `reclaim` 和 `close` 之外的任务操作。

### 权限边界

- **MCP 不能批准计划、决定受阻的任务、合并分支、开启自动模式或使用任何 `quota.*` 方法。** 经 MCP 发起的草案总是等待用户，房间开着自动模式也一样。传入 `auto` 会报错。研究或收敛等待额度时，MCP 只能查看或取消，不能重试、跳过席位，也不能发起新的一轮来替换它。没有对应的工具，`crates/rt-server/src/tests/transport.rs` 的 `mcp_boundary` 会检查这一点。新增工具时要保持这条边界。
- `permission` 参数只核对房间当前的权限，不一致就报错，不会改变权限。

MCP 进程直接打开数据库，不需要后台在线。由它发起的研究只在该进程中运行：界面能看到进度，但重试和跳过要用 `research_control`。客户端关闭并结束这个进程后，研究也随之中断。
