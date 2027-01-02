# 编码代理工作指南

English: [AGENTS.md](AGENTS.md)

适用于在本仓库工作的所有编码代理。用中文与用户沟通。

开始前先读 [ARCHITECTURE.md](ARCHITECTURE.zh.md)，再按要改的部分读对应文档：[引擎](docs/backend-and-providers.zh.md)、[协议与 MCP](docs/protocol-and-mcp.zh.md)、[界面与宿主](docs/frontend-and-hosts.zh.md)、[测试与发布](docs/testing-and-release.zh.md)。

## 两个版本

仓库同时包含 2.0 和 1.x。新功能写在 2.0，1.x 只做修复。动手前先确认任务针对哪一个。

| 位置 | 版本 | 内容 |
|---|---|---|
| `crates/` | 2.0 | Rust 引擎，全部业务规则 |
| `hosts/macos/` | 2.0 | 原生 Swift 应用 |
| `ui/` | 2.0 | React 界面，用于网页、Windows 和 Orca |
| `hosts/desktop/` | 2.0 | Windows 桌面版 |
| `hosts/orca/` | 2.0 | Orca 插件 |
| `docs/` | 2.0 | 专项文档 |
| `src/`、`background.mjs`、`mcp.mjs`、`configure.mjs`、`orca-plugin.json`、`main.roundtable`、`listing/` | 1.x | Node.js 插件 |
| `tests/` | 1.x | 1.x 的测试。2.0 的测试在各自目录中 |
| `scripts/` | 混合 | `package-macos-app.sh` 属于 2.0，其余 `.mjs` 属于 1.x |
| `templates/` | 共用 | 13 个团队预设，引擎、网页和 1.x 都会读取 |

两个版本共用数据目录 `~/.orca-roundtable`。修改 `rooms.db` 的表，或 `project/`、`recent-projects` 键，会同时影响两边。

## 代码规则

- **单个源文件不超过 300 行**，适用于 2.0 的 Rust、Swift 和 TypeScript 手写文件。接近上限时按职责拆分。
- **计算与副作用分开**。选人、排期、阶段转换、布局和解析写成纯函数并直接测试。数据库、子进程和网络放在外层。
- **业务规则只写在 `crates/`**。界面不重复判断谁能参与、计划能否批准等规则，由引擎返回错误。
- **启动程序时不经过 shell**。参数用数组传递，提示词优先走标准输入。引擎中使用 `rt_infra::process::run`，它会清理环境变量并处理超时和取消。
- **持有 `mutations` 锁时不要调用模型**。慢操作参照 `drafting.rs`，先占位再释放锁。
- **不渲染未经处理的 HTML**。模型和用户的文字都按纯文本或受限的 Markdown 显示。
- 注释说明原因和约束，不复述代码。界面文字用中文。
- 不顺带重构无关代码，不添加用不到的抽象和依赖。

## 不能破坏的产品边界

