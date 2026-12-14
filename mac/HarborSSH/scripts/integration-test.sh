#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
mkdir -p .build
TEST_ROOT="$(mktemp -d "$PWD/.build/ssh-fixture.XXXXXX")"
TEST_PID=""
cleanup() {
  if [[ -n "$TEST_PID" ]]; then kill "$TEST_PID" 2>/dev/null || true; wait "$TEST_PID" 2>/dev/null || true; fi
  rm -rf "$TEST_ROOT"
}
trap cleanup EXIT INT TERM
TEST_PORT="$(python3 - <<'PY'
import socket
s=socket.socket(); s.bind(('127.0.0.1',0)); print(s.getsockname()[1]); s.close()
PY
)"
ssh-keygen -q -t ed25519 -N '' -f "$TEST_ROOT/host"
ssh-keygen -q -t ed25519 -N '' -f "$TEST_ROOT/client"
cp "$TEST_ROOT/client" "$TEST_ROOT/client-encrypted"
ssh-keygen -p -P '' -N 'harbor-local-test-only' -f "$TEST_ROOT/client-encrypted" >/dev/null
cat > "$TEST_ROOT/sshd_config" <<CONFIG
Port $TEST_PORT
ListenAddress 127.0.0.1
HostKey "$TEST_ROOT/host"
PidFile "$TEST_ROOT/sshd.pid"
AuthorizedKeysFile "$TEST_ROOT/client.pub"
StrictModes no
PasswordAuthentication no
KbdInteractiveAuthentication no
UsePAM no
AllowUsers $(id -un)
Subsystem sftp internal-sftp
CONFIG
/usr/sbin/sshd -D -e -f "$TEST_ROOT/sshd_config" > "$TEST_ROOT/sshd.log" 2>&1 &
TEST_PID=$!
export HARBOR_TEST_FIXTURE="$TEST_ROOT"
export HARBOR_TEST_PORT="$TEST_PORT"
export HARBOR_TEST_EXECUTABLE="$PWD/.build/debug/HarborSSH"
./scripts/test.sh
