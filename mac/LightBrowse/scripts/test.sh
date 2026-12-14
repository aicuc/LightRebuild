#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
mkdir -p .build
swiftc Sources/Address.swift Tests/AddressTests.swift -o .build/address-test
.build/address-test
swiftc -typecheck Sources/*.swift
