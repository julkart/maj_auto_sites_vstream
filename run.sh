#!/usr/bin/env bash
# maj_auto_sites_vstream — pipeline complet (--all).
# Self-contained runner: no mise required. Loads .env and calls node directly.
# The same runner is used by the `run` mise task (single source of truth).
set -euo pipefail
cd "$(dirname "$0")"

# --- Preconditions -------------------------------------------------------
if ! command -v node >/dev/null 2>&1; then
  echo "error: 'node' not found in PATH (Node >= 26 required, see package.json)" >&2
  exit 1
fi

if [ ! -f .env ]; then
  echo "error: .env not found at the repository root" >&2
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "node_modules/ missing — installing dependencies (npm install)..." >&2
  npm install --no-audit --no-fund
fi

# --- Load .env into the environment --------------------------------------
# (values: SSH_MAC, SSH_HOST, SSH_SRC, SSH_DEST, GITHUB_TOKEN, ...)
set -a
. ./.env
set +a

# --- Guard the pipeline variables -----------------------------------------
: "${SSH_MAC:?SSH_MAC is not set (see .env)}"
: "${SSH_HOST:?SSH_HOST is not set (see .env)}"
: "${SSH_SRC:?SSH_SRC is not set (see .env)}"
: "${SSH_DEST:?SSH_DEST is not set (see .env)}"

exec node src/main.js --all --mac "$SSH_MAC" --host "$SSH_HOST" --src "$SSH_SRC" --dest "$SSH_DEST"
