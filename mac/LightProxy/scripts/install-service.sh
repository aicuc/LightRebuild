#!/bin/bash
set -Eeuo pipefail
installer_dir="$(cd "$(dirname "$0")" && pwd)"
installer_script="$installer_dir/$(basename "$0")"
if [ "$(id -u)" -ne 0 ]; then
    exec sudo /bin/bash "$installer_script"
fi
client_uid=${SUDO_UID:-$(stat -f %u /dev/console)}
if [ "$client_uid" -lt 500 ]; then
    printf '无法确定登录用户，已停止。\n'; exit 1
fi
# The app carries its installer; no workspace or Downloads file is required.
if [ -f "$installer_dir/../../../Contents/Info.plist" ]; then
    source_app="$(cd "$installer_dir/../../.." && pwd)"
else
    source_app="$installer_dir/../dist/LightProxy.app"
    if [ ! -d "$source_app" ]; then source_app=/Applications/LightProxy.app; fi
fi
if [ ! -d "$source_app" ]; then printf '找不到应用安装源。\n' >&2; exit 1; fi
run_as_user() { /bin/launchctl asuser "$client_uid" /usr/bin/sudo -H -u "#$client_uid" -- "$@"; }
trap 'printf "\n安装失败：第 %s 行，命令：%s\n" "$LINENO" "$BASH_COMMAND" >&2' ERR
/usr/bin/codesign --verify --deep --strict "$source_app"
# Read and validate identity BEFORE changing the installed application.
app_hash=$(/usr/bin/codesign -dv --verbose=4 "$source_app/Contents/MacOS/LightProxy" 2>&1 | /usr/bin/awk -F= '/^CDHash=/{print $2}')
if [[ ! "$app_hash" =~ ^[0-9a-fA-F]{40}$ ]]; then
    printf '无法读取应用签名，未修改安装。\n' >&2; exit 1
fi
# Ask running applications to quit before replacing executable files.
run_as_user "$source_app/Contents/MacOS/LightProxy" --prepare-update
work=$(/usr/bin/mktemp -d /private/tmp/lightproxy-install.XXXXXXXX)
replaced=0
installed=0
cleanup() {
    result=$?
    if [ "$installed" -ne 1 ] && [ "$replaced" -eq 1 ]; then
        /bin/rm -rf /Applications/LightProxy.app
        if [ -d "$work/Previous.app" ]; then /bin/mv "$work/Previous.app" /Applications/LightProxy.app; fi
    fi
    /bin/rm -rf "$work"
    if [ "$result" -ne 0 ]; then printf '\n安装未完成（错误 %s）。请保留此窗口中的错误信息。\n' "$result" >&2; fi
}
trap cleanup EXIT
current_hash=$(/usr/bin/codesign -dv --verbose=4 /Applications/LightProxy.app/Contents/MacOS/LightProxy 2>&1 | /usr/bin/awk -F= '/^CDHash=/{print $2}' || true)
if [ "$current_hash" != "$app_hash" ] || ! /usr/bin/cmp -s "$source_app/Contents/Library/LaunchServices/LightProxyService" /Applications/LightProxy.app/Contents/Library/LaunchServices/LightProxyService || ! /usr/bin/cmp -s "$source_app/Contents/Resources/mihomo" /Applications/LightProxy.app/Contents/Resources/mihomo; then
    /usr/bin/ditto "$source_app" "$work/New.app"
    /usr/bin/codesign --verify --deep --strict "$work/New.app"
    if [ -d /Applications/LightProxy.app ]; then /bin/mv /Applications/LightProxy.app "$work/Previous.app"; fi
    replaced=1
    /bin/mv "$work/New.app" /Applications/LightProxy.app
fi
/usr/bin/codesign --verify --deep --strict /Applications/LightProxy.app
/usr/sbin/chown -R root:wheel /Applications/LightProxy.app
/bin/chmod -R go-w /Applications/LightProxy.app
if /bin/launchctl print system/local.lightproxy.service >/dev/null 2>&1; then
    /bin/launchctl bootout system/local.lightproxy.service
