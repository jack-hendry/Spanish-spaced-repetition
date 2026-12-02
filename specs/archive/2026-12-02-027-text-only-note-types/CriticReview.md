# 027 — Critic review

## Round 1 (against Analyst.md, 2026-12-02)

Fresh critic agent. No BLOCKERs. Findings were re-verified against the cited
lines before being applied. Each was accepted and fixed in the Analyst.

| #   | Sev   | Finding                                                                                                                                                                               | Fix in Analyst                                                                                                                                                     |
| --- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | MAJOR | Zero-diff check not achievable as written. Timestamps come from `now` (`transform.ts:145-146,169,184-185`). The note count was wrong once untracked `js-async.json` is in `_source/`. | Section 4: fixed `now`, deep-equal of old code vs new code, input excludes `js-async`, expected 3,638 / 7,276. Test 20 uses the same method.                       |
| 2   | MAJOR | Import is wholesale (`run.ts:30`): it deletes UI-created notes and non-book decks, and resets `deckId`. This matters more for Basic decks.                                            | Section 3 bullet, skill warnings (items 13–14), Discovered note.                                                                                                   |
| 3   | MAJOR | The type-switch statement was wrong: ord-0 scheduling survives, and other ords drop with their revlog orphaned. "Nothing imported" was only checked locally.                          | Section 3 reworded. Production backup `3a70e99` checked: no JS or article decks. Pre-flight acceptance item added. Item 12 regenerates `js-async.json` as `basic`. |
| 4   | MINOR | Unknown-hint error path: one bad book aborts the import; the message needs the slug and hint.                                                                                         | Item 2, test 18.                                                                                                                                                   |
| 5   | MINOR | Per-card override was under-specified: the loop is hoisted per book; positions; typing.                                                                                               | Items 3–4, test 17 with the exact `due` sequence.                                                                                                                  |
| 6   | MINOR | Media check: raw value or mapped value?                                                                                                                                               | Item 6: the mapped value. Test 19.                                                                                                                                 |
| 7   | MINOR | Basic `fields` must be exactly `{Front, Back}`, because the browser indexes all values.                                                                                               | Item 5, test 16.                                                                                                                                                   |
| 8   | MINOR | The importer uses seed note types, not the live store's.                                                                                                                              | Item 7 store guard, test 22.                                                                                                                                       |
| 9   | MINOR | The tool's `decks` node shape and the Python verification were unspecified.                                                                                                           | Item 11 node shape. Python check in section 4.                                                                                                                     |

Cleared by the critic (checked correct): the location and fallback of
`resolveNoteType`; the Basic seed templates, which have no `deckId`; the live
`notetypes.json` contents; the migration touching only `nt-spanish-2sided`;
`reconcileNoteCards` on edit creating no extra card; the identity derivation;
`_index.json` being excluded; the Listening deck carry-through.

## Round 2 (against tasks.md, 2026-12-02)

Fresh critic agent. It applied the Steps 3–5 and Step 8 code to a scratch copy
of `server/src` and ran vitest, `tsc`, eslint, the Step 1/7 snapshot script and
the Step 11 import on frozen copies. Nothing in the repo or `data/` was
written. The top-level session re-checked each finding against the cited code
(`eslint.config.mjs`, `ruff.toml`, `archive_spec.py:98-105`, `git status`,
`TEMPLATE.md` "Retrospective", `seed.ts:236-262`) before accepting it. All 11
were accepted.

