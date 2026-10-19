# Slice 5 proposal: watchdog and automated recovery

Status: approved by "Run it urself then proceed" after Slice 4 closed with passing proof and Claude approval. Baseline: 32b2c05. Preserve main's existing package/lock edits and use isolated worktrees. Rerun the Slice 4 regression/actual CLI proof before implementation. This authorizes Slice 5 only; stop before Slice 6.

## Smallest useful scope

Add an independently runnable watchdog that revokes expired ownership, records abandonment and exposes stalled work. PostgreSQL arbitrates every change; two watchdogs may run safely. Reuse shard state, immutable attempt outcomes and coordination history. No new dependency, service hop, worker launcher, autoscaler, retention deletion, Prometheus server or comparative benchmark.

An available worker assigned to a shard is still required to execute its jobs. Recommended policy: watchdog recovery preserves the existing head, attempt count, retry timestamp and progress. The worker's existing start transition remains the sole authority for terminalizing an exhausted head. This avoids duplicating terminal/retry policy. A third abandoned start is reported as exhausted until an available worker terminalizes it; autonomous terminalization without any executor would need a separately reviewed extension.

## Transaction protocol

1. Read a bounded page of shard IDs in key order. Proposed defaults: 32 IDs per pass, 250 ms pause, pool maximum 2. These are initial settings, not recovery-latency promises.
2. For each ID, use one short READ COMMITTED transaction. Lock that shard by primary key with FOR NO KEY UPDATE SKIP LOCKED, without a time predicate. A busy row is skipped and revisited on a later cursor wrap.
3. After locking, compare expiry with fresh clock_timestamp(). A missing owner or still-current lease produces no change. Age alone never revokes a renewed lease.
4. If expired, append one abandoned outcome for any active attempt, clear owner/expiry/active attempt, increment the epoch, and append an expired coordination event containing the old owner and new revocation epoch. Preserve head/count/retry eligibility/progress.
5. Commit together. Report recovery success only after observed commit. A lost commit reply is unknown until reconciled; another scan must be safe and must not duplicate outcomes/events.

Do not hold several shard locks in one transaction. Keep existing lock/statement timeouts. Do not hide a violated invariant with ON CONFLICT. A later acquisition increments the epoch again: epochs identify authority generations, not a count of owners.

```text
owned(A, N) --watchdog locks + checks expired + commits--> unowned(N+1)
unowned(N+1) --worker B acquires--> owned(B, N+2)
A tries to finish using N --> rejected
```

Direct worker takeover may win before the watchdog; that is valid recovery. Tests must accept either winner while requiring one abandonment and safe fencing.

## Data, role and runtime

Migration 0005 extends coordination-event kinds and adds a restricted SECURITY DEFINER expiry function with fixed search_path and no PUBLIC execution. No new table or expiry index is proposed for the bounded fixed shard set. History remains append-only and grows; shard updates still generate MVCC/WAL costs.

Provision a dedicated login belonging to the pghelm_watchdog group with necessary reads and expiry-function EXECUTE only. No worker transitions, additional PgQue privileges or direct writes. Use WATCHDOG_DATABASE_URL and startup privilege checks. Configuration errors fail closed; transient database failures use bounded polling/retry with visible diagnostics. No overlapping scans; shutdown stops polling and drains the current bounded transaction.

Log per-pass scanned/busy/recovered/abandoned counts and retry/stall indicators. Distinguish page observations from global totals. Durable coordination history supplies the authoritative recovery audit. Never rewrite retry deadlines or start attempts merely to report eligibility. Use indexed head lookup for lag and pending-work indicators, not a history-wide scan.

## Expected paths

- migrations/0005-watchdog.sql and infra/watchdog-role.sql: atomic transition and least-privilege role.
- src/watchdog.ts, src/cli.ts, src/config.ts: bounded single-pass seam, process lifecycle and validated settings; reuse existing transaction helpers.
- tests/integration/watchdog.test.ts, tests/helpers/watchdog-child.mjs and configuration tests: actual process/connection races and failures. Reuse execution fixtures.
- .env.example, README.md, docs/slice-5.md, docs/review-log.md and docs/evidence/: instructions, A-K report and raw proof.

## Acceptance criteria and falsification

