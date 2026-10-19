# Slice 4: execution, bounded retries and shutdown

Authorization: user requested "When will the run succeeds? Speedrun the build" after Slice 3 closeout. This authorizes the next slice. Preserve the original stop between slices. Baseline: 824e261. Main has unrelated package.json/pnpm-lock.yaml edits; use isolated worktrees and committed dependencies. No throughput or million-job claim is presumed.

## Scope and decisions

Reuse the existing immutable inbox, attempt/outcome/terminal history and database-fenced shard transitions. One process executes one explicit shard at a time; parallel processes run different shards. Keep the separate lease-only command. A `worker SHARD_ID` command runs the built-in deterministic demo.text handler using only WORKER_DATABASE_URL. No new dependency, HTTP service, dynamic code loading or paid API.

Public test seams are the existing SQL transitions, their typed client API, worker loop and actual CLI. The master prompt already requires real PostgreSQL state inspection, multi-connection races and fault injection at these seams. Test evidence must distinguish start intent, handler effect and accepted completion.

1. Migration 0004 adds next_attempt_at and bounded reason codes; extends terminal failure representation while preserving immutable historical success/abandonment records and matching attempt/job/shard FKs. Do not rewrite migrations 0001-0003.
2. Fixed database policy: at most three durable start intents per job, including abandoned starts. Handler failures retry after 1s and 2s; no jitter in v1. Waiting on a retry blocks later work in the same shard. A crash waits for lease expiry rather than adding another backoff delay. After the third abandoned start, the next owner terminalizes the head before advancing; no fourth handler attempt.
3. All start/failure/success/terminalization decisions lock the same shard with FOR NO KEY UPDATE and validate current database time, owner, epoch and attempt identity. Failures either schedule a retry or atomically append terminal failure and advance progress. No actual handler runs inside a database transaction. No PgQue retry is used after dispatch.
4. startAttempt returns the stored envelope for a newly authorized or reconciled exact token, or idle/waiting/terminalized. The worker generates the token before start. After an ambiguous start response, only the same in-memory invocation that knows the handler has not run can inspect and revalidate the exact token before invoking it. Restarted processes acquire a new owner incarnation and wait for expiry; they never inherit handler authorization.
5. A typed handler registry accepts the existing demo.text envelope. Pass a cancellation signal and stable idempotency scope/key. The deterministic demo handler validates text without external effects. Tests use a synthetic idempotent effect sink to expose crash-after-effect duplicates and recovery limits.
6. Renew leases while async handlers run. A renewal failure aborts the handler and stops starting or finalizing work. Handler errors use fixed nonsecret codes; database errors are never converted to handler failures. Reconcile exact success/failure after a lost response without rerunning the handler.
7. Shutdown stops new starts, aborts active handlers and allows a bounded one-second cooperative drain. An unsettled handler leaves the intent for lease expiry; no replacement is scheduled within that worker. Arbitrary synchronous CPU code cannot be forcibly canceled, and external effects require their own idempotency contract. One active invocation per worker and bounded pg pool remain enforced.
8. Structured lifecycle logs correlate shard/job/attempt/epoch with fixed error codes, never raw handler error text or payloads. Fixed polling defaults to 100ms, handler timeout to 30s, with bounded config.

## Ownership and files

- SQL lane: migrations/0004-execution.sql, src/leases.ts, infra/worker-role.sql, tests/integration/execution-sql.test.ts.
- Runtime lane: src/execution.ts, src/handlers.ts, tests/integration/execution.test.ts, test-only process helper if needed.
- Host: src/cli.ts, .env.example, CLI/migration/regression tests, AGENTS.md, README.md, docs/slice-4.md and evidence/review log. Existing tests may change only for new migration count, added permitted function and additive response fields.

## Falsification and exit criteria

- Successful handler has one durable start, success outcome and terminal; subsequent polls never rerun it.
- Handler exception retries after database eligibility, then succeeds; exhaustion records terminal failure and permits the next shard job.
- Two workers cannot execute an authorized head concurrently; different shards execute in parallel. Heartbeats preserve ownership across long async handlers.
- Stale failure/completion and attempts waiting past expiry cannot mutate accepted state. SQL rollback leaves failure scheduling/terminal/progress unchanged.
- Kill a process before completion and immediately after a simulated external effect; replacement may attempt again, stable keys prevent a second idempotent sink effect, one accepted terminal remains. Repeated crash cycles stop at the attempt cap.
- Lost start and completion/failure COMMIT responses reconcile exact identities; a noncommitted start never executes a handler. Unknown handlers terminate through bounded retries with a diagnosable fixed code.
- Graceful shutdown, timeout, renewal loss and uncooperative cancellation do not start overlapping replacement work or falsely accept success.
- Upgrade a genuine Slice 3 fixture containing historical success/abandoned records; old rows and ledger checksums survive and new transitions work. Role grants permit intended transitions but forbid direct writes.
- Actual CLI smoke publishes, ticks, dispatches, executes and reconciles terminal records on disposable pinned PG17; no execution throughput claim from correctness timing.

Commands: `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm build`; focused Vitest files during development; `pnpm run test --reporter=verbose --reporter=json --outputFile.json=test-results/slice-4.json` once integrated. Observe exit codes/output. Full reruns only for relevant repairs. Preserve raw evidence and report limitations.

## Independent inspection

Codex host/builders; fresh Claude inspector through claudex-loop:codex-build, CLI default model/effort (report observed identity). This is a standalone authorized work order using an unreviewed per-slice spec; prior architecture remains approved. No claim of prior Claude plan approval. Final independent inspection is required, max two inspection rounds/two repair rounds; supplemental separate Codex Standards/Spec reviews. Diagnostics stay outside checkout. Do not represent static review as executed tests. Stop with A-K report before Slice 5.

### Authorized heartbeat repair extension

After the third inspection found S4R3-01, the user explicitly answered "Approved" to one additional repair round and one fresh Claude inspection. This authorizes repair round 3 and inspection round 4, not an open-ended loop or Slice 5 implementation. Preserve the existing 824e261 slice baseline and separate worktrees; the focused repair baseline is 281ba1f.

Retain a due renewal while finalization is running, then renew immediately when finalization settles. Keep the in-flight SQL renewal separate from the finalization barrier so neither waits circularly on the other. Drain renewal and recheck lease loss before accepting completion; release the barrier on success, shutdown, SQL error and failed reconciliation. PostgreSQL locking/fencing remains authoritative, and a database operation or event-loop stall longer than the lease can still cause legitimate ownership loss.

Acceptance: real-PostgreSQL controlled-delay success/failure tests must reproduce the missed-renewal bug before repair and pass afterward; waiting-heartbeat shutdown/backend-death cases must settle without deadlock or false completion; a fast-handler backlog must span at least five lease lifetimes at the minimum 3:1 ratio, with one epoch, one successful attempt/terminal per job and no takeover/abandonment. SQL delay injected by test fixtures is disclosed and is not a throughput measurement. Run affected runtime tests, typecheck, lint, build and full regressions, preserve raw outputs, then independently inspect the committed candidate.
