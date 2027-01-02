# 引擎与模型入口开发指南

English: [backend-and-providers.md](backend-and-providers.md)

引擎是一个 Cargo workspace，位于 `crates/`，共 9 个 crate。整体分层见 [ARCHITECTURE.md](../ARCHITECTURE.zh.md)，接口格式见[协议与 MCP 参考](protocol-and-mcp.zh.md)。

- [各 crate 的职责](#各-crate-的职责)
- [存储](#存储)
- [并发与锁](#并发与锁)
- [计划的执行过程](#计划的执行过程)
- [自动模式](#自动模式)
- [等待额度](#等待额度)
- [新增模型入口](#新增模型入口)
- [环境变量](#环境变量)

## 各 crate 的职责

依赖方向只能从上到下引用更靠前的 crate。全部 crate 禁用 `unsafe`。

### rt-protocol

实体、角色、思考等级和命令。不做 I/O，只依赖 `serde` 和 `serde_json`。

| 文件 | 内容 |
|---|---|
| `entities.rs` | `MemberRecord`、`RoomSnapshot`、`WorkflowTemplate`、`PlanGraphSpec` 等实体 |
| `rpc.rs` | `StudioCommand` 及五个领域的命令 |
| `effort.rs` | 思考等级，以及各阶段在自动模式下使用的档位 |
| `roles.rs` | 10 种角色的名称和提示词，讨论成员的系统指令 |

### rt-infra

| 文件 | 内容 |
|---|---|
| `storage/rooms_repo.rs` | `rooms.db` 的消息和任务，任务状态转换规则 |
| `storage/reports.rs` | 研究报告的发布与读取 |
| `storage/state_repo.rs` | `scheduler.db` 的键值存储、租约、成员、权限、研究和计划状态 |
| `storage/quota_repo.rs` | `scheduler.db` 中的账号冷却和自动续跑设置 |
| `storage/wait_repo.rs` | 等待中的工作及其认领，以及同时保存计划和等待记录的事务 |
| `storage/checkpoint.rs` | `checkpoints/` 下供中断工作继续的私有文件 |
| `git.rs` | `GitRepo`：worktree、diff、快进合入 |
| `process.rs` | 启动子进程，处理超时与取消，不经过 shell |
| `platform.rs` | 在 `PATH` 中查找程序，清理子进程的环境变量 |
| `workspace.rs` | 打开或新建目录，由路径生成房间标识 |
| `documents.rs` | 读取文本和 `.docx` 材料，截取首尾 |
| `data_dir.rs` | 数据目录 |

### rt-providers

| 文件 | 内容 |
|---|---|
| `trait_def.rs` | `ProviderAdapter`、`Request`、`SessionMode`、能力画像 `profile`、公司归属 `company` |
| `registry.rs` | `ProviderRegistry`，登记全部入口 |
| `adapters/` | 六个入口各一个文件，`mod.rs` 中的 `Builtin` 按标识分派 |
| `reply_parser.rs` | 从回复中取出 JSON 对象，或 `<roundtable-final>` 标记内的终稿 |
| `adapters/limits.rs` | 从命令行输出和 HTTP 响应读取限额 |
| `quota/` | `detect.rs` 区分限额类型，`reset.rs` 和 `clock.rs` 解析重置时间，`guard.rs` 拦住对冷却账号的调用 |

### rt-team

| 文件 | 内容 |
|---|---|
| `staffing.rs` | 题目分类、研究选席、输入预算、讨论由谁回应。都是纯函数 |
| `roster.rs` | 成员命令：自动组队、添加、暂停、导入预设 |
| `templates.rs` | 预设的格式校验，编译时嵌入 `templates/` 下的 13 个文件 |
| `discussion.rs` | `TurnTracker`，一条用户消息最多触发 4 次调用 |

### rt-research

| 文件 | 内容 |
|---|---|
| `engine.rs` | `Study` 状态、阶段转换 `advance`、各阶段的提示词 |
| `runner.rs` | 并发调用各席位，处理自动重试、手动重试、跳过和取消 |
| `prompt_budget.rs` | 匿名化稿件，把输入压缩到 32、64 或 96 KiB |
| `continuation.rs` | 续研：读取来源阶段的公开稿件 |
| `workflows.rs` | 四个内置工作流，自定义工作流的校验和保存 |

### rt-plan

| 文件 | 内容 |
|---|---|
| `schema.rs` | 路径安全检查、拓扑排序、读写冲突检查、`spec_hash` |
| `scheduler.rs` | 执行者与复核者的选择、时长预估 |
| `sandbox.rs` | 导出隔离副本，用文件摘要找出改动 |
| `gates.rs` | 运行验收检查、项目测试和基线测试 |
| `baseline.rs` | 对比当前失败的测试与计划开始前已失败的测试 |
| `failure.rs` | 失败分类、复核结论、日志截断和密钥脱敏 |
| `runner.rs`、`steps.rs` | 任务的一稿：实现、检查、固定、复核、提交 |
| `checkpoint.rs` | 固定稿和部分修改的保存与校验 |
| `delivery.rs` | 交付的 diff 和本地合入 |
| `collaboration.rs` | 执行者之间的协作请求。有测试，还没有接入执行流程 |

### rt-control

每个资源包含 `meta`（类型、名称、代次和资源版本）、`spec` 与 `status`。[资源定义](../crates/rt-control/src/crd.rs) 将章程、节点、提案、RFC、任务、交付物和带时间戳的事件汇入 `RunSnapshot`。

- `room.rs` 和 `seats.rs` 优先解析显式节点，包括 `claude-skeptic` 等角色别名。否则服务使用房间中未暂停、未排除且有适配器的成员。不足两席时默认使用 Claude（`claude-opus-5-6`）和 Codex（`gpt-6.3-astra`）。模型字段为空时也使用这些默认值。同一入口的不同角色保留真实公司归属。每次调用使用独立会话、房间权限及项目目录，没有项目时使用当前目录。
- `controllers.rs` 给就绪节点分配租约，执行独立提案和匿名互评。综合席位裁决分歧并生成契约。`parse.rs` 检查两到三个任务的依赖，拒绝缺失引用和环路。
- `work.rs` 并行调度独立任务。下游执行者可咨询上游作者。有健康的其他公司节点时等待其复核。其他公司都永久失效时，改用同公司其他席位，仅剩一席时另开会话自审。第二次仍有异议时记录 `ReviewLimit`，成果继续进入汇总，但不计为通过复核。普通调用失败会释放租约，并把节点标为 `Degraded`。额度不足时标为 `CoolingDown`，该席位仍算作一家公司，不会因此退为同公司互评，见[等待额度](#等待额度)。最终文档按章节保留来源。
- `store.rs` 在每次通知前原子替换数据目录中的 `control-runs/<room>/<runId>.json`。文件锁保证跨进程每个房间只运行一轮，不同房间可并行。`main` 还读取旧版 `control-runs/<runId>.json`。进程中断且没有持锁者时，运行显示为失败。

- `launch.rs` 在后台运行引擎。`waiting.rs` 判断是否需要等待，`resume.rs` 继续、结束等待中的运行，或更换其席位。
- `project.rs` 用最多 20 毫秒扫描项目，生成 `ProjectBrief`，也负责把完成的运行复制到新项目。项目分析始终只读。
- `stages.rs` 用全新的只读会话回答针对某个阶段的问题。`revision.rs` 重置该阶段和依赖它的部分，再启动一次带有 `parentRunId` 和 `revisedTarget` 的新运行。

#### 修改运行的席位

`control.revise_stage` 依次尝试以下规则，采用第一条能得到席位的：

1. 请求中的 `nodes`。
2. 房间中启用的席位，至少两个。
3. 原运行的节点，不含之后被停用或移除的入口。
4. 所有已连接且能参与收敛的入口。只有一个时，由它担任 `architect` 和 `skeptic`。

都没有时报错「没有已连接的模型」。

### rt-server

| 文件 | 内容 |
|---|---|
| `service.rs` | `AppService`：共享状态、命令分派、快照、事件广播 |
| `rpc.rs` | RPC 方法表 |
| `http_rpc.rs` | HTTP、SSE、静态文件、后台租约和退出信号 |
| `discussion.rs` | 发言、调用被选中的成员、应用成员的动作 |
| `studies.rs` | 发起研究、保存进度和停止调用 |
| `drafting.rs`、`draft.rs`、`plans.rs` | 起草、修改、审批和合入计划 |
| `quota/` | `policy.rs` 决定何时继续，`pause.rs` 保存等待中的工作，`waker.rs` 和 `resume.rs` 负责续跑，`rpc.rs` 处理命令 |
| `plan_recovery.rs` | 重试或放弃受阻任务，重写失败的计划 |
| `execution.rs`、`worktree.rs` | 启动和继续已批准的计划，重建丢失的 worktree |
| `repairs.rs`、`task_loop.rs`、`attempt.rs` | 任务顺序、单个任务的返工循环，以及每一稿的席位 |
| `automation.rs`、`draft_review.rs` | 自动模式状态、带重试的模型调用、草案的独立审稿 |
| `mcp_stdio.rs`、`tools.rs` | MCP 的收发与 11 个工具 |
| `config.rs` | 检测并写入外部客户端的 MCP 配置 |

### rt-cli

`main.rs` 解析 `roundtable` 命令，`demo.rs` 执行 `converge` 或别名 `demo`。网页模式启动完整的 `rt-server` 应用。

## 模型连接

从 Finder 或资源管理器启动应用时，`PATH` 可能比终端里的短。`rt-infra/src/platform.rs` 的 `resolve_executable` 优先使用指定的绝对路径，也会展开 `~/`。指定文件不存在时直接报告未安装。没有指定路径时，先查找 `PATH` 中的绝对路径，再检查 Unix 的 `/opt/homebrew/bin`、`/usr/local/bin`，最后检查 `~/.local/bin`、`~/.cargo/bin`、`~/.npm-global/bin`。Windows 还检查 `~/AppData/Roaming/npm`。

`rt-providers/src/config.rs` 按入口 ID 将配置保存在 `<data_dir>/providers.local.json`。更新时加文件锁并原子替换文件，Unix 权限为 `0600`。密钥以明文保存在磁盘上。引擎清理子进程环境后，只注入为当前 CLI 配置的密钥（`ANTHROPIC_API_KEY`、`OPENAI_API_KEY` 或 `GEMINI_API_KEY`）。本地 HTTP 使用 Bearer 认证，请求中的端口优先于 `baseUrl` 中的端口。

- `providers.status` 并发探测已启用的入口，每个入口限时 4 秒。检查 CLI 版本，同时通过 `claude auth status`、`codex login status` 或 `agy models` 判断登录状态。本地 HTTP 请求 `GET <baseUrl>/models`，限时 2.5 秒。ChatGPT 单独检查 OAuth 会话。
- `providers.configure` 保存局部更新并重新探测该入口。自动组队和收敛会跳过已停用的入口。未另行指定时，Claude 默认用 `claude-opus-5-6`，Codex 默认用 `gpt-6.3-astra`。
- `providers.test` 用简短请求测试连接，限时 25 秒。CLI 测试在临时目录使用独立的只读会话。详见 [RPC 字段](protocol-and-mcp.zh.md#入口诊断)。

### 自定义适配器

`ProviderRegistry::get` 和 `iter` 读取当前数据目录。通过 `providers.configure` 或 `providers.remove` 增删改入口后，下一次查询即可生效，包括自动组队和 `my-agent:skeptic` 这样的收敛节点。引擎将 `company` 映射到已知厂商或 `CompanyId::Other`。复核时，同一厂商分组的席位视为同一家公司。

- HTTP 适配器在服务地址后拼接 `GET /models` 和 `POST /chat/completions`，可接入 OpenRouter、DeepSeek 和 vLLM。模型目录合并远程 ID 与 `customModels` 并去重。列表请求返回 404 时，如果配置了密钥和手动模型或默认模型，可以直接用该模型测试。401 或 403 表示需要认证，网络故障仍显示为 `unreachable`。
- CLI 适配器直接启动 OpenCode、Aider 或其他程序。引擎逐项替换 `{model}`。模型为空时，移除独立的 `{model}` 及其前面的 `-m` 或 `--model`。`stdin` 模式将提示词写入标准输入，`arg` 模式替换 `{prompt}` 或将提示词作为单个参数追加。清理环境变量后，只通过指定的 `apiKeyEnv` 传递密钥。自定义程序自行限制文件访问权限。

## 存储

数据目录默认为 `~/.orca-roundtable`，由 `--data-dir` 或 `ROUNDTABLE_DATA_DIR` 改变。Unix 上新建时权限为 0700。

```
~/.orca-roundtable/
  rooms.db              消息、任务和公开报告
  scheduler.db          键值存储
  checkpoints/          中断工作的私有断点
  oauth/session.json    ChatGPT 授权，由 1.x 的登录脚本写入
  scratch/              没有项目的房间用它作为工作目录
  plan-<房间>.lock      由正在起草或执行计划的进程持有
  study-<房间>.lock     由正在研究的进程持有
```

两个数据库都使用 WAL 模式，等待锁的上限为 5 秒。

### rooms.db

| 表 | 内容 |
|---|---|
| `events` | 房间时间线，`seq` 递增，用作读取游标 |
| `tasks` | 任务看板，状态为 `open`、`working`、`review`、`done` |
| `reports` | 已公开的研究阶段，主键为 `(round, phase)`，发布后不再改变 |
| `research_links` | 续研的来源轮次、阶段和类型 |

一次发布在同一个事务中写入报告、来源和时间线摘要。读取快照时最多返回 30 条事件和 50 项任务。

### scheduler.db

只有一张表 `kv(k, v)`，值为 JSON。

| 键 | 内容 |
|---|---|
| `rust/lease` | 后台租约：`owner` 和 `expires_ms` |
| `rust/members/<房间>` | 成员列表 |
| `rust/notes/<房间>/<成员>` | 成员笔记，最多 480 字 |
| `rust/permission/<房间>` | 项目权限，后台启动时全部删除，即恢复只读 |
| `rust/study/<房间>` | 最近一轮研究的状态 |
| `rust/plan/<房间>` | 最近一版计划 |
| `rust/plan-lease/<房间>` | 计划租约的代次 |
| `rust/automation/<房间>` | 该房间是否开启自动模式 |
| `rust/automation/allow_auto_approve` | 是否允许自动批准草案，对所有房间生效 |
| `rust/quota/<供应商>/<额度池>` | 账号的冷却状态和进行中的试探 |
| `rust/quota/auto_resume` | 等待中的工作能否自动继续，对所有房间生效，默认 true |
| `rust/wait/<房间>/<类型>` | 等待额度的工作。类型为 `draft`、`plan`、`study` 或 `converge` |
| `rust/workflows/<房间>` | 自定义工作流 |
| `project/<房间>` | 项目路径 |
| `recent-projects` | 最近打开的 8 个目录 |

`rust/` 前缀的键只有 2.0 使用。`project/`、`recent-projects` 和 `rooms.db` 的四张表与 1.x 共用，修改它们的结构会影响 1.x。

项目房间的标识是 `proj_` 加上规范路径的 SHA-256 前 24 位。房间名和成员名为 1 到 48 个字符，只能包含字母、数字（含中文）、`_` 和 `-`。

## 并发与锁

`AppService` 是 `Arc` 包装的共享状态，可以随意克隆到任务中。

| 机制 | 作用 |
|---|---|
| `room_lock(room)` | 同一房间的常规写入和工作流修改串行执行。`mutations` 只保存各房间锁的弱引用 |
| `installs` | `mcp.install` 单独串行执行 |
| `studies`、`plans` | 每个房间正在进行的研究和计划，保存控制通道和取消令牌。房间忙时，成员命令和新的研究、计划会被拒绝 |
| `events`（容量 256 的广播） | 通知 SSE 和桌面版房间有变化 |

几条规则：

- **无需等待房间锁**。读取快照、列出工作流和 MCP 目标、切换房间、停止计划及取消、跳过或重试研究席位都可以直接执行。打开目录和并发探测供应商在获取房间锁之前完成。
- **慢调用不持锁**。讨论和研究在后台任务中调用模型。起草计划时，`DraftReservation` 先占住房间并写入 `planning` 状态，然后释放房间锁，拿到草案后再取锁写入。期间其他房间不受影响，同一房间可以停止起草。
- **起草结果只写入自己的占位**。`requestId` 不一致，说明起草已被停止或替换，结果会丢弃。起草任务被丢弃时，`Drop` 会把状态改为 `cancelled`，或恢复修改前的草案。
- **Git 命令按仓库串行**。同一规范路径的 `GitRepo` 共用一把锁。单条命令时限 90 秒。
- **跨进程的状态转换用 `Immediate` 事务**。租约、任务转换、取消研究和停止计划都在同一事务中检查并写入，因为 `roundtable mcp` 与后台可能同时打开数据库。

### 后台租约

HTTP 后台每 2 秒续约一次，有效期 6 秒，用来保证同一数据目录只有一个后台，否则启动时报「后台已运行」。收到 `SIGTERM` 或 Ctrl+C 时立即释放，可以马上重新启动。被 `SIGKILL` 强制结束时来不及释放，需要等租约过期。

### 计划租约

起草、执行或合入前，进程先锁住 `plan-<房间>.lock`，并把 `rust/plan-lease/<房间>` 中的代次加一。进程退出时，操作系统会释放这把锁。保存时代次已变则报错「计划执行权已变更」，旧进程因此不会覆盖新进程的结果。

### 重启之后

研究、收敛和计划只在发起它的进程中运行，重启后不会自行继续，[等待额度](#等待额度)的除外。

研究每收到一份答卷就保存断点。进程意外退出后，用户重试或跳过任一席位，研究就从断点继续，只调用缺少答卷的席位。不再需要时用 `research.cancel` 清理，状态改为 `cancelled`。意外中断的收敛仍显示为失败。

计划标为 `running` 或 `planning` 却没有进程持有租约时，下次读取快照会改为 `stopped`，中断的修订则恢复原草案。停止的计划只要分支仍是 `building` 就能继续：用相同的版本和哈希发送 `approve`，有受阻任务时发送 `decide_blocked_task`。已集成的提交会保留，没做完的一稿重新开始，不占用返工次数。如果这一稿已经通过检查，只重做复核。

## 计划的执行过程

`AppService::start_plan` 先核对 `spec_hash` 和当前提交，再预估消耗，然后在后台执行 `build`：

1. 在系统临时目录创建 worktree 和分支 `roundtable/<uuid>`。
2. 在未改动的代码上运行项目测试。失败时不调用模型，计划直接停下，除非 `spec.repairBaseline` 为 true 或目标中含 `[修复已有测试]`。此时任务之间只允许保留首次运行中已有的失败，交付前须全部通过。
3. 按拓扑顺序逐个执行任务，`task_loop.rs` 为每一稿调用 `rt_plan::runner::run_attempt`：
   1. 在改动前的副本中运行 `checks`，`new` 应失败，`keep` 应通过。
   2. 导出只含 `inputs` 和 `files` 的副本，让执行者修改。返工从上一稿开始，并附上未通过的原因。
   3. 核对改动，超出 `files` 即失败。随后固定这些文件的内容。
   4. 在含全部已跟踪文件的副本中放入改动，运行 `checks` 和项目测试，通过后把固定的内容存为断点。
   5. 复核者检查固定的内容。`[OK]` 为通过，`[OK_WITH_NOTES]` 为通过并把建议记入 `notes`，`[DISPUTE]` 为本稿未通过。
   6. 把固定的内容写回 worktree 并提交。
4. 全部完成后删除 worktree，保留分支，状态改为 `done`。

### 返工

| 失败类型 | 处理 |
|---|---|
| `implementation`、`check`、`test`、`review` | 带着日志在原任务内返工，直到上限 |
| `temporary` | 最多再调用两次，仍失败则计划停下。不计入返工 |
| `format`（复核没有给出结论） | 最多再问复核者两次，仍没有则计划停下 |
| 能识别出限额的 `quota` | [等待额度](#等待额度)，不计入返工 |
| `defect`、`environment`、`login`、`safety`，以及其他 `quota` 错误 | 计划停下，等待用户 |

- 每项任务在手动模式下返工 1 次，自动模式下 3 次，整个计划最多 8 次。用户在界面中重试后，两个计数都重新开始。
- 连续三稿的错误相同或内容相同，视为没有进展，提前结束返工。
- 某项任务用完返工次数后，引擎继续执行不依赖它的任务，依赖它的标为 `waiting_dependency`。最后计划变为 `blocked`。
- 日志保留末尾 8 KiB，保存或发给模型前先去掉已配置的密钥。

计划为 `blocked` 或 `stopped` 时保留 worktree。

草案的限制：1 到 24 个任务，每个任务最多 8 个检查，单个脚本不超过 4000 字符。起草提示词要求每项任务最多写 4 个检查。路径不能指向 `.git`、`.env*` 或 `.roundtable-checks`，也不能经过符号链接。起草时，读写冲突的任务会自动补上依赖；批准时再次校验，有冲突即拒绝。

执行者只能是 `codex`、`claude` 或 `agy`（见 `scheduler.rs` 的 `assign`）。复核者不能是执行者本人，不同公司的成员优先。如果其他公司的成员只是在冷却，计划会等它恢复，不改用与执行者同公司的成员。房间里没有第二名合适的成员时直接报错，不会进入等待。

## 自动模式

由两项设置控制，默认都关闭。`enabled` 属于房间。`allowAutoApprove` 对所有房间生效，在设置中开启时需要确认。命令还须带上 `auto: true`，两套界面在开关打开时会带上，MCP 从不带。

开启自动模式后：

- 收敛运行只读，每项任务最多四稿，原为两稿。
- 草案未通过校验时退回作者，最多两次。手动模式同样如此。
- 由第二个模型审阅草案。它必须与作者的模型不同，优先选其他公司。`opus` 这类别名或空模型无法证明独立，不符合条件。每次 `[DISPUTE]` 都把草案退回，最多两次。
- 之后计划停在 `draft` 等用户批准，除非开启了 `allowAutoApprove`。

以下条件全部满足时，引擎才会自行批准草案：

- 两项设置仍然开启，草案仍是引擎刚写出的那一版。
- 审稿结论为 `OK` 或 `OK_WITH_NOTES`，且其 `specHash` 与草案一致。
- 作者和审稿者仍在启用，模型没有变化。
- `files` 和 `inputs` 中没有疑似 CI、发布或部署配置的路径（见 `draft_review.rs` 的 `sensitive`）。
- 来源收敛运行已完成，每项任务的最后一次复核都是 `OK`。
- 项目仍在起草时的分支和提交上，工作区没有未提交的修改。

关闭自动模式后，当前这一稿会做完，然后计划变为 `stopped`。用户在手动模式下批准的计划不受影响。合入始终由用户操作。

## 等待额度

额度不足不算失败。引擎保存工作、释放租约，之后再继续，等待期间不持有任何租约或锁。起草、计划、收敛和研究都支持。普通讨论和 `control.explain` 不等待，只报告大约何时恢复，由用户重新提问。

| 中断的步骤 | 保留的内容 | 之后 |
|---|---|---|
| 起草 | 提示词（含历次草案和意见）和各项计数 | 由原作者继续，期间仍显示旧计划 |
| 审稿（自动模式） | 已通过校验的草案 | 只重做审稿。用户也可以不等，直接批准草案 |
| 实现 | `files` 以内的修改。只要有越界修改，就全部丢弃 | 由原成员在新会话中继续，并提示先核对文件 |
| 任务复核 | 固定的内容，已通过 `checks` 和测试 | 校验摘要，并确认 `files` 和 `inputs` 自断点以来没有变化，再重跑检查，用新会话复核。不再调用执行者 |
| 收敛 | 已完成的提案、互评、契约、任务稿和交付 | 同一 `runId` 从原阶段继续，只重做没有完成的步骤 |
| 研究 | 当前阶段已交的答卷和已公开的阶段 | 只为缺少答卷的席位新开会话 |

计划的规则：

- 固定稿对不上时丢弃并重新实现，原因写入计划的记录。
- 稿次退回一稿，任务标为 `interrupted`，不占用返工次数。`error` 保留上次真实的未通过原因。
- 先执行不依赖等待项的任务。未开始且没有 `owner` 的任务可以交给其他可用成员，已开始或指定了 `owner` 的任务等待原成员。
- 计划保存为 `stopped`。如果另有任务需要用户决定则为 `blocked`，等待同时有效。

收敛的规则：

- 剩余可用席位仍来自至少两家公司时继续，缺席的席位记入 `SeatAbsent` 事件和 `delivery.status.absentSeats`。它未完成的提案由他人代写会混淆身份，因此直接略过。
- 不足两家时，先收完正在运行的调用，再进入等待。不跳过互评，也不由同公司的席位互评。等待的是能带来第二家公司的最早恢复的席位。修订某份提案时，等待该提案的作者。
- 运行在 `RunSnapshot.waiting` 中说明等待原因，`running` 为 false，阶段不变，事件记录 `QuotaWaiting` 和 `Resumed`。
- 取消运行、发起新运行或修订都会结束等待并删除断点。

研究的规则：

- 一个席位额度不足时，其他席位照常作答，全部保存后才开始等待。研究不会自行减少席位。
- 未公开的答卷只存在断点中。快照只有席位状态和份数，答卷也不会进入其他席位的提示词。
- 用户可以跳过等待中的席位。该阶段因此凑齐时，研究立即推进。跳过只对当前阶段有效，报告标为不完整。
- 公开报告按 `(round, phase)` 去重，在公开后、推进前崩溃也不会重复。
- 取消研究会立即停止正在运行的调用，并删除断点和等待记录。

### 断点文件

断点位于 `checkpoints/<类型>/<房间>/<目标>/`，目录权限 0700，文件权限 0600，单个断点不超过 64 MiB。

| 类型 | 目标 | 文件 |
|---|---|---|
| `plan` | 计划版本 | `plan.json` 和各任务的目录 |
| `draft` | 计划版本 | `draft.json` |
| `converge` | `runId` | `run.json`：自动模式、权限、项目、成员席位和修订要求。其余内容在运行文件中 |
| `study` | `round` | `study.json`：问题、材料、席位、已公开阶段的名称、当前答卷、失败和等待的席位 |

### 更换成员

`quota.replace` 由引擎检查独立性：

- 计划和草案的作者不能复核自己的工作。
- 收敛的新席位不能已在本次运行中，换人后至少仍有两家公司。原席位已交付的内容仍归原席位。没有成员的房间可以填写供应商，例如 `agy` 或 `claude-skeptic`。
- 研究的新席位不能参与过本轮，不能与其他席位使用相同的模型，也不能使两家公司减为一家。新席位使用自己的名称和新的代号，不沿用原席位的。汇总阶段不是盲审，可以交给已参与的成员。

### 何时继续

| 情况 | 处理 |
|---|---|
| 6 小时内重置 | 重置后 60 到 90 秒自动继续 |
| 重置时间更晚，或关闭了自动继续 | 由用户点击 |
| 重置时间未知 | 15、30、60 分钟后各试一次 |
| 连续三次等待后都没有得到任何模型的回答 | 变为 `needs_user` |
| 余额不足 | 立即变为 `needs_user` |

持有后台租约的进程运行唤醒器，每 15 秒按墙上时间检查一次，电脑睡眠期间到期的也能发现。认领写在数据库中，唤醒器和用户点击同时发生时也只启动一次。

继续之前，引擎确认以下各项都没有变化。否则等待变为 `needs_user` 并写明原因，断点保留。

- 等待记录和它指向的工作。计划还包括版本和 `specHash`
- 项目路径。计划和草案还包括所在分支和提交，以及交付分支的提交
- 相关成员及其模型
- 自动模式仍然开启（仅限以自动模式批准的计划）

续跑不扩大任何权限。计划仍在它的隔离副本中工作。收敛取断点与房间当前权限中较低的一个，研究始终只读。等待期间关闭自动模式的收敛，按手动模式的复核次数继续。

### 写入顺序

先写断点并同步到磁盘，再用一个事务保存计划和等待记录，最后释放租约。收敛的运行文件不在数据库中，因此在等待记录之后写入，仍在释放文件锁之前。中途崩溃最多留下一个无用的断点，七天后清理，不会出现没有断点的等待记录。

临时 worktree 丢失时，先清掉失效的登记，再从分支重建。其中未提交的文件只有与固定稿完全一致才会还原，否则计划停下，等待用户处理。

## 新增模型入口

每个入口实现 `crates/rt-providers/src/trait_def.rs` 中的 `ProviderAdapter`。

| 方法 | 要求 |
|---|---|
| `metadata` | 标识、显示名、默认角色与思考等级、能力画像 |
| `resolve_company` | 模型属于哪家公司，决定互审时的搭配。默认按 `company()` 判断，未知标识归入 `Other` |
| `discover` | 本机能否使用，只做轻量检测，不调用模型 |
| `list_models` | 可选模型，可以返回空列表 |
| `build_invocation` | 把请求转成程序名、参数和标准输入 |
| `invoke` | 执行并返回文本，须响应取消 |

`Request` 中需要正确处理的字段：

- `blind`：盲审调用。必须使用 `SessionMode::Ephemeral`，否则返回错误。
- `session`：`Ephemeral` 表示不留会话。`Persistent { session_id, resume }` 用于讨论，`resume` 为假时新建，为真时继续。
- `permission`：必须映射成该命令行自己的限制，不要只在提示词里说明。
- `effort`：为 `None` 时不要传参数，由模型决定。

现有命令行的权限映射：

| 权限 | Claude | Codex | agy |
|---|---|---|---|
| 只读 | `--permission-mode plan --tools Read,Glob,Grep` | `read-only` | `--mode plan`，拒绝命令和写文件 |
| 工作区读写 | `--permission-mode acceptEdits` | `workspace-write` | `--mode accept-edits` |
| 完全访问 | 与工作区读写相同 | `danger-full-access` | 另允许访问项目外的文件 |

### 命令行参数与流式解析

- Claude 使用 `-p --strict-mcp-config` 和 `--output-format text`，按会话选择 `--no-session-persistence`、`--session-id` 或 `--resume`。盲审只提取完整标记中的终稿。
- Codex 使用 `exec`、`--skip-git-repo-check` 和表示标准输入的 `-`，临时调用加 `--ephemeral`。新会话用 `-s` 指定沙箱，续接用 `resume <id> -c sandbox_mode=...`。持久会话加 `--json`，`parse_events` 逐行解析，从 `thread.started` 保存线程标识，取 `item.completed` 中最后一条 `agent_message`，遇到 `turn.failed` 或缺少终稿时报错。
- agy 使用 `--sandbox`、`--disable-slash-commands`、`--output-format text` 和 JSON 格式的 `--settings`，用 `-p` 传提示词。公共参数函数按需加 `--model`，用 `--effort` 或 Codex 的 `-c model_reasoning_effort=...` 指定思考等级。
- 本地 HTTP 的 `stream` 为 false。ChatGPT OAuth 读取 SSE 的 `data:` 行，拼接 `response.output_text.delta`，收到 `response.completed` 且正文非空才返回。仅收到 `[DONE]` 不算完成。

### 1. 编写适配器

新建 `crates/rt-providers/src/adapters/example_cli.rs`。下面的骨架可以直接编译，参数名换成实际命令行的参数：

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
            if let Some(limit) = limits::cli("example", &output, &request.prompt) {
                return Err(limit.into());
            }
            ensure!(output.status.success(), "example 调用失败 {}", output.status);
            let text = String::from_utf8(output.stdout)?;
            ensure!(!text.trim().is_empty(), "空回复");
            Ok(text.trim().into())
        })
    }
}
```

提示词通过标准输入传递，避免命令行长度限制和进程列表泄露。`process::run` 会调用 `platform::clean_env`，从子进程中去掉以下环境变量，使命令行只使用自己的登录状态：

- 以 `_API_KEY` 或 `_TOKEN` 结尾的变量；
- 以 `ANTHROPIC_`、`OPENAI_`、`GEMINI_`、`CLAUDECODE` 或 `GIT_` 开头的变量；
- `GOOGLE_APPLICATION_CREDENTIALS`。

新入口使用其他名称的密钥时，在这里补充。

读取答案前先检查限额：命令行用 `limits::cli`，HTTP 用 `limits::checked` 代替 `error_for_status`。现有规则认不出该供应商的提示时，补充 `quota/detect.rs` 及其测试。

| 结果 | 处理 |
|---|---|
| 120 秒以内的短时限流 | 在调用内等待，最多三次。持久会话不重复发送 |
| `QuotaExhausted` | 账号冷却到重置时间。时间未知时依次冷却 15、30、60 分钟 |
| `billing` 为真的 `QuotaExhausted` | 需要付费，没有重置时间 |

`ProviderRegistry::get` 为每个入口加上这层拦截。账号冷却期间，调用立即失败，不启动进程。到期后每次只放行一个调用试探，成功即结束冷却。设置中的连接测试不受冷却限制，保存新的 API Key 会清除冷却。快照根据这些记录得出成员的 `health` 和 `sleepUntil`，不改动保存的成员。

中断的工作如何处理，见[等待额度](#等待额度)。

### 2. 登记

1. 在 `adapters/mod.rs` 中加一行 `pub mod example_cli;`。
2. 在 `registry.rs` 的 `ProviderRegistry::at` 返回前登记：

   ```rust
   registry.register(Arc::new(crate::adapters::example_cli::ExampleCli));
   ```

3. `reply_parser.rs` 的 `sessions` 测试断言入口总数为 6，改为 7。

界面从 `providers.list` 读取入口。要在设置页显示新入口，还需在 `config::IDS` 中注册，并在 `diagnostics.rs` 中添加探测逻辑。

### 3. 按需扩展

| 需要的能力 | 修改位置 |
|---|---|
| 更准确的选人和预估 | `trait_def.rs` 的 `profile`，未知标识使用较低的默认值 |
| 归入某家公司 | `trait_def.rs` 的 `company`。选人和排期直接调用这个函数，只覆盖 `resolve_company` 不够 |
| 承担计划中的实现任务 | `rt-plan/src/scheduler.rs` 的 `assign` 中的执行者名单 |
| 在讨论中保留会话 | `rt-server/src/discussion.rs` 中的 `codex`、`claude` 判断 |

### 4. 测试

参数拼装是纯函数，直接断言，不启动真实命令行：

```rust
#[test]
fn blind_calls_never_reuse_a_session() {
    let mut request = Request { blind: true, ..Default::default() };
    assert!(ExampleCli.build_invocation(&request).unwrap().args.contains(&"--no-session".into()));
    request.session = SessionMode::Persistent { session_id: "abc".into(), resume: true };
    assert!(ExampleCli.build_invocation(&request).is_err());
}
```

涉及服务流程时，用模拟适配器代替真实模型。`crates/rt-server/src/tests.rs` 中的 `Simulated` 实现了 `ProviderAdapter`，通过 `AppService::with_registry` 注入，可以测试研究、起草和交付的完整过程。HTTP 类入口可以参考 `local_http.rs` 中的测试，在随机端口启动一个临时服务。

```sh
cargo test -p rt-providers
cargo test -p rt-server
```

## 环境变量

| 变量 | 读取方 | 作用 |
|---|---|---|
| `ROUNDTABLE_DATA_DIR` | 引擎、Orca 插件 | 数据目录 |
| `ROUNDTABLE_PORT` | macOS 应用、Windows 桌面版、Orca 插件 | 后台端口，默认 4317。命令行用 `--port` |
| `ROUNDTABLE_ENGINE_BIN` | macOS 应用 | 引擎程序的位置 |
| `ROUNDTABLE_CLI` | Orca 插件 | `roundtable` 命令的位置 |
| `CODEX_HOME` | 引擎 | 读取 Codex 模型缓存的目录，默认 `~/.codex` |
| `ORCA_CLI_COMMAND` | 引擎、Orca 插件 | Orca 命令行 |
