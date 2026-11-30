import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError, type Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiService } from '../api.service';
import { CollectionStore, todayNumber } from '../collection.store';
import type { Card, Collection, Deck, DeckOptions, RevlogEntry } from '../models';
import { StudyQueueService } from '../study-queue.service';
import { ConflictResolver } from './conflict-resolver';
import { OUTBOX_KEY } from './outbox-ops';
import { OutboxService } from './outbox.service';
import type { OutboxOp } from './outbox-types';

// --- fixtures copied from conflict-resolver.spec.ts ---

function makeCollection(): Collection {
  return {
    schemaVersion: 21,
    created: Date.now() - 86_400_000 * 100, // 100 days ago
    modified: Date.now(),
    dayCutoffHour: 4,
    defaultDeckOptionsId: 'opts1',
    tags: [],
    pausedAt: null,
  };
}

function makeDeck(overrides?: Partial<Deck>): Deck {
  return {
    id: 'd1',
    name: 'Default',
    parentId: null,
    optionsId: 'opts1',
    collapsed: false,
    ...overrides,
  };
}

function makeDeckOptions(overrides?: Partial<DeckOptions>): DeckOptions {
  return {
    id: 'opts1',
    name: 'Default',
    scheduler: 'sm2',
    new: {
      perDay: 20,
      steps: [1, 10],
      graduatingInterval: 1,
      easyInterval: 4,
      startingEase: 2500,
      insertionOrder: 'sequential',
    },
    review: {
      perDay: 200,
      maxInterval: 36500,
      easyBonus: 1.3,
      intervalModifier: 1.0,
      hardInterval: 1.2,
    },
    lapse: {
      steps: [10],
      newIntervalPct: 0.5,
      minInterval: 1,
      leechThreshold: 8,
      leechAction: 'suspend',
    },
    display: {
      newGatherOrder: 'latest_added_first',
      newSortOrder: 'template_then_rank',
      reviewOrder: 'due_first',
      buryNewSiblings: true,
      buryReviewSiblings: true,
      buryInterdaySiblings: false,
    },
    fsrs: {
      desiredRetention: 0.9,
      weights: [1.0, 1.0, 6.0, -0.6, -0.6, 0.02, 0.14],
      maxInterval: 36500,
      learningSteps: [0.33, 3],
      relearningSteps: [10],
    },
    ...overrides,
  };
}

function makeCard(overrides?: Partial<Card>): Card {
  return {
    id: 'card1',
    noteId: 'note1',
    deckId: 'd1',
    ord: 0,
    created: Date.now() - 86_400_000 * 10,
    modified: Date.now() - 60000,
    queue: 'review',
    type: 'review',
    due: 10,
    reps: 50,
    lapses: 0,
    left: 0,
    lastReviewed: Date.now() - 86_400_000 * 5,
    ease: 2500,
    interval: 10,
    stability: 20,
    difficulty: 5,
    rev: 'rev-123',
    ...overrides,
  };
}

function makeRevlog(overrides?: Partial<RevlogEntry>): RevlogEntry {
  return {
    id: 'rev-new-456',
    cardId: 'card1',
    button: 3, // good
    type: 'review',
    interval: 15,
    lastInterval: 10,
    factorOrStability: 2500,
    reviewedAt: Date.now() - 300000, // 5 minutes ago
    timeMs: 12345,
    ...overrides,
  };
}

// --- harness ---

type Send = (method: string, path: string, body: unknown) => Observable<unknown>;
interface ReviewBody {
  card: Card;
  revlog: RevlogEntry;
  expectedRev: string | null;
}

function conflict(card: Card): Observable<never> {
  return throwError(
    () => new HttpErrorResponse({ status: 409, error: { error: 'stale card', card } }),
  );
}

function reviewOp(id: string, cardId: string, expectedRev: string): OutboxOp {
  const revlog = makeRevlog({ id, cardId });
  return {
    id,
    method: 'POST',
    path: '/review',
    body: { card: makeCard({ id: cardId }), revlog, expectedRev },
    createdAt: Date.now(),
    attempts: 0,
    failedReason: null,
  };
}

function seed(ops: OutboxOp[]): void {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify({ version: 1, ops, failed: [], conflicts: [] }));
}

