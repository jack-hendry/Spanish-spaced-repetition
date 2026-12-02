# 027 — tasks

**17 steps, in order. Do not skip ahead, do not batch steps.** Every step ends
at a green build. Before the run starts, the orchestrator adds
`## Executing: 027-text-only-note-types` to the root `STATE.md` (CLAUDE.md
working agreement) and removes it in Step 17.

Decisions this plan relies on (human, 2026-12-02 — the two Analyst open
questions):

- A Basic-family card whose **mapped** media is non-empty **fails the import**.
- An unknown `noteType` hint **fails the import**. Absent or `null` still means
  `spanish2`.

Baseline before Step 1: `npm test -w server` → **15 files, 95 tests** pass.

Shared scratch dir for Steps 1, 7, 11, 12 (outside the repo, survives across
sessions): `ZD="$HOME/.cache/spec027"`. Never point any command at the live
`data/spanish/` store except where a step says so (Step 11 writes
`_source/js-async.json`, on purpose).

Run note (2026-12-02): the frozen book copy lives in `$ZD/books`, not
`$ZD/source`. The worktree sandbox rejects any shell command with a
`/source` or `'source'` token, reading it as the shell's `source` builtin, so
Step 1 was blocked on the original name.

Error message formats, fixed here so every step and test agrees:

| Case                    | Message                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Unknown root hint       | `book "<slug>": unknown noteType "<hint>" (expected one of: spanish2, spanish2both, basic, basicReversed)`                                    |
| Unknown card hint       | `book "<slug>" card <Card_ID>: unknown noteType "<hint>" (expected one of: spanish2, spanish2both, basic, basicReversed)`                     |
| Media on a Basic card   | `book "<slug>" card <Card_ID>: note type <noteTypeId> has no media field, but the card has <keys, comma-joined>`                              |
| Store lacks a note type | `import aborted: the store has no note type <ids, comma-joined>; notetypes.json is seeded only when absent, so add the type before importing` |

---

### Step 1 — Capture the zero-diff baseline from the current (unchanged) importer

**Model:** haiku

**Status:** done (2026-12-02) — `notes=3638 cards=7276 listening=3638`; retried once after the `source` dir-name sandbox block (see Run note)

**Files**

- CREATE `$HOME/.cache/spec027/snap.mts` (outside the repo)
- DO NOT TOUCH: anything in the repo. This step changes no repo file.

**Context**
Acceptance needs proof that the new importer produces byte-identical output on
all current real content. This step records the old code's output while the
old code is still in place. Step 7 re-runs the same script on the new code
and diffs. The input is a frozen copy, so a dev server rewriting
`data/spanish/` in between cannot cause a false diff.

**Do**

1. Run from the repo root:
   ```sh
   ZD="$HOME/.cache/spec027"; rm -rf "$ZD"; mkdir -p "$ZD/books" "$ZD/store"
   cp data/spanish/_source/js-async.json "$ZD/js-async.before.json"   # pre-change tool output, for Step 11
   cp data/spanish/_source/*.json "$ZD/books/" && rm -f "$ZD/books/js-async.json"
   cp data/spanish/*.json data/spanish/revlog.ndjson "$ZD/store/"
   ls "$ZD/books"
   ```
   Expected listing: `_index.json` and `10000-spanish-vocabulary-part-1-of-3.json` only.
2. Create `$ZD/snap.mts` with exactly:

   ```ts
   // usage (from <repo>/server): npx tsx <zd>/snap.mts <repoRoot> <zd> <outFile>
   import { readFileSync, writeFileSync } from 'node:fs';
   import { join } from 'node:path';

   const [repo, zd, out] = process.argv.slice(2);
   const { loadSourceBooks } = await import(join(repo, 'server/src/import/run.ts'));
   const { transformBooks } = await import(join(repo, 'server/src/import/transform.ts'));
   const read = (f: string) => JSON.parse(readFileSync(join(zd, 'store', f), 'utf8'));
   const r = transformBooks(
     loadSourceBooks(join(zd, 'books')),
     { decks: read('decks.json'), notes: read('notes.json'), cards: read('cards.json') },
     1000,
   );
   writeFileSync(out, JSON.stringify({ decks: r.decks, notes: r.notes, cards: r.cards }));
   const listening = r.cards.filter((c: { deckId: string }) => c.deckId === 'dec-listening');
   console.log(`notes=${r.notes.length} cards=${r.cards.length} listening=${listening.length}`);
   ```

3. Run: `cd server && npx tsx "$HOME/.cache/spec027/snap.mts" "$(cd .. && pwd)" "$HOME/.cache/spec027" "$HOME/.cache/spec027/baseline.json"`

**Done when**

- The command prints exactly `notes=3638 cards=7276 listening=3638`.
- `test -s "$HOME/.cache/spec027/baseline.json"` and `test -s "$HOME/.cache/spec027/js-async.before.json"` succeed.
- `git status --short server/` prints nothing.

**If blocked**
If the counts differ, STOP and report the printed line. The live store has
changed since planning, and the Analyst's expected numbers need updating
before anything else runs. Do not edit code to make the counts match.

---

### Step 2 — Pin the pre-change importer output with a snapshot test (test 20)

**Model:** haiku

**Status:** done (2026-12-02) — 15 files / 96 tests; snapshot has 2 `nt-spanish-2sided`, 0 `nt-basic`

**Depends on:** none in code, but it MUST run before Step 3. The snapshot is
only meaningful if it is written by the unchanged `transform.ts`.

**Files**

- MODIFY `server/src/import/transform.test.ts` — append inside `describe('transformBooks', …)`, after the last `it(…)` (anchor: `keeps a re-imported Listening card in the Listening deck`)
- CREATE `server/src/import/__snapshots__/transform.test.ts.snap` (vitest writes it)
- DO NOT TOUCH: `server/src/import/transform.ts`

**Context**
`book` (top of the test file) has no `noteType` hint. This test pins the
full output for a hint-less book and an explicit `spanish2` book, so every
later step proves it left Spanish output unchanged.

**Do**

1. Append this test:
   ```ts
   it('pins spanish2 output for hint-less and explicit spanish2 books (regression, spec 027)', () => {
     const explicit: SourceBook = {
       slug: 'demo-explicit',
       root: { ...book.root, MenuTitle: 'Demo Explicit', noteType: 'spanish2' },
     };
     expect(transformBooks([book, explicit], empty, 1000)).toMatchSnapshot();
   });
   ```
2. Run `npm test -w server -- transform.test.ts` once. Vitest writes the snapshot file.

**Done when**

- `npm test -w server` → 15 files, **96** tests pass.
- `ls server/src/import/__snapshots__/transform.test.ts.snap` exists.
- `grep -c '"noteTypeId": "nt-spanish-2sided"' server/src/import/__snapshots__/transform.test.ts.snap` → `2`.

