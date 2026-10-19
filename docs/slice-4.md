# Slice 4 — Job execution and bounded retries

Slice 4 is complete within its documented local failure model. Final product/test snapshot e60de06 passed all171 tests in283.87s, all31 focused runtime cases, typecheck, lint and build. Fresh Claude inspection round4 approved cc7eac8, which contains the unchanged tested product plus evidence/report updates. Only documentation closeout follows that inspection. No benchmark, production availability or exactly-once external-effect claim is established.

## A. What we built

The `worker SHARD_ID` CLI now executes a typed deterministic `demo.text` handler using a restricted database login. It authorizes a durable attempt before calling the handler, renews its lease while asynchronous work runs, and accepts success only through the database fencing protocol. Handler failures retry after one and two seconds; three durable starts exhaust the job's budget. Process crashes leave durable intents that a replacement owner abandons and retries after lease expiry. Shutdown requests cancellation and stops new work.

## B. Why we designed it this way

Reuse the immutable inbox/history and single mutable coordination row per shard. Each process owns one explicit shard, so parallel processes scale across shards without another service, dependency or scheduler. Fixed retry policy keeps SQL readable: three durable starts including crashes, with head-of-line blocking inside a shard. Crash recovery waits for lease expiry; handler failures additionally use database retry timestamps. No PgQue retry runs after dispatch.

Three starts is a conservative bound, not proof the handler ran three times: a process can die after committing its start but before invoking the handler. A terminal `LEASE_EXPIRED` outcome means the attempt budget was exhausted with uncertain handler results. It does not establish absence of an external effect. This policy is intentionally fixed in v1; changing it requires a reviewed migration.

The same conservative window exists when graceful shutdown arrives during a start transaction: a committed start counts against the budget, the handler is not invoked, and takeover waits for expiry. No intent-withdrawal transition is implemented. A handler's resolved promise is its declaration that work is fully complete; incomplete cancellation must reject (for example `context.signal.throwIfAborted()`). Returning early on cancellation would declare success and violates that contract. The engine cannot verify arbitrary application logic. The shutdown-success test commits an actual idempotent fixture effect; the rejection case proves no effect/terminal.

## C. Architecture changes

```mermaid
flowchart LR
  P[PgQue] --> D[Atomic dispatch]
  D --> I[Immutable inbox]
  I --> S[TX: lock shard / authorize start / commit]
  S --> H[Handler outside transaction]
  H --> F[TX: lock shard / fence epoch / append outcome]
  F --> T[Success or exhausted: terminal + advance]
  F --> R[Retryable: retain head + due timestamp]
  W[Replacement after lease expiry] --> S
```

Finalization publishes a completion barrier, drains an in-flight SQL renewal and checks lease loss, then performs fenced SQL. A heartbeat due during that barrier waits and renews immediately afterward rather than discarding its interval. Every exit clears/resolves the barrier; the renewal promise never includes a wait on finalization, avoiding a circular wait. Shutdown may finalize a handler that settled successfully within the drain window while its lease remains current; cancellation rejection or an unsettled handler leaves an intent for expiry. This local sequencing prevents a failed heartbeat from being ignored; PostgreSQL row locking remains the ownership authority. A lost COMMIT reply is reconciled by exact attempt identity and durable outcome, never by blindly rerunning a handler. Only the original in-memory invocation may reconcile an unresolved start token before its first handler call. If a start call instead committed exhaustion terminalization, no new attempt token exists; a lost reply makes the process exit and await replacement after lease expiry. Durable progress is preserved, but immediate reconciliation of that response is not implemented.

## D. Database changes

Migration `0004-execution.sql` preserves earlier migration bytes and upgrades existing history transactionally. It adds no table or index.

| Table | Purpose and changes | Constraints, access and storage |
|---|---|---|
| `pghelm.shard` | Add `next_attempt_at` for the retained head's eligibility. Existing owner/epoch/expiry, head, attempt count and progress arbitrate scheduling. | CHECK requires a retained head and no active attempt when a retry is scheduled. Transitions lock with `FOR NO KEY UPDATE`, use fresh database time and READ COMMITTED, then update atomically. Indexed head lookup remains `(shard_id, ingest_seq)`. Fixed row count still creates MVCC churn on renewal/start/failure/completion. |
| `pghelm.attempt_outcome` | Add `failure` kind, bounded `reason_code` and optional `next_attempt_at`. Append one outcome for an attempt; abandoned historical outcomes stay unchanged. | Existing attempt identity uniqueness/FKs remain; CHECK distinguishes success, handler failure and abandonment. Reads reconcile exact tokens. Extra immutable rows and existing indexes consume storage/WAL; append-oriented does not mean free. |
| `pghelm.terminal` | Add failure terminals, `outcome_kind` and bounded `reason_code`. Keep unique job completion identity. | Composite FK now links `(attempt_id,outcome_kind)` to the actual immutable outcome, including abandonment after budget exhaustion. CHECK limits terminal kinds/reasons. Terminal insertion and progress advance commit together. History grows until a separately approved safe retention policy exists. |

