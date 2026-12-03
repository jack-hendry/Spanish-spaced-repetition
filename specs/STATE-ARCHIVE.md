# STATE — archive

Overflow for `STATE.md`. When that file gets unwieldy (~300 lines), old
`AD` (decisions) and `B` (blockers) entries and closed Quick Tasks move here.
`python3 tools/state_rotate.py --apply` does the move; the pre-push hook only
ever runs `--check`.

Rules:

- **Lessons (`L-NNN`) never move here.** They are permanent and stay in
  `STATE.md`.
- Numbers are preserved exactly — moving an entry never renumbers it.
- A moved entry leaves a one-line stub in `STATE.md` pointing here, so a
  citation like "supersedes AD-004" is always resolvable.
- Superseded decisions are moved here, not deleted. The reasoning that turned
  out to be wrong is the most useful part of the record.

## Decisions

(nothing rotated yet)

**AD-001 — Scheduling lives in the frontend; the server never computes it.**
(back-filled 2026-08-26, foundational — predates `specs/`) SM-2 and FSRS math,
the study queue, daily limits and burying all live in `web/src/app/core/`. The
server owns *card structure* (which cards exist for a note) and persistence,
nothing else. The review loop is one round-trip: the SPA rates a card, the
chosen `Scheduler` produces a new card state + a `RevlogEntry`, and both POST
to `/api/review` together. Consequence: scheduling behaviour is added in
`core/`, and the server changes only if the on-disk shape changes.

**AD-002 — Re-import identity is a hash of `(bookSlug, Card_ID)`.**
(back-filled 2026-08-26, `archive/2026-07-06-002-…`) Note `guid`s are derived
deterministically rather than generated, so re-running the importer over the
same source reconciles notes and cards **in place** and preserves their
scheduling state. Verified end-to-end in 002 T007: a second converter +
`npm run import` pass reused the same deck id and left 3638 cards and guids
unchanged. This is why the content pipeline can be re-run safely at any time,
and why changing the identity derivation is a data-loss-class change.

**AD-003 — `card.due` is overloaded by queue, and learning `due` is epoch
MILLISECONDS.** (back-filled 2026-08-26, `archive/…-004` Discovered → fixed in
`…-006` T011) `new` → a position index (time-independent); `learning` /
`relearning` → epoch **milliseconds** (`ctx.now + delayMin * 60_000`, compared
against `ctx.now = Date.now()`); `review` → a day number. The doc-comment in
`server/src/models/index.ts` and the `scheduling-domain` skill both said
"epoch seconds" for over a month while every scheduler and consumer used ms.
Trust the code. See **L-001**.

**AD-004 — Dispatch on `card.type`, never `card.queue`.**
(back-filled 2026-08-26, `archive/2026-07-09-006-…`) `queue` becomes
`'suspended'` on suspension, which **erases** the review/learning distinction;
`type` (`new`/`learning`/`relearning`/`review`) is unaffected. Any per-queue
rule keyed on `queue` therefore silently mistreats suspended cards — in 006's
case a suspended review card would not have been due-shifted like its
non-suspended counterpart, and would have been wrong the moment it was
un-suspended.

**AD-005 — Pause shifts `due` once on resume, and resume writes cards before
clearing `pausedAt`.** (back-filled 2026-08-26, `archive/2026-07-09-006-…`)
FSRS derives elapsed time as `ctx.today - (card.due - card.interval)`, so
shifting `due` forward by the paused duration makes elapsed-time math, interval
spacing and FSRS decay all come out right with **zero** changes to
`todayNumber()`, `ReviewContext`, or anything under `core/scheduling/` — no
"second clock". `POST /api/collection/resume` writes the card updates first and
clears `pausedAt` second, because that is the recoverable failure direction: a
crash between the two leaves `pausedAt` set with cards already shifted, and the
client retries from the same unchanged `pausedAt`. Payloads carry absolute
`due` values, not deltas, so re-applying converges. The reverse order looks
resumed with cards unshifted and leaves no signal to retry — explicitly
forbidden.

**AD-006 — Deck colours derive from a deck-name hash and are never persisted.**
(back-filled 2026-08-26, `archive/2026-07-07-003-…` Q3) `deckColor(name)` is a
djb2 hash → `hsl(hue, 65%, 55%)` in `web/src/app/core/deck-color.ts`. Adding a
`color` field to `Deck` would have been an on-disk shape change (and therefore
a server change) for a purely presentational affordance. Deterministic per name
is enough; the cost is that renaming a deck recolours it.

