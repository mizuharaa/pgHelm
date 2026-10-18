# Slice 2 — Transactional dispatcher

## A. What we built

PgQue batches now transfer into a durable execution inbox in one PostgreSQL transaction. Every event receives a durable receipt: accepted job, exact logical duplicate, or quarantine with its original source text. Acknowledgment occurs only after complete receipt coverage. The CLI provisions a distinct source, publishes synthetic jobs, ticks, dispatches once or runs a bounded polling loop. This slice does not execute jobs.

## B. Why this design

One package and the existing pg/Zod/Pino dependencies are sufficient. A transaction-scoped advisory gate serializes logical dispatchers before the next SQL statement; a busy process skips instead of concurrently operating PgQue's normal consumer. Source identity includes a generation UUID, upstream queue/subscription/consumer IDs and queue relation OID, so ordinary deletion/recreation cannot silently move the cursor. Checking private upstream metadata is read-only and tied to the pinned PgQue commit; no private upstream writes were added.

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
- `tests/integration/migrations.test.ts`, `tests/unit/dispatcher.test.ts`: transaction and classification/configuration regressions.
- `AGENTS.md`, `README.md`, `docs/slice-2-plan.md`, `docs/slice-2-smoke.md`, this report and `docs/review-log.md`: scope, workflow, operating instructions and review evidence.

No dependency added by this slice. Unrelated pre-existing package.json/pnpm-lock.yaml edits adding typecheck were preserved and excluded from implementation commits; final proof uses a clean candidate worktree with the committed manifest.

## F. Executed verification

Final proof after inspection repairs ran on candidate `2e9aa0e` in `C:\Users\Khang\pw\pghelm-slice2-verify`, with the committed dependency manifest and frozen lockfile. All 83 tests across nine files passed: 68 integration tests and 15 unit tests, zero skipped. Vitest reported 111.62s; this is test duration, not a throughput benchmark.

| Command | Observed result | Exit | Establishes |
|---|---|---|---|
| `pnpm install --frozen-lockfile` | Lockfile current; install succeeded, 1.297s | 0 | Committed dependency set installs |
| `pnpm typecheck` | No diagnostics | 0 | Strict TypeScript checks |
| `pnpm lint` | No diagnostics | 0 | Configured lint checks |
| `pnpm build` | Runtime/CLI emitted | 0 | Build succeeds |
| `pnpm run test --reporter=verbose --reporter=json --outputFile.json=test-results/slice-2.json` | 83/83 passed; 9 files; 111.62s Vitest / 113.241s command | 0 | Assertion coverage below |
| `git diff --check` | No errors | 0 | Diff whitespace hygiene |

Committed raw results: [test results](evidence/slice-2-tests.json), [commands and output](evidence/slice-2-commands.json). Dispatcher coverage is 11 functional/CLI cases, 16 chaos cases and six bounds/order/permission cases. Other integration cases exercise the actual pinned PgQue, migrations, roles and scheduler; the total is not 83 distributed-worker tests. Windows CLI shutdown testing raises the registered SIGTERM event through IPC; it does not claim native POSIX signal delivery on Windows.

Both maximum tests sent 1,000 exact 65,536-byte envelopes and received all 1,000. Both reached backend-PID-matched server transaction timeout (`25P04`); each cursor was unchanged and zero jobs/receipts committed. Both sampled one transaction-ID lock inside validations 1, 16 and 32; the write-savepoint positive control held two. This is sampled lock evidence, not exhaustive Subtrans proof. The 10ms RSS sampler is not an exact peak-memory bound. **Neither maximum workload committed locally.**

| Payload | Allocation / receive / staging until failure | Total | Validations reached | RSS before / sampled peak (bytes) |
|---|---|---|---|---|
| Highly compressible repeated text | 7 / 285 / 9,707 ms | 10,023 ms | 39 | 122,077,184 / 244,174,848 |
| Random-byte base64 text | 7 / 434 / 9,551 ms | 10,033 ms | 37 | 101,244,928 / 236,343,296 |

These observations locate most measured time in staging for this workload. They do not isolate the cause within serialization, repeated transfer/conversion, SQL or storage. No optimization gain or safe sustained capacity is inferred.

Environment: Windows host, Node 24.21.0, pnpm 9.15.9, Docker 29.7.2 Linux containers, pinned PostgreSQL 17.11 image and PgQue v0.2.2 commit `dff3a906276068ad2433312bbc7c95a577deff53`. Host CPU AMD Ryzen AI 9 HX 370 (12 cores / 24 logical); Docker reports 24 CPUs and 8,323,264,512 bytes memory. Stress case: one dispatcher connection, 16 configured shards, no handlers, no warmup, one maximum batch, 10s transaction ceiling. These are resource characterization and rollback assertions, not worker-scaling benchmarks.

Focused development runs reproduced and repaired year-zero timestamp poisoning, misclassified binding connection loss, and ticker startup requiring the unrelated smoke consumer. Transaction regressions reproduced swallowed SQL errors returning a ROLLBACK command tag, asynchronous backend timeout masked by a subsequent query error, and original query failure masked by a later disconnect during rollback. The latter was found by the stress test, reproduced with real SQL plus controlled late-error delivery, then fixed by capturing the original error before rollback. Source inspection and independent review are separate from executable test evidence.

