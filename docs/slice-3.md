# Slice 3 — Shard leasing and completion fencing

## A. What we built

PostgreSQL now arbitrates shard acquisition, renewal, release, durable attempt authorization and fenced completion. Accepted outcomes and shard progress commit together. Expired ownership can transfer to a new epoch while recording an unresolved intent as abandoned. The independently runnable `lease-worker` process acquires and renews one explicit shard, using restricted credentials; it does not invoke handlers or mark jobs successful. Test-only calls exercise the start/success protocol without pretending business logic ran.

## B. Why this design

The shard row is the serialization point. All five public functions run in PostgreSQL, using explicit row locking and database time. Workers cannot bypass them with direct writes under the shipped role grants. No separate registry, broker, service, dependency or generic scheduler was introduced. The minimum start/outcome/terminal schema makes the completion check meaningful; handler, retry and watchdog policy remain later slices.

`FOR NO KEY UPDATE` keeps ownership mutations compatible with the KEY SHARE locks taken by dispatch's new job-to-shard foreign key. No unique key includes mutable shard coordination columns. The [PostgreSQL lock table](https://www.postgresql.org/docs/17/explicit-locking.html#LOCKING-ROWS) supports this choice; runtime tests must establish that the actual functions preserve it. Functions use fixed `pg_catalog, pg_temp` search paths, schema-qualified relations and revoked PUBLIC execution, following [PostgreSQL definer-function guidance](https://www.postgresql.org/docs/17/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY).

## C. Architecture and transaction boundaries

```mermaid
flowchart LR
  P[PgQue] --> D[Slice 2 atomic dispatcher]
  D --> J[Immutable inbox]
  J --> S[Shard row and indexed head]
  S --> L[Lock shard / fresh DB time / validate epoch]
  L --> A[Start intent OR completion and progress]
  A --> C[COMMIT]
  W[Lease-only process] --> L
```

Acquisition: lock one shard with `FOR NO KEY UPDATE SKIP LOCKED`, then sample time; return unavailable or reconcile the same owner without renewing. On new ownership, append any abandonment, increment epoch, update lease and append an ownership event in one transaction.

Start: lock and validate owner/epoch/deadline; reject another unresolved token; select the indexed earliest job beyond progress; append intent and set head/token atomically. An exact repeated token returns `already_started`, not a second authorization.

Completion: lock shard; reconcile exact historical success if present; otherwise validate current lease and exact head/token, append outcome and unique terminal, advance progress and clear head. Release refuses an active attempt. No external work occurs inside these transactions. The library returns only after commit; on connection failure it throws without automatically retrying stateful work.

## D. Database changes

Migration `0003-leases.sql` backfills the fixed shard set before validating the new job FK. Provisioning also initializes shards when the engine is created after migrations. Historical migrations and stored source identities remain unchanged.

| Table | Purpose, fields and constraints | Access and storage consequences |
|---|---|---|
| `shard` | PK shard_id; engine/routing FK; owner, bigint epoch, expiry, renewal, progress, head, active token and attempt count; owner/deadline and head/token checks; composite active-attempt FK | Bounded row count, mutable on transitions/renewal. No expiry index. MVCC churn still exists; fixed row count does not bound physical bytes. |
| `attempt` | UUID PK; job/shard FKs, owner/epoch, ordinal and start time; unique job/ordinal and immutable identity triplet | One insert per authorized start; no updates. It records intent, not handler execution. |
| `attempt_outcome` | Attempt PK/FK, success/abandoned kind and time; unique attempt/kind | One immutable resolution per start. No retry or terminal-failure policy yet. |
| `terminal` | Job PK, unique attempt; matching job/shard/attempt FK and outcome-kind FK; success only | One accepted terminal identity per job. Progress advances in the same transaction. |
| `coordination_event` | Identity PK; shard, post-transition epoch, owner, kind/time; unique shard/epoch/kind; shard/history index | Append on acquisition/takeover/release. Renewals update shard and log rather than append every heartbeat. |
| existing `job` | Added validated FK to shard | Insert-time FK checks and possible MultiXact/WAL costs; immutable routing preserved. |

All history is retained. There is no cleanup, partition maintenance or storage-saving claim. Schema changes can take table locks; migrations retain existing timeouts and roll back on failure. Upgrade tests preserve real prior migration ledger rows, jobs, receipts and cursor state.

## E. Files and dependencies

