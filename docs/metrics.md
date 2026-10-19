# Slice 6 measurement contract

Metrics are observations, never lease authority. PostgreSQL constraints and locked transitions still decide who may complete work. Synthetic smoke and correctness tests are not throughput benchmarks.

## Process endpoints

Set `METRICS_PORT` separately for each role and run the existing CLI. GET/HEAD `/metrics` binds to `127.0.0.1`; no endpoint is opened by default. Dispatcher9464, worker9465, watchdog9466, ticker9467 and monitor9468 match the optional dashboard configuration. Extra process replicas require explicit additional scrape targets/ports. The server caps connections at16, header size8192 bytes and idle/request timeouts; no database query runs on scrape.

`pghelm_events_total{role,event}` counts observations in this process since startup. `completed` increments after an accepted completion or exact durable reconciliation; a crash after COMMIT can still prevent that observation. `dispatch_committed`, `jobs_dispatched`, `quarantined`, `retry_scheduled`, `terminal_failed`, `renewal_failed`, `stale_completion_rejected`, `lease_acquired`, `lease_takeover`, `watchdog_recovered`, `watchdog_abandoned` and `watchdog_observation_failed` have finite names. `tick_succeeded`/`tick_failed` count ticker calls, not other maintenance tasks. `trace_export_failed` counts reported export failures; queue overflow can drop traces without an exporter failure callback.

`pghelm_runtime{metric="active_jobs"}` counts handlers invoked but not settled, including cooperative cancellation drain. A permanently unresolved handler remains active in that process. `concurrency_limit` is the configured group bound. `pghelm_pool_connections{state="total|idle|waiting|limit"}` reads native `pg` pool values. Pool slots and handler slots are different resources: jobs do not hold a connection while running application code.

`pghelm_duration_seconds{stage="dispatch_transaction"}` covers entry to dispatchOnce through transaction settlement, including connection wait and failed/busy/idle calls. `{stage="handler"}` covers actual invocation to settlement using the monotonic process clock. Unsettled handlers have no finished duration sample. Neither series is an external-effect or end-to-end completion guarantee.

## Database monitor

As the synthetic local administrator, apply `infra/monitor-role.sql`, create a separate login, and grant only `pghelm_monitor`. Configure `MONITOR_DATABASE_URL`, `METRICS_PORT=9468` and run `node --env-file-if-exists=.env dist/cli.js monitor`. The CLI refuses the admin/worker role and always creates a pool of1. Default `MONITOR_POLL_MS=10000`, allowed1000–60000; each iteration waits after the preceding collection finishes.

Each sample uses a short read-only REPEATABLE READ transaction. Durable rows share a snapshot; physical relation sizes and PostgreSQL statistics can change or lag independently. Statements are capped at5s, locks at1s, transaction at10s (a stricter configured deadline is preserved). The HTTP response uses cached text. After collection fails, engine metrics are omitted until a new complete sample succeeds; `pghelm_monitor_collection_success=0`, failure count and last-success time explain the gap. Snapshot age starts at collection entry, conservatively including pool/query time. A busy monitor cannot stall shard ownership or completion.

| Family | Meaning / scope |
|---|---|
| pending_jobs / oldest_pending_age_seconds | All nonterminal durable jobs / database sample time minus earliest staged_at; includes running and retryable work |
| active_leases | Owners whose expiry is after database sample time |
| terminal_jobs{outcome} | Retained durable successes/failures; authoritative retained totals |
| attempt_outcomes{outcome}, retry_attempts | Retained resolutions and starts with attempt_no greater than1; a start is not proof of a handler invocation |
| lease_transitions{transition} | Retained acquired/taken_over/released/expired coordination history |
| quarantined_events | Retained invalid/unsupported ingress receipts |
| database_heap_bytes/index_bytes/dead_tuples | Separate PgQue, inbox, history and coordination storage; dead tuples are estimates |
| database_xid_age/multixact_age and MultiXact SLRU | Freeze pressure and cluster SLRU activity; not proof of held xmin |
| database_wal_bytes | Cluster-wide WAL statistics; resettable and includes unrelated database work |
| database_connections/lock_waits | Current database activity counts, not a queue-specific causal attribution |
| pgque_* | Provisioned source count, paused/missing ticker/consumer health and maximum source lag; no queue-name labels |

All names above have prefix `pghelm_`. The collector source is the exact naming reference. Histories currently have no cleanup: durable gauges and cumulative histograms reset/decrease if future retention removes records. Use process rates for short operational trends and durable reconciliation for correctness; a chart alone is not a benchmark.

