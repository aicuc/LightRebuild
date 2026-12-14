#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -x Resources/mihomo ]] || { echo "请按 README 准备可执行的 Resources/mihomo" >&2; exit 1; }
swift build -c release
bin="$(swift build -c release --show-bin-path)/LightProxy"
app="$PWD/dist/LightProxy.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$app/Contents/Library/LaunchServices"
cp "$bin" "$app/Contents/MacOS/LightProxy"
cp Resources/mihomo Resources/Mihomo-LICENSE "$app/Contents/Resources/"
chmod 755 "$app/Contents/Resources/mihomo"
swiftc -parse-as-library -O Sources/LightProxy/ServiceWire.swift Sources/LightProxy/SystemProxyManager.swift Sources/LightProxy/SystemDNSManager.swift Service/LightProxyService.swift -o "$app/Contents/Library/LaunchServices/LightProxyService"
codesign --force --options runtime --sign - "$app/Contents/Resources/mihomo"
codesign --force --options runtime --sign - "$app/Contents/Library/LaunchServices/LightProxyService"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>轻盈代理</string>
<key>CFBundleDisplayName</key><string>轻盈代理</string>
<key>CFBundleIdentifier</key><string>local.lightproxy.app</string>
<key>CFBundleExecutable</key><string>LightProxy</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.6.4</string>
<key>CFBundleVersion</key><string>13</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSUIElement</key><true/>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
mkdir -p "$app/Contents/Resources/Installer"
cp scripts/install-service.sh "$app/Contents/Resources/Installer/install-service.sh"
cat > "$app/Contents/Resources/Installer/Install.command" <<'COMMAND'
#!/bin/bash
exec /bin/bash "$(dirname "$0")/install-service.sh"
COMMAND
chmod 755 "$app/Contents/Resources/Installer/Install.command" "$app/Contents/Resources/Installer/install-service.sh"
codesign --force --options runtime --sign - "$app" >/dev/null
printf 'Built: %s\n' "$app"
