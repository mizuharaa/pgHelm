# Slice 5 — Watchdog and automated recovery

Draft closeout: SQL implementation and its 24 focused PostgreSQL tests are complete. The prior Slice 4 regression was rerun before implementation: 171/171 passed, including the actual CLI smoke. Integrated runtime/process evidence, final full regression, recovery measurements and fresh Claude inspection are **PENDING**. This report does not yet declare Slice 5 complete.

## A. What we built

The independent `watchdog` process scans bounded pages of shard IDs and asks PostgreSQL to revoke expired ownership. An expiry transaction records abandonment of an active attempt, clears ownership, increments the epoch and appends a recovery audit event together. Multiple watchdogs use the same row-lock protocol, without an in-memory leader. Page logs expose pending heads, due retries and exhausted heads without executing jobs or changing retry deadlines. Available workers continue to acquire shards and execute or terminalize their retained heads through the existing worker protocol.

## B. Why we designed it this way

Reuse the existing shard row and immutable history. A separate scheduler, new recovery queue, worker launcher or second retry policy is unnecessary for this slice. The watchdog only revokes expired authority; the worker's `start_attempt` transition remains the sole authority for terminalizing a head that exhausted its three durable starts. With no executor, that head remains visible as exhausted rather than being reported as completed.

Each expiry locks one shard by primary key with `FOR NO KEY UPDATE SKIP LOCKED`, without an expiry predicate, then checks fresh `clock_timestamp()`. A busy shard cannot hold up another shard's recovery. `busy` and `missing` are observations, not health assurances. Keyset pages advance across scanned IDs, including skipped rows, and revisit them after cursor wrap. Defaults are 32 IDs per page, a 250 ms pause and a pool maximum of two connections; these are bounded settings, not recovery-latency promises.

One page may contain several already-committed shard transactions before a later operation fails. The runtime records an unknown or partial outcome and safely rescans from its prior cursor after a transient error. It never reports that the whole page rolled back. Durable coordination events supply the authoritative recovery history; summing logs from several watchdogs would double-count observations.

## C. Architecture changes

```mermaid
flowchart LR
  P[PgQue] --> D[Atomic dispatcher]
  D --> I[Durable execution inbox]
  I --> W[Worker: acquire / attempt / fenced outcome]
  G[Independent watchdogs] --> S[Read bounded shard ID page]
  S --> T[One TX per shard: lock / fresh expiry check]
  T --> A[Append abandonment + revoke ownership + audit]
  A --> W
  S --> O[Bounded page observations]
```

```text
Worker A owns shard 7 at epoch 11; its lease expires.
Watchdog 1 locks shard 7. Watchdog 2 sees busy and continues.
Watchdog 1 commits abandonment + unowned epoch 12 + expired audit event.
Worker B acquires shard 7 at epoch 13.
A's completion using epoch 11 is rejected.
```

A direct worker takeover can win first instead. In that case it abandons A's active attempt and becomes the owner at epoch 12; the watchdog subsequently sees a current lease. Both paths are valid. Epochs identify authority generations, so revocation and later acquisition may each increment them.

## D. Database changes

Migration `0005-watchdog.sql` adds no table, column or index. Earlier migrations remain byte-identical.

| Table | Purpose and affected columns | Constraints and indexes | Transaction and storage behavior |
|---|---|---|---|
| `pghelm.coordination_event` | Existing append-only ownership audit. Extend the `kind` CHECK to permit `expired`; each recovery stores `shard_id`, new revocation `epoch`, previous `owner` and `occurred_at`. | Retain primary key, shard FK, positive-epoch CHECK, unique `(shard_id,epoch,kind)` and shard-history index. | Insert one event in the same transaction as revocation. Duplicate scans cannot create another committed transition for the same expiry. Audit heap/index bytes and WAL grow; no cleanup is introduced. |
| `pghelm.shard` | Existing bounded coordination state. Recovery clears `owner`, `expires_at`, `active_attempt_id` and increments `epoch`. Retain `current_job_id`, `attempt_count`, `next_attempt_at`, `progress_seq` and historical `renewed_at`. No schema change. | Existing primary key, ownership/head CHECKs and attempt/job FKs remain. No mutable expiry index is added. | One row lock and update per expired shard. Still-current and unowned rows produce no update. Updates still create MVCC versions and WAL even though job history is append-oriented. |
| `pghelm.attempt_outcome` | Existing immutable outcome history. If an active attempt exists, append `kind='abandoned'`, `reason_code='LEASE_EXPIRED'` and the recovery timestamp. No schema change. | Existing primary key on `attempt_id`, FK and outcome CHECKs prevent multiple outcomes. A conflict fails the whole recovery rather than being hidden by `ON CONFLICT`. | Insert commits atomically with shard revocation and its audit event. Earlier success/failure/abandonment records are never rewritten. |

