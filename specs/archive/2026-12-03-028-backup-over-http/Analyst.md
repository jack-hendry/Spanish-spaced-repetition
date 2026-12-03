# 028 — Pull the backup over HTTPS instead of `fly ssh`

**Size: Large.** It touches the server (a new route plus a second auth
mechanism), the backup tooling and CI workflow, and the runbook. It also
amends AD-028.
**Status:** Analyst revised after harden round 1 (`CriticReview.md`). The
human decided Q1 and Q2 on 2026-12-03. `tasks.md` written 2026-12-03. Harden
round 2 (against `tasks.md`) ran and was applied on 2026-12-03. Next is the
pre-flight commit, then Step 1.

## 1. What problem are we solving?

The scheduled `backup.yml` has failed on every run since 2026-12-03 00:40 UTC
(runs 47005147277, 47050152952 and 47104952145). It last succeeded at
2026-12-02 18:20 UTC. The failing step is `tools/pull-fly-state.sh`, at its
first `fly ssh sftp get`:

```
ssh: can't build tunnel for personal: token-mode WireGuard via gateway.machines.dev:
token exchange: gateway rejected connection: token not authorized for wireguard access (unauthorized)
```

What we checked on 2026-12-03:

- The CI token `0wj3jnOm…` is live. It expires 2027-09-17 and is not revoked.
- A freshly minted `ssh` token fails with the **same** error, so rotating the
  secret does not help.
- The human's interactive `fly` login _can_ still open the tunnel.

Fly's gateway stopped accepting app-scoped tokens for token-mode WireGuard.
It did so without notice, and nothing in this repo changed. The real problem
is that the backup depends on a vendor transport path we do not own; this
outage is its first symptom. Tracked as **B-001**. Until this ships, reviews
since 2026-12-02 18:20 UTC exist only on the Fly volume.

## 2. What is in scope?

### Server

1. **Config.** Add `backupToken: string | null` to `ServerConfig`
   (`server/src/config.ts:14`), read from `BACKUP_TOKEN`:
   - An empty or whitespace-only value counts as unset (`null`).
   - A set value shorter than 32 characters is a **hard boot error** when
     hardened, matching the existing fail-safe style for `AUTH_*`.
   - Every test that builds a `ServerConfig` literal is updated
     (`app.integration.test.ts`).
2. **Route `GET /api/backup/:file`, mounted unconditionally.** It goes in
   `app.ts` after both rate limiters and **before** `basicAuth`, so between
   the current lines 88 and 89 when hardened. In dev it goes in the
   equivalent position.
3. **Auth on that route, in this order:**
   - Parse `Authorization: Bearer <token>`. The scheme is case-insensitive.
     Compare with the existing `safeEqual` (`auth.ts:13`).
   - Missing header, wrong scheme, wrong token, and **`backupToken` unset**
     all return the **same** 401. No 404 oracle reveals whether backup is
     configured.
   - This holds in **dev mode too**: the route is never open
     unauthenticated, even though the rest of dev is.
   - The bearer token is accepted on this route only. Basic-auth credentials
     are not accepted on it, and the token unlocks no other route.
4. **Allowlist, checked only after auth.** `collection.json`,
   `notetypes.json`, `decks.json`, `deckoptions.json`, `notes.json`,
   `cards.json`, `revlog.ndjson`. Anything else, including `..` and
   percent-encoded traversal, returns 404. The name is looked up in the
   allowlist and never joined into a path. Only `GET` is served.
5. **What is served: the on-disk bytes.** The route first awaits the store's
   writes for that file, then streams the file with `Cache-Control: no-store`.
   It does not re-serialise in-memory state, so the bytes match what
   `fly ssh sftp` produced and `cmp` and the git diff behave as before.
   - **Guarantee:** whole-file and atomic per file (writes are temp file plus
     rename, `file-store.ts:60-65`). Consistent as of roughly the flush time,
     **not** a cross-file snapshot. That is the same as the sftp loop today.
   - **Flush correctness:** `flushAll()` (`file-store.ts:176`) re-flushes a
     pending file without first awaiting that file's in-flight write, so the
     older rename can win. Add a store method that does what `saveCards()`
     does (`:229`) for any name: cancel pending, await in-flight, then write.
     The route uses that method. Whether `flushAll` should use it too goes
     under Discovered, not here.
   - **`revlog.ndjson`** is appended with `appendFile` (`:260`), which is not
     atomic against a concurrent read. The route reads it whole and then
     trims anything after the last `\n`, so a torn final line is never
     served. An entry dropped this way is captured by the next run.
