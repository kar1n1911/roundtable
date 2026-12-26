# Roundtable 开发交接

当前基线为 Orca 插件 v1.7.0-beta.2，macOS 为主要平台，兼容 Linux 与 Windows。本目录是源码根目录。用中文与用户沟通。安装、角色和运行边界见 [README.md](README.md)，首版验收范围见 [RELEASE.md](RELEASE.md)。

## 先确认正在运行的版本

- 在 Orca 会话中运行 `"$ORCA_CLI_COMMAND" plugin list --json`，核对插件标识、版本、状态和来源。下文用 `orca` 代指本次会话的 CLI。
- 市场或 GitHub 安装版为 `kar1n1911.roundtable`。它使用安装目录中的代码，修改本仓库不会自动生效。已授权更新时用 `orca plugin update kar1n1911.roundtable --json`，核对返回的版本与提交。
- 开发版为 `local.roundtable`。从源码根目录运行 `node configure.mjs` 配置本机 Node、后台及 MCP 路径，再运行 `orca plugin types . --json` 生成类型。开发版用 `orca plugin dev load . --json` 加载。移动目录或更换 Node 后重新配置。公开版清单使用 `src/mcp-portable.json` 中的 `node -e` 启动器，按 `ORCA_USER_DATA_PATH`（缺省为各系统的 Orca 用户数据目录）下 `plugins/kar1n1911.roundtable/current` 找到已安装的 `mcp.mjs`。启动脚本不能含 `${`，Claude Code 会展开它。configure 把本机 Node 与后台路径写入被 Git 忽略的 `src/paths.local.json`，由 `src/paths.mjs` 读取，市场版没有这个文件。清单中的 MCP 入口仍由 configure 写成绝对路径，本机 clean 过滤器提交时换回可移植启动器。修改插件标识或启动器后运行 `node tests/verify-mcp.mjs`。
- 两个版本共用 `~/.orca-roundtable` 中的调度器、房间、研究记录和登录信息。避免同时启用两份插件。切换前检查所有房间的席位、研究、计划、队列及待审批编辑，确认没有在途工作后再停止旧后台。切换后核对插件状态、后台连接与只读权限。原先在线的后台应恢复在线，避免触发额外模型调用。

## 产品与运行边界