**AD-007 — `todayNumber` may be changed by 010, and its ≤1-day transition is
accepted, never migrated.** (2026-08-15, `specs/archive/2026-09-02-010-day-rollover-anchoring`)
007 explicitly deferred the root cause and declared changing `todayNumber`
a non-goal; 010 reverses that for this one feature. Day numbers exist in two
populations with different lifetimes — **derived at render time** from epoch-ms
(streaks, forecasts, heat, optimizer histories; these self-correct) and
**persisted** (`card.due` for review cards, `deck.daily.day`,
`collection.lastUnburyDay`; these do not). The correction comes solely from
moving where the boundaries fall. No step may re-base the persisted set, and no
artificial origin offset may be added to keep today's integer at 51 — that
would preserve the stale `deck.daily.day` match and leave the reported bug
unfixed.

**AD-008 — `specs/STATE.md` is the project memory; root `STATE.md` is a run
marker only.** (2026-08-26, migration) Two files named STATE.md is a real cost,
paid deliberately: the root one exists because
`.claude/hooks/enforce-haiku-tasks-pretooluse.sh` greps the **repo root** for
`## Executing: <spec-dir-name>`, and a hook that greps project memory would fire
on any incidental mention. Keeping the marker in a file with nothing else in it
is what makes the signal unambiguous. See **L-004**, **L-005**.

**AD-009 — Adopted habit_tracker's harness shape; retired the `/feature` +
`/resume` pipeline.** (2026-08-26) The old harness used `specs/NNN-slug/` with
`SPEC`/`PLAN`/`STATE`/`CRITIQUE.md`, four subagents, two slash commands and one
Stop hook, and routed models by a planner-assigned `Complexity:` rating. It is
replaced by: `Analyst.md` / `tasks.md` / `CriticReview.md` per
`specs/<feature-name>/`; a repo-wide `specs/STATE.md` + `specs/LESSONS.md` +
`specs/STATE-ARCHIVE.md`; per-step `Model:` fields (`haiku` / `sonnet` /
`top-level`, **never `opus`**); two PreToolUse hooks and one UserPromptSubmit
hook; and a `clean-table-check.sh` pre-push gate mirrored in CI. Why: the
enforcement layer is the part the old harness lacked entirely — its single Stop
hook asked for a STATE.md update and nothing checked archives, lesson
correspondence, memory size, or who was allowed to write what. The top-level
session now orchestrates directly; the `Model:` field replaces `resume.md`'s
complexity routing, and putting it *in the step* makes an absent one a visible
defect rather than a silent inherit of the session model. Cost, accepted: the
nine archived specs keep the old filenames (see Quick Tasks).

**AD-010 — A stale persisted `card.left` is clamped once, at the source, by one
shared helper — not guarded at each call site.** (2026-08-26,
`specs/012-clamp-learning-steps-nan-due`, from audit B1) `card.left` is
persisted; the steps array it indexes comes from deck options the user can edit,
so shortening that array left `card.left > steps.length` and the `good` branch
of all four `previewLearning`/`previewRelearning` functions read `steps[-1]` →
`undefined * 60_000` → `due: NaN`. The fix is `clampLeft(left, stepCount)` in
`web/src/app/core/scheduling/learning-steps.ts`, called at exactly the four
points where `curLeft` is first derived from `card.left` (`sm2.ts` ×2,
`fsrs.ts` ×2). Clamping into `[1, stepCount]` makes every downstream
`steps[...]` index valid *by construction*, so no second, downstream clamp is
added and `StudyQueueService` needs no change. **Why one shared helper rather
than four inline `Math.min`/`Math.max` expressions:** the audit found this bug
duplicated verbatim across `sm2.ts` and `fsrs.ts` — which is what you get when
one is written by copying the other. Four inline clamps would have re-created
exactly the condition that produced the bug. The *why* now lives in one doc
comment, in one place. Accepted residual risk: nothing forces a future fifth
`previewX` to call it, and the helper's unstated precondition is
`stepCount >= 1` (guaranteed today by the `steps.length ? … : [1]` guard at each
call site). See the `scheduling-domain` skill's 2026-08-26 lesson.

