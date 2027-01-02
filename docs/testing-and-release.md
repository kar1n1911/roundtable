# Testing and releases

中文文档: [testing-and-release.zh.md](testing-and-release.zh.md)

Use the [release checklist](../RELEASE.md) for each release.

- [Prerequisites](#prerequisites)
- [Tests](#tests)
- [Building the macOS app](#building-the-macos-app)
- [Windows installers](#windows-installers)
- [GitHub Actions](#github-actions)
- [Version numbers](#version-numbers)

## Prerequisites

| Tool | Use |
|---|---|
| Stable Rust, 2024 edition | Engine and Windows desktop app. The repository has no pinned toolchain. CI uses stable |
| Node.js 22.13 or later | Web build, Orca plugin and 1.x tests. Some engine tests also launch `node` |
| Git | Plan execution and related tests |
| Swift 6.0 or later | macOS app. Native Liquid Glass requires Swift 6.2 or later. Older compilers use fallback effects |

Run `npm ci` on first setup.

## Tests

Verify all nine crates with the locked workspace tests. Check that the 11 MCP tools include `converge`. In both clients, open New Idea, a project without runs and a project with runs. Select a saved run, follow a section back to its reviewed task, ask about that task and rerun it with a change.

| Command | Coverage |
|---|---|
| `cargo test --workspace` | Engine tests with mock members and temporary directories. No live model calls |
| `cargo clippy --workspace -- -D warnings` | Rust static analysis |
| `swift test --package-path hosts/macos` | macOS protocol, commands, state, waiting for quota, the split of work, long pages, Markdown, diffs and colors |
| `npm run typecheck:ui` | Web type checks |
| `npx tsc -p tsconfig.json` | Type checks for web `.ts` files and the Orca plugin |
| `npm run build:ui` | Web build |
| `cargo test --manifest-path hosts/desktop/Cargo.toml` | Windows desktop tests. Build the web UI first |
| `node hosts/orca/build.mjs` | Orca plugin build. Build the web UI first |
| `node --test ui/tests/*.test.mjs` | Web UI state and text tests, including waiting for quota, the split of work and long pages. Requires `npm ci` |
| `node --test` | All offline tests for the 1.x plugin |

These commands cannot verify the rendered UI. After a UI change, run the app and inspect all four styles with long documents, empty views and work in progress.

To inspect waiting work without using up an account, write records into a temporary data directory while no engine uses it. In `scheduler.db`, `rust/wait/<room>/<kind>` holds the waits and `rust/quota/<key>` the resting accounts. Waiting runs are in `control-runs/<room>/`. Set `resumeAtMs` well ahead, and point `HOME` at an empty directory so that nothing can call a live model. Check each kind of wait in the states `waiting` and `needs_user`.

`ui/tests/workload.test.mjs` and `WorkloadTests.swift` share their data and expected texts. Change both together. They cover old plans without `workload` or `work`, the order and visibility of the line, every combination of calls in an attempt, and both languages.

`ui/tests/progressive.test.mjs` and `ProgressiveTests.swift` cover [long pages](frontend-and-hosts.md#long-pages) with a plan of 23 tasks. The web fixture is `ui/tests/fixtures/large-plan.mjs`. The web tests render markup without a browser, so after a change to loading or jumping also check in a browser: loading while scrolling, the last node of the graph, the last file, the last section, several quick clicks and the keyboard. Keep the page in the foreground, because browsers pause `IntersectionObserver` in hidden tabs.

Before a release that changes how `agy` is called, check its sandbox with live calls in a temporary folder on macOS. Ask the user first, because these calls use quota. A read-only call must list and read files and hand in a final text. Writing with the file tool, and writing from a command inside or outside the folder, must all fail and leave the files unchanged. If any write succeeds, use `request-review` on macOS too.

When testing the real engine, use a temporary data directory and a different port to protect your data.

```sh
ROUNDTABLE_DATA_DIR="$(mktemp -d)" ROUNDTABLE_PORT=4399 \
  hosts/macos/.build/debug/RoundtableMac
```

`mcp.install` writes external tool configuration under the user's home directory regardless of `ROUNDTABLE_DATA_DIR`. Point `HOME` at a temporary directory too when testing this method.

### 1.x tests

`node --test` runs all `tests/verify-*.mjs` scripts in parallel, each with a separate home directory. The layout test, `node tests/studio-layout.cjs`, requires Playwright and Chrome.

## Building the macOS app

```sh
bash scripts/package-macos-app.sh
```

The script runs these steps in order.

1. Build `target/release/roundtable` and `RoundtableMac` with macOS 14 as the deployment target.
2. Assemble `Roundtable.app`. Put the engine at `Contents/MacOS/roundtable` and keep the GUI executable named `RoundtableMac` to avoid a name collision on the default case-insensitive macOS filesystem.
3. Sign and verify the bundle.
4. Create the DMG and compressed archive. Replace previous artifacts in `dist/macos` only after every step succeeds.

| Artifact under `dist/macos/` | Use |
|---|---|
| `Roundtable.app` | Local execution |
| `Roundtable-<version>-macos-<architecture>.dmg` | Distribution |
| `Roundtable-macos.app.tar.gz` | Distribution |

The build targets only the current machine's architecture.

### Signing and notarization

Set `CODESIGN_IDENTITY` to select a signing identity. The default, `-`, produces an ad hoc signature. Gatekeeper blocks ad hoc signed apps downloaded from the internet.

The script omits the hardened runtime, timestamps and notarization submission. Setting `CODESIGN_IDENTITY` alone is insufficient for notarization. To notarize a build, sign it again and rebuild the DMG after running the script. The following standard Apple procedure remains untested in this repository.

```sh
APP=dist/macos/Roundtable.app
DMG=dist/macos/Roundtable-notarized.dmg

for file in "$APP/Contents/MacOS/roundtable" "$APP/Contents/MacOS/RoundtableMac" "$APP"; do
  codesign --force --options runtime --timestamp --sign "$CODESIGN_IDENTITY" "$file"
done
codesign --verify --deep --strict "$APP"

STAGE="$(mktemp -d)"
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname Roundtable -srcfolder "$STAGE" -ov -format UDZO "$DMG"
codesign --timestamp --sign "$CODESIGN_IDENTITY" "$DMG"

xcrun notarytool submit "$DMG" --keychain-profile <凭据名称> --wait
xcrun stapler staple "$DMG"
```

Use a Developer ID Application certificate for `CODESIGN_IDENTITY`. Save credentials in advance with `xcrun notarytool store-credentials` and keep them out of the repository.

## Windows installers

Run these commands on Windows.

```sh
npm ci
npm run desktop:build
```

For releases, CI specifies the target platform and installer formats explicitly and renames the output files.

| Artifact | Source |
|---|---|
| `Roundtable_x64-setup.exe` | NSIS, current user only |
| `Roundtable_x64.msi` | WiX |

The installers are unsigned.

## GitHub Actions

### `release-desktop.yml`

Push an `app-v*` tag or start the workflow manually.

| Job | Steps |
|---|---|
| `build-macos` | `cargo test --workspace --locked`, `swift test` and the packaging script |
| `build-windows` | Web build, engine tests, desktop tests, NSIS and MSI builds |
| `release` | Upload all installers to a GitHub Release on tag runs only |

Tags containing `-alpha`, `-beta` or `-rc` produce a prerelease. Use a manual run to test the build before tagging. Manual runs skip publication.

### `verify.yml`

Every push and pull request runs these checks.

- Run the 1.x `tests/verify-*.mjs` scripts on Ubuntu and Windows with Node 22.13 and the latest 22.x.
- Check committed files for machine-specific paths.
- Test the layout of the 1.x main page.

This workflow skips the Rust, Swift and web checks. `release-desktop.yml` runs a subset. Run Clippy, web type checks and the Orca plugin build locally.

Before committing, scan for machine-specific paths.

```sh
git grep -lIE '/(Users|home)/[A-Za-z0-9._-]{2,}|[A-Za-z]:[\\/]+Users[\\/]+[A-Za-z0-9._-]{2,}|/Cella[r]/'
```

No output means the check passed. The command scans only tracked files. New files enter its scope after `git add`.

### Tags

| Tag | Use |
|---|---|
| `app-vX.Y.Z` | macOS and Windows apps |
| `vX.Y.Z` | Orca Marketplace plugin. The marketplace indexes these tags, so reserve them for plugins |

## Version numbers

Version 2.0 has several independent version fields. Update them together for each release.

| File | Field |
|---|---|
| `Cargo.toml` | `workspace.package.version` |
| `package.json` | `version` |
| `hosts/desktop/Cargo.toml` | `package.version` |
| `hosts/desktop/tauri.conf.json` | `version` and the numeric-only `bundle.windows.wix.version` |
| `hosts/orca/orca-plugin.json` | `version` |
| `scripts/package-macos-app.sh` | `VERSION` |

The app version is `2.0.0-alpha.5` and the numeric WiX version is `2.0.0.5`. The health test in `crates/rt-server/src/tests/transport.rs` reads `env!("CARGO_PKG_VERSION")` automatically. Refresh all three lockfiles, then repeat the tests with the release workflow’s `--locked` flag.

```sh
npm install --package-lock-only
npm run build:ui
cargo test --workspace
cargo test --workspace --locked
cargo test --manifest-path hosts/desktop/Cargo.toml
cargo test --manifest-path hosts/desktop/Cargo.toml --locked
```

The root `orca-plugin.json` tracks the 1.x version separately.
