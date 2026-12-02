// Shared import driver used by both the CLI and POST /api/import.

import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import type { Note, NoteType } from '../models/index.js';
import type { FileStore } from '../store/file-store.js';
import {
  transformBooks,
  type ImportResult,
  type ScrapedBook,
  type SourceBook,
} from './transform.js';

export function loadSourceBooks(dir: string): SourceBook[] {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_'));
  return files.map((f) => {
    const root = JSON.parse(readFileSync(join(dir, f), 'utf8')) as ScrapedBook;
    return { slug: basename(f, '.json'), root };
  });
}

/** Note type ids the import's notes use that the target store does not define, sorted. */
export function missingNoteTypeIds(notes: Note[], storeNoteTypes: NoteType[]): string[] {
  const have = new Set(storeNoteTypes.map((nt) => nt.id));
  return [...new Set(notes.map((n) => n.noteTypeId))].filter((id) => !have.has(id)).sort();
}

/** Transform all source books and persist the result, preserving scheduling. */
export async function runImport(store: FileStore, sourceDir: string): Promise<ImportResult> {
  const books = loadSourceBooks(sourceDir);
  const result = transformBooks(books, {
    decks: store.getDecks(),
    notes: store.getNotes(),
    cards: store.getCards(),
  });
  // transformBooks resolves against the seed's note types; the live store's
  // notetypes.json is seeded only when absent, so it can lack one (spec 027).
  const missing = missingNoteTypeIds(result.notes, store.getNoteTypes());
  if (missing.length > 0) {
    throw new Error(
      `import aborted: the store has no note type ${missing.join(', ')}; ` +
        'notetypes.json is seeded only when absent, so add the type before importing',
    );
  }
  await store.replaceAll({
    decks: result.decks,
    notes: result.notes,
    cards: result.cards,
  });
  await store.flushAll();
  return result;
}
