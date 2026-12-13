# Ledger: focused test runs, AGENTS.md and plan ledger

- Plan: `docs/superpowers/plans/2026-12-13-focused-tests.md`
- Spec: `docs/superpowers/specs/2026-12-13-focused-tests-agents-ledger-design.md`
- Branch: `feat/focused-tests-ledger`, base `70df5ed` (main); plan approved at `c5b1a7d`
- Raw prompts, reports and review output: `.superpowers/sdd/2026-12-13-focused-tests/` (git-ignored)

## Tasks

| Task | Tier | Implementer | Fix rounds | Findings per round | Verified SHA | Verify command · tests |
|---|---|---|---|---|---|---|
| Plan | — | Opus (main session) | 3 review rounds | R1 2C 5I 4M · R2 2C 3I 6M · R3 1H 3M 1L | `c5b1a7d` | — |
| 1 wrapper | medium | Codex gpt-6.3-astra high | | | | |
| 2 AGENTS.md | medium | Opus (main session) | | | | |
| Final | — | — | | | | |

## Rulings

- `test:emu` takes existing `*.test.js` paths only — Node 26 ignores flags after a file, passes unmatched globs, ignores a missing file next to an existing one — cost if wrong: no name filter for emulator tests (run a file instead).
- Interrupts are relayed to firebase's own process group as one SIGINT, no kills, exit 128 + first signal — SIGINT is the shutdown path firebase and Playwright handle, and both stop their detached children — cost if wrong: a leftover emulator, which the post-run port wait reports.
- Firebase's exit 0 counts only with an inner result file saying 0 — firebase's shutdown race can mask a failing script — cost if wrong: a spurious exit 1 when the file write fails.
- Playwright zero-test flags (`--pass-with-no-tests`, `--only-changed`, `--shard`, `--test-list`, `--test-list-invert`) stay caller opt-ins, documented as triage — the wrapper adds none — cost if wrong: a caller's green run with zero tests.
- Plan review stopped after round 3 (two-round rule); round 3's five findings applied without a fourth round — cost if wrong: a gap found in the Task 1 review or the controller checks.
- Pre-flight: firebase is spawned with `stdio: ['ignore', 'inherit', 'inherit']`, not `'inherit'` — a detached group that reads the terminal gets SIGTTIN and stops; Java inherits firebase's stdin — cost if wrong: none known; firebase runs non-interactive.
- Pre-flight: Tasks 1 and 2 run in parallel (Task 1 in `.worktrees/focused-t1`, Task 2 on the branch) — no shared files; Task 2's command check waits for Task 1's merge — cost if wrong: an AGENTS.md wording fix after the merge.

## Deferred