| #   | Sev     | Step      | Finding                                                                                                                                               | Fix                                                                                                                           |
| --- | ------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | BLOCKER | 3         | `if (!id)` on `string \| undefined` fails `strict-boolean-expressions` (`eslint.config.mjs`). No step before 13 ran eslint.                           | `id === undefined`. `npx eslint server/src/import/` added to the Done-when of Steps 3, 4, 5 and 8.                            |
| 2   | MAJOR   | 9, 10, 13 | `ruff` is not on PATH, though `python3 -m ruff` works. `ruff.toml` `include` omits the tool, so `ruff check .` and CI never lint it.                  | All calls are now `python3 -m ruff …` on the tool path. Logged under Discovered, with a BACKLOG entry in Step 17.             |
| 3   | MAJOR   | 16        | The spec folder is untracked. `archive_spec.py --apply` runs `git mv`/`git rm`, which fail on it. The PR's untracked paths were not listed.           | Step 17 item 8: a user-approved feature commit listing every path (and asking about `study/`) comes before the archive.       |
| 4   | MAJOR   | 16        | The retrospective went into `tasks.md`. That file is over 20 KB, so the archive tool drops it. TEMPLATE puts it in `Analyst.md`.                      | Step 17 item 5 now writes it at the bottom of `Analyst.md`.                                                                   |
| 5   | MAJOR   | —         | Large needs "a review after coding". There was no step for it.                                                                                        | New Step 16, post-code review (top-level). The old Step 16 is now Step 17.                                                    |
| 6   | MAJOR   | 10        | The "byte-identical" claim only printed the title and counts, so a `SideB`/`Card_ID`/`Menu_ID` regression from the refactor would pass.               | Step 1 saves `js-async.before.json`. Step 11 compares it with the new file, `noteType` removed from both, and expects `SAME`. |
| 7   | MINOR   | 16        | `clean-table-check` ran before any commit, so it checked nothing.                                                                                     | Step 17 item 10 runs it after both commits.                                                                                   |
| 8   | MINOR   | 16        | The Discovered item was routed to Quick Tasks. L-024 says `specs/BACKLOG.md`.                                                                         | Step 17 item 4.                                                                                                               |
| 9   | MINOR   | 14        | The doc said `spanish2both` "adds B → A", but it has no Listening card. Analyst §1 had the same error. A Prettier-mangled `<pre>` line was there too. | Text corrected in Step 14 and Analyst §1. Grep checks added for both.                                                         |
| 10  | MINOR   | 14, 15    | `npm run format:check` does not cover `.md`, so that Done-when checked nothing.                                                                       | Removed. Step 14 uses greps instead.                                                                                          |
| 11  | MINOR   | 13        | The allowed `git status` list left out root `STATE.md`, which the run marker modifies.                                                                | Added.                                                                                                                        |

Cleared by the critic (it ran these): the baseline is 15 files / 95 tests;
running the snapshot script on the frozen copy prints
`notes=3638 cards=7276 listening=3638`; the planned code gives ZERO-DIFF; all
planned tests pass (transform 18/18, run 2/2, `due` `[0,1,2,3]`); the test
counts run 96 → 106; every helper and export name the steps use exists; Step 11
gives `3665 27 27 3638`; Step 12 gives 47/45 and `3 3757 3638`; the
`DATA_DIR`/`SOURCE_DIR`/`DEV_MODE`/`PORT` plumbing works; every skill anchor
exists; Analyst items 1–15, tests 16–22 and every §4 item map to a step, with
no scope drift.

## Round 3 (post-code, 2026-12-02)

A fresh read-only critic (sonnet) reviewed the diff, the new files and the three
skills against Analyst items 1–15 and tests 16–22. The orchestrator re-checked
each finding against the code.

| #   | Sev | Finding                                                                                                                                | Outcome                                                                                       |
| --- | --- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 1   | NIT | Items 1–3, 5, 6 and tests 16–19 are implemented. The error assertions tell the root-hint, card-hint and media cases apart (not hollow). | Confirmed. No action.                                                                         |
| 2   | NIT | Test 17 does not assert the `basicReversed` note's fields. Test 16 covers the Basic-family mapping.                                     | Accepted as is. `buildFields` has one Basic-family branch.                                    |
| 3   | NIT | The test-20 snapshot pins only two small books. The real regression guarantee is the ZERO-DIFF `cmp` on live content (Steps 7 and 13).  | Accepted. Both pins together are what the plan intended.                                      |
| 4   | NIT | Tests 21 and 22 are real: `toEqual` idempotence, scheduling survival, and a guard test with a positive control.                        | Confirmed. No action.                                                                         |
| 5   | NIT | `article_to_deck.py:99`: `reverse` acts only on a literal JSON `true`; `"yes"` or `1` is ignored.                                       | Re-verified. As specified (Step 9 says `is True`). No action.                                 |
| 6   | NIT | Malformed Q&A input (missing `q`/`a`, non-dict `decks`) raises a Python error. A `::` in a deck key nests decks.                        | Re-verified (`:77`). Hand-run tool, and a loud failure is fine. Not in scope.                 |
| 7   | NIT | The root `STATE.md` run marker is still present.                                                                                        | Expected. Step 17 removes it.                                                                 |
| 8   | NIT | `study/` and `tools/samples/` are untracked and outside the step Files lists.                                                          | Pre-existing (Step 13's allowed list). Whether `study/` goes in the PR is Step 17's question. |

No BLOCKER or MAJOR. No step re-opened.
