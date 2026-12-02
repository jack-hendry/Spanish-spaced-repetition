# 027 — Import text-only decks as Basic notes (no Listening card)

**Size: Large.** It changes which note type and cards the importer produces
(CLAUDE.md: anything touching card generation is at least Large).
**Status:** Analyst revised after harden round 1 (`CriticReview.md`); human
approved both open questions (2026-12-02). `tasks.md` written and hardened in
round 2 (2026-12-02); ready to run once the human approves.

**Supersedes** the earlier draft `027-skip-empty-listening-card`, which kept
`spanish2` and skipped the Listening card when a note had no audio. The user
chose a separate audio-free note type instead (2026-12-02). That removes the
blank card for this content without changing `spanish2`, `generate.ts`, or the
Listening deck. It also makes moot the old draft's open question about a note
that loses its audio.

## 1. What problem are we solving?

`resolveNoteType` (`server/src/import/transform.ts:25`) maps every book to
`spanish2` or `spanish2both`, silently falling back to `spanish2` for any
other hint. `spanish2` has a Listening template whose front is audio only
(`{{SideAAudio}}{{SideBAudio}}`), pinned to the Listening deck. (`spanish2both`
has A → B and B → A only, no Listening template — `seed.ts:236-262`; corrected
in harden round 2.)

Text-only decks have no audio, so each of their notes would put a blank card
into the Listening deck. These decks come from the article/study pipeline
(`tools/article_to_deck.py`, which today hard-codes `noteType: "spanish2"`,
line 115):

- `JavaScript::Async` (27 cards)
- `How the Internet Works` (92 cards, in `tools/samples/how-the-internet-works.json`)

The seed already defines the note types these decks need (`seed.ts:120-172`),
and both are present in the live `data/spanish/notetypes.json` (checked
2026-12-02):

- `Basic` (`nt-basic`): one template, Front → Back.
- `Basic (and reversed)` (`nt-basic-reversed`): adds Back → Front. The user
  wants reverse cards for key terms only.

Neither has a Listening template, audio/image fields, or a pinned `deckId`. The
importer just cannot select them.

Basic notes stay correct after import, for three reasons:

- When a note is edited in the UI, `reconcileNoteCards` generates exactly one
  card per template (`generate.ts:26-34`, `routes/index.ts:183-221`).
- The startup migration only touches `nt-spanish-2sided` notes
  (`migrations.ts:50-120`).
- The review screen's Listening handling is gated on the Spanish note type id
  (`review.ts:237`).

So `generate.ts`, migrations and `web/` need no change.

## 2. What is in scope?

**A. Importer (`server/src/import/transform.ts`, `server/src/import/run.ts`)**

1. **Accepted hints.** `resolveNoteType` accepts `"basic"` and
   `"basicReversed"` in addition to `"spanish2"`, `"spanish2both"`, and
   absent (which means `spanish2`).
2. **Unknown hints fail.** An unknown hint throws from `transformBooks`,
   before `replaceAll`, so the store is never half-written. The error message
   names the book slug and the hint (and the `Card_ID` for a per-card hint).
   One bad book aborts the whole import: the CLI exits 1 (`cli.ts:26-28`), and
   `/import` returns Express's default 500. The only hint in current sources is
   `"spanish2"` (`convert_apkg.py:307`, `article_to_deck.py:115`).
3. **Per-card override.** `ScrapedCard` gains a typed `noteType?: string`.
   - A card's hint wins over the book root's. The note type, `ords` and
     `templateByOrd` are resolved per card, not hoisted per book
     (`transform.ts:246-251`).
   - Mixing types within one book is legal. Spanish and Basic notes can share a
     book, and a card hint may equal the root's hint.
4. **New-queue positions** are unchanged in rule. Each freshly built card
   consumes one position, in book order, so a `basicReversed` note's two fresh
   cards take two consecutive positions.
5. **Field mapping.**
   - The source card shape stays `SideA`/`SideB`; the only `_source` change is
     the optional `noteType`.
   - A Basic-family note's `fields` is exactly `{ Front: SideA, Back: SideB }`.
     No `SideA*`/`SideB*` keys appear, because the web browser indexes every
     field value (`browser.ts:109-117,158`).
6. **Media on Basic.** A Basic-family card whose **mapped** media is non-empty
   (`mediaAudio`/`mediaImage` output, `transform.ts:92-101`) throws. Basic has
   no field to hold it, and dropping real media silently would lose content.
   Junk media text already maps to `''` and stays silently dropped, as today.
7. **Store guard.** `transformBooks` uses the seed's note types, not the live
   `notetypes.json` (`transform.ts:22`), and `notetypes.json` is seeded only
   when the file is absent (`file-store.ts:95`). So `runImport` checks that the
   target store's note types include every note type id the import resolved,
   and throws before `replaceAll` if any is missing.
