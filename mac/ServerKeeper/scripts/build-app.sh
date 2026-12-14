#!/bin/zsh
set -euo pipefail
TASK_PROJECT_ROOT="${0:A:h:h}"
python3 "$TASK_PROJECT_ROOT/../MacToolShared/build-app.py" "${TASK_PROJECT_ROOT:t}"
