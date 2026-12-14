#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
BUILD_CONFIGURATION="${1:-debug}"
swift build --build-system native --disable-index-store -c "$BUILD_CONFIGURATION"
APP="$PWD/dist/Harbor SSH.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp ".build/$BUILD_CONFIGURATION/HarborSSH" "$APP/Contents/MacOS/HarborSSH"
# SwiftTerm probes the app resource directory for its shader bundle.
ditto ".build/$BUILD_CONFIGURATION/SwiftTerm_SwiftTerm.bundle" "$APP/Contents/Resources/SwiftTerm_SwiftTerm.bundle"
install -m 644 .build/checkouts/SwiftTerm/LICENSE "$APP/Contents/Resources/SwiftTerm-LICENSE.txt"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Harbor SSH</string>
<key>CFBundleDisplayName</key><string>Harbor SSH</string>
<key>CFBundleIdentifier</key><string>com.harbor.ssh</string>
<key>CFBundleExecutable</key><string>HarborSSH</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.3.1</string>
<key>CFBundleVersion</key><string>4</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>

</dict></plist>
PLIST
swift scripts/icon.swift "$PWD/.build/Harbor.iconset"
iconutil -c icns "$PWD/.build/Harbor.iconset" -o "$APP/Contents/Resources/Harbor.icns"
/usr/libexec/PlistBuddy -c "Add :CFBundleIconFile string Harbor" "$APP/Contents/Info.plist"
codesign --force --sign - "$APP"
echo "$APP"