The watchdog reads selected `pghelm.job` columns for indexed first-pending-head lookup using `(shard_id,ingest_seq)` beyond the shard's progress. It does not read the pgHelm envelope or write jobs, terminals, source receipts or retry eligibility. No recovery action deletes data.

`pghelm.expire_shard(integer)` is a `SECURITY DEFINER` function with fixed `search_path`, qualified table references, READ COMMITTED validation, bounded shard input and no PUBLIC execution. It returns `current`, `unowned`, `busy`, `missing`, or `expired`. An expired result carries the new epoch as text, prior owner, nullable attempt/head identity, prior deadline and database recovery timestamp. The runtime returns success only after observing COMMIT.

`infra/watchdog-role.sql` creates a NOLOGIN group with schema usage, shard SELECT, SELECT on only `job_id`, `shard_id`, `ingest_seq`, `staged_at`, and expiry-function EXECUTE. Explicit PL/pgSQL usage permits the bounded transaction helper when PUBLIC language usage is revoked. Separate logins inherit this group. Startup rejects missing privileges, worker/private transition execution, direct writes and excessive pgHelm reads.

**Existing upstream ACL limitation:** pinned PgQue grants PUBLIC reads on metadata, retry data and event-table templates; those grants also reach live source-event tables. Watchdogs therefore inherit access to source/retry payloads where present. This slice adds no PgQue membership, execution or write grant and does not change upstream/global ACLs. The restricted pgHelm-envelope boundary is not a claim of complete source-payload confidentiality within this database.

## E. File changes

- `migrations/0005-watchdog.sql`: expiry transition and coordination-event CHECK extension.
- `infra/watchdog-role.sql`: restricted role grants.
- `src/watchdog.ts`: bounded pass, expiry wrapper, startup permission checks, polling and cancellation.
- `src/config.ts`, `src/cli.ts`: independent watchdog configuration, CLI lifecycle and safe diagnostics.
- `tests/unit/watchdog-config.test.ts`: independent credentials and configuration bounds.
- `tests/integration/watchdog-sql.test.ts`: 24 real PostgreSQL transition, race, fault, privilege and migration cases.
- `tests/integration/watchdog.test.ts`, `tests/helpers/watchdog-child.mjs`: integrated pass/process fault tests and recovery samples; verification **PENDING** in this draft.
- `.env.example`, `README.md`, `AGENTS.md`, `docs/slice-5-plan.md`, this report, `docs/review-log.md` and `docs/evidence/`: operational instructions, authorization, reviews and evidence. Final changed-path/evidence inventory **PENDING** host closeout.

No dependency is added. Existing main-checkout package and lockfile edits are outside this slice and must remain preserved; tests use the committed dependency graph in isolated worktrees.

## F. Tests actually executed

These are distinct runs, not additive totals. The baseline does not validate new Slice 5 code.

| Command | Observed result and exit | Property established |
|---|---|---|
| `pnpm run test --reporter=verbose --reporter=json --outputFile.json=test-results/slice-5-baseline.json` in the Slice 4 build worktree | **171/171 passed**, 15 files, zero skipped; **287.56 s** Vitest duration; exit **0**. | Prior regression and actual CLI smoke passed before starting Slice 5. |
| `pnpm exec vitest run tests/integration/watchdog-sql.test.ts --reporter=verbose --reporter=json --outputFile.json=C:/Users/Khang/tmp/pghelm-slice5-sql-red-expiry-tests.json` | **1 failed**, exit **1**: SQLSTATE `42883`, `function pghelm.expire_shard(integer) does not exist`. | First expiry seam was exercised before implementing the migration. |
| Same focused command with `green-expiry-tests.json` output | **1/1 passed**, exit **0**. | Expired active ownership becomes one abandoned outcome plus revocation/audit, preserving head and start budget. |
| Same test file with `red-role-tests.json`, then `green-role-tests.json` output | RED: **1 passed, 1 failed**, exit **1**, missing role artifact. GREEN: **2/2 passed**, exit **0**. | Role provisioning and effective permission behavior work with PUBLIC PL/pgSQL usage revoked. The RED result was missing setup, not a demonstrated privilege exploit. |
| `pnpm exec vitest run tests/integration/watchdog-sql.test.ts --reporter=verbose --reporter=json --outputFile.json=C:/Users/Khang/tmp/pghelm-slice5-sql-faults-tests.json` | **24/24 passed**, zero skipped; **20.23 s** Vitest duration; exit **0** at SQL-lane commit `062854a`. | Actual lock ordering, competing restricted connections, rollback/backend death, lost COMMIT reply, retry/budget preservation, malformed inputs, unsupported isolation, epoch overflow and populated Slice 4 upgrade. |
| `pnpm run typecheck`; `pnpm run lint` in the SQL worktree | Both exit **0**. | Strict types and repository lint at the SQL-lane snapshot; not final integrated gates. |
| Integrated watchdog runtime/process suite | **PENDING** | No process recovery measurement is claimed by this draft. |
| Final integrated typecheck, lint, build and full regression | **PENDING** | Required before Slice 5 closeout. |
| Independent Codex Standards/Spec and fresh Claude inspection | **PENDING** | Static review is separate from executed tests. |

