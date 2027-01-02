# Guide for coding agents

中文文档: [AGENTS.zh.md](AGENTS.zh.md)

These instructions apply to every coding agent working in this repository. Communicate with the user in Chinese.

Read [ARCHITECTURE.md](ARCHITECTURE.md) first. Then read the guides relevant to the change, covering the [engine](docs/backend-and-providers.md), [protocol and MCP](docs/protocol-and-mcp.md), [UI and hosts](docs/frontend-and-hosts.md) or [testing and releases](docs/testing-and-release.md).

## Two versions

Confirm which version the task targets before editing. Add features to 2.0. Limit 1.x changes to fixes.

| Location | Version | Contents |
|---|---|---|
| `crates/` | 2.0 | Rust engine and all business rules |
| `hosts/macos/` | 2.0 | Native Swift app |
| `ui/` | 2.0 | React UI for the web, Windows and Orca |
| `hosts/desktop/` | 2.0 | Windows desktop app |
| `hosts/orca/` | 2.0 | Orca plugin |
| `docs/` | 2.0 | Developer guides |
| `src/`, `background.mjs`, `mcp.mjs`, `configure.mjs`, `orca-plugin.json`, `main.roundtable`, `listing/` | 1.x | Node.js plugin |
| `tests/` | 1.x | Tests for 1.x. Each 2.0 component keeps its own tests |
| `scripts/` | Mixed | `package-macos-app.sh` belongs to 2.0. The remaining `.mjs` scripts belong to 1.x |
| `templates/` | Shared | 13 team presets used by the engine, web UI and 1.x |

Both versions use `~/.orca-roundtable`. Changes to tables in `rooms.db` or to the `project/` and `recent-projects` keys affect both versions.

## Coding rules

- Limit handwritten Rust, Swift and TypeScript files in 2.0 to 300 lines each. Split files by responsibility as they approach the limit.
- Separate computation from side effects. Write pure functions for staffing, scheduling, phase transitions, layout and parsing. Test them directly. Keep database access, subprocesses and networking in the outer layers.
- Keep business rules in `crates/`. Let the engine report eligibility and plan approval errors without duplicating those checks in the UI.
- Launch programs directly without a shell. Pass arguments as an array and prefer stdin for prompts. In the engine, use `rt_infra::process::run` to filter the environment and handle timeouts and cancellation.
- Never call a model while holding `mutations`. For slow operations, follow `drafting.rs` and reserve the room before releasing the lock.
- Never render raw HTML. Display user and model text as plain text or restricted Markdown.
- Use comments to explain reasons and constraints. Avoid repeating the code. Write UI text in Chinese.
- Avoid unrelated refactoring, unused abstractions and unnecessary dependencies.

## Product boundaries

