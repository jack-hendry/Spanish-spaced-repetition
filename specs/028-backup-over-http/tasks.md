# 028 — tasks

**12 steps, in order. Do not skip ahead, do not batch two steps into one edit.**
Every step ends at a green build. Branch: `spec-028-backup-over-http`.
Baseline before Step 1: `npm test -w server` → **106 tests, 16 files** pass.

**Pre-flight (top-level, before Step 1, with the human's approval):** the
tree carries uncommitted work that predates this spec: the
`block-spec-work-on-main` hook and its test, `.claude/settings.json`,
`.github/workflows/ci.yml`, and edits to `CLAUDE.md`, `specs/STATE.md` and
`specs/STATE-ARCHIVE.md`. The human decided (2026-12-03) that it ships **in
this PR**. Commit it, plus `specs/028-backup-over-http/`, as its own commit on
this branch **before Step 1**, so Step 8's edits to `CLAUDE.md` and `STATE.md`
do not mix with it. Stage those paths by name; never stage `data/spanish/`
(live state, L-002; it already carries changes to `cards.json` and
`collection.json` that no step may discard).

Decisions made at planning time (do not reopen them in a step):

- **Allowlist lives in the route** as a `Map` from file name to store key; the
  request name is only ever a `Map` key, never joined into a path.
- **The store owns reading.** A new `FileStore.readForBackup(key)` awaits that
  file's writes, reads the bytes, and trims a torn `revlog.ndjson` tail.
- **Buffered, not streamed.** The largest file is ~2.9 MB, and the revlog has
  to be read whole to trim it anyway. One code path (`res.send(buffer)`) beats
  two. Recorded here as the one deviation from Analyst item 5's "streams".
- **`app.all`, not `app.get`.** Auth runs first for every method; after auth, a
  non-`GET` gets `405` with `Allow: GET`. So an unauthenticated `POST` gets the
  same 401 as an unauthenticated `GET`. `app.all` does not map `HEAD` to
  `GET`, so an authenticated `HEAD` gets 405 too; curl uses `GET`, so this is
  accepted.
- **curl retries 429 too, bounded** (deviation from Analyst item 7, "never
  on 4xx"). Plain `--retry` retries 408/429 as well as 5xx and timeouts, and
  honours `Retry-After`. `--retry-max-time 120` caps the total, and the job
  gets `timeout-minutes: 10`. A 429 means the limiter is already tripped, so
  one more counted failure changes nothing for the human.
- **Rollout happens from the feature branch, before merge** (Steps 10–11), so
  B-001 closes and the spec is archived inside this PR (`specs/TEMPLATE.md`,
  "Ordering rules"). Nothing is deployed, no secret is set and nothing is
  revoked without the human's go-ahead in that step.

---

### Step 1 — Add `backupToken` to `ServerConfig`

**Model:** haiku

**Status:** done

**Files**

- MODIFY `server/src/config.ts` — anchors: `export interface ServerConfig`, `export function loadConfig`
- MODIFY `server/src/config.test.ts` — append tests inside `describe('loadConfig'`
- MODIFY `server/src/app.integration.test.ts` — both `const config: ServerConfig = {` literals
- DO NOT TOUCH: `server/src/app.ts`, `server/src/index.ts`, anything under `web/`

**Context**
`loadConfig` already hard-fails a hardened boot without `AUTH_*` by throwing
`ConfigError`; the token follows the same fail-safe style. Read
`.claude/skills/testing-playbook/SKILL.md` first.

**Do**

1. In `ServerConfig`, after `authPassword: string;`, add:
   ```ts
   /** Bearer token for GET /api/backup/:file only (spec 028). Null = unset, and the route then refuses everyone. */
   backupToken: string | null;
   ```
2. In `loadConfig`, after the `AUTH_USER`/`AUTH_PASSWORD` check, add:
   ```ts
   const rawBackupToken = (env.BACKUP_TOKEN ?? '').trim();
   const backupToken = rawBackupToken === '' ? null : rawBackupToken;
   // A short token is a typo or a placeholder, never a real secret.
   if (hardened && backupToken !== null && backupToken.length < 32) {
     throw new ConfigError('BACKUP_TOKEN must be at least 32 characters when set.');
   }
   ```
   and add `backupToken,` to the returned object after `authPassword,`.
3. In both `ServerConfig` literals in `app.integration.test.ts`, add
   `backupToken: null,` after the `authPassword` line.
4. Append to `config.test.ts` (inside `describe('loadConfig'`), using the
   existing `AUTH_USER: 'testuser', AUTH_PASSWORD: 'testpass'` pair:
   - `'BACKUP_TOKEN unset → backupToken is null'`
   - `'BACKUP_TOKEN empty or whitespace → backupToken is null'` (check both `''` and `'   '`)
   - `'BACKUP_TOKEN of 31 chars throws ConfigError when hardened'` (`'a'.repeat(31)`)
   - `'BACKUP_TOKEN of 32 chars round-trips'` (`'a'.repeat(32)`)
   - `'short BACKUP_TOKEN is allowed in dev mode'` (`DEV_MODE: '1'`, `BACKUP_TOKEN: 'short'` → `backupToken === 'short'`)

**Done when**

- `npm test -w server` → **111 tests** pass (was 106).
- `npm run build -w server` exits 0.

**If blocked**
If the baseline is not 106 passing tests before you start, STOP and report the
actual count. Do not fix unrelated failures.

---

### Step 2 — Add `FileStore.readForBackup`

**Model:** haiku

**Status:** done

**Depends on:** none (shares no file with Step 1)

**Files**

- MODIFY `server/src/store/file-store.ts` — anchors: `interface FileNames`, `async saveCards()`
- CREATE `server/src/store/file-store.backup.test.ts`
- DO NOT TOUCH: `flushAll()`, `saveCards()`, `appendRevlog()` — the `flushAll` race is a separate Quick Task (Analyst `## Discovered`)

**Context**
`saveCards()` is the exemplar: cancel the pending debounced timer, await the
in-flight write, then write. The new method does the same for any key, but only
writes if a write was actually pending — it must not rewrite a quiet file.
`revlog` has no in-memory copy (`appendRevlog` appends directly), so it has
nothing to flush; instead a concurrent `appendFile` can leave a partial last
line, which is trimmed. Test exemplar: `server/src/store/file-store.flush.test.ts`
(temp dir per test, `seedPopulatedStore`).

**Do**

1. Directly below `interface FileNames { ... }` add:
   ```ts
   /** A file the store owns, by key. */
   export type StoreFileKey = keyof FileNames;
   ```
2. Directly after `saveCards()` add:
   ```ts
   /**
    * The on-disk bytes of one store file, for the backup route (spec 028).
    * First lands any pending debounced write and awaits an in-flight one, so
    * the bytes are at least as new as the last mutation. A torn trailing
    * revlog line (an append racing this read) is trimmed, never served.
    * Null if the file does not exist yet.
    */
   async readForBackup(key: StoreFileKey): Promise<Buffer | null> {
     if (key !== 'revlog') {
       const pending = this.pending.get(key);
       if (pending) {
         clearTimeout(pending);
         this.pending.delete(key);
         const inFlightWrite = this.inFlight.get(key);
         if (inFlightWrite) await inFlightWrite;
         await this.flush(key);
       } else {
         const inFlightWrite = this.inFlight.get(key);
         if (inFlightWrite) await inFlightWrite;
       }
     }
     const path = this.path(key);
     if (!existsSync(path)) return null;
     const bytes = await readFile(path);
     if (key !== 'revlog') return bytes;
     return bytes.subarray(0, bytes.lastIndexOf(0x0a) + 1);
   }
   ```
3. Create `file-store.backup.test.ts` with these cases (copy the
   `seedPopulatedStore` helper and the `beforeEach`/`afterEach` from
   `file-store.flush.test.ts`):
   - `'returns bytes identical to the file on disk'` — `readForBackup('cards')` equals `readFileSync(join(dir,'cards.json'))` (`Buffer.equals`).
   - `'lands a pending debounced cards write before reading'` — store with `{ debounceMs: 60_000 }`; mutate `store.getCards()[0].interval = 99`; call `saveCardsSoon()`; `readForBackup('cards')` parsed as JSON has `interval === 99`.
   - `'does not rewrite a file with no pending write'` — record `statSync(...).mtimeMs` of `notes.json`, call `readForBackup('notes')`, mtime unchanged.
   - `'trims a torn trailing revlog line'` — write `revlog.ndjson` as `'{"id":"a"}\n{"id":"b"}\n{"id":"c'`; result is exactly `'{"id":"a"}\n{"id":"b"}\n'`.
   - `'returns null when the file does not exist'` — `readForBackup('revlog')` on a store with no revlog file.

**Done when**

- `npm test -w server -- file-store.backup.test.ts` → 5 tests pass.
- `npm test -w server` → **116 tests** pass (was 111).
- `npm run build -w server` exits 0.

**If blocked**
If `this.pending` / `this.inFlight` are not `Map<keyof FileNames, ...>` as
described, STOP and report — the store changed since planning.

---

### Step 3 — Add the backup route and mount it before `basicAuth`

**Model:** haiku

**Status:** done — deviation: return type is `RequestHandler<{ file: string }>` (installed Express types make bare `req.params.file` `string | string[]`, failing `tsc`); route body unchanged.

**Depends on:** Step 1 — reads `config.backupToken`; Step 2 — calls `store.readForBackup` and imports `StoreFileKey`

**Files**

- CREATE `server/src/routes/backup.ts`
- MODIFY `server/src/app.ts` — anchors: `app.use(basicAuth(config.authUser, config.authPassword));`, `app.use(cors());`
- DO NOT TOUCH: `server/src/middleware/auth.ts` (import `safeEqual` from it, do not edit it), `server/src/routes/index.ts`

**Context**
`/api/health` is the one anonymous route (AD-015). This route is **not**
anonymous: it has its own bearer check. It must sit after both rate limiters
(so failures count toward the 20-per-15-min limiter) and before `basicAuth`
(so Basic credentials never reach it). Every refusal before the allowlist is
the same 401 — whether the token is wrong, missing, Basic, or unset on the
server — so a caller cannot learn whether backup is configured.

**Do**

1. Create `server/src/routes/backup.ts`:

   ```ts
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

   export function backupRoute(store: FileStore, token: string | null): RequestHandler {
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
   ```

2. In `app.ts`, add `import { backupRoute } from './routes/backup.js';` with
   the other route import, and directly after the `export function createApp`
   opening line's `app.set('trust proxy', 1);`, declare
   `const backup = backupRoute(store, config.backupToken);`.
3. In `app.ts`, immediately **before** `app.use(basicAuth(config.authUser, config.authPassword));` insert:
   ```ts
   // After both limiters (failures count), before basicAuth (spec 028).
   app.all('/api/backup/:file', backup);
   ```
4. In `app.ts`, immediately **after** `app.use(cors());` insert:
   ```ts
   // Dev too: the backup route is never open unauthenticated (spec 028).
   app.all('/api/backup/:file', backup);
   ```

**Done when**

- `grep -c "app.all('/api/backup/:file', backup)" server/src/app.ts` → `2`.
- `npm run build -w server` exits 0.
- `npm run lint:ci` exits 0. The repo runs `strictTypeChecked` with
  `noUncheckedIndexedAccess` off, so `scheme?.` or `presented ?? ''` would
  fail `no-unnecessary-condition`. The code above was linted clean at
  planning time; if lint fails, the code drifted from this step.
- `npm test -w server` → **116 tests** pass (unchanged; behaviour is tested in Step 4).

**If blocked**
If `config.backupToken` or `store.readForBackup` does not exist, STOP —
Step 1 or 2 did not land.

---

### Step 4 — Integration tests for the backup route

**Model:** haiku

**Status:** done — 16/16; teardown `delete`s `DATA_DIR` when it was unset (the copied pattern would set the string `"undefined"`).

**Depends on:** Step 3 — exercises the mounted route

**Files**

- CREATE `server/src/backup.integration.test.ts`
- DO NOT TOUCH: `server/src/app.integration.test.ts` (its hardened suite shares one rate limiter; the 429 test here must not starve it)

**Context**
Copy the harness from `app.integration.test.ts`: `mkdtempSync` dir,
`process.env.DATA_DIR = dir`, `FileStore`, `createApp`, `app.listen(0)`, the
`api()` and `basicAuth()` helpers, and the `afterAll` teardown. Use
`TOKEN = 'x'.repeat(40)` and `bearer = (t) => ({ authorization: \`Bearer ${t}\` })`.
Seed a non-empty `cards.json`and`notes.json`before`store.init()`by
copying`seedPopulatedStore`from`file-store.flush.test.ts`.
**URL normalisation trap:** `fetch`collapses a bare`..`or`%2e%2e` path
segment before sending, so those never reach the server. Use the exact paths
below — each keeps the traversal inside one segment.

**Do**
Four `describe` blocks, each with its own temp dir and server:

1. `describe('backup route, hardened, token set')` (`hardened: true`, `authUser: 'u'`, `authPassword: 'p'`, `backupToken: TOKEN`):
   - `'no header → 401'` on `/api/backup/cards.json`
   - `'Basic u:p → 401'`
   - `'wrong bearer token → 401'` (`'y'.repeat(40)`)
   - `'Bearer with no token → 401, not 500'` (header exactly `'Bearer'`)
   - `'bearer and BEARER schemes both → 200'`
   - `'body is byte-identical to the file on disk'` — `Buffer.from(await res.arrayBuffer()).equals(readFileSync(join(dir,'cards.json')))`, and `cache-control` header is `no-store`
   - `'non-allowlisted name → 404'` (`/api/backup/secrets.json`)
   - `'..%2fcards.json → 404'` and `'%2e%2e%2fcollection.json → 404'`
   - `'POST with valid token → 405'`
   - `'valid token on /api/cards → 401'`
   - `'revlog.ndjson with a torn tail → served without it'` — `appendFileSync` a revlog of one full line plus `'{"id":"torn'`; body ends with `'\n'` and has 1 line
2. `describe('backup route, hardened, token unset')` (`backupToken: null`):
   - `'any bearer token → 401'` (send `TOKEN`)
3. `describe('backup route, dev mode')` (`hardened: false`, `backupToken: TOKEN`):
   - `'no header → 401'`
   - `'valid token → 200'`
4. `describe('backup route, rate limit')` (hardened, token set):
   - `'21st failed attempt in the window → 429'` — 20 requests with a wrong token all return 401, the 21st returns 429.

**Done when**

- `npm test -w server -- backup.integration.test.ts` → **16 tests** pass.
- `npm test -w server` → **132 tests** pass (was 116).

**If blocked**
If the 429 case gets 401 on the 21st call, check that the route sits after
both `rateLimit(` calls in `app.ts`; if it does, STOP and report rather than
changing the limiter.

---

### Step 5 — Checkpoint: server

**Model:** haiku

**Status:** done — 132 tests; build, lint, format green (Prettier rewrapped `routes/backup.ts` and `file-store.backup.test.ts`).

**Depends on:** Steps 1–4

**Do**
No new code. Run, from the repo root, and report each result:

1. `npm test -w server`
2. `npm run build`
3. `npm run lint:ci`
4. `npm run format:check` (if it fails, run `npx prettier --write` on the files Steps 1–4 touched only, then re-run)
5. `git status --short` — list every changed file; `data/spanish/*` changes are live state, leave them alone (L-002).

**Done when**

- 132 server tests pass; build, lint and format all exit 0.
- `git status --short` shows no file outside: `server/src/config.ts`, `server/src/config.test.ts`, `server/src/app.ts`, `server/src/app.integration.test.ts`, `server/src/store/file-store.ts`, `server/src/store/file-store.backup.test.ts`, `server/src/routes/backup.ts`, `server/src/backup.integration.test.ts`, `data/spanish/*`, and `specs/028-backup-over-http/tasks.md` (Status lines). The pre-existing work was committed in the pre-flight.

**If blocked**
Report which command failed and its output. Do not fix by editing files outside
the list above.

---

### Step 6 — Pull over HTTPS in `tools/pull-fly-state.sh`

**Model:** haiku

**Status:** done — state-scripts suite 21 → 27 passed, 0 failed.

**Files**

- MODIFY `tools/pull-fly-state.sh` — anchors: `APP_NAME="spanish-srs"`, `# Download all files to staging directory`, `# Verify JSON files parse`, `echo "Successfully pulled`
- MODIFY `tools/state-scripts.bash5.test.sh` — anchor: `# ===== PUSH-FLY-STATE.SH VALIDATION`
- DO NOT TOUCH: `tools/push-fly-state.sh` (restore stays on `fly ssh`, Analyst §3)

**Context**
Only the transport changes. Staging dir, the non-empty check, JSON parse check,
atomic `mv` and the summary line stay. The token must never appear on a command
line (`ps` shows it): curl reads the header from stdin with `-H @-`. Never
retry on 4xx: each 4xx counts toward the server's failure limiter, which the
human's own login shares. Plain `--retry` never retries 401/404/405, so it is
right and `--retry-all-errors` would be wrong. It _does_ retry 408 and 429 and
honours `Retry-After`, which can be up to 15 minutes. `--max-time` limits each
attempt, not the waits between them, so `--retry-max-time 120` caps the total
(the accepted deviation in the header). `--retry-connrefused` adds connection
refusals, which Analyst item 7 asks to retry.

**Do**

1. Replace the `APP_NAME="spanish-srs"` line with
   `BACKUP_URL="${BACKUP_URL:-https://spanish-srs.fly.dev}"`. Delete the
   `--app)` case from the option parser. Update the usage comment at the top to:
   `# Usage: BACKUP_TOKEN=... pull-fly-state.sh [<destination-dir>]` and
   `# Env: BACKUP_TOKEN (required), BACKUP_URL (default https://spanish-srs.fly.dev)`.
2. After the option-parsing loop, before `declare -a FILES`, add:
   ```bash
   if [[ "$BACKUP_URL" != https://* ]]; then
     echo "Error: BACKUP_URL must start with https:// (got '$BACKUP_URL')" >&2
     exit 1
   fi
   if [[ -z "${BACKUP_TOKEN:-}" ]]; then
     echo "Error: BACKUP_TOKEN is not set" >&2
     exit 1
   fi
   ```
3. In the download loop, delete the `remote_path=` line, **keep** the existing
   `local_path="$STAGE_DIR/$file"` line, and replace everything from
   `fly ssh sftp get` through the closing `}` of its `|| { ... }` with:
   ```bash
     printf 'Authorization: Bearer %s\n' "$BACKUP_TOKEN" \
       | curl -fsS --proto =https --max-time 60 \
           --retry 3 --retry-delay 5 --retry-max-time 120 --retry-connrefused \
           -H @- -o "$local_path" "$BACKUP_URL/api/backup/$file" \
       || {
         echo "Error: Failed to download $file from $BACKUP_URL" >&2
         exit 1
       }
   ```
4. After the JSON-parse loop, add an ndjson check (same `command -v node` guard):
   ```bash
   if command -v node &>/dev/null; then
     if ! node -e "require('fs').readFileSync('$STAGE_DIR/revlog.ndjson','utf8').split('\n').filter(l=>l.trim()).forEach(l=>JSON.parse(l))" 2>/dev/null; then
       echo "Error: File revlog.ndjson has a line that is not valid JSON" >&2
       exit 1
     fi
   fi
   ```
5. Change the summary to
   `echo "Successfully pulled ${#FILES[@]} state files from $BACKUP_URL: updated $updated, unchanged $unchanged"`.
6. In `state-scripts.bash5.test.sh`, directly before
   `# ===== PUSH-FLY-STATE.SH VALIDATION`, add (following Case 1/2's style):
   - Case 2b: `BACKUP_URL=http://example.com BACKUP_TOKEN=x "$PULL_SCRIPT" "$T/fx2b"` → exit 1, output matches `must start with https://`
   - Case 2c: `env -u BACKUP_TOKEN "$PULL_SCRIPT" "$T/fx2c"` → exit 1, output matches `BACKUP_TOKEN is not set`
   - Case 2d: `BACKUP_TOKEN=secret-xyz BACKUP_URL=https://127.0.0.1:9 "$PULL_SCRIPT" "$T/fx2d"` → exit 1, and `check_output_not` that the output does not contain `secret-xyz`

**Done when**

- `bash tools/state-scripts.bash5.test.sh` → ends with 0 failures (6 more PASS lines than before).
- `grep -c "fly ssh" tools/pull-fly-state.sh` → `0`.
- `bash -n tools/pull-fly-state.sh` exits 0.

**If blocked**
Case 2d retries the refused connection 3 times, 5s apart, so it takes about
15s. If it takes over ~2 minutes, `--retry-max-time` is not capping the
retries: report it rather than removing `--retry`.

---

### Step 7 — Drop flyctl and `FLY_API_TOKEN` from `backup.yml`

**Model:** haiku

**Status:** done

**Depends on:** Step 6 — the workflow now runs the curl-based script

**Files**

- MODIFY `.github/workflows/backup.yml` — anchors: `FLY_API_TOKEN: ${{ secrets.FLY_API_TOKEN }}`, `setup-flyctl`, `name: Expose flyctl as`
- DO NOT TOUCH: the `Wake production machine` step, the `Commit and push if changed` step, the `schedule`, `fly.toml`

**Do**

1. Delete the job-level `env:` block that holds
   `FLY_API_TOKEN: ${{ secrets.FLY_API_TOKEN }}`; it is the block's only key.
   Then give the `Pull scheduling state from Fly` step its own env, so no
   other step (`actions/checkout` included) sees the token:
   ```yaml
   - name: Pull scheduling state from Fly
     env:
       BACKUP_TOKEN: ${{ secrets.BACKUP_TOKEN }}
     run: bash tools/pull-fly-state.sh
   ```
   In the same edit, add `timeout-minutes: 10` to the job, directly under
   `runs-on: ubuntu-latest`.
2. Delete the `superfly/flyctl-actions/setup-flyctl` step.
3. Delete the whole `Expose flyctl as \`fly\`` step.
4. In the `Wake production machine` comment, replace the sentence that starts
   `This approach avoids CLI commands` with
   `CI holds no Fly credential at all since spec 028 (AD-035).`

**Done when**

- `grep -cE "FLY_API_TOKEN|flyctl|setup-flyctl" .github/workflows/backup.yml` → `0`.
- `grep -c "secrets.BACKUP_TOKEN" .github/workflows/backup.yml` → `1`.
- `grep -c "timeout-minutes: 10" .github/workflows/backup.yml` → `1`.
- `python3 -c "import yaml,sys; yaml.safe_load(open('.github/workflows/backup.yml'))"` exits 0.

---

### Step 8 — Docs: runbook, CLAUDE.md, AD-035

**Model:** haiku

**Status:** done — `BACKUP_TOKEN` is 2 occurrences on one CLAUDE.md line (`grep -c` counts 1). Runbook's "STATUS: DOWN (B-001)" banner must be cleared in Step 11. Markdown files were already Prettier-dirty at HEAD and are outside `format:check`; left as is.

**Depends on:** Steps 6–7 — the runbook describes what they built

**Files**

- MODIFY `specs/BACKUP-RUNBOOK.md`
- MODIFY `CLAUDE.md` — anchor: the `config.ts` bullet starting `` - `config.ts` — the fail-safe env contract``
- MODIFY `specs/STATE.md` — anchor: `## Blockers` (insert the AD directly above it, after the last `AD-034` entry)
- DO NOT TOUCH: `specs/STATE-ARCHIVE.md`, the B-001 entry (closed in Step 11, after the live run)

**Do**

1. `CLAUDE.md`: in the `config.ts` bullet, change
   `` `AUTH_USER`, `AUTH_PASSWORD`, `DEV_MODE`, `PORT`, `BODY_LIMIT`, `DATA_DIR` `` to
   `` `AUTH_USER`, `AUTH_PASSWORD`, `BACKUP_TOKEN`, `DEV_MODE`, `PORT`, `BODY_LIMIT`, `DATA_DIR` ``
   and append to that bullet: `` `BACKUP_TOKEN` (≥32 chars, or unset) unlocks only `GET /api/backup/:file`. ``
2. `specs/BACKUP-RUNBOOK.md`: rewrite around `BACKUP_TOKEN`. Keep the
   sections "What it protects, and what it does not", "Is a 6-hour window
   enough?", "Check the backup is actually running" and "Restore from the
   repo back to Fly" (restore still uses the human's `fly` login). Replace the
   rest so it states:
   - Title: `# Backup runbook — the \`BACKUP_TOKEN\` credential`.
   - What it is: a random ≥32-char string held as Fly secret `BACKUP_TOKEN`
     and GitHub repo secret `BACKUP_TOKEN`; CI sends it as `Authorization:
Bearer` to `GET /api/backup/:file`.
   - Blast radius: reads the seven study-data files; nothing else. It cannot
     write, cannot reach any other route, and grants no shell.
   - Expiry: none. Rotate on suspicion (decision Q2, 2026-12-03).
   - Rotation (sets both together; the value never touches a terminal or an
     argv, since both CLIs read it from stdin):
     ```bash
     TOKEN=$(openssl rand -hex 32)
     printf '%s' "$TOKEN" | gh secret set BACKUP_TOKEN --repo jack-hendry/Spanish-spaced-repetition
     printf 'BACKUP_TOKEN=%s\n' "$TOKEN" | fly secrets import --app spanish-srs --stage \
       && fly secrets deploy --app spanish-srs
     unset TOKEN
     ```
     then dispatch `backup.yml` and confirm it succeeds.
   - Silent-failure modes: keep the existing ones that still apply, and add
     **"The vendor changes what a valid credential may do"** — the
     2026-12-03 outage (B-001): Fly stopped accepting app-scoped tokens for
     token-mode WireGuard with no notice. Defence: the backup no longer uses
     any Fly credential.
   - The `FLY_API_TOKEN` history in one paragraph pointing at AD-028 / AD-035.
3. `specs/STATE.md`: insert above `## Blockers`:
   ```markdown
   **AD-035 — The backup pulls over HTTPS with a route-scoped bearer token;
   CI holds no Fly credential.** (`specs/028-backup-over-http`, Q1/Q2,
   2026-12-03; amends AD-028)
   `GET /api/backup/:file` serves the seven store files to a `BACKUP_TOKEN`
   bearer. It is a second auth mechanism beside basic auth, deliberately
   narrow: mounted after the rate limiters and before `basicAuth`, required in
   dev too, the token accepted on that route only and Basic never accepted on
   it. Every refusal before the allowlist is the same 401, so an unset token
   is indistinguishable from a wrong one. `/api/health` stays the only
   anonymous route (AD-015 intact). Why: on 2026-12-03 Fly's gateway stopped
   accepting app-scoped tokens for `fly ssh` (B-001), and the backup's
   transport was a vendor path we did not own. No expiry; rotate on
   suspicion. Restore (`push-fly-state.sh`) stays on the human's `fly` login.
   ```

**Done when**

- `grep -c "BACKUP_TOKEN" CLAUDE.md` → ≥ 2.
- `grep -c "FLY_API_TOKEN" specs/BACKUP-RUNBOOK.md` → ≤ 2 (history paragraph only).
- `grep -c "^\*\*AD-035" specs/STATE.md` → `1`.
- `python3 tools/state_rotate.py --check` exits 0 (if it fails on size, run `--apply` and re-check — memory rule).

---

### Step 9 — Checkpoint: everything, before rollout

**Model:** haiku

**Status:** done — server 132, web 314; build/lint/format, state-scripts (27/0), both hook suites, clean-table-check all green; local e2e `cmp` silent, unauthenticated → 401; `data/spanish/` unchanged.

**Depends on:** Steps 1–8

**Do**
No new code. Run and report:

1. `npm run test` (both workspaces)
2. `npm run build`
3. `npm run lint:ci` and `npm run format:check`
4. `bash tools/state-scripts.bash5.test.sh`
5. `./.claude/hooks/enforce-haiku-tasks.test.sh` and `./.claude/hooks/block-spec-work-on-main.test.sh`
6. `RANGE_OVERRIDE=origin/main..HEAD bash scripts/clean-table-check.sh`
7. Local end-to-end, against a **copy** of the store. Never run it against
   `data/spanish/`: that directory has uncommitted changes nobody may
   discard, so this step must not need a `git checkout`.
   ```bash
   D=$(mktemp -d) && mkdir "$D/data" && cp data/spanish/*.json data/spanish/revlog.ndjson "$D/data/"
   echo "$D"   # needed for the commands below
   ```
   Start the server in the background with
   `DATA_DIR="$D/data" DEV_MODE=1 BACKUP_TOKEN=$(printf 'z%.0s' {1..40}) PORT=3999 npm run dev -w server`,
   then
   `printf 'Authorization: Bearer %s\n' "$(printf 'z%.0s' {1..40})" | curl -fsS -H @- -o "$D/c.json" http://localhost:3999/api/backup/cards.json && cmp "$D/c.json" "$D/data/cards.json"`
   → `cmp` prints nothing. Stop the server, then `rm -rf "$D"`.

**Done when**
All seven report success, and the server suite is at 132.
`git status --short -- data/spanish/` shows the same two files it showed
before the step (`cards.json` and `collection.json`), with no new ones.

**If blocked**
Report the failing command and output. Do not proceed to Step 10.

---

### Step 10 — Rollout: deploy, set the secret, dispatch the backup

**Model:** top-level

**Status:** in progress — item 1 (commit, push, draft PR)

**Depends on:** Step 9 green

**Context**
Every action here is outward-facing. **Ask the human before each of 1–4.**
`fly secrets set` restarts the machine. The token is generated once and piped
to both stores; it must never be echoed, logged, or passed as an argv.

**Do**

1. With approval, commit Steps 1–9 on this branch, staging these paths by
   name and nothing else: `server/src/config.ts`, `server/src/config.test.ts`,
   `server/src/app.ts`, `server/src/app.integration.test.ts`,
   `server/src/store/file-store.ts`, `server/src/store/file-store.backup.test.ts`,
   `server/src/routes/backup.ts`, `server/src/backup.integration.test.ts`,
   `tools/pull-fly-state.sh`, `tools/state-scripts.bash5.test.sh`,
   `.github/workflows/backup.yml`, `specs/BACKUP-RUNBOOK.md`, `CLAUDE.md`,
   `specs/STATE.md`, `specs/028-backup-over-http/tasks.md`. Never stage
   `data/spanish/`. Check with `git diff --cached --name-only`, then push and
   open a draft PR (`gh pr create --draft --base main`).
2. With approval, `fly deploy --app spanish-srs` from this checkout. Confirm
   `curl -fsS https://spanish-srs.fly.dev/api/health` → `{"ok":true}` and
   `curl -s -o /dev/null -w '%{http_code}' https://spanish-srs.fly.dev/api/backup/cards.json` → `401`.
3. With approval, and **with the human confirming no study session is open**
   (the byte-identity check needs a quiet store), run the runbook's rotation
   block (Step 8) **in one Bash call**. After `fly secrets deploy` and before
   the final `unset TOKEN`, add these two checks. They must run inside the
   same call, because once `TOKEN` is unset the value exists only in Fly and
   GitHub secrets, which cannot be read back.
   - Analyst §4.5, the token unlocks no other route:
     `printf 'Authorization: Bearer %s\n' "$TOKEN" | curl -s -o /dev/null -w '%{http_code}' -H @- https://spanish-srs.fly.dev/api/cards`
     → `401`.
   - Analyst §4.3, byte-identity on a quiet store. In a fresh
     `C=$(mktemp -d)`, for each of `cards.json` and `revlog.ndjson`: fetch it
     over the route with the same `printf … | curl -fsS --proto =https -H @-`
     into `$C/http-<file>`, then
     `fly ssh sftp get /data/spanish/<file> $C/sftp-<file> --app spanish-srs`
     (the human's own login), then `cmp $C/http-<file> $C/sftp-<file>`.
     Print only `cmp`'s result, then `rm -rf "$C"`.

   Nothing in that call may echo `$TOKEN`.

4. With approval, `gh workflow run backup.yml --ref spec-028-backup-over-http`.
   Wait a few seconds, get the run id with
   `gh run list --workflow backup.yml --branch spec-028-backup-over-http --limit 1 --json databaseId --jq '.[0].databaseId'`,
   then run `gh run watch <id> --exit-status` (without an id it opens an
   interactive picker). The log shows `Successfully pulled 7 state files…`.
   A run from this branch commits the backup to **this branch**, not main.
   That is acceptable: the next scheduled run on main after the merge commits
   there. It does mean the local branch is now behind: run
   `git pull --ff-only` before anything else is committed.

**Done when**

- The dispatched run is green; record its run id here.
- If it made a commit, `git show --stat <that commit>` lists only
  `data/spanish/` paths (Analyst §4.2).
- External checks (Analyst §4.5) recorded here: unauthenticated
  `/api/backup/cards.json` → 401 (item 2); valid token on `/api/cards` → 401
  (item 3).
- Byte-identity (Analyst §4.3) recorded here: `cmp` silent for both files.
  If `revlog.ndjson` differs, a review landed mid-check: re-run item 3's
  check alone only if the human wants it. That means a new token, so treat it
  as a rotation.

**If blocked**
If the dispatched run fails, do not revoke anything in Step 11. Report the log.

---

### Step 11 — Rollout: retire the old credential, close B-001

**Model:** top-level

**Status:** not started

**Depends on:** Step 10 — a green dispatched run

**Context**
Until this PR merges, `main` still has the flyctl version of `backup.yml`.
Its scheduled runs were already failing on the gateway. After item 1 they
fail on the missing `FLY_API_TOKEN` instead. Expect red scheduled runs on
`main` until the merge; that is not a regression, and the remedy is to merge
promptly after Step 12.

**Do**

1. `git pull --ff-only` (Step 10's dispatched run pushed to this branch).
2. With approval: `fly tokens list --app spanish-srs`, revoke the `0wj3jnOm…`
   `ssh` token, and `gh secret delete FLY_API_TOKEN`.
3. In `specs/STATE.md`, change B-001 to closed: replace `(open, 2026-12-03)`
   with `(closed <date>, run <id>, AD-035)` and add one sentence: the backup
   now pulls over HTTPS with `BACKUP_TOKEN`.

**Done when**

- `gh secret list` has no `FLY_API_TOKEN`; `fly tokens list` shows `0wj3jnOm…` revoked.
- B-001 closure is recorded. (The byte-identity `cmp` was recorded in Step 10.)

---

### Step 12 — Wrap-up and archive

**Model:** top-level

**Status:** not started

**Depends on:** Step 11

**Do**

1. Walk Analyst §4 items 1–6 and tick each with its evidence.
2. Add the `flushAll` same-file race (Analyst `## Discovered`) as an **Open**
   Quick Tasks row in `specs/STATE.md`.
3. Add a `## Retrospective` section to `Analyst.md`, following
   `specs/TEMPLATE.md` › Retrospective (Analyst has none yet). Record any
   lesson as an `L-NNN` pair (`STATE.md` headline + `LESSONS.md` body).
4. Summarize the spec folder (Analyst + decisions + plan deviations), then
   `python3 tools/archive_spec.py specs/028-backup-over-http --apply`, repoint
   any `specs/028-backup-over-http` path in `STATE.md` (including AD-035 and
   B-001) to the archive path, `python3 tools/state_rotate.py --check`, and
   `RANGE_OVERRIDE=origin/main..HEAD bash scripts/clean-table-check.sh`.
5. Show `git diff --stat -- data/spanish/` and ask the human what to do with
   it. Never run `git checkout -- data/spanish/` unasked: the tree carried
   changes there before this spec began. Whatever the answer, the archive
   commit does not stage `data/spanish/`.
6. **Do not commit — ask the user first.** The archive is the last commit of
   this PR, before merge.

**Done when**
`clean-table-check.sh` passes over `origin/main..HEAD` and the human has
approved the final commit.
