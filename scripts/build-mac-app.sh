#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${OPENSTUDIO_VERSION:-$(node -p "require('$ROOT_DIR/package.json').version")}"
ARCH="${OPENSTUDIO_ARCH:-$(uname -m)}"
NODE_BIN_OVERRIDE="${OPENSTUDIO_NODE_BIN:-}"

case "$ARCH" in
  arm64|aarch64)
    ARCH="arm64"
    SWIFT_TARGET="arm64-apple-macos13.0"
    ;;
  x86_64|x64)
    ARCH="x64"
    SWIFT_TARGET="x86_64-apple-macos13.0"
    ;;
  *)
    echo "Unsupported macOS arch: $ARCH" >&2
    exit 1
    ;;
esac

RELEASE_DIR="$ROOT_DIR/release"
APP_DIR="$RELEASE_DIR/OpenStudio.app"
DMG_STAGING="$RELEASE_DIR/dmg-staging-$ARCH"
DMG_PATH="$RELEASE_DIR/OpenStudio-${VERSION}-macos-${ARCH}.dmg"

echo "==> [1/6] Building frontend production bundle..."
cd "$ROOT_DIR"
pnpm build

echo "==> [2/6] Generating OpenStudio app icons..."
node "$ROOT_DIR/scripts/generate-icons.mjs"

echo "==> [3/6] Compiling native macOS launcher ($SWIFT_TARGET)..."
rm -rf "$APP_DIR" "$DMG_STAGING" "$DMG_PATH"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources/node/bin" "$APP_DIR/Contents/Resources/app"

swiftc \
  -O \
  -target "$SWIFT_TARGET" \
  -framework Cocoa \
  -framework WebKit \
  "$ROOT_DIR/scripts/macos/OpenStudioMain.swift" \
  -o "$APP_DIR/Contents/MacOS/OpenStudio"

echo "==> [4/6] Bundling Node 22 runtime, server/, and dist/..."
if [ -n "$NODE_BIN_OVERRIDE" ]; then
  NODE_SRC="$NODE_BIN_OVERRIDE"
else
  NODE_SRC="$(readlink -f "$(command -v node)")"
fi
cp "$NODE_SRC" "$APP_DIR/Contents/Resources/node/bin/node"
chmod +x "$APP_DIR/Contents/Resources/node/bin/node"

cp -R "$ROOT_DIR/server" "$APP_DIR/Contents/Resources/app/server"
cp -R "$ROOT_DIR/dist" "$APP_DIR/Contents/Resources/app/dist"
cp "$ROOT_DIR/package.json" "$APP_DIR/Contents/Resources/app/package.json"
cp "$ROOT_DIR/src-tauri/icons/icon.icns" "$APP_DIR/Contents/Resources/AppIcon.icns"

cat > "$APP_DIR/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>OpenStudio</string>
  <key>CFBundleExecutable</key>
  <string>OpenStudio</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>io.openstudio.desktop</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>OpenStudio</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${VERSION}</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

echo "==> [5/6] Ad-hoc codesigning OpenStudio.app..."
codesign --force --deep --sign - "$APP_DIR" >/dev/null 2>&1 || true

echo "==> [6/6] Creating drag-to-install DMG ($DMG_PATH)..."
mkdir -p "$DMG_STAGING"
cp -R "$APP_DIR" "$DMG_STAGING/OpenStudio.app"
ln -s /Applications "$DMG_STAGING/Applications"

hdiutil create \
  -volname "OpenStudio ${VERSION}" \
  -srcfolder "$DMG_STAGING" \
  -ov \
  -format UDZO \
  "$DMG_PATH" >/dev/null

rm -rf "$DMG_STAGING"
ls -lh "$DMG_PATH"
echo "SUCCESS: $DMG_PATH"
