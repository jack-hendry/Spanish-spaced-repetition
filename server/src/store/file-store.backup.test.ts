// readForBackup (spec 028): bytes match disk, pending writes land first,
// quiet files are not rewritten, a torn revlog tail is trimmed.

import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Card, Note } from '../models/index.js';
import { FileStore } from './file-store.js';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'srs-filestore-backup-'));
  mkdirSync(dir, { recursive: true });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Seed the store with a minimal non-empty cards.json and notes.json. */
function seedPopulatedStore(dataDir: string): { card: Card; note: Note } {
  const note: Note = {
    id: 'n1',
    noteTypeId: 'nt-test',
    fields: { Front: 'front', Back: 'back' },
    tags: [],
    created: 1000,
    modified: 2000,
    guid: 'n1',
  };

  const card: Card = {
    id: 'c1-0',
    noteId: 'n1',
    deckId: 'deck-a',
    ord: 0,
    type: 'new',
    queue: 'new',
    due: 0,
    reps: 0,
    lapses: 0,
    left: 0,
    lastReviewed: 0,
    created: 1000,
    modified: 2000,
    ease: 2500,
    interval: 0,
    stability: null,
    difficulty: null,
  };

  writeFileSync(join(dataDir, 'notes.json'), JSON.stringify([note], null, 2), 'utf8');
  writeFileSync(join(dataDir, 'cards.json'), JSON.stringify([card], null, 2), 'utf8');

  return { card, note };
}

describe('FileStore.readForBackup', () => {
  it('returns bytes identical to the file on disk', async () => {
    seedPopulatedStore(dir);
    const store = new FileStore(dir, { debounceMs: 0 });
    await store.init();

    const bytes = await store.readForBackup('cards');
    expect(bytes).not.toBeNull();
    expect(bytes!.equals(readFileSync(join(dir, 'cards.json')))).toBe(true);
  });

  it('lands a pending debounced cards write before reading', async () => {
    seedPopulatedStore(dir);
    const store = new FileStore(dir, { debounceMs: 60_000 });
    await store.init();

    store.getCards()[0].interval = 99;
    store.saveCardsSoon();

    const bytes = await store.readForBackup('cards');
    const parsed = JSON.parse(bytes!.toString('utf8')) as Card[];
    expect(parsed[0].interval).toBe(99);
  });

  it('does not rewrite a file with no pending write', async () => {
    seedPopulatedStore(dir);
    const store = new FileStore(dir, { debounceMs: 0 });
    await store.init();

    const notesPath = join(dir, 'notes.json');
    const mtimeBefore = statSync(notesPath).mtimeMs;
    await store.readForBackup('notes');
    expect(statSync(notesPath).mtimeMs).toBe(mtimeBefore);
  });

  it('trims a torn trailing revlog line', async () => {
    const store = new FileStore(dir, { debounceMs: 0 });
    await store.init();
    // Written after init(): init() parses every revlog line, so a torn tail
    // present at boot would throw there. This simulates the race at read time.
    writeFileSync(join(dir, 'revlog.ndjson'), '{"id":"a"}\n{"id":"b"}\n{"id":"c', 'utf8');

    const bytes = await store.readForBackup('revlog');
    expect(bytes!.toString('utf8')).toBe('{"id":"a"}\n{"id":"b"}\n');
  });

  it('returns null when the file does not exist', async () => {
    const store = new FileStore(dir, { debounceMs: 0 });
    await store.init();

    expect(await store.readForBackup('revlog')).toBeNull();
  });
});