## Durable latency histograms

| Histogram | Start | End |
|---|---|---|
| pghelm_enqueue_to_dispatch_seconds | PgQue database event insertion timestamp | Inbox staged_at |
| pghelm_dispatch_to_start_seconds | Inbox staged_at | First durable attempt started_at |
| pghelm_enqueue_to_start_seconds | PgQue database event insertion timestamp | First durable attempt started_at |

Only accepted ingestion receipts contribute, not duplicate source deliveries. Jobs with no first attempt do not enter start histograms. Timestamps come from committed records, but are recorded before their transactions commit: **none is producer commit latency**. Invalid/negative clock intervals are omitted and counted explicitly. Fixed buckets run1ms–60s plus infinity; histograms show distributions, not fabricated percentiles from a single job. The collector scans all retained history with SQL aggregation; repeated scrape cannot double count a job.

This O(N) history scan is a deliberate first-version ceiling. At scale it can hit the query deadline, leaving missing metrics with failed health. A later measured optimization may add reconciled summaries; sequence IDs alone cannot form a correct incremental cursor because allocation order differs from commit order. No metric summary tables or write amplification were added now.

## Traces and job investigation

Set `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://127.0.0.1:4318/v1/traces` to enable local OTLP HTTP export. Default root sampling is10%; use `OTEL_TRACES_SAMPLE_RATIO=1` only for a small investigation. SDK queue512, batch64, export timeout1s, shutdown budget1.5s. Export is best effort and may drop spans; it never acknowledges or rolls back work. Metrics remain useful without a trace backend. Trace attributes contain job/attempt/shard IDs and safe states, never payloads, SQL or exception details.

The demo producer stores an optional W3C `traceparent` in its existing version1 envelope. Dispatcher staging and worker attempts use that parent; handler/completion spans are children of the attempt. Dispatch and attempt spans are siblings in a shared trace, not an invented causal parent chain. For legacy or invalid parents, separate local roots are correlated by job ID. No schema change or envelope rewrite occurs. `Attempt trace` structured logs include job ID, attempt ID and trace ID; job IDs are never Prometheus labels.

To diagnose a slow job: check collection health and oldest pending age, inspect its shard/lease and durable attempt state, find its job ID in logs, then open the trace. Long dispatch-to-start with no active handler points to backlog/ownership/head blocking; a long handler span with a valid lease points to application work. Check pool waiting, database locks and ticker lag before attributing the bottleneck. An accepted completion and a successful external effect remain different facts.

## Concurrency and permission limits

`WORKER_CONCURRENCY=2` with `worker 0,1` starts at most two handlers, one per listed shard, sharing the bounded pool. Duplicate/empty/excess selections fail before work starts. It is explicit assignment, not autoscaling: unassigned shards wait. A fatal member failure cancels sibling loops and waits for their bounded cleanup. Handlers must cooperate with cancellation; the engine cannot forcibly stop arbitrary JavaScript or fence external services.

The monitor cannot read pgHelm payloads or call engine transitions. `pg_read_all_stats` exposes SQL text to its trusted local role; pinned PgQue PUBLIC source/retry reads remain inherited. This is not production tenant isolation. Endpoints and dashboard stack are local synthetic tooling; no remote or production database access is enabled.

## Independent review follow-ups

Claude approved the Slice 6 snapshot with three nonblocking findings. These remain explicit limits, not demonstrated performance results:

- S6C1-01: exact-envelope deduplication includes optional `traceparent`. Producers retrying the same logical job must replay the original envelope, including `createdAt` and `traceparent`. Changing only trace context creates a `logical_identity_conflict` quarantine; it does not create a second logical job or lose the accepted job. Excluding transport metadata needs a focused duplicate-ingestion regression before changing this contract.
- S6C1-02: the latency histogram query rescans its durations relation per bucket and metric (42 scans by static review). The observed cost and safe retained-history size are not measured. Timeouts expose unhealthy collection and missing metrics. Measure this overhead and evaluate single-pass aggregation in Slice 7 before claiming large-scale monitoring capacity; no 40x performance inference is established.
- S6C1-03: validation bounds worker slots and pool size independently, without a measured safe ratio. Many shard loops on a small pool can delay renewals and cause group shutdown. The exercised group was two shards on two connections; larger ratios are unverified. Start with that tested configuration and use separate bounded processes for experiments, then measure renewal latency and pool wait under load. A connection per shard is not a general safety guarantee.