`fail_attempt` atomically schedules or terminalizes handler failure. Replacements for `start_attempt`, `complete_attempt` and `acquire_lease` support eligibility, exhaustion and typed outcomes. The restricted role gains only EXECUTE on the new failure function. No new direct table-write permission or PgQue permission is granted. Reapply `infra/worker-role.sql` after migration for existing worker logins. Execution startup checks all six required EXECUTE permissions before claiming a shard, failing with `WORKER_PRIVILEGES_MISSING` when provisioning is incomplete.

## E. File changes

- `migrations/0004-execution.sql`: retry/terminal schema and fenced SQL transitions.
- `src/leases.ts`: typed retry/failure APIs and exact durable reconciliation fields.
- `src/execution.ts`, `src/handlers.ts`: bounded worker loop and typed demo handler.
- `src/cli.ts`, `.env.example`: execution command, polling/handler deadline settings and safe error codes.
- `infra/worker-role.sql`: narrow failure EXECUTE grant.
- `tests/integration/execution-sql.test.ts`: SQL retry, race, rollback, response-loss, permissions and upgrade cases.
- `tests/integration/execution.test.ts`, `tests/helpers/execution-child.mjs`: runtime behavior and actual child-process failure injection.
- `tests/integration/execution-cli.test.ts`: actual publish/tick/dispatch/restricted-worker/terminal smoke.
- `tests/integration/leases.test.ts`: permitted-function inventory now includes six transitions.
- `AGENTS.md`, `README.md`, `docs/slice-4-plan.md`, this report, `docs/review-log.md`, `docs/evidence/slice-4-commands.json`, `docs/evidence/slice-4-tests.json`: scope, use, reviews and observed evidence.

No dependency added. Main checkout's pre-existing package.json/pnpm-lock.yaml edits are excluded from verification and preserved.

## F. Tests actually executed

Host observed so far (exit 0 unless stated):

| Command | Observed result | What it establishes |
|---|---|---|
| `pnpm install --frozen-lockfile` | Passed | Committed dependency graph installs. |
| `pnpm typecheck` | Initial failure in new CLI test: env index typing and nullable pipe declarations; corrected, then passed. | Strict TypeScript checks, not concurrency correctness. |
| `pnpm lint` | Passed | Repository lint rules. |
| `pnpm build` | Passed | CLI/library compile. |
| `pnpm exec vitest run tests/integration/execution-sql.test.ts tests/integration/leases.test.ts tests/integration/migrations.test.ts --reporter=verbose` | 50/50 passed, 3 files; 54.54s Vitest duration. | Retry SQL, old lease invariants and migrations coexist on real pinned PostgreSQL. |
| `pnpm exec vitest run tests/integration/execution-cli.test.ts --reporter=verbose` | RED: unknown worker command before CLI wiring; GREEN: 1/1 passed, 13.54s. | Five published jobs reach five unique accepted successes through the actual CLI using restricted worker credentials, then clean shutdown and idle dispatch. |
| `pnpm run test --reporter=verbose --reporter=json --outputFile.json=test-results/slice-4.json` | 160/160 passed, 15 files, zero failures/skips; 254.86s. | Integrated regressions at product snapshot `64d20bf`, before one additive contention test. |
| `pnpm exec vitest run tests/integration/execution.test.ts --reporter=verbose --reporter=json --outputFile.json=test-results/slice-4-runtime-final.json` | 21/21 passed, zero failures/skips; 39.28s. | Complete runtime rerun after the contention test at `7d91efc`, including both repaired defects, lost replies and process crashes. |
| `pnpm run test --reporter=verbose --reporter=json --outputFile.json=test-results/slice-4-repair.json` | **165/165 passed**, 15 files, zero failures/skips; **255.84s**, exit 0. | Entire suite after Claude shutdown-drain and original-error-preservation repairs; executable product matches `3d5eb1e`. |
| `pnpm exec vitest run tests/integration/execution.test.ts tests/integration/execution-cli.test.ts --reporter=verbose --reporter=json --outputFile.json=test-results/slice-4-final-focused.json` | **27/27 passed**, 2 files, zero failures/skips; **52.30s**, exit 0. | All affected runtime and actual CLI cases after the final contract/permission-preflight repair at `5104be3`. |
| `pnpm exec vitest run tests/integration/execution.test.ts -t "crosses heartbeat deadlines" --reporter=verbose --reporter=json --outputFile.json=test-results/slice-4-heartbeat-red-precise.json` | RED: 2 failed with LEASE_NOT_CURRENT, 26 deliberately filtered; exit 1. Same focused command after repair: 2 passed, exit 0. | Reproduces missed renewal after success/failure using real PostgreSQL delays; confirms repair. |
| `pnpm exec vitest run tests/integration/execution.test.ts --reporter=verbose --reporter=json --outputFile.json=test-results/slice-4-heartbeat-runtime-final.json` | 31/31 passed, zero skipped; 73.63s, exit 0. | Full runtime, pending-heartbeat shutdown/backend death, sustained backlog, existing renewal-failure/reconciliation/crash regressions. |
| `pnpm run test --reporter=verbose --reporter=json --outputFile.json=test-results/slice-4-heartbeat-full.json` | **171/171 passed**, 15 files, zero failures/skips; **283.87s**, exit 0. | Entire final candidate e60de06, including actual CLI and all prior slices. |
| `pnpm typecheck`; `pnpm lint`; `pnpm build` | Final exits 0. | Strict types, lint and compiled final runtime. |