8. **Identity is unchanged:** `guid = hash(slug:Card_ID)`, note `n{guid}`,
   cards `c{guid}-{ord}`.

**B. Tool (`tools/article_to_deck.py`)**

The worktree copy already adds `--prefix` and fenced-code `<pre>` rendering
(done, outside this spec's steps). The spec adds:

9. The root gets `noteType: "basic"`, replacing `"spanish2"`.
10. A card with `"reverse": true` in the Q&A JSON gets
    `noteType: "basicReversed"`.
11. **Multi-deck input.** The input may be `{"title", "cards": [...]}` (one
    deck, as today) or `{"title", "decks": {"<name>": [...]}}`.
    - For the `decks` form, the root's `children` gets one node per key:
      `MenuTitle` = key, with `Menu_ID` hashed from title + key as today's
      tool does for the root.
    - Each such node has one child, a `"Flashcards: Study Mode"` node carrying
      `cards`. That node collapses into its parent (`transform.ts:255-257`), so
      the deck becomes `<prefix>::<title>::<key>`.
    - Card_IDs stay question hashes, unique across the whole book. A duplicate
      question across keys is skipped with a warning, as within one deck today.
12. Regenerate `data/spanish/_source/js-async.json` with the new tool, so it
    says `basic`, before any import. It is untracked and was never imported.

**C. Docs**

13. `python-pipeline` skill:
    - Add the `noteType` values, the per-card override, the Basic field
      mapping, the media and unknown-hint errors, and the `decks` shape.
    - Fix the wrong `SKILL.md:44-45` line "default is `spanish2` (one card per
      note)". Spanish notes get two cards: A → B plus Listening.
    - Add a warning: re-importing a book under a different note type keeps
      surviving ords' scheduling but drops the others (see section 3).
    - Add a warning: import is wholesale (see section 3).
14. `article-deck` skill: document `--prefix`, `reverse`, `decks`, fenced code,
    and the wholesale-import warning.
15. `scheduling-domain` skill, "Card generation": one line saying that the
    importer resolves the note type per card, and Basic types have no pinned
    template.

**D. Tests (`server/src/import/transform.test.ts`, plus `run` if a run test exists)**

16. A `basic` book yields one card per note, none in the Listening deck, and
    `Object.keys(note.fields)` equals `['Front', 'Back']`.
17. A per-card `basicReversed` override yields ords 0 and 1 for that note only.
    The test asserts the exact `due` sequence: for a 3-card book where card 2
    is reversed, `due` runs base, base+1, base+2, base+3.
18. An unknown root hint and an unknown card hint each throw, and the test
    asserts the message contains the slug and the hint.
19. A Basic card with valid audio throws. A Basic card with junk media text
    imports, with empty fields.
20. **Regression:** with a fixed `now`, a book without a hint and a `spanish2`
    book produce output deep-equal to the pre-change code.
21. Re-importing a basic book with a fixed `now` is idempotent, keeps
    scheduling on surviving cards, and still carries the Listening deck through.
22. The store guard (item 7) throws when `nt-basic` is missing from the
    store's note types.

## 3. What is OUT of scope?

- Any change to `spanish2`/`spanish2both`, the Listening template or deck,
  `generate.ts`, migrations, or `web/`.
- Any `notetypes.json` migration. Item 7 guards against a store that lacks the
  Basic types; it does not create them.
- **Import is wholesale (pre-existing).** `runImport` replaces decks, notes and
  cards with book-derived rows only (`run.ts:30`, `transform.ts:288-295`). On
  every import it:
  - deletes notes created in the UI (`POST /notes`, `routes/index.ts:158-181`),
  - deletes decks created outside books (only the Listening deck is carried
    through),
  - resets a preserved card's `deckId` to its book deck (`transform.ts:169`).

  This matters more once Basic decks exist, because Basic is the type people
  add by hand. This spec only documents it (item 13, item 14 and a
  Discovered note); it does not fix it.

- **Switching an already-imported book's note type.** On re-import:
  - ords present in both types keep their scheduling (same card id),
  - the note is re-stamped to the new type,
  - ords the new type lacks are dropped, with their revlog rows orphaned
    (revlog is append-only).

  This is documented, not guarded. Nothing is affected today: the latest
  production backup (`3a70e99`, 2026-11-01) holds only 3,638
  `nt-spanish-2sided` notes, with no `JavaScript::` or `Articles::` decks.

- Card tags (the `beyond-source` marker). Notes are still imported with
  `tags: []`. If wanted, the tool can mark beyond-source content in the answer
  text. A real tag passthrough is a separate small spec.
- Rewriting card content, and importing the JS or internet decks. Both are
  done by hand after this merges.
- Scheduling, the study queue, and `card.due` semantics.