function setup(send: Send, cards: Card[]) {
  const sendMock = vi.fn<Send>(send);
  const api = {
    send: sendMock,
    getCollection: vi.fn(() =>
      of({
        // MAX_SAFE_INTEGER: stops unburyForNewDay() enqueueing a PATCH /collection mid-drain.
        collection: { ...makeCollection(), lastUnburyDay: Number.MAX_SAFE_INTEGER },
        notetypes: [],
        decks: [makeDeck()],
        deckoptions: [makeDeckOptions()],
      }),
    ),
    getCards: vi.fn(() => of(cards)),
  };
  TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
  // All synchronous, before the boot drain's first send settles (C-14).
  const store = TestBed.inject(CollectionStore);
  const load = vi.spyOn(store, 'load');
  const outbox = TestBed.inject(OutboxService);
  TestBed.inject(ConflictResolver);
  return { store, load, outbox, send: sendMock };
}

/** Op whose body.card is post-review: a review due in the future. */
function answeredOp(id: string, card: Card): OutboxOp {
  return {
    ...reviewOp(id, card.id, card.rev ?? 'none'),
    body: {
      card,
      revlog: makeRevlog({ id, cardId: card.id }),
      expectedRev: card.rev ?? null,
    },
  };
}

function buryOp(id: string, cardId: string): OutboxOp {
  return {
    id,
    method: 'PATCH',
    path: `/cards/${cardId}`,
    body: { queue: 'schedBuried' },
    createdAt: Date.now(),
    attempts: 0,
    failedReason: null,
  };
}

/** Stateful fake server: 409s each id in `conflictOnce` once, else stores
 *  and returns the card exactly as routes/index.ts does. */
function statefulSend(
  initial: Card[],
  conflictOnce: Set<string>,
  onSend?: (b: ReviewBody | null, path: string) => void,
): Send {
  const server = new Map(initial.map((c) => [c.id, c]));
  let clock = Date.now();
  return (_m, path, body) => {
    const m = /^\/cards\/(.+)$/.exec(path);
    if (m) {
      onSend?.(null, path);
      const next = { ...server.get(m[1])!, ...(body as Partial<Card>), modified: ++clock };
      server.set(m[1], next);
      return of(next);
    }
    if (path !== '/review') return of({});
    const b = body as ReviewBody;
    onSend?.(b, path);
    if (conflictOnce.delete(b.card.id)) return conflict(server.get(b.card.id)!);
    const stored = { ...b.card, modified: ++clock, rev: b.revlog.id };
    server.set(b.card.id, stored);
    return of(stored);
  };
}

