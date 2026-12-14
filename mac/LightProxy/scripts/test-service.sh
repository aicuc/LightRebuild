#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -x Resources/mihomo ]] || { echo "请按 README 准备可执行的 Resources/mihomo" >&2; exit 1; }
work=$(mktemp -d "${TMPDIR:-/tmp}/lightproxy-service-test.XXXXXXXX")
trap 'rm -f "$work/service"; rmdir "$work" 2>/dev/null || true' EXIT
swiftc -parse-as-library -O Sources/LightProxy/ServiceWire.swift Sources/LightProxy/SystemProxyManager.swift Sources/LightProxy/SystemDNSManager.swift Service/LightProxyService.swift -o "$work/service"
"$work/service" --self-test
