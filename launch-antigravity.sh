#!/usr/bin/env sh
set -eu
PORT="${AGY_QUOTA_DEBUG_PORT:-0}"
exec /usr/bin/open -a "/Applications/Antigravity.app" --args --remote-debugging-port="$PORT"