- Only the user in the UI can perform final merges. Auto mode never changes this.
- By default, only the user in the UI approves plans and decides blocked tasks. The engine may approve a draft itself only after the user has turned on auto mode for the room and confirmed automatic approval in Settings. Both are off by default. The draft must also meet every condition in [Auto mode](docs/backend-and-providers.md#auto-mode). Otherwise it waits for the user. In its source convergence run, a review by the same seat or the same company never counts.
- Approval covers bounded repairs inside each task, one in manual mode and three in auto mode, with eight per plan. Repairs must not widen `files`, lower the acceptance criteria or change the approved checks.
- Members and MCP tools cannot turn on auto mode, inherit it, approve plans, decide blocked tasks, resume or reassign waiting work, or merge. Keep this true for new tools.
- Approval also covers continuing the same plan version after a quota interruption. If the project, plan, members or models changed, the plan waits for the user.
- Approval authorizes writes only to that plan's isolated copy. Project permissions stay unchanged.
- Reset project permissions to read-only at daemon startup. Full access requires separate confirmation.
- Use a fresh session for every blind review call. Exclude discussion history, notes and author identities. Keep unpublished drafts out of subsequent rounds.
- Merge only by local fast-forward. Never push as part of a merge.
- Automatic reasoning effort uses only low, medium and high. Users must select higher levels manually.
- Roundtable assigns work and honors explicit user selections. Users need only submit an idea. Avoid extra authorization panels and item-by-item confirmations.

## Keeping languages in sync

Maintain documentation in both languages. Each English primary file (`*.md`) has a Chinese counterpart (`*.zh.md`). Update both versions together, including links and heading anchors, when changing architecture, protocol or other documentation.

Rust, TypeScript and Swift each define the protocol by hand. When changing one implementation, check the other two against the [protocol sync checklist](docs/protocol-and-mcp.md#protocol-sync-checklist).

- Rust uses `crates/rt-protocol/src/` and `crates/rt-server/src/rpc.rs`.
- TypeScript uses `ui/src/protocol/`, `ui/src/state/room-views.ts` and `ui/src/state/plan-workload.ts`.
- Swift uses `hosts/macos/Sources/RoundtableMac/Models/` and `Engine/RpcMethods.swift`.

Most UI features need implementations in both `ui/` and `hosts/macos/`. Mention any single-client change in your report.

## Checks after editing

Run the checks for each affected directory and confirm they pass before reporting completion. State which checks you skipped.

| Changed files | Checks |
|---|---|
| `crates/` | `cargo test --workspace`, `cargo clippy --workspace -- -D warnings` |
| `crates/rt-protocol`, `crates/rt-server` | Build the web UI first, then also run `cargo test --manifest-path hosts/desktop/Cargo.toml` |
| `hosts/macos/` | `swift build --package-path hosts/macos`, `swift test --package-path hosts/macos`. Require zero warnings |
| `ui/` | `npm run typecheck:ui`, `npx tsc -p tsconfig.json`, `npm run build:ui` |
| `hosts/orca/`, `ui/src/features/labels.ts`, `ui/src/state/room-views.ts` or `ui/src/state/plan-workload.ts` | `npx tsc -p tsconfig.json`, `npm run build:ui`, `node hosts/orca/build.mjs` |
| `hosts/desktop/` | `npm run build:ui`, `cargo test --manifest-path hosts/desktop/Cargo.toml` |
| `src/`, `tests/`, `mcp.mjs`, `orca-plugin.json` | `node --test` |
| `templates/` | `cargo test -p rt-team`, `npm run typecheck:ui`, `node --test` |
| Markdown | Verify relative links and check for machine-specific paths |

`verify.yml` checks only 1.x and machine-specific paths. A passing run leaves 2.0 changes unverified.

Run and inspect UI changes. Compilers and unit tests miss layout, contrast and system control color issues. Use a temporary `ROUNDTABLE_DATA_DIR` and a different port. Never call `mcp.install` against a real home directory because it rewrites editor configuration. Use mock members for routine tests. Get user consent before calling live models.

Stop any daemon you started when finished. `roundtable serve` holds the port and data directory until it exits.

## Git and commits

- Commit, push, tag or publish only at the user's request. Use `app-v*` for apps and `vX.Y.Z` for the Orca Marketplace.
- Other agents may share the directory. Preserve their edits and stage only files for the current task.

### Keep local paths out of commits

Keep machine-specific absolute paths (including home directories), credentials, databases and private discussions out of tracked files. Use `~/`, `<repo>` or relative paths in documentation. Run this check before committing.

```sh
git grep -lIE '/(Users|home)/[A-Za-z0-9._-]{2,}|[A-Za-z]:[\\/]+Users[\\/]+[A-Za-z0-9._-]{2,}|/Cella[r]/'
```

No output means the check passed.

### Git filter for the 1.x manifest

`node configure.mjs` writes local absolute paths to the root `orca-plugin.json`. At staging time, a Git clean filter restores the portable launcher from `src/mcp-portable.json`. Configure the filter once per clone. All worktrees share it, and new clones do not inherit it.

Create `portable.cjs` in the common Git directory.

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

Enable the filter.

```sh
git config filter.roundtable-portable.clean \
  'node "$(git rev-parse --path-format=absolute --git-common-dir)/portable.cjs" %f'
git config filter.roundtable-portable.smudge cat
git config filter.roundtable-portable.required true
echo '/orca-plugin.json filter=roundtable-portable' >> "$COMMON/info/attributes"
```

Inspect the staged manifest with `git show :orca-plugin.json`. Its MCP command should be `node`. Skip filter setup if you have never run `configure.mjs`.

## Using Roundtable to develop Roundtable

Roundtable helps compare independent judgments. Implementation and review have high fixed costs.

- For design choices, risk assessments and pre-release reviews, use discussion or research with two or three seats from different companies.
- Generate plans only for cross-module changes that split into multiple tasks. Apply small, well-located fixes of a few dozen lines directly.
- Keep plans few and cohesive. Express machine-testable acceptance criteria as `checks`. Use `new` for new behavior and `keep` for regression protection. Test observable behavior and avoid checks tied to a particular implementation.
- Review against the task title and acceptance criteria only. Record newly discovered edge cases as follow-up tasks. After two rejections of the same task, stop and narrow its scope or revisit the design.
- Check each provider's remaining quota before starting. If quota cannot cover the work, wrap up and wait for a reset. Do not switch members to keep going.

## Changing 1.x

Run `git show b38a0c8:AGENTS.md` for the 1.x modules, runtime boundaries and verification procedures. Pay particular attention to these rules.

- The Marketplace build runs installed code. Repository edits have no immediate effect there. Configure a development build with `node configure.mjs`, then run `orca plugin dev load . --json`. Never enable both copies at once.
- Always stop the daemon with `bus.stop()` or `node background.mjs stop`. Killing the process directly triggers a restart.
- Handle platform differences through `src/platform.mjs`.
- Add tests to the relevant existing `tests/verify-*.mjs` script. Do not create a new verification file.