**If blocked**
If the snapshot shows any `nt-basic` id, `transform.ts` was already modified.
STOP and report. **Never run vitest with `-u` in this or any later step.** A
snapshot mismatch later means a regression, not a stale snapshot.

---

### Step 3 — Accept `basic` / `basicReversed` hints and reject unknown root hints

**Model:** haiku

**Status:** done (2026-12-02) — 15 files / 97 tests, build 0, eslint 0; Prettier reflow of the `throw` deferred to Step 4 (same file)

**Depends on:** Step 2 — its snapshot must keep passing.

**Files**

- MODIFY `server/src/import/transform.ts` — anchor: `function resolveNoteType` (~line 25), and the call `resolveNoteType(book.root.noteType)` inside `transformBooks` (~line 246)
- MODIFY `server/src/import/transform.test.ts` — append one test
- DO NOT TOUCH: `server/src/store/seed.ts`, `server/src/import/run.ts`

**Context**
Today `resolveNoteType` silently maps any hint other than `spanish2both` to
`spanish2`. `NOTE_TYPE_IDS` (already imported from `../store/seed.js`) has
`basic: 'nt-basic'` and `basicReversed: 'nt-basic-reversed'`. Use a `Map`, not
an object literal: `obj[hint]` would accept `"toString"` via the prototype.

**Do**

1. Replace `resolveNoteType` and its doc comment with:

   ```ts
   /** Source `noteType` hints the importer understands, mapped to seeded note type ids. */
   const HINT_TO_NOTE_TYPE_ID = new Map<string, string>([
     ['spanish2', NOTE_TYPE_IDS.spanish2],
     ['spanish2both', NOTE_TYPE_IDS.spanish2both],
     ['basic', NOTE_TYPE_IDS.basic],
     ['basicReversed', NOTE_TYPE_IDS.basicReversed],
   ]);

   /**
    * Map a `noteType` hint to a seeded note type. Absent or null means spanish2;
    * anything else unrecognised throws, so a typo can never silently import as
    * the wrong type (spec 027). `where` prefixes the error, e.g. `book "slug"`.
    */
   function resolveNoteType(hint: unknown, where: string): NoteType {
     const id = hint == null ? NOTE_TYPE_IDS.spanish2 : HINT_TO_NOTE_TYPE_ID.get(hint as string);
     if (id === undefined) {
       const expected = [...HINT_TO_NOTE_TYPE_ID.keys()].join(', ');
       throw new Error(
         `${where}: unknown noteType "${String(hint)}" (expected one of: ${expected})`,
       );
     }
     const noteType = NOTE_TYPES_BY_ID.get(id);
     if (!noteType) throw new Error(`seed note type missing: ${id}`);
     return noteType;
   }
   ```

2. In `transformBooks`, change the call to `resolveNoteType(book.root.noteType, \`book "${book.slug}"\`)`.
3. Update the `ScrapedBook.noteType` doc comment to: `/** Optional note-type hint: spanish2 (default), spanish2both, basic, basicReversed. */`
4. Append this test:
   ```ts
   it('throws on an unknown root noteType hint, naming the book and the hint (spec 027)', () => {
     const bad: SourceBook = { slug: 'typo-book', root: { ...book.root, noteType: 'basik' } };
     expect(() => transformBooks([bad], empty, 1000)).toThrow(
       'book "typo-book": unknown noteType "basik"',
     );
   });
   ```

**Done when**

- `npm test -w server` → 15 files, **97** tests pass, snapshot included.
- `npm run build -w server` exits 0.
- `npx eslint server/src/import/` exits 0 (the server config has
  `strict-boolean-expressions: 'error'`, so a nullable string in a condition
  fails; write `=== undefined`, not `!id`).

**If blocked**
If the Step 2 snapshot fails, the default path changed. STOP and report the
diff. Do not update the snapshot.

---

### Step 4 — Map Basic notes to `{Front, Back}` and fail on real media (tests 16, 19)

**Model:** haiku