**AD-011 — Hardening is the default; `DEV_MODE=1` is the only opt-out.**
(2026-08-27, `specs/013-server-hardening`, D2) Supersedes the usual
`NODE_ENV === 'production'` shape, which was the spec's first proposal. Under
`NODE_ENV`, a *forgotten* environment variable yields the **insecure** state —
the exact failure this spec exists to prevent, and one that boots
"successfully" so nothing surfaces it. Inverting it means a forgotten variable
yields the secure state, and the insecure mode requires someone to have asked
for it by name. The second-order benefit is the one that actually decided it:
the hardened path is now what runs by default, so **the default is what gets
tested**. `server/src/config.ts` therefore contains no `NODE_ENV` branch at all,
and the step's "Done when" greps for exactly that (`grep -c NODE_ENV` → `0`) so
the old shape cannot creep back in later.

**AD-012 — A hardened server with no credentials refuses to boot.**
(2026-08-27, `specs/013-server-hardening`, D3) `loadConfig` throws `ConfigError`
when hardened and `AUTH_USER`/`AUTH_PASSWORD` are not both set; `index.ts`
catches it, logs `refusing to start: …` and exits 1. The two rejected
alternatives fail in the same way: serving unauthenticated *is* the breach, and
generating a random password nobody knows produces a machine that is up but
unreachable. A misconfiguration should be a **failed boot, not a silently wrong
one** — the same shape as the Phase 1 empty-volume sentinel.

**AD-013 — `express.json` is mounted *after* auth, deliberately.**
(2026-08-27, `specs/013-server-hardening`, §2.3) Order in `server/src/app.ts` is
`trust proxy → forceHttps → helmet → rate limit → basicAuth → express.json →
routes`. With the body parser after auth, an unauthenticated request never has
its body parsed at all, which is what demotes the body-size limit from a
security control to a tuning decision. That ordering is the substantive content
of the file and prose alone would not survive a refactor, so the step pins it
with a `grep -n` that must print `basicAuth` < `express.json` <
`app.use('/api'` in strictly increasing line order. Two more things there look
like bugs and are not: `trust proxy` is `1`, not `true` (express-rate-limit
rejects a permissive setting with `ERR_ERL_PERMISSIVE_TRUST_PROXY`, since it
would let a client spoof its IP and defeat the limiter), and the HTTPS redirect
exempts loopback — without which every local verification command gets a 308.

**AD-014 — `POST /api/import` is not registered when hardened, rather than
gated behind a check.** (2026-08-27, `specs/013-server-hardening`, §2.6)
`buildRouter(store, { allowImport })` defaults to `false` and registers the route
only when explicitly opted in; `createApp` passes
`allowImport: !config.hardened`. The route calls `runImport` →
`store.replaceAll(...)`, a whole-store rewrite with no undo, and there is no
legitimate reason to run it against a deployed instance — imports happen on the
desktop, against the desktop's data dir. A route that does not exist cannot be
reached by a mistake, a bug, or a leaked credential, and its 404 is
indistinguishable from any other unknown path, so it does not advertise that a
gated admin route exists.

**AD-015 — `GET /api/health` is anonymous, and is the only such route.**
(2026-08-27, `specs/013-server-hardening`, §2.2) Registered before every piece of
hardening middleware. Fly's HTTP health checks cannot present credentials, and a
check that 401s marks the machine unhealthy forever. It returns exactly
`{ ok: true }` and must never be extended to report store contents, counts,
versions or paths — it leaks liveness and nothing else. This is the one
deliberate hole in "auth in front of everything", recorded as such rather than
buried. Worth revisiting at Phase 1 whether a Fly **TCP** check would close it.

