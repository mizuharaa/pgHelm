# pgHelm

PostgreSQL Distributed Worker Engine: an execution and coordination layer being built over PgQue.

**Status: Slice 6 adds process metrics, database monitoring, distributed traces, a local Grafana dashboard and bounded worker groups. See [the measurement contract](docs/metrics.md) and [local stack walkthrough](docs/observability-stack.md). Slice 6 verification and independent Codex/Claude reviews are complete; comparative throughput benchmarks remain deferred to Slice 7.**

Producer retries must replay the original envelope, including optional `traceparent`; changed trace context is currently quarantined as an identity conflict. See [known review follow-ups](docs/metrics.md#independent-review-follow-ups) for monitor scan cost and worker/pool sizing limits.

Work proceeds one slice at a time, with explicit user approval before the next slice. See [the architecture review](docs/slice-0.md) and [review history](docs/review-log.md).

## Run the synthetic local demo

For the dispatcher, follow [the numbered Slice 2 walkthrough](docs/slice-2-smoke.md). Its separate queue preserves the original smoke demo below. See [the Slice 2 review](docs/slice-2.md) for the transaction protocol, operational limits and executed evidence.

Requirements: Node 24.21.0, pnpm 9.15.9, and Docker with Linux containers. The image is PostgreSQL 17.11 pinned by digest; PgQue v0.2.2 is vendored at commit `dff3a906276068ad2433312bbc7c95a577deff53` with checksum/license/notice. One package, explicit SQL, no ORM or external broker.

```powershell
pnpm install --frozen-lockfile
if (!(Test-Path .env)) { Copy-Item .env.example .env }
docker compose -f infra/compose.yaml -p pghelm up -d --wait
pnpm db:migrate
pnpm smoke
pnpm ticker
```

Smoke prints the published source ID and confirms committed receive/ack. Run one smoke invocation at a time; it is only for the synthetic demo queue/consumer and refuses foreign payloads without logging their contents. Ctrl+C drains the current scheduler operation and closes its pool. `db:migrate` provisions the consumer only when creating a new queue; an existing queue missing its expected consumer fails closed. Ordinary startup also refuses a missing consumer.

The development database binds only to `127.0.0.1:55432`, uses database `pghelm`, and keeps its data in the Compose volume. The included password is for local synthetic use only. The CLI refuses remote hosts, other database names, and URL query overrides. Its demo login is a trusted administrator; integration tests separately verify PgQue writer/reader/admin boundaries. This is not a production privilege configuration.

## Verify

```powershell
pnpm typecheck
pnpm lint
pnpm build
pnpm test:unit
pnpm test:integration
```

Integration suites create dedicated pinned PostgreSQL containers and stop only those containers afterward. They ignore development/production connection URLs. Cases sharing a database run sequentially; races use explicitly coordinated connections. Tests cover commit-order inversion, rollback, batch overflow, restart, migration locking, timeouts, permissions, and scheduler lifecycle. Test durations are not throughput benchmarks.

## Operational boundaries

See [Slice 3](docs/slice-3.md) for the lease-only CLI and restricted login setup, and [the Slice 4 plan](docs/slice-4-plan.md) for execution and recovery boundaries. The existing [Slice 2 smoke](docs/slice-2-smoke.md) verifies durable ingestion. A successful start intent or lease acquisition is not proof that application logic ran.

After migrations, reapply `infra/worker-role.sql` as the administrator to grant the new failure transition. With a separate restricted `WORKER_DATABASE_URL`, run `node --env-file-if-exists=.env dist/cli.js worker 0` for shard 0. For two parallel shards in one process, set `WORKER_CONCURRENCY=2` and run `worker 0,1`; both share the bounded pool. Duplicate/excess shard selections fail before acquisition. Separate processes may also compete for shards. The `lease-worker` command still manages ownership without executing jobs. Workers run only the registered `demo.text` handler; arbitrary code in payloads is never executed.

An execution worker checks EXECUTE permission on all six transitions before claiming a shard and reports `WORKER_PRIVILEGES_MISSING` if provisioning is incomplete. A handler's resolved promise means its work is fully complete. A handler that stops early on cancellation must reject, for example with `context.signal.throwIfAborted()`; simply returning is a success declaration, even during shutdown. The engine cannot inspect whether arbitrary application work was completed.

Execution uses at most three durable starts per job. Handler failures wait 1s then 2s before retry; crashes wait for lease expiry. A retrying head blocks that shard until success or terminal failure. No PgQue retry occurs after durable dispatch. Inspect `pghelm.attempt_outcome` and `pghelm.terminal` for failure codes and outcomes. A `LEASE_EXPIRED` terminal means the attempt budget was exhausted with unknown handler results, not proof that no external effect happened.

`WORKER_POLL_MS` defaults to 100 and `HANDLER_TIMEOUT_MS` to 30000. Ctrl+C stops new work and requests cancellation, with a one-second cooperative drain. A successfully settled handler can complete under its still-valid lease before release. A canceled/rejected or still-running handler leaves its durable intent for expiry. Library consumers must honor cancellation to release their own resources: timers/sockets can keep their process alive after the loop stops, and another owner can retry after expiry while an old external effect is still running. No replacement is scheduled inside that stopped worker. The bundled CLI only exposes the deterministic demo handler. Leases fence accepted database writes, not external effects or synchronous user code. Handlers must use the stable idempotency scope/key with any external service that supports deduplication.

A lease renewal that becomes due during completion waits for that operation to settle and then runs immediately. Completion first drains any in-flight renewal and rejects known lease loss. This avoids dropped renewal intervals; it cannot guarantee ownership across a database operation or event-loop stall longer than the lease. PostgreSQL remains the authority for accepting writes.

A lost start reply is reconciled only when its exact attempt token exists durably. If the call instead committed terminalization of an exhausted head, no new attempt token exists: the worker exits and its replacement waits for lease expiry. Durable head advancement is preserved; immediate reconciliation of this terminalization reply is intentionally deferred.

If shutdown arrives during a start transaction and that start commits, the handler is not invoked. Its durable start still consumes one of the three allowed attempts and remains until lease expiry. Repeated shutdowns in this window can exhaust the start budget without three handler invocations. This conservative policy avoids starting new work after shutdown; it does not withdraw committed intents.

- Migration advisory key: `(1346848837, 1)`; active dispatcher key: `(1346848837, 2)`; scheduler key: `(1346848837, 3)`.
- New dispatch sources default to `MAX_BATCH_EVENTS=500` (ticker count trigger 250); 1,000 remains an explicit ceiling, not a capacity promise. Existing sources provisioned at 1,000 must keep `MAX_BATCH_EVENTS=1000`; lowering it fails the source-binding check. Never rewrite the stored limit or cursor to bypass that check. An existing `.env` may still explicitly set 1,000: check it before provisioning a new source, and select 500 for the new-source default while preserving 1,000 for existing bindings.
- Dispatch arms a 10-second transaction timer after its initial isolation/time-format setup. An already-active deadline of 10 seconds or less remains untouched. Longer timers are disabled and rearmed because PostgreSQL does not shorten them on assignment; transaction-local settings restore when the transaction ends.
- Run only pgHelm-coordinated tickers/maintenance against this database. Each operation takes a transaction-scoped scheduler lock before its next SQL statement; another scheduler skips a busy slot. Do not also enable PgQue's pg_cron ticker.
- Scheduler intervals: ticker 100 ms, maintenance/retry 30 s, rotation step2 10 s. Calls never overlap within a process; each commits separately. These intervals do not promise a latency percentile.
- Autovacuum must remain enabled. Overdue rotation is logged; inspect subscriber lag and table locks. Maintenance errors stop the scheduler with a nonzero exit instead of silently continuing.
- PgQue v0.2.2's bare concurrent receive/ack path can raise a missing-tick `P0001` error. Our dispatcher takes a separate-statement advisory gate before allocating or receiving a batch. Competing processes skip a busy gate.
- Database migrations are trusted, reviewed SQL, run transactionally with checksum validation. Do not put transaction-control statements in migration files. A changed or missing applied migration fails closed. Migration/bootstrap lock waits are bounded at 15s, statements at 30s; timeout rolls back and requires an explicit retry. Normal operations use 1s/5s bounds.

After migrations, apply `infra/watchdog-role.sql` as the administrator, create a separate login belonging to `pghelm_watchdog`, and configure `WATCHDOG_DATABASE_URL`. Run `node --env-file-if-exists=.env dist/cli.js watchdog`; another process may run the same command. Defaults are a two-connection pool, pages of 32 shards, and a 250 ms pause between pages. No executor is launched: workers must already be assigned to shards. See [Slice 5](docs/slice-5.md) for setup and recovery proof.

Watchdogs skip busy shard rows, revisit them after cursor wrap, and atomically record expired ownership. A recovered shard retains its retry deadline and attempt budget. Exhausted heads await an available worker for terminalization. Logs report page observations, not global backlog totals; a failed page can include already-committed shard transactions and is logged as `unknown_or_partial`. Durable `pghelm.coordination_event` rows are the recovery audit. An age observation alone does not establish a permanently stalled job.

An optional observation query failure now advances past committed recoveries and reports unavailable values as null, allowing later pages to proceed. Actual recovery transaction errors retain the prior-cursor replay policy. Idle-session/idle-transaction timeouts and resource errors such as too many connections still require external restart under the narrow retry policy. These are documented operating limits, not production availability guarantees.

The watchdog cannot read pgHelm payload columns or execute worker transitions. Pinned PgQue itself grants PUBLIC reads on metadata, retry records, and live event tables; those inherited source-payload reads remain. Do not treat this local role setup as isolation from all queue payloads.

No worker throughput, storage improvement, or scale comparison is established. Local crash-recovery samples describe only their documented test conditions and are not an availability SLA.
