// Integration coverage for GET /api/backup/:file (spec 028, AD-035): bearer
// auth, the file allowlist, traversal rejection, the no-store cache header,
// the revlog torn-tail trim, and the failed-attempt rate limit. Runs the real
// Express app over a FileStore in a temp dir.

import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ServerConfig } from './config.js';
import { createApp } from './app.js';
import type { Card, Note } from './models/index.js';
import { FileStore } from './store/file-store.js';

const TOKEN = 'x'.repeat(40);
const bearer = (t: string): Record<string, string> => ({ authorization: `Bearer ${t}` });
const originalDataDir = process.env.DATA_DIR;

async function api(base: string, path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  return fetch(`${base}${path}`, { ...init, headers });
}

function basicAuth(user: string, password: string): string {
  return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
}

/** Seed a non-empty cards.json and notes.json before init (copied from file-store.flush.test.ts). */
function seedPopulatedStore(dataDir: string): void {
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
}

interface Harness {
  dir: string;
  store: FileStore;
  server: ReturnType<express.Express['listen']>;
  base: string;
}

async function startHarness(
  config: Omit<ServerConfig, 'port' | 'allowEmptyStore' | 'staticDir' | 'bodyLimit'>,
): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'srs-backup-'));
  process.env.DATA_DIR = dir;
  seedPopulatedStore(dir);

  const store = new FileStore(dir, { debounceMs: 0 });
  await store.init();

  const app = createApp(store, {
    ...config,
    port: 0,
    allowEmptyStore: false,
    staticDir: null,
    bodyLimit: '2mb',
  });
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  return { dir, store, server, base: `http://127.0.0.1:${port}` };
}

async function stopHarness(h: Harness): Promise<void> {
  await h.store.flushAll();
  await new Promise<void>((r) =>
    h.server.close(() => {
      r();
    }),
  );
  rmSync(h.dir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
}

describe('backup route, hardened, token set', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness({
      hardened: true,
      authUser: 'u',
      authPassword: 'p',
      backupToken: TOKEN,
    });
  });

  afterAll(async () => {
    await stopHarness(h);
  });

  it('no header → 401', async () => {
    const res = await api(h.base, '/api/backup/cards.json');
    expect(res.status).toBe(401);
  });

  it('Basic u:p → 401', async () => {
    const res = await api(h.base, '/api/backup/cards.json', {
      headers: { authorization: basicAuth('u', 'p') },
    });
    expect(res.status).toBe(401);
  });

  it('wrong bearer token → 401', async () => {
    const res = await api(h.base, '/api/backup/cards.json', {
      headers: bearer('y'.repeat(40)),
    });
    expect(res.status).toBe(401);
  });

  it('Bearer with no token → 401, not 500', async () => {
    const res = await api(h.base, '/api/backup/cards.json', {
      headers: { authorization: 'Bearer' },
    });
    expect(res.status).toBe(401);
  });

  it('bearer and BEARER schemes both → 200', async () => {
    const lower = await api(h.base, '/api/backup/cards.json', {
      headers: { authorization: `bearer ${TOKEN}` },
    });
    const upper = await api(h.base, '/api/backup/cards.json', {
      headers: { authorization: `BEARER ${TOKEN}` },
    });
    expect(lower.status).toBe(200);
    expect(upper.status).toBe(200);
  });

  it('body is byte-identical to the file on disk, and cache-control is no-store', async () => {
    const res = await api(h.base, '/api/backup/cards.json', { headers: bearer(TOKEN) });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.equals(readFileSync(join(h.dir, 'cards.json')))).toBe(true);
  });

  it('non-allowlisted name → 404', async () => {
    const res = await api(h.base, '/api/backup/secrets.json', { headers: bearer(TOKEN) });
    expect(res.status).toBe(404);
  });

  it('..%2fcards.json → 404', async () => {
    const res = await api(h.base, '/api/backup/..%2fcards.json', { headers: bearer(TOKEN) });
    expect(res.status).toBe(404);
  });

  it('%2e%2e%2fcollection.json → 404', async () => {
    const res = await api(h.base, '/api/backup/%2e%2e%2fcollection.json', {
      headers: bearer(TOKEN),
    });
    expect(res.status).toBe(404);
  });

  it('POST with valid token → 405', async () => {
    const res = await api(h.base, '/api/backup/cards.json', {
      method: 'POST',
      headers: bearer(TOKEN),
    });
    expect(res.status).toBe(405);
  });

  it('valid token on /api/cards → 401', async () => {
    const res = await api(h.base, '/api/cards', { headers: bearer(TOKEN) });
    expect(res.status).toBe(401);
  });

  it('revlog.ndjson with a torn tail → served without it', async () => {
    const fullLine = JSON.stringify({ id: 'r1', cardId: 'c1-0', ts: 1000, ease: 3 });
    mkdirSync(h.dir, { recursive: true });
    appendFileSync(join(h.dir, 'revlog.ndjson'), `${fullLine}\n{"id":"torn`);

    const res = await api(h.base, '/api/backup/revlog.ndjson', { headers: bearer(TOKEN) });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.endsWith('\n')).toBe(true);
    expect(text.split('\n').filter((l) => l.length > 0)).toHaveLength(1);
    expect(text).not.toContain('torn');
  });
});

describe('backup route, hardened, token unset', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness({
      hardened: true,
      authUser: 'u',
      authPassword: 'p',
      backupToken: null,
    });
  });

  afterAll(async () => {
    await stopHarness(h);
  });

  it('any bearer token → 401', async () => {
    const res = await api(h.base, '/api/backup/cards.json', { headers: bearer(TOKEN) });
    expect(res.status).toBe(401);
  });
});

describe('backup route, dev mode', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness({
      hardened: false,
      authUser: '',
      authPassword: '',
      backupToken: TOKEN,
    });
  });

  afterAll(async () => {
    await stopHarness(h);
  });

  it('no header → 401', async () => {
    const res = await api(h.base, '/api/backup/cards.json');
    expect(res.status).toBe(401);
  });

  it('valid token → 200', async () => {
    const res = await api(h.base, '/api/backup/cards.json', { headers: bearer(TOKEN) });
    expect(res.status).toBe(200);
  });
});

describe('backup route, rate limit', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness({
      hardened: true,
      authUser: 'u',
      authPassword: 'p',
      backupToken: TOKEN,
    });
  });

  afterAll(async () => {
    await stopHarness(h);
  });

  it('21st failed attempt in the window → 429', async () => {
    for (let i = 0; i < 20; i++) {
      const res = await api(h.base, '/api/backup/cards.json', {
        headers: bearer('y'.repeat(40)),
      });
      expect(res.status).toBe(401);
    }
    const res = await api(h.base, '/api/backup/cards.json', {
      headers: bearer('y'.repeat(40)),
    });
    expect(res.status).toBe(429);
  });
});
