# 026 — An acknowledged review must never be re-served

**Size: Large.** It touches the study loop's card cache, the outbox, and the
conflict path. Anything that decides whether a card looks due is at least
Large (CLAUDE.md sizing rule). It closes the Quick Tasks row dated 2026-10-15,
"**Open:** a mid-drain reload can re-serve, and double-schedule, an
already-answered card" (spec 025 C-2), with one stated residual (§3).

Skills read: `scheduling-domain`. Before writing code: `angular-conventions`,
`testing-playbook`. Harden round 1 is in `CriticReview.md`; every finding
there has been folded in below.

## 1. Problem

The client's card cache (`CollectionStore.cards`) can hold a card's
**pre-review** state after the server has already stored the review. When
that happens, `StudyQueueService.next()` serves the card as due again. The
second answer sends the stale `expectedRev`, the server answers 409, and
`ConflictResolver` re-applies the second rating on top of the first. The card
ends up **reviewed twice**, with two revlog rows.

There are two ways the cache goes stale:

- **R1, a mid-drain reload.** On a 409, `ConflictResolver.resolve()` calls
  `store.load()` (once per pass, AD-032). That replaces every card with server
  state, so any card whose op is still queued *behind* the conflict reverts to
  pre-review. When those ops later return 200, `OutboxService._runDrain()`
  discards the response (`outbox.service.ts:113-118`).
- **R2, a load racing a drain.** The outbox drains at boot and on the
  `online` event, possibly while `App` or `Review.init()` is running
  `store.load()`. If the server answers `GET /cards` before it handles the
  queued `POST /review`, the loaded card is pre-review. Applying the ack
  before `cards.set(...)` does not help, because `cards.set` overwrites it.

`Review.init()` reloads only `if (pendingCount() > 0)` at init time, so it
misses a drain that already finished or one that runs mid-session.

Facts verified in source (2026-10-18; re-verified by the critic):

1. `POST /review` returns the stored card on 200, both for a fresh apply and
   for the D5 replay (`server/src/routes/index.ts:130,145`). The fresh apply
   stores `{ ...card, modified: Date.now(), rev }` (l.142). The review ack is
   therefore the optimistic card plus server `modified` and `rev`.
2. `PATCH /cards/:id` also returns the stored card (l.106). Bury and suspend go
   through it (`collection.store.ts` `burySiblings`, `suspendCard`,
   `unburyForNewDay`).
3. `CollectionStore` already injects `OutboxService` (`collection.store.ts:65`).
   `OutboxService` must not inject the store, because that would be circular.
4. `Review.rate` runs `applyCard` (`review.ts:311`), then `enqueue` (l.318),
   then `recordStudied` / `burySiblings` (l.326-327), all synchronously before
   its first `await`. Every local card mutation is therefore already in
   `pending` before any ack can run.
5. The server stamps `card.modified` on every card write: PATCH l.104, review
   l.142, `generate.ts`, `transform.ts`, `migrations.ts`. The one exception is
   `/collection/resume`, which rewrites `due` without bumping `modified` or
   `rev` (l.56-75). Client-scheduled cards carry `modified: ctx.now`
   (`sm2.ts`, `fsrs.ts`) and reach the cache only via `applyCard`.

## 2. In scope

- **D1, the ack seam.** `OutboxService` gains `setAckHandler(h: AckHandler)`,
  mirroring `setConflictHandler`, with
  `type AckHandler = (op: OutboxOp, response: unknown) => void` in
  `outbox-types.ts`. The success path captures the response
  (`const res = await lastValueFrom(...)`). It calls `h(op, res)`
  **synchronously** right after `pending.update(slice(1))` + `persist()`, with
  no `await` in between, so no `enqueue` can interleave (critic Q2 cleared).
  The call sits in **its own nested `try/catch`**, because the outer `catch`
  would classify a throwing handler as `classify(null)` → `'retry'` and charge
  the *next* op's `attempts` (C-6). A thrown handler error is logged with
  `console.error` and the drain continues.