Raw SQL-lane command stdout/stderr, exit codes and timing are in `C:/Users/Khang/tmp/pghelm-slice5-sql-*.json`; the final focused test report is `pghelm-slice5-sql-faults-tests.json`. Baseline command evidence is `C:/Users/Khang/tmp/pghelm-slice4-slice5-baseline.json`. Committed evidence paths and final candidate SHA are **PENDING** host aggregation.

## G. Failure audit

The executed SQL tests examine two watchdog connections racing on one expired attempt; busy-row skipping; a transaction that started before expiry; and both serialization orders of renewal, completion, failure and direct takeover against watchdog expiry. They show a worker's accepted outcome is preserved when it wins, while a stale writer queued behind committed expiry is rejected. Explicit rollback, backend termination and a proxy that drops the successful COMMIT reply exercise atomicity and safe rescanning. Retry deadlines, head order and three-start exhaustion survive revocation.

Privilege tests deny worker/PgQue calls, pgHelm payload reads, schema creation and direct writes while permitting bounded recovery. Epoch overflow and inconsistent immutable history fail without partially changing ownership or creating a recovery event. A migration test preserves populated success/failure/abandonment history, jobs, prior audit events and migration checksums.

No SQL transition defect was found in those 24 cases. The build initially lacked the expiry function and role artifact; those were implemented through the recorded RED/GREEN checks. Integrated runtime defects, their reproducing tests, independent findings and repair dispositions are **PENDING** host verification and review.

Unresolved limits: recovery requires PostgreSQL availability; execution additionally requires an available assigned worker. Long-lived contention can delay observation. Wall-clock jumps affect lease liveness, though epochs still fence authority. Incomplete cancellation cannot prevent arbitrary external effects. Recovery history remains unbounded until a separately approved safe retention policy exists. Invariants 3–5 have focused SQL evidence here; runtime concurrency/resource bounds, diagnostic behavior and repeated real-process recovery remain **PENDING**. Invariant 7 gains no destructive maintenance path, and invariant 10 permits no throughput or reliability extrapolation from these correctness tests.

## H. What I should understand

1. **Revoking ownership differs from executing work.** At epoch 11, A may still be paused inside an external call. The watchdog records abandonment and revokes that epoch; B later acquires epoch 13. A cannot record an accepted database completion, but its external call might still finish. The destination still needs a stable idempotency key.
2. **A fresh deadline check follows the lock.** `now()` is fixed at transaction start. A transaction begun before expiry could otherwise treat an expired lease as current. `clock_timestamp()` after acquiring the shard lock checks actual database time. `SKIP LOCKED` means a contender continues elsewhere rather than treating a busy shard as safe.
3. **A lost reply is uncertainty, not rollback.** PostgreSQL can commit recovery and lose the network response. Repeating the scan sees the shard unowned or newly acquired, so it cannot append a second abandonment for the old attempt. Earlier per-shard commits also survive a later page failure.

## I. How I can verify it myself

Use Node 24.21.0, pnpm 9.15.9 and Docker with Linux containers. Automated tests create disposable synthetic databases; they do not use the named Compose volume. From the candidate checkout:

```powershell
cd C:\Users\Khang\pw\pghelm-slice5-build
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm build
pnpm exec vitest run tests/integration/watchdog-sql.test.ts tests/integration/watchdog.test.ts --reporter=verbose
pnpm test
```

Expected behavior: the focused SQL cases pass; integrated tests should demonstrate competing processes and eventual durable outcomes under the documented fault model. **Integrated passage and recovery-sample contents are still PENDING in this draft.** Do not treat a list of commands as observed execution.

