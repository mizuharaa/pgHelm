# Slice 2 — Transactional dispatcher

## A. What we built

PgQue batches now transfer into a durable execution inbox in one PostgreSQL transaction. Every event receives a durable receipt: accepted job, exact logical duplicate, or quarantine with its original source text. Acknowledgment occurs only after complete receipt coverage. The CLI provisions a distinct source, publishes synthetic jobs, ticks, dispatches once or runs a bounded polling loop. This slice does not execute jobs.

## B. Why this design

One package and the existing pg/Zod/Pino dependencies are sufficient. The user-approved final repair supersedes the historical Slice2 plan's1000 default with500 for new sources; the1000 ceiling and atomic handoff protocol are unchanged. A transaction-scoped advisory gate serializes logical dispatchers before the next SQL statement; a busy process skips instead of concurrently operating PgQue's normal consumer. Source identity includes a generation UUID, upstream queue/subscription/consumer IDs and queue relation OID, so ordinary deletion/recreation cannot silently move the cursor. Checking private upstream metadata is read-only and tied to the pinned PgQue commit; no private upstream writes were added.

The inbox uses immutable jobs and source receipts. Retaining original JSON text makes quarantine and replay auditable; PostgreSQL jsonb comparison preserves large numbers that JavaScript would round. This costs storage: successful input is retained in both raw receipt and parsed job. No storage-reduction claim follows from using append-oriented tables.

## C. Transaction flow

```mermaid
flowchart LR
  P[Producer COMMIT] --> Q[PgQue event log]
  Q --> T[Ticker COMMIT]
  T --> D[Dispatcher BEGIN]
  D --> G[Try advisory gate]
  G --> B[Verify source / allocate complete window]
  B --> S[Validate / insert jobs and receipts]
  S --> A[Verify coverage / ack whole batch]
  A --> C[COMMIT both inbox and cursor]
  C --> W[Future shard workers]
```

All dispatcher SQL shares one connection and READ COMMITTED transaction. Empty windows also commit their cursor advancement. READ COMMITTED gives each statement a fresh snapshot after the advisory gate. Receive is bounded to a complete batch; its limit is never treated as pagination. The transaction helper rejects a COMMIT response tagged ROLLBACK and preserves the first backend error, including asynchronous transaction timeout.

## D. Database changes

| Object | Purpose and important fields | Constraints/indexes | Access and storage |
|---|---|---|---|
| `pghelm.engine` | Fixed shard count and routing version | Singleton PK; count 1..4096; version 1; composite unique identity | One provision-time insert, dispatch reads; no automatic mutation |
| `pghelm.source` | Generation, queue/subscription/consumer IDs, relation OID, initial batch limit and ticker threshold | UUID PK; unique queue ID + relation OID; bounded initial limit | One insert per explicitly provisioned queue incarnation; read before/after allocation; history retained |
| `pghelm.job` | Job UUID, ingest sequence, scope/key, full jsonb envelope, shard, producer/staging timestamps | UUID PK; unique scope/key and ingest sequence; UTF-8 key limits; shard bounds; engine composite FK; `(shard_id,ingest_seq)` index | Insert only for new logical jobs; duplicate lookups use unique indexes; retained indefinitely |
| `pghelm.ingress_event` | Source generation/event ID, batch, raw payload/type/time, disposition, job ID, reason | Composite PK; source/job FKs; disposition/nullability checks; partial quarantine index | One insert per new source event, including duplicate jobs and quarantine; exact source replay performs reads only |
| `pghelm.ingest_seq` | Local ingestion order | bigint, CACHE 1, NO CYCLE, owned by job column | Allocated after gate; rollbacks leave gaps; not producer commit order |

Jobs and receipts commit with acknowledgment or roll back together. Runtime writes still produce WAL and index growth. PgQue cursor/metadata remain mutable. Retention is deliberately absent; storage grows until a later reviewed retention design. No lease, attempt, completion or cleanup tables are created here.

## E. Files and dependencies