6. **Size is a non-issue.** Measured locally: `cards.json` is about 2.9 MB
   and `notes.json` about 2.2 MB. There is no compression middleware, and none
   is added.

### Tooling and CI

7. **`tools/pull-fly-state.sh`.** Replace the `fly ssh sftp get` loop with one
   `curl` per file:
   - Use `-fsS --proto =https --max-time 60` without `-L`.
   - Retry on connection errors and 5xx only, never on 4xx: each 4xx counts
     toward the 20-per-15-minute failure limiter (`app.ts:70-78`), which the
     human's own login shares per IP.
   - Read the token from `BACKUP_TOKEN` and pass it with `-H @-` on stdin,
     **never** on the command line, where it would show in `ps`.
   - Read the base URL from `BACKUP_URL` (default
     `https://spanish-srs.fly.dev`), and refuse a base URL that is not
     `https://`.
   - Add an ndjson check: every line of `revlog.ndjson` parses as JSON.
   - Staging, validation, atomic move and the summary line stay unchanged.
8. **`backup.yml`.** Drop `setup-flyctl`, the `fly` shim step and
   `FLY_API_TOKEN`, and pass `secrets.BACKUP_TOKEN`. The wake step stays.
   `fly.toml` stays as it is: seven GETs take seconds, the auto-stop idle
   window is minutes, and a mid-pull stop fails loudly (`-f`) without
   corrupting anything.

### Rollout, in this order

9. Merge and deploy the server change.
10. Set the Fly secret `BACKUP_TOKEN` to a random value of at least 32
    characters, piped and never printed. `fly secrets set` restarts the
    machine.
11. Set the same value as the GitHub secret `BACKUP_TOKEN`. Generate it once
    and pipe it to both, so no copy lands in a terminal or transcript.
12. Dispatch `backup.yml` and confirm it succeeds.
13. Revoke the old `ssh` token `0wj3jnOm…` and delete the GitHub secret
    `FLY_API_TOKEN`. Restore (`push-fly-state.sh`) keeps working from the
    human's own login.

### Docs and records

14. **Runbook.** Rewrite `specs/BACKUP-RUNBOOK.md` around `BACKUP_TOKEN`:
    - its blast radius: it can read study data, and nothing else;
    - no expiry, rotated on suspicion (Q2);
    - the rotation procedure, which sets both secrets together;
    - a third silent-failure mode: **the vendor changes what a valid
      credential may do.**
15. **CLAUDE.md.** Add `BACKUP_TOKEN` to the env-contract list in the
    `config.ts` bullet.
16. **New AD amending AD-028.** CI's credential becomes an app-level bearer
    token scoped to one read-only route. That makes it a second auth
    mechanism beside basic auth. `/api/health` stays the only anonymous
    route (AD-015 intact). Close **B-001** when the dispatched run succeeds.

### Tests (server, vitest)

17. The route returns the same 401 for each of:
    - no header;
    - a `Basic` header carrying the correct app credentials;
    - the wrong token;
    - a correct-looking token while `backupToken` is unset.
18. Scheme case: `bearer` and `BEARER` with a valid token both succeed.
19. A valid token returns 404 for a non-allowlisted name, for `..`, and for
    `%2e%2e%2fcollection.json`.
20. Methods other than `GET` are refused.
21. A valid token on `/api/cards` still returns 401, so the token does not
    unlock other routes.
22. The response body is byte-identical to the on-disk file.
23. A pending debounced `cards.json` write is on disk before the bytes are
    served.
24. A torn trailing `revlog.ndjson` line is not served.
25. Dev mode: the route still requires the token.
26. The 21st failed attempt in the window returns 429.
27. Config: empty means unset, and a short token is a boot error when
    hardened.

## 3. What is OUT of scope?

- **`push-fly-state.sh` (restore).** It stays on `fly ssh` with the human's
  login. Restore over HTTP would need a write endpoint that replaces the whole
  store, which is a much larger attack surface. If Fly breaks interactive ssh
  too, that becomes its own spec.
- **A cross-file snapshot** (a single-archive endpoint). The per-file
  behaviour stays as it is today (see item 5).
- **Backfilling the missed runs.** The next successful run captures
  everything; nothing was lost, only not yet copied.
- Any expiry or self-check mechanism for `BACKUP_TOKEN` (Q2: no expiry).
- `/api/health`, scheduling, `card.due`, and the on-disk shape.

## 4. How do we know it is done?

1. `npm run test -w server` passes, including tests 17–27. `npm run build`,
   `npm run lint:ci` and `npm run format:check` pass.
