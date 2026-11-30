# Critic review — 026

## Round 1 (against `Analyst.md`, before `tasks.md`) — 2026-10-18

A fresh read-only critic agent (sonnet) produced the findings below. The
top-level session re-verified the cited lines before folding them in:
`conflict-drain.spec.ts:139-150`, `routes/index.ts:56-75`,
`outbox-ops.ts:19-20`, `collection.store.ts:65,218-222`.

Verdict: **the mechanism holds; there are three must-fix and six should-fix
findings, and all of them are folded into `Analyst.md`.**

| # | Severity | Finding | Resolution |
|---|---|---|---|
| C-1 | MUST-FIX | A1/A3 were hollow: `reviewOp()`'s `body.card` is the same `makeCard` as the load fixture, so "post-review" equals "pre-review" and `next()` serves X either way. | §5 preamble requires a post-review builder (`due = today+10`) against a pre-review fixture. A3's B1 and B2 must differ. |
| C-2 | MUST-FIX | D4 said the ack wins ties, Q3 said the fetched card wins, and no test covered either. `/collection/resume` changes `due` without bumping `modified`. | The comparison is strict `>`, so the fetched card wins ties. A6(c) tests the tie. |
| C-3 | MUST-FIX | The overlay's position relative to `unburyForNewDay()` inside `_runLoad` was unspecified. | The overlay runs right after `cards.set`, before unbury. A6(e) tests this. |
| C-4 | SHOULD-FIX | `loadPromise` clears a microtask after `_runLoad`'s `finally`, so an ack in that gap leaks into the next load. | A private `loadInFlight` flag. The map is cleared at start and in `finally`. The ack is always applied immediately, the larger `modified` is kept, and only fetched ids are overlaid. |
| C-5 | SHOULD-FIX | Q1: the store, not the resolver, should own the ack. It already injects the outbox and owns the load. | D2 rewritten. |
| C-6 | SHOULD-FIX | A throwing handler inside the success `try` would be classified as `'retry'` against the *next* op. | The handler call gets its own nested `try/catch`. A5 asserts `attempts === 0`. |
| C-7 | SHOULD-FIX | Reverting to HEAD makes the new-API tests fail to compile, and an A3 call-spy is vacuous on old code. | A2 names which tests are behavioural. A3 asserts inside the fake `send`. |
| C-8 | SHOULD-FIX | Residual: a drain that stalls after an R1 reload leaves the cards queued behind it stale. | Stated in §3 and given its own Quick Tasks row. A pending-op overlay is a separate design. |
| C-9 | SHOULD-FIX | The D3 matcher was under-specified across op shapes. | Pure `opCardId` helper (A7). A3 adds a variant with a review followed by a bury. |
| C-10 | NIT | The A4 fake needs a PATCH reply that is a card. | Added to the §5 preamble. |
| C-11 | NIT | `unsuspendCard` bypasses the outbox (pre-existing). | Recorded in `## Discovered`. |
| C-12 | NIT | A reverted `lastUnburyDay` re-runs unbury. | Added to the existing Discovered entry. |

**Cleared** (checked and fine; not to be re-litigated):

- Q2: no interleave if the handler is called synchronously
  (`outbox.service.ts:113-118`).
- `Review.rate` is ordered safely (`review.ts:311-328`).
- The review ack equals the optimistic card plus `modified`/`rev`
  (`routes/index.ts:142`).
- `modified` is server-stamped on both sides of D4, apart from `resume`.
- A coalesced `load()` is fine.
- `Review.init`'s reload coalesces safely.
- Existing tests are unaffected: `of({})` replies are ignored, and
  `review.spec.ts` fakes the store.
- The deck and collection exclusions are correctly out of scope.

## Round 2 (against `tasks.md`) — 2026-10-18

A fresh read-only critic agent (sonnet) checked every anchor and traced A1,
A3 and A4 by hand. The top-level session re-verified R-2
(`outbox.service.spec.ts:30-35,139`) and R-11 (`outbox-ops.ts:1,19`).
Verdict: **two must-fix findings, all findings folded into `tasks.md`.**

| # | Severity | Finding | Resolution |
|---|---|---|---|
| R-1 | MUST-FIX | A5 was hollow. The mismatched replies were for cards that are not in the cache, so `applyCard` no-ops on them anyway. | The wrong replies are now *existing* cards with changed `due`. |
| R-2 | MUST-FIX | Step 2's tests seeded ops before `setup()`. The boot drain would send them before the mocks were set. | Real timers, then `setup()`, then mocks and handler, then `enqueue` (the file's ~l.139 pattern). |
| R-3 | SHOULD-FIX | A `let seen` assigned only inside a callback narrows to `never`. | `const seen: Card[]`. The destructuring form for `store` is spelled out. |
| R-4 | SHOULD-FIX | The extra `rev` assertion in "existing replies" was unknowable and could not fail. | Dropped. The original assertions only. |
| R-5 | SHOULD-FIX | `midLoad` relied on a Subject plus microtask counting. | `ReplaySubject(1)`. `applyServerCard` runs right after `load()` (the flag is set synchronously). |
| R-6 | SHOULD-FIX | Step 2's grep count was 4; the real count is 3. | Fixed. |
| R-7 | SHOULD-FIX | Step 7's stash recipe was fragile. The suggested `checkout HEAD` restore would destroy uncommitted work. | `cp` backup, then `git show main:`, then copy back. "Commit nothing" until Step 9. |
| R-8 | SHOULD-FIX | Step 3's sed one-liner was opaque. | Edit, test, Edit back, grep. |
| R-9 | NIT | The real outbox's ops leaked to `localStorage` across tests. | `localStorage.clear()` in `beforeEach` and `afterEach`. |
| R-10 | NIT | Test (d)'s mock sequencing was not stated. | Explicit `mockReturnValueOnce` order. |
| R-11 | NIT | The "after `classify`" anchor was misleading. | "End of file", plus the exact import line. |
| R-12 | NIT | `grep -c` exits 1 when the count is 0. | `|| true`. |
| R-13 | NIT | The `typeof` check in `onAck` was redundant. | `Partial<Card> | null`. |

**Cleared:**

- All code anchors exist verbatim, and `CollectionStore` has no constructor.
- The Step 6 helpers and signatures match.
- A1, A3, A3-variant and A4 are genuinely red on old code: `start('d1')`
  succeeds, and no `daily` tally hides X.
- Test (e) discriminates the overlay order.
- The only fake `OutboxService` (`review.spec.ts:199`) is paired with a fake
  store.
- There is no `no-console` lint rule, and constructor bodies are allowed.
- The test-count arithmetic is right.