For a manual synthetic Compose run, first complete steps 1–2 of [the source setup](slice-2-smoke.md), preserving an existing source generation and fixed shard count when resuming. Apply current migrations, then provision the watchdog group and a demo login. The `CREATE ROLE` command is a one-time step; do not repeat it if that login already exists.

```powershell
docker compose -f infra/compose.yaml -p pghelm up -d --wait
pnpm db:migrate
Get-Content -Raw infra/watchdog-role.sql | docker compose -f infra/compose.yaml -p pghelm exec -T postgres psql -U pghelm -d pghelm -v ON_ERROR_STOP=1
docker compose -f infra/compose.yaml -p pghelm exec -T postgres psql -U pghelm -d pghelm -v ON_ERROR_STOP=1 -c "CREATE ROLE pghelm_watchdog_demo LOGIN PASSWORD 'synthetic_watchdog_only'; GRANT pghelm_watchdog TO pghelm_watchdog_demo;"
```

In a fresh terminal, run only the restricted watchdog credentials; this command does not load the administrator `.env`:

```powershell
cd C:\Users\Khang\pw\pghelm-slice5-build
$env:WATCHDOG_DATABASE_URL='postgresql://pghelm_watchdog_demo:synthetic_watchdog_only@127.0.0.1:55432/pghelm'
$env:WATCHDOG_POOL_MAX='2'
$env:WATCHDOG_PAGE_SIZE='32'
$env:WATCHDOG_POLL_MS='250'
node dist/cli.js watchdog
```

Expect `Watchdog started` followed by `Watchdog page observed`. `scanned` is at most 32; `recovered` is zero when no expired owned shard exists. `pendingHeads`, `dueRetries`, `exhaustedHeads` and `oldestPendingAgeMs` describe only the observed page. Run the same command with the same restricted settings in a second terminal to exercise concurrent supervisors. Ctrl+C stops new scans and drains the current bounded transaction. Windows IPC-based automated shutdown evidence does not establish POSIX signal delivery.

From the administrator terminal, inspect bounded current state and recent durable recovery events:

```powershell
docker compose -f infra/compose.yaml -p pghelm exec -T postgres psql -U pghelm -d pghelm -v ON_ERROR_STOP=1 -c "SELECT shard_id,owner,epoch,expires_at,current_job_id,active_attempt_id,attempt_count,next_attempt_at FROM pghelm.shard ORDER BY shard_id LIMIT 32;"
docker compose -f infra/compose.yaml -p pghelm exec -T postgres psql -U pghelm -d pghelm -v ON_ERROR_STOP=1 -c "SELECT event_id,shard_id,epoch,owner,kind,occurred_at FROM pghelm.coordination_event ORDER BY event_id DESC LIMIT 20;"
```

Recovery should leave a durable `expired` event with the old owner and new epoch. If a worker wins direct takeover, expect `taken_over` instead. An unowned/exhausted head without an available worker is an operational blocker, not a completed job. Use the automated process-fault suite to inject crashes; no manual SQL modification of live shard state is required. This manual walkthrough has **not** been executed by the report author.

## J. Current project status

- **Complete and tested:** Slice 4 baseline rerun; the Slice 5 SQL lane and its 24 focused PostgreSQL cases, typecheck and lint.
- **Implemented, partially tested:** watchdog runtime/configuration/CLI in the integrated build. Final integrated proof is **PENDING**.
- **Blocked from closeout:** final runtime/process results, actual recovery samples, full regression/build gates and fresh Claude approval are **PENDING**.
- **Deferred:** Prometheus/Grafana/OpenTelemetry integration, comparative throughput/storage benchmarks, retained-xmin experiments, retention deletion and production validation.
- **No performance claim:** no speedup, jobs/sec, availability percentage or universal recovery SLA is established by this report.

## K. Next slice proposal

After Slice 5 passes its gates, Slice 6 adds operational telemetry and basic backpressure: defined latency histograms, bounded worker/database concurrency reporting, safe label cardinality, tracing and dashboards. Expected changes include a small telemetry module, instrumentation at dispatch/start/finalization/recovery boundaries, metrics configuration, observability Compose files and focused instrumentation/overload tests. Job IDs belong in logs/traces rather than Prometheus labels. Existing fixed polling and pool caps remain the measured baseline before adaptive control is considered.

Slice 6 must not begin while this draft has pending acceptance fields or before explicit user approval. Comparative performance against an indexed mutable PostgreSQL queue remains a later controlled benchmark task.

**STOP — Awaiting approval for the next slice.**
