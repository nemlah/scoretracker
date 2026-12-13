# Ledger: focused test runs, AGENTS.md and plan ledger

- Plan: `docs/superpowers/plans/2026-12-13-focused-tests.md`
- Spec: `docs/superpowers/specs/2026-12-13-focused-tests-agents-ledger-design.md`
- Branch: `feat/focused-tests-ledger`, base `70df5ed` (main); plan approved at `c5b1a7d`
- Raw prompts, reports and review output: `.superpowers/sdd/2026-12-13-focused-tests/` (git-ignored)

## Tasks

| Task | Tier | Implementer | Fix rounds | Findings per round | Verified SHA | Verify command · tests |
|---|---|---|---|---|---|---|
| Plan | — | Opus (main session) | 3 review rounds | R1 2C 5I 4M · R2 2C 3I 6M · R3 1H 3M 1L | `c5b1a7d` | — |
| 1 wrapper | medium | Codex gpt-6.3-astra high (all 3 fix rounds); reviews Sonnet high | 3 | R0 0C 2I 4M · R1 0 · live 1I · R2 4M · R3 2M | `33c490c` (merged `397f405`) | `npm test` 485/485; plan Step 8 live checks, Ctrl-C race 5/5 clean |
| 2 AGENTS.md | medium | Opus (main session); reviews Codex gpt-6.3-astra high | 2 | R0 0C 3I 5M · R1 1I · R2 0 | `238265b` | every AGENTS.md/README command as written: rules 11/11; viewer webkit `--grep "live game"` 3/3; viewer webkit 41/41 |
| Final | — | — | | | `397f405` | `test:emu` 61/61 (main 61/61); `test:e2e` 1194 passed, 16 skipped, 0 failed, 3 workers; `--list` 1210 in 31 files (main 1210 in 31) |
| Final review | — | Opus high review; fix wave Codex gpt-6.3-astra high, re-review Sonnet high | 1 | R0 0C 0I 4M · R1 0 | `d53416e` (head `e38460b`) | `npm test` 486/486; live Ctrl-C re-check: startup race 2/2 and after Running exit 130 clean; `test:emu` 61/61; `test:e2e` 1194 passed, 16 skipped, 0 failed, 3 workers |

## Rulings

- `test:emu` takes existing `*.test.js` paths only — Node 26 ignores flags after a file, passes unmatched globs, ignores a missing file next to an existing one — cost if wrong: no name filter for emulator tests (run a file instead).
- Interrupts are relayed to firebase's own process group as one SIGINT, no kills, exit 128 + first signal — SIGINT is the shutdown path firebase and Playwright handle, and both stop their detached children — cost if wrong: a leftover emulator, which the post-run port wait reports.
- Firebase's exit 0 counts only with an inner result file saying 0 — firebase's shutdown race can mask a failing script — cost if wrong: a spurious exit 1 when the file write fails.
- Playwright zero-test flags (`--pass-with-no-tests`, `--only-changed`, `--shard`, `--test-list`, `--test-list-invert`) stay caller opt-ins, documented as triage — the wrapper adds none — cost if wrong: a caller's green run with zero tests.
- Plan review stopped after round 3 (two-round rule); round 3's five findings applied without a fourth round — cost if wrong: a gap found in the Task 1 review or the controller checks.
- Pre-flight: firebase is spawned with `stdio: ['ignore', 'inherit', 'inherit']`, not `'inherit'` — firebase and Java need no input. The SIGTTIN reason given at pre-flight was wrong: `detached: true` calls `setsid()`, so the group has no controlling terminal (final review) — cost if wrong: Playwright's interactive modes (`--ui`, `--debug`) get no terminal under the wrapper; AGENTS.md sends them to a direct `emulators:exec` command.
- Pre-flight: Tasks 1 and 2 run in parallel (Task 1 in `.worktrees/focused-t1`, Task 2 on the branch) — no shared files; Task 2's command check waits for Task 1's merge — cost if wrong: an AGENTS.md wording fix after the merge.
- Task 1: entry guard compares realpaths, not the plan's literal paths — a symlinked checkout made the script exit 0 silently (R0 I) — cost if wrong: none known.
- Task 1: the port check probes 127.0.0.1, then the wildcard — on macOS a loopback bind succeeds next to a wildcard listener (CVAT traefik held 8080) and firebase then failed without naming it (R0 I, controller) — cost if wrong: a listener on `::1` only still passes (deferred).
- Task 1: a Ctrl-C during emulator startup left the runner running after the wrapper exited (live, Step 8.7): firebase launches the exec script after its shutdown begins. Fixed by an interrupt marker the inner step checks before spawning, a ≤10 s wait for firebase's process group with one more SIGINT relay after firebase exits, and the temp dir removed after that wait — cost if wrong: up to 10 s more wait and one warning line.
- Task 1: accepted the microsecond windows between the inner step's check and its spawn (R2 M, R3 M) — the post-exit relay covers both — cost if wrong: a runner against stopped emulators until firebase exits.
- Task 2: the flake waiver names only the listed lines and titles; "Two open devices…" and the network-loss console gate are not waived (owner's call) — cost if wrong: a known flake blocks a merge until the owner waives it.
- Task 2 Step 4: `npm install`, `npx playwright install chromium webkit` and `npm run dev` not re-run — setup commands this plan does not change — cost if wrong: a README setup step that drifted unnoticed.
- Final review (Opus high, 0C 0I 4M): one fix wave by Codex for all four, code and verbatim AGENTS.md text in one commit, one Sonnet high re-review — all four were small and in Task 1's code or its docs — cost if wrong: one more wave.

## Notes

- Port 8080 was held by CVAT's traefik container (OrbStack); the owner approved stopping it for the emulator and e2e runs and restarting it after.

## Deferred

All Task 1 (`scripts/with-emulators.mjs`). The final review (Opus high) triaged all six as fine to leave:

- A firebase spawn failure gives a raw unhandled rejection; an undefined child pid throws a TypeError in the signal handler.
- `holderOf` runs `lsof` for EPERM/EACCES, where the holder is not used.
- A signal during the post-run waits (process group ≤10 s, ports ≤10 s) is neither relayed nor shortens them.
- A listener bound only to `::1` passes the port pre-check.
- A process group left with only never-reaped zombies waits the full 10 s and prints the "still has processes" line.
- Test gaps: `finalCode` with a non-zero firebase code and a signal; `parseResult` with leading zeros; no unit test of the interrupt-marker wiring (a controller check covered it: marker present → 130 and no runner; absent → runner ran).
- From the fix-wave re-review (Sonnet high): the post-exit relay in `waitForGroup` still lets an unexpected errno (not ESRCH or EPERM) escape `runOuter`, skipping the port wait and exit-code mapping; the temp dir is still removed. Pre-existing, no known trigger: left here.
