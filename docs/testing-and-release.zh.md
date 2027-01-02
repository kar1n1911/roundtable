# 测试与发布

English: [testing-and-release.md](testing-and-release.md)

发版时逐项核对的清单见 [RELEASE.md](../RELEASE.zh.md)。

- [环境](#环境)
- [测试](#测试)
- [构建 macOS 应用](#构建-macos-应用)
- [Windows 安装包](#windows-安装包)
- [GitHub Actions](#github-actions)
- [版本号](#版本号)

## 环境

| 工具 | 用途 |
|---|---|
| Rust stable，2024 edition | 引擎和 Windows 桌面版。仓库没有固定版本，CI 使用 stable |
| Node.js 22.13 或更高 | 网页构建、Orca 插件、1.x 测试。引擎的部分测试也会启动 `node` |
| Git | 计划执行，以及相关测试 |
| Swift 6.0 或更高 | macOS 应用。编译液态玻璃需要 Swift 6.2 或更高版本，否则使用替代效果 |

首次使用先运行 `npm ci`。

## 测试

用锁定依赖的工作区测试验证 9 个 crate。确认 11 个 MCP 工具中包含 `converge`。在两套界面中分别打开新想法、没有运行记录的项目和已有记录的项目。选择一条记录，从成果章节追溯到已复核的任务，追问该任务，再修改重算。

| 命令 | 范围 |
|---|---|
| `cargo test --workspace` | 引擎。使用模拟成员和临时目录，不调用真实模型 |
| `cargo clippy --workspace -- -D warnings` | Rust 静态检查 |
| `swift test --package-path hosts/macos` | macOS 应用的协议、命令、状态、等待额度、分工、长页面、Markdown、diff、配色 |
| `npm run typecheck:ui` | 网页类型检查 |
| `npx tsc -p tsconfig.json` | 网页的 `.ts` 文件和 Orca 插件的类型检查 |
| `npm run build:ui` | 网页构建 |
| `cargo test --manifest-path hosts/desktop/Cargo.toml` | Windows 桌面版，需要先构建网页 |
| `node hosts/orca/build.mjs` | Orca 插件构建，需要先构建网页 |
| `node --test ui/tests/*.test.mjs` | 网页界面的状态和文字测试，包括等待额度、分工和长页面，需要先运行 `npm ci` |
| `node --test` | 1.x 插件的全部离线测试 |

这些命令都不检查界面的实际显示。改动界面后要运行起来看：四种风格都要切换，并留意长文、空状态和进行中的状态。

检查等待额度的界面不必真的用完额度：在没有引擎使用的临时数据目录中写入记录即可。`scheduler.db` 的 `rust/wait/<room>/<kind>` 是等待记录，`rust/quota/<key>` 是冷却中的账号，等待中的运行在 `control-runs/<room>/`。`resumeAtMs` 设得晚一些，并把 `HOME` 指向空目录，避免调用真实模型。每种等待都要看 `waiting` 和 `needs_user` 两种状态。

`ui/tests/workload.test.mjs` 与 `WorkloadTests.swift` 使用相同的数据和预期文案，修改时一起改。它们覆盖没有 `workload` 或 `work` 的旧计划、分工一行的排序和显隐、每稿调用的各种组合，以及中英文文案。

`ui/tests/progressive.test.mjs` 和 `ProgressiveTests.swift` 用 23 个任务的计划测试[长页面](frontend-and-hosts.zh.md#长页面)，网页夹具在 `ui/tests/fixtures/large-plan.mjs`。网页测试只生成标记，不经过浏览器。修改加载或跳转后，还要在浏览器中检查：滚动加载、依赖图末节点、最后一个文件、最后一节、连续点击和键盘操作。页面须保持在前台，因为浏览器会在隐藏的标签页中暂停 `IntersectionObserver`。

发布改变 `agy` 调用方式的版本前，在 macOS 的临时目录中用真实调用检查沙箱。这会消耗额度，须先征得用户同意。只读调用应能列目录、读文件并交出终稿。用写文件工具写入，以及用命令写入目录内外，都必须失败，文件保持不变。任何一项写入成功，macOS 也改用 `request-review`。

测试真实引擎时使用临时数据目录和其他端口，不要影响自己的数据：

```sh
ROUNDTABLE_DATA_DIR="$(mktemp -d)" ROUNDTABLE_PORT=4399 \
  hosts/macos/.build/debug/RoundtableMac
```

`mcp.install` 按用户主目录写入外部工具的配置，不受 `ROUNDTABLE_DATA_DIR` 影响。测试它时要把 `HOME` 也改到临时目录。

### 1.x 测试

`node --test` 并行运行全部 `tests/verify-*.mjs`，每个脚本使用独立的主目录。页面布局测试 `node tests/studio-layout.cjs` 需要 Playwright 和 Chrome。

## 构建 macOS 应用

```sh
bash scripts/package-macos-app.sh
```

脚本依次执行：

1. 以 macOS 14 为最低版本构建 `target/release/roundtable` 和 `RoundtableMac`。
2. 组装 `Roundtable.app`。引擎放在 `Contents/MacOS/roundtable`，主程序保留 `RoundtableMac` 的名字，因为默认的 macOS 磁盘不区分大小写。
3. 签名并校验。
4. 生成 DMG 和压缩包。全部通过后才替换 `dist/macos` 中的旧产物。

| 产物（`dist/macos/`） | 用途 |
|---|---|
| `Roundtable.app` | 本机运行 |
| `Roundtable-<版本>-macos-<架构>.dmg` | 发布 |
| `Roundtable-macos.app.tar.gz` | 发布 |

只构建当前机器的架构。

### 签名与公证

环境变量 `CODESIGN_IDENTITY` 指定签名身份，默认为 `-`，即临时签名。临时签名的应用从网上下载后会被 Gatekeeper 拦截。

脚本没有启用强化运行时和时间戳，也不提交公证，因此只设置 `CODESIGN_IDENTITY` 还不能通过公证。需要公证时，在脚本之后重新签名并重建 DMG。以下步骤是 Apple 的标准流程，尚未在本仓库中实际执行过：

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

`CODESIGN_IDENTITY` 应为「Developer ID Application」证书。凭据用 `xcrun notarytool store-credentials` 预先保存，不要写入仓库。

## Windows 安装包

在 Windows 上运行：

```sh
npm ci
npm run desktop:build
```

发布版本由 CI 构建，它明确指定目标平台和安装包类型，并把产物改名：

| 产物 | 来源 |
|---|---|
| `Roundtable_x64-setup.exe` | NSIS，只为当前用户安装 |
| `Roundtable_x64.msi` | WiX |

安装包没有代码签名。

## GitHub Actions

### `release-desktop.yml`

推送 `app-v*` 标签或手动触发时运行。

| 任务 | 内容 |
|---|---|
| `build-macos` | `cargo test --workspace --locked`、`swift test`、打包脚本 |
| `build-windows` | 构建网页、引擎测试、桌面版测试、NSIS 与 MSI |
| `release` | 只在标签触发时运行，上传全部安装包到 GitHub Release |

标签含 `-alpha`、`-beta` 或 `-rc` 时标为 Pre-release。手动触发只构建，可以用来在打标签前试跑。

### `verify.yml`

每次推送和 PR 都会运行，检查以下内容：

- 在 Ubuntu 和 Windows 上，用 Node 22.13 和最新的 22.x 运行 1.x 的 `tests/verify-*.mjs`。
- 已提交的文件中没有本机路径。
- 1.x 主页面的布局测试。

它不运行 Rust、Swift 和网页的检查。这些内容只在 `release-desktop.yml` 中测试一部分，clippy、网页类型检查和 Orca 插件构建完全依赖本机运行。

检查本机路径的命令，提交前可以先运行：

```sh
git grep -lIE '/(Users|home)/[A-Za-z0-9._-]{2,}|[A-Za-z]:[\\/]+Users[\\/]+[A-Za-z0-9._-]{2,}|/Cella[r]/'
```

没有输出表示通过。它只检查已跟踪的文件，新文件要先 `git add`。

### 标签

| 标签 | 用途 |
|---|---|
| `app-vX.Y.Z` | macOS 和 Windows 应用 |
| `vX.Y.Z` | Orca 市场中的插件。市场按这种标签索引，不要用于应用 |

## 版本号

2.0 的版本号没有统一来源，发版时同时修改：

| 文件 | 字段 |
|---|---|
| `Cargo.toml` | `workspace.package.version` |
| `package.json` | `version` |
| `hosts/desktop/Cargo.toml` | `package.version` |
| `hosts/desktop/tauri.conf.json` | `version`，以及只含数字的 `bundle.windows.wix.version` |
| `hosts/orca/orca-plugin.json` | `version` |
| `scripts/package-macos-app.sh` | `VERSION` |

当前应用版本为 `2.0.0-alpha.5`，WiX 的数字版本为 `2.0.0.5`。`crates/rt-server/src/tests/transport.rs` 中的健康检查测试通过 `env!("CARGO_PKG_VERSION")` 读取版本号。更新三个锁文件后，用发布工作流的 `--locked` 参数复测。

```sh
npm install --package-lock-only
npm run build:ui
cargo test --workspace
cargo test --workspace --locked
cargo test --manifest-path hosts/desktop/Cargo.toml
cargo test --manifest-path hosts/desktop/Cargo.toml --locked
```

根目录的 `orca-plugin.json` 属于 1.x，版本单独管理。