- 圆桌支持讨论、独立研究、交叉审查、计划生成、审批、并行实现、跨任务协调、复核和补丁交付。计划执行和最终合并由用户决定。
- 模型、角色和运行环境独立，允许一家供应商多个席位。`templates/` 有 13 个团队预设，含七人团队。自动思考只选低、中、高，Max 必须手动设置。界面的剩余次数指圆桌调度次数，失败应退回本轮发言次数。
- ChatGPT OAuth 独立于 Codex CLI。Claude 使用自定义系统提示词，研究稿只接收完整终稿标记内的正文。Gemini 使用 agy。支持本地 HTTP 和绑定的 Orca 会话，绑定会话不参与独立研究。
- 项目以目录区分，支持无项目模式。主页面可通过侧栏按钮、命令面板「圆桌：打开主页面」（`roundtable.openStudio`）、快捷键 `Mod+Alt+R`（macOS 为 `Cmd+Option+R`）或状态栏「圆桌」按钮打开；状态栏汇总显示待应用编辑、待批准计划与待复核任务数。聚焦本机项目时，首次在项目内创建 `.orca/roundtable.roundtable`，并通过 `.orca/.gitignore` 或本地 `info/exclude` 保持 `git status` 干净，经 `editor.open` 在当前项目中打开（依赖清单声明的 `workspace:write` 能力，更新后需在 Orca 中重新批准），打开时切换到该项目的房间，首次打开会把该目录登记为圆桌项目（默认只读、无成员）；没有聚焦的本机项目时回退打开圆桌数据目录下的 `studio/main.roundtable`。最近项目列表自动去掉已删除的目录。原生 CLI 在项目内使用原生文件工具，可自行处理 Word 等二进制文件。OAuth 和本地 HTTP 走插件文本接口。不要把所有入口统一改回临时空目录。
- agy 的非交互会话只给模型 `read_file` 和终端，没有目录列表和检索工具，任何需要确认的操作都会直接结束整轮回复。只读房间在 macOS 上允许沙箱内的终端命令，并用 `write_file(<项目>)` 拒绝规则禁止写入项目，沙箱同时禁止联网和写主目录，但命令可以读到项目外的文件，与 Codex 的只读沙箱相同。其他系统的 agy 沙箱未经验证，只允许 `read_file`。设置见 `src/runtime/cli-permissions.mjs`，升级 agy 后用真实调用复测。
- 只读、工作区读写、完全访问按房间同步至 CLI。完全访问手动确认，后台重启恢复只读。批准计划即授权写入该计划的隔离副本，不要求也不改变房间权限。任务复核不能继承完整工作区权限。
- 后台是否应当运行记录在 `service-wanted`：`bus.start()` 置为真，`bus.stop()` 与停止请求置为假。`src/orca/supervise.mjs` 只在应当运行而心跳停止超过 20 秒时重启。停止后台一律走 `bus.stop()`，直接结束进程会被重新拉起。
- 分工由圆桌决定，用户点名时照办。研究席位、综合人、预算和讨论回应者由 `src/team/staffing.mjs` 的纯函数选择，不为此额外调用模型。讨论按消息记录在 `turn/v1/<房间>`，每条消息的调用总数有上限，成员发言不引发新一轮。发言时附上最近一次计划的状态，已交付而未合入的改动附节选 diff（`src/plan/deliver.mjs` 的 `planContext`），因为成员在工作目录里只能看到旧代码。研究同样附上这份节选。交付未合入时生成的新计划仍从当前代码开始，页面会提示。自动组队（`team-auto`）只运行登录状态和额度查询命令。计划的预计时长和跨房间额度预留在 `src/plan/plans.mjs`。起草计划的单次调用时限为 10 分钟，「可能遗漏的测试」只作提示，不单独触发重写。执行者的隔离副本自动带上任务文件、只读输入和检查脚本静态导入的模块。合并结果与刚通过门禁的文件树相同时，集成阶段不重跑门禁，只补跑尚未在该树上运行的检查。
- MCP 的 `goal` 与主页面「开始」走同一条路：定位项目、组队、判断、发起研究或起草计划。代理只能提想法、转达用户对草案的修改（`plan_revise`）和读结果，不能批准计划、决定任务或合并，新增工具时保持这条边界。`wait_result` 对计划只返回 `planBrief` 中调用方能用的字段，不返回脚本和日志。Codex 的工具调用默认 60 秒超时，默认等待时间须低于它。
- 用户的路径是「想法 → 目标和计划 → 执行」。目标由草案提出，不要求用户先想清楚，原话存在 `plan.goal`，建议目标在 `plan.spec.plan.goal`。草案最多附一个问题（`spec.question`）。不要为此增加授权面板、模式或逐项确认。没有项目的房间只把明确的修改要求当作计划。
- 用户用文字修改草案走 `plan-generate` 的 `change` 字段：后台取当前草案与原目标（`plan.goal`）交给架构师，没提到的部分保持不变，旧后台由 `planChangeApi` 拦截。交付分支是否合入由 `deliver.mjs` 的 `deliveryState` 读取仓库得出，不写入计划记录；依次比较文件内容、祖先关系、作者时间（识别合入时修改过的提交）和历史中的文件内容（识别 squash 合入后又有改动的情况）。计划页的「合入当前分支」走 `plan-merge`：后台重新核对接收分支、基线、交付提交和工作区，只做本地快进，旧后台由 `planControlApi` 拦截。
- 续研仅继承同一房间中所选轮次的原题及指定阶段的公开稿件，创建新轮次并保留来源。旧附件和未公开稿件不自动传入。历史稿件和本轮材料共享 32、64 或 96 KiB 的 UTF-8 JSON 输入预算，节选不得改写原稿。

## 用圆桌开发圆桌（使用方式与成本）

圆桌的核心价值是多视角判断：让不同公司的模型独立研究、互相挑错，结论由用户决定。实现与复核是延伸，固定开销高。用它开发本项目时按下面的方式分配工作，不要把每个改动都走全套流程。