- **D2, the store owns the ack (C-5).** `CollectionStore`'s constructor calls
  `outbox.setAckHandler((op, res) => this.onAck(op, res))`. The store already
  holds the outbox, reads `outbox.pending()` for D3, and owns the load flag
  from D4. That means no new eager wiring, and any test with a real store gets
  the ack path. `onAck` covers `POST /review` and `PATCH /cards/:id`. The
  response must be an object with a string `id` equal to `opCardId(op)`.
  Anything else is ignored.
- **D3, no regression from an earlier ack (C-9).** A pure helper
  `opCardId(op: OutboxOp): string | null` lives in `outbox-ops.ts`. For
  `/review` it returns `body.card.id`. For a path matching `/cards/<id>` it
  returns `<id>`. Otherwise it returns `null`. `onAck` skips the apply when
  any op still in `pending` has `opCardId(o) === opCardId(op)`, whatever its
  shape. Example: for a review of X followed by a bury of X, the review ack is
  skipped, and the bury ack carries both changes because the server applied
  them in order. A 409-replaced head keeps the same card id, since `replaced`
  swaps `pending[0]` in place. The last ack for a card is the one that
  applies.
- **D4, acks survive an in-flight load (R2; C-2, C-3, C-4).**
  `CollectionStore` gains `applyServerCard(card)`, which only `onAck` calls.
  It **always** applies immediately (like `applyCard`). While
  `loadInFlight` is true, it **also** records the card in a private `acked`
  map, keeping the larger `modified` per id. `loadInFlight` is a private
  boolean that `_runLoad` sets at its top and clears in its own `finally`.
  `loadPromise` is not a usable signal for this, because it clears a
  microtask later (C-4). The `acked` map is cleared at the start of `_runLoad`
  and in its `finally`. In `_runLoad`, **immediately after `cards.set(fetched)`
  and before `unburyForNewDay()`** (C-3), each recorded card that has a
  fetched counterpart with `ack.modified > fetched.modified` (**strict: the
  fetched card wins ties**, C-2) replaces that counterpart. On a failed load
  `cards` is untouched, and the immediate apply already stands. `applyCard`
  itself is unchanged.
- `Review.init()`'s drain-then-reload gate stays. It is now redundant for
  this bug but still correct.

## 3. Out of scope

