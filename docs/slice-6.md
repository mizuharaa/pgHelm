# Slice 6 — Observability and bounded concurrency

Full regression and final focused extensions passed. Codex Standards/Spec findings are repaired and re-reviewed. Claude independently APPROVED snapshot 42beea9 with three nonblocking findings, documented below. Subsequent closeout changes are documentation only.

## A. What we built

Dispatcher, worker, watchdog and ticker roles can expose finite-label Prometheus metrics and asynchronous OpenTelemetry spans. A separate read-only monitor reports durable backlog, attempts, terminal outcomes, database storage and PostgreSQL/PgQue health. The worker CLI accepts explicit shard groups with configured concurrency and one shared bounded pool. Optional watchdog reporting failures no longer prevent later shards from being recovered. A pinned local Prometheus/Grafana/Jaeger stack displays the observations, and an executed six-job smoke connected real PostgreSQL completions to metrics and traces.

## B. Why we designed it this way

Process counters are inexpensive operational observations but can miss a committed transaction when a process dies. Durable database totals provide a separate reconciliation view. Monitoring runs in a separate pool and never participates in a lease or completion decision; scraping cached text cannot add database queries to a busy worker. We reused native HTTP, existing explicit transaction helpers and PostgreSQL statistics; standard Prometheus/OTel libraries handle their protocols. Explicit shard lists and fixed polling establish a bounded baseline before any adaptive scheduling or autoscaling.

The maintained `@prometheus-io/client` replaced the deprecated `prom-client` package during dependency verification. The proposed architecture and SQL transitions were preserved. The exact history scan remains O(N) with hard timeouts; a faster summary algorithm needs later evidence and a separate correctness review.

## C. Architecture changes

```mermaid
flowchart LR
  P[Producer] --> Q[PgQue]
  Q --> D[Transactional dispatcher]
  D --> J[Durable inbox]
  J --> W[Bounded shard workers]
  W --> T[Attempts and terminals]
  WD[Watchdog] --> L[Database shard leases]
  W --> L
  M[Read-only monitor pool: 1] --> J
  M --> T
  M --> L
  D -. metrics .-> PR[Prometheus]
  W -. metrics .-> PR
  WD -. metrics .-> PR
  M -. cached snapshot .-> PR
  PR --> G[Grafana]
  P -. traceparent .-> D
  D -. sampled spans .-> JA[Jaeger]
  W -. sampled spans .-> JA
```

No transaction boundary moves. Receive/stage/ack still commit together. Worker completion still locks and fences against the database lease. Exporters run asynchronously after in-memory span recording; no exporter response controls SQL success.

## D. Database changes

No table, index, constraint, function or migration changed. Existing inbox, attempts, outcomes, terminal records, shard rows and coordination events are read by the monitor; PgQue storage remains upstream-owned.

`infra/monitor-role.sql` adds a NOLOGIN group with column-only engine reads, selected PgQue metadata reads and `pg_read_all_stats`. Startup rejects broad engine access, mutation/transition functions and missing required reads. The trusted monitor role can see PostgreSQL SQL text through its statistics grant; inherited PgQue PUBLIC source/retry reads also remain. It is not tenant isolation.

Each collection opens one bounded read-only REPEATABLE READ transaction. Engine aggregates use one consistent snapshot; relation sizes and statistics are live/asynchronous. There are no per-job metric writes or new dead tuples from metric storage. Collection still consumes database CPU/I/O and temporarily retains a snapshot; timeouts bound that cost, not eliminate it. Histories still grow because retention remains deferred.

## E. File changes

Core and process changes:

- `src/telemetry.ts`: finite counters/gauges/histograms, loopback HTTP, trace context, bounded export/shutdown.
- `src/database-metrics.ts`, `infra/monitor-role.sql`: read-only aggregate queries and restricted monitor permissions.
- `src/monitor.ts`: cached sampling, collection health/freshness and failure gaps.
- `src/cli.ts`, `src/config.ts`: optional telemetry, monitor role, explicit bounded shard lists.
- `src/dispatcher.ts`, `src/execution.ts`, `src/ticker.ts`, `src/watchdog.ts`: instrumentation, grouped worker lifecycle, watchdog observation progress.
- `package.json`, `pnpm-lock.yaml`: six pinned dependencies: Prometheus client0.16.1; OTel API1.9.1, trace SDK node/base/resources2.12.0 and HTTP exporter0.223.0.

Verification and operations:

- `tests/unit/telemetry.test.ts`, `tests/unit/worker-group.test.ts`.
- `tests/integration/database-metrics.test.ts`, `monitor.test.ts`, `observability-runtime.test.ts`, `watchdog-observation.test.ts`.
- `tests/helpers/monitor-child.mjs`.
- `infra/observability/compose.yaml`, `prometheus.yaml`, `jaeger.yaml`, `smoke.mjs`, `grafana/dashboards/pghelm.json`, `grafana/provisioning/dashboards/local.yaml`, `grafana/provisioning/datasources/local.yaml`.
- `AGENTS.md`, `.env.example`, `README.md`, `docs/slice-6-plan.md`, `docs/metrics.md`, `docs/observability-stack.md`, this report, review log and evidence files.

## F. Tests actually executed

The full product regression passed267/267 before later test-only fixture/stress extensions. This is not a claim that a268-case full suite ran. Product code did not change after4042650. Completed commands observed by the host:

| Command | Result | Establishes |
|---|---|---|
| `pnpm typecheck`, `pnpm lint`, `pnpm build` | Exit0 each at candidate4042650 | Type/lint/build gates |
| `pnpm exec vitest run tests/integration/observability-runtime.test.ts tests/integration/execution.test.ts tests/integration/execution-cli.test.ts tests/integration/watchdog.test.ts` | 50/50,143.75s,exit0 before additional tests | Execution/recovery regression with instrumented paths |
| `pnpm exec vitest run tests/integration/observability-runtime.test.ts` | 6/6,11.07s,exit0 | Shared bounds, trace propagation, fatal acquisition cancellation, ticker count, exporter outage with durable completion |
| `pnpm exec vitest run --reporter=default --reporter=json --outputFile=test-results/slice-6-full.json` | 267/267 across25files,437.78s,exit0 at4042650 | Full real PostgreSQL/unit regression |
| `pnpm exec vitest run tests/integration/observability-runtime.test.ts tests/integration/database-metrics.test.ts --reporter=default --reporter=json --outputFile=test-results/slice-6-final-focused.json` | 17/17,27.49s,exit0 at76bc570 | Final test-only fixture/stress extensions |
| `pnpm typecheck`, `pnpm lint` after extensions | Exit0 each,4.615s/5.540s command time | Final types/lint; build output unchanged |
| `pnpm exec node infra/observability/smoke.mjs` | Exit0, six durable successes | Actual PG→worker→Prometheus→Grafana/Jaeger wiring |
| `pnpm exec docker compose -f infra/observability/compose.yaml up -d` and `down` | Exit0 each | Pinned stack lifecycle and cleanup |

The six-job smoke observed dispatch6, process completion6, durable success6, pending0, handler samples6, monitor health1, worker connections2 and monitor connections1. Jaeger returned the actual published job ID with producer/staging/attempt/handler/completion spans; structured logs matched its trace ID. Grafana provisioned18 panels and its Prometheus datasource returned OK. Browser inspection confirmed the dashboard rendered the retained latency and backlog samples; rate panels had no data because the short smoke did not provide a sustained rate series. No throughput or percentile claim follows from this smoke.

Raw evidence: [full Vitest report](evidence/slice-6-full.json), [commands including failures](evidence/slice-6-commands.json), [real pipeline smoke](evidence/slice-6-pipeline-smoke.json), [initial stack API/provisioning checks](evidence/slice-6-stack-smoke.json). Environment: Node24.21.0, pnpm9.15.9, DockerEngine29.7.2, Windows11 Home, RyzenAI9 HX370/24logical processors,32629612KiB visible memory; pinned PostgreSQL/PgQue as in README. Isolated checks and a brief stack smoke overlapped the full run, so its elapsed time is not a clean performance experiment.

The final [resource fixture](evidence/slice-6-resource-bounds.json) held40jobs behind two handlers for1206ms across renewals. Across242samples, global active peak2, per-shard peaks1/1, pool peak2, waiters peak1 and observed RSS increase1,290,240bytes. The memory assertion's ceiling is128MiB, not a measured production allocation guarantee. Active-sibling failure canceled the cooperative handler; neither job received an accepted completion. The deliberately noncooperative handler finished separately before test cleanup; the engine did not forcibly terminate it. [Final focused results](evidence/slice-6-final-focused.json) and [lane RED/GREEN evidence](evidence/slice-6-lanes.json) retain the actual output.

An initial telemetry outage test waited for an export from an unsampled producer context; its failed result was preserved, then the test explicitly sampled that producer. Parent-based sampling correctly honors the propagated producer flag. An initial `pnpm test --outputFile=...` invocation was rejected by pnpm before Vitest ran; the corrected command uses `pnpm exec vitest run`.

## G. Failure audit

