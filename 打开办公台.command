#!/bin/zsh
# Serve only the public site so Chrome can install the app and its file handlers.
set -eu
cd "${0:A:h}"
site="http://127.0.0.1:4286/workspace/index.html"
function workspace_is_running() {
  curl --silent --fail --max-time 2 "$site" | cmp -s - docs/workspace/index.html
}
function launch_workspace() {
  open -a "Google Chrome" "$site" || open "$site"
}
if workspace_is_running; then
  launch_workspace
  exit 0
fi
if ! command -v python3 >/dev/null; then
  echo '未找到 Python 3，已切换到离线版。'
  open -a "Google Chrome" docs/workspace/index.html || open docs/workspace/index.html
  exit 0
fi
python3 -m http.server 4286 --bind 127.0.0.1 --directory docs &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for attempt in {1..40}; do
  if ! kill -0 "$server" 2>/dev/null; then
    echo '启动失败。请检查本机的 4286 端口是否已被占用。'
    exit 1
  fi
  if workspace_is_running; then
    launch_workspace
    echo '工作台已启动。结束本地服务时，请先导出文件，再按 Ctrl+C。'
    wait "$server"
    exit 0
  fi
  sleep 0.15
done
echo '未能启动工作台。可以直接打开 docs/workspace/index.html 使用离线版。'
exit 1
