#!/bin/zsh
# Run on an Apple Silicon Mac after building the bundled apps in release mode.
set -euo pipefail
cd "${0:A:h}/.."
mkdir -p dist
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
if (( $# == 0 )); then set -- LightClean ClipHarbor HarborSSH ServerKeeper LightBrowse; fi
for project in "$@"; do
  case "$project" in LightClean|ClipHarbor|HarborSSH|ServerKeeper|LightBrowse) ;; *) exit 2;; esac
  apps=(mac/$project/dist/*.app)
  (( ${#apps} == 1 ))
  original="$apps[1]"
  codesign --verify --deep --strict "$original"
  app="$stage/${original:t}"
  ditto --norsrc --noextattr --noqtn "$original" "$app"
  bin="$app/Contents/MacOS/$project"
  lipo -verify_arch arm64 "$bin"
  # Remove debug symbols (including absolute build paths), then sign the copy.
  /usr/bin/strip -S -x "$bin"
  codesign --force --sign - "$app"
  codesign --verify --deep --strict "$app"
  python3 - "$app" "dist/$project-arm64.zip" <<'PY'
from pathlib import Path
import sys, zipfile
app = Path(sys.argv[1])
with zipfile.ZipFile(sys.argv[2], 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for path in sorted(app.rglob('*')):
        if path.is_symlink():
            raise SystemExit('Unexpected symlink in application bundle')
        if path.is_file():
            if (str(Path.home())+'/').encode() in path.read_bytes():
                raise SystemExit('Build path found in '+path.name)
            archive.write(path,path.relative_to(app.parent))
PY
  python3 scripts/store.py --audit "dist/$project-arm64.zip"
  mkdir -p "$stage/check/$project"
  ditto -x -k "dist/$project-arm64.zip" "$stage/check/$project"
  codesign --verify --deep --strict "$stage/check/$project/${app:t}"
  test -x "$stage/check/$project/${app:t}/Contents/MacOS/$project"
done
