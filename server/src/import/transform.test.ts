import { describe, expect, it } from 'vitest';

import type { Card } from '../models/index.js';
import { transformBooks, type SourceBook } from './transform.js';
import { LISTENING_DECK_ID, buildListeningDeck } from '../store/seed.js';

const book: SourceBook = {
  slug: 'demo',
  root: {
    Menu_ID: 1,
    MenuTitle: 'Demo Spanish',
    children: [
      {
        Menu_ID: 2,
        MenuTitle: 'Chapter 1',
        children: [
          {
            Menu_ID: 3,
            MenuTitle: 'Flashcards: Study Mode',
            DeckType: 'Flashcards: Study Mode',
            cards: [
              {
                Card_ID: 100,
                SideA: 'aunt',
                SideB: 'la tía',
                SideAAudio: 'https://x.s3.amazonaws.com/a.mp3',
                SideBAudio: null,
                SideAImage: null,
                SideBImage: 'https://x.s3.amazonaws.com/not a url with spaces',
              },
            ],
          },
        ],
      },
    ],
  },
};

const empty = { decks: [], notes: [], cards: [] };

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

describe('transformBooks', () => {
  it('collapses the study-mode leaf into its parent deck', () => {
    const { decks } = transformBooks([book], empty, 1000);
    const names = decks.map((d) => d.name);
    expect(names).toContain('Demo Spanish');
    expect(names).toContain('Demo Spanish::Chapter 1');
    // The "Flashcards: Study Mode" container must not become a deck level.
    expect(names).not.toContain('Demo Spanish::Chapter 1::Flashcards: Study Mode');
  });

  it('nests subdecks via parentId', () => {
    const { decks } = transformBooks([book], empty, 1000);
    const root = decks.find((d) => d.name === 'Demo Spanish')!;
    const ch1 = decks.find((d) => d.name === 'Demo Spanish::Chapter 1')!;
    expect(root.parentId).toBeNull();
    expect(ch1.parentId).toBe(root.id);
  });

  it('maps a scraped card to one note + two new cards (A→B and Listening) with media filtered', () => {
    const { notes, cards } = transformBooks([book], empty, 1000);
    expect(notes).toHaveLength(1);
    expect(cards).toHaveLength(2);
    const n = notes[0];
    expect(n.fields.SideA).toBe('aunt');
    expect(n.fields.SideB).toBe('la tía');
    // valid audio url -> [sound:...]
    expect(n.fields.SideAAudio).toBe('[sound:https://x.s3.amazonaws.com/a.mp3]');
    // junk image url (spaces / no extension) -> dropped
    expect(n.fields.SideBImage).toBe('');
    // Both cards should be new
    expect(cards[0].type).toBe('new');
    expect(cards[0].queue).toBe('new');
    expect(cards[1].type).toBe('new');
    expect(cards[1].queue).toBe('new');
    // ords should be 0 and 1
    expect(cards.map((c) => c.ord).sort()).toEqual([0, 1]);
  });

  it('escapes quote/angle-bracket characters in an image URL (audit C1)', () => {
    const malicious: SourceBook = {
      slug: 'demo-xss',
      root: {
        Menu_ID: 1,
        MenuTitle: 'Demo XSS',
        children: [
          {
            Menu_ID: 2,
            MenuTitle: 'Flashcards: Study Mode',
            DeckType: 'Flashcards: Study Mode',
            cards: [
              {
                Card_ID: 200,
                SideA: 'x',
                SideB: 'y',
                SideAAudio: null,
                SideBAudio: null,
                SideAImage: 'https://x.s3.amazonaws.com/"><script>alert(1)</script>.jpg',
                SideBImage: null,
              },
            ],
          },
        ],
      },
    };
    const { notes } = transformBooks([malicious], empty, 1000);
    const html = notes[0].fields.SideAImage;
    expect(html).not.toContain('"><script>');
    expect(html).toContain('&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('accepts site-relative local audio and generates both directions for spanish2both', () => {
    const twoWay: SourceBook = {
      slug: 'phrasal',
      root: {
        Menu_ID: 9,
        MenuTitle: 'Phrasal Verbs',
        noteType: 'spanish2both',
        children: [
          {
            Menu_ID: 10,
            MenuTitle: 'Flashcards: Study Mode',
            DeckType: 'Flashcards: Study Mode',
            cards: [
              {
                Card_ID: 200,
                SideA: 'to call off',
                SideB: 'cancelar',
                SideAAudio: '/media/200-to-call-off.mp3',
                SideBAudio: null,
                SideAImage: null,
                SideBImage: null,
              },
            ],
          },
        ],
      },
    };
    const { notes, cards } = transformBooks([twoWay], empty, 1000);
    expect(notes).toHaveLength(1);
    // local path survives as a [sound:] marker
    expect(notes[0].fields.SideAAudio).toBe('[sound:/media/200-to-call-off.mp3]');
    expect(notes[0].noteTypeId).toBe('nt-spanish-2sided-both');
    // both study directions -> two cards (ord 0 and ord 1)
    expect(cards).toHaveLength(2);
    expect(cards.map((c) => c.ord).sort()).toEqual([0, 1]);
  });

  it('is idempotent and preserves scheduling on re-import', () => {
    const first = transformBooks([book], empty, 1000);
    // Simulate the ord-0 card having been reviewed.
    const reviewed: Card = {
      ...first.cards[0],
      type: 'review',
      queue: 'review',
      interval: 15,
      ease: 2400,
      reps: 3,
      due: 50,
    };
    const second = transformBooks(
      [book],
      { decks: first.decks, notes: first.notes, cards: [reviewed] },
      2000,
    );
    expect(second.cards).toHaveLength(2);
    // ord-0 card should be preserved with its review state
    expect(second.cards.find((c) => c.ord === 0)?.id).toBe(first.cards[0].id);
    expect(second.cards.find((c) => c.ord === 0)?.type).toBe('review');
    // ord-1 card (Listening) should be new
    expect(second.cards.find((c) => c.ord === 1)?.type).toBe('new');
    expect(second.cards[0].interval).toBe(15);
    expect(second.cards[0].reps).toBe(3);
    // deck ids stable too
    expect(second.decks.map((d) => d.id).sort()).toEqual(first.decks.map((d) => d.id).sort());
  });

  it('seeds new-card positions past the existing new queue instead of restarting at 0 (audit B5)', () => {
    // A pre-existing new card, unrelated to this book, already sitting at
    // the back of a long new-card queue.
    const priorNewCard: Card = {
      id: 'c-unrelated',
      noteId: 'n-unrelated',
      deckId: 'd-other',
      ord: 0,
      type: 'new',
      queue: 'new',
      due: 4000,
      reps: 0,
      lapses: 0,
      left: 0,
      lastReviewed: null,
      created: 0,
      modified: 0,
      ease: 2500,
      interval: 0,
      stability: null,
      difficulty: null,
    };
    const { cards } = transformBooks([book], { decks: [], notes: [], cards: [priorNewCard] }, 1000);
    // Freshly-created cards must queue up behind the existing new card, not
    // jump ahead of it by restarting at position 0.
    for (const c of cards) {
      expect(c.due).toBeGreaterThan(priorNewCard.due);
    }
    expect(cards.map((c) => c.due).sort((a, b) => a - b)).toEqual([4001, 4002]);
  });

  it('imports the ord-1 Listening card into the dedicated Listening deck', () => {
    const { cards } = transformBooks([book], empty, 1000);
    const ord1 = cards.find((c) => c.ord === 1)!;
    expect(ord1.deckId).toBe(LISTENING_DECK_ID);
    // ord-0 stays in the book's own deck.
    expect(cards.find((c) => c.ord === 0)!.deckId).not.toBe(LISTENING_DECK_ID);
  });

  it('keeps a re-imported Listening card in the Listening deck and carries the deck through', () => {
    const first = transformBooks([book], empty, 1000);
    // Simulate a Listening card that had drifted into the book deck, and an
    // existing Listening deck (created by the startup migration).
    const drifted: Card = {
      ...first.cards.find((c) => c.ord === 1)!,
      deckId: 'some-book-deck',
    };
    const existing = {
      decks: [...first.decks.filter((d) => d.id !== LISTENING_DECK_ID), buildListeningDeck()],
      notes: first.notes,
      cards: [first.cards.find((c) => c.ord === 0)!, drifted],
    };

    const second = transformBooks([book], existing, 2000);

    // The re-imported ord-1 card is pinned back to the Listening deck.
    expect(second.cards.find((c) => c.ord === 1)!.deckId).toBe(LISTENING_DECK_ID);
    // The Listening deck survives the full decks.json replacement.
    expect(second.decks.some((d) => d.id === LISTENING_DECK_ID)).toBe(true);
  });

  it('pins spanish2 output for hint-less and explicit spanish2 books (regression, spec 027)', () => {
    const explicit: SourceBook = {
      slug: 'demo-explicit',
      root: { ...book.root, MenuTitle: 'Demo Explicit', noteType: 'spanish2' },
    };
    expect(transformBooks([book, explicit], empty, 1000)).toMatchSnapshot();
  });

  it('throws on an unknown root noteType hint, naming the book and the hint (spec 027)', () => {
    const bad: SourceBook = { slug: 'typo-book', root: { ...book.root, noteType: 'basik' } };
    expect(() => transformBooks([bad], empty, 1000)).toThrow(
      'book "typo-book": unknown noteType "basik"',
    );
  });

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
});
