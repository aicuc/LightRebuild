#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lightproxy-recovery.XXXXXXXX")
trap 'rm -f "$work/subscription" "$work/ownership"; rmdir "$work" 2>/dev/null || true' EXIT
swiftc -parse-as-library Sources/LightProxy/ProfileStore.swift Sources/LightProxy/SparkleImport.swift Sources/LightProxy/SubscriptionUpdate.swift scripts/tests/SubscriptionRecoveryTests.swift -o "$work/subscription"
"$work/subscription"
swiftc -parse-as-library Sources/LightProxy/SystemProxyManager.swift scripts/tests/ProxyOwnershipTests.swift -o "$work/ownership"
"$work/ownership"
