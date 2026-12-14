#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -x Resources/mihomo ]] || { echo "请按 README 准备可执行的 Resources/mihomo" >&2; exit 1; }
work=$(mktemp -d "${TMPDIR:-/tmp}/lightproxy-test.XXXXXXXX")
trap 'rm -f "$work/smoke"; rmdir "$work" 2>/dev/null || true' EXIT
swiftc -parse-as-library -target arm64-apple-macos14.0 Sources/LightProxy/SparkleImport.swift Sources/LightProxy/ProfileStore.swift Sources/LightProxy/MihomoEngine.swift Sources/LightProxy/ServiceWire.swift scripts/tests/SmokeTests.swift -o "$work/smoke"
"$work/smoke"
