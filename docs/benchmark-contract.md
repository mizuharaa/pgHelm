# Benchmark contract and shortest path to an execution comparison

Status: proposed measurement contract, not a performance result. Requested after Slice2 to test the hypothesis that pgHelm can outperform a mutable PostgreSQL queue. No target speedup is presumed. Slice2 code snapshot:67b8297; Slice2 verification/report snapshot:107bb87. Production behavior is unchanged by this document.

## What is testable now

The Slice2 endpoint is a committed inbox job and its source receipt. It does not run a handler or record completion. A smoke test can verify producer -> ticker -> inbox, repeat dispatch without duplicates, and quarantine invalid input. Native PgQue can separately prove publish -> receive -> ack -> empty restart. Native receive/ack performs less application work, so their elapsed-time ratio is not an engine speedup.

The recorded1000x320B and500x4096B cases are instrumented single batches. Do not extrapolate their rates into sustained capacity or compare them to unrelated published library benchmarks. A successful smoke test proves the named path, not performance or arbitrary deployment compatibility.

## Minimum build needed

1. Slice3: exclusive shard leases and database epochs; two-connection takeover tests reject a resumed stale worker's completion. Keep one authorized job per shard. Expected files: a versioned SQL migration, a small lease module, CLI wiring and integration race tests.
2. Slice4: deterministic handler, durable attempt/completion, bounded retries and shutdown. End-to-end smoke must reconcile every published job to exactly one accepted terminal record while allowing repeated attempts. This is the earliest stage for a normal-operation execution comparison.
3. Slice5: simultaneous watchdogs and crash recovery. Only after this can the comparison include automated recovery claims. The30-minute held-xmin and full storage study remains Slice7.

The fastest useful demo needs these core paths, not dashboards, additional brokers or new languages. Each slice retains its approval and correctness gate.

## Baselines and equal work

| System | Minimum measured endpoint | How to label it |
|---|---|---|
| pgHelm | Producer commit -> durable dispatch -> handler -> accepted durable completion | Full engine, once implemented |
| Indexed mutable PostgreSQL queue | Producer commit -> atomic claim using FOR UPDATE SKIP LOCKED and UPDATE -> same handler -> durable completion | Our measured SQL baseline, not a claim about pg-boss/Graphile Worker or untested libraries |
| Native pinned PgQue | Producer commit -> tick visibility -> receive -> same handler -> application completion record and ack | Native consumer path; report its distinct coordination guarantees |

For comparable success-path throughput, retain the same payload, completion record, uniqueness/idempotency checks, handler work and terminal-history policy. Prepopulate equal backlog for closed-loop capacity tests. Measure producer-arrival workloads separately. Do not give one path a network call, stronger completion persistence, or retention work that the other omits and present the difference as a general speedup. Describe remaining semantic differences explicitly.

Use PgQue normal consumers. Independent consumer cursors each see the stream; adding cursors is fan-out, not automatically a fair work-sharing baseline. Do not enable experimental cooperative consumption just to produce a higher number. Baseline claims name the exact implemented SQL and revision.

## Initial reproducible run

- Same pinned PostgreSQL image/configuration and Node runtime, same machine/connection location; fsync, synchronous_commit and full_page_writes on, autovacuum on. Record actual CPU/memory/database settings and repository revisions.
- Start with one process, one connection per active role and320-byte envelopes; repeat with4KiB envelopes. Record all extra dispatcher/ticker connections. Use identical deterministic handler work and fixed shard configuration; report idle and handler CPU costs separately.
- Verify small smoke and count reconciliation before timing. Use fresh equivalent datasets per trial, with30s warmup then120s measurement and at least five trials. Alternate system order. Do not run competing load tests concurrently. These durations are proposed, not executed.
- Record offered, committed, attempted, completed, failed, timed-out and duplicate counts, all dropped work, batch sizes, polling/ticker settings and residual backlog. Count throughput as accepted durable completions divided by measured elapsed time. Drain and reconcile after measurement; report that drain separately.
- Timestamp producer commit, dispatch, handler start/end and accepted completion separately. Report p50/p95/p99 enqueue-to-completion and each stage. Ticker delay is part of end-to-end latency. Do not subtract slow stages from one system only.
- Then scale1/2/4/8 workers with fixed64 logical shards and identical total connection budgets where practical. Record where role overhead makes budgets differ. Capacity claims require stable backlog/error/latency behavior, not only a brief drain of an in-memory buffer.
- Save raw per-trial JSON/CSV, exact commands, seed, errors, schema/configuration and environment beside the generated report. Report storage for PgQue, inbox, history, indexes and coordination separately; also WAL bytes and dead-tuple estimates. Do not infer storage savings from append-only terminology.

## What would support “2x faster”

For a specified workload, define throughput ratio as pgHelm accepted completions/sec divided by the baseline accepted completions/sec. A2x throughput statement needs observed repeated-run evidence of that magnitude, with uncertainty/range, latency and error tradeoffs disclosed. A latency claim is separate: baseline latency divided by pgHelm latency at equal offered load. Neither is a blanket claim about all PostgreSQL queues.

Do not tune only pgHelm, disable baseline indexes, compare different durability settings, select the best trial from each, or substitute guessed/simulated values for executed results. If pgHelm is slower, report it and identify where time is spent. Fault recovery, diagnosability and storage under held xmin can still be useful outcomes, but each needs its own measurement.
