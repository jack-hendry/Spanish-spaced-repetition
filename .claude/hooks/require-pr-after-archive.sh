#!/usr/bin/env bash
# Stop hook: a spec is "complete" when its archive move (specs/archive/**) is on
# the branch. If such a branch has no PR, refuse to end the turn and say so.
# Fails open: any missing tool/network problem exits 0 (never traps a session).
set -u
input=$(cat)
# Already continued once because of this hook -> don't loop.
echo "$input" | grep -q '"stop_hook_active"[[:space:]]*:[[:space:]]*true' && exit 0

cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
command -v gh >/dev/null 2>&1 || exit 0
branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null) || exit 0
case "$branch" in main | master | HEAD | "") exit 0 ;; esac

base=origin/main
git rev-parse --verify -q "$base" >/dev/null || exit 0
# Did this branch add files under specs/archive/ relative to main?
git diff --name-only --diff-filter=A "$base"...HEAD -- specs/archive/ 2>/dev/null | grep -q . || exit 0

count=$(gh pr list --head "$branch" --state all --json number --jq length 2>/dev/null) || exit 0
[ "${count:-1}" = "0" ] || exit 0

reason="Branch '$branch' archives a finished spec (specs/archive/) but has no pull request. Per CLAUDE.md the archive is the last commit of the feature's PR, so the PR must exist. Push the branch and run: gh pr create --draft --base main --head $branch (ask the user first if they have not authorised opening it)."
printf '{"decision":"block","reason":"%s"}\n' "$reason"