## 4. How do we know it is done?

- [x] `npm run test -w server` passes, including cases 16–22. _(Step 13: 16
      files / 106 tests, exit 0; web 25 / 314.)_
- [x] **Zero-diff on live content.** _(Steps 7 and 13: `cmp` exit 0 at
      `notes=3638 cards=7276 listening=3638`. The old-code baseline was captured
      in Step 1 before any edit, not via `git show`.)_
  - Input: a temp copy, outside the repo, of the current `_source/` **minus
    `js-async.json`**, plus the live store.
  - Run `transformBooks` with a fixed `now` using the old code (from
    `git show HEAD:server/src/import/transform.ts` into the temp dir) and the
    new code.
  - `JSON.stringify({ decks, notes, cards })` is identical, at 3,638 notes and
    7,276 cards (3,638 of them in `dec-listening`).
- [x] **Pre-flight before the first real import.** Re-check the current
      production store for any `JavaScript::` or `Articles::` deck holding
      `nt-spanish-2sided` notes. None is expected; see section 3. _(Step 17,
      2026-12-02: `origin/main:data/spanish/decks.json` has **0** such decks.)_
- [x] Importing the regenerated `js-async` into a **copy** of the live store
      _(Step 11: `3665 27 27 3638`; regenerated file `SAME` as before apart
      from `noteType`)_:
  - adds 27 notes and 27 cards under `JavaScript::Async`, all `nt-basic`,
  - leaves the `dec-listening` card count at 3,638.
- [x] **Python check** (there is no Python suite). _(Step 10:
      `[('Definitions', 47), ('Why & How', 45)]`; Step 12, 3 cards reversed:
      `Definitions 50`, `Why & How 45`, `3 3757 3638`.)_
  - Run the tool on the internet sample, converted to the `decks` form.
  - Its output has two subdecks with 47 and 45 notes.
  - Importing it into a copy gives one card per note, plus one more per
    `reverse` card.
- [x] Editing an imported Basic note in the UI creates no new card. _(Step 11:
      `PATCH /api/notes/:id` on an `nt-basic` note, the route the UI uses,
      leaves `1` card.)_
- [x] `ruff check .` is clean. `npm run lint:ci` and `npm run format:check`
      pass. _(Step 13: all exit 0, plus ruff by path on
      `tools/article_to_deck.py`.)_
- [x] Skills updated per items 13–15, and a Discovered note filed for the
      wholesale-import issue. _(Steps 14–15 greps pass; both Discovered items
      are now `specs/BACKLOG.md` entries dated 2026-12-02.)_

## Resolved questions (human, 2026-12-02)

1. A Basic card with real media **fails the import** (item 6). It is not
   dropped with a warning.
2. An unknown `noteType` hint is an **error** (item 2). Absent or `null` still
   means `spanish2`.

## Discovered

- 2026-12-02: `npm run import` deletes UI-created notes and non-book decks
  (wholesale `replaceAll`). This is pre-existing and out of scope here.
  Candidate for its own spec (a `specs/BACKLOG.md` entry, per L-024) before
  Basic decks get hand-added notes.
- 2026-12-02 (harden round 2): `ruff.toml` `include` lists only three
  `tools/` scripts, so neither `ruff check .` nor CI lints
  `tools/article_to_deck.py`. The spec checks it by path; widening `include` is
  out of scope (BACKLOG entry in Step 17).

## Retrospective

Ran 2026-12-02 in one session. Each step was delegated (haiku for Steps 1–15,
a sonnet critic for 16). All 17 steps landed, no step was re-opened, and every
number the plan predicted came out exact. Spanish output stayed byte-identical.
What differed from the plan:

- **Step 1 was blocked at first.** The worktree sandbox refuses any command
  that names the scratch dir `$ZD/source`, reading the token as the shell's
  `source` builtin. Renaming the dir to `$ZD/books` in `tasks.md` (a run note
  records it) fixed it with no change in behaviour (L-036).
- **Step 13 failed its first attempt** at web tests and build, because the
  worktree had no `node_modules`. The server suite had been green throughout
  only because Node resolved the main checkout's packages up the tree. `npm ci`
  (lockfile unchanged), then every gate passed (L-037).
- **Step 3's** multi-line `throw` failed Prettier. It was reflowed in Step 4,
  which edits the same file, rather than deferred to Step 13.
- **Step 9:** ruff's line-length rule also made it wrap the tool's
  pre-existing docstring `Output:` line (wording unchanged). `python3 -m ruff`
  turned out to be installed after all.
- **Step 10:** the tool was never committed, so there was no old version to
  diff it against. Step 11's `SAME` check against the Step 1 copy was the
  regression guard, and it passed.
- **Round 3** found 8 NITs, no BLOCKER or MAJOR.
