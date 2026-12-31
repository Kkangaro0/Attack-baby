#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "打堡需要 Node.js 20 或更高版本：https://nodejs.org/" >&2
  exit 1
fi
exec node server.js
