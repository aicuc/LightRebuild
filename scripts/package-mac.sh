#!/bin/zsh
# Run on an Apple Silicon Mac after building each app in release mode.
set -euo pipefail
cd "${0:A:h}/.."
mkdir -p dist
for project in LightClean ClipHarbor HarborSSH; do
  apps=(mac/$project/dist/*.app)
  (( ${#apps} == 1 ))
  app="$apps[1]"
  codesign --verify --deep --strict "$app"
  bin="$app/Contents/MacOS/$project"
  lipo -verify_arch arm64 "$bin"
  # SwiftTerm includes its upstream debug path. Reject developer home paths.
  if [[ "${GITHUB_ACTIONS:-}" != true ]] && strings "$bin" | grep -F "$HOME/" > /dev/null; then
    echo "Local path found in $project" >&2
    exit 1
  fi
  /usr/bin/ditto --norsrc --noextattr --noqtn -c -k --keepParent "$app" "dist/$project-arm64.zip"
  unzip -tq "dist/$project-arm64.zip"
done
