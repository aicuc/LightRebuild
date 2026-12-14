#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lightproxy-wake.XXXXXXXX")
trap 'rm -f "$work/wake"; rmdir "$work" 2>/dev/null || true' EXIT
swiftc -parse-as-library Sources/LightProxy/WakeRecovery.swift scripts/tests/WakeRecoveryTests.swift -o "$work/wake"
"$work/wake"
