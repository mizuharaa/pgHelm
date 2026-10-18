# Slice 2 manual smoke test

Use only the synthetic local Compose database. This walkthrough is separate from the automated fault suite. Run from one PowerShell window; keep its environment variables for every step. It does not execute jobs (workers start in later slices).

## 1. Start the database and build

```powershell
cd C:\Users\Khang\pgHelm
pnpm install --frozen-lockfile
if (!(Test-Path .env)) { Copy-Item .env.example .env }
pnpm build
docker compose -f infra/compose.yaml -p pghelm up -d --wait
```

The copy command preserves an existing `.env`. Check it for an older `MAX_BATCH_EVENTS=1000`: select 500 when provisioning a new source, but retain 1000 when resuming a source already bound to 1000. Step 2 explicitly sets the process environment to 500 for its new source, overriding the file. The database should report healthy. Never run `down -v` for this walkthrough.

## 2. Select a new, isolated queue and source generation

```powershell
$env:SOURCE_GENERATION = [guid]::NewGuid().ToString()
$env:DISPATCH_QUEUE = 'pghelm_s2_' + (Get-Date -Format yyyyMMddHHmmss)
$env:DISPATCH_CONSUMER = 'pghelm_dispatch'
$env:SHARD_COUNT = '16'
$env:MAX_BATCH_EVENTS = '500'
node --env-file-if-exists=.env dist/cli.js dispatch-init
```

Expect a provisioning-success log. This creates the subscription before publishing anything. Save these values if you close the window; generating a different UUID does not adopt the old queue. Repeating dispatch-init with the same values is safe.

The500 limit applies to this new source. If resuming a source previously provisioned at1000, keep `MAX_BATCH_EVENTS=1000`; the stored initial limit is immutable. The new default does not rewrite existing sources or shrink already-created PgQue windows.

## 3. Publish exactly three jobs

```powershell
node --env-file-if-exists=.env dist/cli.js publish-demo 3
```

Expect three job UUIDs and three source-event IDs in the JSON log. Keep that output for comparison. Publishing again creates three additional jobs; do not repeat this step to test dispatcher restart.

## 4. Create a batch after the producer has committed

```powershell
node --env-file-if-exists=.env dist/cli.js dispatch-tick
```

Expect a tick-success log. The producer and ticker use separate committed transactions. If another coordinated ticker is active, the command may report a busy scheduler; rerun once it is free.

## 5. Dispatch one complete batch

```powershell
node --env-file-if-exists=.env dist/cli.js dispatch-once
```

Expect `status: committed`, `received: 3`, `accepted: 3`, and zero duplicates/quarantines. If a background ticker inserted empty windows, `idle` can mean an empty window was committed: repeat dispatch-once until the three jobs are staged. Stop and investigate an error; never manually acknowledge the batch.

## 6. Inspect committed records from a separate connection

```powershell
docker compose -f infra/compose.yaml -p pghelm exec -T postgres psql -U pghelm -d pghelm -c "SELECT r.msg_id, r.disposition, r.job_id, j.shard_id, j.envelope->'payload' AS payload FROM pghelm.ingress_event r LEFT JOIN pghelm.job j USING(job_id) WHERE r.source_generation = '$env:SOURCE_GENERATION' ORDER BY r.msg_id;"
docker compose -f infra/compose.yaml -p pghelm exec -T postgres psql -U pghelm -d pghelm -c "SELECT last_tick,current_batch,next_tick FROM pgque.get_consumer_info('$env:DISPATCH_QUEUE','$env:DISPATCH_CONSUMER');"
```

Expect exactly the three published source IDs and job UUIDs, each accepted with a payload and shard. `current_batch` and `next_tick` should be NULL. These are durable inbox records, not completed jobs.

## 7. Restart dispatch and prove it did not duplicate anything

```powershell
node --env-file-if-exists=.env dist/cli.js dispatch-once
docker compose -f infra/compose.yaml -p pghelm exec -T postgres psql -U pghelm -d pghelm -c "SELECT count(*) AS receipts, count(DISTINCT job_id) AS jobs FROM pghelm.ingress_event WHERE source_generation = '$env:SOURCE_GENERATION';"
```

Expect idle and counts `3 | 3`.

## 8. Verify quarantine without losing the valid batch

```powershell
docker compose -f infra/compose.yaml -p pghelm exec -T postgres psql -U pghelm -d pghelm -c "SELECT pgque.insert_event('$env:DISPATCH_QUEUE','pghelm.job','{broken json');"
node --env-file-if-exists=.env dist/cli.js dispatch-tick
node --env-file-if-exists=.env dist/cli.js dispatch-once
docker compose -f infra/compose.yaml -p pghelm exec -T postgres psql -U pghelm -d pghelm -c "SELECT msg_id,disposition,reason,raw_payload FROM pghelm.ingress_event WHERE source_generation = '$env:SOURCE_GENERATION' AND disposition='quarantined';"
```

Expect one quarantined receipt containing the exact invalid source text and a bounded reason; no new runnable job. Logs should not contain that raw text.

## 9. Run the automated failure suite

```powershell
pnpm exec vitest run tests/integration/dispatcher.test.ts tests/integration/dispatcher-chaos.test.ts tests/integration/dispatcher-bounds.test.ts tests/integration/dispatcher-timeout.test.ts --reporter=verbose
```

These tests create their own disposable PostgreSQL container and inject faults deterministically. They must pass without altering the named development volume. See docs/slice-2.md for actual executed evidence and limitations; this walkthrough alone is not a concurrency or benchmark result.

## 10. Optional continuous dispatcher and ticker

After the finite steps succeed, keep the same environment values. Run `node --env-file-if-exists=.env dist/cli.js dispatch` in this window. Open another PowerShell window, change to this repository, restore the same SOURCE_GENERATION/DISPATCH_QUEUE/DISPATCH_CONSUMER values from step 2, then run `pnpm ticker`. Ctrl+C stops each role after its current operation. Do not generate a different source UUID when restarting. A ticker is required for newly committed events to become batch-visible.
