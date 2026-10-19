# Slice 0 review history

Append-only dispositions and evidence. This log reports review coverage; approval of a design is not runtime proof or user authorization for Slice 1.

## 2026-10-18 — Setup

- Host/coordinator/builder: Codex. Scope: Slice 0 documents only.
- Independent architecture reviewer: Claude through installed Claudex Loop 2.1.0 runner, configured CLI model (no override requested).
- Source auditor: separate Codex subagent in `C:\Users\Khang\pw\pghelm-source-audit`.
- Claude worktree: `C:\Users\Khang\pw\pghelm-claude-qa`.
- Plan: `docs/slice-0.md`. Log: `docs/review-log.md`.
- Maximum plan rounds: 5. Future implementation repair rounds: 2; final inspection rounds: 2. Inspection is on.
- Baseline: `4a813ec` (documentation scope and build-entry Ponytail contract).
- Ponytail applies at every build/repair/review entry. No executable build hooks exist in Slice 0.
- User authorized repository creation, isolated agents, commits through implement skill, and Slice 0. Private GitHub repo created and linked. No authorization inferred for Slice 1.
- Model identity, result path, plan hash, findings, dispositions and final checks will be appended when observed. Raw CLI diagnostics stay outside Git.

## 2026-10-18 — Source audit and two-axis review of 2a787ae

User selected baseline `4a813ec291e19b7dc29b4832db0592f2e558a655`. Reviewed `git diff 4a813ec...2a787ae`; commit list: `2a787ae docs: propose PgQue worker architecture and Slice 1 proof gates`.

### Standards

Independent Codex source/standards agent in the source-audit worktree found no procedural scope violation or warranted code-smell finding. One material model inconsistency: the proposed job-to-shard FK takes KEY SHARE, which conflicts with the proposed FOR UPDATE coordination lock despite the assertion that dispatch takes no shard locks. Disposition: **accepted**; use FOR NO KEY UPDATE only while referenced shard keys remain immutable, document implicit FK locks, and require a two-connection compatibility test in Slice 3. This is a design correction, not a runtime-reproduced bug.

The source audit checked final definitions in pinned `sql/pgque.sql`: receive 5342–5383, normal subscription lock/reuse 5766/5802–5804, final ack 5906–5932, registration 1840–1876, snapshot selection 325–429, ticker thresholds 734–789, maintenance 5254–5310, rotation horizon/NOWAIT 909–946, separate step2 974–985, native retries 5417–5454, cooperative warnings 6664–6677. No DB tests executed.

### Spec

Independent Codex spec agent in `C:\Users\Khang\pw\pghelm-spec-audit` found all substantive Slice 0 deliverables present, no unauthorized scaffolding, and runtime claims appropriately unverified. Two reporting gaps in that snapshot: explicit command exit codes absent; observed Claude review evidence pending. Disposition: **accepted**; append executed probe results below and actual Claude result after completion. These findings do not authorize Slice 1.

Counts at reviewed snapshot: Standards 1 material model issue; Spec 2 reporting gaps. Findings are kept on separate axes. The code-review skill's issue-tracker setup is absent in this new repo; the supplied master prompt is the spec source. `/setup-matt-pocock-skills` can establish tracker integration for later ticket-based work; it is not needed to locate this spec.

Additional coordinator checks: Windows autocrlf changed installer bytes, so distinguish canonical LF Git-blob hash from local CRLF checkout hash. Also constrain engine order sequence to CACHE 1 NO CYCLE, allocated only inside serialized dispatch; cross-session sequence caching would otherwise break the proposed numeric progress ordering. Both corrections require review of the revised plan.

## 2026-10-18 — Executed final environment probes

Raw local evidence: `C:\Users\Khang\tmp\pghelm-slice0-probes.json`. All entries below were rerun and exit codes observed against documentation commit 2a787ae; no runtime application tests exist.

| Command | Exit | Observed output |
|---|---|---|
| `git --version` | 0 | git version 2.55.0.windows.3 |
| `gh --version` | 0 | gh version 2.100.0 (2026-09-03) |
| `node --version` | 0 | v24.21.0 |
| `pnpm --version` | 0 | 9.15.9 |
| `docker version --format '{{.Server.Version}}'` | 0 | 29.7.2 |
| `docker compose version` | 0 | Docker Compose version v5.5.1 |
| `psql --version` | 0 | psql (PostgreSQL) 18.6 |
| `python --version` | 0 | Python 3.14.7 |
| `git -C C:\Users\Khang\pgHelm diff --check 4a813ec...HEAD` | 0 | No whitespace errors |
| `git -C C:\Users\Khang\pgHelm status --short` | 0 | Empty at 2a787ae |
| `gh repo view mizuharaa/pgHelm --json url,isPrivate,defaultBranchRef` | 0 | private=true; main; https://github.com/mizuharaa/pgHelm |

Exploratory command corrections: initial `git rev-parse` from home correctly failed because home is not a repo; initial repo lookup correctly reported pgHelm absent. One diagnostic read used the artifact parent instead of its generated child directory and failed; corrected to `claudex-pz01_t4r`. One Python `-c` checksum probe hit Windows argument-quote stripping; rerun via literal stdin succeeded. None is an engine test failure or a claimed pass.

## 2026-10-18 — Claude round 1: REVISE

Runner result: `C:\Users\Khang\tmp\pghelm-claudex-review-1\claudex-pz01_t4r\result.json`. Completed, exit 0, verdict REVISE; observed model `claude-opus-5-5`, CLI 2.1.302; no requested model override and no permission denials. Session `4029ba4b-0a33-423d-8a8c-0a8193944c49`. Reviewed QA-worktree plan SHA256 `0044cbeec7e2577e0811b1d73f03f8330565f5ee44d8b131802ea58480c3c997d`, commit 2a787ae. Reviewer source coverage and limitations are preserved in the full response below.

Host dispositions, all accepted as corrections or focused tests:

| Finding | Disposition |
|---|---|
| F1 malformed installer/image digests | Corrected transcription errors; recorded canonical LF plus actual CRLF hash. Re-ran registry inspection, parsed exact digest, asserted 64 hex chars. Raw image metadata at `C:\Users\Khang\tmp\pghelm-postgres-image-inspect.txt`. |
| F2 FK KEY SHARE / FOR UPDATE conflict | Changed coordination to NO KEY UPDATE on immutable referenced keys; one shard per TX; added compatibility test and future multi-shard lock order. Independently accepted by Codex standards re-review. |
| F3 possible EvalPlanQual joined-tick error | Source-derived hypothesis, not established defect. Added separate-statement transaction advisory gate before receive; characterize bare API race and prove gated behavior in S1-08. No blanket retry of corruption errors. |
| F4 deterministic poison-batch stall | Explicit preclassification of existing and within-batch identities and jsonb-incompatible strings; quarantine expected malformed events; bounded same-batch deterministic failure halts visibly. Added Slice 2 cases. |
| F5 sequence caching | CACHE 1 NO CYCLE, forbid preallocation/reseed, metadata and reconnect/order tests. Independently accepted by standards re-review. |
| F6 maintenance admin power | Explicit trusted pgque_admin maintenance principal and separated credentials; documented least-privilege exception. Avoided adding four wrappers before demonstrated need. S1-10 checks actual powers. |
| F7 advisory locks don't span databases | Same-client single-transaction migrations; one fixture DB per suite/container; cross-database installer tests sequential; concurrent installer test same DB only. |
| F8 rotation silently skips conflict | Correct S1-09 to assert return 0/unchanged overdue rotation; separate lock-timeout test on queue-row waiting path. |
| F9 pending review/probe records | Explicit exit-code probe table and this observed review record now exist. |
| F10 acquisition scan stalls | Bounded candidate discovery uses NO KEY UPDATE SKIP LOCKED, fresh-time revalidation and one shard/TX; owned-shard transitions keep bounded waiting. |

Additional observed document check: Python stdin assertions exited 0 and printed `PASS: documentation-only tracked files; A-K sections; 10 Slice 1 gates; balanced code fences; local Markdown links resolve`. This establishes artifact structure only, not design correctness. Reviewer identified real hash transcription errors despite the underlying tool probes succeeding; source/provenance claims must be checked byte-for-byte.

### Full Claude round 1 response

```json
{
  "verdict": "REVISE",
  "summary": "I checked the plan against the pinned PgQue v0.2.2 checkout, and most of its PgQue claims match the source. These hold: receive/ack/finish_batch semantics, the 54000 overflow error, NULL disabling the ceiling, rejection of zero or negative limits, the empty-batch auto-finish, register_consumer_at starting at the latest tick, snapshot-based batch membership, maint() skipping step 2 and VACUUM, a separate maint_retry_events schedule, and the ticker's NOTIFY. The commit SHA also matches .git/shallow and the v0.2.2 tag.\n\nThe plan still needs revision. Both recorded pins are malformed. Several mechanisms the plan relies on behave differently from what it assumes:\n- FK locks conflict with the proposed shard row locks.\n- A second concurrent dispatcher can hit an EvalPlanQual recheck that raises an error.\n- A deterministic constraint failure can stall the batch for good.\n- The job-order sequence needs to be pinned to CACHE 1.\n- The maintenance role has full PgQue admin rights.\n- Advisory locks only apply within one database.\n- Rotation lock conflicts are skipped silently.\n\nNone of this is a fundamental flaw in the architecture; each item can be fixed in the document before approval.",
  "findings": [
    {
      "id": "F1-pin-digests-malformed",
      "severity": "high",
      "path": "docs/slice-0.md",
      "evidence": "Lines 17â€“18. The PgQue installer SHA256 `0e33130bâ€¦49c3772` is 63 hex characters (the regex `0e33130b[0-9a-f]{55}` matches, so 8+55=63). The postgres image digest `sha256:3645570câ€¦b038826` is 65 hex characters (`sha256:[0-9a-f]{64}` followed by a backtick does not match). A valid SHA-256 is exactly 64 characters, so neither value can be what was actually measured. The plan nonetheless says 'Hash measured on downloaded release checkout', and S1-01 ('installer hash match') and Testcontainers 'uses exact image digest' depend on these values. As written, Slice 1 would either fail or be 'fixed' by re-measuring whatever was downloaded, which defeats the point of a pin.",
      "fix": "Re-run Get-FileHash and `docker buildx imagetools inspect`, then paste the complete 64-character values. Add a format check (64 hex characters) to SHA256SUMS and to the config loader. Record the raw command output in review-log.md."
    },
    {
      "id": "F2-fk-keyshare-vs-shard-for-update",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "Section D says `job` will get a 'shard FK once shard schema exists', and ADR-002 says to 'Acquire `SELECT ... FOR UPDATE` on the shard' and that 'dispatch does not take shard locks'. In PostgreSQL, an FK INSERT runs an RI check that takes FOR KEY SHARE on the referenced shard row, and FOR UPDATE conflicts with FOR KEY SHARE. So the dispatch transaction, while holding the PgQue consumer lock, blocks behind any worker finalizing that shard. In the other direction, worker start/finish/renewal blocks until the whole multi-event dispatch transaction commits. If any transition locks more than one shard (an acquire of C shards, or a watchdog scan), it can deadlock against dispatch, which takes KEY SHARE in batch order rather than shard-ID order. This contradicts the stated lock order and lets a dispatch stall turn into lease-renewal failures.",
      "fix": "Use `SELECT ... FOR NO KEY UPDATE` (or plain UPDATE of non-key columns) for every shard transition. FOR NO KEY UPDATE does not conflict with FK KEY SHARE. Alternatively, drop the jobâ†’shard FK and validate shard_id with a CHECK against the fixed range. State that multi-shard transitions lock shards in ascending shard_id order. Add a Slice 3 test where dispatch inserts into a shard that a worker holds."
    },
    {
      "id": "F3-concurrent-dispatcher-epq-error",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "PgQue's next_batch_custom (pgque.sql:5727â€“5766) runs `SELECT ... FROM subscription s ... LEFT JOIN tick t1 ON t1.tick_id = s.sub_last_tick ... FOR UPDATE OF s` under READ COMMITTED. Take dispatcher D2 blocked behind D1, where D1 then acks (sub_last_tick Xâ†’Y) and commits. D2's EvalPlanQual recheck pairs the new s row with the already-fetched t1 row for tick X. The join condition fails, the left join null-extends, prev_tick_id is NULL, and the function raises 'PgQ corruption: Consumer â€¦ does not see tick' (line 5798â€“5799). That is source-derived reasoning and has not been run. If it holds, S1-08's expectation that the 'second sees correct batch' is wrong, and the plan's claim that a concurrent replica simply 'serializes' misses that the waiter gets an alarming error.",
      "fix": "Before calling receive, take `pg_advisory_xact_lock(<queue/consumer key>)` in the dispatch transaction. It is transaction-scoped, so there is no session-affinity problem, and receive's statement snapshot is then taken after the previous dispatcher has committed. Otherwise, document the error and classify it as retryable. Change S1-08 to assert one of exactly two allowed outcomes, with no duplicate sink rows in either case."
    },
    {
      "id": "F4-deterministic-poison-batch-stall",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "Section G allows 'Every source gets durable accepted/duplicate/quarantine disposition **or entire TX rolls back**'. If classification relies on constraint errors (a UNIQUE scope/key or job_id violation, two events with the same key in one batch inserted as one multi-row statement, a CHECK failure, invalid UTF-8 or a jsonb cast error), the rollback is deterministic. PgQue then redelivers the same batch (sub_last_tick did not move), and the consumer is stuck permanently. The plan only describes stall handling and an operator path for oversized batches.",
      "fix": "Require classification before any write: look up existing source and job identities, dedupe within the batch in memory, and parse or validate in the application before inserting. Constraint violations then act as assertions, not as the classifier. Alternatively, use a per-event savepoint that turns a deterministic error into a quarantine row. Alert when the same batch_id is retried N times. Add Slice 2 tests for duplicate keys within one batch and for invalid encoding."
    },
    {
      "id": "F5-ingest-seq-sequence-cache",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "ADR-002: 'One transaction commits before the next can allocate job orderâ€¦ usable for a progress cursor.' If ingest_seq comes from a sequence with CACHE > 1, each session (a reconnected dispatcher, an accidental replica) pre-reserves a block of numbers. Session S1 could cache 1â€“10, then S2 commits 11, then S1 later commits 4. A worker whose progress has passed 11 seeks `ingest_seq > progress` and silently skips job 4, i.e. loses work. The plan never pins the sequence's cache or says how the number is allocated.",
      "fix": "Require `CACHE 1` (and no CYCLE) on the ingest_seq sequence, plus a migration test that checks pg_sequences.cache_size = 1. Alternatively, allocate from a single counter row updated inside the dispatch transaction. Add an invariant test that ingest_seq commit order equals numeric order across a dispatcher reconnect."
    },
    {
      "id": "F6-maintenance-role-is-pgque-admin",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "pgque.sql:4824/4832 revokes EXECUTE from PUBLIC and grants every function only to pgque_admin. maint_rotate_tables_step2 and maint_retry_events are not SECURITY DEFINER ('need admin access'). The ticker/maintenance role therefore has to be pgque_admin, which inherits reader and writer, has ALL on every pgque table and sequence, and can publish, ack, unsubscribe or reposition the dispatcher's consumer, and modify subscription rows directly. S1-10 promises distinct least-privilege producer/consumer/maintenance roles, but the plan does not say that the maintenance role is effectively all-powerful over PgQue.",
      "fix": "Document that the maintenance role equals pgque_admin, or add narrow SECURITY DEFINER wrappers (fixed search_path, owned by the installer) for ticker(), maint(), maint_retry_events() and maint_rotate_tables_step2(), granted to a dedicated scheduler role without pgque_admin membership. Make S1-10 assert that the scheduler role cannot call send/ack/subscribe/unsubscribe or write to pgque.subscription."
    },
    {
      "id": "F7-advisory-lock-database-scoped",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "Section K: 'transaction advisory lock for competing migration invocations', 'Each test gets an isolated database', and 'Serialize cluster-role installation where necessary'. Advisory lock tags include the database OID, so locks taken in different per-test databases never conflict. The PgQue installer's `create role pgque_*` (pgque.sql:4704â€“4715) runs cluster-wide, and concurrent installs can race on pg_authid. The plan also lets the installer run under a separate `psql` process, which would not hold the runner client's transaction advisory lock.",
      "fix": "Serialize role creation with a lock held in a fixed shared database (such as `postgres`), or pre-create the roles once per container before tests run in parallel. Require the installer to execute on the same client and transaction that holds the migration lock."
    },
    {
      "id": "F8-rotation-conflict-silently-skipped",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "S1-09 expects to 'force a test-only maintenance conflict and prove configured lock timeout yields visible failure'. maint_rotate_tables_step1 (pgque.sql:940â€“947) runs `lock table â€¦ nowait`/TRUNCATE and, on lock_not_available, returns 0 without error. Step 1 also returns 0 when a slow consumer is still on the old table (line 924â€“925). The main rotation conflict therefore never reaches lock_timeout and produces no visible failure.",
      "fix": "Rewrite S1-09 to expect a silent skip and to detect it through rotation-state monitoring (an alert on how far queue_switch_time + rotation_period has fallen behind). Keep lock_timeout assertions for the paths that really wait (the queue row FOR UPDATE and the tick DELETE)."
    },
    {
      "id": "F9-review-log-claim-unbacked",
      "severity": "low",
      "path": "docs/review-log.md",
      "evidence": "slice-0.md Section F says 'Fresh final probes record explicit exit codes in the review log', and Section J points to review-log.md for review status. review-log.md (lines 1â€“16) contains only setup notes; there are no probe commands, outputs, exit codes, plan hash or findings.",
      "fix": "Append the actual probe commands with their exit codes and the plan SHA256 to review-log.md before asking for approval, or reword Section F so it does not claim records that do not exist yet."
    },
    {
      "id": "F10-acquisition-scan-blocking",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "ADR-002 requires `SELECT ... FOR UPDATE` by shard ID with no time predicate, and the shard row says 'scan fixed shard set initially'. When several workers or watchdogs scan the 64 shards, each one waits in turn behind any shard row currently locked by finalization, recovery or (per F2) dispatch. That adds head-of-line latency for acquisition and recovery, which the bounded-pool claims in Slice 6 do not account for.",
      "fix": "For candidate discovery, use `FOR NO KEY UPDATE SKIP LOCKED` (scan, skip locked rows, then recheck with clock_timestamp() under the lock). Keep blocking locks only for transitions on a specific shard the worker already owns."
    }
  ],
  "coverage": [
    "Read the whole plan (docs/slice-0.md as supplied), plus AGENTS.md, README.md and docs/review-log.md in the review worktree.",
    "Confirmed the PgQue pin: C:\\Users\\Khang\\tmp\\pghelm-pgque-v0.2.2\\.git\\shallow and packed-refs (tag v0.2.2 points to dff3a906â€¦).",
    "Inspected pinned sql/pgque.sql: receive/ack/nack (5342â€“5477), next_batch_custom override (5657â€“5882), finish_batch override (5884â€“5934), register_consumer(_at) (1753â€“1879), batch_event_sql/get_batch_events (311â€“442, 2178â€“2214), ticker variants (655â€“824, 5127â€“5193), maint_retry_events/rotate step1/step2/maint_operations/tables_to_vacuum (826â€“1123), maint() (5254â€“5311), start() scheduling (4234â€“4314), ticker_loop (4140â€“4205), roles and grants (4700â€“4858), table DDL for tick/subscription (120â€“184), create_queue (1422â€“1511), dlq_replay (4982â€“5059), coop experimental comments (6658â€“6674), subscribe/unsubscribe wrappers (6964â€“6980).",
    "Checked the length and format of every hash and digest in the plan with regex.",
    "Confirmed the main checkout's origin remote in C:\\Users\\Khang\\pgHelm\\.git\\config.",
    "Confirmed that upstream LICENSE and NOTICE exist for the vendoring plan."
  ],
  "limitations": [
    "I could not run commands, so I did not recompute the installer SHA256, inspect the registry image digest, or check GitHub repo visibility. F1 rests only on value length and format.",
    "The EvalPlanQual outcome in F3 and the lock conflicts in F2 come from reading PostgreSQL semantics and the source; none of them was run against PG17.",
    "I did not look at the PgQue website docs, the external blog sources, or the upstream TypeScript client.",
    "No code, migrations or tests exist yet, so implementation-level findings are not possible. This review covers design and spec fidelity only.",
    "I did not review the cooperative-consumer code in depth beyond confirming it is marked experimental, since the plan excludes it from v1."
  ]
}
```

## 2026-10-18 - Claude round 2: REVISE; original ten findings closed

Result: `C:\Users\Khang\tmp\pghelm-claudex-review-2\claudex-fl7szk7v\result.json`. Exit 0; same session and observed model `claude-opus-5-5`. Reviewed commit 07dd8ef. Authoritative round-2 plan SHA256: `82d74599dff54cf51b8b852e615cca53cfa025b446c7d47f55bbd47e524ac0ff`.

R2-N1 accepted: PostgreSQL jsonb equality over original text is canonical; never JS reserialization. Savepoints quarantine expected conversion errors; exact-number and key-order/whitespace tests specified. Initial handler uses text; numeric schemas must declare exact-number handling.

R2-N2 accepted: earlier manually transcribed round-1 hash is erroneous historical text, superseded by this machine-copied binding. Authoritative round-1 plan SHA256: `0044cbeec7e2577e0811b1d73f03f8330565f5ee44d8b131802ea58480c3c97d`. Both actual result hashes pass a 64-hex assertion.

R2-N3 accepted: the earlier embedded round-1 response was incorrectly decoded with the Windows locale. Preserve it as historical evidence under this append-only log; the corrected authoritative JSON below supersedes that damaged copy. Both new responses are decoded explicitly as UTF-8 and serialized with ASCII escapes, preserving exact Unicode values.

R2-N4 accepted: Section I now includes a bytes-preserving Python subprocess hash command; Section F distinguishes checkout vs canonical hashes. Slice 1 plans .gitattributes with vendor/pgque/pgque.sql -text.

R2-N5 accepted: tests sharing a fixture DB run sequentially, use queue-specific ticker calls except explicit global tests, and stop background ticker/clients between tests. Test-internal connections remain deliberately concurrent for races.

### Corrected authoritative full Claude round 1 response

```json
{
  "verdict": "REVISE",
  "summary": "I checked the plan against the pinned PgQue v0.2.2 checkout, and most of its PgQue claims match the source. These hold: receive/ack/finish_batch semantics, the 54000 overflow error, NULL disabling the ceiling, rejection of zero or negative limits, the empty-batch auto-finish, register_consumer_at starting at the latest tick, snapshot-based batch membership, maint() skipping step 2 and VACUUM, a separate maint_retry_events schedule, and the ticker's NOTIFY. The commit SHA also matches .git/shallow and the v0.2.2 tag.\n\nThe plan still needs revision. Both recorded pins are malformed. Several mechanisms the plan relies on behave differently from what it assumes:\n- FK locks conflict with the proposed shard row locks.\n- A second concurrent dispatcher can hit an EvalPlanQual recheck that raises an error.\n- A deterministic constraint failure can stall the batch for good.\n- The job-order sequence needs to be pinned to CACHE 1.\n- The maintenance role has full PgQue admin rights.\n- Advisory locks only apply within one database.\n- Rotation lock conflicts are skipped silently.\n\nNone of this is a fundamental flaw in the architecture; each item can be fixed in the document before approval.",
  "findings": [
    {
      "id": "F1-pin-digests-malformed",
      "severity": "high",
      "path": "docs/slice-0.md",
      "evidence": "Lines 17\u201318. The PgQue installer SHA256 `0e33130b\u202649c3772` is 63 hex characters (the regex `0e33130b[0-9a-f]{55}` matches, so 8+55=63). The postgres image digest `sha256:3645570c\u2026b038826` is 65 hex characters (`sha256:[0-9a-f]{64}` followed by a backtick does not match). A valid SHA-256 is exactly 64 characters, so neither value can be what was actually measured. The plan nonetheless says 'Hash measured on downloaded release checkout', and S1-01 ('installer hash match') and Testcontainers 'uses exact image digest' depend on these values. As written, Slice 1 would either fail or be 'fixed' by re-measuring whatever was downloaded, which defeats the point of a pin.",
      "fix": "Re-run Get-FileHash and `docker buildx imagetools inspect`, then paste the complete 64-character values. Add a format check (64 hex characters) to SHA256SUMS and to the config loader. Record the raw command output in review-log.md."
    },
    {
      "id": "F2-fk-keyshare-vs-shard-for-update",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "Section D says `job` will get a 'shard FK once shard schema exists', and ADR-002 says to 'Acquire `SELECT ... FOR UPDATE` on the shard' and that 'dispatch does not take shard locks'. In PostgreSQL, an FK INSERT runs an RI check that takes FOR KEY SHARE on the referenced shard row, and FOR UPDATE conflicts with FOR KEY SHARE. So the dispatch transaction, while holding the PgQue consumer lock, blocks behind any worker finalizing that shard. In the other direction, worker start/finish/renewal blocks until the whole multi-event dispatch transaction commits. If any transition locks more than one shard (an acquire of C shards, or a watchdog scan), it can deadlock against dispatch, which takes KEY SHARE in batch order rather than shard-ID order. This contradicts the stated lock order and lets a dispatch stall turn into lease-renewal failures.",
      "fix": "Use `SELECT ... FOR NO KEY UPDATE` (or plain UPDATE of non-key columns) for every shard transition. FOR NO KEY UPDATE does not conflict with FK KEY SHARE. Alternatively, drop the job\u2192shard FK and validate shard_id with a CHECK against the fixed range. State that multi-shard transitions lock shards in ascending shard_id order. Add a Slice 3 test where dispatch inserts into a shard that a worker holds."
    },
    {
      "id": "F3-concurrent-dispatcher-epq-error",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "PgQue's next_batch_custom (pgque.sql:5727\u20135766) runs `SELECT ... FROM subscription s ... LEFT JOIN tick t1 ON t1.tick_id = s.sub_last_tick ... FOR UPDATE OF s` under READ COMMITTED. Take dispatcher D2 blocked behind D1, where D1 then acks (sub_last_tick X\u2192Y) and commits. D2's EvalPlanQual recheck pairs the new s row with the already-fetched t1 row for tick X. The join condition fails, the left join null-extends, prev_tick_id is NULL, and the function raises 'PgQ corruption: Consumer \u2026 does not see tick' (line 5798\u20135799). That is source-derived reasoning and has not been run. If it holds, S1-08's expectation that the 'second sees correct batch' is wrong, and the plan's claim that a concurrent replica simply 'serializes' misses that the waiter gets an alarming error.",
      "fix": "Before calling receive, take `pg_advisory_xact_lock(<queue/consumer key>)` in the dispatch transaction. It is transaction-scoped, so there is no session-affinity problem, and receive's statement snapshot is then taken after the previous dispatcher has committed. Otherwise, document the error and classify it as retryable. Change S1-08 to assert one of exactly two allowed outcomes, with no duplicate sink rows in either case."
    },
    {
      "id": "F4-deterministic-poison-batch-stall",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "Section G allows 'Every source gets durable accepted/duplicate/quarantine disposition **or entire TX rolls back**'. If classification relies on constraint errors (a UNIQUE scope/key or job_id violation, two events with the same key in one batch inserted as one multi-row statement, a CHECK failure, invalid UTF-8 or a jsonb cast error), the rollback is deterministic. PgQue then redelivers the same batch (sub_last_tick did not move), and the consumer is stuck permanently. The plan only describes stall handling and an operator path for oversized batches.",
      "fix": "Require classification before any write: look up existing source and job identities, dedupe within the batch in memory, and parse or validate in the application before inserting. Constraint violations then act as assertions, not as the classifier. Alternatively, use a per-event savepoint that turns a deterministic error into a quarantine row. Alert when the same batch_id is retried N times. Add Slice 2 tests for duplicate keys within one batch and for invalid encoding."
    },
    {
      "id": "F5-ingest-seq-sequence-cache",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "ADR-002: 'One transaction commits before the next can allocate job order\u2026 usable for a progress cursor.' If ingest_seq comes from a sequence with CACHE > 1, each session (a reconnected dispatcher, an accidental replica) pre-reserves a block of numbers. Session S1 could cache 1\u201310, then S2 commits 11, then S1 later commits 4. A worker whose progress has passed 11 seeks `ingest_seq > progress` and silently skips job 4, i.e. loses work. The plan never pins the sequence's cache or says how the number is allocated.",
      "fix": "Require `CACHE 1` (and no CYCLE) on the ingest_seq sequence, plus a migration test that checks pg_sequences.cache_size = 1. Alternatively, allocate from a single counter row updated inside the dispatch transaction. Add an invariant test that ingest_seq commit order equals numeric order across a dispatcher reconnect."
    },
    {
      "id": "F6-maintenance-role-is-pgque-admin",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "pgque.sql:4824/4832 revokes EXECUTE from PUBLIC and grants every function only to pgque_admin. maint_rotate_tables_step2 and maint_retry_events are not SECURITY DEFINER ('need admin access'). The ticker/maintenance role therefore has to be pgque_admin, which inherits reader and writer, has ALL on every pgque table and sequence, and can publish, ack, unsubscribe or reposition the dispatcher's consumer, and modify subscription rows directly. S1-10 promises distinct least-privilege producer/consumer/maintenance roles, but the plan does not say that the maintenance role is effectively all-powerful over PgQue.",
      "fix": "Document that the maintenance role equals pgque_admin, or add narrow SECURITY DEFINER wrappers (fixed search_path, owned by the installer) for ticker(), maint(), maint_retry_events() and maint_rotate_tables_step2(), granted to a dedicated scheduler role without pgque_admin membership. Make S1-10 assert that the scheduler role cannot call send/ack/subscribe/unsubscribe or write to pgque.subscription."
    },
    {
      "id": "F7-advisory-lock-database-scoped",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "Section K: 'transaction advisory lock for competing migration invocations', 'Each test gets an isolated database', and 'Serialize cluster-role installation where necessary'. Advisory lock tags include the database OID, so locks taken in different per-test databases never conflict. The PgQue installer's `create role pgque_*` (pgque.sql:4704\u20134715) runs cluster-wide, and concurrent installs can race on pg_authid. The plan also lets the installer run under a separate `psql` process, which would not hold the runner client's transaction advisory lock.",
      "fix": "Serialize role creation with a lock held in a fixed shared database (such as `postgres`), or pre-create the roles once per container before tests run in parallel. Require the installer to execute on the same client and transaction that holds the migration lock."
    },
    {
      "id": "F8-rotation-conflict-silently-skipped",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "S1-09 expects to 'force a test-only maintenance conflict and prove configured lock timeout yields visible failure'. maint_rotate_tables_step1 (pgque.sql:940\u2013947) runs `lock table \u2026 nowait`/TRUNCATE and, on lock_not_available, returns 0 without error. Step 1 also returns 0 when a slow consumer is still on the old table (line 924\u2013925). The main rotation conflict therefore never reaches lock_timeout and produces no visible failure.",
      "fix": "Rewrite S1-09 to expect a silent skip and to detect it through rotation-state monitoring (an alert on how far queue_switch_time + rotation_period has fallen behind). Keep lock_timeout assertions for the paths that really wait (the queue row FOR UPDATE and the tick DELETE)."
    },
    {
      "id": "F9-review-log-claim-unbacked",
      "severity": "low",
      "path": "docs/review-log.md",
      "evidence": "slice-0.md Section F says 'Fresh final probes record explicit exit codes in the review log', and Section J points to review-log.md for review status. review-log.md (lines 1\u201316) contains only setup notes; there are no probe commands, outputs, exit codes, plan hash or findings.",
      "fix": "Append the actual probe commands with their exit codes and the plan SHA256 to review-log.md before asking for approval, or reword Section F so it does not claim records that do not exist yet."
    },
    {
      "id": "F10-acquisition-scan-blocking",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "ADR-002 requires `SELECT ... FOR UPDATE` by shard ID with no time predicate, and the shard row says 'scan fixed shard set initially'. When several workers or watchdogs scan the 64 shards, each one waits in turn behind any shard row currently locked by finalization, recovery or (per F2) dispatch. That adds head-of-line latency for acquisition and recovery, which the bounded-pool claims in Slice 6 do not account for.",
      "fix": "For candidate discovery, use `FOR NO KEY UPDATE SKIP LOCKED` (scan, skip locked rows, then recheck with clock_timestamp() under the lock). Keep blocking locks only for transitions on a specific shard the worker already owns."
    }
  ],
  "coverage": [
    "Read the whole plan (docs/slice-0.md as supplied), plus AGENTS.md, README.md and docs/review-log.md in the review worktree.",
    "Confirmed the PgQue pin: C:\\Users\\Khang\\tmp\\pghelm-pgque-v0.2.2\\.git\\shallow and packed-refs (tag v0.2.2 points to dff3a906\u2026).",
    "Inspected pinned sql/pgque.sql: receive/ack/nack (5342\u20135477), next_batch_custom override (5657\u20135882), finish_batch override (5884\u20135934), register_consumer(_at) (1753\u20131879), batch_event_sql/get_batch_events (311\u2013442, 2178\u20132214), ticker variants (655\u2013824, 5127\u20135193), maint_retry_events/rotate step1/step2/maint_operations/tables_to_vacuum (826\u20131123), maint() (5254\u20135311), start() scheduling (4234\u20134314), ticker_loop (4140\u20134205), roles and grants (4700\u20134858), table DDL for tick/subscription (120\u2013184), create_queue (1422\u20131511), dlq_replay (4982\u20135059), coop experimental comments (6658\u20136674), subscribe/unsubscribe wrappers (6964\u20136980).",
    "Checked the length and format of every hash and digest in the plan with regex.",
    "Confirmed the main checkout's origin remote in C:\\Users\\Khang\\pgHelm\\.git\\config.",
    "Confirmed that upstream LICENSE and NOTICE exist for the vendoring plan."
  ],
  "limitations": [
    "I could not run commands, so I did not recompute the installer SHA256, inspect the registry image digest, or check GitHub repo visibility. F1 rests only on value length and format.",
    "The EvalPlanQual outcome in F3 and the lock conflicts in F2 come from reading PostgreSQL semantics and the source; none of them was run against PG17.",
    "I did not look at the PgQue website docs, the external blog sources, or the upstream TypeScript client.",
    "No code, migrations or tests exist yet, so implementation-level findings are not possible. This review covers design and spec fidelity only.",
    "I did not review the cooperative-consumer code in depth beyond confirming it is marked experimental, since the plan excludes it from v1."
  ]
}
```

### Full Claude round 2 response

