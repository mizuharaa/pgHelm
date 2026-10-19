# Local observability

Run from the repository root. Docker Desktop supplies `host.docker.internal`; application metrics stay bound to `127.0.0.1`. The stack is separate from `infra/compose.yaml` and never provisions or modifies a database.

```powershell
docker compose -f infra/observability/compose.yaml config --quiet
docker compose -f infra/observability/compose.yaml up -d
docker compose -f infra/observability/compose.yaml exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
```

Open [Grafana](http://127.0.0.1:3001/d/pghelm-overview) with `pghelm` / `pghelm_local_only`, [Prometheus targets](http://127.0.0.1:9090/targets), and [Jaeger](http://127.0.0.1:16686). These are local synthetic-development credentials. Every published port binds localhost. Grafana provisions a Prometheus datasource and an operations dashboard; its trace-search link opens Jaeger directly. Jaeger 2.22 removed legacy service-search routes required by the bundled Grafana Jaeger datasource health check, so that incompatible datasource is not provisioned.

Build the app with `pnpm build`. In each role's existing configured shell, set its `METRICS_PORT` before running the command:

| Command | Port | Required credentials/configuration |
| --- | --- | --- |
| `node --env-file-if-exists=.env dist/cli.js dispatch` | 9464 | Existing dispatcher/source settings |
| `node --env-file-if-exists=.env dist/cli.js worker 0,1` | 9465 | `WORKER_DATABASE_URL`, two provisioned shards, `WORKER_CONCURRENCY=2` |
| `node --env-file-if-exists=.env dist/cli.js watchdog` | 9466 | `WATCHDOG_DATABASE_URL` |
| `node --env-file-if-exists=.env dist/cli.js ticker` | 9467 | Existing ticker credentials |
| `node --env-file-if-exists=.env dist/cli.js monitor` | 9468 | `MONITOR_DATABASE_URL` restricted by `infra/monitor-role.sql` |

For example, in the worker shell after configuring its database URL:

```powershell
$env:METRICS_PORT='9465'
$env:WORKER_CONCURRENCY='2'
$env:OTEL_EXPORTER_OTLP_TRACES_ENDPOINT='http://127.0.0.1:4318/v1/traces'
$env:OTEL_TRACES_SAMPLE_RATIO='1'
node --env-file-if-exists=.env dist/cli.js worker 0,1
```

Set the same trace endpoint in participating producer, dispatcher and worker shells. Sampling `1` is useful for a controlled diagnostic run; the app default is `0.1`. Monitor polling defaults to 10 seconds (`MONITOR_POLL_MS`). These examples assume the previous slices' source/roles have been provisioned; never substitute production URLs.

```powershell
Invoke-RestMethod http://127.0.0.1:9465/metrics
Invoke-RestMethod 'http://127.0.0.1:9090/api/v1/query?query=up%7Bjob%3D%22pghelm%22%7D'
Invoke-RestMethod http://127.0.0.1:16686/api/v3/services
```

An intentionally stopped role has `up=0`; that is expected. A reachable monitor also needs `pghelm_monitor_collection_success=1`. Failed collection hides prior database metrics; check its last-success timestamp and snapshot age rather than interpreting missing series as zero jobs. A missing datasource panel can also mean no samples yet: rates require two scrapes, and an empty latency histogram has no percentile.

For a synthetic full-pipeline smoke, leave the stack running and stop application processes using ports 9464, 9465 and 9468. Then run:

```powershell
pnpm build
node infra/observability/smoke.mjs
```

The smoke creates its own disposable pinned PostgreSQL container, provisions restricted worker/monitor credentials, publishes six real PgQue jobs, dispatches and executes them with deliberately delayed handlers, and compares Prometheus samples with six durable successes. It checks the actual job's producer/dispatcher/handler/completion trace and its correlated log, plus Grafana provisioning. The final JSON is wiring evidence, not a throughput measurement. Its `finally` block drains application tasks and removes only its disposable database; the caller's observability stack remains running until the explicit Compose shutdown below.

For a slow job, first compare oldest pending age with ticker/consumer lag. Then compare enqueue-to-dispatch, dispatch-to-first-start and handler durations; check worker concurrency, pool waiters and database lock waits. Search the job's trace ID from structured logs in Jaeger to inspect its handler and completion spans. A handler finishing does not prove a committed terminal completion.

The dashboard separates process observations from durable retained records. Process counters restart with their process and can miss a committed operation whose response was lost. Durable latency panels summarize all retained history, not a recent time window; enqueue starts at database event insertion, not producer COMMIT. The completion-rate panel estimates change in retained success rows and must be revised if retention starts deleting those rows. WAL is cluster-wide and resettable; dead tuples are estimates. None of these panels establishes throughput capacity or a speedup over another queue.

Pins are Prometheus 3.15.0, Grafana 13.2.4, and Jaeger 2.22.0, each with a registry-verified manifest digest in Compose. References: [Prometheus installation](https://prometheus.io/docs/prometheus/latest/installation/), [Grafana Docker installation](https://grafana.com/docs/grafana/latest/setup-grafana/installation/docker/), and [Jaeger 2.22 configuration](https://www.jaegertracing.io/docs/2.22/getting-started/). Jaeger receives only OTLP HTTP and keeps at most 10,000 traces in memory. Prometheus retains at most six hours/96 MB of blocks on a bounded temporary filesystem; these settings are development limits, not production sizing. Container memory caps are 384/512/256 MB respectively; exceeding a cap can stop monitoring without affecting durable engine records.

All monitoring data is ephemeral. Stopping the stack discards local metric/trace history and Grafana UI edits; export evidence first. The provisioned dashboard survives in Git.

```powershell
docker compose -f infra/observability/compose.yaml down
```

Docker Desktop on this Windows host was exercised with the actual loopback telemetry exporter: Prometheus scraped it and Jaeger returned its exported synthetic span. Linux bridge networking is not proven: `host-gateway` alone does not expose a host-only loopback socket. Use a reviewed host-network setup or run Prometheus natively against localhost on Linux; do not widen application binding to all interfaces as an implicit workaround.
