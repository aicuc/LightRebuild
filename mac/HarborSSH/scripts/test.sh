#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
DEVELOPER_ROOT="$(xcode-select -p)"
TEST_ARGS=(--build-system native --disable-index-store --disable-xctest)
if [[ -d "$DEVELOPER_ROOT/Library/Developer/Frameworks/Testing.framework" ]]; then
  TEST_ARGS+=(-Xswiftc -F -Xswiftc "$DEVELOPER_ROOT/Library/Developer/Frameworks" -Xlinker -rpath -Xlinker "$DEVELOPER_ROOT/Library/Developer/Frameworks" -Xlinker -rpath -Xlinker "$DEVELOPER_ROOT/Library/Developer/usr/lib")
fi
swift test "${TEST_ARGS[@]}"