- 最终合入只能由用户在界面中操作，自动模式也不例外。
- 计划的批准和受阻任务的决定默认由用户在界面中操作。只有用户为房间开启了自动模式，并在设置中确认了免人工批准，引擎才可以自行批准草案。两项默认都关闭。草案还须满足[自动模式](docs/backend-and-providers.zh.md#自动模式)列出的全部条件，否则等待用户。来源收敛运行中，同一席位或同一家公司的复核不算数。
- 批准包含任务内的有限返工：手动模式每项 1 次，自动模式每项 3 次，整个计划最多 8 次。返工不能扩大 `files`、降低验收标准或改动已批准的检查。
- 成员和 MCP 工具不能开启或继承自动模式，也不能批准计划、决定受阻任务、续跑或更换等待中的工作，或合并。新增工具时保持这条边界。
- 批准也覆盖同一计划版本因额度中断后的续跑。项目、计划、成员或模型有变化时，须重新交给用户。
- 批准计划只授权写入该计划的隔离副本，不改变项目权限。
- 后台启动时，项目权限恢复为只读。完全访问必须单独确认。
- 盲审调用使用全新会话，不带讨论、笔记和作者身份。未公开的稿件不进入下一轮。
- 合入只做本地快进，不推送。
- 自动思考等级只用低、中、高，更高档位由用户手动选择。
- 圆桌负责分工，用户点名时照办。用户只需要提出想法，不要增加额外的授权面板或逐项确认。

## 跨语言同步

文档采用双语维护，`*.md` 为英文主文档，`*.zh.md` 为对应中文版。更新架构、协议或其他文档时，同步修改两种语言的内容、链接和标题锚点。

协议在 Rust、TypeScript 和 Swift 中各有一份，没有代码生成。改动任何一处，都要按[同步清单](docs/protocol-and-mcp.zh.md#修改协议时的同步清单)检查其余两处：

- Rust：`crates/rt-protocol/src/`、`crates/rt-server/src/rpc.rs`
- TypeScript：`ui/src/protocol/`、`ui/src/state/room-views.ts`、`ui/src/state/plan-workload.ts`
- Swift：`hosts/macos/Sources/RoundtableMac/Models/`、`Engine/RpcMethods.swift`

同一项界面功能通常要在 `ui/` 和 `hosts/macos/` 中各做一次。只做一边时，在汇报中说明。

## 改动后的检查

按改动的目录运行，全部通过再汇报。没有运行的检查要说明。

| 改动 | 命令 |
|---|---|
| `crates/` | `cargo test --workspace`、`cargo clippy --workspace -- -D warnings` |
| `crates/rt-protocol`、`crates/rt-server` | 另加 `cargo test --manifest-path hosts/desktop/Cargo.toml`，需要先构建网页 |
| `hosts/macos/` | `swift build --package-path hosts/macos`、`swift test --package-path hosts/macos`，要求没有警告 |
| `ui/` | `npm run typecheck:ui`、`npx tsc -p tsconfig.json`、`npm run build:ui` |
| `hosts/orca/`，或 `ui/src/features/labels.ts`、`ui/src/state/room-views.ts`、`ui/src/state/plan-workload.ts` | `npx tsc -p tsconfig.json`、`npm run build:ui`、`node hosts/orca/build.mjs` |
| `hosts/desktop/` | `npm run build:ui`、`cargo test --manifest-path hosts/desktop/Cargo.toml` |
| `src/`、`tests/`、`mcp.mjs`、`orca-plugin.json` | `node --test` |
| `templates/` | `cargo test -p rt-team`、`npm run typecheck:ui`、`node --test` |
| Markdown | 相对链接有效，没有本机路径 |

`verify.yml` 只检查 1.x 和本机路径，CI 通过不代表 2.0 的改动没有问题。

界面改动必须实际运行并查看，编译和单元测试发现不了布局、对比度和系统控件颜色的问题。测试时使用临时的 `ROUNDTABLE_DATA_DIR` 和其他端口。不要对真实主目录调用 `mcp.install`，它会改写用户的编辑器配置。常规测试使用模拟成员，调用真实模型前先征得用户同意。

结束时停掉自己启动的后台。`roundtable serve` 会一直占用端口和数据目录。

## Git 与提交

- 只在用户要求时提交、推送、打标签或发布。`app-v*` 用于应用，`vX.Y.Z` 用于 Orca 市场，不要混用。
- 可能有其他代理在同一目录工作。不要还原或覆盖自己没有做的改动，提交时只加入本次任务的文件。

### 不提交本机路径

已跟踪的文件中不能出现用户主目录等本机绝对路径，也不能有凭据、数据库和私有讨论记录。文档中用 `~/`、`<仓库目录>` 或相对路径。提交前运行：

```sh
git grep -lIE '/(Users|home)/[A-Za-z0-9._-]{2,}|[A-Za-z]:[\\/]+Users[\\/]+[A-Za-z0-9._-]{2,}|/Cella[r]/'
```

没有输出表示通过。

### 1.x 清单的过滤器

`node configure.mjs` 会把本机的绝对路径写入根目录的 `orca-plugin.json`。Git 的 clean 过滤器在暂存时把它换回 `src/mcp-portable.json` 中的可移植启动器。过滤器不随克隆传播，每个克隆需要配置一次，所有 worktree 共用。

在公共 Git 目录中创建 `portable.cjs`：

```sh
COMMON="$(git rev-parse --path-format=absolute --git-common-dir)"
cat > "$COMMON/portable.cjs" <<'JS'
const fs = require('node:fs')
const path = require('node:path')
const manifest = JSON.parse(fs.readFileSync(0, 'utf8'))
const launcher = path.join(__dirname, '..', 'src', 'mcp-portable.json')
manifest.contributes.mcpServers = [JSON.parse(fs.readFileSync(launcher, 'utf8'))]
console.log(JSON.stringify(manifest, null, 2))
JS
```

再启用过滤器：

```sh
git config filter.roundtable-portable.clean \
  'node "$(git rev-parse --path-format=absolute --git-common-dir)/portable.cjs" %f'
git config filter.roundtable-portable.smudge cat
git config filter.roundtable-portable.required true
echo '/orca-plugin.json filter=roundtable-portable' >> "$COMMON/info/attributes"
```

用 `git show :orca-plugin.json` 核对暂存的内容，其中的 MCP 命令应为 `node`。没有运行过 `configure.mjs` 时不需要配置过滤器。

## 用圆桌开发圆桌

圆桌的价值在于多视角判断，实现和复核的固定开销较高。

- 方案选择、风险评估和发版前审查，用 2 到 3 个不同公司的席位讨论或研究。
- 能拆成多个任务的跨模块改动才生成计划。几十行以内、位置明确的修复直接修改。
- 计划要少而整。能用代码判断的验收标准写成 `checks`：新功能用 `new`，防回退用 `keep`。检查行为，不检查写法。
- 复核只按任务标题和验收标准判断。新发现的边界情况记为后续任务。同一任务被驳回两次就停下，缩小范围或回到设计。
- 开始前核对各家剩余额度。不足以完成时先收尾，等额度重置，不要靠更换成员继续。

## 修改 1.x

1.x 的模块、运行边界和验证方法见 `git show b38a0c8:AGENTS.md`。最容易出错的几点：

- 市场版使用安装目录中的代码，修改仓库不会自动生效。开发版用 `node configure.mjs` 配置后，再运行 `orca plugin dev load . --json`。不要同时启用两份插件。
- 停止后台一律走 `bus.stop()` 或 `node background.mjs stop`，直接结束进程会被重新拉起。
- 系统差异都经过 `src/platform.mjs`。
- 新测试写进对应的 `tests/verify-*.mjs`，不新建验证文件。
