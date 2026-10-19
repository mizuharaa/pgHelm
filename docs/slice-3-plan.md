# Slice 3 — Shard leasing and completion fencing

Authorization: user "Continue" after Slice 2 smoke and the explicit Slice 3 proposal. Baseline `07a1a31`. Codex builds; Claude independently reviews plan and final snapshot. Ponytail and implement apply. Maximum five plan reviews, two repair rounds and two final inspections. CLI models inherit configuration; no model override. Preserve unrelated main package.json/pnpm-lock.yaml edits.

## Scope and assumptions

Implement the approved Slice 0 ownership model on PostgreSQL 17.11 / pinned PgQue. The public seams already requested by the master prompt are SQL ownership/acceptance functions, their TypeScript API and the independently runnable process lifecycle. Test through those seams with real connections and inspect committed records for the specified invariants. Source replay and durable handoff remain Slice 2 responsibilities.

One active start token per shard. Introduce only the durable start/success/abandonment records required to make completion fencing meaningful; no business handlers, retries/backoff, terminal-failure policy, watchdog, cleanup or benchmarks. A minimal lease-only worker process registers a fresh UUID incarnation by acquiring one explicit shard, renews it, and releases on orderly shutdown. It never starts a job or manufactures business success. No independent worker registry table: current ownership and coordination history supply that information.

