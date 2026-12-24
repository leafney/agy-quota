#!/usr/bin/env sh
set -eu
PORT="${AGY_QUOTA_DEBUG_PORT:-9222}"
exec open -a "Antigravity" --args --remote-debugging-port="$PORT"
