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
    await expect(runImport(store as unknown as FileStore, sourceDirWith('basic'))).rejects.toThrow(
      'import aborted: the store has no note type nt-basic',
    );
    expect(store.replaceAll).not.toHaveBeenCalled();
  });

  it('writes when the store defines every resolved note type', async () => {
    const store = fakeStore(['nt-basic']);
    await runImport(store as unknown as FileStore, sourceDirWith('basic'));
    expect(store.replaceAll).toHaveBeenCalledTimes(1);
  });
});