describe('conflict drain (spec 025)', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('a stale queue of 5 conflicting ops on 5 cards drains fully in one pass, reloading once', async () => {
    const serverCardFor = (id: string): Card => makeCard({ id, rev: `server-${id}` });
    const cards = [1, 2, 3, 4, 5].map((n) => serverCardFor(`c${n}`));
    const conflicted = new Set<string>();
    seed([1, 2, 3, 4, 5].map((n) => reviewOp(`op-${n}`, `c${n}`, 'stale')));
    let conflicts409 = 0;
    const { load, outbox, send } = setup((method, path, body) => {
      if (path !== '/review') return of({});
      const b = body as ReviewBody;
      const id = b.card.id;
      if (!conflicted.has(id)) {
        conflicted.add(id);
        conflicts409++;
        return conflict(serverCardFor(id));
      }
      return of(b.card);
    }, cards);
    await outbox.drain();

    expect(outbox.pending()).toHaveLength(0);
    expect(outbox.conflicts()).toHaveLength(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(conflicts409).toBe(5);
    expect(send).toHaveBeenCalledTimes(10);
    for (const call of send.mock.calls) {
      expect(call[1]).toBe('/review');
    }
  });

  it('a lineage that keeps 409ing is parked after 2 re-applies; the queue behind drains', async () => {
    const serverCardFor = (id: string): Card => makeCard({ id, rev: `server-${id}` });
    const conflicted = new Set<string>();
    let c3Sends = 0;
    seed([
      reviewOp('op-1', 'c1', 'stale'),
      reviewOp('op-2', 'c2', 'stale'),
      reviewOp('op-A', 'c3', 'stale'),
      reviewOp('op-B', 'c4', 'stale'),
    ]);
    const { outbox, send } = setup(
      (method, path, body) => {
        if (path !== '/review') return of({});
        const b = body as ReviewBody;
        const id = b.card.id;
        if (id === 'c3') {
          c3Sends++;
          return conflict(serverCardFor(id));
        }
        if (id === 'c1' || id === 'c2') {
          if (!conflicted.has(id)) {
            conflicted.add(id);
            return conflict(serverCardFor(id));
          }
        }
        return of(b.card);
      },
      [1, 2, 3, 4].map((n) => serverCardFor(`c${n}`)),
    );
    await outbox.drain();

    expect(c3Sends).toBe(3);
    expect(outbox.conflicts()).toHaveLength(1);
    expect(outbox.conflicts()[0].conflictReason).toBe('reapply limit reached');
    expect(outbox.conflicts()[0].reapplies).toBe(2);
    expect(send.mock.calls.some((call) => (call[2] as ReviewBody).card.id === 'c4')).toBe(true);
    expect(outbox.pending()).toHaveLength(0);
  });

  it('an offline chain of 3 reviews of one card cascades and every review re-applies', async () => {
    let stored = makeCard({ id: 'c1', rev: 'server-0' });
    let conflicts409 = 0;
    const accepted: { expectedRev: string | null; revlogId: string }[] = [];
    seed([
      reviewOp('op-1', 'c1', 'local-0'),
      reviewOp('op-2', 'c1', 'op-1'),
      reviewOp('op-3', 'c1', 'op-2'),
    ]);
    const { load, outbox, send } = setup(
      (method, path, body) => {
        if (path !== '/review') return of({});
        const b = body as ReviewBody;
        if (b.expectedRev !== (stored.rev ?? null)) {
          conflicts409++;
          return conflict(stored);
        }
        stored = { ...b.card, rev: b.revlog.id };
        accepted.push({ expectedRev: b.expectedRev, revlogId: b.revlog.id });
        return of(stored);
      },
      [stored],
    );
    await outbox.drain();

    expect(send).toHaveBeenCalledTimes(6);
    expect(conflicts409).toBe(3);
    expect(load).toHaveBeenCalledTimes(1);
    expect(outbox.conflicts()).toHaveLength(0);
    expect(accepted).toHaveLength(3);
    expect(accepted[0].expectedRev).toBe('server-0');
    for (let i = 1; i < 3; i++) {
      expect(accepted[i].expectedRev).toBe(accepted[i - 1].revlogId);
    }
  });

  it('a new drain pass reloads again on its first conflict', async () => {
    const conflicted = new Set<string>();
    seed([reviewOp('op-1', 'c1', 'stale')]);
    const { load, outbox } = setup(
      (method, path, body) => {
        if (path !== '/review') return of({});
        const b = body as ReviewBody;
        const id = b.card.id;
        if (!conflicted.has(id)) {
          conflicted.add(id);
          return conflict(makeCard({ id, rev: `server-${id}` }));
        }
        return of(b.card);
      },
      [makeCard({ id: 'c1', rev: 'server-c1' }), makeCard({ id: 'c2', rev: 'server-c2' })],
    );
    await outbox.drain();
    expect(load).toHaveBeenCalledTimes(1);

    outbox.enqueue({
      id: 'op-2',
      method: 'POST',
      path: '/review',
      body: reviewOp('op-2', 'c2', 'stale').body,
    });
    await outbox.drain();

    // Regression guard, not a bug proof: also passes on pre-025 code (Analyst A5).
    expect(load).toHaveBeenCalledTimes(2);
    expect(outbox.conflicts()).toHaveLength(0);
  });

  it('reapplies is persisted on the replacement op before it is sent', async () => {
    const conflicted = new Set<string>();
    let persistedReapplies: number | undefined;
    let sendCount = 0;
    seed([reviewOp('op-1', 'c1', 'stale')]);
    const { outbox } = setup(
      (method, path, body) => {
        if (path !== '/review') return of({});
        sendCount++;
        const b = body as ReviewBody;
        const id = b.card.id;
        if (sendCount === 2) {
          const stored = JSON.parse(localStorage.getItem(OUTBOX_KEY)!) as { ops: OutboxOp[] };
          persistedReapplies = stored.ops[0].reapplies;
        }
        if (!conflicted.has(id)) {
          conflicted.add(id);
          return conflict(makeCard({ id, rev: `server-${id}` }));
        }
        return of(b.card);
      },
      [makeCard({ id: 'c1', rev: 'server-c1' })],
    );
    await outbox.drain();

    expect(persistedReapplies).toBe(1);
    expect(outbox.conflicts()).toHaveLength(0);
  });
});