Reproduced/repaired: watchdog observation lock starving later pages; listener close racing startup; first scrape serializing pool gauges before refreshing them. Review also corrected ticker counter scope and renamed the staging span to `dispatcher.stage_ack` because receive precedes parent extraction. Standards review identified order-dependent tests; Spec review requested stronger sustained group/cancellation proof. Both findings are repaired and independently closed by focused re-review at76bc570. One expanded fixture initially assumed its next receive would contain the newly published job; it now advances earlier empty windows until the target IDs are durable, matching the established PgQue contract.

Other exercised scenarios include exporter failure, exporter queue overflow, hung exporter shutdown, invalid trace context/endpoints, partial HTTP connections, port collision, monitor permission denial, SQL lock/transaction timeout, stale cache removal and recovery, sibling acquisition failure, real handler retries and worker crashes. SQL completion/fencing algorithms were not rewritten.

Claude Opus 5.5 (reported model `claude-opus-5-5`) approved snapshot42beea9 after static inspection of the product paths, tests, permissions, stack and evidence. It did not execute tests. Its three low findings remain: traceparent affects exact-envelope deduplication; histogram collection rescans durations per bucket; worker/pool limits lack a measured safe ratio. The [metric contract](metrics.md#independent-review-follow-ups) records mitigations and the evidence still needed. No reviewer-estimated speedup or saturation threshold is accepted as a measurement.

Remaining limits: history scans can time out at scale; traces can be sampled/dropped; uncooperative JavaScript cannot be forcibly stopped; external effects remain at least once; metrics may miss a commit observation and cannot replace reconciliation. Linux host-to-container loopback routing was not verified. Grafana's bundled Jaeger datasource was incompatible with Jaeger2.22's changed service API, so the dashboard links to the working Jaeger UI directly. No production deployment, storage-growth comparison, held-xmin run or throughput speedup is established.

## H. What I should understand

**A counter and a durable record answer different questions.** A worker commits success and dies before incrementing its process counter: the database has one success while that counter has zero. Monitoring displays both; retries still consult durable state.

**A scrape should not become queue work.** Eight HTTP requests while the monitor's SQL query is blocked read the same cached snapshot. They do not create eight connections or compete with completion transactions. A failed refresh removes the old database values and marks collection unhealthy so missing data is not read as zero backlog.

**Transaction timestamps are not commit timestamps.** A producer inserts at12:00:00, commits at12:00:05, and dispatch stages at12:00:06. The insertion-to-staging metric is6s; it is not a1s commit-to-dispatch measurement. PostgreSQL sequence IDs likewise do not establish commit order, so the first collector scans retained rows instead of using an unsafe ID watermark.

## I. How to verify locally

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm build
pnpm exec vitest run
docker compose -f infra/observability/compose.yaml up -d
node infra/observability/smoke.mjs
docker compose -f infra/observability/compose.yaml down
```

The smoke creates/stops its own pinned synthetic PostgreSQL container and exits nonzero on mismatched SQL, metric or trace outcomes. The stack command affects only the named observability stack; the existing development database volume is untouched. Use [the stack guide](observability-stack.md) for persistent manual process roles and [the metric contract](metrics.md) for exact boundaries and limitations.

## J. Current project status

- Complete implementation: Slice6 scope, with the three documented nonblocking limits.
- Tested: focused runtime, telemetry/database/monitor lane checks and full pipeline smoke above.
- Full regression:267/267 at4042650, before subsequent test-only extensions.
- Final focused extensions:17/17 with final typecheck/lint passing; independent Codex Standards/Spec findings closed.
- Reviewed: independent Codex Standards/Spec reviews and Claude APPROVED at42beea9. Documentation-only closeout follows that reviewed snapshot.
- Integrated into local main, preserving the existing user dependency edits. Frozen install, typecheck and build passed with exit0; observed command times were5.972s,21.266s and3.175s. See [integration evidence](evidence/slice-6-integration.json). No push or deployment was performed.
- Deferred: comparative performance, held-xmin/storage stress and Slice7 benchmark evidence.

## K. Next slice proposal

Slice7 should first implement a reproducible benchmark harness and a reasonable indexed mutable queue baseline, keeping workload, payload, handler, durability, PostgreSQL settings, hardware and connection budget comparable. Measure native PgQue separately because delivery throughput is not equivalent to durable job execution. Record raw attempts/completions, losses/duplicates, latency stages, WAL and each storage group, then run worker scaling, overload, crash/lease contention, retention lag and the approved30-minute held-xmin scenario. Expected changes are `benchmarks/`, focused benchmark SQL, raw-result/report paths, commands and benchmark documentation; correctness tests remain separate.

No speedup is promised. This slice gives us the observations needed to explain a measured result rather than infer it from architecture.

**STOP — Awaiting approval for the next slice.**