Claude inspection additionally found that a Zod-valid timestamp with 150 fractional-second digits causes PostgreSQL `22007`. The mixed-batch regression failed first, then passed after moving timestamp conversion inside the validation savepoint. Valid microseconds remain exact in the accepted job. A failing CLI diagnostic assertion was repaired with a fixed-message allowlist; an actual authentication error proves SQLSTATE `28P01` is logged while a synthetic secret-marker username is absent. All gates above were rerun after these repairs.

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

The configured validation ceilings are 1,000 events and 64KiB per raw payload. Their combination is not a demonstrated operating capacity: the measured maximum workload did not commit, and a safe sustained operating envelope is unmeasured. That combination is 62.5MiB raw input before driver, JavaScript and database overhead. Trusted direct PgQue producers must enforce payload bounds: receive materializes rows before this application can quarantine oversized text. The 10-second transaction timeout is a safety ceiling, not a throughput promise. Statement/lock timeouts also apply. Polling is sequential and uses a bounded pool.

Provisioning sets ticker_max_count to half the configured batch limit (minimum 1, maximum 500). This triggers ticking; it does not cap a snapshot window. Multiple producers or a ticker outage can exceed the receive ceiling.

For overflow: stop/reduce producers, restore the coordinated ticker, inspect retained batch/window and database resources. A configured limit below 1,000 may be explicitly raised up to 1,000; it cannot fall below the provisioning limit. Future ticker changes cannot split an existing oversized batch. A window above 1,000 has no implemented recovery path in this slice: preserve it and request a separately reviewed higher-budget or streaming protocol. Never manually ack, drop the queue, reposition the cursor or delete receipts to force progress.

For transaction/statement timeout or resource exhaustion within the event-count ceiling: stop the halted dispatcher, preserve its window and inspect PostgreSQL errors, lock waits, disk and temporary-file usage. Do not blindly restart three-failure poison windows. Raising MAX_BATCH_EVENTS does not fix a time or memory budget, and changing future ticks cannot shrink the existing window. Remove an independently diagnosed transient cause, or require a separately reviewed resource-budget/streaming change before retrying. There is no automatic recovery for a persistently over-budget window. The default ticker threshold of 500 is not a measured safe batch capacity.

The first stress payload repeated `x` and was highly compressible; the follow-up includes random-byte base64 text and measures receive separately from staging. Neither test establishes worst-case memory/storage behavior. Current SQL sends raw payload parameters back to PostgreSQL up to five times per event and performs repeated jsonb conversions. This overhead remains; optimization is deferred until measured and reviewed, without changing the atomic handoff protocol.

Do not change source identity, shard count or cursor position administratively while dispatch runs. Numeric/OID reuse and an administrator deliberately restoring matching metadata are outside this identity check's threat model. For a missing/recreated source, preserve old data and reconcile it explicitly; a new generation only provisions a newly created queue. Upstream administrative cursor repositioning can retain the same IDs and is forbidden.

### Restricted runtime grant recipe

Apply reviewed role setup as an administrator to a dedicated deployment; migrations do not create cluster-global logins. The integration test creates a disposable role and proves these permissions. Local CLI credentials remain synthetic administrator credentials.

```sql
CREATE ROLE pghelm_dispatch_runtime NOLOGIN;
GRANT pgque_reader TO pghelm_dispatch_runtime;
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

**Savepoints:** malformed input can abort a PostgreSQL transaction unless isolated. Our per-event savepoint contains only read-only jsonb/timestamp conversion and lookups, then releases before inserting. PostgreSQL returns its validated timestamp as text, preserving microseconds without a JavaScript Date conversion; the INSERT uses that normalized value. Demonstrated input-conversion SQLSTATEs 22P02, 22P05, 22003 and 22007 quarantine; timeouts and resource failures roll back the whole batch. This avoids accumulating write subtransactions per event.

## I. Verify locally

Use the exact PowerShell steps in [slice-2-smoke.md](slice-2-smoke.md). Automated tests use separate disposable databases; they do not consume the named development queue. Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` from a frozen installed checkout. A successful manual run yields three accepted receipts and three matching inbox jobs; repeating dispatch keeps counts unchanged. These are staged jobs, not completed executions.

## J. Status

Implementation and local automated verification are complete: 83/83 tests and all gates passed in a clean candidate worktree. Codex Standards and Spec source reviews found no remaining material findings, including incremental reviews of the transaction-helper, timestamp and diagnostic repairs. Claude round 1 requested repairs; all three findings were accepted and addressed, and fresh round 2 inspection is pending. User manual smoke has not been run. Maximum-payload throughput is not demonstrated: both workloads safely timed out. Workers, leases, application retries, watchdogs, observability dashboards and throughput/storage benchmarks are deferred.

## K. Next proposal

After review and explicit approval, Slice 3 adds shard lease acquisition/renewal, database-controlled epochs and transactionally fenced completion acceptance. Expected changes: one SQL migration for shard/ownership and minimal completion state, a small leasing module, CLI role wiring and real multi-connection race tests. A paused owner at epoch N must fail after another worker acquires N+1. That is a separate correctness boundary; no Slice 3 implementation begins here.

**STOP — Awaiting approval for the next slice.**
