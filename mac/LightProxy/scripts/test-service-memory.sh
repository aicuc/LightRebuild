#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lightproxy-memory-test.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
swiftc -parse-as-library -O -D SERVICE_MEMORY_TEST Sources/LightProxy/ServiceWire.swift Sources/LightProxy/SystemProxyManager.swift Sources/LightProxy/SystemDNSManager.swift Service/LightProxyService.swift scripts/tests/ServiceMemoryTests.swift -o "$work/service"
codesign --force --sign - "$work/service"
"$work/service" --memory-test "$@"
