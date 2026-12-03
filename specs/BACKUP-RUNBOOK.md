# Backup runbook — the `BACKUP_TOKEN` credential

Operator-facing, like `specs/SESSION-HYGIENE.md`: a reference for the human,
deliberately **not** linked from `CLAUDE.md` so it costs nothing per turn
(L-017). The place you land from is the header comment in
`.github/workflows/backup.yml`.

> **STATUS — 2026-12-03: the scheduled backup is DOWN (B-001).** Fly's gateway
> stopped accepting app-scoped tokens for token-mode WireGuard, so the old
> `fly ssh` pull failed. The fix is spec `028-backup-over-http` (AD-035): the
> backup now pulls over HTTPS with `BACKUP_TOKEN`, and CI holds no Fly
> credential. Rollout (deploy, set both secrets, dispatch the workflow) is
> Step 10 of that spec. Until it is confirmed green, treat the backup as not
> running.
>
> **The restore path works, and has been proven at production scale.**
> `tools/push-fly-state.sh --yes` restored all 7 state files (3,638 notes /
> 7,276 cards / 3,915 revlog lines) into a throwaway Fly app, every deck /
> note / card / queue / type count matched production's recorded numbers, and
> **one card was studied against the restored app** — so the restore is
> writable, not merely readable. The `local`-outside-a-function bug that made
> this path fatally broken, while a roadmap recorded it as already exercised,
> is fixed; see **L-025**.

---

## What it is

`BACKUP_TOKEN` is a random string of at least 32 characters. It is held in two
places, set together: the Fly secret `BACKUP_TOKEN` on `spanish-srs`, and the
GitHub repository secret `BACKUP_TOKEN` on `jack-hendry/Spanish-spaced-repetition`.
The scheduled workflow sends it as `Authorization: Bearer` to
`GET /api/backup/:file`, and copies the seven scheduling-state files into this
repo every 6 hours.

It exists because of `AD-025`: **Fly is the source of truth for scheduling
state, and the repo is a lagging replica.** The Fly volume is a single copy
on a single host — that is not a backup. This token is what lets an automated
job pull that copy somewhere else.

History: the backup used to pull with a Fly `FLY_API_TOKEN` over `fly ssh`
(AD-028). That stopped working on 2026-12-03 (B-001), and the transport moved
to HTTP under AD-035. The `FLY_API_TOKEN` repository secret is no longer used
by the backup.

## What it protects, and what it does not

**Protects:** the seven state files — `collection.json`, `notetypes.json`,
`decks.json`, `deckoptions.json`, `notes.json`, `cards.json`,
`revlog.ndjson`. About 6MB. `cards.json` + `revlog.ndjson` are the
irreplaceable part: content can be re-scraped, review history cannot.

**Does not protect:**

- **`media/`** — 252MB, gitignored, regenerable via `tools/convert_apkg.py`.
  Deliberately excluded.
- **A review lost in flight.** If the phone never successfully POSTs a
  review, it never reaches Fly, so no backup interval can recover it. That is
  Phase 3 in `specs/011-mobile-remote-access/ROADMAP.md` and is the larger
  residual risk.
- **Anything in the last ≤6 hours.** The cadence is the loss window.

### Is a 6-hour window enough?

Measured from the live revlog (2026-09-17): **30 active study days in the 73
days since 2026-07-06**, median **118** reviews on a day you study, maximum
**263**. So a worst-case loss is a fraction of one session — and "loss" means
those cards revert to their prior due state and get re-reviewed. Nothing is
corrupted; notes and decks are untouched.

## Blast radius

The token unlocks **one route, and it reads**: `GET /api/backup/:file`, and
only for the seven state files above. It cannot write, cannot reach any other
route, and grants no shell. Basic auth is never accepted on that route, and
the token is never accepted anywhere else.

A leak is therefore disclosure of study data (cards and review history), not
destruction. The app's own write routes stay behind basic auth.

## Expiry and rotation

**Expiry: none.** Rotate on suspicion (decision Q2, 2026-12-03). There is no
expiry date to track, so there is no calendar reminder to keep in sync.

Rotation sets both stores together. The value never touches a terminal or an
argv, since both CLIs read it from stdin:

```bash
TOKEN=$(openssl rand -hex 32)
printf '%s' "$TOKEN" | gh secret set BACKUP_TOKEN --repo jack-hendry/Spanish-spaced-repetition
printf 'BACKUP_TOKEN=%s\n' "$TOKEN" | fly secrets import --app spanish-srs --stage \
  && fly secrets deploy --app spanish-srs
unset TOKEN
```

