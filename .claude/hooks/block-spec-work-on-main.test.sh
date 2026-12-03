#!/usr/bin/env bash
# Test matrix for block-spec-work-on-main.sh. The Bash branch is a regex
# heuristic, so run this after touching the hook.
#
#   ./.claude/hooks/block-spec-work-on-main.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

HOOK=./.claude/hooks/block-spec-work-on-main.sh
fails=0

# expect <ALLOW|DENY> <branch> <json>
expect() {
  local want=$1 branch=$2 json=$3 out got
  out=$(SPEC_GUARD_BRANCH="$branch" "$HOOK" <<<"$json")
  if echo "$out" | grep -q '"deny"'; then got=DENY; else got=ALLOW; fi
  if [[ "$got" != "$want" ]]; then
    echo "FAIL want=$want got=$got branch=$branch :: $json"
    fails=$((fails + 1))
  fi
}
w() { printf '{"tool_name":"%s","tool_input":{"file_path":"%s"}}' "$1" "$2"; }
b() { jq -nc --arg c "$1" '{tool_name:"Bash",tool_input:{command:$c}}'; }

# On main: writes into a spec dir are denied.
expect DENY main "$(w Write /repo/specs/029-foo/Analyst.md)"
expect DENY main "$(w Edit specs/028-backup-over-http/tasks.md)"
expect DENY master "$(w MultiEdit /repo/specs/030-bar/CriticReview.md)"
expect DENY main "$(b 'mkdir -p specs/029-foo')"
expect DENY main "$(b 'touch specs/029-foo/Analyst.md')"
expect DENY main "$(b 'echo hi > specs/029-foo/notes.md')"
expect DENY main "$(b 'cp /tmp/x specs/029-foo/tasks.md')"
expect DENY main "$(b 'git add specs/029-foo')"

# On main: reads, archive, and non-spec files are allowed.
expect ALLOW main "$(w Write /repo/specs/archive/2026-12-03-029-foo/Analyst.md)"
expect ALLOW main "$(w Edit /repo/specs/STATE.md)"
expect ALLOW main "$(w Edit /repo/specs/TEMPLATE.md)"
expect ALLOW main "$(w Edit /repo/server/src/app.ts)"
expect ALLOW main "$(b 'ls specs/028-backup-over-http')"
expect ALLOW main "$(b 'cat specs/028-backup-over-http/Analyst.md | head')"
expect ALLOW main "$(b 'git diff specs/028-backup-over-http')"
expect ALLOW main "$(b 'npm test -w server')"
expect ALLOW main '{"tool_name":"Read","tool_input":{"file_path":"specs/029-foo/Analyst.md"}}'

# Off main: everything allowed.
expect ALLOW spec-029-foo "$(w Write /repo/specs/029-foo/Analyst.md)"
expect ALLOW spec-029-foo "$(b 'mkdir -p specs/029-foo')"
expect ALLOW HEAD "$(w Write /repo/specs/029-foo/Analyst.md)"

if ((fails)); then
  echo "$fails case(s) failed"
  exit 1
fi
echo "block-spec-work-on-main: all cases pass"
