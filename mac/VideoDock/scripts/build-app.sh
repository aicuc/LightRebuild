#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
swift build -c release
APP="$PWD/dist/拾影.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp .build/release/VideoDock "$APP/Contents/MacOS/VideoDock"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>VideoDock</string>
<key>CFBundleIdentifier</key><string>cn.aihhhh.videodock</string>
<key>CFBundleName</key><string>拾影</string>
<key>CFBundleDisplayName</key><string>拾影 · VideoDock</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0.1</string>
<key>CFBundleVersion</key><string>2</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>NSPrincipalClass</key><string>NSApplication</string>
</dict></plist>
PLIST
swift scripts/icon.swift .build/AppIcon.iconset
iconutil -c icns .build/AppIcon.iconset -o "$APP/Contents/Resources/AppIcon.icns"
python3 scripts/bundle-tools.py
/usr/bin/clang -mmacosx-version-min=14.0 scripts/task-host.c -o "$APP/Contents/Resources/Tools/task-host"
cp vendor/yt-dlp-LICENSE "$APP/Contents/Resources/Licenses/yt-dlp-LICENSE"
cp vendor/yt-dlp-THIRD_PARTY_LICENSES.txt "$APP/Contents/Resources/Licenses/yt-dlp-THIRD_PARTY_LICENSES.txt"
cp vendor/deno-LICENSE "$APP/Contents/Resources/Licenses/deno-LICENSE"
cp README.md "$APP/Contents/Resources/使用说明.md"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
ditto -c -k --sequesterRsrc --keepParent "$APP" dist/VideoDock-1.0.1-arm64.zip
