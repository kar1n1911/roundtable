# Roundtable 2.0 release checklist

中文文档: [RELEASE.zh.md](RELEASE.zh.md)

Use this checklist for app and engine releases tagged `app-v*`. See [Testing and releases](docs/testing-and-release.md) for command details.

Get user authorization before publishing. Complete the checks before tagging and document any skipped items in the release notes.

The current test target is `2.0.0-alpha.5`. Its planned app tag is `app-v2.0.0-alpha.5`.

## 1. Code

- [ ] Update [all version fields](docs/testing-and-release.md#version-numbers) and refresh the lockfiles.
- [ ] Run `cargo test --workspace --locked` and confirm all tests pass.
- [ ] Run `cargo clippy --workspace -- -D warnings` with no warnings.
- [ ] Confirm `swift test --package-path hosts/macos` passes and the build produces no warnings.
- [ ] Confirm `npm run typecheck:ui`, `npx tsc -p tsconfig.json` and `npm run build:ui` pass.
- [ ] Confirm `cargo test --manifest-path hosts/desktop/Cargo.toml --locked` passes.
- [ ] Run `node --test` to check for regressions in the 1.x plugin.
- [ ] Check committed files for machine-specific paths, credentials and databases. Remove any you find.
- [ ] Confirm the `verify` workflow passed on the current commit.
- [ ] Trigger `release-desktop` manually and verify that both platforms build successfully.

## 2. Engine and CLI

Verify all nine crates with the locked workspace tests. Check that the 11 MCP tools include `converge`. In both clients, open New Idea, a project without runs and a project with runs. Select a saved run, follow a section back to its reviewed task, ask about that task and rerun it with a change.

Use a temporary data directory.

- [ ] Check that `roundtable status` reports `online: true` while the daemon runs and `false` after it exits.
- [ ] Restart immediately after Ctrl+C or `SIGTERM`. After `SIGKILL`, a restart attempt during the six-second lease window should report “后台已运行” (daemon already running).
- [ ] Verify that a second daemon cannot use the same data directory.
- [ ] Run `roundtable web --open` and try a goal, a stage question, a rerun and the seat settings in the browser.
- [ ] Restart the daemon and confirm project permissions reset to read-only.
- [ ] With permission to spend model quota, complete one research round and one single-task plan using models from two companies.

## 3. macOS app

Test the packaged `Roundtable.app`. Running the executable in the source tree skips bundle behavior.

- [ ] Confirm `codesign --verify --deep --strict dist/macos/Roundtable.app` passes.
- [ ] Drag the app from the DMG into Applications. Launch it from Finder and verify that it finds CLIs such as `claude` and `codex`.
- [ ] Check that the engine starts automatically and the app works even when another program occupies port 4317.
- [ ] Close the window, confirm the app stays in the menu bar and reopen it from the Dock.
- [ ] Quit the app and confirm that the engine it started exits too. Check that the app asks first when work is in progress.
- [ ] Check colors in the studio, drawer, code plan, archive, settings, popovers and system controls under each of the four styles.
- [ ] Test the menu bar popover, ⌘K command palette, folder and file drops, full access confirmation and system notifications.
- [ ] Document signing status, supported processors and macOS versions in the release notes.

## 4. Windows desktop app

- [ ] Install `Roundtable_x64-setup.exe` without administrator privileges. Install and uninstall the `.msi` package.
- [ ] Upgrade over the previous version and verify that existing data survives.
- [ ] Close the window and check that the app stays in the tray, the tray menu shows accurate status and Quit ends the process.
- [ ] Inspect the studio, code plan, archive and settings in all four styles.
- [ ] Connect an external client using `roundtable-desktop mcp`.

## 5. MCP and permissions

- [ ] Confirm `tools/list` returns 11 tools. None may approve plans, decide blocked tasks or merge branches.
- [ ] Pass a `permission` value that differs from the room setting. Expect an error and unchanged permissions.
- [ ] Check that the `roundtable` tool cannot impersonate 用户 (the user) or existing members, reclaim tasks or close them.
- [ ] In a temporary home directory, run one-click setup for Claude Code, Codex and Cursor. Confirm existing settings survive and repeated runs create no duplicates.
- [ ] Verify that execution requires user approval of the current plan version. Merges must fast-forward locally without pushing.

## 6. Orca plugin

- [ ] Confirm `node hosts/orca/build.mjs` and `orca plugin check dist/orca --json` pass.
- [ ] Load `dist/orca` in Orca. Verify automatic daemon startup and confirm the main page switches to the current project.
- [ ] For drafts that take over 120 seconds, check that the page still indicates drafting and refreshes automatically on completion.
- [ ] Verify that the 1.x Marketplace plugin still installs and runs. Keep the two versions from running at the same time.

## 7. Publication

- [ ] Push an `app-vX.Y.Z` tag. Append `-alpha.N`, `-beta.N` or `-rc.N` for previews. Reserve `vX.Y.Z` for the Orca Marketplace.
- [ ] Check the release for the DMG, macOS archive, `Roundtable_x64-setup.exe` and `Roundtable_x64.msi`. Mark preview builds as Pre-release.
- [ ] Download the published files, install them in a clean environment and launch each app once.
- [ ] List changes, known issues and unverified items in the release notes.

---

## 1.x history

The Node.js Orca plugin still uses `vX.Y.Z` tags. See [GitHub Releases](https://github.com/kar1n1911/roundtable/releases) for full release notes or run `git show v1.7.0-beta.2:RELEASE.md`.

| Version | Main changes |
|---|---|
| 1.7.0-beta.2 | Plan revisions in plain language and detection of merged deliveries |
| 1.7.0-beta.1 | Moved pending decisions to the top, added MCP `goal` and folded `run_team` into `research` |
| 1.6.0 | Automatic task assignment, optional plan acceptance checks and automatic daemon restart after crashes |
| 1.5.0 | Quota-aware plan scheduling and commits to a local branch on completion |
| 1.4.0 | Main page opens in the current project |
| 1.3.0 | Moved actions to the main page and made the sidebar read-only |
| 1.2.0 | Linux and Windows support |
| 1.1.0 | MCP support in the Marketplace build |
| 1.0.0 | First stable release with follow-up research, workflows, materials and checkpoint recovery |

For 1.x releases, synchronize versions in `orca-plugin.json`, `mcp.mjs` and [`listing/index.html`](listing/index.html). Run `orca plugin validate . --json` and `node --test` in a clean export. Keep 1.x beta releases out of `main`.