- `migrations/0003-leases.sql`: tables, constraints, five public transitions and private locked-validation helper.
- `infra/worker-role.sql`: exact admin-applied role/grant artifact used by tests.
- `src/leases.ts`, `src/worker.ts`: validated SQL API, read-only reconciliation, privilege preflight and lease-only process.
- `src/config.ts`, `src/cli.ts`, `.env.example`: separate worker credentials and bounded lease settings.
- `src/db.ts`, `src/dispatcher.ts`: shared existing timer guard and new-source shard bootstrap.
- `src/migrate.ts`: validated optional stop-after target for real upgrade testing; no downgrade.
- `tests/integration/leases.test.ts`, `worker.test.ts`, `migrations.test.ts`, `tests/unit/config.test.ts`: concurrency, process, privilege, upgrade and configuration checks.
- `AGENTS.md`, `README.md`, `docs/slice-3-plan.md`, this report, `docs/review-log.md` and evidence JSON: authorization, reviewed contract and actual results.

No dependency changes. Unrelated main package edits remain excluded.

The worker role explicitly grants PL/pgSQL language usage for the shared transaction-timer `DO` block, including databases where PUBLIC's language usage is revoked. Startup checks reject both table-level and column-level write privileges. These are distinct checks in [PostgreSQL's privilege API](https://www.postgresql.org/docs/17/functions-info.html#FUNCTIONS-INFO-ACCESS-TABLE); [`DO` requires language usage](https://www.postgresql.org/docs/17/sql-do.html).

## F. Tests actually executed

Implementation candidate: `2caf2f0` (repair round 1), tested in the isolated build worktree with the committed lockfile. [Raw command output](evidence/slice-3-commands.json) and [all test results](evidence/slice-3-tests.json) are retained. No result below is a throughput benchmark.

| Command | Observed result | Property |
|---|---|---|
| `pnpm install --frozen-lockfile` | Exit 0 | Committed dependency graph installed without manifest changes. |
| `pnpm typecheck` | Exit 0, no diagnostics | TypeScript validation. |
| `pnpm lint` | Exit 0, no diagnostics | Repository lint rules. |
| `pnpm build` | Exit 0 | Production TypeScript compiles. |
| `pnpm run test --reporter=verbose --reporter=json --outputFile.json=test-results/slice-3.json` | Exit 0; **126/126 tests, 12/12 files; zero failed or skipped**; Vitest duration 225.51s | Existing Slice 1/2 regressions plus real-PG lease, role, upgrade and CLI checks. |
| `pnpm exec vitest run tests/integration/leases.test.ts tests/integration/worker.test.ts --reporter=verbose` | Exit 0; **32/32 passed**, two files; Vitest duration 32.40s | Exact focused worker/SQL contract, including review regressions. |
| `git diff --check 07a1a31 HEAD` | Exit 0, no output | Candidate diff whitespace check. |

The final run includes 25 SQL lease cases, seven worker/process/API cases, 12 migration cases and the prior dispatch/visibility/failure checks. All final host typecheck/lint/build/focused/full checks cover this same repair candidate. The initial 120-test pass at `9edef53` is historical; Claude inspection subsequently found two privilege gaps, reproduced before repair and fixed before this fresh proof.

Focused development runs observed expected RED failures for the missing lease function, missing worker configuration reader and absent migration-target validation. A first upgrade fixture failed with SQLSTATE `42P08` because one parameter was inferred as both UUID and text; explicit casts fixed the fixture, and its rerun and full suite passed. Worker-test TypeScript annotations were corrected after a typecheck failure. The first config RED recorder also hit a Windows text-decoding error; later records explicitly use UTF-8. These failures are not presented as successful checks. The two review regressions initially failed exactly as expected: column-level UPDATE passed the old startup check, and revoked PUBLIC language usage produced SQLSTATE 42501. Both passed after repair; their RED output is retained alongside final GREEN commands. Full evidence above is the authoritative regression result.

## G. Failure audit and limits

Claude identified a missing column-level write privilege check and an implicit dependency on PUBLIC language usage. Both were reproduced and fixed with small changes to the shared preflight and role artifact. Additional tests close isolation/epoch/FK-lock coverage gaps. No SQL transition algorithm changed. Both Codex follow-up reviews found no remaining implementation findings; fresh Claude reinspection approved snapshot `7644d20`. See the complete responses and limitations in [the review log](review-log.md).

| Failure | Required behavior |
|---|---|
| Two workers contend | One valid owner; lock/other-owner yields unavailable; other shards remain independent. |
| A expires; B takes new epoch | B atomically abandons A's active intent; A cannot renew, start, release or newly complete. |
| A waits past expiry | Fresh time after lock rejects A, even if its transaction began before expiry. |
| Completion validates before expiry | It can commit after expiry while holding the lock; takeover cannot pass it. |
| COMMIT reply lost | Exact owner/start/terminal reconciliation, never inferred rollback or a blind duplicate start. |
| Process killed | Lease expires; another lease process can acquire. No handler recovery is claimed. |
| Unknown/oversized epoch or invalid inputs | Fail closed; bigint epochs are strings in TypeScript, never rounded numbers. |
| Active intent during release | Release refuses it; explicit expiration/takeover records abandonment. |

The worker uses a fresh UUID per process invocation. It stops on transition errors/ambiguous outcomes and relies on database expiry rather than continuing from local state. Its credential preflight catches the documented broad privileges, but this is a trusted single-deployment protocol, not hostile-tenant authentication. Migration owners/admins can bypass protections and remain outside the failure model. Clock jumps can delay recovery or cause earlier takeover. Lease expiry cannot stop an old process from continuing CPU or external work.

Start/success/abandonment seams are implemented solely for fencing and future execution. Attempt limits, retry eligibility, handler result handling and autonomous watchdog reconciliation await Slices 4–5. Later handlers must reconcile ambiguous Start before any effect; `already_started` alone does not authorize re-execution. Outcomes do not guarantee exactly-once external effects. Histories grow indefinitely; no sustained capacity has been established.

## H. What to understand

**Epochs:** A owns shard 0 at epoch 1. Once it expires, B takes epoch 2. A's old completion token is rejected even if A resumes and believes it is still the owner. UUID plus epoch identifies an incarnation of ownership.

**Locked time checks:** A transaction begun at 12:00:00 may wait until 12:00:05. `now()` still reports transaction start. `clock_timestamp()` after acquiring the lock tests the actual deadline at validation; see [PostgreSQL time semantics](https://www.postgresql.org/docs/17/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT). Completion accepted before expiry can finish committing later, because takeover is serialized behind that same row lock.

**Commit ambiguity:** a network error after COMMIT can mean the write succeeded. Stable attempt IDs and the unique terminal let a fresh connection inspect what became durable. Retrying a handler merely because its completion reply was lost would be unsafe.

## I. Verify locally

Automated checks use disposable containers and synthetic data:

```powershell
cd C:\Users\Khang\pgHelm
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm build
pnpm exec vitest run tests/integration/leases.test.ts tests/integration/worker.test.ts --reporter=verbose
```

For the lease-only demo, first complete the [Slice 2 source setup](slice-2-smoke.md) and apply current migrations with `pnpm db:migrate`. In the synthetic local database, apply grants as the admin; create the demo login once:

```powershell
Get-Content -Raw infra/worker-role.sql | docker compose -f infra/compose.yaml -p pghelm exec -T postgres psql -U pghelm -d pghelm -v ON_ERROR_STOP=1
docker compose -f infra/compose.yaml -p pghelm exec -T postgres psql -U pghelm -d pghelm -v ON_ERROR_STOP=1 -c "CREATE ROLE pghelm_worker_demo LOGIN PASSWORD 'synthetic_worker_only'; GRANT pghelm_worker TO pghelm_worker_demo;"
```

In a fresh terminal without admin credentials (the command does not load `.env`):

```powershell
cd C:\Users\Khang\pgHelm
$env:WORKER_DATABASE_URL='postgresql://pghelm_worker_demo:synthetic_worker_only@127.0.0.1:55432/pghelm'
node dist/cli.js lease-worker 0
```

Expect acquired then renewal logs. Run the same command in another similarly configured terminal: it polls unavailable until release/expiry. Ctrl+C drains and releases the first lease. No jobs are executed. The scripted tests simulate Node's signal event over IPC on Windows; that does not prove POSIX signal delivery. A manually operated Compose walkthrough is separate from the automated CLI evidence.

## J. Current status

- Complete and tested: Slice 3 implementation and full 126-test regression on disposable PostgreSQL; typecheck, lint and build pass.
- Independent Codex Standards review: zero findings. Spec review: no implementation defects; final evidence/inspection closeout required. Both were static reviews, not test execution.
- Complete: Claude approved inspected snapshot `7644d20` after repair, with full response/coverage/limits in the review log. Only README/report/log closeout text changed afterward; product/tests/evidence are unchanged. No unresolved material finding remains.
- Not exercised: manual Compose walkthrough, POSIX signal delivery, production failover or comparative performance. Windows automated shutdown raises the Node signal event over IPC.
- Verification covers the committed candidate; main's pre-existing package manifest/lockfile edits are outside this verification.
- Deferred: handlers, retries, watchdog, telemetry dashboards, retention and comparative benchmarks.

## K. Next slice proposal

Slice 4 will add a deterministic handler registry and bounded attempt/retry policy using these durable seams, then test crash-before/after-effect simulations. Expected files include a new migration extending outcomes/retry state, worker/handler logic and real fault tests. It must distinguish a durable start intent from logic that actually ran. Do not begin until this slice passes its gates and the user approves.

**STOP — Awaiting approval for the next slice.**