**AD-016 — `tasks.md` steps carry a mandatory `**Status:**` field, and durable
findings are promoted into `STATE.md` as they happen, not saved for archive
time.** (2026-08-27, `specs/014-spec-continuity`) Motivated by resuming
`specs/013-server-hardening` mid-run: with no per-step marker, resuming after
a session runs out of budget meant re-deriving progress from scratch —
grepping the codebase for what each step should have created, one step at a
time (~10 tool calls before any real work could resume). `specs/TEMPLATE.md`
now documents `**Status:** not started | in progress | done (<date>,
<evidence>)`, mandatory like `Model:`, with the same shape of grep-based gate
documented (not yet hooked up — a follow-up). A resuming session trusts the
marker to find *where* to resume, then re-verifies only that one boundary
step's Done-when — the checkpoint pattern at single-step grain instead of
every-4-steps. Paired with Rule 6 (above, in "Rules for this file"): the
Archive ritual's step 2 changed from "add the `AD`/`L` entries" to "confirm
they're already here," because `specs/013-server-hardening/CriticReview.md`
already held real, verified decisions that would have been invisible to any
future session had that spec been abandoned before archiving — see
`specs/014-spec-continuity/Analyst.md` §1 for the concrete incident. Archived
2026-08-27 to `specs/archive/2026-08-27-014-spec-continuity/` — this entry
and `L-009` below were already recorded before the archive move, confirming
Rule 6 rather than adding anything new at archive time.

