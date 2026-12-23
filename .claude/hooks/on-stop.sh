#!/bin/bash
# SPDX-FileCopyrightText: Copyright the personal-site contributors
# SPDX-License-Identifier: MIT
# .claude/hooks/on-stop.sh — Stop hook (.claude/settings.json).
#
# Runs scripts/check.sh every time Claude wants to end its turn in a cloud
# session. Exit 2 sends Claude back with the failure on stderr; exit 0 lets
# it stop. After three failed tries in a row it lets Claude stop anyway, so
# a check that can never pass does not keep a session busy: run the checks
# once more before merging. On your own machine it does nothing — hooks run
# outside the sandbox, and there the tests could reach everything.
# From "Rethinking Claude Code best practices" (claude.dev, 2026-12-16).

# Only do this in a cloud session
[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 2

# One log and one try counter per repository, so two repos in the same
# machine do not share them.
state="${TMPDIR:-/tmp}/check-$(basename "$CLAUDE_PROJECT_DIR")"

# The checks pass, so Claude can stop
if bash scripts/check.sh > "$state.log" 2>&1 < /dev/null; then
  rm -f "$state.tries"; exit 0
fi

# Still failing after three tries, so let Claude stop
echo try >> "$state.tries"
if [ "$(wc -l < "$state.tries")" -gt 3 ]; then
  rm -f "$state.tries"
  echo '{"systemMessage": "scripts/check.sh is still failing after three tries"}'
  exit 0
fi

# Show Claude what failed, and send it back
echo "scripts/check.sh failed:" >&2
tail -n 80 "$state.log" | tail -c 8000 >&2
echo "If a check is wrong or you can't reach something, don't work around it. Say what's blocking you." >&2
echo "Checks failed"
exit 2
