#!/usr/bin/env bash
# vstream2 — pipeline complet (--all).
# Thin wrapper around the `run` mise task; the values come from `.env`
# (loaded by mise), so nothing identifying is hardcoded here.
set -euo pipefail
cd "$(dirname "$0")"
exec mise run run