- 按问题类型选流程。方案选择、风险评估、发版前审查、找缺陷这类需要判断的问题，用讨论或独立研究，选 2 到 3 个不同公司的席位，预算从 32 KiB 起。改动跨多个模块、能拆成可并行的任务时，才生成计划并行实现。定位清楚、几十行以内的修复交给单个成员或直接修改，测试后提交，不生成计划。
- 计划要少而整。每个任务写清修改哪些文件、验收标准和可复现的样例。同一模块的小修合并成一个任务。设计尚未确定的任务（例如有竞态的状态机）先请架构师给出设计并确认，再交给工程师实现。
- 能用代码判断的验收标准写成任务的 `checks`，不要只写在 acceptance 里。新功能用 `new`（改动前必须失败），重构和防回退用 `keep`。检查行为和约定的接口，不检查写法。涉及并发、权限和数据的任务不能只靠检查，复核仍要找检查覆盖不到的问题。
- 复核只按任务标题和验收标准判断。门禁通过、标题中的条目都已做到、没有破坏既有行为，就应通过。复核中新发现、标题之外的边界情况记为后续任务，不作为驳回理由。同一任务被驳回两次就停止返工，缩小范围或回到设计，不要第三次原样重试。
- 按模型特点分配角色，不让一个最强模型包揽所有工作。架构和复核用推理强的模型，实现用擅长编码的模型，文档用轻量模型。分配时也要看各家命令行的工作方式：agy 一次实现调用会向模型发出数十次请求，耗时 10 到 20 多分钟，消耗随步数放大，适合文档、轻量改动和需要通读大量材料的研究；多步实现和有状态逻辑的改动交给 Codex，同等规模通常几分钟完成。思考等级默认用自动档，但自动档会在重试时升到高档，agy 席位应固定为中档。更换团队前先向用户说明分配方案。成员导入有历史的房间时会读入全部旧讨论，换人时尽量换到新房间或清理旧讨论。
- 验收不重复门禁已做的工作。门禁已在集成副本中运行 `node --test`。设计者验收只补门禁覆盖不到的部分：Docker 中的 Node 22.13、改动界面时的布局测试和 tsc，最后以 CI 为准。计划运行期间不要在本机并行跑全量测试，以免拖慢正在执行的计划。
- 按额度安排节奏，靠近额度时收尾，不要换来换去。启动每轮计划或新任务前，先核对各家的五小时和每周额度（agy 用 `agy usage`；Codex 在本项目中以 `--ephemeral` 调用，不留会话记录，需要时发一次极小的 `codex exec` 读取最新的 rate_limits，额度已耗尽时报错会给出恢复时间），并估算这一轮要消耗多少。某一家剩余不足以做完新任务（约低于四分之一）时，就不再给它开新任务，只把手上已开始的工作做完、审完、合入，然后等额度重置再继续。临时把任务换给另一家成员，只用于额度意外耗尽、手上工作做到一半的补救，不作为常规调度方式。插件的计划调度按同一规则执行：已批准的计划在第一个任务开始前，按整轮预估检查 25% 保留线；计划开始后，剩余任务视为手上工作，只在成员额度将低于 10% 时暂停，等额度重置后继续，避免计划停在半途。
- 启动每轮计划前记下这一轮预计消耗多少额度、能产出什么。每 3 轮，或连续两轮没有成果合入时，停下来对比消耗和产出。效率低时先调整用法，再向用户汇报，不要继续原样推进。

## 代码入口

