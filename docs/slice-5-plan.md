# Slice 5 proposal: watchdog and automated recovery

Status: proposal only, not approved or implemented. Slice 4 must first resolve S4R3-01 and pass fresh independent inspection. This document records parallel read-only SQL and runtime planning; it does not authorize another slice.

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

Provision a dedicated pghelm_watchdog login with necessary reads and expiry-function EXECUTE only. No worker transitions, PgQue privileges or direct writes. Use WATCHDOG_DATABASE_URL and startup privilege checks. Configuration errors fail closed; transient database failures use bounded polling/retry with visible diagnostics. No overlapping scans; shutdown stops polling and drains the current bounded transaction.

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

Run focused real-PostgreSQL tests, then typecheck/lint/build and the full regression suite. Use Codex implementation with a fresh Claude inspection in a separate worktree and explicitly agree the loop budget before implementation. Stop with the Slice 5 A-K report before Slice 6.

## Risks and limits

- Recovery requires database availability and an available executor; watchdogs do not create worker capacity.
- Arbitrary external effects remain at-least-once and require destination idempotency.
- Busy shards can delay observation; cursor fairness and lock bounds require tests.
- Head-of-line retries can stall one shard while others progress.
- This supplies recovery evidence, not throughput or storage comparisons. Those require the later controlled benchmark harness and mutable-queue baseline.
