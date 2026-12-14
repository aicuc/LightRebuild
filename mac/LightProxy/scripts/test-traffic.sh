#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -x Resources/mihomo ]] || { echo "请按 README 准备可执行的 Resources/mihomo" >&2; exit 1; }
work=$(mktemp -d "${TMPDIR:-/tmp}/lightproxy-traffic-test.XXXXXXXX")
trap 'rm -f "$work/traffic-smoke"; rmdir "$work" 2>/dev/null || true' EXIT
swiftc -parse-as-library -target arm64-apple-macos14.0 Sources/LightProxy/MihomoEngine.swift Sources/LightProxy/ServiceWire.swift Sources/LightProxy/ProfileStore.swift Sources/LightProxy/SparkleImport.swift Sources/LightProxy/SubscriptionUpdate.swift scripts/tests/TrafficSmoke.swift -o "$work/traffic-smoke"
"$work/traffic-smoke"