- `migrations/0002-inbox.sql`: schema, constraints, indexes and sequence.
- `src/dispatcher.ts`, `src/envelope.ts`: provisioning, transactional handoff, validation, replay/conflict policy, bounded lifecycle and synthetic publisher.
- `src/config.ts`, `src/cli.ts`, `.env.example`: separate dispatch settings and CLI roles.
- `src/db.ts`, `src/smoke.ts`: transaction error handling and protection against smoke consuming a registered dispatch source.
- `tests/helpers/commit-proxy.ts`: real PostgreSQL protocol COMMIT-response-loss injection.
- `tests/integration/dispatcher.test.ts`, `dispatcher-chaos.test.ts`, `dispatcher-bounds.test.ts`: correctness, CLI, fault and resource/permission tests.
- `tests/integration/dispatcher-timeout.test.ts`, `tests/integration/migrations.test.ts`, `tests/unit/dispatcher.test.ts`: inherited-timeout, transaction and classification/configuration regressions.
- `AGENTS.md`, `README.md`, `docs/slice-2-plan.md`, `docs/slice-2-smoke.md`, this report and `docs/review-log.md`: scope, workflow, operating instructions and review evidence.

No dependency added by this slice. Unrelated pre-existing package.json/pnpm-lock.yaml edits adding typecheck were preserved and excluded from implementation commits; final proof uses a clean candidate worktree with the committed manifest.

## F. Executed verification

Final proof ran on code candidate `9dffd5b` in `C:\Users\Khang\pw\pghelm-slice2-verify`, using committed dependencies and the frozen lockfile. **91/91 tests passed across ten files:** 75 integration cases and 16 unit cases, zero skipped. Vitest reported 106.82s; the test command took 107.686s. These are verification durations, not a throughput benchmark.

| Command | Observed result | Exit |
|---|---|---|
| `pnpm install --frozen-lockfile` | Committed dependencies installed | 0 |
| `pnpm typecheck` | No TypeScript diagnostics | 0 |
| `pnpm lint` | No lint diagnostics | 0 |
| `pnpm build` | Runtime and CLI emitted | 0 |
| `pnpm run test --reporter=verbose --reporter=json --outputFile.json=test-results/slice-2.json` | 91 passed, 10 files, zero failures/skips | 0 |
| `git diff --check` | No whitespace errors | 0 |

Raw evidence: [test results](evidence/slice-2-tests.json), [commands and output](evidence/slice-2-commands.json). Dispatcher coverage includes 12 functional/CLI cases, 16 chaos cases, nine bounds/order/permission cases and three inherited-timeout cases. Remaining cases cover pinned PgQue, migrations, configuration and scheduler behavior. Windows CLI shutdown raises its registered SIGTERM event through IPC; native POSIX signal delivery is not claimed.

| Payload | Events | Outcome | Allocation / receive / staging (ms) | Total (ms) | Validations | RSS before / sampled peak (bytes) |
|---|---:|---|---|---:|---:|---|
| small-1000, 320 B | 1000 | committed | 4 / 13 / 5157 | 5201 | 1000 | 117137408 / 141926400 |
| default-small, 320 B | 500 | committed | 4 / 7 / 2346 | 2378 | 500 | 142860288 / 151875584 |
| default-4k, 4096 B | 500 | committed | 3 / 18 / 2803 | 2845 | 500 | 150577152 / 158744576 |
| compressible, 65536 B | 1000 | server_verified_transaction_timeout_atomic_rollback_25P04 | 3 / 244 / 9749 | 10012 | 71 | 152838144 / 252674048 |
| incompressible, 65536 B | 1000 | server_verified_transaction_timeout_atomic_rollback_25P04 | 5 / 425 / 9561 | 10022 | 67 | 92086272 / 228016128 |

The 500-event default tests require a committed handoff in less than 6,000ms, leaving at least 40% of the 10s timer on this test host. This is an environment-specific headroom gate, not a universal capacity guarantee. The explicit 1,000-event ceiling is characterized separately: only complete commit or server-verified transaction timeout with unchanged cursor and zero durable jobs/receipts is acceptable. This change follows the user's approval of Claude inspection3's lower-default proposal; the timeout was not increased.

Sampled transaction-ID locks inside read-only validation savepoints were one, with a deliberately writing savepoint holding two as a positive control. The default cases sample through event500; a successful1000 case additionally samples1000. PostgreSQL17's `subtransaction` SLRU counters and deltas are in the raw evidence. Sampling is not exhaustive SLRU proof, and a10ms RSS sampler does not establish an exact peak-memory bound.

### Executed timeout regression