The five-job smoke tests wiring and correctness only. It is not a throughput or capacity result. Raw commands and test assertions are in [slice-4-commands.json](evidence/slice-4-commands.json) and [slice-4-tests.json](evidence/slice-4-tests.json). Typecheck, lint and build passed again after the final repair. One mistargeted `-t "same shard"` invocation selected zero tests; it is recorded but does not count as proof. Builder-specific focused runs are supplemental, not substitutes for host verification. The shutdown runtime repair justified a second full run; the subsequent narrow startup check and handler-contract clarification reran all affected runtime/CLI cases. No full166-test run is claimed.

## G. Failure audit

Examined: handler exception/timeout, unknown handler, expired/wrong ownership, competing success/failure, lock-wait expiry, rollback/backend death, lost start/success/failure COMMIT replies, repeated process kills before completion and after a simulated effect, cooperative/uncooperative shutdown, poison heads, and migration over prior history.

Reproduced and repaired during development: retry due-state CHECK violation; a failed terminal incorrectly reported as already completed; uppercase valid UUID rejected by textual comparison; and finalization racing a failed lease renewal. The UUID repair normalizes only the identity comparison, preserving payload/idempotency data. The earlier renewal repair drained the in-flight renewal but suppressed due renewals during finalization; S4R3-01 below supersedes that scheduling behavior. Codex Standards found zero violations; Codex Spec identified a missing same-shard two-executor test, now added and passed with separate restricted pools and an observed PostgreSQL acquisition transaction. The third Claude inspection subsequently found the renewal suppression can drop due heartbeats; see the repaired S4R3-01 finding below.

Claude round 1 found one medium issue: shutdown discarded successfully settled handler results, spending retry budget and delaying replacement unnecessarily. The runtime lane reproduced it, repaired success-only finalization during the drain, and passed 25 real-PostgreSQL runtime tests. Two additional regressions reproduced and fixed reconciliation errors masking the original transition error. Correlated lifecycle logs were added. Three low findings are dispositioned in the review log: retain the existing bounded failure code plus explicit unknown-handler diagnostic; document fail-closed terminalization response loss; and clarify cancellation limits without forcing process exit. Host full repair-suite proof passed 165/165; Codex Standards and Spec follow-ups found no residual issue at that candidate.

Claude round 2 requested an explicit handler completion/cancellation contract and stronger effect evidence, documented start-during-shutdown cost, and missing-function-grant preflight. These repairs add the contract/effect test, conservative-window documentation and six-function permission check. The missing-grant test ran RED before repair; the builder's full runtime26/26 passed afterward. Host final affected-path verification passed27/27, along with typecheck/lint/build. These repairs received the explicitly authorized third Claude inspection, which returned REVISE for S4R3-01. The two repair rounds and three authorized inspections are used; no Claude approval is claimed.