Assumptions ledger:
- Existing inbox jobs have deterministic shard IDs and serialized ingest_seq; source: migrations/0002-inbox.sql and src/dispatcher.ts. Do not change routing or shard count.
- All runtime principals are trusted deployment components, not hostile tenants. Worker UUIDs are protocol incarnation identifiers, not authentication secrets. Restricted roles prevent raw writes, but a deliberately malicious worker sharing credentials and tokens is outside this model.
- One durable primary. No replica promotion, disk-loss, admin interference, external-effect or production availability claim.
- READ COMMITTED, separate lock then fresh-time validation, row lock held to commit; source: approved docs/slice-0.md ADR-002. Reject transition calls at other isolation levels.
- PostgreSQL references checked: [row locks](https://www.postgresql.org/docs/17/explicit-locking.html), [database time](https://www.postgresql.org/docs/17/functions-datetime.html), [safe definer functions](https://www.postgresql.org/docs/17/sql-createfunction.html). FOR NO KEY UPDATE permits foreign-key KEY SHARE checks; volatile functions execute fresh internal statements. Definer functions use fixed search_path, fully qualified relations and revoked PUBLIC execution.

## Schema: migrations/0003-leases.sql

Do not edit historical migrations. All DDL and backfill use the existing transactional migration runner and its bounded lock/statement limits. Migration must fail/rollback if existing rows cannot satisfy new constraints. No data deletion.

1. `pghelm.shard`: immutable integer shard_id PK; engine identity/count/routing FK and bounds; owner UUID nullable; epoch bigint nonnegative default 0; expires_at/renewed_at; progress_seq bigint nonnegative default 0; current_job_id nullable FK; active_attempt_id nullable FK; attempt_count integer nonnegative. Owner and expiry nullability agree. Active attempt requires current job. No unique key or index contains mutable coordination columns. Fixed shard set; no expiration index initially. Every coordination transition updates this bounded set, which can still accumulate MVCC dead tuples.
2. `pghelm.attempt`: attempt_id UUID PK (caller generates before transaction); job_id FK; shard_id FK; owner UUID; epoch bigint positive; attempt_no positive; started_at. UNIQUE(job_id,attempt_no). Immutable intent, not proof handler ran.
3. `pghelm.attempt_outcome`: attempt_id PK/FK; kind success or abandoned; recorded_at. One resolution per attempt; immutable. Retry/failure kinds are deferred to Slice 4 migration.
4. `pghelm.terminal`: job_id PK/FK; attempt_id UNIQUE/FK to outcome; kind success only; accepted_at. Unique job identity prevents two accepted completions. Current schema deliberately has no arbitrary result payload. Later failure outcomes share this terminal identity.
5. `pghelm.coordination_event`: bigint identity PK; shard FK; epoch; owner; kind acquired/taken_over/released; occurred_at. Index (shard_id,event_id). Append in same transaction as ownership transition; renewals update shard timestamp and emit process logs, avoiding one history row per heartbeat.

Populate shard rows from existing pghelm.engine during migration before adding job.shard_id FK. Also populate them inside provisionSource, immediately after engine validation and before returning an existing binding, so fresh installations work. Existing job metadata remains unchanged. Validate existing inbox FK against the populated set. Keep circular active-attempt FK creation until after attempt table exists.

All new tables/functions are migration-owner-owned. Revoke PUBLIC execution on each newly defined function in the migration. Do not blanket-revoke unrelated existing functions or create cluster-global roles. Document explicit grants to a NOLOGIN worker role (schema USAGE; read-only reconciliation tables; EXECUTE only public transitions). Worker has no PgQue roles, no inbox writes, no sequence usage, no INSERT/UPDATE/DELETE/TRUNCATE on coordination/history. Test with an actual restricted login. Fixed function search_path `pg_catalog, pg_temp`; relations and helper functions schema-qualified. No dynamic SQL.

## SQL transition contract

Database functions implement arbitration, not a check in TypeScript followed by a separate write. Each callable function validates nulls and range inputs and requires READ COMMITTED. TTL accepts integer milliseconds 100..60000 (runtime default15000); epoch stays decimal text/bigint across Node and SQL, never a JS number. Overflow fails atomically; no wrap/reset. A private helper may centralize locked owner/epoch/expiry checks if it removes actual duplication; it is not granted to runtime.

`acquire_lease(shard_id, owner, ttl_ms)`:
- Lock that immutable shard ID with FOR NO KEY UPDATE SKIP LOCKED, without a time predicate. Missing/busy yields no lease. Sample clock_timestamp in the next internal statement.
- If valid ownership exists, return it only for the same owner UUID (idempotent reconciliation), without extending its deadline; otherwise no lease.
- For expired/unowned shard: if active intent exists, append abandoned outcome and clear active token, preserving current job and attempt_count. Increment epoch, set owner/expiry/renewed_at; append acquired or taken_over event. Return shard/owner/epoch/expiry. Epoch increment and abandonment are one transaction. New epoch authorizes work only after committed return and a locked start check.

`renew_lease(shard_id, owner, epoch, ttl_ms)`:
- Lock row by ID without time predicate (bounded wait), then fresh database time. Reject missing, wrong owner/epoch or expired lease. Set expiry to sampled time plus TTL and renewed_at; never resurrect an expired epoch. Return committed lease.

`release_lease(shard_id, owner, epoch)`:
- Same lock/fresh-time checks. Reject an unresolved active attempt; shutdown must not silently abandon application work. Clear owner/deadline, increment epoch and append released event atomically. Keep any inactive unfinished head/count. Expired or stale callers cannot release the replacement's lease.

`start_attempt(shard_id, owner, epoch, attempt_id)`:
- Lock/validate current lease. Repeated exact active token returns `already_started` for reconciliation, not a second start authorization. Any other active token is rejected.
- Reject attempt-ID reuse from another job/epoch/owner or a resolved attempt. Seek earliest job `(shard_id, ingest_seq > progress_seq) ORDER BY ingest_seq LIMIT 1`; if none return idle. If retained current head exists it must match the earliest pending job; never skip unfinished work.
- Increment attempt_count; insert immutable start intent and set current job/active token in the same transaction. Return `started` and token/job metadata only after commit. No handler runs in this slice. Later Slice4 must reconcile ambiguous starts before invoking a handler.

`complete_attempt(shard_id, owner, epoch, attempt_id)`:
- Lock shard first. If exact durable success already exists for that attempt and supplied identity, return `already_completed` with no writes, even if ownership since changed. This is reconciliation, not fresh acceptance.
- Otherwise sample fresh DB time and validate current owner/epoch/expiry, active token, current job, and immutable attempt identity. Final locked check immediately precedes writes; append success outcome + unique terminal, advance progress to the head job's ingest_seq, clear head/token/count atomically. Return `completed`.
- Rejection writes no terminal or progress. A completion validated before expiry may commit after expiry while blocking takeover. If takeover commits first, old completion must fail. No exactly-once external-effect claim.

All SQL functions hold acquired locks through the caller transaction. The library uses existing transaction(pool, callback), enforces READ COMMITTED and bounded connection/statement/lock/idle/transaction times. Reuse the proven dispatch timer guard by extracting it to db.ts rather than maintaining two subtly different implementations; dispatcher behavior must stay identical. Actual function owners/admins remain trusted, and callers must not hold transactions open indefinitely.

## TypeScript and process lifecycle

`src/leases.ts`: typed thin API over explicit parameterized SQL functions, checked IDs/TTL/decimal bigint epochs with existing Zod; acquisition/start return discriminated results. Public wrappers return only after transaction commit. Database errors propagate; no blind stateful-operation retries on connection loss. Read-only status/reconciliation functions use parameterized queries. Logs contain bounded reasons/SQLSTATE and shard/owner/epoch IDs, never payloads or arbitrary DB details.

`src/worker.ts`: one-shard lease-only lifecycle, fresh randomUUID each process invocation; acquire if free, renew every configured period; sequential bounded polling, no unbounded promises. Default TTL15000ms/renew5000ms; validate renew interval <= TTL/3. On ambiguous renewal/acquisition or connection failure, stop, log and let expiry arbitrate; do not continue with local ownership assumptions. SIGINT/SIGTERM abort pending sleeps and drain the current short operation; release known valid lease on normal shutdown. Release errors surface safely and expiry remains fallback. No handler execution/start calls from this role.

`src/config.ts` + `src/cli.ts`: add worker lease settings and `lease-worker <shardId>` command using existing bounded pool/signals, no new dependency or service. Shard range is verified against database configuration. Explicit single-shard process is the minimal runnable coordination role; work-stealing and multi-shard capacity come with execution later. `.env.example` documents optional TTL/renew settings. README explains this command's limited meaning.

## Verification and adversarial tests

Use pinned real PostgreSQL/Testcontainers and independent connections. Coordinate races with held row locks and pg_stat_activity/pg_locks barriers; sleep only to cross a verified database deadline. Tests sharing the engine fixture are sequential. Kill only test-owned backends/processes/containers. Tests must exercise actual restricted function calls, not mocked locking.

1. Fresh database and upgrade from existing Slice2 inbox: exact shard count and FK, unchanged jobs/receipts/cursor, migrations rerun safely. Dispatch populates shards when engine created after migration.
2. Concurrent acquisition on one shard: one owner/epoch; SKIP LOCKED returns busy while lock held; release/reacquire increases epoch. Two different shards independent. Same-owner acquire reconciles without renewal.
3. A at N starts an intent; wait until DB expiry; B takes N+1 and records abandoned intent; A renew/start/release/complete rejected; B starts same unfinished job with next attempt number and completes exactly once.
4. Two starts same epoch cannot overwrite the active token. Exact-token retry yields already_started. Wrong token/job/epoch owner rejected. Unique terminal and progress verified; next head follows ingestion order.
5. Hold shard lock until lease expires; blocked renew/start/complete recheck fresh time and reject. Prove no stale now() decision. Takeover-before-completion rejects A. Completion-before-takeover may commit after expiration, but B cannot supersede while lock held; progress remains consistent.
6. Hold actual coordination transaction after mutation; independent dispatch into that shard must commit while lock remains held, establishing KEY SHARE compatibility after real UPDATE as well as explicit lock. FK rejects nonexistent shard.
7. Explicit rollback and backend termination before commit leave no partial ownership/attempt/terminal/progress/audit state. Restart via fresh connection. Reuse commit-proxy.ts to drop successful COMMIT reply for acquisition/start/completion; reconcile durable identities, never duplicate accepted terminal. Cover rollback/no-commit counterpart.
8. Worker login cannot directly write/clear/delete shard, attempt, outcomes or terminal; cannot access PgQue ack; only intended functions executable. search_path/temp-table spoof cannot redirect writes. Null, invalid TTL, unsupported isolation and bigint overflow reject atomically. Epoch > JS safe integer is retained exactly.
9. Actual CLI process acquires/renews, second process cannot steal unexpired shard, first termination permits expiry/takeover; orderly shutdown releases. Windows signal emulation must be labeled (no POSIX assertion). Bounded polling and pool behavior inspected; no benchmark claims.

First add one failing public-function integration test, observe missing function/schema failure, then implement smallest path. Extend one behavior at a time. Agent test lane may author independent adversarial cases after function contract is frozen; separate worktree/file ownership. Host owns SQL/runtime, test agent owns tests/integration/leases.test.ts; host may own tests/integration/worker.test.ts for process checks. No concurrent edits to same file.

Exact proof commands in clean installed build worktree: `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, focused `pnpm exec vitest run tests/integration/leases.test.ts tests/integration/worker.test.ts --reporter=verbose`, then full `pnpm run test --reporter=verbose --reporter=json --outputFile.json=test-results/slice-3.json`, `git diff --check`. Save observed exits/raw output. No extra full reruns absent changes/failures. Independent Codex Standards/Spec reviews against baseline and fresh Claude final inspection. Preserve whole responses and limitations in docs/review-log.md.

## Expected files and exit

Add migrations/0003-leases.sql, src/leases.ts, src/worker.ts, tests/integration/leases.test.ts, tests/integration/worker.test.ts; modify src/dispatcher.ts (shard bootstrap + shared timer), src/db.ts (shared timer), src/config.ts, src/cli.ts, .env.example; focused existing migration/config tests if needed; README, AGENTS, docs/slice-3-plan.md, docs/slice-3.md, docs/review-log.md and raw evidence. No package/dependency edits.

Exit requires no demonstrated double valid ownership or stale accepted completion, bounded runnable lease role, documented success/abandonment semantics, all required real-PG checks passing and independent inspection. Report limitations: external calls can overlap after lease expiry; host-clock jumps affect liveness; private tables require restricted runtime grants; admin bypass is excluded; histories have no retention; no retry/recovery scheduler or throughput evidence yet. Stop with A–K report before Slice4.