Before the fix, the new test with an inherited60s session timer committed after12,052ms despite the intended10s dispatch ceiling (RED: one failed, two passed). The production repair conditionally disables/rearms only disabled or longer-than10s timers; existing shorter deadlines are left running. The full regression suite observed:

| Inherited timer | Injected delay | Failure elapsed | Result |
|---|---|---:|---|
| 60000ms | 0s before guard + 12s after staging | 10012ms | 25P04; rollback asserted, fresh retry committed |
| 500ms | 0.3s before guard + 0.3s after staging | 506ms | 25P04; rollback asserted, fresh retry committed |

These tests assert zero jobs/receipts and an unchanged cursor before retry, then one job/receipt after retry on a new backend. The logged final counts are after recovery. A third test proves successful dispatch reuses the same backend and restores its original60s session setting. The shorter500ms test spends300ms before the guard and300ms after staging; restarting that shorter timer would incorrectly allow a commit. Statement and idle timers are isolated so25P04 identifies transaction timeout. The earlier scaled probe remains historical evidence, not a substitute for this full10s regression.

Other executed cases cover source replay, conflicting identities, malformed input, exact large JSON numbers, timestamp precision/session formatting, competing dispatchers, rollback around acknowledgment, lost COMMIT replies, permissions and safe logs. The new configuration assertion first failed with1000 instead of500, then passed; an existing1000-bound source is tested to reject500 without rewriting its binding and still dispatch under explicit1000.

Environment: Windows host, Node24.21.0, pnpm9.15.9, Docker29.7.2 Linux containers, PostgreSQL17.11 pinned image and PgQuev0.2.2 commit `dff3a906276068ad2433312bbc7c95a577deff53`. Host Ryzen AI9 HX370 (12 cores/24 logical); Docker reports24 CPUs and8,323,264,512 bytes memory. Each batch case uses one dispatcher connection,16 configured shards, no handlers and no warmup. No sustained-throughput, worker-scaling, storage-saving or competing-queue speedup claim is established.

## G. Failure audit and operating limits

| Failure | Expected durable outcome / recovery |
|---|---|
| Before staging, partial staging, before ack, after ack before commit | Entire transaction rolls back; same cursor window remains recoverable |
| Backend terminated / connection lost before commit | No partial durable handoff; fresh connection retries |
| COMMIT succeeds but reply is lost | Outcome initially unknown; independent receipt/cursor reconciliation and restart find existing committed work |
| Same source ID redelivered with identical type/text | No second receipt or job |
| Same source ID has changed content | Stop immediately; retain old receipt and unacknowledged conflict |
| Same logical ID/key and identical full jsonb | New duplicate receipt points to original job |
| Logical ID/key reused with different envelope | Durable quarantine; no second job |
| Invalid schema/JSON/jsonb representation | Durable raw quarantine; valid events in same batch still stage |
| Two dispatchers race | One transaction holds gate; other returns busy |
| Consumer/queue recreated | Binding mismatch; no silent adoption or cursor recreation |
| Captured window repeatedly fails, including backend/resource/timeout failures | Stop after three failures of that same window, irrespective of changing batch IDs/SQLSTATE; busy and pre-window outages preserve the count |
| Pre-window connection availability failure | Capped 1–30s backoff; process drains on shutdown |
| Receive exceeds configured whole-batch limit | Immediate visible halt without acknowledgment |

Boundaries: one durable primary; no disk-loss, replica-failover or production proof. No arbitrary external side effects occur. Lease/fencing and worker recovery invariants await later slices. The in-memory retry budget does not survive process restart; do not configure blind automatic restart after poison halts.

### Resource and recovery runbook

New sources default to500 events with ticker count trigger250;1000 remains an explicit maximum, not a capacity promise. The prior1000x320B run used94.14% of the10s ceiling. The default was lowered after user approval to provide more measured headroom. An existing source provisioned at1000 must retain explicit `MAX_BATCH_EVENTS=1000`; upgrading does not rewrite its initial limit, cursor, or existing windows. Fresh-source smoke instructions explicitly select500.