Then dispatch `backup.yml` and confirm it succeeds.

## Silent-failure modes

Neither is engineered away. Both are made visible where possible.

**1. GitHub auto-disables the workflow.** GitHub disables scheduled workflows
after **60 days of repository inactivity**. This interacts with the design
choice that a no-op run commits nothing: a study break longer than 60 days,
with no other pushes, could disable the backup.

*How you find out:* GitHub emails the repository owner when it disables a
scheduled workflow. That email is the signal — do not ignore it.

**2. The vendor changes what a valid credential may do.** The 2026-12-03
outage (B-001): Fly stopped accepting app-scoped tokens for token-mode
WireGuard with no notice, and the backup stopped without any change on our
side. *Defence:* the backup no longer uses any Fly credential. The only
credential CI holds is `BACKUP_TOKEN`, which the app itself validates, so no
vendor policy change can silently revoke its meaning.

*How you find out:* the scheduled run goes red, and `gh run list` (below)
shows no recent successes.

## Check the backup is actually running

```sh
gh run list --workflow=backup.yml --limit 10
git log -1 --format='%ci %s' -- data/spanish/cards.json
```

A green run history with no recent `data/spanish/` commit is **normal** — a
no-op run deliberately commits nothing when no cards were studied. The signal
to worry about is no *runs*, not no commits.

## Restore from the repo back to Fly

Restore still uses **your own `fly` login** on your machine. It does not use
`BACKUP_TOKEN`, and CI never runs it.

⚠️ Overwrites the live volume. Requires `--yes`. **Proven at production scale
2026-09-17** (spec 022 Steps 12–15) — but against a *throwaway* app. Production
has still never been restored over.

Note the asymmetry that makes a dry run weak evidence here: the `--yes` path and
the dry-run path **diverge**, and for months only the dry-run path worked at
all. A clean dry run tells you the plan is right; it does not tell you the
upload works.

```sh
bash tools/push-fly-state.sh --yes data/spanish        # dry run without --yes
```

Deeper rollback: check out an older commit of `data/spanish/` first, then
push that. Git history is the unbounded rollback layer.

## The layers, and which failure each answers

| Layer | Answers | Limits |
|---|---|---|
| Fly volume | live state | single copy, single host — **not a backup** |
| Fly snapshots | fast rollback | **5 days**, on Fly only; useless if the account is lost |
| This repo (git) | deep rollback, off-Fly | lags by ≤6h; only as good as the workflow running |

Fly snapshot status, **measured not assumed**. 2026-09-17:
`Scheduled snapshots: true`, `Snapshot retention: 5`, and **zero snapshots
existed** — the volume was 18 hours old, which is why the roadmap's claim that
snapshots were "unconfigured" was wrong on configuration and right on outcome.
2026-09-18: **exactly one** snapshot (`vs_yeo71KGwpvPXTKZ25653LKp7`, 345 MiB).

So read the "5 days" in the table above as a **retention setting, not a
rollback depth**. The real depth is the age of the oldest snapshot that
actually exists — currently under a day. It grows toward 5 days as snapshots
accumulate; it is not there yet, and nothing warns you if they silently stop
being taken. Re-check with:

```sh
fly volumes show vol_vjyq28pjgdn335xv
fly volumes snapshots list vol_vjyq28pjgdn335xv
```

## Related

- `specs/028-backup-over-http/` — the spec that replaced the `fly ssh` pull
  with `BACKUP_TOKEN` over HTTP (AD-035, B-001)
- `specs/archive/2026-09-18-022-backup-and-restore/` — the spec that built the
  original backup and restore path
- `specs/011-mobile-remote-access/ROADMAP.md` — Phase 2, and Phase 3 for the
  in-flight gap this cannot cover
- `AD-025` (Fly-as-source), `AD-026` (empty-store sentinel), `AD-027`
  (retention: three layers, and the cron interval *is* the loss window),
  `AD-028` (superseded: HTTP wake, CI token holds no machine permission),
  `AD-035` (the HTTP pull, `BACKUP_TOKEN`) in `specs/STATE.md`
- `L-025` (a spec's past-tense claim is a hypothesis), `L-026` (a credential
  that authenticates is not one that can act) in `specs/LESSONS.md`