```json
{
  "verdict": "REVISE",
  "summary": "All ten round-1 findings are closed in this revision.\n- **F1:** each of the three digests on lines 17\u201318 is now exactly 64 hex characters. I could not recompute them myself.\n- **F2:** shard locks now use FOR NO KEY UPDATE with immutable shard keys, and there is a test for schema changes that would upgrade the lock mode.\n- **F3:** the plan now takes a separate-statement `pg_try_advisory_xact_lock` gate before receive, and S1-08 first characterizes the ungated race instead of assuming its outcome. PgQue itself uses no advisory locks, so the reserved key cannot collide with it. The underlying EvalPlanQual behavior is still unverified.\n- **F4:** events are classified before insert, with a halt after three failures on the same batch.\n- **F5:** the ingest sequence is CACHE 1 NO CYCLE.\n- **F6:** the maintenance login is documented as a trusted pgque_admin principal, with no least-privilege claim.\n- **F7:** installation runs on the same client inside the lock, and cross-database installs run one at a time.\n- **F8:** S1-09 now expects the NOWAIT skip to return 0.\n- **F9:** the probe table with exit codes is now in the review log.\n- **F10:** candidate discovery uses SKIP LOCKED, one shard per transaction.\n\nThe corrections introduced one medium defect: the new application-side envelope comparison has no defined equality rule, so two payloads that actually differ can be merged as duplicates. The other new findings are low: an error in the review-log provenance record, mojibake in the archived response, verification commands that still give only the checkout-dependent hash, and test isolation when tests share a fixture database. All are small edits to the documents.",
  "findings": [
    {
      "id": "R2-N1-lossy-envelope-equality",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "Section C (added for F4) says to 'parse/validate in the application, compare bounded existing-identity lookups' and that an 'equal canonical envelope maps to the same job', while a 'differing\u2026 payload is quarantined'. Nothing defines what equality means. If the comparison runs on JavaScript values from JSON.parse, numbers beyond 2^53 collapse together: payloads {\"amount\":9007199254740993} and {\"amount\":9007199254740992} compare equal, so a conflicting producer retry is linked as a verified duplicate instead of being quarantined. That breaks Invariant 2 without any error. The same thing happens if the stored jsonb is written by re-serializing the parsed object, which also loses precision. PostgreSQL jsonb, by contrast, compares numerics exactly and treats key order and whitespace as insignificant, so application and database equality can disagree in both directions.",
      "fix": "Define envelope equality as PostgreSQL jsonb equality. Pass the raw text as a parameter cast with `$n::jsonb` (never `JSON.stringify` of a parsed object) and compare it to the stored payload in SQL. Alternatively, require a lossless parser and canonicalizer in the application. Add a Slice 2 case where two envelopes differ only beyond 2^53, and another where they differ only in key order or whitespace."
    },
    {
      "id": "R2-N2-review-log-plan-hash-malformed",
      "severity": "low",
      "path": "docs/review-log.md",
      "evidence": "Line 58 records the reviewed plan as SHA256 `0044cbeec7e2577e0811b1d73f03f8330565f5ee44d8b131802ea58480c3c997d`. That is 65 hex characters: grep for ``SHA256 `[0-9a-f]{64}` `` finds nothing. The round-1 hash supplied to the reviewer was `\u20260c3c97d`. This is the same transcription error as F1, in the record meant to tie the review to the exact plan bytes. Line 75 itself says provenance must be checked byte for byte.",
      "fix": "Paste the round-1 plan SHA256 copied directly from the tool output, and record this round's hash (82d74599\u2026) the same way. Add the 64-hex check already proposed for SHA256SUMS to the document-structure check that printed PASS."
    },
    {
      "id": "R2-N3-archived-response-mojibake",
      "severity": "low",
      "path": "docs/review-log.md",
      "evidence": "The section 'Full Claude round 1 response' (lines 79\u2013171) contains `\u00e2\u20ac\u201c`, `\u00e2\u20ac\u00a6`, `\u00e2\u2020\u2019` and `X\u00e2\u2020\u2019Y` where the original had en dashes, ellipses and arrows. UTF-8 was decoded as CP1252 and then saved again, so the archive is not the exact response that was received, even though the log claims to include the 'full prior response'.",
      "fix": "Write the result.json content into the log as UTF-8 without transcoding (for example, in PowerShell use Get-Content -Encoding utf8 or copy the raw bytes), or link to the raw file with its SHA256 rather than re-embedding it."
    },
    {
      "id": "R2-N4-verification-commands-checkout-hash",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "Line 17 makes the canonical pin the Git-blob LF hash (`1f96dde1\u2026`, from `git show HEAD:sql/pgque.sql`). Section F still lists only `Get-FileHash ...\\sql\\pgque.sql` with 'Exact hash listed above', and Section I's self-verification runs `(Get-FileHash ...pgque.sql).Hash` while expecting the 'exact PgQue pin/hash'. On disk that command returns the CRLF checkout hash. Its value depends on the reader's core.autocrlf setting, and it never reproduces the canonical pin that Slice 1 will vendor.",
      "fix": "Add the canonical-hash command to Sections F and I: hash the bytes of `git -C <checkout> show HEAD:sql/pgque.sql` without passing them through PowerShell string conversion, or use `git cat-file blob` piped to a file and then Get-FileHash. Label the Get-FileHash result as checkout-dependent. Slice 1 should add `.gitattributes` with `vendor/pgque/pgque.sql -text` so that the 'enforce LF' requirement holds in pgHelm's own Windows checkouts."
    },
    {
      "id": "R2-N5-shared-fixture-db-global-functions",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "Section K now uses 'one migrated fixture database and per-test isolated queues' per suite. Several functions the tests use act on every queue at once. `pgque.ticker()` with no argument ticks all queues (pgque.sql:798\u2013823), and `maint_rotate_tables_step2()` updates every queue (983\u2013985). The dispatch gate is a single 'reserved pair of integer keys for this one pipeline'. If tests sharing a database run concurrently (for example, Vitest's concurrent mode), a global ticker() call from one test inserts ticks on another test's queue and moves the batch boundaries that S1-03/S1-05 rely on. Gated S1-08 tests could also contend on the same advisory key, and that contention would look like the gate's 'false/backoff' result.",
      "fix": "In tests, call `pgque.ticker(queue_name)` or `force_tick(queue_name)` for the test's own queue, and derive the dispatch gate key from the queue or pipeline name. Run tests that need the global ticker() or step2 sequentially, or in their own database. State that tests within a shared fixture database do not run concurrently unless they avoid these global functions."
    }
  ],
  "coverage": [
    "Read the revised plan (as supplied; hash 82d74599\u2026) and the current docs/review-log.md in full, including the host dispositions and the archived round-1 response.",
    "Checked digest formats with regex: the installer canonical hash, the installer CRLF hash and the image digest in slice-0.md are each exactly 64 hex characters; the review-log plan hash is 65.",
    "Checked each F1\u2013F10 disposition against the revised text: ADR-002 (gate, CACHE 1, NO KEY UPDATE, SKIP LOCKED), Section C (preclassification and the halt after three failures), ADR-003 (pgque_admin trust), Section K (same-client install, database scope of advisory locks, S1-08/S1-09/S1-10).",
    "Re-inspected the pinned pgque.sql: no advisory-lock use anywhere (so no key collision with the gate); the no-argument ticker() acts on all queues (798\u2013823); step2 updates all queues (983\u2013985); earlier inspections of next_batch_custom, finish_batch, rotation and grants are still valid."
  ],
  "limitations": [
    "I could not run commands, so I did not recompute the canonical LF hash, the CRLF hash or the registry image digest. Only their format was checked. The coordinator's raw evidence files under C:\\Users\\Khang\\tmp were not opened.",
    "F3's EvalPlanQual behavior, and whether the advisory gate prevents it, remain source-derived; S1-08 is the planned runtime check.",
    "Lock-mode compatibility (NO KEY UPDATE versus FK KEY SHARE) and SKIP LOCKED behavior are based on PostgreSQL documentation and have not been executed.",
    "No code, migrations or tests exist, so this is a design and spec review only. I did not re-examine external web sources."
  ]
}
```

## 2026-10-18 - Claude round 3: APPROVED (design only)

Result: `C:\Users\Khang\tmp\pghelm-claudex-review-3\claudex-_m_er8js\result.json`. Completed, exit 0; observed model `claude-opus-5-5`; same reviewer session. Reviewed commit `21a9481`. Authoritative reviewed plan SHA256: `fd07fd7b587ed46cc60179ffb0b04b3775cfc8d0dffa9fd9a545f8ffc0157311`.

All ten round-1 and five round-2 findings are closed. No unresolved material design defect reported. Three low-priority clarifications are accepted as mandatory inputs to the Slice 2 plan, not runtime-verified fixes:

- R3-N1: identify recurring poison batches by stable tick window or source-event set, not newly allocated batch_id. Test three rollbacks with changing batch IDs and stable halt key. The reviewer corrected its own round-1 suggestion.
- R3-N2: confirm an explicit expected-conversion SQLSTATE allowlist on PG17, including malformed JSON/Unicode, numeric range and deep nesting. Timeouts, serialization/deadlock, resource exhaustion and connection errors roll back the entire batch; never quarantine merely because infrastructure failed.
- R3-N3: validation savepoints contain only casts/comparisons/lookups. Release or roll back and release each savepoint before top-level receipt/job INSERTs; verify no subtransaction overflow at maximum batch size.

Rounds used: 3 of 5. Source audit and Standards/Spec reviews were independent read-only Codex agents in separate worktrees; final architecture review was Claude. No application build occurred, so no implementation inspection or runtime-test approval is claimed. The reviewed plan file remains unchanged after approval; only this evidence log is appended. Plan approval is bound to the QA worktree path/hash. A later implementation must validate approval in its chosen build checkout; user permission for Slice 1 is still required.

### Full Claude round 3 response

```json
{
  "verdict": "APPROVED",
  "summary": "Round-2 findings R2-N1 through R2-N5 are all closed.\n- **R2-N1:** Section C now defines envelope equality as PostgreSQL jsonb equality over the original text bound as `$n::jsonb`, and forbids storing or comparing a JS reserialization. Expected conversion errors are caught by per-event savepoints, and the tests cover differences beyond 2^53 and key-order/whitespace equivalence.\n- **R2-N2:** review-log.md lines 175 and 179 now record 64-hex plan hashes for round 2 (`82d74599\u2026`) and round 1 (`\u20260c3c97d`). The old 65-character value is explicitly kept as superseded history, which fits an append-only log.\n- **R2-N3:** the corrected round-1 copy and the new round-2 copy are ASCII-escaped JSON with no mojibake. The 14 non-ASCII lines that remain are the superseded historical copy.\n- **R2-N4:** Section F separates the checkout-dependent hash from the canonical one, and Section I adds a byte-preserving Python subprocess hash. Section K plans `vendor/pgque/pgque.sql -text` in .gitattributes. The three pins and Section I's expected value are each 64 hex characters.\n- **R2-N5:** tests that share a fixture database are explicitly sequential and use per-queue `ticker(queue_name)`.\n\nRound-1 F1\u2013F10 stay closed. F3's EvalPlanQual behavior is still unverified, by design, until S1-08.\n\nThe corrections introduced no material defects. I found three low-severity gaps in the new poison-batch and savepoint text, all one-sentence clarifications.\n- **Batch identity:** the halt after three same-batch failures should be keyed by tick window, not batch_id. My own round-1 fix suggested batch_id, which was wrong: PgQue assigns a new batch_id on every rolled-back retry.\n- **Expected errors:** the set of conversion errors that quarantine needs to be stated explicitly.\n- **Read-only savepoints:** savepoints should do no writes, to avoid subtransaction overflow.\n\nNone of these affects the architectural decision, so approval does not need another round. They can go into the Slice 2 plan.\n\nAll runtime properties remain UNVERIFIED, as the plan states. This approval covers the design only and does not authorize Slice 1. That decision is the user's.",
  "findings": [
    {
      "id": "R3-N1-same-batch-key-not-batch-id",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "Section C says 'after three consecutive same-batch failures stop polling that pipeline'. A rolled-back dispatch never retries under the same batch_id: next_batch_custom allocates `batch_id := nextval('pgque.batch_id_seq')` (pgque.sql:5863), sequences are non-transactional, and the `sub_batch` UPDATE (5871\u20135879) is rolled back. Every retry of the same poison tick window therefore gets a new batch_id. If 'same batch' means batch_id (which my round-1 F4 fix wrongly suggested), the counter never reaches three. The pipeline then fails and backs off indefinitely without the intended halt. The window itself is stable: the next tick after `sub_last_tick` is chosen deterministically (5807\u20135824).",
      "fix": "Define batch identity as the tick window `(prev_tick_id, tick_id)` from `pgque.get_batch_info(batch_id)` (pgque.sql:2790\u20132840, granted to pgque_reader at 4770), read in the same transaction before rollback, or as a fingerprint of the received msg_id set. Use the same key to report the 54000 oversize stall. Add a Slice 2 test where a forced failure repeats three times and the halt fires despite three different batch_ids."
    },
    {
      "id": "R3-N2-expected-conversion-sqlstates-unspecified",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "Section C: 'roll back that savepoint for expected input conversion errors (including unrepresentable strings and out-of-range numerics)\u2026 Unexpected DB failures still roll back the complete batch' and count toward the halt. Which errors count as expected is never listed. One example is deeply nested JSON: within the payload size bound, the jsonb parser raises stack-depth errors (SQLSTATE 54001) rather than 22P02. If 54001 is not on the allowlist, one trusted producer's legal-sized event halts the whole pipeline instead of being quarantined. A list that is too broad (for example, all class-22/54 codes, or 57014 statement timeout) would quarantine events because of transient database conditions.",
      "fix": "In Slice 2, state an explicit SQLSTATE allowlist for the savepoint, for example 22P02, 22P05, 22003 and 54001 (confirm against PG17 when running). Keep 57014, 40001/40P01, 53xxx and connection errors as whole-batch rollbacks. Add a deep-nesting case to the listed tests."
    },
    {
      "id": "R3-N3-savepoints-should-stay-read-only",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "Section C adds 'a per-event savepoint around raw text-to-jsonb validation/comparison', then inserts the quarantine receipt. If any write (a job or receipt INSERT) runs inside a per-event savepoint, each such subtransaction is assigned an XID. A batch of more than 64 written subtransactions overflows the per-backend subxid cache (PGPROC_MAX_CACHED_SUBXIDS = 64), and while the transaction is open, other sessions' snapshots must check pg_subtrans. This is a well-known PostgreSQL performance cliff that a batch ceiling in the hundreds would hit on every dispatch. Read-only savepoints do not get an XID.",
      "fix": "State that per-event savepoints contain only read-only casts, comparisons and lookups. Run all INSERTs (job, accepted, duplicate or quarantine receipts) at the top level after RELEASE or ROLLBACK TO. In Slice 2, assert with pg_stat_activity/pg_stat_get_backend_subxact (PG16+) that subxact_overflowed stays false for a maximum-size batch."
    }
  ],
  "coverage": [
    "Read the revised plan in full (as supplied, SHA256 fd07fd7b\u2026) and checked every R2-N1..N5 disposition against the new text in Sections C, D (`job` row), F, I and K.",
    "Read docs/review-log.md lines 170\u2013340: the round-2 disposition section, the corrected round-1 archive and the round-2 archive. Regex confirmed the authoritative plan hashes on lines 175/179 are 64 hex characters. Non-ASCII content is limited to the superseded historical copy.",
    "Regex confirmed that all digests in slice-0.md (lines 17, 18, 325) are 64 hex characters, and that Section I's expected canonical value matches the pin-table value.",
    "Re-inspected the pinned pgque.sql: batch_id allocation and the sub_batch update in next_batch_custom (5807\u20135879), get_batch_info output and grants (2790\u20132840, 4770). These are the basis for R3-N1.",
    "Checked that round-1 F1\u2013F10 closures still hold in this revision (gate, CACHE 1, NO KEY UPDATE, SKIP LOCKED, pgque_admin trust, same-client install, S1-08/09/10)."
  ],
  "limitations": [
    "I could not run commands. I did not recompute the canonical or CRLF installer hashes or the image digest, run the Section I Python command, or open the coordinator's raw evidence or result.json files. Hash checks are format and consistency only.",
    "The jsonb equality, savepoint, SQLSTATE and subtransaction-overflow points come from PostgreSQL semantics and were not run on PG17. F3's EvalPlanQual behavior remains untested until S1-08.",
    "I did not compare the archived JSON byte for byte against the original result.json files. I relied on the coordinator's stated exact-equality assertion plus visual inspection.",
    "No code, schema or tests exist; this is a design and spec review only."
  ]
}
```

### Final artifact verification

Executed Python stdin assertions confirmed: result is APPROVED with exit 0; reviewed SHA256 is 64 hex characters and matches actual QA-worktree bytes; main and QA Git blobs of docs/slice-0.md are identical. Earlier structure checks confirmed Markdown-only tracked files, A-K sections, ten Slice 1 gates, balanced code fences and resolving local links. Source/image digests were checked against actual Git blob/checkout bytes and registry output. These are documentation/provenance checks, not PostgreSQL tests.

Git push of documentation through 21a9481 exited 0; GitHub API returned 21a9481cc854c8dafd0c21c62fbd394f1e2ad3ca. Final review-log commit and push are verified in the host handoff. No typecheck, lint, integration, chaos, or benchmark result exists in this slice.
Claudex runner check --host codex --repo C:\Users\Khang\pw\pghelm-claude-qa --plan docs/slice-0.md --approval C:\Users\Khang\tmp\pghelm-claudex-review-3\claudex-_m_er8js\result.json: exit 0, observed: Approval matches the current plan. Final document assertions also exited 0.


## Slice 1 plan transfer review, round 1

Host/builder Codex, independent reviewer Claude; requested default model, observed claude-opus-5-5. Baseline 8326969. User Continue and parallel-build instruction authorize Slice 1 only. Additional Codex QA is read-only. Plan rounds max 5; build fix rounds max 2; fresh final inspections max 2. Raw artifacts: `C:\Users\Khang\tmp\pghelm-slice1-plan-review\claudex-kyjb4k99\result.json`. Review was renewed because approval was originally bound to the QA worktree. Implementation preparation overlapped this review; no claim that the earlier path-bound approval covered main.

Full response:

```json
{
  "verdict": "REVISE",
  "summary": "The supplied plan is byte-for-byte the same text as C:\\Users\\Khang\\pgHelm\\docs\\slice-0.md. I re-checked its PgQue claims against the pinned v0.2.2 sql/pgque.sql and they hold:\n- receive wraps next_batch and get_batch_events and raises 54000 on the (limit+1)th row (5342\u20135387).\n- An empty batch is finished automatically.\n- ack calls finish_batch, which returns 1 or 0 (5884\u20135934).\n- The subscription row is locked FOR UPDATE (5766).\n- register_consumer_at starts a new consumer at the latest existing tick and leaves an existing registration where it is (1840\u20131877).\n- maint() skips step2 and vacuum (5273\u20135278).\n- receive, ack and subscribe are granted to the reader role, and send to the writer role.\n- The installer contains no psql meta-commands and no transaction control outside function bodies, so running it on the same client is feasible.\n\nThe design still has material gaps that earlier rounds did not cover:\n- **Concurrent tickers:** PgQue's ticker(queue) takes no lock, and nothing in the plan limits the ticker/maintenance role to one instance across application processes.\n- **Repeated source identity:** the plan does not say what happens when a (source_generation, msg_id) that already has a receipt arrives again, and nothing detects a dropped and recreated queue.\n- **Lost Start commit reply:** the Start-intent transaction has no defined handling when the COMMIT reply is lost, and its stated preconditions omit the active-attempt and eligibility checks.\n\nLower-severity items:\n- The plan does not say that the dispatcher must COMMIT when receive returns no rows.\n- autovacuum is relied on but never asserted.\n- MultiXact cost from the foreign-key KEY SHARE locks combined with shard row updates is not on the measurement list.\n- The Slice 2 obligations from round 3 live only in the review log, while the plan's own text still uses the superseded \"same-batch\" wording.\n- The worktree inventory in the plan is inaccurate.\n\nNone of these needs the architecture rebuilt; each needs plan text and a test before approval.",
  "findings": [
    {
      "id": "S0R4-01-concurrent-ticker-instances",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "ADR-003 puts a ticker role inside 'One application with independent dispatcher, worker, watchdog and ticker roles'. It defaults 'ticker=2' per process, says 'a per-process bound is not a cluster-global connection cap', and C lists 'Parallel worker processes', 'Multiple watchdogs' and 'gated replicas'. The only serialization rule given is 'No overlapping calls for a task', which is per process.\n\nPinned pgque.ticker(text) (694\u2013796) reads pgque.queue with no FOR UPDATE and no advisory lock. It inserts a tick using nextval(queue_tick_seq), and the tick table defaults tick_snapshot to pg_current_snapshot() (line 140). Within that INSERT the snapshot is taken at statement start, before nextval runs, so two tickers in different processes can interleave:\n1. T1 takes snapshot S_early.\n2. T2 takes S_late and gets tick 10.\n3. T1 gets tick 11.\n\nThe tick IDs are now in the opposite order to the snapshots. The consumer reads window 9\u219210 (S_late) and then 10\u219211 (S_early): batch_event_sql's xip branch (378\u2013430) adds txids without a pg_visible_in_snapshot(cur) check. Window 11\u219212 then re-includes events committed between S_early and S_late, so they are delivered twice. This is derived from the source and has not been run, but nothing in the plan rules it out. Upstream pg_cron start() (4258\u20134302) runs exactly one ticker job.",
      "fix": "State that the ticker and maintenance roles are a single active instance per database. Enforce it in the database, not only per process: wrap each ticker(), maint(), maint_retry_events() and step2 call in a pg_try_advisory_xact_lock on a reserved key separate from the dispatch and migration keys, or allow only one designated scheduler process. Add an S1 test that runs two scheduler processes concurrently and asserts that tick_id order matches snapshot order and that no msg_id is delivered twice. Also make the dispatcher tolerate a redelivered msg_id (see S0R4-02)."
    },
    {
      "id": "S0R4-02-existing-source-identity-and-queue-recreation",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "Section C defines dispositions only for 'A new source tuple (source_generation, msg_id)'. The ingress_event row in Section D has PK (source_generation,msg_id) and 'One insert per source event in dispatch TX, including duplicates'. The plan never says what happens when a msg_id that already has a receipt is received again.\n\nThat can happen in three ways:\n- Operator repositioning: register_consumer_at with a tick resets sub_last_tick (1846\u20131854) and is granted to pgque_reader (4794).\n- Duplicate delivery from concurrent tickers (S0R4-01).\n- A queue dropped and recreated while the configured source_generation is unchanged: the new queue gets a new queue_id and a new event sequence, so msg_ids restart.\n\nIf the implementation inserts a receipt, the PK violation rolls back the batch every time and the pipeline halts after three tries (permanent stall). If it treats 'receipt exists' as an already-handled replay and skips the event, the recreated queue's new, distinct events are acked without any job, which silently breaks Invariant 1. Source generation is 'fixed configuration' and nothing detects a recreated queue.",
      "fix": "Add an explicit fourth classification:\n- An existing (generation,msg_id) receipt with an equal raw_type and raw_payload is a verified source replay: insert no new receipt, and log/count it.\n- An existing receipt with a different raw_type or raw_payload is a source-identity conflict: halt and alert, never skip.\n\nPersist the binding between source_generation and PgQue identity (queue_name, queue_id, consumer co_id/sub_id) in pgHelm's schema. At startup, refuse to dispatch if pgque.queue.queue_id or the subscription no longer matches the recorded binding. Add Slice 2 tests for reposition replay, an identity conflict, and a drop/recreate run with a stale generation."
    },
    {
      "id": "S0R4-03-ambiguous-start-intent-and-preconditions",
      "severity": "medium",
      "path": "docs/slice-0.md",
      "evidence": "Section C's Start TX is 'lock shard -> fresh DB time + owner/epoch check -> select first job beyond progress -> append attempt intent + set head -> COMMIT', followed by the handler outside the transaction. The 'Never renew\u2026' paragraph after the timeline covers an ambiguous acquisition COMMIT and an ambiguous completion COMMIT, but not an ambiguous Start COMMIT. The Start preconditions also never require that no unresolved active attempt exists or that next_attempt_at <= clock_timestamp(), even though the shard row carries active_attempt_id and next_attempt_at.\n\nFailure scenario: the Start COMMIT reply is lost, and the worker still owns a valid lease and keeps renewing it.\n- If the worker retries Start and the transition only checks owner and epoch, it inserts attempt N+1 and overwrites active_attempt_id. Attempt N is left with no outcome, which breaks 'One engine result per start', and an extra budget unit is burned.\n- If the worker instead runs the handler although the COMMIT actually failed, the external effect happens with no attempt record and no budget consumed, and Finish is rejected.\n\nA watchdog cannot help in either case because the lease is valid. A Start that ignores next_attempt_at would also skip the retry backoff.",
      "fix": "Generate attempt_id on the client and make the Start transition idempotent on it. After an ambiguous COMMIT, read back attempt/shard.active_attempt_id by that attempt_id before running the handler or retrying Start. In the locked Start validation, require active_attempt_id IS NULL (or an already-recorded outcome) and next_attempt_at IS NULL OR <= clock_timestamp(). Add Slice 4 tests for a lost Start-commit reply in both outcomes, and for a Start attempted before next_attempt_at."
    },
    {
      "id": "S0R4-04-empty-receive-must-commit",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "pgque.receive auto-finishes an empty batch inside the caller's transaction (5380\u20135383), and it returns zero rows both when no batch is ready and when the batch was empty. The Section C dispatch flow only says 'require result=1 for a nonempty batch', and ADR-003 says 'sleep after empty polls'. The gate-failure path says to 'end the empty transaction' but does not say how. If an implementation rolls back on zero rows, the empty tick window is never finished. next_batch_custom (5807\u20135824) always picks the first tick after sub_last_tick, so the consumer stays on that empty window and later non-empty windows are never delivered. Idle-period ticks make empty windows common. S1-02 tests PgQue's auto-finish but not the dispatcher's commit behaviour.",
      "fix": "State that a dispatch transaction that got the gate and received zero rows must COMMIT; a ROLLBACK is allowed only on error or when the gate was not obtained. Add a Slice 2 dispatcher test: an empty tick window followed by a non-empty one must deliver the later events and advance sub_last_tick."
    },
    {
      "id": "S0R4-05-autovacuum-assumption-unasserted",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "Section B notes that 'maint() deliberately skips rotation step 2 and VACUUM'. pgque.maint_tables_to_vacuum (1007\u20131010) returns nothing when autovacuum is on, and maint() skips 'vacuum' entries regardless (5277\u20135278). ADR-003 schedules no VACUUM. Every 100 ms tick and every dispatch updates pgque.subscription, pgque.queue and pgque.tick, and every renewal updates pgHelm's shard rows. Their bloat control therefore depends entirely on autovacuum, which the plan never requires or checks. If a deployment disables autovacuum, nothing vacuums these hot tables.",
      "fix": "Make autovacuum=on (and reasonable per-table autovacuum settings for shard and the PgQue hot tables, if needed) a startup assertion and an S1-09/S1-01 check. Alternatively, schedule explicit VACUUM of the tables returned by maint_tables_to_vacuum, outside any transaction, when autovacuum is off."
    },
    {
      "id": "S0R4-06-multixact-cost-unmeasured",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "ADR-002 deliberately pairs dispatch's FK KEY SHARE on shard rows with workers' FOR NO KEY UPDATE and UPDATEs on the same rows: renewal every 5 s, plus every Start and Finish. When a dispatch transaction holds KEY SHARE on a shard row that a worker updates, or the reverse, PostgreSQL stores a MultiXact in xmax. A batch that touches most shards, combined with continuous renewals, makes this routine. Risk 4 and Slice 6/7 measure 'tables/indexes/TOAST, coordinator churn, identity growth, maintenance and WAL' but not MultiXact member growth, SLRU contention or multixact freeze age.",
      "fix": "Add MultiXact metrics (pg_stat_slru for MultiXact, mxid_age(datminmxid/relminmxid) on shard) to the Slice 3 compatibility test and the Slice 6/7 measurements. Record as an ADR-002 alternative replacing the job\u2192shard FK with a CHECK on the fixed shard_id range, since shard rows are never deleted."
    },
    {
      "id": "S0R4-07-round3-obligations-only-in-log",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "docs/review-log.md (lines 345\u2013349) accepts R3-N1, R3-N2 and R3-N3 as 'mandatory inputs to the Slice 2 plan':\n- R3-N1: key poison-batch detection on the tick window, not batch_id.\n- R3-N2: an explicit SQLSTATE allowlist.\n- R3-N3: read-only savepoints.\n\nThe log also says 'The reviewed plan file remains unchanged.' Section C of the plan still says 'after three consecutive same-batch failures', which R3-N1 says is wrong because each retry gets a new batch_id from nextval (5863). AGENTS.md line 5 tells implementers to 'Read docs/slice-0.md before project work' and does not mention these log-only obligations. An implementer who follows the plan alone will build a halt counter that never fires.",
      "fix": "Fold R3-N1, R3-N2 and R3-N3 into the plan text (or a referenced Slice 2 obligations section) before user approval, then re-bind the review hash. Alternatively, have AGENTS.md and Section J explicitly require reading the review-log obligations."
    },
    {
      "id": "S0R4-08-worktree-inventory-inaccurate",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "Sections A and E list only two worktrees: source-audit and Claude-QA at C:\\Users\\Khang\\pw\\pghelm-source-audit and C:\\Users\\Khang\\pw\\pghelm-claude-qa. The repository also has .git/worktrees/pghelm-spec-audit (gitdir C:/Users/Khang/pw/pghelm-spec-audit/.git, branch refs/heads/review/spec), and review-log.md line 30 says the spec agent used it. Section I's verification ('git worktree list') will show three worktrees, which does not match the documented setup inventory.",
      "fix": "List the spec-audit worktree and its branch in Sections A and E, or remove it if it is no longer needed and record that."
    }
  ],
  "coverage": [
    "Read the whole of C:\\Users\\Khang\\pgHelm\\docs\\slice-0.md and compared it with the supplied plan: the text is identical. I did not recompute the SHA256 because I cannot run commands.",
    "Read docs/review-log.md in full (setup, rounds 1\u20133, the R3 obligations, final verification), plus AGENTS.md and README.md.",
    "Listed the repository files and .git/worktrees, which showed a third worktree (pghelm-spec-audit) and the review branches.",
    "Pinned PgQue sql/pgque.sql read directly:\n- receive/ack/nack and their grants (5341\u20135477)\n- next_batch_custom override (5657\u20135882) and finish_batch (5884\u20135934)\n- next_batch(2) (2011\u20132034)\n- register_consumer/register_consumer_at (1753\u20131879)\n- batch_event_sql (311\u2013442)\n- ticker(text) and ticker() (694\u2013824)\n- external ticker (5127\u20135193)\n- rotate step1 tail and step2 (880\u2013988)\n- maint_tables_to_vacuum and maint_operations (990\u20131123)\n- start() pg_cron schedule (4234\u20134314)\n- role creation and grants (4699\u20134858)\n- maint() (5254\u20135311)\n- send overloads (6795\u20136834) and subscribe/unsubscribe (6964\u20136980)\n- tick table DDL (136\u2013143)",
    "Grepped the installer for transaction control, psql meta-commands, CONCURRENTLY, VACUUM and CREATE EXTENSION outside function bodies: none found, apart from a COMMIT inside the ticker_loop procedure body.",
    "Confirmed that sql/pgque-api/receive.sql (the plan's nack link target) exists in the pinned checkout."
  ],
  "limitations": [
    "I could not run commands. I did not recompute the plan SHA256, the canonical or CRLF installer hashes, or the image digest; I did not run Section I; and I did not query GitHub or Docker.",
    "S0R4-01 (inverted tick snapshots and duplicate delivery from concurrent tickers) and the MultiXact behaviour in S0R4-06 come from reading the source and PostgreSQL semantics. Neither was run against PG17.",
    "I did not open the coordinator's raw evidence files under C:\\Users\\Khang\\tmp (probe JSON, result.json files), the QA, spec-audit or source-audit worktree contents, or the external web sources.",
    "I did not re-review the cooperative-consumer code, DLQ replay or maint_retry_events internals beyond confirming the plan excludes them from v1.",
    "No application code, schema or tests exist, so this is a design and spec-fidelity review only. No test results are claimed."
  ]
}
```

Dispositions: 01 accepted scheduler transaction gate and replica tests; 02/03 accepted as mandatory Slice 2/4 protocol clarifications without implementing those slices; 04 accepted explicit empty-receive commit rule; 05 accepted autovacuum prerequisite; 06 accepted measurement requirement, retain FK until separately approved; 07 folded log-only obligations into plan; 08 corrected worktree inventory. Scheduler-inversion mechanism remains source-derived, not reproduced. All current plan clarifications are appended to docs/slice-0.md.


## Slice 1 plan transfer review, round 2

Raw result: `C:\Users\Khang\tmp\pghelm-slice1-plan-review-2\claudex-vg0wg1o1\result.json`. Verdict REVISE. All prior eight plan findings closed. Full response:

```json
{
  "verdict": "REVISE",
  "summary": "At plan level, all eight round-4 findings are closed by the \"Review clarifications accepted during Slice 1 preparation\" section. AGENTS.md now points implementers to that section and to the review log.\n- **S0R4-01 (concurrent tickers):** closed. Every scheduler operation now takes a per-operation try-lock on (1346848837,3) in a separate statement. src/ticker.ts:9-15 implements it, and lifecycle.test.ts covers the lock loser and two scheduler loops running together.\n- **S0R4-05 (autovacuum):** closed. runTicker refuses to start unless autovacuum=on (src/ticker.ts:24-25).\n- **S0R4-02, -03 and -04 (replay and source binding, ambiguous Start, empty-receive commit) and R3-N1..N3:** correctly recorded as Slice 2 and Slice 4 obligations. The Slice 1 smoke receive path already commits when receive returns zero rows.\n- **S0R4-06 (MultiXact):** accepted as a measurement obligation, with the FK kept for now.\n- **S0R4-07 (round-3 obligations only in the log):** closed through the clarifications section and the updated AGENTS.md.\n- **S0R4-08 (worktree inventory):** closed by the clarification that lists all three worktrees.\n\nI did not relitigate any of these.\n\nI also traced the Slice 1 code now in the working tree (src/, tests/) against the plan's Slice 1 obligations. One material defect remains: the `migrate` CLI command silently re-subscribes a missing consumer at every run, which contradicts the plan's missing-consumer rule. Lower-severity issues:\n- Smoke ticks the queue outside the new scheduler lock.\n- The default lock_timeout turns competing migrations into failures rather than serialized runs.\n- Sections J and the scope line still describe pre-authorization status.",
  "findings": [
    {
      "id": "S0R5-01-migrate-silently-recreates-consumer",
      "severity": "medium",
      "path": "src/cli.ts",
      "evidence": "src/cli.ts:19-25 makes `migrate` (the planned routine `pnpm db:migrate` step) always run `pgque.create_queue($1)` and then `pgque.subscribe($1,$2)` in a committed transaction. The code comment says 'normal startup must never recreate a lost cursor', but migrate runs on every deploy, and Slice 2+ will add migrations.\n\nIn the pinned SQL:\n- create_queue returns 0 when the queue already exists (1430\u20131431).\n- subscribe \u2192 register_consumer \u2192 register_consumer_at inserts a new subscription at the latest existing tick when none exists (1860\u20131876).\n\nIf the expected consumer was ever unregistered or lost, the next `migrate` silently recreates it at the current tick and skips every retained, un-dispatched event. The ticker's requireConsumer check then passes. This contradicts Section B ('treat accidental missing consumer as a startup error'), the Section G 'Consumer missing/recreated' row, the 'Critical handoff assessment' ('unsafe if \u2026 an unknown consumer is silently recreated') and S1-07. lifecycle.test.ts only tests requireConsumer and smoke, not the migrate path.",
      "fix": "Separate provisioning from migration: add an explicit `provision` command, or make migrate subscribe only when create_queue returned 1 (the queue was created in this same transaction). If the queue exists but the expected consumer is missing, fail with an operator-action error; recreating must require an explicit flag and be logged. Add an S1-07 test: provision, unsubscribe, rerun migrate, and assert that it fails and that get_consumer_info stays empty."
    },
    {
      "id": "S0R5-02-smoke-ticks-outside-scheduler-lock",
      "severity": "low",
      "path": "src/smoke.ts",
      "evidence": "The clarification requires that 'Scheduler replicas serialize every ticker/maintenance/retry/rotation-step2 call' and that 'No uncoordinated \u2026 external ticker may run alongside this scheduler'. src/smoke.ts:16 still calls `pgque.force_next_tick($1)` directly on the pool, outside schedulerCall's (1346848837,3) lock. force_next_tick inserts a tick through force_tick and ticker (pgque.sql 4688\u20134690). Running `pnpm smoke` against a dev database where `cli ticker` is active therefore produces exactly the uncoordinated concurrent ticking the new lock is meant to exclude. lifecycle.test.ts:39/71 does the same, but there it is test setup.",
      "fix": "Run force_next_tick through schedulerCall (or under the same separate-statement lock in its own transaction). Alternatively, state that smoke must not run while a scheduler is active, and enforce that by taking the lock."
    },
    {
      "id": "S0R5-03-migration-lock-timeout-not-serialize",
      "severity": "low",
      "path": "src/migrate.ts",
      "evidence": "S1-01 requires that 'competing migration starts serialize'. src/migrate.ts:33 uses a blocking `pg_advisory_xact_lock(1346848837, 1)`, but createPool (src/db.ts:10-18) sets session `lock_timeout=1000` by default, and the CLI uses that default. lock_timeout covers heavyweight-lock waits, including advisory locks. A second `migrate` started while the first is applying the multi-thousand-line PgQue installer (or any migration longer than 1 s) therefore fails with SQLSTATE 55P03 instead of waiting. The competing-migration test (migrations.test.ts:96-130) also depends on both waits finishing within 1 s, so it is timing-sensitive.",
      "fix": "In the migration transaction, `SET LOCAL lock_timeout` to a migration-specific bound (or 0, with an outer deadline) before taking the advisory lock. Alternatively, document that a competitor fails fast and change the S1-01 wording. Add a case where the lock holder exceeds the default lock_timeout."
    },
    {
      "id": "S0R5-04-stale-status-sections",
      "severity": "low",
      "path": "docs/slice-0.md",
      "evidence": "Line 3 says 'Slice 1 authorized', and AGENTS.md line 3 agrees. Line 4 still says 'No application, migrations, project containers \u2026 have been created', and Section J (line 332) still says 'Blocked: moving to Slice 1 awaits explicit user architectural approval'. Section E (line 202) still lists two worktrees, although the clarification lists three. The working tree now contains src/, migrations/, tests/, vendor/ and infra/. Someone reading Section J will get the wrong authorization state.",
      "fix": "Change line 4 and Section J to match the authorized Slice 1 state, or label them explicitly as the historical Slice 0 snapshot superseded by the header and clarifications. Align the Section E worktree list."
    }
  ],
  "coverage": [
    "Compared the supplied revision with C:\\Users\\Khang\\pgHelm\\docs\\slice-0.md by grepping the changed header, Section J, Section E and the clarifications section. I did not recompute the SHA256.",
    "Checked each of S0R4-01..08 against the new clarifications section, and read the updated AGENTS.md.",
    "Traced the Slice 1 implementation in the working tree:\n- src/ticker.ts: scheduler lock, autovacuum check, requireConsumer\n- src/migrate.ts: vendor hash and ledger checks, migration lock\n- src/db.ts: pool timeouts, transaction helper\n- src/config.ts\n- src/cli.ts: migrate bootstrap\n- src/smoke.ts: receive/ack and empty-result commit",
    "Read tests/integration/lifecycle.test.ts in full, and migrations.test.ts lines 90\u2013131 (the competing-migration test). Grepped the tests for lock keys, pools and concurrency.",
    "Pinned pgque.sql re-checked:\n- create_queue return values (1422\u20131440)\n- register_consumer_at new-registration path (1860\u20131876)\n- force_next_tick (4688\u20134690)\n- ticker(text) has no queue-row lock (694\u2013796)",
    "Earlier rounds' verification of the pinned PgQue source (receive/ack/next_batch/finish_batch, grants, maintenance) still applies and was not repeated."
  ],
  "limitations": [
    "I could not run commands or tests. Nothing here claims the Slice 1 tests pass, and the lock_timeout behaviour in S0R5-03 is inferred from PostgreSQL semantics and the code, not observed.",
    "The Slice 1 code appears to be an uncommitted build in progress. I reviewed the working tree as it was when read, and it may change.",
    "I did not read tests/integration/pgque.test.ts in full, the unit tests, migrations/0001-version.sql, vendor/pgque/SHA256SUMS bytes, infra/compose.yaml, .github/workflows/ci.yml, or package.json/lockfile versions. I did not open docs/slice-1.md because it is not present.",
    "The Slice 2/4 obligations (replay classification, source binding, ambiguous Start, SQLSTATE allowlist) are design commitments only. No schema exists to check them against."
  ]
}
```

Dispositions: S0R5-01 accepted and reproduced with the actual CLI: the test incorrectly resolved successfully after unsubscribe; subscribe now runs only on newly created queue and existing missing consumer fails. S0R5-02 rejected on pinned-source evidence: force_next_tick delegates to force_tick; final override lines5197-5233 only reads queue, advances event sequence with nextval/setval, and returns existing last tick. It never calls ticker or inserts tick. Added actual no-tick-insert characterization. S0R5-03 accepted; delayed lock-holder test reproduced55P03, migration/bootstrap now set local15s lock/30s statement bounds. S0R5-04 accepted historical labeling and authorization correction. Codex QA also reproduced payload text in JSON.parse error; fixed generic error with batch replay regression.


## Slice 1 plan transfer review, round 3

Raw result: `C:\Users\Khang\tmp\pghelm-slice1-plan-review-3\claudex-rnemoxnd\result.json`. Verdict APPROVED, observed model claude-opus-5-5, same review session `f6eb8e9d-5ba0-44bd-870c-cc49a69b5ebf`. Plan SHA256 `8972fa9d6eb5e980d924e141ba8d202ea9f4838f7c984b3ec442339ff566b4ca`. Runner check printed `Approval matches the current plan.` Full response:

```json
{
  "verdict": "APPROVED",
  "summary": "The round-5 dispositions hold, and I found no remaining material defect in the plan or in the traced Slice 1 bootstrap and migration paths.\n- **S0R5-01 (migrate silently re-subscribes):** closed. src/cli.ts:22-33 now runs bootstrap in its own transaction under the migration advisory lock (1346848837,1), with SET LOCAL lock_timeout 15s and statement_timeout 30s. It subscribes only when `pgque.create_queue` returns 1; per pinned pgque.sql 1430\u20131431, 1 means the queue was created and 0 means it already existed. An existing queue without the expected consumer now throws instead of recreating the cursor. That matches the new clarification and the Section B, Section G and S1-07 missing-consumer rule.\n- **S0R5-02 (smoke ticks outside the scheduler lock):** the rejection is correct. The final pinned `pgque.force_tick` override (5197\u20135238) only validates the queue, bumps `queue_event_seq` with nextval/setval and returns the existing last tick ID. It inserts no tick and does not call ticker(). force_next_tick only delegates to it (4688\u20134690). My earlier finding relied on the superseded description in create_queue's header comment, so it is withdrawn.\n- **S0R5-03 (migration lock timeout):** closed. src/migrate.ts:31-35 sets transaction-local 15s/30s bounds before the advisory lock, so competing migrations wait up to the documented bound and otherwise fail safely. The clarification records this.\n- **S0R5-04 (stale status sections):** closed. The scope line and Section J are now labelled as the historical Slice 0 snapshot. The authorization state matches AGENTS.md.\n\nThe S0R4 and R3 obligations stay as previously recorded later-slice design obligations; I did not relitigate them. Only Slice 1 is authorized. This approval covers the plan and the traced code paths. It is not runtime evidence, and Slice 1 exit still requires the observed S1-01..S1-10 results.",
  "findings": [],
  "coverage": [
    "Checked the revised plan's changed text (status header, historical-scope labelling, Section J, and the new CLI bootstrap/migration-timeout clarification) against the round-5 findings. I did not recompute the SHA256.",
    "Read src/cli.ts and src/migrate.ts in full as they are now in the working tree.",
    "Re-read the final pinned pgque.sql force_tick override (5194\u20135239) to test the S0R5-02 rejection, and re-used the earlier reads of force_next_tick delegation (4688\u20134690), create_queue return values (1422\u20131440) and register_consumer_at (1782\u20131879).",
    "Earlier rounds' review of src/ticker.ts (scheduler lock, autovacuum check), src/db.ts, src/smoke.ts (commit on zero rows), AGENTS.md and lifecycle.test.ts still applies; those files were not reported as changed in this round."
  ],
  "limitations": [
    "I could not run commands or tests. The host's reported CLI regression and lock-barrier reproductions are not independently observed, and no test-pass claim is made.",
    "I did not re-read the updated test files (lifecycle.test.ts and migrations.test.ts) or docs/review-log.md for this round's additions. The host says a separate fresh final code inspection will follow.",
    "Minor non-blocking observation: config.ts accepts queue names up to 63 characters, while pinned create_queue rejects names over 57 bytes. This fails loudly at bootstrap rather than silently.",
    "Later-slice obligations (replay classification, source binding, ambiguous Start, SQLSTATE allowlist, MultiXact measurement) are design commitments only. No schema exists to verify them yet."
  ]
}
```

The low queue-name ceiling observation was reproduced with a failing unit regression and fixed to57 ASCII bytes. Independent Codex QA closed its payload-log finding by inspection after the fixed error/replay test, and reported no remaining findings. Codex QA did not execute the application suite; primary and implementation lanes own the runtime evidence. Fresh Claude code inspection remains required.


## Slice 1 fresh code inspection ? APPROVED

Inspected `8326969..da7968d` in isolated `pghelm-claude-qa`; source was frozen during inspection. Codex authored code and tests; fresh Claude session `dc8cf902-9795-4481-8e1a-78f8d16fcc97`, observed claude-opus-5-5. Raw result: `C:\Users\Khang\tmp\pghelm-slice1-inspect-1\claudex-ecm4dqio\result.json`. No requested model override. Plan review used 3 of5 rounds, fresh inspection used1 of2; no inspection-driven code repair round was needed. The final45-test run executed the source subsequently committed asda7968d; only documentation/evidence was written before that commit.

Full response:

```json
{
  "verdict": "APPROVED",
  "summary": "I found no material correctness, spec-fidelity or security defect in the Slice 1 implementation. Four low-severity issues remain; none blocks the Slice 1 exit criteria, but F1 and F2 should be fixed before Slice 2.\n\nWhat I checked and found correct:\n- **Plan and files:** The plan text matches docs/slice-0.md, and the src/ files I read in this worktree match the diff.\n- **Prior findings:** All earlier dispositions hold.\n  - The CLI bootstrap subscribes only when `create_queue` returns 1, under the migration lock with the 15s lock / 30s statement bounds.\n  - The migration runner runs the installer and the ledger writes in one transaction on one client, after a lock taken in a separate statement. It checks the vendor manifest and bytes before opening a connection.\n  - Every scheduler call takes the try-lock on (1346848837, 3) in a separate statement and commits on its own. Step 2 runs in its own transaction, and startup refuses `autovacuum=off`.\n  - `force_next_tick` only bumps the event sequence; the final pinned `force_tick` override inserts no tick.\n- **Plan coverage:** The tests cover each S1-01..S1-10 criterion: commit inversion, rollback at each boundary, overflow raising 54000, backend termination, the empty-batch rollback/commit, the late subscriber, the bare P0001 race plus the gated recovery, NOWAIT rotation skip plus the queue-row lock timeout, and role separation.\n- **Test counts:** The reported 45 tests (32 integration, 13 unit) match the test sources.\n\nRemaining low-severity issues:\n- **F1:** The `transaction()` helper can report success when PostgreSQL actually rolled back. This is latent today, but matters once Slice 2 adds savepoints.\n- **F2:** Smoke reads from the configured consumer without taking the reserved dispatch gate.\n- **F3:** The Slice 1 report lists commands, such as `pnpm install --frozen-lockfile`, that have no recorded output in the evidence file.\n- **F4:** The lifecycle tests share one queue and depend on running in order.",
  "findings": [
    {
      "id": "S1R-01-commit-on-aborted-tx-reports-success",
      "severity": "low",
      "path": "src/db.ts",
      "evidence": "`transaction()` (src/db.ts:24-37) runs `await client.query('COMMIT')` and returns the result without checking the command tag.\n\nIf a statement inside `work` fails and the callback catches the error and returns normally, the transaction is in the aborted state. PostgreSQL then answers COMMIT with the command tag `ROLLBACK` and sends no ErrorResponse, so node-postgres does not throw. The helper returns as if the work committed.\n\nNo current caller swallows database errors:\n- smoke's try/catch wraps only JSON.parse and Zod.\n- schedulerCall and migrate do not catch.\n\nSo no Slice 1 path is affected. However, the approved Slice 2 design (per-event savepoints that catch conversion errors) is exactly the pattern where one missed `ROLLBACK TO SAVEPOINT` turns into a dispatcher that logs a staged and acked batch which was actually rolled back. The cursor would not advance and the batch would replay, so no data is lost, but the logs would say it succeeded.",
      "fix": "Capture the COMMIT result and throw unless `result.command === 'COMMIT'`, for example: `throw new Error('Transaction was rolled back by the server')`. Add a regression test in migrations.test.ts: inside `work`, catch a failing statement and return normally, then assert that `transaction()` rejects."
    },
    {
      "id": "S1R-02-smoke-receives-without-dispatch-gate",
      "severity": "low",
      "path": "src/smoke.ts",
      "evidence": "`smoke()` (src/smoke.ts:18-31) calls `pgque.receive` and `pgque.ack` on the configured CONSUMER_NAME without first taking `pg_try_advisory_xact_lock(1346848837, 2)` in a separate statement.\n\nThe plan says 'All pgHelm inbox writers obey this gate' and that an uncoordinated consumer of the same subscription must be prevented. README says bare concurrent receive/ack reproducibly raises P0001, and S1-08 demonstrates it.\n\nToday the only protection is the README note 'Run one smoke invocation at a time'. Two overlapping smoke runs (or smoke running beside the future dispatcher on the default `pghelm_demo_consumer`) can recreate the P0001 interleaving from S1-08. The losing transaction rolls back, so this is a liveness and diagnosability problem, not a correctness one.",
      "fix": "In smoke's transaction, take `SELECT pg_try_advisory_xact_lock(1346848837, 2)` as a separate statement before receive. If it returns false, commit or roll back the empty transaction and poll again. Alternatively, run smoke on a dedicated smoke-only consumer so it can never share the Slice 2 dispatch subscription."
    },
    {
      "id": "S1R-03-report-claims-unrecorded-command",
      "severity": "low",
      "path": "docs/slice-1.md",
      "evidence": "The Section F table (docs/slice-1.md:57) lists `pnpm install --frozen-lockfile` with exit 0 as an executed final gate.\n\ndocs/evidence/slice-1-commands.json records only:\n- typecheck, lint and build\n- the two test invocations\n- db:migrate and smoke\n- the psql settings query\n- `git diff --check`\n\nIt has no entry for the install, for `docker compose ... up -d --wait`, or for separate `test:unit` / `test:integration` runs.\n\nThe plan's exit criterion requires 'exact commands/output in report'. The install claim therefore cannot be traced to recorded evidence.",
      "fix": "Re-run `pnpm install --frozen-lockfile` (and optionally the compose bring-up) in the final verification harness and append the exit codes and output to slice-1-commands.json. Otherwise, remove the row from Section F or mark it as not recorded."
    },
    {
      "id": "S1R-04-lifecycle-tests-share-queue-state",
      "severity": "low",
      "path": "tests/integration/lifecycle.test.ts",
      "evidence": "The plan requires 'per-test isolated queues' within a fixture database. In lifecycle.test.ts, the smoke-repeat, restart and foreign-event tests all use the queue `lifecycle` and the consumer `consumer` created in beforeAll.\n\nThe last test publishes 'foreign-event' and leaves an open, unacknowledged batch from an autocommit receive. Any test added after it on that queue would fail or rely on that state.\n\nThe plan also asks infrastructure smoke tests to verify that only their own containers are cleaned up. The suites call `container.stop()` but never assert that cleanup.",
      "fix": "Create a fresh queue and consumer per test, for example with a randomUUID-suffixed helper like pgque.test.ts's `queue()`, wherever a test publishes or receives. Optionally assert after `stop()` that the container ID no longer exists and that the named Compose volume is untouched."
    }
  ],
  "coverage": [
    "Read the full plan text in the prompt; it matches docs/slice-0.md. Reviewed the change manifest and the full tracked diff.",
    "Read src/cli.ts, src/smoke.ts and src/ticker.ts directly in the worktree and confirmed they match the diff. Reviewed src/db.ts, src/config.ts and src/migrate.ts as shown in the diff.",
    "Traced shared-state writers:\n- Advisory keys 1/2/3 across the CLI bootstrap, migrate, schedulerCall, smoke and the tests.\n- pgque.ticker callers: scheduler, smoke, create_queue's internal tick, and the tests.\n- Subscription cursor writers: receive/ack in smoke and tests, subscribe in bootstrap and tests.",
    "Checked against the pinned installer in the diff:\n- create_queue return values and its internal ticker call\n- force_tick override (no tick insert)\n- ticker(text) has no queue lock\n- maint_rotate_tables_step1 NOWAIT/TRUNCATE and tick deletion\n- maint_rotate_tables_step2\n- maint() skips step2 and vacuum\n- receive's empty-batch finish and 54000 overflow\n- finish_batch return values\n- role grants",
    "Reviewed all three integration test files and both unit test files against S1-01..S1-10, plus the docs/slice-1.md test-count claims.",
    "Reviewed vitest.config.ts, tsconfig, eslint config, .gitattributes (vendor -text, eol=lf for migration checksums), compose.yaml (loopback binding, pinned digest, durability settings), the CI workflow, package.json pins and .env.example.",
    "Compared docs/slice-1.md Section F claims with docs/evidence/slice-1-commands.json and slice-1-tests.json."
  ],
  "limitations": [
    "I could not run commands or tests. No test pass is claimed here, and the 45/45 result comes only from the committed evidence files, which I did not independently reproduce.",
    "I did not recompute the SHA256 of vendor/pgque/pgque.sql, the plan, or the manifest, and did not confirm that the evidence run used the exact reviewed commit.",
    "I did not read pnpm-lock.yaml in depth for supply-chain integrity, and did not check whether the GitHub Actions run passes.",
    "S1R-01's node-postgres behaviour (COMMIT on an aborted transaction returns the ROLLBACK tag without throwing) comes from PostgreSQL protocol semantics and was not observed in this repository.",
    "I did not open the raw evidence files under C:\\Users\\Khang\\tmp or the other review worktrees."
  ]
}
```

Dispositions: S1R-01 accepted as mandatory before Slice2 savepoint/error-recovering callbacks; current callbacks all propagate SQL errors, so no Slice1 path is affected. S1R-02 accepted boundary: smoke is synthetic-only, one invocation at a time; Slice2 must use a separate dispatcher subscription and mandatory gate, never run smoke on it. S1R-03 resolved by attaching the already-observed frozen-lockfile install entry and raw output from the earlier verification harness (same unchanged package/lockfile); not a newly executed install. S1R-04 accepted test limitation: lifecycle cases share sequential queue state; create isolated queues before adding more cases in Slice2. Container stop calls ran, but explicit post-removal/volume-preservation assertions were not added.

After inspection only review/report/evidence documents were updated. Application code, tests, configuration and vendor remain identical to inspectedda7968d. No benchmark, production, or GitHub-hosted CI pass is implied.


## Slice 2 - authorization and plan review 1

User authorized Slice 2 before manual smoke. Codex builds; Claude reviews (observed claude-opus-5-5); additional Codex source and QA lanes. Baseline f2286a0. Ponytail applies throughout. Plan docs/slice-2-plan.md; maximum five plan rounds, two final inspections. Existing unrelated typecheck runtime dependency edits are preserved and excluded; final proof will run against a clean committed worktree.

Result: REVISE response, runner status FAILED because plan changed during the run. No approval claimed; fresh second review launched. Diagnostics: C:\Users\Khang\tmp\pghelm-slice2-plan-1\claudex-sbyoii8s\result.json