Dispatch now arms a10s transaction timer at its guard, after initial isolation/format setup. PostgreSQL does not shorten an active timer on assignment, so disabled or longer timers are reset to0 and rearmed at10s. An already-active nonzero timer of10s or less is left untouched, including its elapsed time. These settings are transaction-local and restore on commit/rollback. The guard is not a promise of exactly10s from BEGIN; initial setup retains the connection's statement/idle bounds. Real inherited60s/500ms regressions and same-connection restoration are covered above.


The configured validation ceilings are 1,000 events and 64KiB per raw payload. Their combination is not a demonstrated operating capacity: the measured maximum workload did not commit, and a safe sustained operating envelope is unmeasured. That combination is 62.5MiB raw input before driver, JavaScript and database overhead. Trusted direct PgQue producers must enforce payload bounds: receive materializes rows before this application can quarantine oversized text. The 10-second transaction timeout is a safety ceiling, not a throughput promise. Statement/lock timeouts also apply. Polling is sequential and uses a bounded pool.

Provisioning sets ticker_max_count to half the configured batch limit (minimum 1, maximum 500). This triggers ticking; it does not cap a snapshot window. Multiple producers or a ticker outage can exceed the receive ceiling.

For overflow: stop/reduce producers, restore the coordinated ticker, inspect retained batch/window and database resources. A configured limit below 1,000 may be explicitly raised up to 1,000; it cannot fall below the provisioning limit. Future ticker changes cannot split an existing oversized batch. A window above 1,000 has no implemented recovery path in this slice: preserve it and request a separately reviewed higher-budget or streaming protocol. Never manually ack, drop the queue, reposition the cursor or delete receipts to force progress.

For transaction/statement timeout or resource exhaustion within the event-count ceiling: stop the halted dispatcher, preserve its window and inspect PostgreSQL errors, lock waits, disk and temporary-file usage. Do not blindly restart three-failure poison windows. Raising MAX_BATCH_EVENTS does not fix a time or memory budget, and changing future ticks cannot shrink the existing window. Remove an independently diagnosed transient cause, or require a separately reviewed resource-budget/streaming change before retrying. There is no automatic recovery for a persistently over-budget window. A 500-event, 4KiB synthetic batch committed in the recorded test; that observation does not guarantee capacity for every payload or deployment.

The first stress payload repeated `x` and was highly compressible; the follow-up includes random-byte base64 text and measures receive separately from staging. Neither test establishes worst-case memory/storage behavior. The revised accepted-event path transfers raw payload parameters three times and uses five SQL calls. Repeated conversion and transfer still have a cost; no comparative speedup is claimed. The combined writes occur after the read-only savepoint is released.

Do not change source identity, shard count or cursor position administratively while dispatch runs. Numeric/OID reuse and an administrator deliberately restoring matching metadata are outside this identity check's threat model. For a missing/recreated source, preserve old data and reconcile it explicitly; a new generation only provisions a newly created queue. Upstream administrative cursor repositioning can retain the same IDs and is forbidden.

A `SOURCE_BINDING_MISMATCH` can also mean the configured batch limit is below the stored provisioning limit. Check that setting first: an existing 1000-bound source requires explicit `MAX_BATCH_EVENTS=1000`. This diagnostic remains shared with identity mismatches; clearer error classification is a low-priority follow-up. Do not reprovision or change a cursor merely to clear it.

### Restricted runtime grant recipe

Apply reviewed role setup as an administrator to a dedicated deployment; migrations do not create cluster-global logins. The integration test creates a disposable role and verifies the data-access grants with PostgreSQL's default PUBLIC language privileges. The timer guard also requires USAGE on LANGUAGE plpgsql; the explicit grant below documents hardened deployments, but a PUBLIC-revocation variant was not executed. Local CLI credentials remain synthetic administrator credentials.

```sql
CREATE ROLE pghelm_dispatch_runtime NOLOGIN;
GRANT pgque_reader TO pghelm_dispatch_runtime;
-- Required by the timer guard if PUBLIC language privileges were revoked.
GRANT USAGE ON LANGUAGE plpgsql TO pghelm_dispatch_runtime;
GRANT USAGE ON SCHEMA pghelm TO pghelm_dispatch_runtime;
GRANT SELECT ON pghelm.engine, pghelm.source TO pghelm_dispatch_runtime;
GRANT SELECT, INSERT ON pghelm.job, pghelm.ingress_event TO pghelm_dispatch_runtime;
GRANT USAGE ON SEQUENCE pghelm.ingest_seq TO pghelm_dispatch_runtime;
-- Illustrative cap only: NOT validated against maximum receive tuplestores.
ALTER ROLE pghelm_dispatch_runtime SET temp_file_limit = '64MB';
```