describe('ack after a mid-drain reload (spec 026)', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const today = todayNumber(makeCollection());
  const pre = (id: string) => makeCard({ id, due: 10, rev: `server-${id}` });
  const post = (id: string, o?: Partial<Card>) =>
    makeCard({ id, due: today + 10, interval: 20, rev: `server-${id}`, ...o });

  it('a card answered behind a conflict is not re-served after the reload', async () => {
    const initial = [pre('W'), pre('X')];
    seed([reviewOp('op-A', 'W', 'stale'), answeredOp('op-B', post('X'))]);
    const { store, outbox } = setup(statefulSend(initial, new Set(['W'])), initial);
    await outbox.drain();

    const q = TestBed.inject(StudyQueueService);
    expect(q.start('d1')).toBe(true);
    expect(store.cards().find((c) => c.id === 'X')!.due).toBe(today + 10);
    expect(q.next({ now: Date.now(), today })?.id).not.toBe('X');
  });

  it('an earlier ack never rolls a card back past a later answer', async () => {
    const initial = [pre('W'), pre('X')];
    seed([
      reviewOp('op-A', 'W', 'stale'),
      answeredOp(
        'op-B1',
        post('X', { queue: 'learning', type: 'relearning', due: Date.now() - 1000 }),
      ),
      answeredOp('op-B2', post('X')),
    ]);
    const seen: Card[] = [];
    const { store, outbox } = setup(
      statefulSend(initial, new Set(['W']), (b) => {
        if (b?.revlog.id === 'op-B2') {
          seen.push(
            TestBed.inject(CollectionStore)
              .cards()
              .find((c) => c.id === 'X')!,
          );
        }
      }),
      initial,
    );
    await outbox.drain();

    expect(seen).toHaveLength(1);
    expect(seen[0].queue).not.toBe('learning');
    const x = store.cards().find((c) => c.id === 'X')!;
    expect(x.due).toBe(today + 10);
    expect(x.queue).toBe('review');
  });

  it('review then bury of the same card ends post-review and buried', async () => {
    const initial = [pre('W'), pre('X')];
    seed([reviewOp('op-A', 'W', 'stale'), answeredOp('op-B', post('X')), buryOp('bury-X', 'X')]);
    const { store, outbox } = setup(statefulSend(initial, new Set(['W'])), initial);
    await outbox.drain();

    const x = store.cards().find((c) => c.id === 'X')!;
    expect(x.due).toBe(today + 10);
    expect(x.queue).toBe('schedBuried');
  });

  it('a bury queued behind a conflict survives the reload', async () => {
    // W must exist on the fake server: a 409 for a card the server lacks carries
    // no card, the resolver never reloads, and the cache stays empty.
    const initial = [pre('W'), pre('X')];
    seed([reviewOp('op-A', 'W', 'stale'), buryOp('bury-X', 'X')]);
    const { store, outbox } = setup(statefulSend(initial, new Set(['W'])), initial);
    await outbox.drain();

    expect(store.cards().find((c) => c.id === 'X')!.queue).toBe('schedBuried');
  });

  it("a 200 that is not this op's card leaves the cache alone", async () => {
    const initial = [pre('W'), pre('X'), pre('Y'), pre('Z')];
    let wConflicted = false;
    seed([
      reviewOp('op-A', 'W', 'stale'),
      answeredOp('op-B1', post('X')),
      answeredOp('op-B2', post('Y')),
      answeredOp('op-B3', post('Z')),
    ]);
    const replies: Record<string, Card | null> = {
      'op-B1': post('W', { due: 777 }),
      'op-B2': post('Z', { due: 888 }),
      'op-B3': null,
    };
    const send: Send = (_m, path, body) => {
      if (path !== '/review') return of({});
      const b = body as ReviewBody;
      if (b.card.id === 'W' && !wConflicted) {
        wConflicted = true;
        return conflict(pre('W'));
      }
      if (b.revlog.id in replies) return of(replies[b.revlog.id]);
      return of(b.card);
    };
    const { store, outbox } = setup(send, initial);
    await outbox.drain();

    expect(outbox.pending()).toHaveLength(0);
    const due = (id: string) => store.cards().find((c) => c.id === id)!.due;
    expect(due('X')).toBe(10);
    expect(due('Y')).toBe(10);
    expect(due('Z')).toBe(10);
    expect(due('W')).not.toBe(777);
  });

  it('existing replies still drain', async () => {
    const serverCardFor = (id: string): Card => makeCard({ id, rev: `server-${id}` });
    const cards = [1, 2, 3, 4, 5].map((n) => serverCardFor(`c${n}`));
    const conflicted = new Set<string>();
    seed([1, 2, 3, 4, 5].map((n) => reviewOp(`op-${n}`, `c${n}`, 'stale')));
    let conflicts409 = 0;
    const { load, outbox, send } = setup((method, path, body) => {
      if (path !== '/review') return of({});
      const b = body as ReviewBody;
      const id = b.card.id;
      if (!conflicted.has(id)) {
        conflicted.add(id);
        conflicts409++;
        return conflict(serverCardFor(id));
      }
      return of(b.card);
    }, cards);
    await outbox.drain();

    expect(outbox.pending()).toHaveLength(0);
    expect(outbox.conflicts()).toHaveLength(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(conflicts409).toBe(5);
    expect(send).toHaveBeenCalledTimes(10);
    for (const call of send.mock.calls) {
      expect(call[1]).toBe('/review');
    }
  });
});
