#!/usr/bin/env bash
# Build the native Swift app and its private Rust engine without launching Finder.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
VERSION=2.0.0-alpha.5
OUT="$ROOT/dist/macos"
IDENTITY="${CODESIGN_IDENTITY:--}"
DMG="Roundtable-$VERSION-macos-$(uname -m).dmg"

export MACOSX_DEPLOYMENT_TARGET=14.0
export CARGO_TARGET_DIR="$ROOT/target"

# Panic messages and debug info name source files. Keep the builder's home directory out of them.
# The last matching rule wins, so the specific ones follow.
CARGO_DIR="${CARGO_HOME:-$HOME/.cargo}"
SEP=$'\x1f'
REMAP="--remap-path-prefix=$HOME=/build$SEP--remap-path-prefix=$CARGO_DIR=/cargo$SEP--remap-path-prefix=$ROOT=/roundtable"
export CARGO_ENCODED_RUSTFLAGS="${CARGO_ENCODED_RUSTFLAGS:+$CARGO_ENCODED_RUSTFLAGS$SEP}$REMAP"
# Bundled C code, such as SQLite.
export CFLAGS="${CFLAGS:+$CFLAGS }-ffile-prefix-map=$HOME=/build"
cargo build --release --locked -p rt-cli
swift build -c release --package-path hosts/macos

mkdir -p "$OUT"
WORK="$(mktemp -d "$OUT/.package.XXXXXXXX")"
trap 'rm -rf "$WORK"' EXIT
STAGE="$WORK/stage"
APP="$STAGE/Roundtable.app"
BIN="$APP/Contents/MacOS"
mkdir -p "$BIN" "$APP/Contents/Resources"

# Roundtable and roundtable collide on default macOS volumes. Keep the Swift
# product name on disk so the GUI can always launch its lowercase sibling.
install -m 755 hosts/macos/.build/release/RoundtableMac "$BIN/RoundtableMac"
install -m 755 target/release/roundtable "$BIN/roundtable"
install -m 644 hosts/desktop/icons/icon.icns "$APP/Contents/Resources/AppIcon.icns"

# The linker lists local object files for the debugger, which no compiler flag can remap.
# -file-prefix-map would also hide the module files from dsymutil. Dropping the debug symbols
# breaks the signature of the linker, so that goes first. Both programs are signed below.
codesign --remove-signature "$BIN/RoundtableMac"
strip -S "$BIN/RoundtableMac"

for binary in "$BIN/roundtable" "$BIN/RoundtableMac"; do
    if LC_ALL=C grep -aqF "$HOME/" "$binary"; then
        printf 'Local paths remain in %s\n' "${binary##*/}" >&2
        exit 1
    fi
done

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key><string>Roundtable</string>
    <key>CFBundleDisplayName</key><string>Roundtable · 圆桌</string>
    <key>CFBundleIdentifier</key><string>com.roundtable.mac</string>
    <key>CFBundleVersion</key><string>$VERSION</string>
    <key>CFBundleShortVersionString</key><string>$VERSION</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleExecutable</key><string>RoundtableMac</string>
    <key>CFBundleIconFile</key><string>AppIcon</string>
    <key>LSMinimumSystemVersion</key><string>14.0</string>
    <key>NSHighResolutionCapable</key><true/>
    <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
</dict>
</plist>
PLIST
plutil -lint "$APP/Contents/Info.plist"

codesign --force --sign "$IDENTITY" "$BIN/roundtable"
codesign --force --sign "$IDENTITY" "$BIN/RoundtableMac"
codesign --force --sign "$IDENTITY" "$APP"
codesign --verify --deep --strict "$APP"

ln -s /Applications "$STAGE/Applications"
if diskutil image create from --help >/dev/null 2>&1; then
    diskutil image create from --volumeName Roundtable --format UDZO "$STAGE" "$WORK/$DMG"
else
    hdiutil create -volname Roundtable -srcfolder "$STAGE" -ov -format UDZO "$WORK/$DMG"
fi
hdiutil verify "$WORK/$DMG"
tar -czf "$WORK/Roundtable-macos.app.tar.gz" -C "$STAGE" Roundtable.app

# Only replace prior outputs once the new bundle and image have passed verification.
if [[ -e "$OUT/Roundtable.app" ]]; then
    mv "$OUT/Roundtable.app" "$WORK/previous.app"
fi
mv "$APP" "$OUT/Roundtable.app"
mv -f "$WORK/$DMG" "$WORK/Roundtable-macos.app.tar.gz" "$OUT/"
printf 'Packaged %s\n' "$OUT/Roundtable.app" "$OUT/$DMG" "$OUT/Roundtable-macos.app.tar.gz"
