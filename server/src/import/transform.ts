// Transform scraped McGraw Hill "menu tree" book JSON into the canonical model.
//
// Scraped shape (per book file):
//   { Menu_ID, MenuTitle, language, children: [ ...nodes ] }
// where a node is { Menu_ID, MenuTitle, DeckType, children?, cards? } and a
// card is { Card_ID, SideA, SideB, SideAAudio, SideBAudio, SideAImage, ... }.
//
// Mapping:
//   - Each book's MenuTitle is the root deck. Nested non-card nodes become
//     subdecks joined by "::". A node that directly carries `cards` is collapsed
//     into its parent (its title — usually "Flashcards: Study Mode" — is dropped).
//   - Each scraped card -> one note of the book's (or the card's own) note type -> one card per template.
//   - Identity is derived deterministically from (bookSlug, Card_ID) so re-import
//     reconciles in place and preserves scheduling state on surviving cards.

import { createHash } from 'node:crypto';

import type { Card, Deck, Note, NoteType } from '../models/index.js';
import { LISTENING_DECK_ID, NOTE_TYPE_IDS, buildSeedNoteTypes } from '../store/seed.js';

/** Note types keyed by id, so a book can select one and we can read its templates. */
const NOTE_TYPES_BY_ID = new Map(buildSeedNoteTypes().map((nt) => [nt.id, nt]));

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
    throw new Error(`${where}: unknown noteType "${String(hint)}" (expected one of: ${expected})`);
  }
  const noteType = NOTE_TYPES_BY_ID.get(id);
  if (!noteType) throw new Error(`seed note type missing: ${id}`);
  return noteType;
}

export interface ScrapedCard {
  Card_ID: number;
  SideA: string | null;
  SideB: string | null;
  SideAAudio: string | null;
  SideBAudio: string | null;
  SideAImage: string | null;
  SideBImage: string | null;
  /** Optional per-card note-type hint; overrides the book's (spec 027). */
  noteType?: string;
  [k: string]: unknown;
}

export interface ScrapedNode {
  Menu_ID: number;
  MenuTitle: string;
  DeckType?: string;
  children?: ScrapedNode[];
  cards?: ScrapedCard[];
}

export interface ScrapedBook extends ScrapedNode {
  language?: string;
  /** Optional note-type hint: spanish2 (default), spanish2both, basic, basicReversed. */
  noteType?: string;
}

export interface SourceBook {
  slug: string; // file basename without extension
  root: ScrapedBook;
}

export interface ExistingState {
  decks: Deck[];
  notes: Note[];
  cards: Card[];
}

export interface ImportResult {
  decks: Deck[];
  notes: Note[];
  cards: Card[];
}

function hash(input: string): string {
  return createHash('sha1').update(input).digest('hex').slice(0, 16);
}

const DECK_SEP = '::';

const IMAGE_RE = /\.(jpe?g|png|gif|webp|svg)$/i;

/** A value is usable media only if it's a clean http(s) URL (no junk text). */
function isUrl(v: string | null | undefined): v is string {
  return v != null && v !== '' && /^https?:\/\/\S+$/.test(v) && !/\s/.test(v);
}

/** A site-relative media path served by the app (e.g. "/media/foo.mp3"). */
function isLocalMedia(v: string | null | undefined): v is string {
  return v != null && v !== '' && /^\/media\/\S+$/.test(v) && !/\s/.test(v);
}