S4R3-01 repaired: retain a due heartbeat behind a finalization promise and renew immediately when it settles. The actual SQL-renewal promise remains separate; drain/check/finalization/reconciliation share an outer finally that always releases the barrier. Two precise-timestamp regressions failed on old code with LEASE_NOT_CURRENT and passed after repair. Waiting-heartbeat shutdown/backend death and a 500-job backlog also pass. The backlog uses a 600ms TTL/200ms renewal interval and injected 8ms completion SQL delay, checks at least five lease lifetimes, one successful attempt per job, epoch1 during execution, and epoch2 only after release; no takeover occurs. This is correctness evidence, not a capacity result. An initial timestamp test falsely passed because JS Date truncated PostgreSQL microseconds; the corrected test compares full-precision database text. Another test initially expected epoch1 after release; that oracle was corrected to the documented revocation behavior. Both intermediate outputs are retained. Codex Standards/Spec found no new issues at e60de06. Fresh Claude inspection round4 APPROVED with one low report-only finding, corrected in this documentation closeout. Complete coverage and limitations are in the review log.

Limits: arbitrary synchronous CPU code cannot be interrupted by AbortSignal; asynchronous handlers must release their own resources. Timers/sockets can keep a library consumer's process alive after the loop settles, permitting external-effect overlap with a replacement after expiry. The guarantee is no replacement invocation inside that stopped worker; it is not global physical execution exclusion. The bundled CLI has only the deterministic handler. Lease fencing protects accepted database writes, not arbitrary external effects. Test fixture idempotency is not proof that a remote service supports the same contract. No watchdog, load benchmark, retention deletion, long-held-xmin test or production availability test is included. Invariants 1–6 and 8–9 have bounded local test evidence across slices; retention safety has no destructive implementation yet, and invariant 10 prohibits performance conclusions until a reproducible benchmark exists.

## H. What I should understand

1. **Attempt versus effect versus accepted completion.** A commits a start, calls a service successfully, then crashes. B later retries. Database fencing stops A's stale completion, but cannot undo the service call. The stable idempotency scope/key is how a cooperating destination deduplicates that repeated call.
2. **A lost response does not imply rollback.** If PostgreSQL commits success and the socket drops before the reply, repeating the handler is unsafe. Read the exact attempt's durable success instead. If a start never committed, the handler must never run.
3. **Retry order has a cost.** Job A fails and is due in one second. Job B on the same shard waits behind A; a job on another shard can run. This makes pending discovery an indexed forward seek and recovery easy to explain, but can reduce utilization for uneven workloads.

## I. How I can verify it myself

From the reviewed checkout, with Docker Linux containers running:

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm build
pnpm exec vitest run tests/integration/execution-cli.test.ts --reporter=verbose
pnpm exec vitest run tests/integration/execution-sql.test.ts tests/integration/execution.test.ts --reporter=verbose
pnpm run test --reporter=verbose --reporter=json --outputFile.json=test-results/slice-4.json
```

Each integration suite creates its own disposable pinned PostgreSQL container. The CLI case publishes, ticks, stages and executes automatically; expected output is its passing named test, with durable terminal assertions. Existing local Compose data is not reset. For interactive execution, follow README's restricted login setup and run `node --env-file-if-exists=.env dist/cli.js worker 0`; use another shard ID in another process for parallel work.

## J. Current project status

- Complete: Slice 4 SQL, CLI, runtime and all three repair rounds, including retained heartbeat scheduling; independent Claude approval recorded.
- Tested: final171/171 full regressions,31/31 runtime cases, and typecheck/lint/build at e60de06. Historical165/27 counts remain separate records.
- Reviewed: Codex Standards and Spec found no new issues; Claude round4 APPROVED cc7eac8. Inspector ran static review; host ran tests. Documentation-only closeout afterward is explicitly outside that inspected snapshot.
- Blocked: no remaining Slice 4 blocker. Partially tested overall v1: local synthetic failure model only; production operation and comparative performance remain unverified.
- Deferred: Slice 5 supervisor/reconciliation, Slice 6 telemetry/backpressure, Slice 7 comparative benchmarks and long-running stress tests.

## K. Next slice proposal

Slice 5 adds an independent watchdog process role using the existing shard arbitration and history, with idempotent recovery/reconciliation under competing watchdogs. Expected paths: `src/watchdog.ts`, `src/cli.ts`, focused SQL migration only if necessary, `tests/integration/watchdog.test.ts`, configuration/docs and recorded evidence. It comes next because a restartable worker alone does not establish autonomous detection and diagnosis of stalled work. Scope and exact recovery algorithm require the next approved plan. Do not implement telemetry infrastructure or benchmark claims as part of this closeout.

The detailed [Slice 5 proposal](slice-5-plan.md) is ready for approval. It adds bounded, idempotent expiry recovery and recovery measurements with competing watchdogs; it reuses existing worker retry/terminalization policy.

**STOP — Awaiting approval for the next slice.**
