# Slice 6: observability and bounded concurrency

Approved by user "Continue next slice". Baseline8a45a9a. Codex builds with Ponytail/implement/TDD; independent Codex Standards/Spec and fresh Claude inspection before closeout. Three repair rounds/four inspections maximum. Preserve main's pre-existing package/lock changes. Isolated worktrees own disjoint files. Stop before Slice7.

## Scope and invariants

Make slow/stuck jobs diagnosable without letting telemetry authorize work or alter durable completion semantics. Preserve all ten architecture invariants, especially atomic dispatch, fencing, crash recovery, resource bounds and honest evidence. No throughput comparison or invented capacity target. Existing fixed polling is the baseline.

1. Repair optional watchdog observations: committed shard recovery advances the cursor even when its later read-only status query fails. Unknown observations are null/unavailable, never zero. Actual recovery transaction failures retain prior-cursor safe replay. Reproduce with a real PostgreSQL lock first.
2. A small Prometheus registry and native loopback HTTP endpoint for each process; finite role/event/stage labels, no IDs/payloads/SQL text in metrics. Pool usage, bounded handler concurrency, execution duration, successful dispatch/completion observations, renewal failures, rejected stale completions and recovery events are visible. Process counters are observed events since restart, not authoritative durable totals.
3. Explicit OpenTelemetry spans for producer, dispatch, attempts, handlers and completion. Optional W3C traceparent in the version1 envelope lets participating producers correlate separate process spans; legacy envelopes remain valid. IDs belong in span attributes and structured logs. No payload/secret/error-detail export. Bounded asynchronous local OTLP export and bounded shutdown; exporter failure cannot roll back work. An absent traceparent starts a local trace, not a fabricated parent.
4. A separately runnable monitor with read-only restricted credentials and a pool of one. Sample PostgreSQL/queue/durable execution data outside worker transactions; cache complete snapshots for HTTP scrapes. Bound query/lock/transaction time, no overlapping collection, and expose collection health/last-success time. Snapshot failure must not serve stale data as current or block worker progress. Serve cached metrics; a scrape never queries the database.
5. Native PostgreSQL statistics cover heap/index bytes by storage group, dead tuples, WAL (cluster scope/resettable), connections, lock waits, XID/MultiXact pressure, ticker and consumer lag. Durable history supplies pending/terminal/retry/quarantine counts and latency histograms. Read-only snapshot aggregation is O(retained history) with hard timeouts, an explicit v1 ceiling; no unsafe sequence-ID incremental cursor or new write-heavy metric tables.
6. The worker CLI accepts an explicit bounded list of shard IDs and WORKER_CONCURRENCY; reject duplicate/too-many IDs. At most one active handler per shard; bounded shared connection pool. One worker failure cancels sibling loops and drains all tasks. No unbounded task creation, autoscaling or networking service hop. Existing one-shard invocation remains compatible.
7. Local pinned Prometheus/Grafana/trace-backend Compose configuration, provisioned dashboard and runbook. Verify real scrapes, query results, trace export, dashboard provisioning and investigation of an intentionally slow job. Bind published ports to localhost; synthetic data only.

## Time definitions and limits

- enqueue_to_dispatch: PgQue source_created_at (database event insertion) to inbox staged_at; observed only from committed records. Neither timestamp is producer/dispatcher commit acknowledgement.
- dispatch_to_start: inbox staged_at to first durable attempt started_at.
- enqueue_to_start: source_created_at to first durable attempt started_at.
- handler duration: monotonic process clock around actual handler invocation/settlement, separate from durable completion latency and abandoned/unsettled execution.
- completion throughput: durable success count change over wall time, separately from process completion observations. No reliability or scaling claim from a test count.
- Lease validity uses database time; labels never affect ownership. Metrics do not replace reconciliation. Retention is unchanged and histories grow.
- Pinned PgQue PUBLIC source/retry reads remain an explicit inherited ACL exception. Monitor pg_read_all_stats also exposes SQL text to that trusted local role, even though exported metrics never include it.

## Files, seams and lane ownership

- Foundation agent: src/telemetry.ts, tests/unit/telemetry.test.ts. createTelemetry(role,options) returns registry/event/duration/gauge/pool/startSpan/traceparent/serve/close. Finite metric and span names; native HTTP and bounded OTel SDK.
- Database agent: src/database-metrics.ts, infra/monitor-role.sql, tests/integration/database-metrics.test.ts. collectDatabaseMetrics(pool) returns fixed-label Prometheus text; requireMonitorPrivileges verifies reads and forbidden mutation/execution. No new migration unless justified.
- Watchdog agent: src/watchdog.ts, tests/integration/watchdog-observation.test.ts. Repair reporting/progress only; host instruments after merge.
- Host: package.json/pnpm-lock.yaml; src/cli.ts/config.ts/envelope.ts/dispatcher.ts/execution.ts/ticker.ts and optional small monitor/process-group modules; integration tests; infra/observability Compose/config/dashboard; README/.env and docs/evidence/review/report. No concurrent edits to agent-owned paths.

Pinned dependencies: @prometheus-io/client0.16.1 and OpenTelemetry API1.9.1, SDK trace node/base/resources2.12.0, OTLP HTTP exporter0.223.0. The initial prom-client15.1.3 choice was deprecated; its official maintained successor supplies the same registry/counter/histogram interface and supports the pinned Node24 runtime. These supply standard exposition and tracing rather than custom protocols. Existing app dependencies are otherwise unchanged.

## Falsification and exit criteria

- Reporting query locked/timeout: later shard pages still recover, failed observation indicators unavailable, recovery transaction error retains existing behavior.
- Real endpoint returns parseable Prometheus histograms/counters; finite labels omit job IDs and secrets. HTTP scrape/OTLP outage cannot change accepted terminal outcomes or exceed pool/concurrency bounds.
- A real publish/tick/dispatch/worker/retry/failure/recovery scenario reconciles durable SQL counts with snapshots. Histogram counts/buckets/sums match fixture timestamps and do not grow on repeated scrape.
- Parent trace context is preserved across producer/dispatcher/worker spans; logs correlate a delayed job with attempt and trace identity. Invalid context remains safely handled; old envelopes accepted.
- Sustained synthetic backlog with controlled blocked handlers respects configured parallelism, one active job/shard and shared pool cap; cancellation and sibling failures drain.
- Exporter/monitor settings validate trust boundaries. SQL collector cannot mutate application tables, access pgHelm payload columns or execute worker transitions; missing/excess privileges fail closed.
- Run focused RED/GREEN checks, actual CLI/HTTP/exporter/Compose smoke, typecheck/lint/build and full real-PostgreSQL regression. Record commands/exits/environment. No mocked lock correctness; compare snapshots to actual SQL data.
- Independently review final snapshot; repair credible findings with a reproducer, retest and obtain fresh inspection. Deliver A-K report and stop before Slice7.

Primary references inspected: https://github.com/prometheus/client_js (maintained @prometheus-io/client package; installed0.16.1 types verified), https://opentelemetry.io/docs/languages/js/instrumentation/, https://www.postgresql.org/docs/17/monitoring-stats.html. Sampling and aggregation costs must be measured later, not assumed negligible.
