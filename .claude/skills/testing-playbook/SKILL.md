---
name: testing-playbook
description: Where a new test belongs, how each workspace's runner is invoked, temp-dir isolation for server tests, and the definition of done for an SDD task. Read before writing tests or checking off a task.
---

# Testing playbook

Verified against source 2026-07-07. If code and this file disagree, trust the
code and update this file. Raw commands live in CLAUDE.md — this covers the
choices and gotchas.

## Where does the test go?

| What you changed | Test file | Style |
|---|---|---|
| Pure logic in `web/src/app/core/` (scheduling, limits, search, stats, templating) | colocated `*.spec.ts` | plain vitest imports, tiny factory helpers, no TestBed |
| Server store / importer / card generation | colocated `*.test.ts` | plain vitest |
| REST routes end-to-end | `server/src/routes/*.integration.test.ts` | real Express + `FileStore` on a temp dir, `fetch` against `app.listen(0)` |

Note the naming split: **`.spec.ts` in web, `.test.ts` in server.** The
runners discover by these patterns; a misnamed file silently never runs.

Prefer the first row: if a behaviour can be expressed as a pure function in
`core/`, put it there and test it there (see [[angular-conventions]]). Model
the test style on an existing neighbour — e.g. `core/daily-limits.spec.ts`
(factory helpers like `card(over)` filling every `Card` field) or
`server/src/routes/notes.integration.test.ts`.

## Server test isolation

Never point a test at the live `data/spanish/`. Two mechanisms:

- Construct the store directly on a temp dir, and kill the write debounce so
  asserts see files immediately:
  `new FileStore(mkdtempSync(join(tmpdir(), 'srs-')), { debounceMs: 0 })`
  (see `notes.integration.test.ts`; `rmSync(dir, { recursive: true })` in
  `afterAll`).
- Code that resolves paths itself (import runner/CLI) honours the `DATA_DIR` /
  `SOURCE_DIR` env overrides from `server/src/paths.ts`.

## Runner facts

- Server: bare `vitest run` (no config file — default discovery of
  `*.test.ts`). Filter by file (`npm test -w server -- transform.test.ts`) or
  by name (`-- -t "pattern"`) for the fast loop.
- Web: `ng test` through the `@angular/build:unit-test` builder — vitest
  underneath, but always invoke via `npm run test -w web`, never `npx vitest`
  in `web/` (the builder wires TS paths and the browser-ish env).