| 位置 | 范围 | 主要文件 |
|---|---|---|
| 根目录 | 插件清单、本机后台、MCP 入口与主页面 | `orca-plugin.json`、`background.mjs`、`mcp.mjs`、`main.roundtable`、`configure.mjs` |
| `src/`（顶层） | 多个子系统共用的基础：总线、数据、路径、系统差异、身份与项目 | `src/bus.mjs`、`src/core.mjs`、`src/data-dir.mjs`、`src/paths.mjs`、`src/platform.mjs`、`src/identity.mjs`、`src/projects.mjs`、`src/project-read.mjs`、`src/mcp-portable.json` |
| `src/orca/` | Orca 宿主入口与界面：Worker、请求协议、观测侧栏、主页面、成员页、后台守护与公式渲染 | `src/orca/worker.mjs`、`src/orca/protocol.ts`、`src/orca/panel.tsx`、`src/orca/studio.ts`、`src/orca/studio-members.ts`、`src/orca/studio-open.mjs`、`src/orca/supervise.mjs`、`src/orca/vendor/temml.js` |
| `src/plan/` | 计划执行：计划、构建、调度、门禁、验收检查、交付、影响分析与协作 | `src/plan/plans.mjs`、`src/plan/build.mjs`、`src/plan/scheduler.mjs`、`src/plan/gates.mjs`、`src/plan/checks.mjs`、`src/plan/deliver.mjs`、`src/plan/impact.mjs`、`src/plan/collaboration.mjs` |
| `src/research/` | 研究、续研、工作流、材料、预算与 Word 解析 | `src/research/research.mjs`、`src/research/continuation.mjs`、`src/research/workflows.mjs`、`src/research/materials.mjs`、`src/research/research-budget.mjs`、`src/research/docx.mjs` |
| `src/team/` | 房间与成员：房间管理、成员、选人与分工、模型发现、MCP 团队工具、团队文件、预设、通知与角色 | `src/team/team.mjs`、`src/team/members.mjs`、`src/team/staffing.mjs`、`src/team/discover.mjs`、`src/team/team-tools.mjs`、`src/team/team-files.mjs`、`src/team/templates.mjs`、`src/team/notify.mjs`、`src/team/profiles.mjs` |
| `src/runtime/` | 模型调用：运行时、agy、OAuth 与登录、模型目录、Orca 会话、权限、思考等级、用量与额度 | `src/runtime/runtime.mjs`、`src/runtime/agy.mjs`、`src/runtime/oauth.mjs`、`src/runtime/signin.mjs`、`src/runtime/catalog.mjs`、`src/runtime/orca-chat.mjs`、`src/runtime/cli-permissions.mjs`、`src/runtime/permissions.mjs`、`src/runtime/effort.mjs`、`src/runtime/usage.mjs`、`src/runtime/quota.mjs` |
| `tests/` | 验证脚本、布局测试与跨平台测试辅助 | `tests/verify.test.mjs`、`tests/studio-layout.cjs`、`tests/fixtures.mjs` |

新模块放进对应子目录（`src/orca/`、`src/plan/`、`src/research/`、`src/team/`、`src/runtime/`），只有被多个子系统共用的基础模块放在 `src/` 顶层。移动模块时同步修正静态与动态 import、按 `import.meta.url` 解析的路径、`orca-plugin.json` 入口和测试中的 `src/` 路径。

## 验证