fi
service_dir='/Library/PrivilegedHelperTools/local.lightproxy'
state_dir='/Library/Application Support/LightProxyService'
/bin/mkdir -p "$service_dir" "$state_dir"
/usr/sbin/chown root:wheel "$service_dir" "$state_dir"
/bin/chmod 755 "$service_dir"
/bin/chmod 700 "$state_dir"
/usr/bin/install -o root -g wheel -m 755 /Applications/LightProxy.app/Contents/Library/LaunchServices/LightProxyService "$service_dir/LightProxyService"
/usr/bin/install -o root -g wheel -m 755 /Applications/LightProxy.app/Contents/Resources/mihomo "$service_dir/mihomo"
core_hash=$(/usr/bin/shasum -a 256 "$service_dir/mihomo" | /usr/bin/awk '{print $1}')
if [ -z "$app_hash" ] || [ -z "$core_hash" ]; then exit 1; fi
cat > "$state_dir/installation.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>uid</key><integer>$client_uid</integer>
<key>appCDHash</key><string>$app_hash</string>
<key>coreSHA256</key><string>$core_hash</string>
</dict></plist>
PLIST
/bin/chmod 600 "$state_dir/installation.plist"
cat > /Library/LaunchDaemons/local.lightproxy.service.plist <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>Label</key><string>local.lightproxy.service</string>
<key>ProgramArguments</key><array><string>/Library/PrivilegedHelperTools/local.lightproxy/LightProxyService</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>5</integer>
<key>ExitTimeOut</key><integer>5</integer>
<key>StandardOutPath</key><string>/dev/null</string>
<key>StandardErrorPath</key><string>/dev/null</string>
</dict></plist>
PLIST
/usr/sbin/chown root:wheel /Library/LaunchDaemons/local.lightproxy.service.plist
/bin/chmod 644 /Library/LaunchDaemons/local.lightproxy.service.plist
/bin/launchctl bootstrap system /Library/LaunchDaemons/local.lightproxy.service.plist
for attempt in {1..30}; do
    if [ -S /var/run/lightproxy-control.sock ]; then break; fi
    /bin/sleep 0.2
done
if [ ! -S /var/run/lightproxy-control.sock ]; then
    printf '服务没有成功启动，安装未完成。\n' >&2
    /bin/launchctl print system/local.lightproxy.service >&2 || true
    exit 1
fi
# A socket alone does not prove that the installed application's identity is accepted.
run_as_user /Applications/LightProxy.app/Contents/MacOS/LightProxy --service-check
installed=1
launch_time=$(date +%s)
run_as_user /usr/bin/open -n /Applications/LightProxy.app --args --enable-tun --show-window
printf '\n后台服务已启动，已自动打开新版并请求开启 TUN。\n'
printf '正在等待应用确认连接…\n'
client_home=$(/usr/bin/dscl . -read "/Users/$(/usr/bin/id -nu "$client_uid")" NFSHomeDirectory | /usr/bin/cut -d ' ' -f 2-)
confirmed=0
for attempt in {1..60}; do
    if [ "$attempt" -ge 5 ] && ! /usr/bin/pgrep -u "$client_uid" -x LightProxy >/dev/null; then
        printf '\n应用已退出，未成功开启 TUN；请查看系统闪退报告，不必继续等待。\n' >&2
        exit 1
    fi
    diagnostic="$client_home/Library/Application Support/LightProxy/diagnostics.json"
    if [ -f "$diagnostic" ] && [ "$(/usr/bin/stat -f %m "$diagnostic")" -ge "$launch_time" ] && /usr/bin/plutil -extract tun raw "$diagnostic" 2>/dev/null | /usr/bin/grep -qx true; then confirmed=1; break; fi
    /bin/sleep 1
done
if [ "$confirmed" -eq 1 ]; then
    printf '\n完成：应用已确认 TUN 开启，今后打开会记住此状态。\n'
else
    printf '\n服务已安装，但应用尚未确认 TUN 开启；请查看已打开窗口中的具体错误。\n' >&2
    exit 1
fi