```json
{
  "verdict": "REVISE",
  "summary": "The plan follows most of the approved Slice 0 and Slice 1 obligations: the separate-statement dispatch gate, receive/stage/ack in one transaction, commit on zero rows, jsonb equality, replay and conflict handling, a CACHE 1 sequence, a rollback-tag fix and a poison key that does not use batch_id. It still needs revision for four medium defects:\n- **Stray dependency:** The plan says to keep the uncommitted package.json/lockfile edit. That edit adds an unrelated, caret-ranged third-party runtime package, not a script.\n- **Payloads that stop the dispatcher:** Two kinds of payload within the 64KiB limit raise deterministic resource-class errors (deep nesting, oversized idempotency keys). The plan aborts the whole batch on those errors, so the dispatcher stops permanently.\n- **Reprovisioning:** The reprovision/adopt path is undefined, and nothing stops two generations from binding the same live subscription.\n\nLower-severity gaps:\n- NULL PgQue type/payload handling.\n- Dispatcher and smoke queue/consumer names are not required to differ.\n- The CLI does not exercise the runtime privilege boundary, and creating a cluster-global role in a migration is unsafe.\n- The CLI's top-level error log can leak payload values.\n- Several previously accepted test obligations were dropped.",
  "findings": [
    {
      "id": "S2P-01-stray-runtime-dependency-preserved",
      "severity": "medium",
      "path": "package.json",
      "evidence": "The plan says: 'Pre-existing package.json/pnpm-lock.yaml edits add typecheck; preserve and exclude from this work's commit.' The `typecheck` script was already in the baseline. docs/evidence/slice-1-commands.json:11-15 shows `pnpm typecheck` running `tsc --noEmit`, and ci.yml:17 runs it. The working-tree edit actually adds a runtime dependency, `\"typecheck\": \"^0.1.2\"` (package.json:24). The lockfile resolves it (pnpm-lock.yaml:17-19, 1423) and it is installed at node_modules/.pnpm/typecheck@0.1.2: an unvetted package with a caret range. This contradicts the plan's own 'No package dependency changes' and 'no new dependencies', and Slice 1's exact-pin policy. It also means every Slice 2 gate (typecheck, lint, test, build) runs against a dependency tree that differs from what gets committed and what CI installs with --frozen-lockfile. The recorded evidence would therefore not match the committed snapshot.",
      "fix": "Correct the plan's description of the edit. Ask the user to confirm reverting the stray `typecheck` dependency and its lockfile entries; the script needs no package. If the user wants it kept, run all proof commands from a clean worktree at the commit candidate after `pnpm install --frozen-lockfile`, and record that the working-tree edit was excluded."
    },
    {
      "id": "S2P-02-deep-nesting-54001-poison-batch",
      "severity": "medium",
      "path": "docs/slice-2-plan.md",
      "evidence": "R3-N2 (review-log.md:348) requires confirming the conversion allowlist on PG17 'including malformed JSON/Unicode, numeric range and deep nesting'. The plan names only 22P02, 22P05 and 22003 as candidates and says 'Constraints, timeouts, connection/resource errors abort entire transaction'.\n\nFailure scenario (source-derived, not run):\n1. A valid version-1 envelope carries an extra field (the plan says to 'Preserve additional original envelope fields') or payload sibling made of about 30,000 nested `[`. That fits under 64KiB.\n2. V8's JSON.parse handles the depth, and Zod's object schema does not walk unknown keys, so validation passes.\n3. `$n::jsonb` recurses in PostgreSQL's JSON parser and jsonb conversion, which call check_stack_depth, and raises 54001 stack_depth_limit_exceeded.\n4. 54001 is resource class 54, not on the allowlist, so the whole batch rolls back. The same window fails three times and the dispatcher stops for good.\n\nOne trusted publish within the published bounds can therefore halt the pipeline.",
      "fix": "Add deep nesting to the executed allowlist tests. Either quarantine 54001 only when it is raised by the in-savepoint cast statement, or, more simply, bound nesting depth with an iterative application scanner before the cast and quarantine with a fixed reason. Have publish-demo apply the same depth check plus a `$1::jsonb` validation. Add an acceptance test: a deeply nested valid envelope in a mixed batch is quarantined and the rest of the batch commits."
    },
    {
      "id": "S2P-03-unbounded-idempotency-key-index-overflow",
      "severity": "medium",
      "path": "docs/slice-2-plan.md",
      "evidence": "The Zod envelope includes 'scope/key, optional groupingKey' with no length bounds. The job table has a UNIQUE (scope, key) constraint, which is a btree index. A btree v4 index tuple is limited to about 2704 bytes. A key of a few KB of incompressible text (well under the 64KiB payload limit) passes Zod, passes the savepoint lookups (no match), and then fails at the top-level job INSERT, outside the savepoint, with 54000 'index row size exceeds btree version 4 maximum'.\n\nThe plan treats constraint and resource errors as whole-transaction aborts, so this is another deterministic poison window that stops the dispatcher after three tries. 54000 is also the SQLSTATE of PgQue's oversize-batch error (pgque.sql:5366-5370), so the logged 'SQLSTATE+fingerprint' diagnosis would confuse the two.",
      "fix": "Add explicit UTF-8 byte-length bounds to scope, key and groupingKey in the Zod envelope (for example \u00e2\u2030\u00a4256 bytes, matched by DB CHECK octet_length constraints as assertions). Quarantine violations with a fixed reason. Run the jsonb cast before any parameterized use of JS-decoded identity strings, or derive identity columns from the cast jsonb and CHECK that they equal the envelope fields. Test a 3KB key. Distinguish receive-overflow 54000 from insert-time 54000 in logs."
    },
    {
      "id": "S2P-04-reprovision-path-and-binding-uniqueness-undefined",
      "severity": "medium",
      "path": "docs/slice-2-plan.md",
      "evidence": "The plan requires both 'Bootstrap creates queue+subscription+binding ... only when queue newly created' and 'Reprovision a recreated queue explicitly with a new generation ... never silently adopt an existing queue'. It defines no command or semantics for the case it calls out.\n\nScenario:\n1. pghelm_jobs is dropped and recreated outside dispatch-init (create_queue is public PgQue API), and producers publish to it.\n2. dispatch-init sees create_queue return 0, so it refuses.\n3. The only way forward the plan leaves is to drop the queue again, which deletes published events. An implementer might instead add an ad-hoc adopt flag, and a new subscription on an existing queue starts at the latest tick (pgque.sql:1861-1869), silently skipping earlier events.\n\nSeparately, the plan says the source table 'stores generation and queue/subscription identities' but requires no uniqueness on the live identity (queue_id, sub_id). A second generation could then be bound to the same live subscription. Events would be receipted under the new generation, and existing (old_generation, msg_id) receipts would no longer catch source replays.",
      "fix": "Define an explicit operator command (for example `dispatch-init --reprovision <new-generation>`). It should check that every existing binding for that queue name no longer matches live pgque identities. It should either require a queue created in the same transaction, or record an explicit adoption that reports the subscription's start tick and states that events before it are not covered. Add UNIQUE constraints on the bound queue_id+sub_id (or one active binding per queue name), and test that a second generation cannot bind the same live subscription."
    },
    {
      "id": "S2P-05-null-type-or-payload-poison",
      "severity": "low",
      "path": "docs/slice-2-plan.md",
      "evidence": "pgque.message payload/type map to nullable ev_data/ev_type text columns (pgque.sql:212-213). insert_event(queue, type, data), granted to pgque_writer, forwards NULLs unchanged (pgque.sql:1703-1705).\n\nThe plan stores 'raw payload/type' and 'retained raw text' and compares 'raw type/payload' for replay. Problems:\n- If raw_payload or raw_type is NOT NULL, a NULL event's quarantine insert violates a constraint and aborts the whole batch, which becomes a poison window.\n- If replay comparison uses `=`, a NULL type never equals itself, so an exact replay is classified as 'changed content ... fatal'.\n- JSON.parse(null) yields null, so the application path also needs an explicit NULL branch.",
      "fix": "Make raw_type and raw_payload nullable (or quarantine NULL payload with a fixed reason and a nullable raw column). Use IS NOT DISTINCT FROM for replay comparison. Add tests for a NULL-type event replayed and a NULL-payload event quarantined."
    },
    {
      "id": "S2P-06-dispatcher-smoke-config-separation-unenforced",
      "severity": "low",
      "path": "src/config.ts",
      "evidence": "S1R-02's disposition (review-log.md:639) requires that Slice 2 'use a separate dispatcher subscription ... never run smoke on it'. The plan only sets defaults (pghelm_jobs/pghelm_dispatch).\n\nreadConfig (src/config.ts:13-27) is shared by all commands. If QUEUE_NAME equals the dispatcher queue:\n- `migrate`'s bootstrap (src/cli.ts:26-28) creates that queue with the smoke consumer, so dispatch-init then permanently refuses because the queue is not newly created.\n- Alternatively, smoke subscribes to the job queue, rejects job payloads without acking (src/smoke.ts:22-25), and leaves a stalled subscriber that blocks PgQue rotation for the job queue.\n\nThe plan also says 'explicit source generation UUID required' without limiting that to dispatch commands, so migrate, ticker and smoke could start rejecting existing .env files.",
      "fix": "In config, reject a dispatcher queue equal to QUEUE_NAME and a dispatcher consumer equal to CONSUMER_NAME, and apply the same 57-byte queue-name regex. Require the generation UUID only for dispatch-init, dispatch-once and dispatch. Add unit tests for both rules."
    },
    {
      "id": "S2P-07-runtime-privilege-boundary-not-exercised",
      "severity": "low",
      "path": "docs/slice-2-plan.md",
      "evidence": "The plan says the 'Runtime dispatcher trusted principal has SELECT/INSERT on its tables, no UPDATE/DELETE'. The CLI has one DATABASE_URL for a trusted administrator (README.md:24; src/cli.ts:12-13), so the actual `dispatch` command would run with full rights and the boundary would exist only in tests.\n\nThe plan does not say where the role is created. Roles are cluster-global, and migrations.test.ts installs into several databases in one container (lines 16-21). An unguarded CREATE ROLE in migrations/0002 would fail on the second install.\n\nThe dispatcher also needs USAGE on the ingest sequence, SELECT only (not INSERT) on engine/source, and pgque_reader. 'SELECT/INSERT on its tables' would let it write source bindings.",
      "fix": "State the grant matrix exactly: SELECT on engine/source, SELECT and INSERT on job/ingress_event, USAGE on the sequence, pgque_reader membership, and no INSERT on source. Create test roles in test setup (or make the migration's role creation idempotent and cluster-safe). Either add an optional DISPATCH_DATABASE_URL for the runtime login, or document plainly that the CLI dispatcher runs as admin and the boundary is test-only."
    },
    {
      "id": "S2P-08-cli-top-level-log-leaks-error-text",
      "severity": "low",
      "path": "src/cli.ts",
      "evidence": "The plan promises 'log sanitized SQLSTATE+fingerprint' and 'safe logs', but scopes this to the dispatcher. Every CLI command, including the new dispatch-once and dispatch, ends at src/cli.ts:50-53, which logs `error.message` verbatim.\n\nPostgreSQL messages can embed input values, for example 22P02 `invalid input syntax for type uuid: \"<value>\"`, and JSON parser messages can include tokens. A dispatcher error that propagates, such as the final error after three failures or a fatal source conflict built from a pg error, would put payload-derived text into the logs.",
      "fix": "Have dispatcher commands throw only errors with fixed messages (SQLSTATE, fingerprint, generation and subscription identities), or sanitize in the CLI handler for dispatch commands. Add a test that triggers a failure on a payload containing a secret marker and asserts the marker never appears in captured logs."
    },
    {
      "id": "S2P-09-dropped-accepted-test-obligations",
      "severity": "low",
      "path": "docs/slice-2-plan.md",
      "evidence": "The acceptance list omits several obligations accepted earlier:\n- R3-N3 (review-log.md:349): 'verify no subtransaction overflow at maximum batch size'.\n- S1-08 (slice-0.md:356): 'Slice 2 adds sequence metadata CACHE 1/NO CYCLE checks and ordering across alternating clients/reconnect/rollback gaps'. Only metadata is implied via 'migration constraints'.\n- Slice 0 Section C (slice-0.md:147): producer invalid-encoding rejection tested separately.\n- S1R-04's disposition (review-log.md:639): 'create isolated queues before adding more cases in Slice2'.\n\nThe plan also requires a 'committed-but-unobserved outcome' test with 'no mocked locking tests', but names no mechanism. Slice 0 called for a connection proxy, which must be built with node:net because no new dependencies are allowed.",
      "fix": "Add these to the acceptance list:\n- Full receive limit with per-event savepoints, checking pg_stat_slru Subtrans or no XID assignment inside savepoints.\n- ingest_seq numeric order equals commit order across two alternating dispatcher connections, a reconnect and a rollback gap.\n- Producer encoding rejection.\n- Per-test queue name, consumer and generation, with reconciliation queries scoped by generation.\n- A named fault-injection mechanism for the lost COMMIT reply (a node:net proxy that drops the CommandComplete).\n\nRecord any that are deferred as limitations."
    }
  ],
  "coverage": [
    "Read the full plan at docs/slice-2-plan.md; its text matches the supplied plan. I did not recompute the SHA256.",
    "Read AGENTS.md, README.md, .env.example, package.json, vitest.config.ts, .gitignore, .github/workflows/ci.yml, docs/slice-0.md (all of it, including the review clarifications), docs/slice-1.md, and docs/review-log.md (lines 1-357 and 420-642, covering the S0R4, S1 plan-review and S1R inspection dispositions).",
    "Read all current sources: src/db.ts, src/cli.ts, src/config.ts, src/migrate.ts, src/smoke.ts, src/ticker.ts, migrations/0001-version.sql.",
    "Traced the shared-state writers the plan touches: transaction() callers (migrate, schedulerCall, smoke, tests), the migrate CLI's queue/consumer bootstrap, the advisory keys 1/2/3, readConfig consumers, the CLI's top-level error logging, and the multi-database fixture creation in migrations.test.ts.",
    "Checked against pinned vendor/pgque/pgque.sql: receive (5342-5387), ack/finish_batch (5390, 5884-5934), next_batch_custom normal override (5657-5882), register_consumer_at (1782-1879), subscription DDL and the sub_role column (169-184, 5488-5501), ev_type/ev_data nullability (212-213), insert_event (1678-1707), event_retry_raw (510-575), send overloads (6795-6833), grants (3932-3941, 4757-4832, 5475-5477, 7024-7039), get_consumer_info (2655-2764).",
    "Confirmed the stray dependency: pnpm-lock.yaml entries for typecheck@0.1.2, the installed node_modules/.pnpm/typecheck@0.1.2 package.json, and slice-1 evidence showing the typecheck script predates the edit."
  ],
  "limitations": [
    "I could not run commands, git or tests. I did not see the uncommitted package.json diff directly; I inferred that the baseline already had the typecheck script from the Slice 1 evidence and CI file. No test result is claimed.",
    "S2P-02 (54001 from deep nesting under the default max_stack_depth) and S2P-03 (btree index tuple limit) come from my knowledge of PostgreSQL 17 internals and were not run. The plan's own allowlist tests should confirm the exact depth and SQLSTATE.",
    "No Slice 2 implementation exists, so this review covers the design, spec fidelity and interactions with existing code only.",
    "I did not read tests/integration/pgque.test.ts, lifecycle.test.ts, the unit tests, infra/compose.yaml, the tsconfig/eslint configs, or review-log.md lines 358-419 in full.",
    "I did not inspect PgQue's insert_event_raw C path or the maint_retry_events internals beyond confirming their nullable fields and retry ev_id reuse."
  ]
}
```

Dispositions: preserve user dependency edits and verify isolated clean candidate (01); bound nesting and UTF-8 indexed keys (02/03); enforce unique binding, fresh-queue-only bootstrap and explicit blocked external-recreation recovery (04); preserve nulls and separate config (05/06); role boundary test-only with documented grants, no new global migration roles (07); sanitized dispatch errors (08); restore missing test obligations and real TCP COMMIT-loss proxy (09). Source audit also added next_batch_info window capture, locked identity recheck, original-jsonb version check.

## Slice 2 plan review 2

Completed REVISE, observed claude-opus-5-5. Full response:

```json
{
  "verdict": "REVISE",
  "summary": "The plan now addresses most findings from the first Slice 2 review and the earlier slices:\n- the separate-statement gate, then next_batch_info window capture with a binding recheck under the subscription lock;\n- jsonb equality on the original text, with NULL-safe replay;\n- a nesting pre-scan and UTF-8 byte bounds on the indexed keys;\n- a binding that includes the relation OID;\n- read-only savepoints, sanitized errors, and a TCP COMMIT-loss proxy, which already exists in tests/helpers/commit-proxy.ts.\n\nThe PgQue calls the plan relies on match the pinned source:\n- next_batch_info reuses an active batch, so receive gets the same window;\n- receive auto-finishes an empty batch;\n- pgque_reader can read the private metadata tables.\n\nIt still needs revision for three medium defects and several low gaps:\n1. **Shard count source of truth (medium):** the plan doesn't say where the fixed shard count is stored. The current test and smoke doc pass shardCount/SHARD_COUNT per invocation, so the count could change in place.\n2. **Oversize windows from ordinary events (medium):** a ticker outage, or one producer transaction larger than the receive limit, puts more events in a single tick window than the limit allows. The dispatcher then stops permanently, and the planned publish-demo command can trigger this.\n3. **Halt on transient errors (medium):** the 'three consecutive failures then stop' rule also counts connection and timeout errors. A routine PostgreSQL restart would therefore stop `dispatch` for good, which contradicts the plan's own acceptance item for backend termination and fresh-connection recovery.\n4. **Lower-severity gaps:**\n   - the 10000-event maximum hasn't been checked against the 10s transaction / 5s statement bounds or memory;\n   - the smoke doc uses a `dispatch-tick` command the plan doesn't define;\n   - the source uniqueness constraint doesn't reject a second generation on the same live queue;\n   - the accepted raw event type is unspecified;\n   - the dispatcher doesn't enforce the payload bound when it ingests events;\n   - publish-demo doesn't check the binding before publishing.",
  "findings": [
    {
      "id": "S2P2-01-shard-count-source-of-truth-unspecified",
      "severity": "medium",
      "path": "docs/slice-2-plan.md",
      "evidence": "The plan says the 'engine singleton persists fixed shard count/routing version'. It does not say who writes that row (the migration, or the first dispatch-init), or whether the dispatcher routes by the stored value or by configuration.\n\nThe existing artifacts take the count from configuration on every call:\n- tests/integration/dispatcher.test.ts:18-20 builds `config = {..., shardCount: 16, ...}` and passes it to both provisionSource and dispatchOnce.\n- docs/slice-2-smoke.md:22 sets `$env:SHARD_COUNT = '16'` for each session.\n\nFailure scenario: a second dispatch-init, or a dispatch process, runs with SHARD_COUNT=32. If routing uses config.shardCount, new jobs get `sha256(key) mod 32` while earlier jobs used mod 16. That silently violates ADR-002 ('Never change shard count in place'), and Slice 3 per-shard order and progress become wrong.\n\nThe routing input is also unspecified. ADR-002 hashes the 'UTF-8 grouping key (fallback logical job UUID)'. z.uuid() accepts mixed case while PostgreSQL normalizes uuid to lowercase, so hashing the raw string versus the canonical form gives different shards for the same job identity.",
      "fix": "Choose one writer for the engine row:\n- either the migration inserts it with fixed constants;\n- or the first dispatch-init inserts it under the migration lock (1346848837,1) with INSERT ... ON CONFLICT DO NOTHING followed by a read-back, and fails if the stored count/version differs from the requested one.\n\ndispatchOnce must read shard_count/routing_version from pghelm.engine (with SELECT privilege only) and either ignore SHARD_COUNT or fail when it differs. Add a CHECK that the job's shard_id is below the engine's shard count (or validate it inside the transaction).\n\nSpecify the hash input: SHA-256 over the UTF-8 groupingKey, or the canonical lowercase UUID text when there is no groupingKey; take the first 4 bytes big-endian, mod count.\n\nTests:\n- a mismatched SHARD_COUNT is rejected for both dispatch-init and dispatch-once;\n- an uppercase-UUID envelope routes the same as the lowercase form."
    },
    {
      "id": "S2P2-02-oversize-window-from-ordinary-ticker-or-producer-events",
      "severity": "medium",
      "path": "docs/slice-2-plan.md",
      "evidence": "PgQue sizes tick windows by snapshot, not by count. pgque.ticker (pgque.sql:758-789) inserts one tick once new_events reaches queue_ticker_max_count (default 500, pgque.sql:110) or once lag reaches 3s. Every event committed since the previous tick goes into that single window, and receive raises 54000 when a window exceeds max_return (pgque.sql:5366-5370).\n\nThe plan's response to overflow is to stop immediately: 'Oversize batches remain unacked and visibly blocked; no automatic ... limit escalation', with a default of 1000 and a maximum of 10000.\n\nThree ordinary, in-model events reach this:\n1. The ticker process is down (process failure is in the stated failure model) while producers publish more than 1000 events. The first tick after restart covers all of them.\n2. A single producer transaction publishes more than 1000 events, for example the planned `publish-demo N` with N > 1000 in one transaction, or send_batch.\n3. Sustained rates where 100ms of arrivals plus the 500 threshold exceed 1000.\n\nBeyond 10000 events per window there is no recovery path in this slice at all. The plan neither bounds producer transaction size nor configures the queue's tick threshold.",
      "fix": "Bootstrap and producer limits:\n- At bootstrap, set the dispatch queue's ticker_max_count well below maxBatchEvents (via pgque.set_queue_config in the provisioning transaction) and record it in the binding.\n- Cap publish-demo's per-transaction count well below maxBatchEvents.\n- Document that any producer transaction must stay below the receive limit.\n\nDocumentation and tests:\n- Document ticker outage as a known stop trigger, with an operator runbook (raise the ceiling up to the tested maximum).\n- State plainly that a window above the maximum is unrecoverable in Slice 2.\n- Add a test: pause the ticker, publish more than the limit across several transactions, tick once, and assert a visible 54000 stop with the cursor unchanged."
    },
    {
      "id": "S2P2-03-transient-errors-trigger-permanent-halt",
      "severity": "medium",
      "path": "docs/slice-2-plan.md",
      "evidence": "The plan says: 'Fail closed on unknown failures; stop after at most3 consecutive failures with bounded polling'. The fingerprint is a tick window, but a connection failure before or inside next_batch_info has no window. Only 'Non-input DB errors ... stop after three consecutive same-window failures' is keyed by window, and the polling interval is unspecified (pollMs: 100 in dispatcher.test.ts:19).\n\nScenario: PostgreSQL restarts, or the dispatcher's backend is terminated, both explicitly in the failure model. The `dispatch` loop gets ECONNREFUSED, 57P01 or 08006 three times within about 300ms and halts until an operator intervenes.\n\nThis conflicts with the acceptance item 'backend termination and fresh connection recovery ... restart'. It also makes the halt meaningless as a poison signal, because infrastructure blips are counted as deterministic batch failures. Slice 0 R3-N2 separated these: infrastructure failures roll back, but must not be mistaken for input problems.",
      "fix": "Count toward the three-strike halt only failures after a window was captured (prev/cur tick known) whose SQLSTATE is not connection-class or admin-class:\n- 08xxx\n- 57P01/57P02/57P03\n- 53xxx\n- client socket errors\n\nFor connection or availability errors, keep polling with capped exponential backoff (for example up to 30s). Log continuously without halting, or halt only after a long, documented wall-clock budget.\n\nKeep the immediate stop on receive 54000 and on fatal source conflicts.\n\nTest: terminate the dispatcher backend (or briefly block connections) for several polls, and assert that `dispatch` recovers and commits the next window without operator action. Separately, assert that a deterministic insert-stage failure halts after exactly three attempts across changing batch_ids."
    },
    {
      "id": "S2P2-04-max-batch-unverified-against-timeouts-and-memory",
      "severity": "low",
      "path": "docs/slice-2-plan.md",
      "evidence": "The configurable maximum is 10000. Per event, the plan needs several sequential round trips: SAVEPOINT, cast and lookup(s), RELEASE/ROLLBACK TO, the job INSERT and the receipt INSERT. At 10000 events that is roughly 50k+ round trips inside one transaction bounded by transaction_timeout=10s. The existing per-statement limit is statement_timeout=5000 (src/db.ts:10,18), and it also bounds the single receive statement that materializes the whole batch.\n\nThe plan's 64KiB payload limit allows a materialized batch of up to 10000\u00c3\u201464KiB \u00e2\u2030\u02c6 640MiB in Node, plus the server tuplestore.\n\nOnly the 1000-event default is tested ('1000-event default maximum test'). A configured 10000 could time out on every attempt (transaction_timeout is FATAL), which is a deterministic stop the plan presents as an operator recovery option ('reviewed larger ceiling').",
      "fix": "Either:\n- lower the accepted maximum to a value proven by test (for example 1000); or\n- add an executed test at the configured maximum, using maximum-size payloads, that commits within the statement and transaction bounds, and record the observed duration and RSS.\n\nIn config, validate that maxBatchEvents does not exceed the tested ceiling. Document the memory ceiling as a number, not just 'known'."
    },
    {
      "id": "S2P2-05-smoke-walkthrough-uses-undefined-dispatch-tick",
      "severity": "low",
      "path": "docs/slice-2-smoke.md",
      "evidence": "docs/slice-2-smoke.md:39 and :74 run `dist/cli.js dispatch-tick` and say that a busy coordinated ticker 'may report a busy scheduler'.\n\nThe plan's CLI list is exactly 'dispatch-init, dispatch-once, dispatch, publish-demo'. The existing CLI accepts only migrate|ticker|smoke (src/cli.ts:11), and `ticker` is an endless global loop.\n\nPlain pgque.ticker(queue) returns NULL without inserting a tick when fewer than 500 new events have arrived within the 3s lag (pgque.sql:758-764). A one-shot tick right after publishing 3 jobs therefore needs force_tick semantics, as the test helper uses at dispatcher.test.ts:32. Otherwise step 5 can report idle and the user's walkthrough fails.",
      "fix": "Add `dispatch-tick` to the plan's CLI surface:\n- it runs force_tick(queue) and then ticker(queue);\n- it goes through schedulerCall, gated on (1346848837,3);\n- it reports a busy result when the gate isn't acquired, and the tick ID when it is;\n- it is covered by a CLI lifecycle test.\n\nAlternatively, rewrite the walkthrough to use only commands the plan defines."
    },
    {
      "id": "S2P2-06-source-unique-key-allows-second-generation-on-live-queue",
      "severity": "low",
      "path": "docs/slice-2-plan.md",
      "evidence": "The plan specifies 'source has UNIQUE(queue_id,subscription_id,queue_relation_oid) plus generation PK' and claims tests show a 'second generation on same live queue rejected'.\n\nsub_id is per (queue, consumer) (pgque.sql:169-178). A second generation bound to the same queue incarnation through a different consumer name therefore has a distinct triple, so the constraint admits it. Only the procedural 'new generation must create a fresh queue' check would reject it. Constraints are supposed to act as assertions behind the classifier, and two bindings on one queue would receipt the same msg_ids under two generations.",
      "fix": "Add UNIQUE(queue_id, queue_relation_oid) (one binding per queue incarnation), or UNIQUE on the queue identity plus a single-active-binding rule. Keep the (queue, consumer, sub) identity columns for verification. Test a direct second-binding INSERT attempt as an assertion, not only through dispatch-init."
    },
    {
      "id": "S2P2-07-accepted-event-type-unspecified",
      "severity": "low",
      "path": "docs/slice-2-plan.md",
      "evidence": "The plan validates the payload envelope (jobType demo.text) but never says which raw PgQue ev_type is accepted.\n\n- The test publishes with type 'pghelm.job' (dispatcher.test.ts:28).\n- pgque.send(queue, payload), the obvious producer call, stamps type 'default' (pgque.sql:6809-6813).\n- NULL types are valid (pgque.sql:212).\n\nThe implementer must pick a rule. If ev_type is ignored, an unrelated event type carrying a valid-looking envelope becomes a job. If it is checked, publish-demo and README producers must use the exact type. Either way the replay comparison and the quarantine reasons depend on it.",
      "fix": "Specify the accepted ev_type exactly (for example 'pghelm.job'). Quarantine any other or NULL type with a fixed reason while still retaining the raw values. Have publish-demo use send(queue, 'pghelm.job', text). Add a mixed-batch test with type 'default' and NULL type."
    },
    {
      "id": "S2P2-08-ingestion-does-not-enforce-payload-bound",
      "severity": "low",
      "path": "docs/slice-2-plan.md",
      "evidence": "'Payload limit 64KiB on producer' and 'Direct PgQue writers are trusted and must honor payload bounds': the 64KiB rule is applied only before enqueue.\n\nThe dispatcher already holds the raw text, yet nothing says an oversized received payload is quarantined. Any pgque_writer can call insert_event or send (pgque.sql:4813-4814, 7024-7031) with a multi-MB envelope that passes the nesting scan and the Zod schema. It becomes an accepted immutable job, defeating the bound that Slice 4 handlers and storage estimates rely on.",
      "fix": "On ingestion, check raw octet length (in JS, Buffer.byteLength) before the nesting scan and the cast. Quarantine anything over 64KiB with a fixed reason, retaining the raw text. Test this in a mixed batch."
    },
    {
      "id": "S2P2-09-publish-demo-skips-binding-precheck",
      "severity": "low",
      "path": "docs/slice-2-plan.md",
      "evidence": "Slice 0 Section G requires 'Consumer missing/recreated: Fail startup; explicit bootstrap required before producers'.\n\nThe plan states generation is 'required only for dispatch-specific commands' and lists publish-demo as a separate command. It does not require publish-demo to verify the live source binding before sending.\n\nIf the queue was externally dropped and recreated with the same name, or exists unbound, publish-demo enqueues into an incarnation no generation covers. Those events are never receipted, and the walkthrough's step 3 would appear to succeed.",
      "fix": "Have publish-demo require SOURCE_GENERATION and run the same binding validation as dispatchOnce before sending, failing closed on a mismatch. Add a CLI test with a recreated queue."
    }
  ],
  "coverage": [
    "Read the full plan text supplied (docs/slice-2-plan.md). I did not recompute its SHA256.",
    "Read the source files: src/db.ts (working-tree version with the ROLLBACK-tag check), src/config.ts, src/cli.ts, src/smoke.ts, src/ticker.ts, src/migrate.ts and migrations/0001-version.sql.",
    "Read the new or modified tests and helpers: tests/integration/dispatcher.test.ts (the first happy-path test, which imports a not-yet-existing src/dispatcher.ts), tests/helpers/commit-proxy.ts and tests/integration/migrations.test.ts (transaction_timeout and rollback-tag regressions).",
    "Read the docs: docs/slice-2-smoke.md, docs/slice-0.md (all of it), AGENTS.md, and docs/review-log.md lines 1-406 and 580-738 (round-3 obligations R3-N1..N3, Slice 1 inspection S1R-01..04 and the Slice 2 round-1 findings S2P-01..09 with their dispositions).",
    "Read the configuration files: package.json (confirming the unrelated runtime `typecheck` dependency still in the working tree), vitest.config.ts (sequential), infra/compose.yaml and .env.example.",
    "Checked against pinned vendor/pgque/pgque.sql:\n- queue, tick and subscription DDL and the event nullability (100-218);\n- ticker thresholds (734-789);\n- create_queue's queue_id sequence and parent table naming (1422-1511);\n- next_batch_info, which is not SECURITY DEFINER and delegates (1959-2009);\n- the final next_batch_custom override, with FOR UPDATE OF s, active-batch reuse and batch_id allocation (5657-5882);\n- finish_batch (5884-5919);\n- receive's auto-finish and 54000 (5342-5387);\n- get_consumer_info columns (2724-2787);\n- send overloads and type 'default' (6795-6833);\n- grants to pgque_reader and pgque_writer (4757-4814, 5475-5477, 7024-7039), including SELECT on all pgque tables and subscribe/unsubscribe/register_consumer_at for readers.",
    "Traced shared-state writers and callers:\n- advisory keys 1/2/3 across migrate, the CLI bootstrap, schedulerCall and the planned dispatcher;\n- transaction() callers;\n- readConfig consumers;\n- the CLI top-level error logging;\n- test helpers calling ticker(queue) without the scheduler gate."
  ],
  "limitations": [
    "I could not run commands, git or tests, so no test result is claimed. I did not see the uncommitted diffs directly; I read the working-tree files as they are now.",
    "src/dispatcher.ts, src/envelope.ts, migrations/0002-inbox.sql and the planned CLI commands don't exist yet, so this is a review of the plan and of its interactions with existing code, not of an implementation.",
    "The ticker-window sizing (S2P2-02) and the round-trip/timeout budget (S2P2-04) come from reading the pinned SQL and estimating cost. Neither was executed on PG17.",
    "I did not read tests/integration/pgque.test.ts, lifecycle.test.ts, the unit tests, README.md, ci.yml, docs/slice-1.md, or review-log.md lines 406-579.",
    "I did not inspect drop_queue/unsubscribe internals or insert_event_raw beyond the grants, and did not verify PG17 transaction_timeout SET LOCAL semantics beyond the existing regression test's design."
  ]
}
```

Dispositions: explicit engine row writer/read-back/hash/check (01); accept ticker/demo limits and overflow test/runbook, retain approved conservative halt above resource ceiling rather than redesign automatic streaming (02); separate availability backoff from deterministic poison failures (03); cap max1000 and execute resource probe (04); define dispatch-tick, one binding per queue, raw event type/payload bound and publisher binding (05-09).

## Slice 2 plan review 3

Completed REVISE, observed claude-opus-5-5. Full response:

```json
{
  "verdict": "REVISE",
  "summary": "I checked the 'Final clarifications' against the round-2 findings (S2P2-01..09).\n\nEight of the nine are closed in the plan text:\n- **01:** the engine row is written once under keys 1 then 2 and read back. Every dispatch transaction checks the stored count, the hash input is canonical, and a composite FK plus a CHECK guard shard_id.\n- **02:** this is accepted as a declared liveness limit, consistent with Slice 0. Producer caps, the bootstrap ticker threshold (pgque.set_queue_config supports ticker_max_count, pgque.sql:4050-4101), a runbook and a pause-ticker test are in the plan.\n- **04:** the maximum is now 1000, with stress evidence required.\n- **05:** dispatch-tick is defined. The pinned force_tick bumps the event sequence past ticker_max_count*2+1000 (pgque.sql:5223-5226), so force_tick followed by ticker produces a tick.\n- **06:** binding uniqueness is now on queue identity.\n- **07:** only the pghelm.job type is accepted.\n- **08:** the 64KiB bound is enforced at ingestion.\n- **09:** publish-demo checks the binding before and after sending.\n\n**03 is only partly fixed, and the fix adds a new medium defect.** The new availability class sends three kinds of deterministic failure into unlimited backoff instead of the three-strike stop:\n- 53400 configuration_limit_exceeded, which is what the plan's own temp_file_limit raises;\n- 53200 out_of_memory;\n- connection loss caused by the window being processed: a FATAL transaction_timeout seen as a dead socket, or a backend OOM kill that restarts the cluster.\n\nThe same poison window can then loop forever, contradicting 'finite poison retries'. In the backend-kill case it crash-restarts the whole database every 30 seconds or less.\n\nThere is also one low gap: the bootstrap ticker threshold is fixed from that run's maxBatchEvents, but a later dispatch with a smaller configured limit isn't rejected.",
  "findings": [
    {
      "id": "S2P3-01-availability-class-swallows-deterministic-resource-and-crash-failures",
      "severity": "medium",
      "path": "docs/slice-2-plan.md",
      "evidence": "The final clarification classifies '08xxx, 57P01/2/3, 53xxx, client connection/socket errors' as availability failures. These 'retry with capped backoff 1000ms..30000ms ... without consuming the deterministic poison budget', and the plan defines no stop for them.\n\nThree deterministic, same-window failures land in that class:\n\n(a) **temp_file_limit.** The plan's resource guard is 'Apply temp_file_limit through the database operator's role configuration'. When it is exceeded, PostgreSQL raises SQLSTATE 53400 (configuration_limit_exceeded). receive materializes the whole window through the plpgsql SETOF and the get_batch_events tuplestore (pgque.sql:5361-5378). With a raw ceiling of up to 62.5MiB, the tuplestore spills past default work_mem. A temp_file_limit below that fails every retry of the same window, yet 53xxx means it retries forever and never halts or alerts as poison. 53200 out_of_memory on the same oversized window behaves the same way.\n\n(b) **transaction_timeout.** transaction_timeout=10s is FATAL (25P04) and terminates the session. If it fires while the dispatcher is in JS between statements (scanning or validating up to 1000 events), node-postgres delivers it as a client 'error' event. The next client.query then fails with a non-SQLSTATE 'not queryable' or connection error. The existing helper only rethrows the captured connectionError after work returns (src/db.ts:28,33). The failure is therefore classified as a client connection error (availability). This contradicts the clarification that 'transaction/statement budget exhaustion' counts toward the three strikes, and the outcome depends on timing.\n\n(c) **Backend killed by processing the window.** For example, the OOM killer takes the backend while it materializes a window from a trusted producer that ignored the bounds (the plan explicitly leaves materialization as a trusted-producer boundary). The dispatcher sees a socket close, and other sessions get 57P02 during crash recovery. Both are availability, so the dispatcher re-runs the same window after at most 30s and crashes the cluster again, indefinitely.\n\nAll three break the acceptance item 'finite poison retries'. In (c), a declared conservative halt becomes a repeating crash of the whole database.",
      "fix": "Carry the captured (prev_tick_id, cur_tick_id) fingerprint across availability failures.\n\n- When an availability-class failure happens after a window was captured, count it against a separate same-window budget (for example 3-5 consecutive). Halt with a sanitized 'window repeatedly lost connection/resources' message once the budget is reached. Reset the budget on any successful commit or on a different window.\n- Classify 53400, 53200 and 25P04 explicitly as deterministic budget failures when they occur after window capture. That includes 25P04 captured through the helper's error listener: surface connectionError.code instead of the secondary 'not queryable' error.\n- Keep pure before-window connection failures (refused connections, 57P01 while idle) on unlimited capped backoff.\n\nTests:\n- a role-level temp_file_limit lower than a maximum-size window halts after the budget, with the cursor unchanged;\n- a transaction_timeout that fires between statements counts against the window budget;\n- repeated backend termination on the same window halts, while termination followed by a healthy retry recovers."
    },
    {
      "id": "S2P3-02-runtime-batch-limit-not-validated-against-recorded-threshold",
      "severity": "low",
      "path": "docs/slice-2-plan.md",
      "evidence": "At bootstrap the plan sets ticker_max_count=max(1,min(500,floor(maxBatchEvents/2))) and records it in source. maxBatchEvents, however, is per-process configuration (dispatcher.test.ts:19 passes it on every call).\n\nScenario: the queue is provisioned with the default 1000, so the threshold is 500. A later `dispatch` runs with the limit set to 50. Ordinary ticks then carry up to about 500+ events, so every nonempty window raises 54000 and the dispatcher stops immediately, with no producer misbehavior or ticker outage involved.\n\nThe runbook covers only raising a limit configured below 1000. Nothing rejects a runtime limit that is incompatible with the recorded threshold.",
      "fix": "In dispatchOnce, compare config.maxBatchEvents with the threshold recorded in source. Reject at startup, with a fixed message, any value below 2 \u00c3\u2014 that recorded threshold (or whatever ratio the bootstrap formula implies). Changing the limit then requires an explicit, reviewed set_queue_config update. Add a unit test or a CLI lifecycle test for this."
    }
  ],
  "coverage": [
    "Read the revised plan text supplied, including the new 'Final clarifications' section, which supersedes earlier bounds. I did not recompute its SHA256.",
    "Checked each round-2 finding (S2P2-01..09) against the clarifications. 01, 02 (as a declared Slice 0 liveness limit), 04, 05, 06, 07, 08 and 09 are closed in the plan text. 03 is partly closed; see S2P3-01.",
    "Checked the pinned vendor/pgque/pgque.sql:\n- set_queue_config parameter list and ticker_max_count validation (4050-4123);\n- the final force_tick override, which bumps the event sequence by max_count*2+1000 and inserts no tick (5197-5239);\n- ticker threshold logic (734-789);\n- receive materialization and 54000 (5342-5387);\n- the queue table defaults (100-122).",
    "Re-traced the existing transaction helper error capture (src/db.ts:24-44) for how the new classification sees a FATAL error between statements. Rechecked the dispatcher.test.ts config shape (shardCount and maxBatchEvents passed per call), docs/slice-2-smoke.md and src/ticker.ts schedulerCall (key 3) for dispatch-tick.",
    "Relied on the round-2 reading of src/config.ts, src/cli.ts, src/smoke.ts, migrations, tests/helpers/commit-proxy.ts, migrations.test.ts, docs/slice-0.md and review-log.md. Those files were not re-read this round."
  ],
  "limitations": [
    "I could not run commands or tests, so no test result is claimed. src/dispatcher.ts, src/envelope.ts and migrations/0002-inbox.sql don't exist yet, so this reviews the plan only.",
    "S2P3-01 rests on PostgreSQL 17 behavior that I know but did not execute here:\n- temp_file_limit raises 53400;\n- transaction_timeout is FATAL 25P04;\n- node-postgres delivers backend errors that arrive while idle as client 'error' events;\n- tuplestore spill behavior for SETOF plpgsql.\nThe plan's executed allowlist and stress tests should confirm them.",
    "I did not re-read files unchanged since the previous round. I did not check whether docs/slice-2-smoke.md has been updated for the new clarifications, because the plan says the walkthrough is maintained later."
  ]
}
```

Accepted: all failures after window capture share a finite same-window budget, only pre-window connectivity uses unlimited bounded backoff. Preserve first backend error over secondary socket/not-queryable errors (regression reproduced). Record provisioning receive floor and reject lowering it.

## Slice 2 plan round 4 — APPROVED

Provider: Claude CLI 2.1.302; observed model claude-opus-5-5; default model selection. Exact plan SHA256: 4e295ca44dc647a4797b3c10df56c156517d72bc8ca44bbacfe1ae778ac70fda. Runner check exited 0: Approval matches the current plan. Approval is for the plan only.

{
    "verdict":  "APPROVED",
    "summary":  "Both round-3 findings are closed, and I found no new material defect in the revised paragraphs or in the helper change.\n\n**S2P3-01 (same-window budget):**\n- Every failure after a window is captured (socket loss, resource or timeout error) now counts toward one three-attempt budget for that window, whatever the SQLSTATE.\n- The count carries through outages and busy polls before the window is captured. It resets only after a committed transaction (progress or idle) or a new window.\n- Only connection-level errors before window capture get unlimited capped backoff, and 53300 is the only 53xxx code included. 53200, 53400 and 25P04 are excluded from unlimited retry.\n- Same-window backend kills, low temp_file_limit, and between-statement transaction_timeout cases are tested.\n- In the working tree, src/db.ts:28 keeps the first client error (`connectionError ??= error`), and :39 throws it ahead of the follow-on not-queryable error. tests/integration/migrations.test.ts:136-146 now runs a statement after the timeout and asserts code 25P04.\n- A lost COMMIT response is safe under this budget. If the commit went through, the next attempt sees a new window and the count resets; if it didn\u0027t, the same window is retried and counted.\n\n**S2P3-02 (batch limit):**\n- source records initial_batch_limit, and dispatchOnce refuses a lower configured limit before allocating a batch. Raising it up to 1000 is allowed.\n- The limit-2 â†’ 1 (rejected) â†’ 3 (recovers the overflowed batch) test covers the edge where max(1, floor(2/2)) = 1.\n\nAll earlier findings (S2P-01..09, S2P2-01..09) stay closed. The plan body still contains earlier wording (a maximum of 10000, the UNIQUE triple, the generic three-failure rule), but the plan says explicitly that its later clarifications replace it. The implementation and final inspection should follow the final clarifications.",
    "findings":  [

                 ],
    "coverage":  [
                     "Read the revised plan text supplied, including the \u0027Round3 correction\u0027 and initial_batch_limit paragraphs. I did not recompute the SHA256.",
                     "Checked the S2P3-01 disposition against each failure path I raised last round:\n- 53400 from temp_file_limit;\n- 53200;\n- FATAL 25P04 arriving between statements;\n- a backend killed by window processing;\n- the interaction with COMMIT-response loss;\n- busy polls and gate handoff to another dispatcher, which advances the window and resets the count.",
                     "Read the working-tree src/db.ts transaction() (lines 24-44) to confirm the first error is preserved and preferred. Read tests/integration/migrations.test.ts:136-146 for the updated regression asserting 25P04.",
                     "Checked S2P3-02 against the bootstrap ticker_max_count formula. Re-confirmed set_queue_config ticker_max_count validation (vendor/pgque/pgque.sql:4050-4101) and receive\u0027s 54000 overflow (5366-5370) for the limit-2/1/3 test.",
                     "Relied on earlier rounds\u0027 reading of the remaining repository files and pinned PgQue SQL. Those files were not re-read this round."
                 ],
    "limitations":  [
                        "I could not run commands or tests. No result is claimed for the updated 25P04 regression or for any planned test.",
                        "src/dispatcher.ts, src/envelope.ts and migrations/0002-inbox.sql don\u0027t exist yet, so this approves the plan only, not an implementation. Whether the budget really survives in-process outages and resets correctly must be checked at final inspection.",
                        "PostgreSQL 17 behavior was not executed here: 53400 from temp_file_limit, FATAL 25P04, and node-postgres delivering backend errors that arrive while idle as client error events. The plan requires executed tests for these.",
                        "I did not re-check whether docs/slice-2-smoke.md, README or .env.example reflect the final clarifications. The plan defers those to implementation."
                    ]
}


## Slice 2 interim adversarial repairs and independent Codex review

Snapshot reviewed: fc41e126b4e5693d3c6fb2a454ef395393e02432, baseline f2286a05f76bccbf040034fc5bf695ecfe93208e. Local approved plan supplies the spec; no external issue tracker is configured. Optional skill setup command is /setup-matt-pocock-skills; it is not required for this supplied spec.

Interim Codex QA found two material defects. The actual validator accepted year-zero timestamps, then PostgreSQL rejected the INSERT and poisoned the batch. A mixed-batch integration test failed before structural rejection was added. All binding-stage errors were fatal, including availability failures; unit and two real backend-termination cases failed before classification was narrowed to actual identity conflicts. Both repairs passed afterward. A compiled CLI test also exposed ticker startup checking the unrelated demo subscription; it now verifies the dispatch binding when SOURCE_GENERATION is set. The same CLI test passed after repair.

### Standards axis

Hard violations: 0. Production code/migration review traced requireSource, requireSmokeQueue, validateEnvelope and transaction callers. Explicit parameterized SQL, one client per transaction, database arbitration, sanitized errors, source/job uniqueness and routing constraints conform. No warranted judgment-call smells: extracting the different binding checks would obscure transaction placement; current branches/types are proportionate. Reviewer excluded its authored chaos tests. Static review only, no new runtime claims.

### Spec axis

Remaining material findings: 0. Atomic complete-batch handoff, exact raw/jsonb identity checks, source-incarnation checks and final same-window retry budget match the approved plan. Prior timestamp and connection-classification defects are closed. No worker/lease/cleanup scope expansion or benchmark claim. Bounds/permission/order tests were still pending at this snapshot and were not certified. Static review in separate clean detached worktree; runtime gates are host evidence.

## Slice 2 stress-discovered repair and final host proof

Candidate b9e130e: 82/82 tests, nine files, 67 integration and15unit; no skipped tests. Frozen install/typecheck/lint/build/fulltest/diffcheck all exit0 in clean C:\Users\Khang\pw\pghelm-slice2-verify. Exact output committed under docs/evidence/slice-2-commands.json and slice-2-tests.json. Vitest97.35s; not a benchmark.

Maximum1000x65536-byte case reached server10s timeout with unchanged cursor/zero jobs/receipts. It exposed query25P04 being masked by a generic disconnect during ROLLBACK. A focused realSQL+controlledlateevent regression failed first; capturing originalError before awaiting rollback fixed it. Both that regression and prior asynchronous timeout regression passed, followed by the fullclean suite. Final maxcase preserves25P04. Codex incremental Spec review fc41e12...b9e130e found no new defect; reviewer reran no tests. Sampled XID evidence is not exhaustive Subtrans proof, and the maximum workload did not commit.

Plan round4 result path: C:\Users\Khang\tmp\pghelm-slice2-plan-4\claudex-_ysozp1x\result.json. Its exact fullresponse is retained above. Fresh final Claude inspection follows host proof; no inspection verdict is presumed.

## Slice 2 final inspection round 1 — REVISE

Snapshot cb11d5b, SHA256 a140608ddd9134c69cda54e057edbeeb4dee04d0ae965eafa5f4c34c9b0163d3. Fresh Claude CLI2.1.302, observed claude-opus-5-5, defaults;448.08s. Result: C:\Users\Khang\tmp\pghelm-slice2-inspect-1\claudex-dr10_r35\result.json. This is not approval.

{
    "verdict":  "REVISE",
    "summary":  "The implementation follows the approved plan\u0027s final clarifications closely:\n- **Transaction protocol:** a separate-statement gate on key 2; preflight binding, then next_batch_info window capture, then a binding recheck under the subscription\u0027s FOR UPDATE lock, receive, and another recheck. Batch ID and duplicate-msg_id assertions, read-only savepoints that are released before inserts, a three-code conversion allowlist, NULL-safe replay, a coverage check, ack=1, and COMMIT-tag checking are all present.\n- **Same-window budget:** it carries through busy polls and failures before a window is captured. Only connection-level availability errors get capped backoff.\n- **Configuration and binding:** the engine singleton is read back, stored shard count and initial_batch_limit are enforced each transaction, one binding is allowed per queue incarnation, the ticker threshold is recorded, and smoke/dispatch names are kept separate.\n\nOne high-severity defect remains:\n- **Permanent halt from a validated timestamp:** an envelope that passes validation can still fail the PostgreSQL timestamptz cast. That cast runs outside the savepoint, during the job INSERT, so it rolls back the whole batch every time. After three attempts the dispatcher stops, and the runbook offers no recovery path.\n\nTwo low-severity issues:\n- **CLI hides safe error messages:** the top-level handler discards fixed, safe messages for provisioning and configuration failures, so they can\u0027t be diagnosed.\n- **Resource documentation:** the docs say 1000Ã—64KiB is \u0027supported\u0027, but the evidence shows it does not commit. The stress test used highly compressible payloads, a timed-out window has no runbook entry, and each event\u0027s payload is sent to the database up to five times.\n\nNo test results are claimed by this review.",
    "findings":  [
                     {
                         "id":  "S2F-01-createdAt-cast-outside-savepoint-poisons-window",
                         "severity":  "high",
                         "path":  "src/envelope.ts",
                         "evidence":  "**Validator side.** src/envelope.ts:8 validates createdAt with `z.iso.datetime()`. In the installed zod 4.6.7 (v4/core/regexes.js:89-90, 104), the seconds part of that regex is `[0-5]\\d(?:\\.\\d+)?`, so the number of fractional-second digits is unbounded. The only extra check is the year-0000 refine.\n\n**Database side.** src/dispatcher.ts:107-110 converts the value during the job INSERT with `($9::jsonb-\u003e\u003e\u0027createdAt\u0027)::timestamptz`. That INSERT runs after `RELEASE SAVEPOINT input_validation` (line 104), so it is outside the savepoint.\n\n**Failure scenario:**\n1. A producer publishes an otherwise valid version-1 envelope (well under 64KiB and 32 levels of nesting) whose createdAt is `2026-10-18T12:00:00.` followed by about 150 digits and `Z`.\n2. Zod accepts it, the schemaVersion jsonb check passes, and the lookup finds no existing job.\n3. PostgreSQL\u0027s timestamptz_in parses into a fixed buffer of MAXDATELEN (128) + MAXDATEFIELDS bytes. ParseDateTime returns DTERR_BAD_FORMAT, which raises 22007 invalid_datetime_format inside the INSERT.\n4. The error is outside the savepoint and 22007 is not on the allowlist anyway, so stageMessage throws and the whole transaction rolls back. The failure is recorded as DispatchFailure stage=\u0027stage\u0027 with the window set.\n5. runDispatcher sees the same window fail three times and halts. Every restart reproduces the failure, and the runbook forbids ack, drop or repositioning, so the pipeline stays stopped with no recovery path.\n\nThis is the same class of bug as the year-zero defect fixed in the review log (docs/review-log.md, \u0027interim adversarial repairs\u0027). That fix targeted one input instead of the underlying cause: a PostgreSQL conversion of producer-controlled data that happens outside the validation savepoint. It contradicts the plan\u0027s \u0027Structural invalidity quarantines with fixed bounded reasons\u0027 and the acceptance item \u0027quarantine ... PostgreSQL conversion edges\u0027.\n\nThis is derived from the PostgreSQL 17 datetime.c buffer limit and was not executed here.",
                         "fix":  "Move the timestamptz conversion into the read-only savepoint query. For example, select `($1::jsonb-\u003e\u003e\u0027createdAt\u0027)::timestamptz` together with the schemaVersion check, and pass the converted value to the INSERT instead of re-casting.\n\nOnly put 22007 and 22008 on the quarantine allowlist after a PG17 test has actually produced them.\n\nAlso bound the format in Zod, for example `z.iso.datetime({ precision: 3 })` or a maximum length of about 35 characters, and share that bound with publish-demo.\n\nAdd mixed-batch integration cases:\n- a createdAt with a 200-digit fractional part;\n- a createdAt at the upper year boundary.\n\nIn both cases the bad event should be quarantined while a valid sibling event commits. Also check that the job INSERT contains no other cast of producer-controlled data."
                     },
                     {
                         "id":  "S2F-02-cli-discards-safe-fixed-diagnostics",
                         "severity":  "low",
                         "path":  "src/cli.ts",
                         "evidence":  "src/cli.ts:72-77 logs only `{ error: \u0027configuration_or_database_failure\u0027 }` for any error that is not a DispatchFailure. That discards fixed messages the code throws on purpose and that contain no input data:\n- \u0027Unknown command\u0027 (line 13, so no usage text is printed);\n- the config errors \u0027Smoke and dispatch queue/consumer names must differ\u0027 and \u0027explicit SOURCE_GENERATION ... required\u0027;\n- ENGINE_CONFIG_MISMATCH and \u0027Existing queue cannot be adopted\u0027 from provisionSource;\n- \u0027Smoke cannot consume a registered dispatcher queue\u0027;\n- \u0027Demo count must be within the configured bounded range\u0027;\n- the binding mismatch from requireSource on the dispatch-tick and ticker paths.\n\nIt also drops the SQLSTATE of database errors raised by provisioning or publishing. For example, provisionSource waits on advisory key 2 under the pool\u0027s 1s lock_timeout and can fail with 55P03 while a dispatch transaction runs.\n\nThe walkthrough (docs/slice-2-smoke.md steps 2-4) tells the user to repeat dispatch-init and to rerun when busy. With a changed SHARD_COUNT, a reused queue name or a wrong generation, every case prints the same uninformative line. The plan asked for fixed safe messages, not for removing all diagnostics.",
                         "fix":  "Add a SafeError class (or a code allowlist) for the fixed messages above and log its message. For any other error, log only a validated five-character SQLSTATE when one exists, and keep redacting raw database message and detail text. Extend the CLI test so the adoption-refused and shard-mismatch cases assert the specific safe diagnostic while still asserting the secret marker is absent."
                     },
                     {
                         "id":  "S2F-03-max-resource-envelope-misdocumented-and-understated",
                         "severity":  "low",
                         "path":  "docs/slice-2.md",
                         "evidence":  "**Documentation contradicts the evidence.** docs/slice-2.md section G (\u0027Resource and recovery runbook\u0027) says the maximum receive limit is 1,000 and the \u0027supported raw payload size is 64KiB each\u0027. The executed evidence (S2_MAX_BATCH in docs/evidence/slice-2-commands.json) shows that workload hit the 10s transaction timeout after only 39 of 1,000 validations.\n\n**The stress test understates the cost.** The test (tests/integration/dispatcher-bounds.test.ts:50-52) fills payloads with `\u0027x\u0027.repeat(...)`. That compresses almost completely under TOAST/pglz, so storage, temporary-file and transfer costs for incompressible 64KiB payloads are understated.\n\n**No recovery path for timed-out windows.** The runbook only covers receive overflow (54000), where the remedy is raising the limit. A window halted by transaction or statement timeout or by 53400 is still within the configured limit, so the runbook gives the operator nothing to do. Nothing establishes which window sizes are safe under the default ticker threshold of 500.\n\n**Untested temp_file_limit.** The grant recipe sets temp_file_limit=\u002764MB\u0027. That value was not tested against a maximum window: receive materializes through nested plpgsql SETOF tuplestores in get_batch_events and receive (pgque.sql:2206-2211, 5361-5378), and the temp_file_limit test only used an artificial sort.\n\n**Redundant transfers.** The implementation sends each payload to the database up to five times per event: the replay check $3, the schemaVersion cast, the lookup $4, the job INSERT $9 and the receipt INSERT. It converts the payload to jsonb up to three times. This likely contributes to the timeout.\n\nThe plan accepted a conservative halt as a failure mode, but it also required the bounds to be reported honestly.",
                         "fix":  "Documentation:\n- Remove the word \u0027supported\u0027 for 1000Ã—64KiB.\n- State the measured result: 1000Ã—64KiB did not commit on the reference host; the safe envelope is unmeasured.\n- Add a runbook entry for windows halted by timeout or resources. It should preserve the window and require a separately reviewed change, and it should say that raising the limit does not help.\n- Either derive temp_file_limit from a measured peak or mark it as untested.\n\nTesting: repeat the stress test with incompressible payloads, and time receive and staging separately.\n\nCode (optional): cut redundant transfers. Compare replay content only when a receipt exists, and cast once by combining validation, conversion and insert into one statement or a CTE."
                     }
                 ],
    "coverage":  [
                     "Read every file in the change manifest via the supplied diff. The diff covers migrations/0002-inbox.sql, src/dispatcher.ts, src/envelope.ts, src/config.ts, src/cli.ts, src/db.ts and src/smoke.ts; all new and changed tests and helpers; the docs (slice-2.md, slice-2-smoke.md, slice-2-plan.md, review-log.md additions, README, AGENTS, .env.example); and both evidence JSON files.",
                     "Read the current files in the worktree: src/db.ts, src/cli.ts, src/ticker.ts (schedulerCall, requireConsumer, runTicker), src/migrate.ts, and the package.json scripts.",
                     "Traced callers and writers of shared state:\n- transaction() callers: migrate, schedulerCall, smoke, provisionSource, dispatchOnce, publishDemo, and the CLI requireSource paths;\n- advisory keys 1, 2 and 3 across migrate, provisionSource, dispatchOnce and schedulerCall;\n- readConfig and readDispatchConfig consumers;\n- requireSmokeQueue on the migrate and smoke paths;\n- the ticker startup branch when SOURCE_GENERATION is set;\n- error handling in the CLI top-level catch.",
                     "Checked against the pinned vendor/pgque/pgque.sql:\n- create_queue (queue_data_pfx, queue_id sequence) and drop_queue at 1422-1593;\n- next_batch_info at 1959-2009;\n- get_batch_events materialization at 2178-2214;\n- the 5-argument next_batch_custom (FOR UPDATE OF s, active-batch reuse returning a stable prev/cur tick, batch_id allocation) at 5657-5882;\n- finish_batch at 5884-5919;\n- receive (54000 overflow, empty-batch auto-finish) and ack at 5342-5395;\n- subscribe and unsubscribe at 6965-6980;\n- the cooperative next_batch_custom overload at 6170, confirmed to have a different signature.",
                     "Confirmed the installed zod 4.6.7 datetime regex (fractional seconds `\\.\\d+`, unbounded) in the main checkout\u0027s node_modules, C:\\Users\\Khang\\pgHelm.",
                     "Checked the implementation against each item in the plan\u0027s final clarifications and Round3 correction: engine read-back and FK/CHECK; hash input; maximum 1000; publish-demo bounds and binding checks; ticker threshold; UNIQUE(queue_id, oid); event type and 64KiB ingestion check; dispatch-tick; the availability/same-window budget semantics; initial_batch_limit; first-error preservation in transaction()."
                 ],
    "limitations":  [
                        "I could not run commands, tests, git or PostgreSQL, so no test result is claimed. S2F-01 rests on PostgreSQL 17 timestamptz_in and ParseDateTime buffer behavior (MAXDATELEN), known from source but not executed here. The exact character threshold should be confirmed by the recommended test.",
                        "node_modules is not installed in this worktree. I inspected zod in the main checkout, C:\\Users\\Khang\\pgHelm, whose lockfile version matches package.json (4.6.7).",
                        "I did not recompute the plan, diff or manifest SHA256 values.",
                        "I did not re-read docs/slice-0.md, tests/integration/pgque.test.ts, lifecycle.test.ts, unit/config.test.ts, ci.yml or infra/compose.yaml, and I relied on earlier review rounds for them. I did not inspect pg-pool or pg client internals beyond what I already know about error-event delivery.",
                        "The temp_file_limit and TOAST/tuplestore statements in S2F-03 are inferences from the pinned SQL structure, not measurements."
                    ]
}


## Slice 2 final repair dispositions and repeated host proof

S2F-01 accepted: actual150-digit fractional timestamp caused failing mixed-batch test. Read-only savepoint now covers timestamptz conversion; demonstrated22007 quarantines. INSERT reuses PostgreSQL-normalized text, with an exact microsecond assertion. Remaining UUID/jsonb casts use previously validated input. S2F-02 accepted: CLI exact safe-message allowlist and validated SQLSTATE; engine/adoption diagnostics and actual auth28P01 with redacted synthetic marker tested. S2F-03 accepted: ceiling/capacity distinction, untested64MB example, timeout/resource runbook, repeated transfer/conversion cost, and second random-byte base64 stress case with separate receive/stage measurements. Optional SQL optimization deferred pending measurement/review.

Candidate2e9aa0e:83/83 tests in9files,68integration/15unit,zero skipped; fullclean frozen install/typecheck/lint/build/test/diffcheck all exit0. Vitest111.62s, command113.241s. Compressible and incompressible maximum cases both receive1000 then safely timeout25P04;0durablejobs/receipts and unchangedcursor. Evidence files replaced with this latest run; earlier82case run remains in Git history. Codex incremental static QA cb11d5b...130aa2e found no new consequential defect in repairs; it reran no runtime gates. Fresh Claude round2 follows, with no presumed approval.

## Slice 2 Claude final inspection round 2 - REVISE

Snapshot7934109, hash3f613bec7ced174e08eda97efccab466c7d396df0571469711464152ac369c66; runner `C:\Users\Khang\tmp\pghelm-slice2-inspect-2\claudex-liab9zwi\result.json`. Observed claude-opus-5-5;361.81s. Both configured inspection rounds used. Full response follows; no test execution by reviewer is implied.

{
  "verdict": "REVISE",
  "summary": "All three round-1 findings are repaired.\n- **S2F-01:** the timestamptz conversion now runs inside the read-only savepoint and returns 22007, which is quarantined. The job INSERT only reuses values that have already been checked: a Zod-valid UUID, jsonb text that passed the cast, and PostgreSQL's normalized timestamp text.\n- **S2F-02:** the CLI logs only an allowlist of fixed messages, plus a SQLSTATE after checking its format.\n- **S2F-03:** the docs now say that 1,000 × 64KiB did not commit, mark the 64MB temp_file_limit as untested, and add a runbook entry for windows halted by timeout or resource exhaustion.\n\nI re-traced the protocol against the final clarifications and found it intact:\n- **Transaction:** the advisory gate runs as its own statement before binding preflight, then next_batch_info, then a binding recheck under the subscription lock, then receive and a second recheck. Batch identity and duplicate msg_ids are asserted. Replay is compared NULL-safely, savepoints are read-only, there is a coverage check, ack must return 1, and the COMMIT tag is checked.\n- **Retry budget:** one same-window budget carries through busy polls and failures before a window is captured, with capped backoff for availability errors only.\n- **Configuration:** the stored engine shard count and recorded initial_batch_limit are enforced, and only one binding is allowed per queue incarnation.\n\nOne medium defect remains, plus two low ones:\n1. **(Medium) Large batches never proven to commit.** The plan's acceptance item for a 1,000-event maximum test with savepoint/Subtrans evidence is still largely unmet. Both maximum-size runs timed out after about 38 events. No test commits more than 15 events in one transaction, so the default limit (1,000) and ticker threshold (500) have no evidence of committing a large window.\n2. **(Low) Timestamps can shift silently.** Timestamps go through text and back using the session's DateStyle/TimeZone, so a non-ISO DateStyle can corrupt stored times without any error.\n3. **(Low) Fatal halts look like ordinary failures.** A fatal source-content conflict and the internal assertion failures all log as stage + XX000. Nothing logged says the halt was fatal or why.\n\nNo test result is claimed by this review.",
  "findings": [
    {
      "id": "S2F2-01-max-count-and-subtrans-path-never-exercised-to-commit",
      "severity": "medium",
      "path": "tests/integration/dispatcher-bounds.test.ts",
      "evidence": "**The plan requires** a '1000-event default maximum test with read-only savepoints and Subtrans evidence (no XID-generating inserts before savepoint release)'. The final clarifications add that 'Maximum-size receive stress and Subtrans checks must be executed'.\n\n**What the evidence shows** (docs/evidence/slice-2-commands.json, S2_MAX_BATCH):\n- Both maximum runs reached only 39 and 37 validations in about 9.6s of staging (stagingMs 9707 and 9551) before 25P04. That is roughly 250ms per event.\n- XID samples exist only for events 1, 16 and 32.\n\n**What the rest of the suite covers.** No test commits a large batch. The largest committed transaction is the 15-event mixed batch in dispatcher.test.ts; every other committed batch has 5 events or fewer.\n\n**Consequences:**\n- 1,000 savepoint/release cycles in one transaction, and the 64-subxact cache boundary, have never run. Subtrans behaviour at the configured maximum is unobserved.\n- The default configuration (MAX_BATCH_EVENTS=1000, ticker_max_count=500 set by provisionSource) has no evidence that any window of hundreds of events commits within the 10s transaction_timeout.\n- The roughly 250ms per maximal event is unexplained. docs/slice-2.md section F says it does not isolate the cause. If cost scales with payload size, windows of in-spec payloads well below 64KiB at the default 500-event tick threshold would deterministically exhaust the three-attempt same-window budget and halt.\n\nThe docs disclose this honestly, but the acceptance obligation itself remains open and the default operating point is unproven.",
      "fix": "Add a test that commits at the configured maximum count with small payloads, for example 1,000 events of about 200 bytes. It should:\n- assert committed with 1,000 receipts and jobs;\n- sample XID locks throughout, including events after 64 and up to 1,000;\n- record pg_stat_slru 'Subtrans' (or pg_stat_get_backend_subxact) before and after, and assert no subxid overflow;\n- record the elapsed time.\n\nAlso run and record a 500-event window with a moderate payload size, for example 4–16KiB, to establish whether the default ticker threshold can commit within 10s.\n\nIf it cannot, either lower the bootstrap ticker threshold or MAX_BATCH_EVENTS default to a measured value, or document the measured safe envelope as the default operating limit. Investigate the per-event cost; the five raw-payload transfers already noted in section G are the obvious candidate. Any optimization stays a separate reviewed change."
    },
    {
      "id": "S2F2-02-timestamp-text-roundtrip-depends-on-session-datestyle",
      "severity": "low",
      "path": "src/dispatcher.ts",
      "evidence": "stageMessage takes PostgreSQL's output text `((... )::timestamptz)::text` and re-inputs it with `$10::timestamptz` in the job INSERT. dispatchOnce likewise reads `created_at::text` from receive and re-inputs it as ingress_event.source_created_at.\n\nThe output format follows the session's DateStyle and TimeZone, and neither createPool (src/db.ts:18) nor dispatchOnce pins them.\n\nScenario:\n1. The operator's role or database sets DateStyle='SQL, MDY' (or 'Postgres') with TimeZone='Asia/Kolkata'.\n2. PostgreSQL prints the time with the zone abbreviation 'IST'.\n3. Re-input resolves 'IST' through timezone_abbreviations. In the Default set that is not India, so the value shifts.\n4. producer_created_at and source_created_at are stored silently wrong, with no error.\n\nThe PostgreSQL docs warn that non-ISO DateStyles may not read back correctly. docs/slice-2.md section H's claim of exact preservation therefore holds only under ISO DateStyle. Existing tests run with the image default, ISO.",
      "fix": "Choose one:\n- In dispatchOnce, add `SET LOCAL DateStyle = 'ISO'` and `SET LOCAL TimeZone = 'UTC'` after SET TRANSACTION.\n- Avoid the text round trip. Cast server-side in the INSERT with `($9::jsonb->>'createdAt')::timestamptz`, which the savepoint has now proven converts. For source_created_at, select it as epoch microseconds or insert it via a server-side expression.\n\nAdd a regression test that sets DateStyle='SQL, DMY' with a non-UTC TimeZone and asserts the stored instants are exact."
    },
    {
      "id": "S2F2-03-fatal-halts-indistinguishable-in-diagnostics",
      "severity": "low",
      "path": "src/dispatcher.ts",
      "evidence": "DispatchFailure maps every non-SQL error to sqlstate 'XX000'. The halt log in runDispatcher (src/dispatcher.ts) and the CLI's DispatchFailure branch (src/cli.ts:88-89) contain only stage, window, sqlstate, fingerprint and windowFailures. They omit `fatal` and any reason code.\n\nAs a result, these failures at stage 'stage' all produce identical sanitized output (XX000 with a fingerprint):\n- SOURCE_CONTENT_CONFLICT, which halts immediately and needs source reconciliation;\n- 'Invalid received batch identity';\n- 'Incomplete durable source coverage';\n- an unexpected JS TypeError.\n\nThe same applies at stage 'binding': SOURCE_BINDING_MISMATCH and an unexpected non-SQL exception look the same. The plan says 'Dispatcher errors expose fixed messages, safe SQLSTATE and stage/window fingerprint'. The runbook (docs/slice-2.md section G) prescribes different operator actions for a content conflict, a binding mismatch and a poison window, yet the logs do not identify which one occurred.",
      "fix": "Carry an allowlisted reason on DispatchFailure, chosen from fixed internal codes:\n- SOURCE_CONTENT_CONFLICT\n- SOURCE_BINDING_MISMATCH\n- BATCH_IDENTITY\n- COVERAGE\n- ACK_FAILED\n- RECEIVE_OVERFLOW\n\nOtherwise use 'unclassified'. Log that reason and `fatal` in both runDispatcher and the CLI. Extend the existing content-conflict test, and add a CLI case, to assert the reason appears while raw payload text stays absent."
    }
  ],
  "coverage": [
    "Read the full plan text supplied (including the final clarifications, the Round3 correction and the initial_batch_limit paragraph), the complete tracked diff and the host dispositions. I did not recompute any SHA256 values.",
    "Read these files from the worktree: src/db.ts, src/ticker.ts (schedulerCall, requireConsumer, runTicker), src/cli.ts and package.json. The diffs of src/dispatcher.ts, src/envelope.ts, src/config.ts, src/smoke.ts, migrations/0002-inbox.sql, all new or changed tests, tests/helpers/commit-proxy.ts, the docs and both evidence JSON files were read in full.",
    "Checked each S2F repair:\n- S2F-01: the timestamptz cast is inside SAVEPOINT input_validation, the allowlist is 22P02/22P05/22003/22007, and the INSERT reuses only Zod-checked UUIDs, jsonb text that already passed the cast, and the normalized timestamp.\n- S2F-02: the CLI safeMessages allowlist and format-checked SQLSTATE.\n- S2F-03: the docs/slice-2.md section F/G wording and the compressible/incompressible stress cases.",
    "Traced shared-state callers and writers:\n- transaction() callers: migrate CLI, schedulerCall, smoke, provisionSource, dispatchOnce, publishDemo, and the dispatch-tick and ticker requireSource paths.\n- Advisory keys 1, 2 and 3.\n- readConfig and readDispatchConfig consumers.\n- requireSmokeQueue on the migrate and smoke paths.\n- runTicker's global pgque.ticker(), maint, retry and rotation steps.\n- How pg-pool connection-timeout messages are classified by the availability regex.",
    "Checked vendor/pgque/pgque.sql for row and table locking (FOR UPDATE, NOWAIT, and the rotation step1 at 880-960) that could interact with next_batch_info's FOR UPDATE OF s and lock_timeout.",
    "Checked envelope edge cases against the PostgreSQL casts: lone surrogates, NUL, numeric overflow, duplicate keys, schemaVersion 1e0/1.0, uppercase UUID, fractional-second rounding at year 9999, and Zod's date and leap-year validation.",
    "Checked runDispatcher's budget and reset semantics: busy versus idle, availability failures before window capture, fatal 54000 and binding/content conflicts, and the backoff schedule.",
    "Compared the evidence counts (83 tests: 68 integration and 15 unit; 11, 16 and 6 dispatcher cases) against the test files."
  ],
  "limitations": [
    "I could not run commands, tests, git or PostgreSQL, so no test result is claimed. The per-event cost in S2F2-01 is read from the committed evidence; its cause was not diagnosed.",
    "S2F2-02 relies on PostgreSQL 17 DateStyle output and timezone-abbreviation input behaviour (the Default abbreviation set) that I know but did not execute here.",
    "I did not re-read docs/slice-0.md, src/migrate.ts, tests/integration/pgque.test.ts, lifecycle.test.ts, tests/unit/config.test.ts, infra/compose.yaml or ci.yml. I relied on earlier rounds for those files.",
    "I did not inspect the pg or pg-pool sources in node_modules; this worktree may not have node_modules. Error-message and event-delivery behaviour is taken from my knowledge of pg 8.x.",
    "I did not verify that HEAD 7934109 differs from the evidence candidate 2e9aa0e only in documentation; I accepted the manifest and diff as supplied."
  ]
}

## Slice 2 inspection2 dispositions and final proof

S2F2-01 accepted: added strict1000x320B and500x4096B must-commit tests, with XID samples through1000 and actual PG17 subtransaction SLRU counters.1000 initially failed10s budget; reduced seven per-new-event SQL calls to five while preserving read-only validation savepoints, unique constraints and atomic ack. Existing source-replay tests caught raw-text normalization in the first combined insert; explicit text parameter typing fixed it. No timeout or assertion was relaxed.

S2F2-02 accepted: reproduced3h30 timestamp shift under SQL,DMY/Asia-Kolkata; SET LOCAL ISO/UTC fixes it, with session restoration asserted. S2F2-03 accepted: allowlisted reason/fatal/halting logs distinguish source conflicts, binding failures, overflow and internal assertions without exposing payloads. Unit and actual CLI tests cover redaction.

Final clean candidate67b8297: install/typecheck/lint/build/test/diffcheck all exit0;87/87 tests in9files,71integration/16unit,zero skipped;126.51s Vitest/128.698s test command. Raw evidence files replaced with this run. Codex independent static QA7934109...67b8297 found no new correctness defect; no runtime execution by that reviewer.

Claude inspections2/2 and repair rounds2/2 used. Both inspection verdicts were REVISE; repaired snapshot67b8297 has no fresh Claude approval. Report the review hold and unreviewed edits to the user; do not silently exceed the invoked skill's budget. Manual smoke and Slice3 remain unstarted. An accidental PowerShell transcript encoding rewrite was restored from the prior Git blob; historical transcript content is preserved and only the new response/dispositions appended.

## User-authorized Claude inspection3 and paired smoke

User explicitly authorized an additional Claude QA after the configured two-round budget. Fresh inspection at107bb87; host/builder Codex, inspector Claude CLI default, observed claude-opus-5-5. Elapsed306.37s; result `C:\Users\Khang\tmp\pghelm-slice2-inspect-3\claudex-v1102di6\result.json`. Verdict REVISE. Full response follows.

{
  "verdict": "REVISE",
  "summary": "All three inspection-2 repairs are present, and I found no correctness regression from them in the transaction protocol.\n\n- **S2F2-01 (seven SQL calls per event down to five):** each new event now makes five calls: replay check, SAVEPOINT, combined lookup and conversion, RELEASE, then one combined job and receipt insert. Both writes run after RELEASE. Their unique, CHECK and foreign-key constraints are all checked before the insert: Zod key byte bounds, job_type, the stored shard count, the composite engine FK, and job_id/scope/key uniqueness through the lookup inside the same transaction. Using `$9` as text keeps the original receipt text exactly, while `$9::text::jsonb` gives the canonical envelope. Replay is still compared NULL-safely. Exact-jsonb deduplication and conflict detection are unchanged, the 22P02/22P05/22003/22007 quarantine allowlist is unchanged, and coverage, ack=1 and the COMMIT-tag check are intact.\n- **S2F2-02 (timestamps):** `SET LOCAL DateStyle ISO` and `TimeZone UTC` run before receive. Both timestamp round-trips through text are therefore unambiguous.\n- **S2F2-03 (halt diagnostics):** failure reasons now come from a fixed list and are logged with `fatal` and `halting`, and payload text is still kept out of the logs.\n\n**Remaining issues:**\n- **Medium:** the new must-commit gate for the default 1000-event window commits in 9,414ms against the fixed 10,000ms limit, about 6% headroom on the reference host. That same workload failed before the optimization. This makes the proof gate timing-sensitive, and leaves the default operating point (MAX_BATCH_EVENTS=1000) close to repeated 25P04 timeouts. After three timeouts the dispatcher halts with no recovery path.\n- **Low:** setting the 10s ceiling with `SET LOCAL` after BEGIN probably cannot shorten an already-running timer if a role or database default for transaction_timeout is set.\n\nNo test results are claimed by this review.",
  "findings": [
    {
      "id": "S2F3-01-default-max-window-commits-with-6pct-timeout-headroom",
      "severity": "medium",
      "path": "tests/integration/dispatcher-bounds.test.ts",
      "evidence": "The committed evidence (docs/evidence/slice-2-commands.json, S2_MAX_BATCH small-1000) shows a total of 9,414ms against the unchanged 10s transaction_timeout, with staging at 9,352ms. That is roughly 9.4ms per event across five round trips.\n\nThe test hard-fails if this case doesn't commit (`expect(mustCommit, ...).toBe(false)` in the catch). The review log records that the same 1000-event workload timed out after 767 validations before the seven-to-five SQL change. The pass therefore depends on staying within a few hundred milliseconds of a hard server limit on the reference Windows/Docker host. The instrumentation adds only a little: 8 XID sample queries, the query proxy, and a 10ms RSS sampler.\n\nOperational consequence: MAX_BATCH_EVENTS=1000 is the default (src/config.ts, .env.example), and provisionSource records it as initial_batch_limit, which can never be lowered. Each of these is enough to produce a window close to 1000 events of small, in-spec payloads:\n- a ticker outage;\n- more than one producer transaction landing in a single window;\n- ticker_max_count=500 plus 100ms of arrivals.\n\nOne scheduling or IO hiccup then causes 25P04. The window fails the same way three times, runDispatcher halts, and docs/slice-2.md section G offers no recovery except a separately reviewed change. The 500×4096B case (4,587ms) suggests 1000×4KiB windows, also within the configured bounds, would land around or above the limit.\n\nThe docs table reports 9,414ms, but section G never says the default count uses about 94% of the safety ceiling, and the proof suite gives no headroom margin.",
      "fix": "Choose a plan-consistent option:\n(a) Keep 1000 as the configured maximum but provision a lower default, such as MAX_BATCH_EVENTS=500 (ticker threshold 250). Make the must-commit gate run at that default with a stated headroom assertion (for example under 60% of transaction_timeout), and keep the 1000 case as characterization only.\n(b) If the plan's 1000 default must stay, cut per-event round trips with set-based staging in a separately reviewed change, then re-measure.\n\nIn either case, state in docs/slice-2.md section G the measured fraction of the 10s ceiling used by 1000×320B, and that on the reference host 1000-event windows are at the edge of the poison-halt budget. Record any flaky reruns honestly."
    },
    {
      "id": "S2F3-02-set-local-transaction-timeout-cannot-shorten-active-timer",
      "severity": "low",
      "path": "src/dispatcher.ts",
      "evidence": "dispatchOnce issues `SET LOCAL transaction_timeout = '10s'` after BEGIN (src/db.ts:31, then the dispatcher's third statement).\n\nAs I recall PostgreSQL 17's assign_transaction_timeout, inside a transaction it only enables the timer when none is active (`newval > 0 && !get_timeout_active(TRANSACTION_TIMEOUT)`), or disables it when newval <= 0. It does not reschedule an already-running timer.\n\nIf the operator's role or database sets a default transaction_timeout (for example 5min), the timer starts at BEGIN with that value and the SET LOCAL to 10s has no effect. The plan's 10s dispatch ceiling then silently becomes the larger value, and the documented poison and timeout behavior changes. A smaller default is already more restrictive, so it is harmless. The current tests run with the default of 0, so they cannot observe this. docs/slice-2.md section G also recommends applying settings like temp_file_limit through role configuration, which makes role-level GUCs a supported setup.",
      "fix": "Force the timer to re-arm by running `SET LOCAL transaction_timeout = 0` and then `SET LOCAL transaction_timeout = '10s'`; disabling and re-enabling starts the 10s from now. Alternatively, set it at session level before BEGIN on the dispatch connection.\n\nAdd a regression test with `ALTER ROLE ... SET transaction_timeout='60s'`, or a pool `options` default of 60s, and assert that a dispatch transaction delayed past 10s fails with 25P04. If this needs confirming first, execute it on PG17 before changing code."
    }
  ],
  "coverage": [
    "Read the supplied plan, including the final clarifications, the Round3 correction and the initial_batch_limit paragraph. Also read the full tracked diff for every manifest file, the host dispositions, and the inspection-1/2 records in review-log.md.",
    "Read these worktree files directly: src/db.ts (createPool options, the pool error listener, first-error preservation in transaction()), src/ticker.ts (schedulerCall key 3, requireConsumer, runTicker), package.json and .github/workflows/ci.yml.",
    "Re-traced stageMessage after S2F2-01:\n- parameter typing in the combined job and receipt insert ($9 as text used both for raw_payload and for `::text::jsonb`; $10 timestamptz; $11-$15 inferred from the INSERT…SELECT targets);\n- foreign-key visibility for the receipt row referencing the job inserted in the same statement;\n- whether each unique, CHECK and foreign-key constraint is checked beforehand: Zod byte bounds versus octet_length, jsonb object type, job_type and schema_version, shard < stored count, the engine composite FK, the lookup covering the PK and scope/key uniqueness, the in-batch duplicate msg_id assertion;\n- JS-decoded versus PostgreSQL-decoded identity strings (duplicate keys, escapes, lone surrogates, NUL, uppercase UUID);\n- the duplicate-disposition FK target and replay NULL-safety.",
    "Checked the savepoint flow: only read-only statements run inside it; the allowlist is confined to the cast and lookup statement; ROLLBACK TO followed by RELEASE; transaction-local ISO/UTC applied before receive and the createdAt cast.",
    "Checked runDispatcher's budget logic: busy versus idle reset, same-window counting through failures before window capture, the availability regex against pg and pg-pool connection-timeout and refusal messages, immediate halt for fatal reasons (SOURCE_CONTENT_CONFLICT, SOURCE_BINDING_MISMATCH, RECEIVE_OVERFLOW), and the halt for non-availability failures before window capture.",
    "Checked the CLI safe-message allowlist and SQLSTATE format check, the dispatch-tick and ticker binding paths, the requireSmokeQueue guard, and the publishDemo bounds with its before and after binding checks.",
    "Checked the bounds test design: XID sampling taken inside the open savepoint, so it is meaningful because next_batch_info already assigned the top-level XID; the subtransaction SLRU delta assertions; the must-commit gate logic.",
    "Checked docs/slice-2.md (sections F, G, H and J), slice-2-smoke.md, README and AGENTS against the code and evidence. Test counts match: 71 integration (8+16+12+10+8+17) and 16 unit (9+3+4)."
  ],
  "limitations": [
    "I could not run commands, tests, git or PostgreSQL, so no test result is claimed. S2F3-02 rests on my recollection of PostgreSQL 17's assign_transaction_timeout and was not executed. The S2F3-01 timing figures are read from the committed evidence only.",
    "I could not verify that HEAD 107bb87 differs from the proof candidate 67b8297 only in documentation, or that the manifest SHA256 values match the files. I accepted the supplied diff as the candidate contents.",
    "I did not re-read vendor/pgque/pgque.sql, src/migrate.ts, tests/integration/pgque.test.ts, lifecycle.test.ts, tests/unit/config.test.ts or docs/slice-0.md. For pinned PgQue semantics (next_batch_info window reuse, receive auto-finish, pgque_reader grants) I relied on earlier review rounds.",
    "I did not inspect the pg or pg-pool sources in node_modules. Error-event delivery and connection-timeout message text come from my knowledge of pg 8.x.",
    "Any new speed-comparison or smoke results produced after this frozen snapshot are outside this review."
  ]
}

Host disposition: prior three findings confirmed repaired with no newly identified transaction-protocol regression. S2F3-01 accepted as operating-headroom risk:9414ms uses94.14% of the10s limit. Existing successful maximum test is evidence of that run, not sustained capacity or a guarantee across host load. Proposed next repair lowers new-source default to500 while retaining1000 as the ceiling; existing bindings must not be silently rewritten. This changes the explicit approved default and is proposed for user review, not implemented. S2F3-02 requires focused runtime confirmation of assignment semantics before source edits; no unverified reviewer recollection is presented as a test.

User also authorized smoke. Separate agent executed actual CLI at107bb87 against disposable pinned PostgreSQL17.11. Build and runner exit0: three accepted jobs/receipts, empty restart without duplicates, malformed source quarantined; separate native PgQue queue receives three, ack1 in same transaction, restartempty, enginecounts unchanged. Evidence docs/evidence/slice-2-smoke.json; local rerunnable external runner C:/Users/Khang/tmp/pghelm-slice2-cli-smoke.mjs. These results postdate the frozen Claude snapshot and are outside its review.

Codex independently reviewed docs/benchmark-contract.md and found no material misleading statements; accepted wording refinement from full proof to Slice2 verification. No performance comparison was executed. End-to-end execution comparison first becomes possible afterSlices3-4; automatic recovery after5. No new production code, schema, dependency, worker implementation or existing-volume modification in this follow-up.

### Runtime confirmation of S2F3-02

Focused disposable PostgreSQL17.11 probe exited0. Session60s timer -> BEGIN -> SET LOCAL100ms -> pg_sleep(0.3) completed303ms despite current_setting100ms. Initial0 -> BEGIN -> LOCAL100ms terminated25P04 at98ms. Initial60s -> BEGIN -> LOCAL0 -> LOCAL100ms terminated25P04 at99ms. Exact SQL/output in docs/evidence/transaction-timeout-probe.json. This confirms active-timer assignment behavior using scaled timings, not a full10s dispatcher regression. No production repair or further inspection is claimed. Proposed repair must enforce the dispatch ceiling intentionally and document interaction with stricter role defaults; changing the1000 default requires explicit plan-change review. Additional authorized inspection3 consumed; new fixes and their reinspection remain for the next authorized repair iteration.

## User-approved final Slice2 repair iteration

After the explicit500-default/timeout proposal, the user replied "Alright complete slice 2 before we smoke test then". This authorizes the focused repair and fresh Claude inspection; no new smoke or Slice3 implementation. Historical approved plan remains archived; its1000 default is explicitly superseded by the user-approved500 default. Ceiling1000, existing source identities/bindings, atomic protocol and dependencies remain unchanged. Host/builder Codex; Claude independent inspector. This renewed iteration uses one repair and one fresh inspection.

Before repair, configuration default assertion failed1000!=500. Independently authored real-PG tests on old code: 60s timer allowed a12052ms commit, while shorter500ms deadline and session restoration passed (1failed2passed). Focused repaired run3/3 passed:10017ms25P04 for inherited60s,507ms for inherited500ms, rollback/retry and restoration verified. Full clean candidate9dffd5b: all six commands exit0,91/91 tests,10files,75integration16unit,zero skipped. Vitest106.82s; test command107.686s. Exact raw output in committed evidence. Default500 cases require<6000ms;1000 cases remain commit-or-safe-timeout characterization. No additional smoke or benchmarks executed.


## Final Slice 2 repair inspection and closeout

Host/builder: Codex. Independent inspector: Claude, observed model `claude-opus-5-5`, CLI 2.1.302. Frozen worktree `C:/Users/Khang/pw/pghelm-claude-qa` at `fc4aa74`; focused base `5dc9f86`. Code candidate `9dffd5b` passed all 91 tests before inspection. Runner exited 0, elapsed 148.44s, verdict APPROVED. Artifact: `C:/Users/Khang/tmp/pghelm-slice2-inspect-4/claudex-00x7dv8d/result.json`. Snapshot SHA256: `7454b7f49281a7d12bba876ee29f54d6d8dc506ec9f02148661b23044b0d0f31`. Historical plan hash unchanged; the user-approved default amendment is explicitly recorded above.

Full inspector response (including findings, coverage and limitations):

```json
{
  "verdict": "APPROVED",
  "summary": "I found no material defect in the focused repair (5dc9f86 to the frozen snapshot). Both parts look correct.\n\n**Default limit:** `readDispatchConfig` now defaults new sources to 500, and the zod maximum stays 1000. `requireSource` still requires `$5 >= s.initial_batch_limit`, so an existing source provisioned at 1000 fails closed with a fatal SOURCE_BINDING_MISMATCH at 500. That rejection happens before `next_batch_info` and leaves the stored limit unchanged. `provisionSource` produces ticker threshold 250 for a 500 limit. The user approved this change to the plan, and it leaves the atomic protocol and stored identities alone.\n\n**Timeout guard:** the DO block in `dispatchOnce` reads the effective transaction_timeout setting. If the timer is disabled or longer than 10s, it sets the transaction-local value to 0 and then to 10s. Going through 0 stops the running timer, so the 10s value starts a fresh one. A timer of 10s or less is left running with its elapsed time. Values are restored when the transaction ends. Why this holds for the dispatch path:\n- PostgreSQL arms the timer at transaction start from the session/role value, and nothing earlier in this transaction changes transaction_timeout.\n- So the value the guard reads matches the timer that is actually running.\n- Every unit PostgreSQL prints for this setting (ms, s, min, h, d) converts to interval correctly.\n\n**Tests read:**\n- Inherited 60s timer, expected to end between 9s and 11.5s.\n- Shorter 500ms timer with 300ms of delay before the guard and 300ms after staging. This would commit if the guard wrongly restarted the timer.\n- Same-connection restoration of the session setting.\n- The chaos test matcher updated for the new SQL.\n- The bounds test now requires the 500-event cases to commit in under 6000ms. The 1000-event cases accept only a full commit or a server-verified 25P04 with no partial durable state.\n\n**Remaining issues (all low):** operator diagnostics, documentation, and one hardening-compatibility point.",
  "findings": [
    {
      "id": "S2F4-01",
      "severity": "low",
      "path": "src/dispatcher.ts",
      "evidence": "`requireSource` (src/dispatcher.ts:17-28) folds `$5>=s.initial_batch_limit` into the same boolean `valid` as queue/consumer/subscription/OID identity. Both cases throw the same generic 'SOURCE_BINDING_MISMATCH'. Failure scenario: an operator upgrades a source provisioned at 1000 whose environment has no explicit MAX_BATCH_EVENTS. The new default is 500, so `dispatch`, `dispatch-once`, `dispatch-tick`, `publish-demo`, `dispatch-init` and the generation-scoped `ticker` all halt with the same fatal reason that docs/slice-2.md section G uses for 'Consumer/queue recreated'. The runbook answers that case with explicit reconciliation or a new generation. The operator cannot tell from logs that only a configuration value is wrong, and may start an unnecessary reprovisioning. This fails closed and README:43 mentions it, so no data is at risk.",
      "fix": "Return a separate bounded reason, such as SOURCE_BATCH_LIMIT_BELOW_PROVISIONED, when identity matches but `$5 < initial_batch_limit`. Select the identity check and the limit check as separate columns. Add the new reason to the DispatchFailure fatal set and the CLI safeMessages, and assert it in the existing 1000-source/500-config test in tests/integration/dispatcher.test.ts."
    },
    {
      "id": "S2F4-02",
      "severity": "low",
      "path": "docs/slice-2-smoke.md",
      "evidence": "Step 1 copies .env.example only when .env is missing (`if (!(Test-Path .env))`), so an existing .env keeps whatever it had. A .env copied from the pre-repair .env.example contains MAX_BATCH_EVENTS=1000. README:43 says new sources 'default to MAX_BATCH_EVENTS=500'. A user who provisions outside this walkthrough, or omits the `$env:` line, gets an immutable 1000 initial limit from the stale .env with no warning. The smoke walkthrough itself is protected because a value set in the process environment takes priority over the env file. Separately, step 9's automated failure-suite command lists only dispatcher, dispatcher-chaos and dispatcher-bounds; it leaves out the new tests/integration/dispatcher-timeout.test.ts regression.",
      "fix": "In README and smoke step 1, tell users to check an existing .env for MAX_BATCH_EVENTS=1000 and change it to 500 before provisioning new sources (existing sources must keep 1000). Add tests/integration/dispatcher-timeout.test.ts to the step 9 vitest command."
    },
    {
      "id": "S2F4-03",
      "severity": "low",
      "path": "src/dispatcher.ts",
      "evidence": "The timer guard (src/dispatcher.ts:157-163) is an anonymous DO block, so it needs USAGE on LANGUAGE plpgsql. Revoking that from PUBLIC is a common hardening step. If a deployment does that, every dispatch transaction fails at stage 'connect' with 42501. The failure has no window and is not an availability error, so runDispatcher halts at once. That is fail-closed, but it is an operating dependency the restricted-runtime grant recipe in docs/slice-2.md does not mention. The restricted-role test passes only because the test container keeps the default PUBLIC grant.",
      "fix": "Use plain SQL with no procedural language, for example `SELECT set_config('transaction_timeout','0',true), set_config('transaction_timeout','10s',true) WHERE current_setting('transaction_timeout')::interval = interval '0' OR current_setting('transaction_timeout')::interval > interval '10 seconds'`. Alternatively, document the plpgsql USAGE requirement in the grant recipe."
    }
  ],
  "coverage": [
    "Read src/dispatcher.ts in full: requireSource, provisionSource, DispatchFailure classification, stageMessage, dispatchOnce including the new timer guard, runDispatcher failure budget, publishDemo.",
    "Read src/config.ts (default 500, zod maximum 1000) and src/db.ts transaction helper (BEGIN, first-error preservation, discarding dead clients).",
    "Read src/cli.ts to trace every caller of readDispatchConfig/requireSource that the lower default affects: dispatch-init, dispatch-once, dispatch, dispatch-tick, publish-demo, generation-scoped ticker.",
    "Read tests/integration/dispatcher-timeout.test.ts (new), the changed parts of dispatcher-bounds.test.ts (lines 48-192), the dispatcher-chaos.test.ts matcher change, the dispatcher.test.ts 1000-source/500-config rejection, and the tests/unit/dispatcher.test.ts default assertions.",
    "Read README.md operational boundaries, docs/slice-2.md sections F/G and the runbook, docs/slice-2-smoke.md in full, the .env.example diff, and the review-log addition.",
    "Compared the supplied evidence JSON diff (91/91, timing tables) with the docs/slice-2.md figures; they agree.",
    "Grepped the repository for transaction_timeout, MAX_BATCH_EVENTS and maxBatchEvents usage to find other writers and readers."
  ],
  "limitations": [
    "I could not execute tests, PostgreSQL or git. All test outcomes come from the committed evidence files, and I do not claim any test passed.",
    "The PostgreSQL 17 timer behavior I relied on is from memory plus the repository's recorded probe and regression evidence, not from runs I did: timer armed at transaction start, assigning a new value does not shorten a running timer, 0 stops it, no re-arm while GUCs are restored at transaction end.",
    "This is a focused delta review of 5dc9f86 to the frozen snapshot. I did not re-check migrations/0002-inbox.sql, src/envelope.ts, src/smoke.ts, src/ticker.ts, the commit proxy helper or the pinned PgQue internals beyond what the delta touches; earlier inspections recorded in docs/review-log.md cover those.",
    "I did not check the manifest SHA256 values or the plan file hash against the files on disk.",
    "The 6000ms headroom assertion depends on the test machine. I did not judge whether it could fail intermittently on slower or loaded machines."
  ]
}
```

Host dispositions:
- S2F4-01: accepted low-priority diagnostic limitation. The shared error fails closed and does not lose data. Added a runbook instruction to check the configured versus stored batch limit before considering source reconciliation. Separate error classification is deferred; no production code was changed after approval.
- S2F4-02: clarified stale `.env` handling in README and smoke step 1; included the inherited-timeout regression in smoke step 9. Documentation only; no standalone smoke was run.
- S2F4-03: documented the timer guard's plpgsql USAGE dependency and explicit grant for hardened deployments. Retained the sequential DO block. The restricted-role tests used the default PUBLIC language grant; the PUBLIC-revoked variant is untested and is not claimed.

Independent Codex two-axis review at clean `9dffd5b`, compared with `5dc9f86`: Spec agent reported zero violations after tracing the timer, default compatibility and regression cases; Standards agent reported zero hard violations or warranted code smells. Both were static reviews, not independent test execution. The timer-test author worked separately from these reviewers; the Standards reviewer excluded its earlier chaos-test authorship except for the host's new matcher adjustment.

Post-inspection edits are limited to this record, status and operating instructions. Claude's approval applies to the frozen snapshot, not these later documentation edits. No source, test, migration or dependency changes follow inspection. Automated evidence remains at `9dffd5b`; no new smoke, benchmark or Slice 3 work was performed. The user can now review Slice 2 and proceed to the separate smoke walkthrough.


## Post-repair Slice 2 smoke

User "Next" authorized the smoke following Slice 2 closeout. Started 2026-10-19T04:22:20.968Z; finished 2026-10-19T04:22:37.260Z. Applied Ponytail: reused the existing external CLI smoke runner, changed its worktree/configuration/evidence destination and added a stored 500-event binding assertion. No production code or dependencies changed.

Command: `python C:/Users/Khang/tmp/pghelm-slice2-smoke-final.py` (exit 0). It ran `pnpm.cmd build`, then `node C:/Users/Khang/tmp/pghelm-slice2-smoke-final.mjs` with hidden children in clean `C:/Users/Khang/pw/pghelm-slice2-verify` at `9dffd5b`. Both commands exited 0. Main `f874ddb` differs only in documentation from that code candidate; source, migrations and committed manifests match. Unrelated main package edits were excluded and preserved.

Disposable pinned PostgreSQL 17.11: stored initial limit 500; repeated provisioning safe; three published source/job IDs matched durable accepted receipts; acknowledged cursor closed; a new dispatch process returned idle and retained exactly three jobs/receipts. Malformed JSON produced a fourth receipt in quarantine with exact original text and no job, and did not appear in CLI logs. A separate native PgQue queue received three events, acknowledged once in the same transaction and returned empty on restart, leaving engine counts at three jobs/four receipts. Container stopped after the run; existing Compose data was not used.

Evidence: `docs/evidence/slice-2-smoke-final.json` and `docs/evidence/slice-2-smoke-final-commands.json`. The earlier smoke artifact remains historical. This new run postdates Claude's frozen approval and is host-executed evidence, not an additional Claude inspection. It does not rerun the 91-test suite, establish throughput or a speedup, implement worker execution, or begin Slice 3.


## Slice 3 plan review 1

Codex host/builder; Claude reviewer, observed claude-opus-5-5. Baseline07a1a31. Plan docs/slice-3-plan.md. Limits5 plan reviews,2 repairs,2 inspections. Result C:\Users\Khang\tmp\pghelm-slice3-plan-review\claudex-u6gchcc9\result.json; exit0, REVISE, elapsed307.34s. Full response:

{
  "verdict": "REVISE",
  "summary": "The SQL fencing design matches ADR-002. Transitions lock the immutable shard ID with FOR NO KEY UPDATE and sample fresh clock_timestamp afterwards. The epoch increment and abandonment commit in one transaction, completion is linearized at the final locked check, and there is a unique terminal per job. Checked against the current dispatcher, FK and transaction code, I found no path to double valid ownership or a stale accepted completion. I found two medium problems that would leave required evidence unprovable or misleading. First, the runnable lease-worker always connects with the single admin DATABASE_URL, and the restricted worker role is only documented and recreated by the tests. Second, the required 'upgrade from existing Slice 2 inbox' test cannot be built with the existing migrate() runner. I also found three low-severity gaps: schema-level consistency between attempt, outcome and terminal is left entirely to function code; the Slice 0 per-epoch event uniqueness was dropped without explanation; and the worker's behaviour when a shard is unavailable is unspecified, which affects test 9.",
  "findings": [
    {
      "id": "S3P-01",
      "severity": "medium",
      "path": "docs/slice-3-plan.md (src/cli.ts, src/config.ts, migrations/0003-leases.sql)",
      "evidence": "The plan says restricted roles prevent raw writes. It forbids creating cluster-global roles and only 'documents explicit grants to a NOLOGIN worker role'. But `lease-worker <shardId>` uses the existing readConfig()/createPool(config.databaseUrl) path (src/cli.ts:15-16). That path has one DATABASE_URL, which is also used for `migrate` and is in practice the migration owner or superuser. So the only runnable coordination process holds full INSERT/UPDATE/DELETE rights on shard/attempt/terminal and can bypass the definer-function fencing boundary. Because the migration creates no role, its GRANTs cannot live in the migration. Test 8 would therefore re-type the documented grants by hand, the way dispatcher-bounds.test.ts:274-279 does, so the shipped grant text and the tested grant text can drift. The plan also leaves open which 'read-only reconciliation tables' are granted. If that includes pghelm.job, the worker can read envelope payloads, which this slice otherwise keeps out of the worker.",
      "fix": "Ship the worker grants as one reviewed artifact, for example an idempotent admin-only `pghelm.grant_worker(regrole)` procedure or a versioned SQL file, and have test 8 run that artifact verbatim. List the exact tables/columns the worker may SELECT and exclude job.envelope. Either add an optional worker connection URL (validated like DATABASE_URL) that the lease-worker command uses, or state plainly in README/limitations that the CLI worker runs with admin credentials and that restricted-role evidence comes from tests only."
    },
    {
      "id": "S3P-02",
      "severity": "medium",
      "path": "docs/slice-3-plan.md (Verification item 1; src/migrate.ts)",
      "evidence": "Test 1 requires an upgrade from an existing Slice 2 inbox, which means applying 0001/0002, adding jobs, and only then applying 0003. src/migrate.ts cannot stop at 0002. When a custom migrationDirectory is passed, it skips the vendored 0000-pgque-v0.2.2.sql (lines 15-22), so 0001's pgque.version() check fails on a fresh database. A copied vendor file cannot be added to the directory either, because its name contains '.' and fails the `^\\d{4}-[a-z0-9-]+\\.sql$` check (line 25). A later default migrate() also rejects any ledger whose recorded names do not match (lines 41-48). The only remaining route is to hand-apply SQL and fabricate ledger rows and hashes, which the plan does not describe and which src/migrate.ts changes (not in 'Expected files') would otherwise be needed for. Test 1 also says 'Dispatch populates shards when engine created after migration', but dispatchOnce never creates the engine; only provisionSource does (src/dispatcher.ts:38).",
      "fix": "Name the upgrade mechanism in the plan. Options: a minimal `through`/stop-after option on migrate() (and add src/migrate.ts to the expected files), or a fixture that builds the Slice 2 state from baseline 07a1a31's migrations through the real runner. Assert jobs, receipts, cursor and ledger before and after 0003. Reword the bootstrap check so it calls provisionSource (dispatch-init) on an engine-less migrated database and then dispatches a job into the created shard."
    },
    {
      "id": "S3P-03",
      "severity": "low",
      "path": "docs/slice-3-plan.md (Schema items 1-4)",
      "evidence": "The schema relies only on function code for several cross-row identities: terminal.job_id equal to the referenced attempt's job_id; terminal referencing an outcome whose kind is 'success' rather than 'abandoned'; shard.active_attempt_id belonging to shard.current_job_id and to the same shard; and an active attempt implying a non-null owner. As planned, the FKs are single-column (terminal.attempt_id -> attempt_outcome, shard.active_attempt_id -> attempt), so a function bug or an admin edit could commit a terminal for the wrong job, or a terminal on an abandoned outcome, without any constraint failing. Slice 0 wants database-enforced fencing rather than source inspection, and these checks cost almost nothing.",
      "fix": "Add composite unique keys and FKs: attempt UNIQUE(attempt_id, job_id, shard_id); attempt_outcome UNIQUE(attempt_id, kind); terminal FK (attempt_id, job_id) -> attempt and (attempt_id, kind) -> attempt_outcome(attempt_id, kind); shard FK (active_attempt_id, current_job_id, shard_id) -> attempt. Add CHECK (active_attempt_id IS NULL OR owner IS NOT NULL). These keys are on immutable tables and do not include mutable shard columns, so the FOR NO KEY UPDATE / KEY SHARE compatibility holds, but test 6 should still re-check it."
    },
    {
      "id": "S3P-04",
      "severity": "low",
      "path": "docs/slice-3-plan.md (Schema item 5)",
      "evidence": "docs/slice-0.md:163 specifies coordination_event UNIQUE (shard_id, epoch, kind) for epoch transition events. The plan keeps only the (shard_id, event_id) index and gives no reason. That constraint is a cheap database-level assertion of invariant 3 (at most one acquisition/takeover per epoch), and it would make tests 2/3/7 fail loudly on a duplicated transition. The plan also does not say whether a 'released' event records the old epoch or the incremented one.",
      "fix": "Restore UNIQUE(shard_id, epoch, kind), or record a justified deviation. Specify which epoch each event kind records (for example, acquired/taken_over record the new epoch and released records the epoch being released) and assert it in tests."
    },
    {
      "id": "S3P-05",
      "severity": "low",
      "path": "docs/slice-3-plan.md (src/worker.ts lifecycle; Verification item 9)",
      "evidence": "The worker is described only as 'acquire if free, renew every configured period'. It does not say what happens when acquisition returns busy, missing or held-by-another: exit non-zero, or keep polling at a bounded interval. Test 9 expects a second process to be refused and then to take over after the first is terminated, which only works if the second process keeps polling. Separately, acquire's 'no lease' result merges SKIP LOCKED busy with held-by-another, while test 2 asserts a 'busy' result, and the same-owner reconciliation return is not marked as distinct from a fresh grant with full TTL.",
      "fix": "Specify the worker's unavailable-shard behaviour: bounded poll interval with abort-aware sleep, or immediate exit with a stated code. Make acquire_lease return a discriminated status (acquired | taken_over | already_owned | busy | held | missing) so tests and logs can tell them apart and callers do not assume a fresh deadline on reconciliation."
    }
  ],
  "coverage": [
    "docs/slice-3-plan.md (full plan as supplied)",
    "docs/slice-0.md (ADR-001/002/003/004, table model, state machine, invariants, review clarifications)",
    "migrations/0001-version.sql, migrations/0002-inbox.sql (engine/job/sequence/FK shape)",
    "src/migrate.ts (runner, vendor handling, ledger/order checks relevant to upgrade testing)",
    "src/db.ts (pool timeouts, transaction wrapper, COMMIT verification)",
    "src/dispatcher.ts (provisionSource engine bootstrap, dispatch gate, transaction_timeout guard, shard routing, job insert path)",
    "src/config.ts and src/cli.ts (single DATABASE_URL, command dispatch, signal handling, safe error mapping)",
    "tests/helpers/commit-proxy.ts (suitability for acquisition/start/completion COMMIT-loss tests)",
    "tests/integration/migrations.test.ts (custom-directory runner usage, role tests)",
    "tests/integration/dispatcher-bounds.test.ts restricted-role pattern; grep of tests for engine/job writers and Windows signal emulation",
    "AGENTS.md, .gitattributes, docs/review-log.md (grep for prior Slice 3 findings)"
  ],
  "limitations": [
    "This is a static plan review. No SQL, migrations or tests were run, so PostgreSQL lock-mode, MultiXact and RI-trigger behaviour is source and documentation reasoning only, not runtime evidence.",
    "The implementation does not exist yet. Findings cover the plan's contract and how it fits existing code, not the final SQL/TypeScript.",
    "I did not read docs/review-log.md in full beyond the Slice 3 grep hits; README.md, src/ticker.ts, src/smoke.ts and the other dispatcher test files were not reviewed line by line.",
    "I did not verify the plan's SHA256 against the file on disk."
  ]
}

Host accepted all five findings; dispositions in C:/Users/Khang/tmp/pghelm-slice3-plan-feedback.md. No implementation started.


## Slice 3 plan review 2

Result C:\Users\Khang\tmp\pghelm-slice3-plan-review-2\claudex-fsca9pit\result.json; exit0, REVISE, elapsed69.86s, observed claude-opus-5-5.

{
  "verdict": "REVISE",
  "summary": "This revision fixes S3P-02 through S3P-05. S3P-01 is only partly fixed: lease-worker still inherits the admin credential requirement in src/cli.ts (S3P-06 below). S3P-02 (upgrade test): the `through` argument keeps the real vendor install and checksum ledger, and the fixture seeds data with old-schema SQL. S3P-03 (schema integrity): the composite keys hold with MATCH SIMPLE because the CHECK forces current_job_id whenever an active attempt exists. They sit only on immutable tables or on shard's referencing side, so the FOR NO KEY UPDATE / KEY SHARE argument still applies. S3P-04 (event uniqueness): the post-transition-epoch rule is consistent with the Slice 0 state machine. S3P-05 (acquire statuses and polling) is resolved. S3P-01 (worker credentials) is addressed by the shipped role artifact and the WORKER_DATABASE_URL requirement. However, src/cli.ts:15-16 calls readConfig() and builds the admin pool before choosing a command, and readConfig requires DATABASE_URL. Unless the plan says otherwise, the worker process would still need the admin credential in its environment. The startup privilege check also needs a precise scope. I found no new double-ownership or stale-acceptance path.",
  "findings": [
    {
      "id": "S3P-06",
      "severity": "medium",
      "path": "docs/slice-3-plan.md (src/cli.ts, src/config.ts)",
      "evidence": "The plan says lease-worker 'requires explicit WORKER_DATABASE_URL ... it does not fall back to the admin DATABASE_URL'. But main() in src/cli.ts:15-16 always calls readConfig() and then createPool(config.databaseUrl) before choosing a command. readConfig() rejects a missing DATABASE_URL (src/config.ts:15, 22). If lease-worker is added to the existing command list the usual way, it either fails without DATABASE_URL or makes operators put the admin/migration-owner credential into the worker process environment. The admin pool connects lazily and goes unused, but the secret is still present. That reopens the separation S3P-01 was meant to give the only runnable coordination role. Test 9 would still pass, because the test environment supplies both URLs.",
      "fix": "Handle `lease-worker` before readConfig(). Read only WORKER_DATABASE_URL (validated with validateLocalDatabaseUrl), POOL_MAX and the lease settings, and build only the worker pool. Do not require or read DATABASE_URL for this command. In test 9, spawn the CLI with DATABASE_URL removed from the child environment, and keep a negative case where WORKER_DATABASE_URL is missing."
    },
    {
      "id": "S3P-07",
      "severity": "low",
      "path": "docs/slice-3-plan.md (TypeScript and process lifecycle: startup privilege check)",
      "evidence": "The startup check is described as rejecting 'direct mutation privileges on protected tables or PgQue role membership', but 'protected tables' is never defined. A login that has INSERT on pghelm.job/ingress_event, USAGE on pghelm.ingest_seq, CREATE on schema pghelm, or membership in a role with those rights could pass a check limited to the five coordination tables. Such a login would also break the planned grant set ('no inbox writes, no sequence usage'). infra/worker-role.sql leaves an existing pghelm_worker role untouched, so this check is the only runtime guard against a pre-existing over-privileged role.",
      "fix": "Define the check exactly. Reject rolsuper. Reject MEMBER (not just USAGE, so NOINHERIT is caught) of pgque_reader, pgque_writer, pgque_admin, or the owner of pghelm objects. Reject any INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER on any table in schema pghelm, including job, ingress_event, source and engine. Reject USAGE/UPDATE on pghelm.ingest_seq and CREATE on schema pghelm. Add negative CLI tests: an admin URL is refused, and a login granted INSERT on pghelm.job is refused."
    }
  ],
  "coverage": [
    "Re-read the revised docs/slice-3-plan.md in full and checked it against prior findings S3P-01..05.",
    "Re-checked src/cli.ts:10-21 and src/config.ts:13-32 for how the CLI loads credentials and builds pools.",
    "Re-checked src/migrate.ts:12-53: the planned `through` option fits the existing vendor/order/checksum logic, and 'already beyond target' is rejected by the applied-file-missing check.",
    "Re-checked migrations/0002-inbox.sql and the src/dispatcher.ts provisionSource path. Current provisionSource will write shard rows that do not exist at 0002, so the plan's use of old-schema SQL for the seed is required and correct.",
    "Checked the composite FK design for MATCH SIMPLE behaviour, for RI triggers firing on shard renewals, and for any effect on shard row lock mode (none found).",
    "Checked that the post-transition-epoch event rule is consistent with the Slice 0 ownership state machine and with UNIQUE(shard_id,epoch,kind)."
  ],
  "limitations": [
    "This is a static plan review. Nothing was run, so PostgreSQL FK/lock and privilege-function behaviour is source and documentation reasoning only.",
    "infra/worker-role.sql, migrations/0003-leases.sql, src/leases.ts and src/worker.ts do not exist yet. Their contents could not be inspected.",
    "I did not verify the supplied plan SHA256 against the file on disk.",
    "I did not re-read files outside those listed in coverage in this round. Earlier-round coverage carries forward."
  ]
}

Host accepts S3P-06 and07: explicit early CLI worker branch with no DATABASE_URL reads; exact privilege preflight plus negative CLI tests. No implementation started.


## Slice 3 plan review 3

Result C:\Users\Khang\tmp\pghelm-slice3-plan-review-3\claudex-lsp46jvs\result.json; exit0, APPROVED, elapsed23.18s, observed claude-opus-5-5. Approved plan hash c72dabd8ddb9c2482043cea3584d60c957041c3bd1fa46d2f457e7c8f316358e. Full response:

{
  "verdict": "APPROVED",
  "summary": "This revision fixes S3P-06 and S3P-07 without breaking the earlier fixes for S3P-01 through S3P-05. S3P-06 is resolved: lease-worker now branches before readConfig() and before the admin pool is built (src/cli.ts:15-16). A separate readWorkerConfig reads only WORKER_DATABASE_URL, POOL_MAX and the lease settings, and never reads, requires or falls back to DATABASE_URL. The CLI tests remove DATABASE_URL from the child environment and include a missing-WORKER_DATABASE_URL rejection. S3P-07 is resolved because the startup check now has an exact scope. It rejects superusers. It rejects MEMBER of the PgQue roles or of any pghelm object owner, which catches NOINHERIT membership and the owner login itself, since a role is a member of itself. It rejects INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER on every pghelm table, including engine, source, job and ingress_event, USAGE/UPDATE on pghelm sequences, and CREATE on schema pghelm. Negative tests cover an admin URL and a login given job INSERT. The trust-scope exclusion is stated explicitly, which matches the assumptions ledger. Earlier rounds found no double-ownership or stale-acceptance path, and the narrow edits introduce none. I found no remaining material defect in the plan. This is a plan approval only: nothing has been implemented or run.",
  "findings": [],
  "coverage": [
    "Re-read the revised docs/slice-3-plan.md in full and checked the S3P-06 and S3P-07 changes against the earlier evidence.",
    "Re-checked src/cli.ts:10-21: the early branch must run before readConfig() and createPool(). The plan also says signal handling comes from the existing CLI.",
    "Re-checked src/config.ts:3-32: validateLocalDatabaseUrl can be reused for WORKER_DATABASE_URL, and readConfig's required DATABASE_URL is no longer on the worker path.",
    "Checked that the listed startup checks are expressible with catalog functions a restricted login can call: rolsuper, pg_has_role with MEMBER, has_table_privilege, has_sequence_privilege and has_schema_privilege over pghelm objects.",
    "Confirmed that the S3P-01..05 fixes (role artifact, migrate `through`, composite immutable FKs, per-epoch event uniqueness, discriminated acquire statuses and the unavailable-shard polling rule) are unchanged."
  ],
  "limitations": [
    "This is a static plan review. No SQL, TypeScript or tests exist for Slice 3 yet, and nothing was run. This approval does not claim anything works at runtime.",
    "infra/worker-role.sql, migrations/0003-leases.sql, src/leases.ts, src/worker.ts and the planned tests could not be inspected because they do not exist yet. Their final contents need the planned final inspection.",
    "I did not verify the supplied plan SHA256 against the file on disk.",
    "This round did not re-read files beyond those listed in coverage. Earlier-round coverage carries forward."
  ]
}

Host checked approval against the frozen QA plan; byte-identical plan copied to isolated build/slice3 worktree. Production baseline07a1a31; pre-build code unchanged. Three of five plan rounds used. Implementation authorized by user Continue.

## Slice 3 independent Codex code review

Candidate `9edef53b078b6fba43cf7285e038ccd602d05c4a`; baseline `07a1a3121ea70430ee9775e083846304f508daf4`. Separate read-only reviewer worktrees. Neither reviewer authored implementation or tests. No issue-tracker configuration exists; the approved `docs/slice-3-plan.md` is the direct spec. `/setup-matt-pocock-skills` can add issue-tracker configuration when needed; no tracker is required to interpret this supplied spec. The test-author lane is separate and is not labeled an independent review of its own work; its test commits were `74b868fe7af75d238cb164de38238a7760ccb55e` and `5aa7b8a1887804108617449a8a2406928fe8ded2`, copied into the host candidate.

### Standards — complete reviewer response

**Standards review: 0 documented-standard breaches; 0 warranted smell findings.**

Reviewed clean candidate **`9edef53b078b6fba43cf7285e038ccd602d05c4a`** against **`07a1a3121ea70430ee9775e083846304f508daf4`**, using `AGENTS.md`, Slice 0’s final clarifications and the approved Slice 3 plan.

Coverage included:

- Migration constraints, backfill, SQL transitions, lock order, fresh database-time checks and exact attempt reconciliation.
- Definer-function search paths, revoked public execution, worker grants and privilege preflight.
- TypeScript validation, bigint preservation, transaction boundaries, shared timeout helper and dispatch bootstrap.
- Separate worker credentials, sequential polling, shutdown and sanitized CLI errors.
- Connected concurrency, rollback, COMMIT-response-loss, privilege, process and migration tests.

The thin API wrappers and explicit SQL follow repository requirements. Shared locking validation and timeout logic remove meaningful duplication; further genericization would obscure the protocol. The limited start/completion schema supports fencing without introducing handlers or retry scheduling.

**Limitations:** static review only; no tests or benchmarks executed by this reviewer. The host’s full regression results and independent Claude inspection remain separate gates. No edits made.

### Spec — complete reviewer response

Spec review: `07a1a31...9edef53b078b6fba43cf7285e038ccd602d05c4a`, in clean detached worktree `C:/Users/Khang/pw/pghelm-slice3-spec-final`.

**Missing/partial requirements:** No substantive implementation requirement found missing. Closeout remains pending: the plan requires “all required real-PG checks passing and independent inspection,” while `docs/slice-3.md` sections F/J explicitly retain provisional verification/status text. Insert observed commands, exits, results and final inspection disposition before declaring Slice 3 complete. This is a reporting gate, not an implementation defect.

**Scope creep:** None found. Minimal start/success/abandonment records are explicitly authorized. The runnable worker only acquires, renews and releases; handlers, retries, watchdogs and cleanup remain deferred.

**Incorrect implementation:** No demonstrated mismatch found. Traced:

- All five SQL transitions, private ownership helper, constraints and role grants.
- Lock-before-time validation, stale-token rejection, exact-success reconciliation and atomic progress advancement.
- Both completion/takeover race orders, including completion committed after expiry and stale completion blocked behind uncommitted takeover.
- Same-epoch competing starts, rollback/backend death and actual lost-COMMIT response tests.
- Dispatch compatibility following real lease updates, plus reverse FK-lock compatibility.
- Real migration upgrade preserving jobs, receipts, cursor and prior ledger; fresh-engine shard bootstrap.
- Restricted CLI branching before admin configuration, missing credentials/admin privileges/inbox-write rejection, process takeover and labeled Windows shutdown simulation.
- Shared timer extraction, TypeScript wrappers and callers, configuration, migration changes and slice report.

Limits: static source/test review only; I did not execute PostgreSQL, tests or the CLI, independently validate runtime outcomes, or inspect every unchanged upstream/dispatcher path. The host’s ongoing suite and fresh Claude inspection remain necessary evidence.

### Host disposition

Standards: zero findings. Spec: zero implementation findings, one expected closeout gate. Preserve actual proof and final inspection before marking complete. No product changes requested by either reviewer. Codex host authored product and process/upgrade/config tests; the separate Codex test lane authored lease SQL tests. Claude authored no implementation.

## Slice 3 Claude final inspection — round 1

Candidate `f25454a` (product `9edef53`), baseline `07a1a31`; artifact `C:/Users/Khang/tmp/pghelm-slice3-inspect-1/claudex-ea6gh0p9/result.json`. Completed in 219.71s. Requested model/effort: CLI defaults; observed models: claude-opus-5-5. Verdict REVISE. Static review only.

Complete response:

```json
{
  "verdict": "REVISE",
  "summary": "I found no path to double valid ownership or a stale accepted completion. All five transitions lock the immutable shard ID and only then sample clock_timestamp(). Takeover abandons the old attempt and bumps the epoch in the same transaction. Completion re-checks the lease under the lock right before its writes. The already_started and already_completed paths only report existing durable records; they never authorize a new start or completion. The composite foreign keys enforce matching job/attempt/shard and that a terminal record points to a success outcome. Schema keys stay off the mutable shard columns, so dispatch inserts can still take KEY SHARE locks on a shard while a lease update holds FOR NO KEY UPDATE. The lease-worker command branches before any admin configuration is read.\n\nOne medium spec-fidelity defect remains. The startup privilege check uses has_table_privilege, which ignores column-level grants, so a login with column-level UPDATE on pghelm.shard passes the check and can rewrite ownership directly. There are also three low gaps: the role artifact omits plpgsql language usage for hardened deployments, the recorded proof evidence is incomplete, and a few test-matrix items are only partly covered.",
  "findings": [
    {
      "id": "S3F-01",
      "severity": "medium",
      "path": "src/leases.ts (requireWorkerPrivileges)",
      "evidence": "The plan requires rejecting any 'effective INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER privilege on any table in pghelm'. The check calls has_table_privilege(current_user, c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'). In PostgreSQL that function counts only table-level grants; column-level grants are counted only by has_any_column_privilege. Failure scenario: an admin runs `GRANT UPDATE (owner, epoch, expires_at) ON pghelm.shard TO worker_login`, or `GRANT INSERT (job_id, shard_id, attempt_id, kind, accepted_at) ON pghelm.terminal`. The preflight returns unsafe=false and lease-worker starts. Because pghelm_worker already has SELECT on shard, that login can run `UPDATE pghelm.shard SET owner=..., epoch=..., expires_at=...` directly. That bypasses the definer-function fencing and breaks invariant 3. infra/worker-role.sql leaves an existing pghelm_worker role untouched, so this preflight is the only runtime guard. worker.test.ts tests only a table-level `GRANT INSERT ON pghelm.job`.",
      "fix": "For relkind r/p, also reject `has_any_column_privilege(current_user, c.oid, 'INSERT,UPDATE,REFERENCES')`. Keep has_table_privilege for DELETE/TRUNCATE/TRIGGER, which have no column form. Add a negative CLI test that grants a column-level UPDATE on pghelm.shard(owner) to worker_login and expects WORKER_PRIVILEGES_TOO_BROAD."
    },
    {
      "id": "S3F-02",
      "severity": "low",
      "path": "infra/worker-role.sql; src/leases.ts transition(); docs/slice-3.md",
      "evidence": "Every TypeScript transition calls boundTransactionTime(), which runs a plpgsql DO block. docs/slice-2.md:140-146 records that this timer guard requires USAGE ON LANGUAGE plpgsql, and grants it explicitly for hardened deployments where PUBLIC language privileges are revoked. The shipped worker artifact grants only schema USAGE, SELECT on five tables and EXECUTE on five functions. On a hardened deployment every acquire/renew/release would fail before calling the SQL function. The artifact is described as the exact grant set but is incomplete for that case, and docs/slice-3.md does not mention the dependency.",
      "fix": "Add `GRANT USAGE ON LANGUAGE plpgsql TO pghelm_worker` to the artifact with the same comment as Slice 2. Alternatively, document that the artifact relies on default PUBLIC language privileges and that a PUBLIC-revoked variant was not tested."
    },
    {
      "id": "S3F-03",
      "severity": "low",
      "path": "docs/evidence/slice-3-commands.json; docs/slice-3.md section F",
      "evidence": "The plan's exact proof list includes a focused `pnpm exec vitest run tests/integration/leases.test.ts tests/integration/worker.test.ts --reporter=verbose` and says 'Save observed exits/raw output'. The commands JSON contains install, typecheck, lint, build, the full test run and diff --check, but no focused run. Section F only states that focused final runs passed. The evidence note also says host typecheck and lint ran before the final takeover-race test was added. So the recorded host typecheck/lint (startedAt 1792386959/…964) do not cover the committed tests/integration/leases.test.ts at 9edef53. Vitest and the worker test's tsconfig.build.json compile do not type-check test files.",
      "fix": "Rerun `pnpm typecheck` and `pnpm lint` on 9edef53 (no full rerun is needed, since product code is unchanged). Record the focused vitest command with its exit and raw output in slice-3-commands.json, or explicitly record why it was omitted."
    },
    {
      "id": "S3F-04",
      "severity": "low",
      "path": "tests/integration/leases.test.ts",
      "evidence": "Some planned checks are only partly covered. (a) Plan item 8 requires unsupported isolation to be rejected for transition calls. The test exercises REPEATABLE READ and SERIALIZABLE only through acquire_lease. The separate isolation checks in lock_owned_shard (renew/release/start) and complete_attempt are not exercised. (b) Plan item 6 requires KEY SHARE compatibility after a real coordination UPDATE. Only acquire_lease and renew_lease are held open while dispatch commits. start_attempt and complete_attempt also UPDATE shard and add FK-checked attempt/outcome/terminal rows, but they are not tested. (c) Plan item 4's 'wrong epoch' rejection is not asserted; only a wrong owner and a wrong token are. Source review suggests all three behave correctly, but the evidence does not demonstrate it.",
      "fix": "Add an isolation-loop case per transition. Extend the held-transaction dispatch test to start_attempt and complete_attempt. Add a complete/start call with a stale epoch value (for example epoch '2' while the shard is at 1, or an older epoch) and assert LEASE_NOT_CURRENT."
    }
  ],
  "coverage": [
    "docs/slice-3-plan.md (supplied text), checked against every changed file in the tracked diff",
    "migrations/0003-leases.sql: tables, CHECKs, composite FKs, backfill order, all five SECURITY DEFINER transitions and the lock_owned_shard helper; traced lock-then-fresh-time ordering, abandonment/epoch atomicity, reconciliation paths, overflow behaviour and positional INSERT column order",
    "migrations/0002-inbox.sql: engine unique key for the shard FK, ingest_seq serialization, the job_shard_order index used by the head seek",
    "src/db.ts: transaction() commit/rollback semantics, createPool timeouts, extracted boundTransactionTime compared with the original dispatcher block",
    "src/cli.ts: lease-worker branch before readConfig/admin pool, signal handling, safe-message list and exit code",
    "src/config.ts: readWorkerConfig, validateLocalDatabaseUrl reuse, renew <= TTL/3 refine",
    "src/leases.ts: Zod validation, bigint epoch as string, transition timeouts, inspectAttempt, privilege preflight SQL",
    "src/worker.ts: loop, abort-aware sleep, error escape and release on shutdown",
    "src/dispatcher.ts provisionSource shard bootstrap; src/migrate.ts `through` handling",
    "infra/worker-role.sql; docs/slice-2.md restricted-role recipe (plpgsql dependency); grep of all GRANT/CREATE ROLE sites",
    "tests/integration/leases.test.ts, worker.test.ts, migrations.test.ts diff, tests/unit/config.test.ts, compared with plan verification items 1-9",
    "docs/slice-0.md: invariants, state machine, coordination_event spec; docs/slice-3.md; docs/evidence JSON; package.json scripts"
  ],
  "limitations": [
    "Static review only. I did not run SQL, tests, the CLI or containers. The PostgreSQL lock, RI and privilege-function behaviour I describe, including that has_table_privilege ignores column grants, comes from source and PostgreSQL documentation.",
    "I did not verify the plan, manifest or diff SHA256 values against files on disk.",
    "I read only the relevant parts of docs/review-log.md and docs/slice-0.md (grep hits plus the supplied diff). I did not review src/ticker.ts, src/smoke.ts, vendor/pgque/pgque.sql or the unchanged dispatcher test suites line by line.",
    "Test pass counts come from the recorded evidence JSON, not from my own execution."
  ]
}
```

### Host dispositions — repair round 1

- S3F-01 accepted. Added a reproducing real-login test: table UPDATE privilege false, column UPDATE privilege true; old preflight wrongly resolved instead of rejecting. The repaired shared preflight also checks `has_any_column_privilege` for INSERT/UPDATE/REFERENCES. The actual CLI must exit with WORKER_PRIVILEGES_TOO_BROAD without acquiring. This is a configuration guard, not protection from an administrator changing grants during execution.
- S3F-02 accepted. A reproducing test revoked PUBLIC language usage and the old artifact failed SQLSTATE 42501 at the timer DO block. Grant PL/pgSQL usage explicitly in the exact role artifact; rerun with PUBLIC usage revoked. No migration-function or timeout algorithm changes.
- S3F-03 accepted. The earlier agent type/lint and separate focused executions were accurately labeled but not a complete host proof record. Rerun host typecheck/lint/build and the exact combined focused command on the repair candidate; record them and a fresh full regression run. The old full 120-test pass remains historical evidence, not proof of later edits.
- S3F-04 accepted. Extend existing SQL cases for unsupported isolation through every public function, real held start/completion UPDATEs with concurrent dispatch, and correct-owner/wrong-epoch rejection without durable mutations. No SQL transition changes were needed.

The first attempted RED invocation used an unescaped regex pipe through pnpm.cmd and did not execute tests; it was replaced by separate `-t column-level` and `-t language` commands. Both then failed for the expected defects before repair. Raw RED records: C:/Users/Khang/tmp/pghelm-slice3-privilege-red.json and C:/Users/Khang/tmp/pghelm-slice3-language-red.json. The test-author lane owns only leases.test.ts; the host owns privilege fixes and worker.test.ts. No architectural scope change; approved plan bytes remain unchanged. No handler/retry/watchdog additions.

## Slice 3 Codex follow-up reviews — repair candidate 2caf2f0

Separate read-only worktrees; neither reviewer authored the repair. Lease test author commit `293aa268ccb4bb90c4b7eb58e13a16b1fdbfce9f` was copied into the host repair. Complete responses follow.

### Standards

**Standards follow-up: no remaining breaches or warranted smell findings in `2caf2f0`.**

Reviewed the clean worktree delta `9edef53..2caf2f0`, connected privilege/timer paths, expanded tests, and Claude’s findings and dispositions.

- The shared preflight now checks column-level `INSERT`, `UPDATE` and `REFERENCES` privileges alongside table-level grants. The regression distinguishes table versus column permissions and checks actual CLI rejection before acquisition.
- The worker-role artifact explicitly grants PL/pgSQL usage. The regression revokes PUBLIC usage and exercises the TypeScript timer/lease path.
- Expanded tests cover unsupported isolation across all five transitions, dispatch compatibility during start/completion updates, and wrong-epoch rejection without durable mutations.

These repairs address the gaps identified by Claude without changing the ownership protocol or adding abstractions. This supplements my prior review; its failure to identify the original column-grant gap should not be treated as evidence that the old preflight was sufficient.

Static review only; no edits or tests executed. Host verification and fresh Claude inspection remain pending.

### Spec

Spec follow-up at `2caf2f0`, compared with `9edef53`: **no new implementation mismatch or scope creep found**. Approved plan file is unchanged.

- The shared preflight now checks column-level INSERT/UPDATE/REFERENCES, closing the gap in the requirement to reject “effective INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER privilege on any table.”
- The regression establishes table UPDATE=false but column UPDATE=true, then checks both preflight rejection and actual CLI exit without acquisition.
- Explicit PL/pgSQL USAGE supports the existing timer guard when PUBLIC usage is revoked; its test exercises restricted acquire/release through that guard.
- Added cases cover all five functions under both prohibited isolation levels, concurrent dispatch after actual start/completion updates, and correct-owner/wrong-epoch rejection without durable changes.

**Closeout still pending:** `docs/slice-3.md` F/J describe the earlier candidate’s 120-test results. Replace/update these with the repair candidate’s observed proof results and fresh Claude disposition before final completion; the review log correctly identifies old results as historical.

Read-only static review; no tests, SQL or CLI executed, and no content edited.

### Host disposition

No product findings remain from either Codex review. Refresh evidence from the repair proof run before fresh Claude inspection. Reviews are static evidence and do not replace actual checks.

## Slice 3 Claude final inspection — round 2 and closeout

Inspected snapshot `7644d20` (product/tests `2caf2f0`), baseline `07a1a31`; artifact `C:/Users/Khang/tmp/pghelm-slice3-inspect-2/claudex-qq7z37xh/result.json`. Completed in 438.23s. Requested model/effort: CLI defaults; observed models: claude-opus-5-5. Verdict APPROVED. Static review, not independent test execution.

Complete response:

```json
{
  "verdict": "APPROVED",
  "summary": "I re-inspected the whole repair snapshot, not only the dispositions, and found no remaining material defect.\n\n**Fencing.** I found no path to two valid owners of one shard, or to a stale completion being accepted.\n- Every public transition first locks the immutable shard row. Acquire uses FOR NO KEY UPDATE SKIP LOCKED; the other four go through lock_owned_shard or lock directly. Only after the lock does each one call clock_timestamp().\n- Under READ COMMITTED, a call that waited for the lock re-reads the latest committed row. Each statement in the VOLATILE functions also takes a fresh snapshot, so later checks for attempts and terminal records see committed state.\n- Takeover writes the abandoned outcome, increments the epoch and appends the ownership event in one transaction.\n- Renew never brings back an expired lease. Release refuses while an attempt is active.\n- start_attempt picks the earliest job above progress_seq and refuses any other retained head. That is safe because ingest_seq is CACHE 1, assigned only inside dispatcher transactions serialized by the advisory gate, and becomes visible in commit order.\n- complete_attempt re-checks owner, epoch and expiry under the lock immediately before writing. It writes outcome, terminal and progress together.\n- already_started and already_completed only report records that already exist; they never authorize a new start or completion.\n- The positional INSERT column order matches the DDL. The composite FKs enforce matching job/attempt/shard, and that a terminal record points to a success outcome.\n- No unique key or index on shard includes a mutable column. Lease updates therefore stay compatible with the KEY SHARE locks taken by dispatcher FK checks. That FK check runs as the table owner, so the Slice 2 dispatcher role needs no new grant.\n\n**Repair round 1.**\n- S3F-01 (column-level grants): resolved. The preflight now also calls has_any_column_privilege for INSERT/UPDATE/REFERENCES, with a matching CLI test.\n- S3F-02 (PL/pgSQL usage): resolved. The role artifact grants it explicitly, tested with PUBLIC usage revoked.\n- S3F-03 (proof record): resolved. Fresh host typecheck, lint, build, the focused run, the full suite and diff --check are recorded for 2caf2f0.\n- S3F-04 (test gaps): resolved. Unsupported isolation is now tested on all five functions, dispatch runs alongside held start/complete transactions, and a correct-owner/wrong-epoch call is rejected without durable changes.\n\n**CLI and migrations.** The lease-worker branch runs before readConfig or any admin pool is built, so DATABASE_URL is never read. The worker loop runs one operation at a time, sleeps with abort support, stops on any failed or ambiguous transition and releases only a lease it knows is valid. migrate's `through` option rejects unknown targets and databases already past the target, and keeps the vendor install and checksum ledger checks.\n\n**Docs.** docs/slice-3.md sections G and J still say the Claude reinspection is pending. That is the expected closeout step, not an implementation defect.",
  "findings": [],
  "coverage": [
    "docs/slice-3-plan.md (supplied text) compared clause by clause with the implementation and tests",
    "migrations/0003-leases.sql: every table, CHECK, composite FK, the backfill before the job FK, all five SECURITY DEFINER transitions and the lock_owned_shard helper. Traced lock ordering, fresh-time checks, READ COMMITTED re-reads after a lock wait, abandonment/epoch atomicity, reconciliation paths, overflow and positional INSERT column order",
    "migrations/0002-inbox.sql: engine unique key behind the shard FK, ingest_seq CACHE 1 default, the job_shard_order index used by the head seek",
    "src/dispatcher.ts: provisionSource shard bootstrap and its placement under advisory locks 1/2; the dispatchOnce gate is taken before any job insert/nextval, which is what makes ingest_seq commit-ordered; the timer extraction is byte-equivalent",
    "src/db.ts: transaction COMMIT verification, pool timeouts, boundTransactionTime",
    "src/leases.ts: Zod validation, bigint-as-string epoch, transition timeouts, inspectAttempt, privilege preflight SQL including the column-level fix and fail-closed NULL handling",
    "src/worker.ts and src/cli.ts: early lease-worker branch, signal handling, drain/release, the safe-message list and exit code",
    "src/config.ts (readWorkerConfig, renew ≤ TTL/3, URL validation) and src/migrate.ts (`through` semantics, ordering and checksum interaction)",
    "infra/worker-role.sql against the plan's grant list and docs/slice-2.md's dispatcher-role recipe",
    "Grep of every writer of pghelm.engine/shard/job across src and tests",
    "tests/integration/leases.test.ts, worker.test.ts, the migrations.test.ts diff and tests/unit/config.test.ts, mapped to plan verification items 1-9",
    "docs/slice-0.md table model, ownership state machine and timeline; docs/slice-3.md; README/AGENTS/.env.example; docs/evidence command and test JSON; review-log additions"
  ],
  "limitations": [
    "Static review only. I did not run SQL, tests, the CLI or containers. Pass counts come from the recorded evidence JSON, not from my own execution.",
    "I did not verify the plan, manifest or diff SHA256 values against the files on disk, and I did not inspect commit 7644d20 separately from the supplied diff.",
    "The startup privilege check covers the planned scope: the pghelm schema plus membership in the PgQue roles. By design it does not cover direct grants on pgque objects, the public.pghelm_migration ledger, schema-owner membership through NOINHERIT, or role attributes such as CREATEROLE. The plan treats these as trusted administrative provisioning.",
    "Rollback and backend-death atomicity is demonstrated for acquire, start and complete. renew and release rely on the same PostgreSQL transaction atomicity and were not exercised separately.",
    "Worker liveness under extreme settings (for example TTL near 100 ms with a 1 s lock_timeout) was reasoned about only. Any failure there makes the worker stop rather than act on a stale lease.",
    "I did not re-read src/ticker.ts, src/smoke.ts, vendor/pgque/pgque.sql or the unchanged Slice 1/2 test suites line by line."
  ]
}
```

Host closeout: three of five plan-review rounds, one of two repair rounds and two of two final inspection rounds used. Plan remains the exact approved SHA256 c72dabd8ddb9c2482043cea3584d60c957041c3bd1fa46d2f457e7c8f316358e. All final proof commands pass; 126/126 full tests and 32/32 focused tests, no failures or skipped full-suite cases. Two reproduced privilege issues repaired; no transition algorithm changes during repair. No dependencies added.

After this inspection, only README, this append-only review log and the Slice 3 report receive final status/report text. These documentation-only closeout edits were not independently reinspected. Product, SQL, grants, tests and proof evidence remain the inspected versions; verify with `git diff 7644d20 HEAD -- src migrations infra tests package.json pnpm-lock.yaml docs/evidence`. No later-slice implementation, manual Compose walkthrough, POSIX signal-delivery validation, throughput benchmark, production availability proof or external side-effect guarantee is claimed. Main's pre-existing package.json/pnpm-lock.yaml edits are preserved and excluded from this committed-candidate verification. Slice 4 requires explicit user approval.

## Slice 4 authorization and independent review contract

The subsequent user request, "When will the run succeeds? Speedrun the build", authorized the next build slice. Scope is `docs/slice-4-plan.md`, baseline `824e261`; original stop before Slice 5 remains. Host/builders are Codex, independent final inspector is fresh Claude via the installed claudex-loop `codex-build` runner. This is a standalone authorized work order with an unreviewed per-slice spec, not a claim of independent Claude plan approval. Requested model/effort: CLI defaults; observed identity must come from the result. Limits: two final inspections and two repair rounds. No inspection opt-out. Diagnostics stay outside the repository.

SQL and runtime builders used separate worktrees and authored disjoint files; host cherry-picked their commits and added CLI wiring, smoke and reports. Main's pre-existing package/lock changes were untouched. Earlier development review reproduced and repaired uppercase UUID identity comparison and success/failure finalization after heartbeat failure. Three regression cases ran RED then GREEN in the runtime lane. SQL development also repaired retry-state CHECK handling and false success reconciliation of failure terminals. Host full verification follows these focused checks.

## Slice 4 Codex Standards review at 64d20bf

Read-only reviewer `/root/codex_qa`; complete report:

> **Standards review: 0 hard violations; 0 warranted smell findings.**
>
> Reviewed clean candidate **64d20bffe11938861a070e4c8a6e84148deb40eb** against **824e261**, applying AGENTS.md, Slice 0's final clarifications and docs/slice-4-plan.md.
>
> Both prior findings are repaired in source:
>
> - Finalization suppresses new renewals, awaits the in-flight renewal, then rechecks cancellation. Dedicated success/failure regressions exercise the earlier heartbeat-failure race.
> - Envelope UUID comparison normalizes case while preserving the original idempotency key. Its regression follows the job through dispatch and execution.
>
> Coverage included the execution/cancellation loop, handler registry, typed lease APIs, retry and terminal SQL, role grants, CLI integration, migration compatibility, and connected tests. The expanded tests address lost failure COMMIT responses, an uncommitted start invoking no handler, and timeout-only uncooperative cancellation.
>
> The process crash-budget test kills three started handlers, then checks that a replacement terminalizes the abandoned job, creates no fourth attempt or effect for it, and successfully processes the following job.
>
> The implementation retains explicit SQL, short database transactions, fixed error codes, bounded retry policy and separate worker credentials. Migration replacements and thin API wrappers serve documented requirements; extracting additional generic machinery would obscure the protocol.
>
> **Limitations:** static review only; no tests, benchmarks or CLI execution performed by this reviewer. Host regression results and independent Claude inspection remain separate gates. No edits made.

## Slice 4 Codex Spec review at 64d20bf

Read-only independent reviewer `/root/slice4_spec_review`; complete report:

> **SPEC review at 64d20bf: one verification gap; no new implementation defect identified.**
>
> **Medium — same-shard executor contention lacks its promised test.** docs/slice-4-plan.md:30 requires: "Two workers cannot execute an authorized head concurrently." The new runtime tests cover different-shard parallelism (tests/integration/execution.test.ts:149) and sequential crash replacements (:359), but never run two execution workers against the same shard simultaneously. Existing leases.test.ts:88,134 tests SQL arbitration; worker.test.ts:90 tests the separate lease-only process. Those are useful evidence but do not exercise handler dispatch in the new executor under contention.
>
> Smallest closure: run two runExecutionWorker instances with separate restricted pools against one shard, hold the first handler at a barrier, establish that the contender has attempted acquisition, and assert one handler invocation/active attempt. Release the barrier and verify one accepted terminal with neither worker rerunning the job. This is a missing acceptance test, not a demonstrated double-execution bug.
>
> The implementation otherwise follows the slice:
> - SQL retains immutable history, fences mutations under the shard lock, enforces three durable starts, and atomically schedules retries or terminalizes failures.
> - Exact-token start reconciliation precedes handler invocation; completion/failure reconciliation does not repeat the handler.
> - The heartbeat gate awaits in-flight renewal before finalization. UUID normalization affects identity comparison only.
> - Cancellation leaves unresolved intent for expiry; the restricted CLI uses worker credentials without building an admin pool.
> - No next-slice feature or dependency was introduced.
>
> Coverage: plan clauses, migration and prior lease schema, runtime/handler/client APIs, CLI/config/pool/grants, new execution tests, connected lease and worker tests, and closeout documentation.
>
> Static inspection only: I ran no tests, SQL, containers, or benchmarks and edited nothing. Full-suite proof and independent Claude inspection remain host closeout obligations.

Host disposition: accepted the Spec test gap and assigned one controlled same-shard runtime test. No production change is warranted by this finding. Standards remains zero findings; Spec is one pending verification repair at this snapshot. A later entry records proof and review of the added test.

## Slice 4 Spec repair verification at 7d91efc

Independent Spec reviewer follow-up, complete response:

> Spec follow-up at 7d91efc: the identified test gap is closed in source; no residual findings.
>
> The added test runs two execution workers with separate restricted pools on one shard. It holds the first handler at a barrier, observes the contender's actual acquisition transaction through pg_stat_activity, then verifies unchanged ownership, one durable attempt, and one active handler. After releasing the barrier, it verifies one accepted terminal and no second handler invocation.
>
> This directly covers docs/slice-4-plan.md:30 without product changes or scope expansion.
>
> Read-only review of 64d20bf..7d91efc; I executed no tests. Runtime proof remains pending the host's current 21-case run. The earlier all-skipped invocation establishes nothing.

Host evidence now complete: full160/160,15files,254.86s; final runtime21/21,39.28s; no failures/skips in either actual run. Typecheck/lint/build passed, with final test addition typecheck/lint rerun. One wrong test-name filter selected zero tests and is explicitly excluded from proof. Commands and raw test JSON are committed under docs/evidence/slice-4-*.json. No throughput benchmark ran. One additive test repair, no production-code changes after the two-axis candidate64d20bf.

## Slice 4 Claude final inspection ? round 1

Snapshot a3f42be, baseline824e261; result: C:\Users\Khang\tmp\pghelm-slice4-inspect-1\claudex-p2oxv_74\result.json. Requested model/effort: CLI defaults. Observed claude-opus-5-5. Completed in 228.77s. Verdict REVISE. Static inspection, no tests run by Claude.

Complete response:

```json
{
  "verdict": "REVISE",
  "summary": "I found no defect in the SQL fencing or retry policy. In migration 0004, fail_attempt, the replaced start_attempt, complete_attempt and acquire_lease all lock the shard row FOR NO KEY UPDATE and check database time, owner, epoch and attempt identity. They also enforce the three-start cap: failures retry after 1s then 2s, crashes are abandoned, and the head is terminalized before the shard advances. History is preserved and the terminal-to-outcome foreign key is correct. The constraint names dropped by the migration match the names PostgreSQL generates for 0003. The worker grant is narrow. One medium runtime defect remains. Graceful shutdown never records a handler that has finished: the one-second drain only limits how long the worker waits, and the worker always exits afterwards. A graceful restart therefore throws away a successful result. It also keeps the lease (the successor waits the full TTL), runs the handler again, and spends the retry budget. README and the slice report suggest the opposite. The low-severity findings cover how unknown handlers are recorded, logging gaps, a lost terminalization reply, and forcing the process to exit after an unsettled handler.",
  "findings": [
    {
      "id": "S4-01",
      "severity": "medium",
      "path": "src/execution.ts",
      "evidence": "Lines ~103-110 and ~117-119: when shutdown aborts `stopping`, `result === 'interrupted'`. The code then waits up to 1s (`drained`), but runs `if (stopping.aborted) break;` before it looks at `drained`, so a handler that settles successfully inside the drain is never recorded. The same thing happens if the handler resolved just before the signal: both the `if (stopping.aborted) break;` after the race and the one after `await renewal` skip finalization. Because `active` is still true, the `finally` block skips releaseLease. Failure scenario: SIGTERM arrives while the demo handler (or any quick async handler) has finished or is finishing. No outcome is committed and the lease is held until the TTL runs out (15s by default). The successor's acquire_lease records the attempt as `abandoned` and reruns the handler. Three graceful restarts during in-flight work terminalize a job whose handler actually succeeded as `failure/LEASE_EXPIRED`, and each restart repeats the external effect. This contradicts plan item 7 ('allows a bounded one-second cooperative drain'; only 'an unsettled handler leaves the intent for lease expiry') and README ('A still-running handler leaves its durable intent for expiry'). No test covers cooperative or settled-handler shutdown; the only shutdown test uses a handler that never settles.",
      "fix": "Stop on shutdown only when the lease is lost or the handler did not settle. If the handler settled with success inside the drain, the timeout did not fire and `leaseLost` is not aborted, run the normal fenced completeAttempt; leave the heartbeat running until finalization ends. Then set `active=false` so the lease is released. Exit as now, leaving the intent, only for `drained === 'unsettled'`, lease loss, or a settled abort/rejection caused by the cancellation. Add a runtime test: a handler resolves during the drain window after stop.abort(). Assert one success terminal, a released lease, and no second invocation by a replacement worker."
    },
    {
      "id": "S4-02",
      "severity": "low",
      "path": "src/execution.ts",
      "evidence": "An unknown handler is recorded as `failure = 'HANDLER_ERROR'`, the same durable reason_code as a handler exception. Migration 0004 has no separate code, so the attempt_outcome/terminal rows cannot tell 'no registered handler' from 'handler threw'. The only signal is a warn log (`reason: 'unknown_handler'`), and that log omits shardId and epoch. The plan asks for unknown handlers to terminate 'with a diagnosable fixed code', and item 8 asks lifecycle logs to correlate shard/job/attempt/epoch. Also, no log records lease acquisition, a committed start intent, or the HANDLER_DID_NOT_STOP / shutdown-with-active-intent exits.",
      "fix": "Add a bounded reason such as `HANDLER_NOT_FOUND` to the CHECKs and the fail_attempt allow-list in 0004. 0004 is not yet released, so it can still be edited before release; otherwise use a follow-up migration. Map unknown handlers to that code and assert it in the 'bounds unknown handler failures' test. Add shardId/owner/epoch to the 'Handler unavailable' log. Add fixed-code logs for lease acquired, attempt started (job/attempt/attemptNo/epoch), and exit while an intent is still active."
    },
    {
      "id": "S4-03",
      "severity": "low",
      "path": "src/execution.ts",
      "evidence": "The start reconciliation only handles a lost reply that left a durable attempt row with this token. Sometimes the start call committed a terminalization of an exhausted head (start_attempt returns 'terminalized' and inserts no attempt row for the new token); the SQL test covers the lost COMMIT for this case. If that reply is lost, `inspectAttempt` returns null and the original error is rethrown. The worker exits without releasing the lease (`cleanExit` stays false), and the successor waits the full TTL. Durable state stays correct, but the runtime does not reconcile this lost reply, contrary to the plan's reconcile-after-lost-reply intent. If inspectAttempt itself throws, it also hides the original error.",
      "fix": "On a start error where no attempt is observed, check the shard state on the same lease (for example, call startAttempt again with a fresh token; a fenced retry is safe because nothing was authorized) before giving up. Alternatively, document that the process exits by design here. Keep the original error if the inspect call fails."
    },
    {
      "id": "S4-04",
      "severity": "low",
      "path": "src/cli.ts",
      "evidence": "runExecutionWorker can return or throw while a handler is still running: graceful shutdown after an unsettled 1s drain, or HANDLER_DID_NOT_STOP after a timeout. The CLI then only ends the pool and sets `process.exitCode = 1`. It never calls process.exit, so a handler holding timers or sockets keeps the process alive with no lease renewal. After expiry another worker can take the shard and rerun the same job while the old process's handler is still running. The bundled demo handler cannot do this, but the documented guarantee ('no overlapping replacement work') depends on the process actually dying.",
      "fix": "In the worker command path, after runExecutionWorker settles with an unsettled handler (HANDLER_DID_NOT_STOP, or a shutdown that left an active intent), flush the logger and call process.exit with a nonzero or zero code as appropriate, so asynchronous handler work is guaranteed to stop before the lease can expire. Document this in README."
    }
  ],
  "coverage": [
    "docs/slice-4-plan.md (all clauses) against the implementation",
    "migrations/0004-execution.sql in full, compared with migrations/0003-leases.sql: generated constraint names, foreign keys, CHECKs, lock_owned_shard reuse, start/complete/acquire replacements, fail_attempt retry/exhaustion arithmetic and idempotent replay paths",
    "src/leases.ts typed API, the inspectAttempt projection and the transaction wrapper in src/db.ts (timeouts, rollback, discard handling)",
    "src/execution.ts: lease acquisition, heartbeat/finalizing gate, start reconciliation, handler timeout/interrupt/drain, failure/success reconciliation, release conditions",
    "src/handlers.ts, src/envelope.ts (jobType literal; re-validation of the stored jsonb envelope), src/config.ts worker config bounds, src/worker.ts lease-only worker",
    "src/cli.ts worker wiring, config parsing, safe error mapping and exit behaviour",
    "infra/worker-role.sql grant change; src/migrate.ts migration discovery",
    "tests/integration/execution-sql.test.ts, execution.test.ts, execution-cli.test.ts, tests/helpers/execution-child.mjs, leases.test.ts delta",
    "README.md, AGENTS.md, .env.example, docs/slice-4.md, docs/review-log.md additions, docs/evidence/*.json (read for claims, not re-verified)"
  ],
  "limitations": [
    "Static review only: I ran no tests, SQL, containers or builds, and the test results in docs/evidence are the host's claims, not verified by me",
    "I did not read tests/helpers/commit-proxy.js, src/dispatcher.ts in full, or tests/integration/worker.test.ts, apart from their role as callers",
    "I did not check how PostgreSQL behaves at runtime under real contention beyond reasoning about the source; I did not assess Node AbortSignal.any memory behaviour",
    "The full 160-test suite predates the added contention test (7d91efc); only the runtime file was rerun after it, as the evidence states"
  ]
}
```

Host dispositions (repair round 1):

- S4-01 accepted. Add a failing real-PG cooperative-shutdown test, then preserve a successful settled handler through fenced finalization and release while keeping lease-loss rejection. A cancellation rejection or unsettled handler still leaves the intent for expiry.
- S4-02 accepted for missing correlation/lifecycle logs. Retain the existing bounded database HANDLER_ERROR code plus explicit unknown_handler diagnostic log: the plan requires a diagnosable fixed code, not a distinct SQL code for each handler failure. No additional SQL migration or reason enum is necessary for the sole demo handler. Add shard/owner/epoch to unknown-handler logs and logs for ownership, start and active-intent exit.
- S4-03 choose the documented fail-closed alternative. A lost terminalization reply can commit head advancement without this invocation token; the worker exits, leaves the lease until expiry and never runs an unauthorized handler. This is safe with bounded recovery delay, not immediate runtime reconciliation. Preserve original database error if inspection also fails.
- S4-04 decline forced process.exit. The plan guarantees no overlapping replacement within the same worker, not global cancellation of old external effects. The CLI exposes only the bundled synchronous demo handler, which cannot retain sockets/timers. Library consumers with uncooperative asynchronous handlers may retain resources after the loop settles; a replacement can overlap effects after expiry. Document this explicitly; process isolation/hard cancellation is a separate future design, and forcing process.exit cannot guarantee exclusion after an earlier lease loss.

Fresh Claude inspection is required after the runtime repair and proof reruns. One of two inspection rounds used; no approval claimed.

## Slice 4 repaired candidate 3d5eb1e: Codex follow-up

### Standards � complete response

Standards follow-up: no new hard violations or warranted smell findings.

Reviewed clean candidate 3d5eb1e44fa05bd6639ec0f52a921184eff40205, delta a3f42be...HEAD, alongside the connected execution flow and regression tests.

The shutdown repair now distinguishes successful handler completion from cancellation rejection. A handler that fulfills during the bounded drain may finalize success; timeout, lease loss, rejection and an unsettled handler leave the appropriate unresolved intent. The worker still stops starting additional work.

The prior heartbeat protection remains intact: finalization suppresses new renewals, awaits the in-flight renewal and checks lease loss before issuing acceptance SQL. PostgreSQL fencing remains authoritative.

Both reconciliation paths preserve the original database error if inspection also fails. New tests cover backend death followed by denied inspection during start and completion. Added logs carry shard, owner, epoch, job and attempt identifiers with fixed messages/reasons; they do not expose raw handler errors or payloads.

The success-drain regression also checks that a replacement processes only the following job, while the rejection case retains the unresolved intent.

Static review only; no edits or tests executed. This supplements the prior review; host verification and fresh independent Claude inspection remain separate gates.

### Spec � complete response

Spec follow-up at 3d5eb1e: no residual implementation mismatch identified.

S4-01 is addressed: a handler that settles successfully during shutdown can reach fenced completion and lease release. Timeout, lease loss, cancellation rejection, and an unsettled drain still prevent success acceptance. The new success/rejection tests distinguish these paths and verify that a replacement does not rerun the completed job. My earlier review missed this shutdown defect.

The remaining dispositions fit the existing plan:

- Correlated acquisition, authorization, unknown-handler, and unresolved-intent logs satisfy the lifecycle logging requirement. HANDLER_ERROR plus the fixed unknown_handler diagnostic is sufficient; a separate SQL enum is not mandated.
- Failed reconciliation now preserves the original transition error, with targeted start/completion regressions.
- Lost terminalization replies explicitly fail closed, preserving durable progress while delaying replacement until lease expiry.
- Cancellation guarantees remain local to the stopped worker. The documentation now clearly states that uncooperative library handlers can retain resources and overlap external effects after takeover; it does not claim physical execution exclusion.

Static review only of a3f42be..3d5eb1e and connected control flow. No edits or test execution. Host repair-suite results and fresh Claude inspection remain necessary before closeout.

Host: Standards zero findings, Spec zero residual findings. Neither is independent runtime proof. Workflow setup note: docs/agents/issue-tracker.md is absent; /setup-matt-pocock-skills can generate that optional workflow file. Reviews use the explicit local slice plan and originating master prompt as the spec.

## Slice 4 Claude final inspection ? round 2

Snapshot bd21152, baseline824e261; result: C:\Users\Khang\tmp\pghelm-slice4-inspect-2\claudex-kp5c6gb0\result.json. Requested model/effort: CLI defaults. Observed claude-opus-5-5. Completed in 222.09s. Verdict REVISE. Static inspection only.

Complete response:

```json
{
  "verdict": "REVISE",
  "summary": "I re-read the whole candidate statically, with the most attention on the S4-01 repair. The SQL is still sound. fail_attempt, the replaced start_attempt, complete_attempt and acquire_lease all lock the shard FOR NO KEY UPDATE and check database time, owner, epoch and attempt identity. They enforce the three-start cap, including abandoned starts. Retries wait 1s then 2s. Each failure path either schedules a retry or atomically writes a terminal and advances progress. Historical outcomes are never rewritten, and the terminal-to-outcome FK and constraint replacements line up with 0003. The S4-03 change keeps the original error when inspection also fails, and the new logs carry correlation ids. The S4-01 repair does keep a handler result that settles successfully during the drain, and lease loss, timeout, rejection and unsettled cases all still stop before acceptance. One medium problem remains: the runtime treats any handler that resolves after shutdown cancellation as success, and the handler contract never says a cancelled handler must reject. A handler that sees the abort and simply returns, a common AbortSignal pattern, gets a durable success terminal and its job is never retried. The new 'shutdown-drain success' test encodes this: its handler waits for the abort, does no work, and the test asserts success. The timeout path treats the same post-abort resolution as HANDLER_TIMEOUT, so the two paths disagree. Two low issues remain. A shutdown that lands during a busy shard's start transaction leaves an authorized attempt whose handler never ran, holding the lease until it expires and using up one retry. The startup check also does not confirm the new fail_attempt grant.",
  "findings": [
    {
      "id": "S4R2-01",
      "severity": "medium",
      "path": "src/execution.ts",
      "evidence": "Lines 109-121 and 131: after shutdown (`signal` aborted) the code waits for the handler; if it then resolves, `handlerSucceeded = result === 'success' && !timeout.signal.aborted` is true and completeAttempt writes a success outcome and terminal and advances progress. The code cannot tell a handler that finished its work from one that saw `context.signal.aborted` and returned early (e.g. `for (const item of items) { if (signal.aborted) return; await process(item); }`). The handler contract does not cover this: HandlerContext/HandlerRegistry in src/handlers.ts say nothing about what resolving means, and README only says 'A canceled/rejected ... handler leaves its durable intent'. The new test tests/integration/execution.test.ts 'shutdown-drain: preserves a handler success settled after cancellation' shows the problem directly. Its handler waits for the abort, waits 25ms, does no work and resolves, and the test asserts `kind: 'success'` plus a replacement that never reruns the job. Failure scenario: a library consumer whose handler returns on abort loses one job per graceful restart, recorded as success with no retry. This contradicts the plan's exit criterion 'Graceful shutdown ... do not ... falsely accept success'. The timeout path behaves differently: a handler that resolves after the timeout abort is recorded as HANDLER_TIMEOUT (line 119/121), not success.",
      "fix": "Make the contract explicit and enforced by tests. In HandlerContext/HandlerRegistry (src/handlers.ts) and the README, state that a handler resolves only when its work is fully complete, and that if it stops early because of `signal` it must reject (for example with `signal.throwIfAborted()`). Change the shutdown-drain success test so its handler completes real work (for example writes the idempotent effect row) after the abort rather than just returning. Add a case showing that a handler which rejects on abort leaves the intent. Alternatively, accept success after a shutdown abort only through an explicit completion value (for example the handler returns a `{ completed: true }` sentinel), so returning early on abort cannot be mistaken for success."
    },
    {
      "id": "S4R2-02",
      "severity": "low",
      "path": "src/execution.ts",
      "evidence": "Lines 57-77: if SIGTERM arrives while `startAttempt` is in flight and that call commits 'started', line 77 (`if (stopping.aborted) break;`) exits with `active` set. The handler was never invoked, yet the finally block skips releaseLease, the CLI exits 0, and the next owner waits the full TTL (15s by default). acquire_lease then records the never-run start as abandoned, using up one of the three starts. On a busy shard running the instant demo handler, the worker spends most of its time in start/complete transactions, so a rolling restart has a high chance of hitting this window. If the head already had two handler failures, the restart turns its third start into a LEASE_EXPIRED terminal even though the third handler run never happened. README's shutdown text covers only canceled, rejected or still-running handlers, not an authorized start whose handler was never invoked.",
      "fix": "Either document this window explicitly in README/docs/slice-4.md as a known cost of graceful shutdown (a lost start unit plus a TTL delay), or close it. One way to close it: add a fenced SQL transition that lets the same owner/epoch withdraw a started attempt whose handler never ran, without counting it toward the budget. Another: when only `signal` (not lease loss) caused the stop and the start was just authorized, finish that single invocation within the bounded drain instead of leaving the intent."
    },
    {
      "id": "S4R2-03",
      "severity": "low",
      "path": "src/leases.ts",
      "evidence": "requireWorkerPrivileges (lines 78-92) only rejects grants that are too broad. It never confirms that the restricted login can EXECUTE the transitions runExecutionWorker needs. README requires reapplying infra/worker-role.sql after migration 0004 to grant fail_attempt. If an operator forgets, the success path still works and hides the mistake. The first handler failure (for example the demo handler's EMPTY_TEXT for whitespace text, which envelope validation allows) makes failAttempt raise 42501. inspectAttempt finds no outcome, the worker exits and leaves the intent, and each restart reruns the handler. After three lease expiries the job ends as failure/LEASE_EXPIRED instead of HANDLER_ERROR, which both misleads diagnosis and repeats handler effects.",
      "fix": "In the execution worker's preflight, before acquiring a lease, check `has_function_privilege(current_user, 'pghelm.fail_attempt(integer,uuid,bigint,uuid,text)', 'EXECUTE')` and the same for start_attempt, complete_attempt, renew_lease, release_lease and acquire_lease. If any is missing, fail with a fixed safe code such as WORKER_PRIVILEGES_MISSING, added to the CLI's safeMessages. Add a test with a login that lacks only the fail_attempt grant."
    }
  ],
  "coverage": [
    "docs/slice-4-plan.md, checked clause by clause against the implementation, with particular attention to items 4, 6 and 7 and the shutdown/false-success exit criterion",
    "migrations/0004-execution.sql in full, compared with migrations/0003-leases.sql: replaced constraint names, terminal (attempt_id,outcome_kind) FK, CHECKs, fail_attempt replay/fencing/retry/exhaustion arithmetic, start_attempt exhaustion terminalization and waiting logic, complete_attempt success-only replay, acquire_lease abandonment with LEASE_EXPIRED",
    "src/execution.ts after the repair: lease acquisition, heartbeat/finalizing gate, start reconciliation keeping the original error, interrupt/drain/handlerSucceeded logic, finalization reconciliation, release conditions, lifecycle logs",
    "src/leases.ts (Start/Failure types, failAttempt, inspectAttempt projection, requireWorkerPrivileges), src/db.ts transaction/timeouts, src/config.ts worker bounds, src/envelope.ts re-validation of the stored jsonb envelope, src/handlers.ts contract, src/worker.ts lease-only worker as another caller, src/cli.ts worker wiring and safe error mapping",
    "infra/worker-role.sql grant delta and its interaction with the privilege preflight",
    "tests/integration/execution.test.ts (including the new shutdown-drain and denied-inspection cases), execution-sql.test.ts, execution-cli.test.ts, tests/helpers/execution-child.mjs, leases.test.ts delta",
    "README.md, AGENTS.md, .env.example, docs/slice-4.md, docs/review-log.md round-1 response and dispositions, docs/evidence/*.json (read for claims only)"
  ],
  "limitations": [
    "Static review only: I ran no tests, SQL, containers or builds. The 165/165 result and the other outcomes in docs/evidence are the host's records, not verified by me.",
    "I did not read tests/helpers/commit-proxy.js, src/dispatcher.ts, src/migrate.ts or tests/integration/worker.test.ts in full; I considered them only as callers or fixtures.",
    "I did not assess Node's AbortSignal.any memory behaviour over long runs, where one long-lived source signal feeds a new dependent signal for every attempt.",
    "I did not re-inspect docs/slice-0.md's ten invariants beyond what the Slice 4 plan and report restate.",
    "S4R2-01 is partly a contract and spec-reading judgement: the runtime cannot tell completion from a cooperative early return, so the fix is mainly to define and test the handler contract."
  ]
}
```

Host dispositions (repair round 2):

- S4R2-01 accepted as a handler contract/documentation and evidence gap. Promise resolution declares completed work; cancellation before completion must reject. Document at the type and README; make the shutdown-success test commit an actual idempotent effect row, and assert rejection leaves no effect. No completion sentinel or runtime architecture change needed.
- S4R2-02 accept the documented conservative policy. Shutdown during a committed start can consume an attempt before the handler runs and delays takeover until expiry. Document explicitly; adding an intent-withdrawal state/SQL transition would expand the reviewed protocol.
- S4R2-03 accepted. Reproduce missing fail_attempt grant at startup; check all six execution transition privileges before lease acquisition, report fixed WORKER_PRIVILEGES_MISSING, and test no ownership/attempt is created. Keep lease-only behavior unchanged.

Both allowed final inspection rounds are used and both returned REVISE. Complete these authorized repairs and their proof, but do not claim final Claude approval or launch a third inspection without an explicit round extension. Candidate remains on build/slice4; do not merge to main while final acceptance is unresolved. Supplemental Codex review does not replace independent Claude inspection.

## Slice 4 final repair proof at 5104be3

Host observed final affected-path run:27/27 tests,2files,52.30s,exit0,no failures/skips. This includes all26 runtime cases and the actual restricted CLI flow. Final typecheck, lint and build each exit0. Raw records and test assertions are under docs/evidence/slice-4-commands.json and slice-4-tests.json. The prior165-test full run was before this narrow final repair; no full166-case run is claimed. No benchmark was run.

### Spec follow-up � complete response

Spec follow-up at 5104be3: no residual implementation mismatch found in the repair delta.

- The handler type and README now explicitly define resolution as completed work and require rejection for incomplete cancellation.
- The shutdown test performs a real SQL insert into the synthetic idempotent effect sink before resolving. Its cancellation case rejects before that insert and asserts no effect or terminal. This tests application completion separately from accepted completion.
- Startup checks all six transition EXECUTE privileges before lease acquisition. The real database test revokes fail_attempt, expects the fixed safe error, and verifies no ownership, attempt, or handler invocation.
- The committed-start/shutdown window is honestly documented as consuming attempt budget and requiring lease expiry. No unreviewed withdrawal transition was added.

Closeout wording remains appropriately withheld: two Claude REVISE results are recorded, and this supplemental review does not replace fresh independent inspection. When updating the report, distinguish the historical165-test full run from the pending affected-path verification of this final repair.

Static review only; no tests executed or files edited. These tests use real PostgreSQL fixtures, but their current pass status requires the host's observed output.

Host disposition: affected-path proof has now passed as recorded above. The build remains separate from main, preserving its package/lock edits. Final independent Claude inspection requires an explicit extension of the two-round limit. No deployment, push or next-slice implementation occurred.

### Standards final follow-up � complete response

Static Standards follow-up: no new material violations found at 5104be34adc5b65a908e076621e23ec3291f0f4a, reviewing bd21152..HEAD and connected execution paths.

- All six coordination-function EXECUTE checks precede lease acquisition; missing privileges produce an allowlisted diagnostic.
- The handler contract now clearly distinguishes completed work from early cancellation. The shutdown regression checks an actual idempotent effect on success and zero effects on cancellation rejection.
- Existing heartbeat-failure and timeout guards remain intact.
- Documentation explicitly acknowledges that shutdown during an in-flight start can consume an attempt without invoking its handler.

No warranted abstraction or duplication finding in this narrow repair.

Limitations: read-only review; I executed no tests. Parent reports the affected27 tests and typecheck/lint/build passed. Independent Claude approval remains outstanding; this review does not replace it.

Final host status: Standards zero material findings; Spec zero residual findings in the final repair delta. Only report/evidence text changed after these reviews. Product/test candidate5104be3 is unchanged. Work is committed on build/slice4 and held pending the final independent gate; main remains824e261 with its original package/lock edits. Next action, if explicitly authorized: one additional fresh Claude inspection of this exact repaired candidate, not another implementation slice.

## Slice 4 inspection extension authorization

User answered "Continue" after the explanation that an additional Claude inspection was required before Slice 5. This authorizes one additional fresh inspection (round3) of the repaired candidate. Preserve the existing repairs and proof; do not label the previous REVISE verdicts approved. Codex remains builder/coordinator, Claude remains independent inspector, model/effort use CLI defaults. No new product code is changed for this inspection.

## Slice 4 authorized inspection round 3

Inspected checkout: review/slice4 at 7c569b3; executable/test candidate remains 5104be3. Base: 824e261. Fresh Claude CLI 2.1.302, observed claude-opus-5-5, CLI-default model/effort. Runner exit 0 means inspection completed, not approval. Verdict: REVISE; 218.47 seconds. No permission denials. Artifact: C:/Users/Khang/tmp/pghelm-slice4-inspect-3/claudex-h9doc10b/result.json.

### Complete inspector response

```json
{
  "verdict": "REVISE",
  "summary": "Round 3 is a static inspection of the unchanged candidate 5104be3. I found one material defect; the rest of the slice holds up.\n\n**What holds up:**\n- **SQL in migration 0004.**\n  - Every transition (fail_attempt, the replaced start_attempt, complete_attempt and acquire_lease) locks the shard row FOR NO KEY UPDATE. Each re-checks database time, owner, epoch and attempt identity before writing.\n  - The three-start cap counts abandoned starts. Retries wait 1s then 2s (power(2, attempt_count-1)).\n  - Exhaustion appends a terminal and advances progress in the same transaction. Old outcomes are never rewritten.\n  - The constraint names dropped by 0004 match the names PostgreSQL generated for 0003. The terminal-to-outcome foreign key lines up with attempt_outcome's UNIQUE(attempt_id, kind).\n- **Round-2 repairs are present in the code.**\n  - The handler contract is documented at the type and in the README.\n  - The six-function EXECUTE check runs before lease acquisition.\n  - Shutdown finalizes only a handler that settled successfully, and the shutdown test commits a real effect row.\n  - Start and completion reconciliation keep the original error when inspection also fails.\n\n**Remaining defect (high):** the heartbeat drops a scheduled renewal if it falls during finalization; it does not postpone it. With the default settings (LEASE_TTL_MS=15000, LEASE_RENEW_MS=5000, exactly the 3:1 minimum ratio), two dropped renewals in a row let the lease expire. On a shard with a steady backlog of fast jobs, about half the loop's time is spent finalizing, so this becomes likely within about a minute. When it happens:\n- the worker exits with a nonzero code;\n- a handler whose work already finished can run again on another worker;\n- the job uses up one of its three starts.\n\nPostgreSQL fencing still prevents any wrong acceptance. But the plan's 'heartbeats preserve ownership' requirement fails under normal load, and the test suite never exercises a sustained backlog.\n\nThe last fix is backed only by the 27-test affected-path rerun; the full 165-test suite ran before it. All test results are the host's records. I verified none of them.",
  "findings": [
    {
      "id": "S4R3-01",
      "severity": "high",
      "path": "src/execution.ts",
      "evidence": "Lines 50-61 (heartbeat) and 136-151 (finalization). After each `pause(config.renewMs)`, the heartbeat renews only if `!finalizing`. If finalization is running, it skips and goes back to sleep for another full renewMs. Nothing makes up the missed renewal once finalization ends. Neither start_attempt nor complete_attempt nor fail_attempt extends `expires_at`; only renew_lease does (migrations 0003/0004). The config schema allows `renewMs * 3 == ttlMs`, and the shipped .env.example uses exactly that (15000/5000).\n\nWhy two skips are enough: a successful renewal at database time R sets expiry to R+ttl. The next checks happen at about R+r and R+2r (plus the renewal round-trip). If both land during finalization, the next check is at about R+3r = R+ttl. By then renew_lease, start_attempt and complete_attempt all raise LEASE_NOT_CURRENT.\n\nHow often this happens: with a backlog of fast jobs (the bundled demo handler finishes in microseconds), the main loop runs back-to-back start and finalization transactions of similar cost (same transition() wrapper, about 5 round trips each). So `finalizing` is true for roughly half the wall-clock time. A heartbeat timer with a 5s period against a loop cycle of a few milliseconds lands at essentially random phase, so each renewal check has roughly a 0.5 chance of being skipped. The chance of avoiding two consecutive skips across 12 checks (about one minute of backlog) is F(14)/2^12 ≈ 9%.\n\nConcrete scenario: run `publish-demo` with a large batch, dispatch it, then run `worker 0` with default settings. Within about a minute, a complete_attempt or start_attempt fails with LEASE_NOT_CURRENT. `inspectAttempt` finds no outcome and rethrows. The CLI logs 'Command failed' and exits with code 1. If this hits during finalization, the handler's work is already done, yet the next owner (which can take over immediately because the lease has expired) records the attempt as abandoned. That owner runs the handler again and uses one of the job's three starts.\n\nThis contradicts the plan's exit criterion 'Heartbeats preserve ownership', and every test misses it: the slow-handler test keeps `finalizing` false, and the CLI smoke runs only 5 jobs in well under one TTL. Durable state stays fenced, so nothing wrong is accepted. This is a liveness, duplicate-effect and attempt-budget defect that ordinary load triggers with the default settings.",
      "fix": "Postpone the renewal instead of dropping it.\n\nOption 1: when the heartbeat finds `finalizing` true, wait for a 'finalization done' promise (resolved in the `finally` that sets `finalizing = false`), then renew immediately.\n\nOption 2: schedule renewals by deadline. Track the time of the last successful renewal and renew as soon as `renewMs` has passed and finalization is not running, waking more often than renewMs.\n\nEither way, keep the existing rule that finalization waits for an in-flight renewal and checks for lease loss before sending acceptance SQL.\n\nAdd a real-PostgreSQL regression test: one shard, ttlMs = 3*renewMs (for example 600/200), and enough instant jobs to keep the loop busy for at least 5 TTLs. Assert that the epoch is unchanged, no abandoned outcomes or coordination takeovers occurred, every job has exactly one success terminal and one attempt, and the worker shuts down cleanly. Update the README/slice report wording on heartbeat guarantees to match."
    }
  ],
  "coverage": [
    "docs/slice-4-plan.md clauses 1-8 and every exit criterion, checked against the implementation",
    "migrations/0004-execution.sql in full, compared with migrations/0003-leases.sql:\n- generated constraint names that 0004 drops\n- the new CHECKs and the terminal (attempt_id, outcome_kind) foreign key\n- fail_attempt: replay, fencing, retry arithmetic and exhaustion\n- start_attempt: exhaustion terminalization and waiting logic\n- complete_attempt: replay limited to success\n- acquire_lease: abandonment with LEASE_EXPIRED",
    "src/execution.ts line by line:\n- privilege preflight and acquisition loop\n- heartbeat and the finalizing gate (where the defect is)\n- start reconciliation\n- timeout, interruption and the 1s drain\n- the shutdown success-only finalization rule\n- finalization reconciliation, release conditions and logs",
    "src/leases.ts (transition wrapper timeouts, typed APIs, inspectAttempt projection, requireWorkerPrivileges), src/db.ts transaction/rollback/discard behaviour, src/config.ts worker bounds (renewMs*3 <= ttlMs), src/envelope.ts re-validation of the stored envelope, src/handlers.ts contract, src/worker.ts lease-only worker as another shard writer, src/cli.ts worker wiring and safe error mapping",
    "infra/worker-role.sql grant delta; .env.example defaults (15000/5000)",
    "Tests, read for what they actually prove:\n- tests/integration/execution.test.ts, including the contention, shutdown-drain, missing-privilege, denied-inspection and lost-reply proxy cases\n- execution-sql.test.ts, execution-cli.test.ts, tests/helpers/execution-child.mjs, and the leases.test.ts delta",
    "README.md, AGENTS.md, docs/slice-4.md, docs/review-log.md (both earlier Claude verdicts and the host's dispositions), docs/evidence/*.json (read for claims only)"
  ],
  "limitations": [
    "Static review only: I ran no tests, SQL, containers or builds. The 27/27 affected-path run, the earlier 165/165 full run and the typecheck/lint/build results are the host's records, not verified by me.",
    "S4R3-01's likelihood estimate (about half the loop time spent finalizing, about 91% chance of lease loss within one minute of backlog at default settings) comes from reasoning about the event loop and source code. It was not measured. The failure path itself follows directly from the code.",
    "I did not read tests/helpers/commit-proxy.js, src/dispatcher.ts, src/migrate.ts or tests/integration/worker.test.ts in full; I treated them only as callers or fixtures.",
    "I did not assess memory growth from Node's AbortSignal.any, which creates a new signal for every attempt off one long-lived signal, over long runs.",
    "I did not re-inspect docs/slice-0.md's ten invariants beyond what the Slice 4 plan and report restate."
  ]
}
```

### Host disposition

S4R3-01 accepted as a material liveness defect by source inspection. The heartbeat skips rather than defers a renewal during finalization. Two skipped intervals at the minimum 3:1 TTL/renew ratio can exhaust the lease; start/completion do not extend expiry. Fencing still protects accepted writes, but unnecessary abandonment can duplicate effects and consume starts. The reviewer's probability and time-to-failure estimates are unmeasured hypotheses, not project metrics. No runtime reproduction was executed in this round.

The explicitly authorized third inspection is used. The configured two repair rounds are also used. No fourth inspection or third repair has been launched. Candidate remains on build/slice4; main and its user package/lock edits remain unchanged. Slice 4 is incomplete; no merge, push, benchmark claim or Slice 5 implementation.

Proposed bounded extension: one repair round and one fresh Claude inspection. First add a real-PostgreSQL regression with controlled finalization timing so a due heartbeat cannot disappear; observe RED. Defer the due renewal until finalization settles, without dropping the existing in-flight-renewal drain or lease-loss check. Ensure shutdown/error paths release any wait and avoid deadlock. Add sustained fast-job coverage at ttlMs=3*renewMs for at least five TTLs, asserting stable epoch, one start and success per job, no abandonment/takeover, and clean shutdown. Run affected cases then the full regression/typecheck/lint/build, save raw outputs, and inspect the new committed candidate. Expected edits: src/execution.ts, tests/integration/execution.test.ts, README.md, docs/slice-4.md, docs/review-log.md and evidence JSON. No SQL, dependency or architecture change is proposed.

## Slice 4 authorized repair round 3: heartbeat liveness

User answered "Approved" to one repair round plus one fresh Claude review. Repair snapshot: e60de06. This uses repair round3 and authorizes inspection round4 only; no Slice5 implementation.

Ponytail applied: change only the worker's existing scheduling boundary, add focused real-PostgreSQL regressions, preserve SQL protocol, dependencies and handler interface. Due renewal waits for a completion barrier; actual SQL renewal remains separate. The barrier is released on every finalization exit.

Observed proof: initial test draft falsely passed because JS Date lost PostgreSQL microseconds. Corrected full-precision comparison reproduced both failures with LEASE_NOT_CURRENT (exit1), then both passed after repair (exit0). Expanded runtime initially30/31 due solely to a wrong test expectation after release; release revokes the epoch by incrementing it. Corrected runtime31/31,73.63s; full171/171,15files,283.87s,zero failures/skips; typecheck/lint/build exit0. Raw commands, intermediate failures and assertions are committed under docs/evidence. No throughput/availability benchmark.

The controlled backlog has500 jobs, instant handlers and8ms injected SQL delay. All500 have one successful attempt and terminal, one ownership epoch during execution, no takeover, and explicit release to epoch2. Its runtime is not a throughput comparison.

### Standards follow-up at e60de06 — complete response

Standards review of **`e60de06e95667269e16eb6d7c68a416032086239`**, delta `281ba1f...HEAD`.

**Hard documented violations:** none found.

The repair follows the authorized extension:

- The finalization barrier is published before draining renewal. `renewal` contains only the SQL operation, so neither promise waits circularly on the other.
- The outer `finally` clears and resolves the barrier on normal completion, shutdown breaks, SQL exceptions, and failed reconciliation.
- Heartbeat renews immediately after a pending finalization settles, with no additional interval sleep. Its loop rechecks subsequent barriers and checks shutdown before launching SQL.
- The existing post-renewal lease-loss guard remains before completion/failure writes. PostgreSQL still controls acceptance through locked ownership/epoch/deadline checks.
- Scope remains limited to runtime scheduling, focused tests, and the approved plan amendment.

**Judgment smells:** none warrant a change. The nested `try/finally` expresses two distinct obligations—reconciling a database result and unblocking heartbeat—and does not justify another abstraction.

The new tests exercise delayed success/failure, waiting-heartbeat shutdown/backend death, and 500 jobs spanning at least five lease lifetimes. Assertions distinguish epoch 1 during execution from epoch 2 after release, and verify one successful attempt per job without takeover. Fixture SQL delays are explicitly excluded from throughput claims. Existing failed-heartbeat guards and reconciliation tests remain connected coverage.

**Limitations:** static inspection only; no tests executed or files changed. The parent’s reported RED/GREEN evidence is not my runtime verification. Full regression results and the fresh Claude inspection remain separate gates. Long database operations or event-loop stalls can still legitimately outlast a lease.

### Spec follow-up at e60de06 — complete response

**Spec review at `e60de06`: no implementation mismatch or scope creep found in `281ba1f..HEAD`.**

The repair matches `docs/slice-4-plan.md:48`: “Retain a due renewal while finalization is running, then renew immediately when finalization settles.” The heartbeat now awaits the finalization barrier instead of dropping its scheduled renewal.

The separate SQL-renewal promise satisfies “neither waits circularly on the other.” Finalization awaits only the existing renewal, checks lease loss, and releases its barrier through `finally`, including shutdown, SQL failure, and reconciliation failure. PostgreSQL fencing remains unchanged.

The added tests correspond to the extension’s acceptance criteria (`:50`):

- Real PostgreSQL trigger delays exercise success and failure finalization across heartbeat deadlines.
- Shutdown and backend termination exercise exit paths while renewal is waiting.
- A 500-job backlog uses the minimum 3:1 ratio, checks at least five lease lifetimes, one attempt/success per job, and no takeover or abandonment.
- Epoch `1` is checked before shutdown; epoch `2` after explicit release correctly reflects revocation.

The injected SQL delay is explicitly labeled a scheduling regression, not throughput evidence. No SQL migration, dependency, or next-slice feature was added.

**Outstanding proof:** the exact corrected candidate’s runtime rerun, full regression, build gates, evidence refresh, and fresh Claude inspection remain required. The earlier 30/31 run does not establish full passage.

Read-only static review; no tests executed or files edited. The previous reviews missed the dropped-renewal defect, so their clean findings should not be treated as validation of the old scheduler.

Host disposition: no new material findings from either axis. All requested host proof now passes at the exact candidate; this does not replace the fresh Claude review. Main remains824e261 with the original user package/lock changes.

## Slice 4 final independent inspection — round 4

Authorized fourth fresh inspection completed against review/slice4 at cc7eac8 (product/test snapshot e60de06), baseline824e261. Verdict APPROVED. Observed model(s): claude-opus-5-5; CLI 2.1.302 (Claude Code); elapsed 213.83s. CLI-default model/effort. Artifact: C:/Users/Khang/tmp/pghelm-slice4-inspect-4/claudex-opww8k3u/result.json. Inspector used static Read/Glob/Grep only; host executed the171-test full proof and build gates.

### Complete inspector response

```json
{
  "verdict": "APPROVED",
  "summary": "This was a static review of the Slice 4 code at candidate e60de06 (later commits only add proof and documentation), against baseline 824e261. I ran no tests.\n\n**S4R3-01 is fixed in src/execution.ts.**\n- A renewal that falls due during finalization is no longer dropped. The heartbeat now waits for the in-progress finalization to finish (`while (finalization) await finalization`) and then renews straight away. The same loop re-checks for any later finalization before renewing.\n- The heartbeat cannot slip in between finalizations. The check for a running finalization and the assignment of `renewal` happen together in synchronous code. When `finalized()` resolves, the heartbeat's continuation is queued before the main loop's next `startAttempt` gives up control.\n- There is no circular wait. `renewal` holds only the SQL renewal call and always settles. Finalization waits for `renewal`, and the heartbeat waits only for finalization; while it waits it holds no transaction.\n- The finalization flag is always cleared. It is set right before a `try` whose `finally` clears and resolves it. That covers success, a break caused by lease loss or shutdown, a SQL error, and a reconciliation mismatch.\n- No renewal runs after the worker starts stopping. On break or throw, the outer `finally` aborts the heartbeat in synchronous code before its queued continuation runs. So it skips renewal before release or exit.\n- Finalization still waits for any in-flight renewal and re-checks for lease loss before sending acceptance SQL.\n- Delays are bounded. Every finalization step is time-limited (1s lock timeout, 5s statement timeout, 10s transaction timeout, 5s pool-connect timeout), so a waiting heartbeat cannot be held indefinitely. Finalization longer than the lease remains the documented limit.\n\n**SQL in migration 0004 is unchanged and still correct.**\n- Every transition locks the shard row FOR NO KEY UPDATE. It then checks database time, owner, epoch and attempt identity.\n- A job gets at most three durable starts, abandoned starts included. Retries wait 1s and then 2s, and history is never rewritten.\n\n**Other runtime paths are unchanged.** Shutdown finalizes only a handler that succeeded. Reconciliation of lost replies keeps the original error, and the six-function permission check still runs.\n\n**Tests.** The new tests match the plan's acceptance criteria:\n- success and failure with finalization delayed across two renewal deadlines\n- shutdown and backend death while the heartbeat waits\n- a 500-job backlog at the 3:1 TTL ratio, checking that the epoch stays 1 while running and becomes 2 after release\n\nThe only remaining issue is a minor report wording/formatting problem.",
  "findings": [
    {
      "id": "S4R4-01",
      "severity": "low",
      "path": "docs/slice-4.md",
      "evidence": "Section G still says, about the earlier renewal repair, that it 'suppresses new renewals during finalization… see the unresolved finding below'. The next paragraph reports S4R3-01 as repaired, so 'unresolved' is out of date. Section F has the same kind of problem: the heartbeat RED/GREEN, runtime and full-suite rows come after a blank line, so they fall outside the original table. In GitHub-flavored markdown they then render as loose text containing pipe characters rather than table rows. Neither issue affects product behaviour.",
      "fix": "In Section G, describe the earlier repair as superseded by the S4R3-01 fix and remove 'unresolved'. In Section F, delete the blank line so the heartbeat rows stay inside the existing table."
    }
  ],
  "coverage": [
    "docs/slice-4-plan.md, including the authorized heartbeat repair extension and its acceptance criteria",
    "src/execution.ts line by line, focusing on:\n- heartbeat and finalization ordering\n- microtask ordering between `finalized()` and the next `startAttempt`\n- break, throw and finally paths\n- cleanup under shutdown, lease loss, SQL error and reconciliation failure\n- the drain, timeout and shutdown-success logic\n- release conditions",
    "src/leases.ts transition wrapper and its timeouts, typed APIs and inspectAttempt projection; src/db.ts transaction, rollback and discard handling, plus pool timeouts; src/config.ts worker bounds (renewMs*3 <= ttlMs)",
    "migrations/0004-execution.sql in full, compared with the renew_lease, release_lease, lock_owned_shard and start_attempt definitions in 0003 (lock, time, owner and epoch checks; retry, exhaustion and abandonment arithmetic)",
    "src/handlers.ts contract, src/cli.ts worker wiring and safe messages, infra/worker-role.sql grant delta",
    "tests/integration/execution.test.ts:\n- the new delayed-finalization tests (success, failure, shutdown, backend death)\n- the 500-job backlog test\n- the existing heartbeat-failure, lost-reply, contention, shutdown-drain and crash tests\n\ntests/helpers/execution-child.mjs, execution-cli.test.ts, execution-sql.test.ts and the leases.test.ts delta",
    "README.md, docs/slice-4.md, docs/review-log.md (round-3 finding and dispositions), docs/evidence/slice-4-commands.json notes and the RED/GREEN records (read for what they claim)"
  ],
  "limitations": [
    "Static review only: I ran no tests, SQL, containers or builds. The 171/171 full run, the 31/31 runtime run, the RED/GREEN pair and the typecheck/lint/build results are the host's records, not something I verified.",
    "The recorded RED run used earlier test titles ('renews immediately after … crosses heartbeat deadlines'). The final parameterized test that includes shutdown and backend death came afterwards, so the RED proof was not run against the exact final test code. The plan does not require it, but the 500-job backlog test was never shown to fail on the old scheduler.",
    "My conclusion that no starvation occurs depends on Node's microtask and timer ordering, which I reasoned through but did not observe at runtime.",
    "I did not read tests/helpers/commit-proxy.js, src/dispatcher.ts, src/migrate.ts or tests/integration/worker.test.ts in full; I looked at them only as callers or fixtures.",
    "As documented, a database operation or event-loop stall longer than the lease can still cause a legitimate loss of ownership. The fix guarantees only that a due renewal is never dropped."
  ]
}
```

Host disposition: S4R4-01 accepted and corrected as documentation-only closeout: describe the earlier renewal suppression as superseded and keep new command rows inside the Markdown table. S4R3-01 is reproduced, repaired and independently accepted at this snapshot. Three repair rounds/four inspection rounds used with explicit extensions; no further loop started. Only README/report/review-log closeout text changes after inspection, not executable code, tests, migrations, dependencies or raw proof. The documentation-only closeout itself was not re-inspected. No deployment, push, comparative benchmark or Slice5 implementation. Local main may fast-forward to this accepted work while preserving its pre-existing package/lock changes; those user edits are outside the tested committed dependency graph.

## Slice 5 independent Codex review at 53b34e5

Baseline: 32b2c05. Codex built in isolated SQL/runtime/host worktrees; reviewers made no edits or test runs. User authorization: "Run it urself then proceed", limited to Slice 5. Ponytail scope: reuse existing coordination and history, no dependency or extra service.

### Standards

Initial review found a material retry gap: installed pg-pool emits code-less `Connection terminated due to connection timeout`. The watchdog treated it as fatal. A real TCP handshake stall reproduced failure; the narrow fix recognizes the installed pg/pg-pool timeout messages, and the same proxy test reconnects to PostgreSQL and observes a successful scan. Final static review at 53b34e5 found no hard documented violation or judgment smell requiring change. It covered runtime/config/CLI, expiry SQL and grants, race/process/cancellation/lost-reply tests. No abstraction or dependency was requested.

The proposed blanket PgQue SELECT prohibition was withdrawn after inspecting pinned upstream PUBLIC ACLs. Those grants include live source-event and retry payloads; the plan and README now disclose them. No global ACL change was made.

### Spec

Initial review found missing executable assertions for page-level pending/exhausted/retry reporting. The added real-PostgreSQL case creates an exhausted head and a due retry, checks bounded counts/age, and proves observation creates no attempt or terminal. The final Spec follow-up found that gap closed, with no residual implementation mismatch or scope creep. Both reviews agree that expiry preserves retry/head/budget state and leaves terminalization with the existing worker transition.

The reviewer also caught an incorrect test barrier: `acquire_lease` uses SKIP LOCKED, so waiting for it to block cannot establish standby readiness. That wait was removed. A short shard lock still freezes the final committed expiry while the actual worker process is terminated. The first test run failed and leaked fixture clients after the incorrect wait exceeded the idle-transaction timeout; its failure evidence is retained. The corrected runtime run passed all 14 cases.

Standards: one material runtime finding repaired, no residual findings. Spec: one reporting-coverage gap and one test-barrier defect repaired, no residual findings. Neither static review establishes measured performance or replaces host execution. Fresh Claude inspection and final full-suite evidence are still required at this entry.


## Slice 5 fresh Claude inspection 1

Snapshot 62cfbf6, baseline32b2c05. Verdict APPROVED; observed models ['claude-opus-5-5']; elapsed 250.51 seconds; CLI 2.1.302 (Claude Code). Artifact: C:/Users/Khang/tmp/pghelm-slice5-inspect-1/claudex-plrzh6hp/result.json. Static Read/Glob/Grep only; host ran proof.

```json
{
  "verdict": "APPROVED",
  "summary": "I found no high or medium defects at this snapshot. pghelm.expire_shard handles one shard per transaction. It locks the row with FOR NO KEY UPDATE SKIP LOCKED, checks expiry against clock_timestamp() after taking the lock, and writes the abandonment, the revocation (epoch+1, owner/expiry/active attempt cleared) and the expired event together. It leaves current_job_id, attempt_count, next_attempt_at and progress_seq unchanged. This matches the existing acquire_lease takeover semantics in 0004. start_attempt's exhaustion branch (attempt_count>=3, last outcome 'abandoned') still terminalizes heads the watchdog revoked, so the worker remains the only party that terminalizes a job. FOR NO KEY UPDATE does not conflict with the dispatcher's FK KEY SHARE locks. Stale writers are still fenced through lock_owned_shard and the epoch/owner checks in complete_attempt and fail_attempt. The runtime cursor, cancellation between shards, logging of failed pages as unknown_or_partial, reporting success only after COMMIT, and the startup privilege guard (built on requireWorkerPrivileges plus extra column, function and relation checks) all match the plan contract. The README and report disclose the PgQue PUBLIC-read exception. I found four low-severity issues, listed below. They are robustness, evidence and documentation gaps, not correctness or security defects. I did not run any tests; the pass counts in this snapshot are the host's recorded evidence, not something I verified.",
  "findings": [
    {
      "id": "S5C1-01",
      "severity": "low",
      "path": "tests/integration/watchdog.test.ts",
      "evidence": "Acceptance criterion 9 asks for saved database timestamps for expiry, watchdog action, replacement acquisition and accepted completion. In the killed-worker trials the standby execution worker polls acquire_lease every 20 ms (tests/helpers/execution-child.mjs:12, pollMs 20). The two watchdogs poll every 25 ms, and each also pays per-shard transaction overhead across a 32-shard page, so a direct takeover almost always wins. All three recorded samples in docs/evidence/slice-5-recovery-samples.json have winner=taken_over with watchdog_at and watchdog_ms null. As a result, the path where the watchdog expires the lease, a real standby worker process then acquires at epoch N+2 and completes the job never ran with actual processes, and no watchdog-action timestamp has been recorded. The SQL tests (watchdog first=true; the retry-deadline test; the three-abandoned-starts test) cover the transition semantics, and the report honestly says these numbers are not watchdog-action latency. The gap is evidence completeness, not correctness.",
      "fix": "Add one killed-worker variant where watchdog recovery wins deterministically. For example, start the standby worker only after an 'expired' coordination_event exists for the shard, or give it a much longer poll interval. Record watchdog_at, the replacement acquisition (kind='acquired', epoch N+2) and the accepted completion in the samples file. Otherwise, state explicitly in the report that criterion 9's watchdog-action timestamp was not sampled."
    },
    {
      "id": "S5C1-02",
      "severity": "low",
      "path": "src/watchdog.ts",
      "evidence": "bounded() sets idle_in_transaction_session_timeout to 5s (line 21). If the Node process stalls for more than 5s mid-transaction (GC pause, host suspend, an overloaded CI runner), the server ends the session with FATAL 25P03. transaction() records that first error, so runWatchdog sees code '25P03'. That code is not in the transient list (lines 137-141), so the watchdog process exits even though this is the same kind of self-imposed bounded timeout as the listed 25P04. The same happens with 53300 (too_many_connections) when the database is at its connection limit: the watchdog exits instead of retrying. Recovery then depends on an external restart. The behaviour follows the plan's literal transient list, so this is a robustness gap in the plan rather than a deviation from it.",
      "fix": "Treat 25P03 (and optionally 57P05 and class-53 resource errors such as 53300) as transient availability or bounded-timeout faults, retried after the configured pause. Add the codes to the plan's list, or record in the report that these conditions stop the process."
    },
    {
      "id": "S5C1-03",
      "severity": "low",
      "path": "docs/slice-5.md",
      "evidence": "Section F cites the SQL-lane RED/GREEN runs (expiry RED 42883, role RED/GREEN, 24/24 at commit 062854a) with raw output at C:/Users/Khang/tmp/pghelm-slice5-sql-*.json. Those files are outside the repository and are not in docs/evidence, so a reviewer cannot inspect them. The 24 SQL cases are covered by the committed slice-5-full.json, but the specific RED claims and the 062854a lane snapshot cannot be verified from the repository.",
      "fix": "Copy the SQL-lane command and report JSON files into docs/evidence/ (as slice-5-sql-*.json) and update the links. Otherwise, mark these RED/GREEN rows as unretained local evidence."
    },
    {
      "id": "S5C1-04",
      "severity": "low",
      "path": "docs/slice-5.md",
      "evidence": "Section D says that locking current or unowned shards dirties tuple headers and generates WAL. It leaves out a separate cost: a FOR NO KEY UPDATE row lock assigns a transaction ID even when no row changes. Each watchdog therefore uses one XID per shard inspected per pass (about 128 XIDs/s per watchdog with the 32/250 ms defaults on a large shard set). Workers' FK KEY SHARE locks on the same rows can also create MultiXacts. This adds to freeze and anti-wraparound vacuum pressure in proportion to how many watchdogs run, independent of workload.",
      "fix": "Add XID and MultiXact consumption to the storage and maintenance cost notes in section D, and list it among the items the later benchmark should measure. No code change is needed within this slice's scope."
    }
  ],
  "coverage": [
    "docs/slice-5-plan.md (full, including implementation contracts, ACL exception, transient-error list, acceptance criteria 1-9)",
    "migrations/0005-watchdog.sql: lock protocol, fresh clock, status results, atomic outcome/shard/event writes, overflow and duplicate behaviour, PUBLIC revoke, search_path",
    "migrations/0003-leases.sql and 0004-execution.sql: compared with acquire_lease takeover, lock_owned_shard, renew/release/start/complete/fail_attempt fencing, and the start_attempt exhaustion branch that relies on an 'abandoned' last outcome",
    "infra/watchdog-role.sql compared with infra/worker-role.sql",
    "src/watchdog.ts: bounded helper, expireShard, watchdogPass cursor/abort/observation query, requireWatchdogPrivileges (unsafe/allowed predicates), runWatchdog retry classification and drain",
    "src/leases.ts requireWorkerPrivileges and transition helper; src/db.ts transaction/boundTransactionTime/createPool",
    "src/execution.ts and src/worker.ts: worker behaviour on revocation, re-acquisition and lease loss",
    "src/cli.ts watchdog branch, signal handling and safe-message boundary; src/config.ts readWatchdogConfig",
    "tests/integration/watchdog-sql.test.ts, watchdog.test.ts, watchdog-connection.test.ts, tests/unit/watchdog-config.test.ts, tests/helpers/watchdog-child.mjs and execution-child.mjs",
    "Index check: job_shard_order (shard_id, ingest_seq) backs the head/lag lookup",
    "README.md, .env.example, AGENTS.md, docs/slice-5.md, docs/review-log.md additions",
    "docs/evidence/slice-5-*.json: commands, full report (221/221), runtime-fixed, connection RED/GREEN, recovery samples"
  ],
  "limitations": [
    "No tests, typecheck, lint or build were executed; pass counts come from the host's committed evidence and are not independently confirmed.",
    "Did not inspect migrations 0001/0002 or pinned PgQue SQL in full. The claims that no pghelm or pgque function is PUBLIC-executable, and the PUBLIC-read ACL exception, rest on the committed tests and the plan text.",
    "Did not read existing test files unchanged by this diff (e.g. leases.test.ts, migrations.test.ts) beyond noting they passed in the recorded full run.",
    "SQL-lane RED/GREEN artifacts under C:/Users/Khang/tmp are outside the repository and were not inspectable.",
    "Lane commit 062854a and earlier lane worktrees were not inspected; the review covers only the branch snapshot provided."
  ]
}
```

Host dispositions: S5C1-01 accepted: add a deterministic watchdog-first real-process variant, record the expired event and N+2 replacement epoch, and rerun the affected file. S5C1-02 documented: 25P03, 57P05 and class-53 errors stop the process under the approved narrow retry policy; external supervision is required for these errors. No retry-policy expansion in this slice. S5C1-03 accepted: aggregate original SQL-lane command and test JSON into repository evidence. S5C1-04 accepted: document XID and possible MultiXact consumption without claiming a measured rate. The test/evidence extension requires fresh inspection; the first approval does not cover it.


## Slice 5 final fresh Claude inspection 2

Snapshot898d1b4, baseline32b2c05. APPROVED, observed models ['claude-opus-5-5'], 123.6 seconds, CLI 2.1.302 (Claude Code). Artifact: C:/Users/Khang/tmp/pghelm-slice5-inspect-2/claudex-rtcakruq/result.json. Read/Glob/Grep only; host executed proof.

```json
{
  "verdict": "APPROVED",
  "summary": "No high or medium defects at this snapshot. The new killed-worker case with watchdogFirst=true (tests/integration/watchdog.test.ts:272-324) closes S5C1-01, and it is deterministic. No standby worker exists until a durable 'expired' coordination_event is present, so only the watchdog can win. The test then requires winner='acquired' at epoch '3' (N+2), a non-null watchdog_at, watchdog_ms <= reassignment_ms, exactly one abandoned and one successful attempt, one row in the effect sink, and rejection of the epoch-1 completion. The recorded samples show three takeovers by an already-running standby and one revocation by the watchdog, and the report explains that the fourth sample includes deliberate process startup. S5C1-02 is now documented in section G (25P03, 57P05 and class-53 errors stop the process and need external supervision). S5C1-03 is resolved: the SQL-lane RED/GREEN stdout, stderr and reports are in docs/evidence/slice-5-sql-lane.json and linked from the report. S5C1-04 is resolved: XID and MultiXact consumption is documented in section D with no rate claimed. I re-traced expire_shard against acquire_lease, start_attempt's exhaustion branch and complete_attempt's fencing in 0004. Recovery preserves the head, attempt count and next_attempt_at. Terminalization still requires the last attempt's outcome to be 'abandoned', and the watchdog writes exactly that kind with reason LEASE_EXPIRED, which 0004 allows. I found three low issues: (1) a persistent transient failure in the post-page observation query can stop the cursor advancing; (2) README.md still describes the current candidate as passing 221 tests even though it now contains 222 and the full suite was not rerun; (3) a commands.json note still says three recovery samples. I did not run any tests, and I could not confirm by diff that the product code is byte-identical to 62cfbf6.",
  "findings": [
    {
      "id": "S5C2-01",
      "severity": "low",
      "path": "src/watchdog.ts",
      "evidence": "watchdogPass runs the expiry loop first, then the observation query (lines 62-82) inside the same call. runWatchdog only moves the cursor after watchdogPass returns (`cursor = page.nextCursor`). If the observation query keeps failing with a transient code, every pass rescans the same page. Examples: 57014 from the 5s statement_timeout on a bloated job index, or 55P03 while an ACCESS EXCLUSIVE lock is held on pghelm.job (expire_shard never reads job, so it keeps succeeding). With shardCount > pageSize (default 32), shards in later pages are never offered to expire_shard while the condition lasts, even though the expiry work itself succeeds. This is starvation from a non-essential reporting step, against criterion 3's 'bounded pages advance and wrap'. It matches the plan's literal 'rescan from the prior cursor' rule and fixes itself when the condition clears, so it is not a safety defect.",
      "fix": "Separate cursor progress from observation. Return or record nextCursor once the expiry loop finishes, and treat an observation-query failure as a reporting failure (log it, leave the indicators null) instead of failing the page. Alternatively, in runWatchdog, advance the cursor to the last committed shard on a transient failure that happens after the loop. If the behaviour stays, record this starvation mode in the report's limits."
    },
    {
      "id": "S5C2-02",
      "severity": "low",
      "path": "README.md",
      "evidence": "README.md:5 says 'The integrated candidate passed all 221 tests across 19 files'. The inspected candidate now contains a 222nd test: the fourth it.each row in tests/integration/watchdog.test.ts:275. The 221/221 run (docs/evidence/slice-5-full.json) predates that addition, and only the affected file was rerun (15/15, slice-5-watchdog-first.json). docs/slice-5.md discloses this correctly ('this is not a claimed full222-case run'), but the README states it as a property of the current candidate.",
      "fix": "In the closeout status line, say that the full 221/221 run is at the prior product/test snapshot, and that the later test-only watchdog-first case passed in a 15/15 rerun of the affected file. Otherwise, run the full suite on the final snapshot and cite that run."
    },
    {
      "id": "S5C2-03",
      "severity": "low",
      "path": "docs/evidence/slice-5-commands.json",
      "evidence": "The notes array still says 'Recovery timing records are three local fault-injection samples'. docs/evidence/slice-5-recovery-samples.json and docs/slice-5.md section F now hold four samples, including the watchdog-first sample. The last note in the same file mentions the added case, so the evidence index contradicts itself. Separately, the recorded timestamps show the corrected runtime run (start 15:06:33) began while the failed run (start 15:03:00, duration 232.95s) was still in its 180s afterAll hook. Both ran in the same worktree and wrote dist/ and test-results/. This is probably harmless (each uses its own container), but it is not disclosed.",
      "fix": "Change the stale note to 'four samples (three standby-takeover, one watchdog-first)'. Optionally add a note that the failed and corrected runtime runs overlapped in the same worktree."
    }
  ],
  "coverage": [
    "docs/slice-5-plan.md in full, including the implementation contracts, ACL exception, transient-error list and acceptance criteria 1-9",
    "Delta since 62cfbf6: tests/integration/watchdog.test.ts watchdog-first it.each case (lines 271-325), including the frozen-expiry lock, delayed standby start, epoch-3 assertion and timing query joins",
    "docs/evidence/slice-5-recovery-samples.json (four samples checked against the report table), slice-5-watchdog-first.json (15/15), slice-5-sql-lane.json (RED/GREEN/24 faults), slice-5-commands.json notes and timestamps, slice-5-full.json totals",
    "docs/slice-5.md sections A-K, focusing on the D XID/MultiXact text, the F test table and samples, the G retry-policy limits and the J status; docs/review-log.md S5C1 dispositions; README.md status and operation text",
    "migrations/0005-watchdog.sql compared with migrations/0004-execution.sql acquire_lease, start_attempt (exhaustion branch lines 99-112, waiting branch), complete_attempt fencing and the attempt_outcome CHECK for abandoned/LEASE_EXPIRED",
    "src/watchdog.ts (bounded helper, watchdogPass cursor and observation, requireWatchdogPrivileges, runWatchdog retry classification), src/leases.ts requireWorkerPrivileges and the transition helper, src/config.ts, src/cli.ts watchdog branch",
    "infra/watchdog-role.sql; tests/helpers/watchdog-child.mjs and execution-child.mjs (standby poll and crash windows); tests/integration/watchdog-sql.test.ts and watchdog-connection.test.ts; tests/unit/watchdog-config.test.ts"
  ],
  "limitations": [
    "I did not run tests, typecheck, lint or build. All pass counts and timings come from the host's committed evidence, and I have not confirmed them.",
    "I had no git or diff tool, so I could not independently confirm that src/, migrations/, infra/ and config are byte-identical to the approved 62cfbf6 snapshot. That rests on the host's statement and the manifest SHA list.",
    "I did not re-read migrations 0001-0003, src/db.ts transaction internals or the pinned PgQue SQL in this pass. I relied on the prior inspection and the committed tests for those.",
    "Whether the watchdog-first sample is deterministic follows from the test structure. Its 251 ms watchdog latency is one local sample and says nothing about distribution.",
    "I could not check that the evidence JSON reports correspond byte-for-byte to the test sources at the time they ran."
  ]
}
```

Host dispositions: S5C2-01 retained as an explicit operating limit under the approved prior-cursor retry rule; repeated observation failures can starve later pages until resolved. Document it in README/report and propose separating optional reporting from recovery progress in Slice6. S5C2-02 corrected README to distinguish the full221 run from the final15-case affected rerun. S5C2-03 corrected the sample-count annotation and disclosed overlapping failed/corrected initial runs; raw command/test outputs unchanged. One test/evidence extension and two fresh inspections used within the three-repair/four-inspection budget. Final closeout changes only documentation/status/evidence annotations, not executable code, tests, migrations, roles, dependencies or raw test results; those closeout edits were not re-inspected. Local main may fast-forward while preserving its pre-existing package/lock edits. No Slice6 implementation, deployment, push or comparative benchmark.


## Slice 6 independent Codex review

Baseline `8a45a9a`, initial inspected candidate `4042650`, fixed comparison `git diff 8a45a9a...HEAD`. Read-only isolated Standards and Spec agents inspected the same candidate independently. Standards sources: AGENTS.md, Slice0 invariants, Ponytail; spec source: docs/slice-6-plan.md. The missing optional issue-tracker setup was already disclosed; the explicit approved plan supplies the spec.

### Standards

No hard documented-standard or engine-safety regression found. Atomic dispatch, fenced completion, bounded shared pools, finite labels, restricted monitor access and exporter failure isolation remain consistent with project rules. One low judgment finding: the exporter-outage test consumed a job produced by the preceding test, and database-metrics tests initialized the shared monitor in the first test instead of beforeAll. A filtered run would not exercise the intended behavior. No unnecessary abstraction warranted another smell finding.

Host disposition: accepted. Reproduced both filtered failures, moved shared setup to beforeAll, made producer/outage fixtures own and clean up their jobs, and removed a pending-count assumption inherited from another test. RED/GREEN outputs are in slice-6-lanes.json.

### Spec

One medium missing-proof finding: the initial group scenario held only four jobs for100ms and the sibling-failure case failed before handlers ran. Slice6 plan requires sustained backlog, per-shard/global bounds, pool/waiter/memory observations and active sibling cancellation. No scope creep or concrete product defect was found in telemetry, monitor permissions/cache, watchdog progress, tracing or grouped workers.

Host disposition: accepted. Expanded to40jobs with a1200ms initial barrier spanning renewals, per-shard/global tracking and5ms pool/waiter/RSS samples; added a failure after both handlers started. The uncooperative handler triggers HANDLER_DID_NOT_STOP, its cooperative sibling observes cancellation, and neither job receives an accepted completion. This demonstrates a bounded fixture, not universal capacity or forcible JavaScript cancellation.

### Fresh focused re-review

Both independent reviewers inspected the test-only delta at `76bc570` and closed their findings. Standards: no new hard violations or warranted judgment findings. Spec: the medium gap is closed by inspection, no remaining findings. Neither reviewer ran tests; host evidence is full267/267 at4042650, then final17/17 at76bc570 with typecheck/lint passing. No product code changed between these snapshots. A fresh Claude inspection remains required before closeout.

Summary: initial Standards1low, Spec1medium; after repair/re-review Standards0, Spec0. Findings remain separated by axis.

## Slice 6 - final independent Claude inspection

- Baseline: 8a45a9abb7d91c6dfda2c75e0fe187b95aa59d0a; reviewed snapshot: 42beea9; manifest SHA256: 7838a105c8ad9c4d460395002b14dca38ec63e4e37a036ce8facfd1b31ea8494.
- Claudex Codex-build / Claude inspector; CLI 2.1.302; observed model claude-opus-5-5; process exit 0; verdict APPROVED. No permission denials. Raw provider diagnostics remain outside the repository.
- Coverage: dispatcher atomicity/deduplication, worker lease/attempt/finalization/cancellation paths, watchdog cursor recovery, collector snapshots/permissions/cost, cached monitor, HTTP/export lifecycle, CLI/config, Compose/dashboard/smoke, tests and evidence timeline. Reviewer performed static inspection, not execution; unchanged earlier migrations and third-party library internals were not fully reaudited.
- S6C1-01 (low): traceparent changes cause benign retry quarantine. Disposition: preserve existing exact-envelope contract in this slice; document replay-original-envelope requirement in README and metrics contract. No job loss or duplicate logical ingestion found. Future semantic change requires a focused regression.
- S6C1-02 (low): histogram relation rescans per bucket. Disposition: documented finite-history ceiling with timeouts; measure collector overhead and evaluate single-pass aggregation in Slice 7. Static scan count is not a measured runtime factor or safe-capacity estimate.
- S6C1-03 (low): no worker-to-pool ratio validation. Disposition: document tested two-shard/two-connection configuration and renewal starvation risk. General safe ratio remains unverified; evaluate under Slice 7 saturation tests. Do not assert a one-connection-per-shard rule guarantees safety.
- No blocking findings. Codex Standards/Spec findings had separately closed at76bc570. Product source remains unchanged since4042650; final test-only extensions passed17/17 after full267/267. Following this approval, only documentation closeout and integration evidence change; those edits are not represented as Claude-reviewed code.
