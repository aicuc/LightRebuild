#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
mkdir -p .build/checks
/usr/bin/swiftc Sources/VideoDock/Core.swift Tests/VideoDockTests/CoreTests.swift -o .build/checks/core-tests
/usr/bin/clang scripts/task-host.c -o .build/checks/task-host
.build/checks/core-tests "$PWD/.build/checks/task-host"
