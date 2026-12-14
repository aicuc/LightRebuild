#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
app="$PWD/dist/轻览.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" .build
swiftc -swift-version 5 -Osize -target arm64-apple-macos14.0 Sources/*.swift -o "$app/Contents/MacOS/LightBrowse"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>LightBrowse</string>
<key>CFBundleIdentifier</key><string>io.github.aicuc.LightBrowse</string>
<key>CFBundleName</key><string>轻览</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoadsInWebContent</key><true/></dict>
</dict></plist>
PLIST
swift scripts/icon.swift .build/AppIcon.iconset
iconutil -c icns .build/AppIcon.iconset -o "$app/Contents/Resources/AppIcon.icns"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