1. Two restricted watchdog processes demonstrably race on one expired active shard: one abandonment, one revocation event, one epoch increment. Repeated scans make no additional transition.
2. Controlled lock ordering tests renewal, completion, failure and direct acquisition against expiry in both orders. Old epochs cannot finalize; current renewed leases survive.
3. A locked shard does not block recovery of another. Bounded pages advance and wrap, revisit skipped rows and respect pool limits.
4. Transaction rollback/backend termination leaves either the whole recovery or none. Lost commit replies do not generate false success reports or duplicate durable recovery records.
5. Retry due time, head order and start budget survive revocation. Three crash starts never cause a fourth handler invocation; an available replacement terminalizes the exhausted head under the existing policy.
6. Migration over populated Slice 4 history preserves prior outcomes and migration checksums. Privilege abuse, invalid isolation/input and epoch overflow fail safely.
7. Kill a real worker while two watchdogs and a standby worker run. Eventually reconcile every test job to its durable outcome; accept either direct takeover or watchdog recovery. Repeat with an idempotent synthetic effect sink and distinguish duplicate attempts from duplicate effects.
8. With no executor, a watchdog still expires ownership and records abandonment; it reports pending/exhausted work without falsely claiming execution recovery.
9. Save actual database timestamps for expiry, watchdog action, replacement acquisition and accepted completion. Capture the killed worker's final committed expiry after it exits so a last heartbeat cannot skew the baseline. Report raw samples and environment, not an inferred SLA or percentile from too few trials.

Run focused real-PostgreSQL tests, then typecheck/lint/build and the full regression suite. Use Codex implementation with a fresh Claude inspection in a separate worktree. Bound this slice to three repair rounds and four final inspections; stop and report unresolved issues if exhausted. This is a user-approved standalone specification, not a claim of prior Claude plan approval. Stop with the Slice 5 A-K report before Slice 6.

## Implementation contracts and ownership

The accepted seams are explicit SQL transitions, the single-pass/watchdog runtime API, actual CLI/processes, and durable PostgreSQL state. Tests use the master prompt's authorized database inspection and fault injection; no mocked lock correctness.

- SQL lane owns migrations/0005-watchdog.sql, infra/watchdog-role.sql and tests/integration/watchdog-sql.test.ts. Keep migrations 0001-0004 byte-identical. SQL API: pghelm.expire_shard(integer) returns JSON with status (expired/current/unowned/busy/missing) and shardId. An expired result also includes epoch (new generation as text), previousOwner, attemptId and jobId (nullable), expiredAt and recoveredAt (database timestamp text). Missing and busy do not imply health. Validate READ COMMITTED and shard range. Expiry always uses database time after locking.
- Runtime lane owns src/watchdog.ts, src/config.ts, src/cli.ts and tests/unit/watchdog-config.test.ts. Export expireShard(pool, shardId), watchdogPass(pool, config, afterShardId=-1, signal?), and runWatchdog(pool, config, signal, logger?). Config: databaseUrl, poolMax (default2), pageSize (default32,max256), pollMs (default250,min10,max60000). A page result includes nextCursor (-1 when page empty/end reached), scanned, busy, recovered, abandoned and bounded observed lag/retry/stall indicators. Full pages advance to the last ID; the next empty page wraps. Do not label page counts global totals. Stop between shard transactions on cancellation.
- Host owns runtime/process integration tests and helpers, README/.env/report/evidence and necessary existing-test updates for the new migration/function inventory. SQL lane verifies migration over historical success/failure/abandonment; host preserves the earlier tests' meanings.

The watchdog role has SELECT on shard state and only job columns needed for indexed head/lag lookup (job_id,shard_id,ingest_seq,staged_at). It can execute expire_shard but no worker transition or PgQue function, read no pgHelm envelope/ingress payload, and mutate no table directly. Provisioning must work with PUBLIC language usage revoked. Startup rejects missing/excessive permissions using the existing coordination guard where possible; additionally reject effective payload/other pgHelm table SELECT and worker/private transition EXECUTE, including inherited or direct column/function grants. Normal read and transition SQL use existing bounded transaction helpers. Read statuses are observations, never permission to mutate outside expire_shard.

Upstream ACL exception: pinned PgQue grants PUBLIC schema usage and reads on queue/consumer/tick/subscription/event_template/retry_queue. It copies template grants onto live event tables and partitions, so source-event and retry payloads are readable where present. It revokes PUBLIC function EXECUTE. The watchdog inherits those existing public reads just as other database roles do; it receives no additional PgQue grants or memberships. Do not claim zero effective PgQue read access or change upstream/global ACLs in this slice. All tests remain synthetic local data.

Transient connection/class08, serialization40, lock-timeout55P03, shutdown57P01-03 and bounded timeout57014/25P04 errors may retry after the configured pause. All other SQL/configuration/privilege errors stop with safe diagnostics. Failed passes may have partially committed earlier per-shard transactions: log unknown/partial outcome, never fabricate rollback or successful counts; rescan from the prior cursor safely. Recovery events, not multiplied process logs, are authoritative. No overlapping passes or unbounded backoff loop.

## Risks and limits

- Recovery requires database availability and an available executor; watchdogs do not create worker capacity.
- Arbitrary external effects remain at-least-once and require destination idempotency.
- Busy shards can delay observation; cursor fairness and lock bounds require tests.
- Head-of-line retries can stall one shard while others progress.
- This supplies recovery evidence, not throughput or storage comparisons. Those require the later controlled benchmark harness and mutable-queue baseline.
