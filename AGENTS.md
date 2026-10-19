# Scope and approval

Current authorization: Slice 5 watchdog and automated recovery, explicitly approved by "Run it urself then proceed" after the Slice 4 closeout and linked Slice 5 proposal. Apply docs/slice-0.md and docs/slice-5-plan.md. Rerun the prior smoke/regression proof, then implement the approved recovery scope. Complete automated verification and independent review, then stop before Slice 6. No retention deletion, telemetry stack, external paid services or comparative benchmark in this slice.

Read `docs/slice-0.md`, including its final review clarifications, and `docs/review-log.md` before project work. Keep all ten invariants and the slice acceptance criteria visible in reviews. Never connect to PlayerOne databases or services; use synthetic local workloads.

# Build and review hooks

At every build entry, repair iteration, and pre-commit review, apply `ponytail:ponytail`: trace the affected flow, reuse existing code or platform features, then make the smallest complete change. Leave a runnable check for nontrivial logic. No implementation hooks or CI exist in Slice 0; this is the mandatory workflow contract for future hooks.

Apply `mattpocock-skills:implement` for authorized slices. Use explicit SQL, parameterized queries, short transactions, and real PostgreSQL concurrency tests. Report commands, observed outputs and exit codes; never label source inspection as a runtime test.

Claudex roles: Codex coordinates/builds; Claude independently reviews in a separate worktree. Keep diagnostics outside the repository. Repair warranted findings, rerun checks, and obtain fresh inspection of changed material. Commit authorized work. Stop after each slice with the A-K review report and await the user's approval.

Keep shell launches hidden. On Windows use an existing persistent PTY, or `exec_command` with `tty: true` and `login: false`; background processes need `CREATE_NO_WINDOW` or `Start-Process -WindowStyle Hidden`.
