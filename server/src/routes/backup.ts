// GET /api/backup/:file — the scheduled backup's read path (spec 028, AD-035).
// Bearer-token auth, separate from basicAuth; the token unlocks this route
// only. Mounted after the rate limiters and BEFORE basicAuth, in dev too.

import type { RequestHandler } from 'express';

import { safeEqual } from '../middleware/auth.js';
import type { FileStore, StoreFileKey } from '../store/file-store.js';

const ALLOWED = new Map<string, StoreFileKey>([
  ['collection.json', 'collection'],
  ['notetypes.json', 'notetypes'],
  ['decks.json', 'decks'],
  ['deckoptions.json', 'deckoptions'],
  ['notes.json', 'notes'],
  ['cards.json', 'cards'],
  ['revlog.ndjson', 'revlog'],
]);

export function backupRoute(
  store: FileStore,
  token: string | null,
): RequestHandler<{ file: string }> {
  return async (req, res) => {
    const [scheme, presented] = (req.get('authorization') ?? '').split(' ');
    // Same guard as basicAuth: no token part is a 401, never a 500 from
    // safeEqual(undefined). `split` can yield fewer parts than the type says.
    if (!presented || scheme.toLowerCase() !== 'bearer') {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    // Always compare, even when unset, so a wrong token and an unset one cost the same.
    const match = safeEqual(presented, token ?? '');
    if (!match || token === null) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    if (req.method !== 'GET') {
      res.set('Allow', 'GET').status(405).json({ error: 'method not allowed' });
      return;
    }
    const key = ALLOWED.get(req.params.file);
    const bytes = key ? await store.readForBackup(key) : null;
    if (!bytes) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.set('Cache-Control', 'no-store').type('application/octet-stream').send(bytes);
  };
}
