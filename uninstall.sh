#!/usr/bin/env sh
set -eu
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
if [ -z "$NODE_BIN" ]; then
  echo "Error: Node.js (>= 22.13) not found in PATH." >&2
  exit 1
fi
exec "$NODE_BIN" "$SCRIPT_DIR/scripts/uninstall.mjs" "$@"