- **Residual: a stalled drain after a conflict reload (C-8).** This fix
  repairs the cache only when an op acks. If, after an R1 reload, the drain
  stalls (`waiting` while offline or on `Retry-After`) before the ops behind
  the conflict ack, those cards stay pre-review in the cache and can still be
  re-served until the drain resumes. Closing that needs a pending-op overlay
  inside `_runLoad` (re-apply each pending op's card on top of the snapshot).
  It is a different design with its own cross-device trade-off. It gets its
  own Quick Tasks row. Ops that end in `failed` or `conflicts` correctly
  revert to server state, because the server did not take them.
- **`PATCH /decks/:id` (daily tally) and `PATCH /collection`
  (`lastUnburyDay`)** are reverted by a mid-drain reload in the same way. See
  `## Discovered`.
- `unsuspendCard`'s direct `patchCard`, which bypasses the outbox. See
  `## Discovered`.
- Notes routes, the importer, scheduling math, and any server change.
  Removing `Review.init()`'s reload gate is also out of scope.

## 4. Open questions

All three round-1 questions are resolved. Q1 → the store owns the ack (D2).
Q2 → no interleaving, provided the handler is called synchronously (D1).
Q3 → strict `>`, so the fetched card wins ties (D4).

## 5. Acceptance

The integration tests extend `web/src/app/core/outbox/conflict-drain.spec.ts`,
which wires the real `OutboxService`, `ConflictResolver` and `CollectionStore`
to a fake `ApiService`. **The scenarios must be built so that "pre-review" and
"post-review" really differ (C-1).** A new builder produces an op whose
`body.card` is post-review (`queue: 'review'`, `due = today + 10`, a fresh
`rev`). The loaded fixture for the same card is pre-review
(`due <= today`). On 200, the fake `send` returns
`{ ...body.card, modified: <server clock>, rev: revlog.id }` for `/review`,
and for `/cards/:id` returns the fixture card merged with the PATCH body.

- **A1 (R1).** Queue: [op A on card W (409 → 200), op B on card X (200)].
  After the drain, X in `store.cards()` equals op B's response, and
  `StudyQueueService.next()` with `ctx.today = today` does **not** return X.
- **A2 (red on HEAD; C-7).** A1, A3's end state and A4 are behavioural tests.
  Run them with `outbox.service.ts`, `conflict-resolver.ts`,
  `collection.store.ts` and `outbox-ops.ts` reverted to `HEAD`, then restore
  in the same shell command (L-034). Expected: they fail on X's state, not on
  compile. The A5 and A6 tests that call new API are put in a separate
  `describe` or file so that the revert does not take down the bundle.
  Otherwise their red-on-HEAD is only "doesn't compile", which is stated as
  such.
- **A3 (D3).** Queue: [A on W (409 → 200), B1 on X, B2 on X]. B1's response
  is a due learning step and B2's is a future review. **Inside the fake `send`
  for B2**, assert that X in `store.cards()` is not B1's response; this is a
  behavioural assertion, not a call spy. End state: B2's response. Variant:
  [A on W (409 → 200), review of X, bury PATCH of X]. End state: post-review
  *and* `schedBuried`.
- **A4 (`/cards/:id`; C-10).** Queue: [A on W (409 → 200), bury PATCH on X],
  with the fixture X not buried. After the drain, X's queue is `schedBuried`.
- **A5 (D1 robustness; C-6).** A 200 whose body is `null`, has no `id`, or
  has a mismatched `id`: the op is still removed, the drain continues, and
  the cache is unchanged. A handler that throws: the next op is still sent,
  its `attempts` is still 0, and `status` never becomes `'waiting'`.
- **A6 (R2, `collection.store.spec.ts`).** With `getCards` held open,
  `applyServerCard(ack)`, then resolve `getCards`. (a) If the fetched card's
  `modified` < the ack's, the store ends with the ack. (b) If it is >, the
  store ends with the fetched card. (c) If it is equal, the store ends with
  the fetched card. (d) If the load fails, the store keeps the ack and a
  following successful load with no ack in flight is not overlaid (the map
  was cleared). (e) The overlay runs before `unburyForNewDay`: an acked card
  with `queue: 'schedBuried'` on a new study day comes out unburied, with an
  unbury op enqueued.
- **A7 (`opCardId`).** It is unit-tested in `outbox-ops.spec.ts` for
  `/review`, `/cards/<id>`, `/decks/<id>` (→ `null`), and a malformed body
  (→ `null`).
- **A8.** `npm run test`, `npm run lint:ci`, `npm run format:check` and
  `npm run build` all pass.

## Discovered

- **(2026-10-18) A mid-drain reload also reverts a queued `PATCH /decks/:id`
  (daily tally) and `PATCH /collection` (`lastUnburyDay`).** A reverted tally
  lets a per-day limit overshoot. A reverted `lastUnburyDay` makes
  `unburyForNewDay` re-run, which can un-bury a card buried earlier today
  (C-12). These need deck- and collection-level ack application. Own Quick
  Tasks row.
- **(2026-10-18, C-8) A stalled drain after a conflict reload leaves the
  cards queued behind it pre-review** (§3 residual). Own Quick Tasks row.
- **(2026-10-18, C-11) `unsuspendCard` bypasses the outbox**
  (`collection.store.ts:218-222`, a direct `patchCard`). It can land before a
  still-queued suspend PATCH for the same card, so the server ends up
  suspended. With this spec the cache follows the server, so the card is
  re-suspended locally too. The bug is pre-existing; own Quick Tasks row.

## Retrospective (2026-10-18)

Ran as 9 sequential `tasks.md` steps on `fix/drain-reload-reserve`, Steps 1–8
delegated to haiku, Step 9 top-level. Nothing committed during the run. Web
296 → 314 tests, server 95, build, `lint:ci` and `format:check` all green.
`server/` untouched, no on-disk shape change. Recorded as **AD-033** and
**L-035**.

**Acceptance walk-through**

- **A1 met.** `conflict-drain.spec.ts` "a card answered behind a conflict is
  not re-served after the reload": X ends at `due = today + 10` and
  `StudyQueueService.next()` does not return it.
- **A2 met.** With `main`'s versions of the 4 implementation files and the 3
  spec files that call new API swapped in, exactly A1, A3, the A3 variant and
  A4 failed, all on X's state, not on compile (`expected 10 to be 110` ×3,
  `expected 'review' to be 'schedBuried'`). A5 and "existing replies still
  drain" passed there, as expected for robustness and regression checks.
  `conflict-resolver.ts` was not part of the swap because this spec never
  changed it.