function mediaImage(url: string | null): string {
  const ok = (isUrl(url) && IMAGE_RE.test(url)) || (isLocalMedia(url) && IMAGE_RE.test(url));
  if (!ok || !url) return '';
  const safe = url.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<img src="${safe}">`;
}

function mediaAudio(url: string | null): string {
  return isUrl(url) || isLocalMedia(url) ? `[sound:${url}]` : '';
}

interface DeckRegistry {
  byName: Map<string, Deck>;
  /** Insertion order. Holds the decks themselves so it cannot drift from `byName`. */
  order: Deck[];
}

/**
 * Next free position in the "new" queue. Mirrors `nextNewPosition` in
 * routes/index.ts and migrations.ts (kept local — the importer must not
 * depend on the route module). New-card `due` is a queue position, so the
 * next free slot is one past the current maximum.
 */
function nextNewPosition(cards: Card[]): number {
  let max = -1;
  for (const c of cards) if (c.queue === 'new' && c.due > max) max = c.due;
  return max + 1;
}

/** Note types with plain Front/Back fields and nowhere to put media. */
const BASIC_FAMILY = new Set<string>([NOTE_TYPE_IDS.basic, NOTE_TYPE_IDS.basicReversed]);

/**
 * Map a scraped card's sides onto the note type's fields. Basic types get
 * exactly { Front, Back }; a Basic card with real (mapped, non-empty) media
 * throws rather than dropping it (spec 027).
 */
function buildFields(sc: ScrapedCard, noteTypeId: string, where: string): Record<string, string> {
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

/**
 * Build the note for one scraped card from its already-mapped fields. `guid` is
 * the identity hash — see the header comment; `prior` preserves the existing
 * note's id and creation time so re-import reconciles in place.
 */
function buildNote(
  guid: string,
  prior: Note | undefined,
  noteTypeId: string,
  fields: Record<string, string>,
  now: number,
): Note {
  return {
    id: prior?.id ?? 'n' + guid,
    noteTypeId,
    fields,
    tags: [],
    created: prior?.created ?? now,
    modified: now,
    guid,
  };
}

/**
 * Build one card for a note. An existing card keeps ALL its scheduling state
 * (`due`, `queue`, `type`, `reps`, `ease`, `interval`, FSRS fields) and only has
 * its placement refreshed; a fresh card gets the standard "new" defaults, with
 * `due` as its position in the new-card queue (see `scheduling-domain`).
 * The caller advances `newCardPosition` only when a fresh card is built.
 */
function buildCard(
  cardId: string,
  priorCard: Card | undefined,
  noteId: string,
  deckId: string,
  ord: number,
  now: number,
  newCardPosition: number,
): Card {
  if (priorCard) {
    // Preserve scheduling state; only refresh placement.
    return { ...priorCard, noteId, deckId, ord, modified: now };
  }
  return {
    id: cardId,
    noteId,
    deckId,
    ord,
    type: 'new',
    queue: 'new',
    due: newCardPosition,
    reps: 0,
    lapses: 0,
    left: 0,
    lastReviewed: null,
    created: now,
    modified: now,
    ease: 2500,
    interval: 0,
    stability: null,
    difficulty: null,
  };
}

/** Ensure a deck (and all its ancestors) exists; return its id. */
function ensureDeck(
  reg: DeckRegistry,
  fullName: string,
  existingByName: Map<string, Deck>,
): string {
  const cached = reg.byName.get(fullName);
  if (cached) return cached.id;

  const parts = fullName.split(DECK_SEP);
  let parentId: string | null = null;
  let acc = '';
  for (let i = 0; i < parts.length; i++) {
    acc = i === 0 ? parts[0] : acc + DECK_SEP + parts[i];
    let deck = reg.byName.get(acc);
    if (!deck) {
      // Reuse existing id (and collapsed state) so re-import is stable.
      const prior = existingByName.get(acc);
      deck = {
        id: prior?.id ?? 'd' + hash(acc),
        name: acc,
        parentId,
        optionsId: prior?.optionsId ?? 'opts-default',
        collapsed: prior?.collapsed ?? false,
      };
      reg.byName.set(acc, deck);
      reg.order.push(deck);
    }
    parentId = deck.id;
  }
  // `parts` always has at least one element, so the loop always assigns.
  return parentId ?? '';
}

export function transformBooks(
  books: SourceBook[],
  existing: ExistingState,
  now: number = Date.now(),
): ImportResult {
  const existingDecksByName = new Map(existing.decks.map((d) => [d.name, d]));
  const existingNotesByGuid = new Map(existing.notes.map((n) => [n.guid, n]));
  const existingCardsById = new Map(existing.cards.map((c) => [c.id, c]));

  const reg: DeckRegistry = { byName: new Map(), order: [] };
  const notes: Note[] = [];
  const cards: Card[] = [];
  // Start past every already-existing new card's position so freshly-imported
  // cards queue up behind them instead of jumping the line (audit B5).
  // Mirrors `nextNewPosition` in routes/index.ts and migrations.ts (kept
  // local — the importer must not depend on the route module).
  let newCardPosition = nextNewPosition(existing.cards);

  for (const book of books) {
    const rootTitle = book.root.MenuTitle;
    const bookNoteType = resolveNoteType(book.root.noteType, `book "${book.slug}"`);

    const walk = (node: ScrapedNode, ancestorPath: string[]): void => {
      if (Array.isArray(node.cards) && node.cards.length > 0) {
        // Collapse this node into its parent: the deck is the ancestor path.
        const deckName = ancestorPath.length > 0 ? ancestorPath.join(DECK_SEP) : rootTitle;
        const deckId = ensureDeck(reg, deckName, existingDecksByName);

        for (const sc of node.cards) {
          const guid = hash(`${book.slug}:${sc.Card_ID}`);
          const prior = existingNotesByGuid.get(guid);
          const where = `book "${book.slug}" card ${sc.Card_ID}`;
          const noteType = sc.noteType == null ? bookNoteType : resolveNoteType(sc.noteType, where);
          const fields = buildFields(sc, noteType.id, where);
          const note = buildNote(guid, prior, noteType.id, fields, now);
          notes.push(note);

          // A template can pin its cards to a fixed deck (e.g. Listening),
          // overriding the book's ancestor-path deck; re-applied on every import so
          // a card stays put even if it was ever created before this rule existed.
          for (const template of noteType.templates) {
            const ord = template.ord;
            const cardId = `c${guid}-${ord}`;
            const priorCard = existingCardsById.get(cardId);
            const cardDeckId = template.deckId ?? deckId;
            cards.push(
              buildCard(cardId, priorCard, note.id, cardDeckId, ord, now, newCardPosition),
            );
            // Only a freshly-built card consumes a new-queue position.
            if (!priorCard) newCardPosition++;
          }
        }
      }

      for (const child of node.children ?? []) {
        walk(child, [...ancestorPath, node.MenuTitle]);
      }
    };

    // Seed the root deck so empty books still appear, then walk.
    ensureDeck(reg, rootTitle, existingDecksByName);
    walk(book.root, []);
  }

  const decks = [...reg.order];
  // The Listening deck is never an ancestor-path deck (it's not derived from
  // any book's menu tree), so it would otherwise be silently dropped here —
  // decks.json is fully replaced by this function's output. Carry it through
  // unchanged if it already exists (created by the startup migration).
  const listeningDeck = existing.decks.find((d) => d.id === LISTENING_DECK_ID);
  if (listeningDeck) decks.push(listeningDeck);
  return { decks, notes, cards };
}