- v1.2.0 起兼容 Linux 与 Windows。PATH、可执行文件查找、Orca CLI、浏览器、文件对话框和根目录判断都经 `src/platform.mjs`，不要再直接写 `/opt/homebrew`、用 `:` 拼接 PATH、调用 `/usr/bin/open` 或 osascript。子进程一律用 execFile 并设置 `windowsHide`，不要用 shell 或 cmd.exe 传递模型文本。测试中的模拟 CLI 用 `tests/fixtures.mjs` 的 `fakeCli`，Windows 会生成 npm 风格的 `.cmd` 包装。
- v1.1.0 让市场版自带 MCP 团队工具，并把写死的英文用户名改为 `src/identity.mjs` 中的「用户」。1.1.0 至 1.5.0 会在首次打开 `rooms.db` 时迁移旧署名（`PRAGMA user_version=1`），之后的版本已删除这段迁移，代码中不要写入任何真实姓名。
- v1.0.1 修复了长报告滚动导致左栏底部露白、离线文字与启动按钮挤在一起的问题。保持报告区独立滚动。隐藏提示条时，报告区和输入区仍应留在各自的网格行。状态文字、启动和刷新按钮应为独立控件，窄窗口允许换行。
- 侧栏（`src/orca/panel.tsx`）只观测主页面当前房间，不提供操作。讨论、研究、任务、计划、成员和权限都在主页面，成员页在 `src/orca/studio-members.ts`。主页面切换房间时调用 `studio-focus`，侧栏据此跟随。团队模板存在插件共享存储的 `team-templates`，侧栏首次打开时迁移 1.3 之前的面板私有模板。主页面所有界面文字都用 textContent 写入。页面编号固定，导航按 `railOrder` 排列。计划页先放需要用户决定的内容（批准、待决定的任务、交付结果），其余收进「执行细节」。
- 主页面布局改动后，用可加载 Playwright 的 Node.js 环境和 Chrome 运行 `node tests/studio-layout.cjs`。覆盖 6 种宽度、在线与离线、提示条显示与隐藏，共 24 种组合，并检查编辑审批、任务操作、权限确认、计划流程和成员管理。CI 的 studio 任务在 Ubuntu 上运行同一测试。机器繁忙时用 `TIMEOUT=<毫秒>` 放宽等待。测试使用模拟宿主，实际安装版还需核对版本与页面。
- 跨平台改动运行 `node tests/verify-runtime.mjs`，并用 Docker 在 Linux 上跑全部脚本，例如 `docker run --init --rm -u node -v <干净副本>:/src:ro -w /src node:22.13.0-bookworm node --test`，每个脚本使用独立的 HOME。保留 `--init` 以回收后台退出后的孤儿进程，避免服务测试等待僵尸进程超时。Windows 和 Linux 依赖 GitHub Actions 的 `verify` 工作流，结果以 Actions 页面为准。macOS 不在 CI 中，发版前在本机的干净导出副本里分别用当前 Node 和最低版本运行：`node --test`、`npx -y node@22.13.0 --test`。
- `node --test` 与 `orca plugin test` 会通过 `tests/verify.test.mjs` 并行运行 `tests/` 目录下全部 `verify-*.mjs` 验证脚本（各自使用独立临时 `HOME`），计划执行门禁同样依赖它。
- 新增测试写进对应模块现有的 `tests/verify-*.mjs`（plan、scheduler、build、gates、quota、runtime、research、studio、members、service、mcp），不要新建验证文件。确需新模块时才新增 `tests/verify-<模块>.mjs`。
- 快速回归运行 `node tests/verify-mcp.mjs`、`node tests/verify-runtime.mjs`、`node tests/verify-service.mjs`、`orca plugin check . --json` 和 `orca plugin test . --json`。
- 研究相关改动运行 `node tests/verify-research.mjs`，覆盖续研、工作流、材料和恢复。
- 常规验证主要使用模拟成员。仅在获准消耗模型额度时运行 `node tests/verify-research.mjs --live`，它调用真实 Codex 和 Claude 两席。真实 agy 的只读房间已于 2026-12-26 在 macOS 上用 agy 1.6.4 实测，长回复仍待验证。

## 提交与发布

- 不提交凭据、数据库、私有讨论记录或本机绝对路径。配置后用 `git diff --cached` 和 `git show :orca-plugin.json` 核对暂存内容。本机 Git 过滤器不会随克隆传播。CI 的 studio 任务会检查已提交文件中的用户目录路径，但它在推送之后才运行，不能代替提交前核对。
- 发版时同步 `orca-plugin.json`、`mcp.mjs`、`README.md`、`AGENTS.md` 和 `listing/index.html` 的当前版本，保留历史版本说明。用干净的 Git 导出副本执行 `orca plugin validate . --json` 和回归，避免本机配置掩盖安装问题。
- 仅在用户授权范围内推送、创建公开 Release 或更新本机。仓库为 `kar1n1911/roundtable`，使用 MIT 许可证。Orca 市场通过 `orca-plugin` 主题及 `vX.Y.Z` 标签索引。测试版使用 `vX.Y.Z-beta.N` 标签并标为 Pre-release，不合并到 `main`。只要存在正式版标签，Orca 选择最新版本时会跳过带 `-` 的标签。区分 GitHub 已发布、市场已收录和本机已更新三种状态。