- Both suites: `npm run test` at the root runs server then web.
- Visual capture: `npm run shoot -- <route...> [--vw WxH[,WxH]] [--out dir]`
  (`tools/shoot.mjs`, headless Playwright/Chromium). Needs `npm run dev`
  running (it screenshots the live app at :4200 and fails fast if it isn't up).
  Default viewport 1440×900; full-page PNGs land in the scratch dir and are
  ephemeral (not committed). Id-free routes: `/ /browse /stats /study/all
  /options/opts-default`.

## Definition of done (SDD tasks)

1. When the task's "done when" is testable, write the failing test first.
2. Full root `npm run test` green before checking the task off in STATE.md —
   never finish on a broken build, and never scope the final run to one file.
3. **For UI/visual tasks, additionally screenshot the affected route(s) and
   compare against the target.** With `npm run dev` up, run
   `npm run shoot -- <route> [--vw WxH]` (see Runner facts), then `Read` the
   PNG alongside the target mockup in `specs/{feature}/mockups/`. Log the
   deltas — spacing, alignment, wrapping, and colour vs the `--color-accent-*`
   / surface tokens in `web/src/styles.scss` — and only check the task off when
   they are non-material. This is an **observation/comparison** step, not a
   vitest assertion: it complements item 2's green suite, it does not replace
   it, and it is *not* a pixel-diff (mockups are design targets, not
   pixel-identical renders — Claude reasons about the delta).

## Gotchas

- With `npm run dev` running, `data/spanish/` mutates constantly (debounced
  card saves). Dirty git state there is normal and is not a test failure.
- Forgetting `debounceMs: 0` in a server test makes file-content asserts
  flaky — the ~400ms card-save debounce may not have flushed.
- Scheduling changes: extend the colocated core specs (`sm2.spec.ts`,
  `fsrs.spec.ts`, `lifecycle.spec.ts`, …) — read [[scheduling-domain]] first
  for the unit traps (`due` overloading, permille ease, day numbers).

## Lessons (auto-appended)

Dated entries for domain gotchas that belong next to the rules above, added
during the archive ritual in `specs/STATE.md` (step 2) by whoever closes the
feature. Append-only; humans prune. If a lesson contradicts the body above,
trust the code, then fix both.

Project and process lessons go to `specs/STATE.md` + `specs/LESSONS.md` as
`L-NNN` instead -- that pair is what the pre-push gate enforces (AD-009).

### 2026-10-15 — A spec using the real `OutboxService` must reset its `localStorage` key

(`specs/archive/2026-10-15-024-cross-device-safety`, PR #28 CI failure)

`OutboxService` restores its queue from `localStorage` (`OUTBOX_KEY`) in its
constructor, and an earlier test's drain can persist a retried op there
**asynchronously**, after that test has finished. So a later test that builds a
fresh `OutboxService` can start with a pending op it never created. `App`'s
"does not preventDefault when only conflicts exist" passed every local run and
failed on CI (`preventDefault` called once) purely because CI is slower and the
late write landed first. Reproduced by seeding one op under `OUTBOX_KEY` before
the test.

Rule: any spec that injects the real `OutboxService` (directly, or via `App` /
`CollectionStore`) does `localStorage.removeItem(OUTBOX_KEY)` in `beforeEach`
and `afterEach`. A test asserting something about *empty* outbox state also
sets that state explicitly (`pending.set([])`, `failed.set([])`) and asserts it
before acting, so a leak fails with a clear message instead of a confusing one.
Running the suite again locally does not catch this class — it is timing, not
logic.

### 2026-10-15 — A real `CollectionStore.load()` in a harness enqueues outbox ops of its own

(`specs/archive/2026-10-15-025-conflict-resolver-budget`, harden round 2 C-18)
`_runLoad()` ends with `unburyForNewDay()`, which **enqueues a
`PATCH /collection`** (and a `PATCH /cards/:id` per buried card) whenever
`collection.lastUnburyDay` is behind today — and a fixture `Collection` usually
has no `lastUnburyDay` at all. In any test that drives the real outbox and lets
the real store load, that op lands at the tail of the drain mid-test and throws
off every send count. Return `lastUnburyDay: Number.MAX_SAFE_INTEGER` from the
fake `getCollection`, make every fake `send` answer non-target paths with
`of({})`, and assert the paths the fake actually saw, so a regression shows up
instead of hiding. `conflict-drain.spec.ts` is the worked example.

### 2026-10-18 — `await outbox.drain()` right after `enqueue` on a fresh `OutboxService` can resolve before your ops send

(`specs/archive/2026-10-18-026-drain-reload-reserve`, Step 2)
The constructor starts a boot drain, and `enqueue` starts or chains onto one.
In `outbox.service.spec.ts`, two tests that called `setup()`, enqueued two ops
and then `await service.drain()` saw `drain()` resolve with op 2 still pending.
The cause was coalescing onto the in-flight `drainPromise` (observed with a
debug log, not traced to the line). The spec-025 harness in
`conflict-drain.spec.ts` does not hit this, because it seeds `localStorage`
*before* `setup()` and the boot drain sends everything. If you enqueue after
construction, use the file's real-timer settle
(`await new Promise((r) => setTimeout(r, 10))`) and assert `pending()` is empty,
so an early resolve fails loudly instead of passing on a half-drained queue.