- **A3 met.** The assertion inside the fake `send` for B2 checks that X is not
  B1's due learning step. The end state is B2's response. The variant ends
  post-review *and* `schedBuried`.
- **A4 met**, after fixing a fixture defect (below).
- **A5 met.** A `null` body and a wrong-card body (a card that exists in the
  cache) leave the cache alone and the drain finishes empty
  (`conflict-drain.spec.ts`). A throwing handler leaves the next op sent with
  `attempts` 0 and `status` `'idle'` (`outbox.service.spec.ts`). A body with
  no `id` has no test of its own, but it takes the same `card?.id !== id`
  branch as the wrong-card case.
- **A6 (a)–(d) met; (e) partly.** `collection.store.spec.ts` covers
  strictly-newer, older and tie overlays, and a failed load followed by a
  clean one. Test (e) proves the overlay runs before `unburyForNewDay` (the
  acked buried card comes out `'review'`), but does not also assert that an
  unbury op was enqueued. Swapping `>` for `>=` failed exactly test (c), so
  the tie rule is live.
- **A7 met.** `opCardId` has 5 unit tests in `outbox-ops.spec.ts`, including a
  non-string id.
- **A8 met.** Step 8: `npm run test`, `lint:ci`, `format:check`, `build`, all
  exit 0. `data/spanish/` clean.

**What changed from the plan**

- **A4 fixture defect.** The planned A4 started from `[pre('X')]` only, but op
  A conflicts on W. With no W on the fake server, the 409 carried no card, so
  no reload happened and the test proved nothing. W is now seeded, as in A1.
- **Step 7's recipe does not run under zsh.** zsh does not word-split an
  unquoted `$F`, so the first run swapped nothing and quietly tested the new
  code. It was re-run under `bash -c`, then a second, filtered pass was needed
  because `tail -60` cut off A1's failure. See **L-035**.
- **`await service.drain()` resolved early** in the new `outbox.service.spec`
  tests, which enqueue into a fresh service. Those two tests use the file's
  existing `setTimeout(resolve, 10)` wait instead. See the `testing-playbook`
  lesson of the same date.
- **Lint-driven rewrites, behaviour unchanged:** a braced arrow body in the
  store's constructor, and in test hooks (`no-confusing-void-expression`), and
  `if (card?.id !== id) return;` in `onAck` (`prefer-optional-chain`).
  Step 4's first pass failed on the test-hook lint errors and on Prettier.
  Both were fixed in a scoped follow-up.
- **Small test strengthenings:** A1 asserts `q.start('d1')` is true; A3
  asserts exactly one `seen` snapshot.