2. A dispatched `backup.yml` succeeds after rollout step 12. Its log shows
   `Successfully pulled 7 state files…`, and any resulting commit touches only
   `data/spanish/`.
3. **Byte-identity on a quiet store.** With no study session open, fetch
   `cards.json` and `revlog.ndjson` both over the route and with the human's
   `fly ssh sftp get`. `cmp` reports them identical. Checked once by hand and
   recorded in the spec.
4. `backup.yml` has no `FLY_API_TOKEN` or flyctl reference.
   `fly tokens list` shows `0wj3jnOm…` revoked, and `gh secret list` shows no
   `FLY_API_TOKEN`.
5. From outside CI against production:
   - an unauthenticated request to `/api/backup/cards.json` returns 401;
   - the valid token against `/api/cards` returns 401.
6. Runbook, CLAUDE.md, the new AD and B-001 are updated, and the spec is
   archived in the feature PR.

## 5. Decisions

- **Q1 → (a) Dedicated `BACKUP_TOKEN`, scoped to the export route only**
  (human, 2026-12-03). A leak exposes study data and nothing else. That is
  less than the old `ssh` token, which gave a shell on the machine.
- **Q2 → (a) No expiry, rotate on suspicion** (human, 2026-12-03). This
  removes the "silent stop after a year" failure mode.

## Discovered

- `FileStore.flushAll()` can lose a same-file race: it re-flushes a pending
  file without first awaiting that file's in-flight write, so an older
  write's rename could win. This affects shutdown today. The new route avoids
  it with its own method (item 5). Fixing `flushAll` itself is a separate
  Quick Task.

## Acceptance (§4, verified 2026-12-03)

1. ✅ Server 132 tests (was 106), web 314; build, `lint:ci`, `format:check`
   green (Step 9). Also green: state-scripts (27/0), both hook suites, and
   `clean-table-check` over `origin/main..HEAD`.
2. ✅ Dispatched run **47132448919** green: `Successfully pulled 7 state files
   from https://spanish-srs.fly.dev: updated 5, unchanged 2`. Its commit
   `166f0b3` touches only `data/spanish/` (5 files).
3. ✅ Byte-identity on a quiet store, route vs. `fly ssh sftp get`: `cmp`
   silent for `cards.json` (2,898,733 B) and `revlog.ndjson` (782,753 B).
4. ✅ `backup.yml` has no `FLY_API_TOKEN`/flyctl reference. `0wj3jnOm…`
   revoked 2026-12-03 15:04:10 UTC. `gh secret list` shows only
   `BACKUP_TOKEN`.
5. ✅ Production: unauthenticated `/api/backup/cards.json` → 401; the valid
   token on `/api/cards` → 401.
6. ✅ Runbook rewritten, CLAUDE.md updated, AD-035 added, B-001 closed;
   archived in PR #36.

## Retrospective

Ran 2026-12-03 in one session. Steps 1–9 were delegated to haiku and 10–12
ran top-level. Every count the plan predicted came out exact: 111, 116, 132
tests, and 21 → 27 in state-scripts. Rollout went in order, with each
outward action approved separately. What differed from the plan:

- **Step 3's "linted clean at planning time" code failed `tsc`.** The
  installed Express types make bare `req.params.file` `string | string[]`.
  Fixed by typing the handler `RequestHandler<{ file: string }>`, with the
  body unchanged. Lint and vitest were both green while `tsc` was red: a
  fresh instance of L-003, and the reason Done-when lists the build.
- **Step 4** teardown `delete`s `DATA_DIR` when it was unset. The copied
  `app.integration.test.ts` pattern would set the string `"undefined"`.
  The torn revlog is appended after `init()`, since `init()` parses every
  revlog line.
- **Step 5:** Prettier rewrapped `routes/backup.ts` and
  `file-store.backup.test.ts`.
- **Step 8:** `grep -c BACKUP_TOKEN CLAUDE.md` gave 1, not ≥ 2. Both
  mentions sit on one line, so the check was wrong, not the edit. The runbook's
  "DOWN" banner was cleared in Step 11.
- **Step 10:** the dispatched backup committed to this branch, so `git pull
  --ff-only` collided with the uncommitted local `data/spanish/` edits that
  predated the spec. They were stashed (`pre-028 local data/spanish`), not
  discarded (L-040).
- **Harness:** subagents cannot edit `specs/` (by design), so the top-level
  session set every `**Status:**` line. The delegation hook also denied a
  top-level `git add … | tee` (a `tee` with a protected path reads as a write);
  dropping the `tee` was enough.
- Did the Analyst catch anything not thought of up front? Yes: the
  `flushAll` same-file race (`## Discovered`), now an open Quick Task.