Assign the role to a separately provisioned login. PostgreSQL role defaults are applied at login; `SET ROLE` alone does not apply role GUC defaults. Configure temp_file_limit for the actual login or connection policy after measuring workload-specific usage. The 64MB example is untested for maximum windows; the fault suite proves a real forced-sort resource failure rolls back and halts, not that this cap accommodates receive's nested tuplestores. PgQue reader privileges are broad and this is not tenant isolation. All ingestion principals are trusted to use the advisory protocol; these grants do not prevent a malicious principal bypassing it. Provisioning/migrations and producer/ticker roles need their own privileges.

## H. What to understand

**Atomicity:** if job inserts finish and ack runs, but the connection dies before COMMIT, neither becomes durable. If COMMIT succeeds and its network reply vanishes, both may already be durable. A client error alone cannot decide which happened; source uniqueness plus receipt/cursor reconciliation resolves it.

**Visibility versus sequence:** producer A can allocate event 10 and stay uncommitted while B commits event 11. PgQue's snapshots can expose 11 first and 10 later. We sort only inside a received batch and assign local ingestion order behind the gate; we never skip 10 by treating event IDs as a commit-order cursor. Strict producer FIFO is not claimed.

**Savepoints:** malformed input can abort a PostgreSQL transaction unless isolated. Our per-event savepoint contains only read-only jsonb/timestamp conversion and lookups, then releases before inserting. Transaction-local ISO DateStyle and UTC make PostgreSQL timestamp text unambiguous, preserving microseconds without a JavaScript Date conversion; the INSERT uses that normalized value. Demonstrated input-conversion SQLSTATEs 22P02, 22P05, 22003 and 22007 quarantine; timeouts and resource failures roll back the whole batch. This avoids accumulating write subtransactions per event.

## I. Verify locally

Use the exact PowerShell steps in [slice-2-smoke.md](slice-2-smoke.md). Automated tests use separate disposable databases; they do not consume the named development queue. Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` from a frozen installed checkout. A successful manual run yields three accepted receipts and three matching inbox jobs; repeating dispatch keeps counts unchanged. These are staged jobs, not completed executions.

## J. Status

- **Complete and tested:** Slice2 implementation and the user-approved default/timeout repairs;91/91 automated tests at9dffd5b, all gates passed.
- **Review:** Claude inspection 4 APPROVED the focused repair at frozen snapshot `fc4aa74` (base `5dc9f86`), with three low-priority findings. Independent Codex Standards and Spec reviews found no material violations at `9dffd5b`. These are static reviews; the host executed the 91-test proof. Full responses, coverage and limitations are in [review-log.md](review-log.md). Subsequent changes only record the review and clarify operating instructions; no production code or tests changed after inspection.
- **Smoke:** after the user said "Next", the host rebuilt and ran the CLI/native-PgQue smoke on reviewed code `9dffd5b` in the clean verification worktree, using disposable PostgreSQL 17.11. Build and runner exited 0. The 500-event source binding, three accepted jobs, restart without duplicates, malformed-input quarantine, and separate native receive/ack/restart checks passed. [Raw evidence](evidence/slice-2-smoke-final.json) and [command output](evidence/slice-2-smoke-final-commands.json). Main `f874ddb` has identical source, migrations and committed dependencies. This is an automated CLI smoke, not a manually executed Compose walkthrough or performance benchmark.
- **Deferred:** Slice3 workers/leases/fencing, handler execution, retries, watchdogs, dashboards and comparative benchmarks. Large or persistently over-budget windows can still halt safely and require operator action; automatic recovery for them is not implemented.

## K. Next proposal

After review and explicit approval, Slice 3 adds shard lease acquisition/renewal, database-controlled epochs and transactionally fenced completion acceptance. Expected changes: one SQL migration for shard/ownership and minimal completion state, a small leasing module, CLI role wiring and real multi-connection race tests. A paused owner at epoch N must fail after another worker acquires N+1. That is a separate correctness boundary; no Slice 3 implementation begins here.

**STOP — Awaiting approval for the next slice.**
