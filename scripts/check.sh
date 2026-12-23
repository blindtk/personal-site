#!/usr/bin/env bash
# SPDX-FileCopyrightText: Copyright the personal-site contributors
# SPDX-License-Identifier: MIT
# scripts/check.sh — the checks that have to pass before a PR.
#
# Runs at the end of every turn of a cloud session (Stop hook,
# .claude/hooks/on-stop.sh), so it stays under ~2 minutes: what ci.yml's
# `build` and `worker` jobs run, minus coverage upload and
# `wrangler deploy --dry-run` (network on every run). npm ci only when
# node_modules is missing. Left for CI: the dry-run, codecov, fuzzing,
# CodeQL, scorecard, supply-chain and every verify-* workflow.
#
# Exit code: 0 only if nothing failed.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1

FAILED=()
run() { local name="$1"; shift; printf '\n=== %s ===\n' "$name"; "$@" || FAILED+=("$name"); }
deps() { [ -d "$1/node_modules" ] || (cd "$1" && npm ci --ignore-scripts --no-audit --no-fund --loglevel=error); }
in_dir() { local d="$1"; shift; (cd "$d" && "$@"); }

if deps static; then
    run "SPDX headers" node .github/scripts/check-spdx.mjs
    run "static: lint" in_dir static npm run lint --silent
    run "static: build" in_dir static npm run build --silent
    run "static: astro check" in_dir static npm run check --silent
    run "static: tests (coverage gate)" in_dir static npm test --silent
else
    FAILED+=("static: npm ci")
fi

if deps dynamic/worker; then
    run "worker: lint" in_dir dynamic/worker npm run lint --silent
    run "worker: tests (coverage gate)" in_dir dynamic/worker npm test --silent
else
    FAILED+=("worker: npm ci")
fi

echo
if [ "${#FAILED[@]}" -gt 0 ]; then
    echo "check.sh: FAILED — ${FAILED[*]}"
    exit 1
fi
echo "check.sh: all passed (wrangler dry-run, codecov and the security/verify workflows are left for CI)"
