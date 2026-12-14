#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
mkdir -p .build/tests
swiftc -swift-version 6 -O -target arm64-apple-macos14.0 ../MacToolShared/ProcessRunner.swift Sources/ClipHarbor/Core.swift Sources/ClipHarbor/Model.swift Tests/CoreTests.swift -o .build/tests/clip-tests
.build/tests/clip-tests
