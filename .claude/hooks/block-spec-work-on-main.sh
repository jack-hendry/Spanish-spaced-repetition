#!/usr/bin/env bash
# PreToolUse hook: refuse to create or edit a spec (specs/NNN-<name>/...) while
# the checkout is on main/master. Spec work belongs on its own branch from the
# first file, so the feature PR carries the whole spec — Analyst.md through the
# archive move — and main never holds a half-written plan.
#
# Covers Write/Edit/MultiEdit/NotebookEdit by file path, and Bash by a regex
# heuristic: "names a specs/NNN- path AND looks like a write". specs/archive/**
# is exempt (archiving is its own ritual and happens on the feature branch
# anyway). Fails open: no git, detached HEAD, unparsable input -> allow.
#
# Test override: SPEC_GUARD_BRANCH forces the branch name (see the .test.sh).
set -uo pipefail

input=$(cat)
command -v jq >/dev/null 2>&1 || exit 0

branch=${SPEC_GUARD_BRANCH:-$(git -C "${CLAUDE_PROJECT_DIR:-.}" rev-parse --abbrev-ref HEAD 2>/dev/null || true)}
case "$branch" in main | master) ;; *) exit 0 ;; esac

spec_re='specs/[0-9]{3}-[^/[:space:]]+'

tool_name=$(jq -r '.tool_name // empty' <<<"$input")
case "$tool_name" in
  Write | Edit | MultiEdit | NotebookEdit)
    target=$(jq -r '.tool_input.file_path // .tool_input.notebook_path // empty' <<<"$input")
    echo "$target" | grep -qE "(^|/)$spec_re" || exit 0
    ;;
  Bash)
    target=$(jq -r '.tool_input.command // empty' <<<"$input")
    echo "$target" | grep -qE "$spec_re" || exit 0
    # Reads (ls/cat/grep/git diff) stay allowed; only writes are blocked.
    echo "$target" | grep -qE '(mkdir[[:space:]]|touch[[:space:]]|>>?[[:space:]]*[^|&;]*specs/[0-9]{3}-|tee[[:space:]]|cp[[:space:]]|mv[[:space:]]|sed[[:space:]]+-i|git[[:space:]]+(add|commit)[[:space:]])' || exit 0
    ;;
  *) exit 0 ;;
esac

reason="Spec work is not allowed on '$branch'. Create a branch first (e.g. git switch -c spec-NNN-<name>) — uncommitted changes carry over — then retry. Blocked: $target"

jq -n --arg reason "$reason" '{
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: $reason
  }
}'
exit 0
