#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lightproxy-menu.XXXXXXXX")
trap 'rm -f "$work/menu"; rmdir "$work" 2>/dev/null || true' EXIT
swiftc -parse-as-library Sources/LightProxy/NativeActionMenuItem.swift scripts/tests/NativeMenuActions.swift -o "$work/menu"
"$work/menu"