**Status:** done (2026-12-02) — 15 files / 100 tests, build 0, eslint 0, snapshot unchanged; `prettier --write` on both import files (absorbs Step 3's reflow)

**Depends on:** Step 3 — uses the `basic` hint it adds.

**Files**

- MODIFY `server/src/import/transform.ts` — anchors: `function buildNote` (~line 126), and its call `buildNote(sc, guid, prior, noteType.id, now)` in `transformBooks`
- MODIFY `server/src/import/transform.test.ts` — append three tests
- DO NOT TOUCH: `mediaAudio`, `mediaImage`, `isUrl`, `isLocalMedia` (their behaviour is the definition of "mapped media")

**Context**
Basic and Basic (and reversed) have fields `Front` and `Back` only
(`seed.ts`, `buildSeedNoteTypes`). The web browser indexes every field value,
so a Basic note must not carry `SideA*`/`SideB*` keys. "Real media" means the
**mapped** value: `mediaAudio`/`mediaImage` already return `''` for junk text,
and junk keeps being silently dropped. **The Spanish field object's key order
must stay exactly `SideA, SideAAudio, SideAImage, SideB, SideBAudio,
SideBImage`**, or the Step 2 snapshot and the Step 7 zero-diff both fail.

**Do**

1. Add, just above `buildNote`:

   ```ts
   /** Note types with plain Front/Back fields and nowhere to put media. */
   const BASIC_FAMILY = new Set<string>([NOTE_TYPE_IDS.basic, NOTE_TYPE_IDS.basicReversed]);

   /**
    * Map a scraped card's sides onto the note type's fields. Basic types get
    * exactly { Front, Back }; a Basic card with real (mapped, non-empty) media
    * throws rather than dropping it (spec 027).
    */
   function buildFields(
     sc: ScrapedCard,
     noteTypeId: string,
     where: string,
   ): Record<string, string> {
     const media = {
       SideAAudio: mediaAudio(sc.SideAAudio),
       SideAImage: mediaImage(sc.SideAImage),
       SideBAudio: mediaAudio(sc.SideBAudio),
       SideBImage: mediaImage(sc.SideBImage),
     };
     if (BASIC_FAMILY.has(noteTypeId)) {
       const withMedia = Object.entries(media)
         .filter(([, v]) => v !== '')
         .map(([k]) => k);
       if (withMedia.length > 0) {
         throw new Error(
           `${where}: note type ${noteTypeId} has no media field, but the card has ${withMedia.join(', ')}`,
         );
       }
       return { Front: sc.SideA ?? '', Back: sc.SideB ?? '' };
     }
     return {
       SideA: sc.SideA ?? '',
       SideAAudio: media.SideAAudio,
       SideAImage: media.SideAImage,
       SideB: sc.SideB ?? '',
       SideBAudio: media.SideBAudio,
       SideBImage: media.SideBImage,
     };
   }
   ```

2. Change `buildNote` to take the fields instead of the scraped card. New signature
   `buildNote(guid: string, prior: Note | undefined, noteTypeId: string, fields: Record<string, string>, now: number): Note`;
   its body sets `fields,` in place of the inline object. Keep the property order
   of the returned note unchanged: `id, noteTypeId, fields, tags, created, modified, guid`.
   Update its doc comment to say "Build the note for one scraped card from its already-mapped fields."
3. In `transformBooks`, replace the `buildNote(...)` call with:
   ```ts
   const where = `book "${book.slug}" card ${sc.Card_ID}`;
   const fields = buildFields(sc, noteType.id, where);
   const note = buildNote(guid, prior, noteType.id, fields, now);
   ```
4. Append these tests. `basicBook` is a new top-level fixture placed right after `const empty`:

   ```ts
   const basicBook: SourceBook = {
     slug: 'js-demo',
     root: {
       Menu_ID: 10,
       MenuTitle: 'JS Demo',
       noteType: 'basic',
       children: [
         {
           Menu_ID: 11,
           MenuTitle: 'Flashcards: Study Mode',
           DeckType: 'Flashcards: Study Mode',
           cards: [1, 2, 3].map((n) => ({
             Card_ID: n,
             SideA: `q${n}`,
             SideB: `a${n}`,
             SideAAudio: null,
             SideBAudio: null,
             SideAImage: null,
             SideBImage: null,
           })),
         },
       ],
     },
   };
   ```

   ```ts
   it('imports a basic book as Front/Back notes with one card each, none in Listening (spec 027)', () => {
     const { notes, cards, decks } = transformBooks([basicBook], empty, 1000);
     expect(notes).toHaveLength(3);
     expect(notes.every((n) => n.noteTypeId === 'nt-basic')).toBe(true);
     expect(Object.keys(notes[0].fields)).toEqual(['Front', 'Back']);
     expect(notes[0].fields).toEqual({ Front: 'q1', Back: 'a1' });
     expect(cards).toHaveLength(3);
     expect(cards.map((c) => c.ord)).toEqual([0, 0, 0]);
     const deckId = decks.find((d) => d.name === 'JS Demo')!.id;
     expect(cards.every((c) => c.deckId === deckId)).toBe(true);
     expect(cards.some((c) => c.deckId === LISTENING_DECK_ID)).toBe(false);
   });

   it('throws when a basic card carries real media (spec 027)', () => {
     const withAudio = structuredClone(basicBook);
     withAudio.root.children![0].cards![1].SideBAudio = 'https://x.s3.amazonaws.com/b.mp3';
     expect(() => transformBooks([withAudio], empty, 1000)).toThrow(
       'book "js-demo" card 2: note type nt-basic has no media field, but the card has SideBAudio',
     );
   });

   it('silently drops junk media text on a basic card (spec 027)', () => {
     const junk = structuredClone(basicBook);
     junk.root.children![0].cards![0].SideAImage = 'not a url with spaces';
     const { notes } = transformBooks([junk], empty, 1000);
     expect(notes[0].fields).toEqual({ Front: 'q1', Back: 'a1' });
   });
   ```

**Done when**

- `npm test -w server` → 15 files, **100** tests pass, snapshot included.
- `npm run build -w server` exits 0.
- `npx eslint server/src/import/` exits 0.

**If blocked**
If the snapshot fails on field order, re-check step 1's literal key order. Do
not update the snapshot. If it still fails after one fix attempt, STOP and report.

---

### Step 5 — Resolve the note type per card, with a card-level override (tests 17, 18b)

**Model:** haiku

**Status:** done (2026-12-02) — 15 files / 102 tests, build 0, eslint 0, prettier clean, no `const ords`

**Depends on:** Step 4 — uses `buildFields`, `basicBook` and the `where` string it adds.

**Files**

- MODIFY `server/src/import/transform.ts` — anchors: `export interface ScrapedCard`, and the block in `transformBooks` from `const noteType = resolveNoteType(` through the inner `for (const ord of ords)` loop
- MODIFY `server/src/import/transform.test.ts` — append two tests
- DO NOT TOUCH: `buildCard`, `nextNewPosition`, `ensureDeck`

**Context**
Today the note type, `ords` and `templateByOrd` are hoisted once per book.
A card's own `noteType` hint must win over the book's, so the per-card values
move inside the card loop. The root hint is still resolved once, before the
walk, so a bad root hint throws even for an empty book. The position rule is
unchanged: each freshly built card consumes one new-queue position, in book
order. Iterating `noteType.templates` in order is the same as today's `ords`
order, so Spanish output is unchanged.

**Do**

1. In `ScrapedCard`, add above the index signature:
   ```ts
   /** Optional per-card note-type hint; overrides the book's (spec 027). */
   noteType?: string;
   ```
2. In `transformBooks`, replace the three hoisted lines (`const noteType = …`,
   `const ords = …`, `const templateByOrd = …`) and the comment above
   `templateByOrd` with:
   ```ts
   const bookNoteType = resolveNoteType(book.root.noteType, `book "${book.slug}"`);
   ```
3. Inside `for (const sc of node.cards)`, immediately after the `where` line from Step 4 and before `const fields = …`, add:
   ```ts
   const noteType = sc.noteType == null ? bookNoteType : resolveNoteType(sc.noteType, where);
   ```
4. Replace the inner `for (const ord of ords) { … }` loop with:
   ```ts
   // A template can pin its cards to a fixed deck (e.g. Listening),
   // overriding the book's ancestor-path deck; re-applied on every import so
   // a card stays put even if it was ever created before this rule existed.
   for (const template of noteType.templates) {
     const ord = template.ord;
     const cardId = `c${guid}-${ord}`;
     const priorCard = existingCardsById.get(cardId);
     const cardDeckId = template.deckId ?? deckId;
     cards.push(buildCard(cardId, priorCard, note.id, cardDeckId, ord, now, newCardPosition));
     // Only a freshly-built card consumes a new-queue position.
     if (!priorCard) newCardPosition++;
   }
   ```
5. Update the file header line `Each scraped card -> one "Spanish 2-sided" note -> one generated card.` to:
   `Each scraped card -> one note of the book's (or the card's own) note type -> one card per template.`
6. Append these tests:

   ```ts
   it('honours a per-card basicReversed override with consecutive new-queue positions (spec 027)', () => {
     const mixed = structuredClone(basicBook);
     mixed.root.children![0].cards![1].noteType = 'basicReversed';
     const { notes, cards, decks } = transformBooks([mixed], empty, 1000);
     expect(notes.map((n) => n.noteTypeId)).toEqual(['nt-basic', 'nt-basic-reversed', 'nt-basic']);
     expect(cards.map((c) => c.ord)).toEqual([0, 0, 1, 0]);
     expect(cards.map((c) => c.due)).toEqual([0, 1, 2, 3]);
     const deckId = decks.find((d) => d.name === 'JS Demo')!.id;
     expect(cards.every((c) => c.deckId === deckId)).toBe(true);
   });

   it('throws on an unknown per-card noteType hint, naming book, card and hint (spec 027)', () => {
     const bad = structuredClone(basicBook);
     bad.root.children![0].cards![2].noteType = 'reversed';
     expect(() => transformBooks([bad], empty, 1000)).toThrow(
       'book "js-demo" card 3: unknown noteType "reversed"',
     );
   });
   ```

**Done when**

- `npm test -w server` → 15 files, **102** tests pass, snapshot included.
- `npm run build -w server` exits 0.
- `npx eslint server/src/import/` exits 0.
- `grep -n "const ords" server/src/import/transform.ts` returns nothing.

**If blocked**
If the `due` sequence is not `[0, 1, 2, 3]`, the position counter moved
outside the template loop. Fix that only. If anything else fails, STOP and report.

---

### Step 6 — Pin basic re-import: idempotent, keeps scheduling, carries Listening (test 21)

**Model:** haiku

**Status:** done (2026-12-02) — 15 files / 104 tests; both new tests green first run, `transform.ts` untouched

**Depends on:** Step 4 — uses the `basicBook` fixture.

**Files**

- MODIFY `server/src/import/transform.test.ts` — append two tests
- DO NOT TOUCH: `server/src/import/transform.ts` (test-only step; if a test fails, that is a finding, not something to fix here)

**Do**

1. Append:

   ```ts
   it('re-imports a basic book idempotently and carries the Listening deck through (spec 027)', () => {
     const start = { decks: [buildListeningDeck()], notes: [], cards: [] };
     const first = transformBooks([basicBook], start, 1000);
     expect(first.decks.some((d) => d.id === LISTENING_DECK_ID)).toBe(true);
     const second = transformBooks([basicBook], first, 1000);
     expect(second).toEqual(first);
   });

   it('keeps scheduling on a reviewed basic card across re-import (spec 027)', () => {
     const first = transformBooks([basicBook], empty, 1000);
     const reviewed: Card = {
       ...first.cards[1],
       type: 'review',
       queue: 'review',
       interval: 9,
       ease: 2300,
       reps: 4,
       due: 77,
     };
     const cards = first.cards.map((c) => (c.id === reviewed.id ? reviewed : c));
     const second = transformBooks([basicBook], { ...first, cards }, 2000);
     const again = second.cards.find((c) => c.id === reviewed.id)!;
     expect(again).toMatchObject({
       type: 'review',
       queue: 'review',
       interval: 9,
       ease: 2300,
       reps: 4,
       due: 77,
     });
     expect(second.cards).toHaveLength(3);
   });
   ```

**Done when**

- `npm test -w server` → 15 files, **104** tests pass.

**If blocked**
If either test fails, STOP and report the failure output. Do not change `transform.ts`.

---

### Step 7 — Checkpoint: full suite, build, and zero-diff on live content

**Model:** haiku

**Status:** done (2026-12-02) — 15 files / 104 tests, build 0, `notes=3638 cards=7276 listening=3638`, ZERO-DIFF (re-confirmed by orchestrator)

**Depends on:** Step 1 — the baseline and `snap.mts`; Steps 3–6 — the new code.

**Files**

- none in the repo. Writes `$HOME/.cache/spec027/after.json`.

**Do**

1. `npm test -w server` and `npm run build -w server`.
2. `cd server && npx tsx "$HOME/.cache/spec027/snap.mts" "$(cd .. && pwd)" "$HOME/.cache/spec027" "$HOME/.cache/spec027/after.json"`
3. `cmp "$HOME/.cache/spec027/baseline.json" "$HOME/.cache/spec027/after.json" && echo ZERO-DIFF`
4. Re-confirm Steps 2–6 Done-when lines: `grep -n "const ords" server/src/import/transform.ts` is empty, and `grep -c '"noteTypeId": "nt-spanish-2sided"' server/src/import/__snapshots__/transform.test.ts.snap` is still `2` (the snapshot was never rewritten).

**Done when**

- 15 files, **104** tests pass; build exits 0.
- Step 2 prints `notes=3638 cards=7276 listening=3638`.
- Step 3 prints `ZERO-DIFF`.

**If blocked**
If `cmp` reports a difference, STOP. Report the first differing note or card
(`python3 -c` over both JSON files, comparing `notes[i]` / `cards[i]` until
the first mismatch). Do not continue to Step 8.

---

### Step 8 — Guard `runImport` against a store missing a resolved note type (test 22)

**Model:** haiku

**Status:** done (2026-12-02) — 16 files / 106 tests; tsc 0 and eslint 0 (exit codes re-checked by orchestrator); prettier clean

**Depends on:** Step 3 — a book can now resolve to `nt-basic`.

**Files**

- MODIFY `server/src/import/run.ts` — anchor: `export async function runImport`
- CREATE `server/src/import/run.test.ts`
- DO NOT TOUCH: `server/src/store/file-store.ts`, `server/src/store/seed.ts`, `server/src/import/cli.ts`

**Context**
`transformBooks` resolves against the seed's note types, but a live store's
`notetypes.json` is seeded only when the file is absent. An old store could
lack `nt-basic`, and an import would then write notes whose type the app
cannot find. The guard runs after `transformBooks` and **before**
`replaceAll`, so nothing is written on failure. `FileStore.getNoteTypes()`
already exists.

**Do**

1. In `run.ts`, add `import type { Note, NoteType } from '../models/index.js';` and this exported function above `runImport`:
   ```ts
   /** Note type ids the import's notes use that the target store does not define, sorted. */
   export function missingNoteTypeIds(notes: Note[], storeNoteTypes: NoteType[]): string[] {
     const have = new Set(storeNoteTypes.map((nt) => nt.id));
     return [...new Set(notes.map((n) => n.noteTypeId))].filter((id) => !have.has(id)).sort();
   }
   ```
2. In `runImport`, between `transformBooks(...)` and `await store.replaceAll(...)`, add:
   ```ts
   // transformBooks resolves against the seed's note types; the live store's
   // notetypes.json is seeded only when absent, so it can lack one (spec 027).
   const missing = missingNoteTypeIds(result.notes, store.getNoteTypes());
   if (missing.length > 0) {
     throw new Error(
       `import aborted: the store has no note type ${missing.join(', ')}; ` +
         'notetypes.json is seeded only when absent, so add the type before importing',
     );
   }
   ```
3. Create `server/src/import/run.test.ts`:

   ```ts
   import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
   import { tmpdir } from 'node:os';
   import { join } from 'node:path';

   import { afterEach, describe, expect, it, vi } from 'vitest';

   import type { FileStore } from '../store/file-store.js';
   import { buildSeedNoteTypes } from '../store/seed.js';
   import { runImport } from './run.js';

   const dirs: string[] = [];
   afterEach(() => {
     for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
   });

   function sourceDirWith(noteType: string): string {
     const dir = mkdtempSync(join(tmpdir(), 'spec027-'));
     dirs.push(dir);
     const card = {
       Card_ID: 1,
       SideA: 'q',
       SideB: 'a',
       SideAAudio: null,
       SideBAudio: null,
       SideAImage: null,
       SideBImage: null,
     };
     const book = {
       Menu_ID: 1,
       MenuTitle: 'Guard',
       noteType,
       children: [{ Menu_ID: 2, MenuTitle: 'Flashcards: Study Mode', cards: [card] }],
     };
     writeFileSync(join(dir, 'guard.json'), JSON.stringify(book));
     return dir;
   }

   function fakeStore(noteTypeIds: string[]) {
     const store = {
       getDecks: () => [],
       getNotes: () => [],
       getCards: () => [],
       getNoteTypes: () => buildSeedNoteTypes().filter((nt) => noteTypeIds.includes(nt.id)),
       replaceAll: vi.fn(async () => {}),
       flushAll: vi.fn(async () => {}),
     };
     return store;
   }

   describe('runImport note-type guard (spec 027)', () => {
     it('throws before writing when the store lacks a resolved note type', async () => {
       const store = fakeStore(['nt-spanish-2sided']);
       await expect(
         runImport(store as unknown as FileStore, sourceDirWith('basic')),
       ).rejects.toThrow('import aborted: the store has no note type nt-basic');
       expect(store.replaceAll).not.toHaveBeenCalled();
     });

     it('writes when the store defines every resolved note type', async () => {
       const store = fakeStore(['nt-basic']);
       await runImport(store as unknown as FileStore, sourceDirWith('basic'));
       expect(store.replaceAll).toHaveBeenCalledTimes(1);
     });
   });
   ```

4. Run `npx prettier --write server/src/import/run.test.ts server/src/import/run.ts`.

**Done when**

- `npm test -w server` → **16** files, **106** tests pass.
- `npm run build -w server` exits 0.
- `npx eslint server/src/import/` exits 0.

**If blocked**
If `getNoteTypes` does not exist on `FileStore`, STOP and report. Do not add it.

---

### Step 9 — Tool: emit `basic` at the root and `basicReversed` for `"reverse": true` cards

**Model:** haiku

**Status:** done (2026-12-02) — ruff check/format pass (ruff 0.16.4 is installed as a module); prints `basic [None, 'basicReversed']`; ruff E501 also made it wrap the old docstring `Output:` line (wording unchanged)

**Files**

- MODIFY `tools/article_to_deck.py` — anchors: `"noteType": "spanish2",` in `main()`, and the `cards.append(` dict
- DO NOT TOUCH: `h()`, `_prose()`, `card_id()`, `CODE_STYLE`, `FENCE` (fenced-code rendering is done and out of scope)

**Do**

1. Change the root's `"noteType": "spanish2",` to `"noteType": "basic",`.
2. Build each card dict as a variable `card = {…}` (same keys, same order as now), then before appending add:
   ```python
   if c.get("reverse") is True:
       card["noteType"] = "basicReversed"
   ```
3. In the module docstring's Input line, change the card shape to `{"q": "...", "a": "...", "reverse": true?}` and add the line:
   `Cards import as Basic notes (Front/Back, no Listening card); "reverse": true adds a Back -> Front card.`

**Done when**

- `python3 -m ruff check tools/article_to_deck.py && python3 -m ruff format --check tools/article_to_deck.py` pass (`ruff` is not on PATH here; CI does **not** check this tool — `ruff.toml` `include` omits it, see Analyst Discovered).
- Run in a scratch copy so the live `_source/` is untouched:
  ```sh
  T="$HOME/.cache/spec027/tool9"; rm -rf "$T"; mkdir -p "$T"
  printf '%s' '{"title":"T9","cards":[{"q":"one?","a":"1"},{"q":"two?","a":"2","reverse":true}]}' > "$T/qa.json"
  python3 tools/article_to_deck.py --qa "$T/qa.json" --slug spec027-tool9 && mv data/spanish/_source/spec027-tool9.json "$T/"
  python3 -c "import json;b=json.load(open('$T/spec027-tool9.json'));cs=b['children'][0]['cards'];print(b['noteType'],[c.get('noteType') for c in cs])"
  ```
  prints `basic [None, 'basicReversed']`.
- `ls data/spanish/_source/spec027-tool9.json` fails (the file was moved out).

**If blocked**
If `ruff format --check` fails only on lines this step did not touch, run
`python3 -m ruff format tools/article_to_deck.py` and report it. If it fails twice, STOP.

---

### Step 10 — Tool: accept the multi-deck `{"title", "decks": {…}}` input

**Model:** haiku

**Status:** done (2026-12-02) — ruff pass; `JavaScript::Async basic 1 27`; `[('Definitions', 47), ('Why & How', 45)]`; `_source/` clean apart from js-async.json

**Depends on:** Step 9 — reuses its per-card `reverse` handling.

**Files**

- MODIFY `tools/article_to_deck.py` — anchor: `def main()`
- DO NOT TOUCH: `h()`, `_prose()`, `card_id()`

**Context**
`tools/samples/how-the-internet-works.json` already has this shape:
`{"title", "url", "sources", "status", "decks": {"Definitions": [{q,a,src}], "Why & How": [...]}}`.
Extra keys (`sources`, `status`, `src`) are ignored. Each deck key becomes a
child node whose only child is a `"Flashcards: Study Mode"` node carrying the
cards. The importer collapses that leaf into its parent, so the deck becomes
`<prefix>::<title>::<key>`. Card_IDs are question hashes, unique across the
**whole book**: the `seen` dict is shared across keys, and a duplicate
question in a later key is skipped with the existing warning.

**Do**

1. Extract the per-card loop body into `def build_cards(raw: list, url: str, seen: dict[int, str]) -> list[dict]:`
   — same skip-empty and skip-duplicate warnings, same card dict, same `reverse` handling. `seen` is passed in, not created inside.
2. Add `def menu_id(text: str) -> int: return int(hashlib.sha1(text.encode()).hexdigest()[:8], 16)`
   and use it for the root (`root_id = menu_id(slug)`, unchanged value).
3. In `main()`, after loading `data`:
   - If `"cards" in data` and `"decks" in data`, print `input has both "cards" and "decks"; use one` to stderr and return 1. If it has neither, print `input needs "cards" or "decks"` and return 1.
   - `seen: dict[int, str] = {}`.
   - **`cards` form:** `children` is exactly today's single node, `[{"Menu_ID": root_id + 1, "MenuTitle": "Flashcards: Study Mode", "DeckType": "Flashcards: Study Mode", "cards": build_cards(data["cards"], url, seen)}]`.
   - **`decks` form:** for each `key, raw` in `data["decks"].items()` (input order), with `nid = menu_id(f"{title}::{key}")`, append
     `{"Menu_ID": nid, "MenuTitle": key, "children": [{"Menu_ID": nid + 1, "MenuTitle": "Flashcards: Study Mode", "DeckType": "Flashcards: Study Mode", "cards": built}]}`,
     skipping a key whose `built` list is empty (warn `skipping empty deck: <key>`).
   - The total-cards-zero check (`no cards to write`, return 1) counts across all nodes.
   - The final message prints the total card count and, for the decks form, `in N decks`.
4. In the module docstring, document the second input shape:
   `{"title": "...", "url": "...", "decks": {"<subdeck>": [{"q": "...", "a": "..."}]}}` → `<prefix>::<title>::<subdeck>`.

**Done when**

- `python3 -m ruff check tools/article_to_deck.py && python3 -m ruff format --check tools/article_to_deck.py` pass (`ruff` is not on PATH here; CI does **not** check this tool — `ruff.toml` `include` omits it, see Analyst Discovered).
- The single-deck path still produces the expected root (the full field-by-field
  regression against the pre-change output is Step 11's, on `js-async.json`):
  ```sh
  T="$HOME/.cache/spec027/tool10"; rm -rf "$T"; mkdir -p "$T"
  python3 tools/article_to_deck.py --qa study/cards/js-async.qa.json --slug spec027-cmp --prefix JavaScript
  mv data/spanish/_source/spec027-cmp.json "$T/after.json"
  ```
  then `python3 -c "import json;b=json.load(open('$T/after.json'));print(b['MenuTitle'],b['noteType'],len(b['children']),len(b['children'][0]['cards']))"`
  prints `JavaScript::Async basic 1 27`.
- Decks form on the sample:
  ```sh
  python3 tools/article_to_deck.py --qa tools/samples/how-the-internet-works.json --slug spec027-net && mv data/spanish/_source/spec027-net.json "$T/"
  python3 -c "import json;b=json.load(open('$T/spec027-net.json'));print([(n['MenuTitle'],len(n['children'][0]['cards'])) for n in b['children']])"
  ```
  prints `[('Definitions', 47), ('Why & How', 45)]`.
- `git status --short data/spanish/_source/` shows only `?? data/spanish/_source/js-async.json` (pre-existing).

**If blocked**
If the sample yields fewer than 47/45 cards, the `seen` dict or the duplicate
check changed. The sample has 92 distinct questions (verified at planning). Fix
only that. If it fails twice, STOP and report.

---

### Step 11 — Regenerate `js-async.json`, import it into a copy, and check that a note edit adds no card

**Model:** haiku

**Status:** done (2026-12-02) — `3665 27 27 3638`; note edit leaves `1` card; `basic`; `SAME`; port 3127 freed; live store untouched

**Depends on:** Steps 8–10 — the guarded importer and the updated tool.

**Files**

- MODIFY (regenerate) `data/spanish/_source/js-async.json` — untracked, never imported
- DO NOT TOUCH: any other file under `data/spanish/`. The import runs against a copy.

**Do**

1. Regenerate: `python3 tools/article_to_deck.py --qa study/cards/js-async.qa.json --slug js-async --prefix JavaScript`
   (expected: `wrote data/spanish/_source/js-async.json (27 cards)`).
2. Build the copy from Step 1's frozen store and source, plus the new file:
   ```sh
   ZD="$HOME/.cache/spec027"; rm -rf "$ZD/import-copy" "$ZD/src-js"
   cp -R "$ZD/store" "$ZD/import-copy"; cp -R "$ZD/books" "$ZD/src-js"
   cp data/spanish/_source/js-async.json "$ZD/src-js/"
   DATA_DIR="$ZD/import-copy" SOURCE_DIR="$ZD/src-js" npm run import
   ```
3. Check counts:
   ```sh
   python3 - "$ZD/import-copy" <<'EOF'
   import json, sys
   d = sys.argv[1]
   notes = json.load(open(f"{d}/notes.json")); cards = json.load(open(f"{d}/cards.json")); decks = json.load(open(f"{d}/decks.json"))
   js = next(x for x in decks if x["name"] == "JavaScript::Async")
   basic = [n for n in notes if n["noteTypeId"] == "nt-basic"]
   print(len(notes), len(basic), sum(c["deckId"] == js["id"] for c in cards), sum(c["deckId"] == "dec-listening" for c in cards))
   EOF
   ```
4. Edit check (stands in for "editing an imported Basic note in the UI creates no new card" — the UI calls this same route):
   ```sh
   cd server && (DEV_MODE=1 PORT=3127 DATA_DIR="$ZD/import-copy" npx tsx src/index.ts > "$ZD/server.log" 2>&1 &)
   for i in $(seq 40); do curl -sf localhost:3127/api/health >/dev/null && break; sleep 0.5; done
   NID=$(python3 -c "import json;print(next(n['id'] for n in json.load(open('$ZD/import-copy/notes.json')) if n['noteTypeId']=='nt-basic'))")
   curl -sf -X PATCH -H 'content-type: application/json' -d '{"fields":{"Front":"edited","Back":"edited"}}' localhost:3127/api/notes/$NID >/dev/null
   curl -sf localhost:3127/api/cards | python3 -c "import json,sys;print(sum(c['noteId']=='$NID' for c in json.load(sys.stdin)))"
   lsof -ti tcp:3127 | xargs kill 2>/dev/null; true
   ```

**Done when**

- Step 3 prints `3665 27 27 3638`.
- Step 4 prints `1`, and `lsof -ti tcp:3127` prints nothing afterwards.
- `python3 -c "import json;print(json.load(open('data/spanish/_source/js-async.json'))['noteType'])"` prints `basic`.
- The regenerated file equals the pre-change one apart from `noteType` (guards
  `SideB`, `Card_ID`, `Menu_ID` against the Step 10 refactor):
  ```sh
  python3 - "$HOME/.cache/spec027/js-async.before.json" data/spanish/_source/js-async.json <<'EOF'
  import json, sys
  a, b = (json.load(open(f)) for f in sys.argv[1:3])
  for x in (a, b): x.pop("noteType", None)
  print("SAME" if a == b else "DIFF")
  EOF
  ```
  prints `SAME`. If `DIFF`, STOP and report the first differing card.
- `git status --short data/spanish/` shows only the pre-existing `?? data/spanish/_source/js-async.json`.

**If blocked**
If the import throws `import aborted: the store has no note type nt-basic`, the
copied store predates the Basic seed. STOP and report — that is the guard
working, and the human decides. If `/api/cards` returns a shape that is not an
array, report the first 200 characters and STOP.

---

### Step 12 — Python check: the internet sample, with reverse cards, imported into a copy

**Model:** haiku

**Status:** done (2026-12-02) — `Definitions 50`, `Why & How 45`, `3 3757 3638`; repo untouched

**Depends on:** Step 11 — reuses `$ZD/src-js` and the frozen store.

**Files**

- none in the repo (all output is moved under `$HOME/.cache/spec027/`)

**Do**

1. Make a reversed variant and generate a book from it:
   ```sh
   ZD="$HOME/.cache/spec027"
   python3 -c "
   import json
   d = json.load(open('tools/samples/how-the-internet-works.json'))
   for c in d['decks']['Definitions'][:3]: c['reverse'] = True
   json.dump(d, open('$ZD/net-qa.json', 'w'), ensure_ascii=False)"
   python3 tools/article_to_deck.py --qa "$ZD/net-qa.json" --slug how-the-internet-works
   rm -rf "$ZD/net-copy" "$ZD/src-net"; cp -R "$ZD/store" "$ZD/net-copy"; cp -R "$ZD/src-js" "$ZD/src-net"
   mv data/spanish/_source/how-the-internet-works.json "$ZD/src-net/"
   DATA_DIR="$ZD/net-copy" SOURCE_DIR="$ZD/src-net" npm run import
   ```
2. Count:
   ```sh
   python3 - "$ZD/net-copy" <<'EOF'
   import json, sys
   d = sys.argv[1]
   notes = json.load(open(f"{d}/notes.json")); cards = json.load(open(f"{d}/cards.json")); decks = json.load(open(f"{d}/decks.json"))
   ids = {x["name"]: x["id"] for x in decks}
   for name in ("Articles::How the Internet Works::Definitions", "Articles::How the Internet Works::Why & How"):
       print(name.split("::")[-1], sum(c["deckId"] == ids[name] for c in cards))
   print(sum(n["noteTypeId"] == "nt-basic-reversed" for n in notes), len(notes), sum(c["deckId"] == "dec-listening" for c in cards))
   EOF
   ```

**Done when**

- Step 2 prints `Definitions 50`, `Why & How 45`, then `3 3757 3638`
  (47 + 3 reverse cards; 3,638 Spanish + 27 JS + 92 internet notes).
- `git status --short data/spanish/` shows only the pre-existing `?? data/spanish/_source/js-async.json`.

**If blocked**
If a deck name is missing from `decks.json`, print all deck names containing
`Internet` and STOP. Step 10's node shape did not collapse as planned.

---

### Step 13 — Checkpoint: every CI gate, locally

**Model:** haiku

**Status:** done (2026-12-02) — retried once: the worktree had no `node_modules` (server had been resolving the main checkout's, which lacks `@angular/build`), so `npm ci` first (lockfile unchanged). Then server 16/106, web 25/314, build/lint:ci/format:check/ruff all exit 0, `cmp` exit 0 (ZERO-DIFF)

**Depends on:** Steps 1–12.

**Files**

- none (if Prettier flags a file this spec touched, `npx prettier --write` that file only)

**Do**

1. `npm run test` (both workspaces; web is unchanged and must stay green)
2. `npm run build`
3. `npm run lint:ci`
4. `npm run format:check`
5. `python3 -m ruff check . && python3 -m ruff check tools/article_to_deck.py && python3 -m ruff format --check tools/article_to_deck.py` (`ruff check .` alone never reaches the tool: `ruff.toml` `include` omits it)
6. Re-run Step 7's `cmp` line against a fresh `after.json` (Step 7 commands 2–3).

**Done when**

- Server: 16 files, **106** tests pass; web tests all pass. Build, lint, format and ruff exit 0.
- `ZERO-DIFF` is printed again.
- `git status --short` lists only files named in Steps 2–11, root `STATE.md`
  (the run marker), plus the pre-existing untracked paths (`.claude/skills/article-deck/`, `study/`,
  `tools/article_to_deck.py`, `tools/samples/`, `specs/027-text-only-note-types/`,
  `data/spanish/_source/js-async.json`).

**If blocked**
If `format:check` fails on a file outside this spec's list, report it and do
not reformat it (scope discipline). Any other failure: STOP and report.

---

### Step 14 — Docs: `python-pipeline` skill

**Model:** haiku

**Status:** done (2026-12-02) — all five Done-when greps pass; diff reviewed by orchestrator

**Depends on:** Steps 3–10 — documents their behaviour.

**Files**

- MODIFY `.claude/skills/python-pipeline/SKILL.md` — anchors: `## Source book JSON shape` section, the line `default is \`spanish2\` (one card per note).`, and `## Tool specifics`
- DO NOT TOUCH: the `## Lessons (auto-appended)` section

**Do**

1. Replace the two lines starting `- Optional root \`noteType: "spanish2both"\`` with:
   ```md
   - Optional `noteType` hint, on the root (whole book) or on a single card (wins
     over the root's). Values: `spanish2` (default when absent; A → B plus a
     Listening card), `spanish2both` (A → B and B → A, no Listening card), `basic` (one Front → Back card,
     no Listening card), `basicReversed` (adds Back → Front). Any other value
     **fails the import** naming the book (and card) — there is no silent fallback.
   - Basic-family notes get exactly `{ Front: SideA, Back: SideB }`. A Basic card
     whose media maps to a real `[sound:…]`/`<img>` **fails the import**; junk
     media text is dropped silently, as for Spanish notes.
   - `runImport` aborts before writing if the target store's `notetypes.json`
     lacks a note type the import resolved (it is seeded only when absent).
   ```
2. Add to the shape block's card line: `noteType?` as an optional card key.
3. Under `## Tool specifics`, add a `tools/article_to_deck.py` bullet: emits
   `noteType: "basic"`; `"reverse": true` on a Q&A card emits `basicReversed`;
   input is `{"title","cards":[…]}` or `{"title","decks":{"<key>":[…]}}`, the
   latter giving `<prefix>::<title>::<key>`; Card_IDs are question hashes unique
   across the whole book; `--prefix` sets the top deck (default `Articles`);
   code in a triple-backtick fence becomes a `<pre>` block.
4. Add a `## Warnings` section (before `## Verification`) with two bullets:
   - **Import is wholesale.** `npm run import` replaces decks, notes and cards
     with book-derived rows: notes added in the UI and decks not from a book are
     deleted (only the Listening deck is carried through), and a card moved to
     another deck is put back. Don't hand-add notes to an imported deck.
   - **Changing a book's note type on re-import** keeps scheduling only on ords
     both types share (same card id); the note is re-stamped and other ords are
     dropped, their revlog rows orphaned. E.g. `spanish2` → `basic` keeps ord 0
     and drops the Listening card.

**Done when**

- `grep -c "basicReversed" .claude/skills/python-pipeline/SKILL.md` ≥ 2.
- `grep -n "one card per note" .claude/skills/python-pipeline/SKILL.md` returns nothing.
- `grep -n "## Warnings" .claude/skills/python-pipeline/SKILL.md` returns one line.
- `grep -n "(adds B → A)" .claude/skills/python-pipeline/SKILL.md` returns nothing, and
  `grep -n "becomes a.<pre>" .claude/skills/python-pipeline/SKILL.md` returns nothing
  (the `.` matches exactly one character, so it catches the Prettier-mangled form with no space before the backtick).
  (`npm run format:check` covers only `web/src` and `server/src` TS, not `.md`, so it is no check here.)

**If blocked**
If the anchor lines are not found, report the current section headings
(`grep -n '^#' …`) and STOP.

---

### Step 15 — Docs: `article-deck` and `scheduling-domain` skills

**Model:** haiku

**Status:** done (2026-12-02) — all three Done-when greps pass; article-deck read through by orchestrator

**Depends on:** Step 14 — links to its Warnings section.

**Files**

- MODIFY `.claude/skills/article-deck/SKILL.md` — anchors: step `2. **Write the cards**`, step `3. **Generate:**`
- MODIFY `.claude/skills/scheduling-domain/SKILL.md` — anchor: `## Card generation (server-side structure)`
- DO NOT TOUCH: either skill's `## Lessons (auto-appended)` section

**Do**

1. `article-deck`, step 2: after the JSON line, add the alternative multi-deck shape
   `{"title": "...", "url": "...", "decks": {"<subdeck>": [{"q": "...", "a": "..."}]}}`
   and a bullet: `"reverse": true` on a card adds a Back → Front card — use it
   for key terms only. Code in answers can go in ``` fences; it renders as a
   monospace block.
2. `article-deck`, step 3: note `--prefix <Top>` (default `Articles`), and that
   cards import as Basic notes (no Listening card).
3. `article-deck`, after step 4, add one line: `npm run import` is wholesale —
   see the Warnings in [[python-pipeline]]; never hand-add notes to an article deck.
4. `scheduling-domain`, at the end of the `## Card generation` section's prose
   (before the next `##`), add one line: `The importer resolves the note type per
card (a card's noteType hint overrides its book's); Basic types have no
deck-pinned template, so their cards stay in the book deck.`

**Done when**

- `grep -c "reverse" .claude/skills/article-deck/SKILL.md` ≥ 1, and
  `grep -c "prefix" .claude/skills/article-deck/SKILL.md` ≥ 1.
- `grep -n "resolves the note type per" .claude/skills/scheduling-domain/SKILL.md` returns one line.

---

### Step 16 — Post-code review (Large: "a review after coding")

**Model:** top-level

**Status:** done (2026-12-02) — Round 3 recorded: 8 NITs, no BLOCKER/MAJOR, no step re-opened

**Depends on:** Steps 1–15 all `done`.

**Files**

- MODIFY `specs/027-text-only-note-types/CriticReview.md` — append `## Round 3 (post-code)`
- Any fix a finding needs goes back through a haiku step (re-open the step it belongs to); this step edits no code itself.

**Do**

1. Spawn a fresh critic (Agent tool, read-only). Give it `Analyst.md`, this file,
   `git diff` of tracked files and the full text of every new file
   (`tools/article_to_deck.py`, `server/src/import/run.test.ts`, the `.snap`,
   both skills). It checks the diff against Analyst items 1–15 and tests 16–22,
   scope drift outside the declared `Files`, and hollow assertions (L-024).
2. Re-verify each finding against the code before accepting it, then record a
   `| # | Sev | Finding | Outcome |` table under `## Round 3 (post-code)`.
3. For each accepted BLOCKER/MAJOR, re-run the owning step via haiku, then re-run Step 13.

**Done when**

- `CriticReview.md` has a Round 3 table; no open BLOCKER or MAJOR remains.

---

### Step 17 — Wrap-up: acceptance walk, STATE.md, commits, archive

**Model:** top-level

**Status:** in progress (2026-12-02) — items 1–7 done (§4 ticked, pre-flight 0, AD-034, L-036/L-037, BACKLOG ×2, retrospective, marker removed, `data/` clean); commits and archive await user approval

**Depends on:** Steps 1–16 all `done`.

**Files**

- MODIFY `specs/STATE.md`, `specs/LESSONS.md` (only if a lesson came up), `specs/BACKLOG.md`,
  `specs/027-text-only-note-types/Analyst.md` (section 4 ticks, retrospective),
  `specs/027-text-only-note-types/tasks.md` (Status lines), root `STATE.md` (remove the run marker)
- MOVE `specs/027-text-only-note-types/` → `specs/archive/2026-12-DD-027-text-only-note-types/` via the tool

**Do**

1. Walk `Analyst.md` section 4 and tick each box with its evidence (Step 7/13
   `ZERO-DIFF`, Step 11 counts and `SAME`, Step 12 counts, Step 13 gates, Steps 14–15 greps).
2. **Pre-flight** (Analyst section 4): `git fetch origin && git show origin/main:data/spanish/decks.json | grep -c '"name": "\(JavaScript\|Articles\)::'` → expected `0`. If not 0, list those decks' note types before telling the user to import.
3. Add the decision to `specs/STATE.md` as the next free `AD-NNN`: the importer
   resolves note type per card; hints `spanish2`/`spanish2both`/`basic`/`basicReversed`;
   unknown hint and media-on-Basic fail the import; `runImport` guards missing note types.
4. Add dated entries to `specs/BACKLOG.md` (L-024: unscoped ideas go there, not
   Quick Tasks) for the Analyst `## Discovered` items: the wholesale import, and
   `ruff.toml` `include` omitting `tools/article_to_deck.py`.
5. Write a short `## Retrospective` at the **bottom of `Analyst.md`** (TEMPLATE.md
   "Retrospective"): what differed from the plan. Not in `tasks.md` — it is over
   the 20 KB archive cap and the archive tool drops it.
6. Remove `## Executing: 027-text-only-note-types` from the root `STATE.md`.
7. `git status --short data/spanish/` — `git checkout -- data/spanish/` for any tracked change (L-002). `js-async.json` stays (it is this spec's regenerated source).
8. **Feature commit — ask the user first.** Propose the path list explicitly:
   the server changes, `server/src/import/__snapshots__/`, `run.test.ts`,
   `tools/article_to_deck.py`, `tools/samples/`, `.claude/skills/` (three
   skills), `data/spanish/_source/js-async.json`, `specs/STATE.md`,
   `specs/BACKLOG.md`, root `STATE.md`, and the whole
   `specs/027-text-only-note-types/` folder (it is untracked; `archive_spec.py`
   runs `git mv`/`git rm`, which fail on untracked paths). **Ask** whether
   `study/` belongs in this PR. Commit only after a yes.
9. Archive (last commit of the feature PR, before merge): summarize the spec
   folder per the end-of-feature ritual, then
   `python3 tools/archive_spec.py specs/027-text-only-note-types` (dry run),
   then `--apply`; repoint any reference to the old path
   (`grep -rn "027-text-only-note-types" specs/ .claude/`);
   `python3 tools/state_rotate.py --check` (run `--apply` if it fails on size).
   Ask the user before committing the archive move.
10. After both commits exist: `RANGE_OVERRIDE=origin/main..HEAD bash scripts/clean-table-check.sh`.
    Before any commit it checks nothing (it reads committed history only), so
    it must run here, not earlier.

**Done when**

- Every box in Analyst section 4 is ticked with evidence and the pre-flight count is reported.
- The feature and archive commits exist (each user-approved), and
  `clean-table-check.sh` over `origin/main..HEAD` passes on them.
