#!/bin/bash
# Builds files/StillHere.app for Apple and Intel chips, macOS 12 or newer. Needs Xcode's command line tools.
# Runs in a temporary folder with relative paths, so no path from the building Mac ends up in the program.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
VERSION=$(/usr/bin/plutil -extract version raw -o - "$ROOT/package.json")
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
cp "$ROOT"/mac/*.swift "$TMP"; cd "$TMP"
APP=StillHere.app; mkdir -p $APP/Contents/MacOS
for arch in arm64 x86_64; do
  swiftc -O -gnone -swift-version 5 -module-name StillHere -target "$arch-apple-macos12" -o "bin-$arch" ./*.swift
done
lipo -create -output $APP/Contents/MacOS/StillHere bin-arm64 bin-x86_64
strip -x $APP/Contents/MacOS/StillHere 2>/dev/null
cat > $APP/Contents/Info.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>stillhere.app</string>
  <key>CFBundleName</key><string>Stillhere</string>
  <key>CFBundleExecutable</key><string>StillHere</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>LSUIElement</key><true/>
  <key>CFBundleURLTypes</key>
  <array><dict>
    <key>CFBundleURLName</key><string>stillhere</string>
    <key>CFBundleURLSchemes</key><array><string>stillhere</string></array>
  </dict></array>
</dict>
</plist>
PLIST
codesign --force --sign - $APP
rm -rf "$ROOT/files/$APP"; cp -R $APP "$ROOT/files/$APP"