**AD-017 — A worktree is removed when its branch merges, and any pre-existing
worktree is checked against its own `HEAD` before anything is committed from
it.** (2026-08-27, discovered while resuming `specs/014-spec-continuity`)
`worktree-spec-memory-tracking` was merged into `feature/SSD-habit-tracker-algined`
(PR #5) and on into `main` (PR #6), but the worktree was kept. Its branch ref
moved to the merge commit `9cb0e05` without the checkout being refreshed, so
the index and working tree stayed byte-identical to `228360b` — the pre-013
state. `git status` there showed a 24-file phantom revert, including staged
deletions of `server/src/app.ts`, `server/src/config.ts`,
`server/src/middleware/auth.ts` and all of
`specs/archive/2026-08-27-013-server-hardening/`. A commit from that worktree
would have landed as a clean revert of everything AD-011–AD-015 describe.
Two rules, because one does not cover the other: **(1)** when a branch merges,
`git worktree remove` it — not `rm -rf`, which leaves `.git/worktrees/<name>/`
behind and a phantom row in `git worktree list` until someone runs `prune`;
`git worktree unlock` first if it is locked — then `git branch -d` the branch
too, since removing a worktree leaves its ref behind and `-d` refuses if it
turns out not to be merged. **(2)** on entering any worktree
this session did not just create, `git diff --cached --quiet` must succeed
before anything is committed from it. The creation side needs no rule:
`worktree.baseRef` is unset, so `EnterWorktree` already branches from
`origin/main`. Note that merging is the *occasion*, not the mechanism — a
moving ref is — so rule (2) is what covers the unmerged case, and it is not
hypothetical: this same worktree branched from `30d1eea` and sat there while
`011c0c0` landed on the sibling branch, stale-based long before PR #5. See
L-010.

**AD-018 — ESLint is adopted, report-only, with the full ruleset from day one;
the CI gate is deferred to a directory-at-a-time rollout.** (2026-08-28,
`specs/016-lint-audit`, Phase 0 of `specs/015-typescript-lint-rollout`)
**Supersedes the 2026-08-28 Quick Tasks position** ("ESLint was considered and
deliberately skipped: both tsconfigs already run `strict: true`, so `tsc`
covers most of what a linter would catch"). That reasoning holds for the
*general TypeScript* half and is why this is not urgent — it does not hold for
the house-style half, which is the gap that reopened the question: `strict:
true` cannot check a single rule in `.claude/skills/angular-conventions`, and
those are the rules a model reaching for training-data Angular is most likely
to break. One root flat config (`eslint.config.mjs`), dependencies and scripts
at the root, following the Prettier precedent set the same day. Not wired into
`ci.yml`: a directory joins the gate once it is already clean, never before —
the same `include`-list discipline `ruff.toml` uses, for the same reason, that
a job red from its first run teaches everyone to ignore it. Baseline: **254
violations across 51 files**, attributed to Phase 1 (121), Phase 2 (31) and
Phase 3 (102), summing exactly. Notably **140 of the 254 are in test files**,
so whether to relax type-checked rules for `*.spec.ts`/`*.test.ts` is a real
decision Phases 1 and 3 now get to make with a number in hand rather than by
default. Two upgrade constraints fell out and are recorded in the roadmap's
Discovered log: the root must pin `typescript` (an unconstrained
`typescript: "*"` peer from `angular-eslint` otherwise resolves to 7.x), and no
`typescript-eslint` release supports TypeScript 7 yet.

**AD-019 — A spec's durable artifact lives in the folder that outlives the
spec, not in the spec folder.** (2026-08-28, `specs/016-lint-audit` D6) The
lint inventory is written to `specs/015-typescript-lint-rollout/INVENTORY.md`
— the *roadmap's* folder — rather than to the spec that produced it. Two
reasons, and the second is the reusable one. First, Phases 1–4 consume it, so
its lifetime is the initiative's, not this spec's. Second, **the archive
ritual's 20 KB gate collides with exactly this class of artifact**: a detailed
inventory is valuable *because* it is detailed, and `scripts/clean-table-check.sh`
refuses a push adding any file over 20 KB under `specs/archive/`. Putting it in
the spec folder would have forced a summarise pass over the one file whose
value is its detail, at archive time, by someone who no longer remembers which
rows mattered. Keeping it outside the archiving folder removes the conflict
instead of trading against it. Generalises: when a spec produces something later
work depends on, ask which folder's lifetime matches the artifact's, and put it
there — the spec folder is for the spec's own reasoning.

**AD-020 — A lint ruleset is calibrated against the codebase before it is
enforced; loosening on evidence is part of adoption, not a retreat from it.**
(2026-08-28, `archive/2026-08-31-017-lint-phase1-web`, Phase 1 of
`archive/2026-08-31-015-typescript-lint-rollout`, D1–D4) Phase 0 adopted the **full** ruleset
report-only, so Phase 1's first act is calibration, not remediation: sort every
violation class into *the code is wrong* or *the rule is miscalibrated here*.
Three of 25 rules were the latter and carried 139 of 254 violations. `eqeqeq` →
`{ null: 'ignore' }` (every hit was the `x != null` idiom; the compliant fix is
a live bug — L-014). `restrict-template-expressions` → `{ allowNumber: true }`
(all 43 hits were `${aNumber}`; `strictTypeChecked` sets `allowNumber: false`,
typescript-eslint's own default is `true`). Five rules off for `*.spec.ts` only,
each whose premise fails in a test. Result: 254 → 115, no code edited, four
directories immediately gateable.

What keeps this from being score-gaming is the counter-example:
`strict-boolean-expressions` was **not** relaxed though it would have cleared 11
more free — the roadmap names it, its hits are genuine, and one
(`review.ts:135`) was a real finding. The test is whether the change makes the
rule describe this codebase's conventions more accurately, or just makes the
number smaller.

Corollary: **calibration is global, a phase's file list is not.** The same edits
drop Phase 2 31 → 5 with no scheduling file reviewed. A relaxation removes a
*report*, not a defect — but it removes the prompt to look, so Phase 2 keeps its
full list (widened to 16 files, see AD-018) and reviews files, not residual
hits; recorded in `INVENTORY.md` so the drop never reads as progress.

**AD-021 — Phase 2 (scheduling-core lint fixes) changed no ESLint rule and
added no `eslint-disable` comments; the CI gate widened from 13 paths to a
single directory.** (2026-08-31, `archive/2026-08-31-018-lint-phase2-scheduling/`, all 14
steps completed) Phase 2 was pure remediation: 24 violations across 7 files
fixed by hand, no rule or calibration modified. Of its 17 zero-violation files,
the **five** doing `card.due`/day-number arithmetic were read against
`scheduling-domain` (2 docs/dead-code findings, recorded not fixed); the other
12 were confirmed clean and gated, not audited. The CI gate
`npm run lint:ci` moved from an incremental path list in `package.json` to
`eslint web/src` — which also picks up nine files Phase 1 never gated (they were
clean from the start and never had violations to remediate). A green exit code
from the script cannot prove the gate's scope changed, only that everything it
already covered is clean; the change is asserted on script text, not behavior
(see L-015).

**AD-022 — Phase 4 closed `specs/archive/2026-08-31-015-typescript-lint-rollout/ROADMAP.md`: the
CI gate is now the full repo (`eslint .`), and `eslint.config.mjs`/
`tools/shoot.mjs` were clean the moment they got a ruleset at all.**
(2026-08-31, `archive/2026-08-31-020-lint-phase4-full-gate/`, all 5 steps completed)
`lint:ci` moved from `eslint web/src server/src` to `eslint .`. The only two
JS/TS-family files at the repo root and in `tools/` — previously excluded by
name in `eslint.config.mjs`'s own `ignores` array — got a new config block
(`js.configs.recommended` plus four hand-declared Node globals; no
type-checked preset applies since neither file is covered by any
`tsconfig.json`) and carried **zero** violations under it, so this phase was
pure CI-gate config, not remediation. 280 tests, the build, and
`format:check` unchanged throughout. Of the roadmap's four inherited open
questions, one is now a closed decision rather than deferred work:
`web/src/index.html` stays outside the gate because it is the Angular CLI's
static host shell (no bindings, no directives), not a component template —
`angular-eslint`'s `templateRecommended` ruleset, which the existing
`web/src/app/**/*.html` glob applies, has nothing in it to check there. The
other three (`noUncheckedIndexedAccess`, test-file
`no-unsafe-*`/`no-explicit-any`, `templateAccessibility`) remain
deliberately open — no new evidence surfaced in this phase to reopen any of
them.

**AD-023 — Phase 3's `no-unnecessary-condition` sites in `server/src` were
all "type is lying," never "guard is dead," and the importer refactor was
proven byte-identical over the real corpus rather than trusted on its unit
tests.** (2026-08-31, `archive/2026-08-31-019-lint-phase3-server/`, all 11
steps) `server/src` 41 → 0; repo-wide 254 → 0 across all four phases. All
four `no-unnecessary-condition` violations were fixed by narrowing types
(three `req.body` casts, one array-index chain `noUncheckedIndexedAccess`
being off types as always-present), never by deleting a guard.
`import/transform.ts`'s complexity fix (`walk` split into
`buildNote`/`buildCard`) was verified by negative-controlled differential
testing over the real 3,638-card corpus, not by its 9 unit tests alone.

**AD-024 — Day numbers are local calendar days from the study day of
`created`, and the one-day reinterpretation of persisted values was accepted
rather than migrated.** (2026-09-01, `specs/archive/2026-09-02-010-day-rollover-anchoring`, all 8 steps)
`todayNumber` no longer subtracts `collection.created` as a raw epoch instant —
that anchored the daily rollover to `created`'s *time of day* (14:20:35 local
on the live store) instead of `dayCutoffHour`:00, which is why the daily
new-card allowance would not renew. It is now
`studyDayIndex(now) - studyDayIndex(created)`, where `studyDayIndex` shifts by
local **wall-clock** hours and reads the resulting calendar date, so day 0 is
the study day containing `created` and the boundary is exactly
`dayCutoffHour`:00 on every date, DST included. Three consequences worth
keeping: (1) **nothing on disk was rewritten** — no `card.due`, no
`collection.created`, no migration, no schema bump; the correction is purely a
change in where the boundaries fall, and the resulting <=1-day reinterpretation
of persisted values is the accepted cost. Adding an origin offset to keep
today's integer stable was explicitly rejected, since that would preserve the
stale `deck.daily.day` match and leave the bug unfixed. (2) The two schemes
differ **only** inside a daily window from `dayCutoffHour`:00 to `created`'s
time-of-day (04:00:00-14:20:35 here); outside it they are equal, so the whole
transition is a no-op unless the app is first opened inside that window.
Measured on the live store at the time of the change: day 68 -> 69, one deck's
`daily {day: 68, newStudied: 20}` tally discarded (the fix), 84 of 611 review
cards surfacing early once, and one extra `unburyForNewDay` pass over 78
`schedBuried` cards. (3) `heatDateKey` was deliberately **not** touched — it
shifts by absolute hours, so over all of 2026 the two place their boundaries
differently on exactly 4 minutes, all on the two DST-transition days. That
divergence is documented in the code and in `scheduling-domain`; consolidating
the two schemes behind one helper is left as a separate task. This closes the
work 007 deferred (its Open question 1 and its non-goal "changing `todayNumber`
itself"). See **L-018**.

**AD-025 — Fly is the source of truth for scheduling state; the repo is a
lagging replica.** (2026-09-17, `archive/2026-09-17-021-fly-deploy` D0) Once Fly writes to its own
volume there are two live writers to the same logical state, and git is no
longer one of them. Chosen: **Fly-as-source**, with
`tools/pull-fly-state.sh` pulling the seven state files into `data/spanish/` so
the existing git-rollback workflow keeps working, lagged by the pull interval;
`tools/push-fly-state.sh` is the reverse path for restore and refuses to run
without `--yes`. Media is excluded from both (252MB, regenerable). Consequence:
**a local edit to `data/spanish/` is not authoritative and is overwritten by
the next pull** — the `git checkout -- data/spanish/` habit in CLAUDE.md L-002
now means "discard a dev-server artefact", never "restore the real state".
Decided in Phase 1 rather than Phase 2 as the roadmap planned, because the seed
and restore scripts could not be written without knowing which side wins.

**AD-026 — The empty-store sentinel checks file *content*, and checks two
files.** (2026-09-17, `archive/2026-09-17-021-fly-deploy` §1, C2/R5)
`FileStore.init()` treats an empty data dir as "seed a fresh collection", so a
failed volume mount silently starts a blank app and then persists blank state.
`server/src/store/sentinel.ts` turns that into a failed boot, and two design
points are load-bearing: **(1) content, not existence** — `init()` *creates*
`cards.json` as `[]` whenever absent, so an existence check would disarm itself
on the first seeded boot; **(2) `notes.json` as well as `cards.json`** — an
interrupted or alphabetical upload lands `cards.json` first, which is the most
likely partial-seed shape and is invisible to a cards-only check. The escape
hatch `ALLOW_EMPTY_STORE=1` exists for the one chicken-and-egg boot that seeds
an empty volume; it is passed transiently via `fly deploy --env` and **must
never be committed to `fly.toml`**, which would permanently disarm the guard.
Every throw names the absolute path *and* the literal `ALLOW_EMPTY_STORE`, so
the operator learns the escape hatch from the failure itself.

**AD-027 — Retention is three layers with different depths; the 6-hour cron
interval *is* the loss window.** (`archive/2026-09-18-022-backup-and-restore`
D5/D6, Steps 7/8/16, 2026-09-17) Cadence and retention are the same question, so they get one
answer. `backup.yml` runs `0 */6 * * *`, so **a total Fly loss costs at most
~6 hours of reviews** (plus GitHub cron's best-effort lateness). Measured
against real volume — 30 active study days in the 73 from 2026-07-06, median
118 reviews on an active day, max 263 — that ceiling is a fraction of one
session, where a 24-hour window would have admitted a whole one. Which layer
answers which failure:

| Layer | Depth | Survives losing Fly? | Answers |
|---|---|---|---|
| **git history** (the backup commits) | unbounded — every commit ever | **yes** — the only layer that does | deep rollback; a bad write that was faithfully backed up |
| **Fly volume snapshots** | ≤ **5 days** (`Snapshot retention: 5`) | **no** — lives on Fly | fast rollback, cheap and quick |
| the volume itself | none — it is the live writer | no | *nothing*; it is not a backup |

Snapshots were measured, not assumed: zero existed at Step 16 (volume 19h
old); the first appeared 2026-09-17. So the roadmap's "snapshots remain
unconfigured" was wrong on configuration and, until then, right on outcome.
They never satisfy "at least one copy off Fly" — they do not survive losing
the account, a billing termination, or an org-wide mistake.

**Two silent-failure modes are accepted and made visible, not engineered
away** (D6). (1) GitHub auto-disables scheduled workflows after **60 days of
repository inactivity** — which interacts with A3, because no-op runs
deliberately commit nothing, so a study break longer than 60 days with no
other push could disable the backup. GitHub emails the repository owner when
it does; **that email is the designated signal**, so it must not be filtered.
(2) The **Fly token expires** — the default is 175,200h (20 years), and a
deliberately shorter expiry shrinks the leak window but guarantees an
eventual silent stop. The token's dates are queried from Fly, never recorded
here (D7), because a written-down expiry drifts. Neither mode is detected by
the workflow itself: a backup that has stopped running produces no failure
notification, only an absence.

**What no cadence fixes:** a review lost *in flight* never reaches Fly, so no
backup interval recovers it — Phase 3's residual risk.

**AD-028 — The backup workflow wakes production with an anonymous HTTP request
and never stops it; CI's Fly token holds no machine permission.**
(`archive/2026-09-18-022-backup-and-restore` Steps 6c/7, user decision,
2026-09-18; amends A11)
`fly machine start` and `fly machine stop` both require a **machine lease**,
and the narrow `ssh`-scoped token from Step 5 cannot take one — it
authenticates fine (`fly machine list` works) and then fails
`failed to obtain lease: ... unauthorized`. The three ways out were a deploy
token, an org token, or dropping the lease requirement. **Chosen: drop it.**
`backup.yml` now wakes the machine with `curl -f .../api/health` -- `fly.toml`'s
`auto_start_machines = true` / `min_machines_running = 0` means any HTTP request
wakes it, and `GET /api/health` is this app's one deliberately anonymous route
(AD-015) -- and has **no stop step at all**. The workflow contains no
`fly machine` call.

What was gained: CI's secret needs no machine scope, so its blast radius
*shrank* rather than grew -- the same reasoning as pinning the `setup-flyctl`
action to a SHA. What was paid: the machine's end state is **inferred from
measured auto-stop behaviour, not commanded**. Measured twice -- 539s after an
`sftp`-only wake (Step 6), and 413s after the scheduled run of
2026-09-18T12:05Z (Step 19, read from the machine's own event log:
`start` 12:05:49Z, `exit requested_stop=true` 12:12:42Z). Operative claim:
"Fly reclaims it in well under 15 minutes", never a constant.

**This is a third accepted silent-failure mode, alongside AD-027's two:** if
Fly changes its auto-stop policy the machine stays up and nothing here notices
-- auto-stop is Fly's behaviour, not something CI can test. The cost if it
happens is idle-machine time, not lost data. If an explicitly commanded stop is
ever wanted, the replacement is a **deploy** token (`fly tokens create deploy`),
which must first be shown to permit `fly ssh sftp` -- the pull script depends
on it.

**AD-029 — The review outbox persists to `localStorage` (not IndexedDB) for
its synchronous write, and FIFO with one in-flight op is a correctness
requirement, not an ordering nicety.** (`specs/archive/2026-10-11-023-review-
outbox`, D2/D4, 2026-09-18/2026-10-11; closes Phase 3 of
`specs/011-mobile-remote-access/ROADMAP.md`)
`OutboxService.enqueue()` must persist **before it returns**, synchronously,
so a tab killed the instant after a card is rated still has the op on disk —
an `IndexedDB` write is asynchronous and cannot give that guarantee without
also blocking on it, which defeats the point of a non-blocking `rate()`
(D3). FIFO with a single in-flight request is required because an outbox op
carries an *absolute* card state (post-scheduling `due`/`interval`/`ease`),
not a delta — replaying two ops for the same card out of order resurrects the
older state. `RevlogEntry.id` doubles as the op id so the client's queue key
and the server's dedupe key (`FileStore.appendRevlog`, A3) are the same value
by construction.
A5 (the study route refusing to start with pending ops) took two tries to
land safely: a `drain()` coalescing branch that bypassed its own scheduled
backoff, then — found only by a second round of manual re-verification with
temporary console instrumentation — an unrelated `this`-binding crash in
`getRetryDelay()` (extracting `HttpHeaders.get` into a bare variable detaches
it from `this`) that silently rejected the promise `Review.init()`
unconditionally awaited. Neither was caught by the existing test suite because
every mocked error used a plain object for `headers`, never a real
`HttpHeaders` instance — see L-029.

**AD-031 — The `FileStore` in-flight-write fix shipped inside spec 024, not as
its own spec.** (`specs/archive/2026-10-15-024-cross-device-safety` Step 8 + `## Discovered`, user
decisions 2026-10-11 and 2026-10-14)
`scheduleFlush` deleted its `pending` entry before starting a `void`-ed atomic
write, so `flushAll()` could not await a write already in flight; seven server
test files using `debounceMs: 0` were exposed to an intermittent `ENOENT`
(L-033). Fixed by tracking in-flight writes in an `inFlight` map (identity-guarded
clear) that `flushAll()` and `saveCards()` both await; `index.ts`'s shutdown now
wraps `flushAll()` in try/catch, because it can now reject and would otherwise
hang SIGINT/SIGTERM before `server.close`. Persistence-layer work is normally
sized Large on its own (CLAUDE.md), but splitting it out would leave 024's new
server tests intermittently red, it is small, and it was green over 10+
consecutive runs. In production it is benign-to-better: it also closes a restart
window where an in-flight card write could be cut off. Deployed as release v6
(2026-10-14). Lands as its **own commit** on the 024 branch so history shows it
as a distinct change.

## Blockers

(nothing rotated yet)

## Quick Tasks

(nothing rotated yet)
