# Focused test runs, AGENTS.md and a committed plan ledger: design

Short design, approved 13/12/2026. Source: `/Users/nemlah/Code/docs/handover-2026-12-13-pipeline.md`, items 1 and 3.

## Why

- `npm run test:e2e -- <file>` fails with Firebase's "Too many arguments": npm appends the file after the quoted `"playwright test"`, so `firebase emulators:exec` gets an extra positional argument (`firebase-tools/lib/command.js:94–96`). `test:emu` has the same shape. Implementers can't run one spec and fall back to the full suite (1,192 tests on 12/12/2026).
- The rules that reviews keep repeating (test quality, 360 px, mixed module cache, known flakes, Codex sandbox limits, deploy-on-push) live only in the owner's Claude memory, not in the repo, so Codex and fresh sessions don't see them.
- Plan ledgers live in the git-ignored `.superpowers/sdd/` and were lost after 16/11/2026, with their fix-round history and deferred items. The scoretracker Codex exception (from 12/12/2026) needs per-task fix rounds to compare Codex's code quality with Claude's.

## Goals

1. `npm run test:e2e -- <files> [playwright flags]` and `npm run test:emu -- <files>` run exactly what was asked, under the emulators. Without arguments both behave as today.
2. A clear message before the emulators start when a needed port is taken, or when the sandbox can't bind ports at all.
3. A root `AGENTS.md` (plus a `CLAUDE.md` containing `@AGENTS.md`) that carries the commands, test tiers and standing rules.
4. A concise per-plan ledger, committed next to the plan.

## Non-goals

- Running e2e from two worktrees at once. Ports 8080, 9099 and 4173 stay fixed (`firebase.json`, `js/config.js`, `playwright.config.js`); making them configurable touches the app's emulator config.
- Fixing the known WebKit flakes.
- Hardcoding the Homebrew JDK path in shared scripts. The JDK 21 prerequisite stays documented in `README.md` (Local development).
- The typescript-lsp and session-report pilots (handover "Optional, after 1–3").

## Anti-goals

- A focused run that selects zero tests and passes. A mistyped path, a glob that matches nothing or a `--grep` that matches nothing must fail. (Playwright flags the caller adds to allow zero tests, such as `--pass-with-no-tests`, are the exception and are documented as triage tools.)
- A failing test that exits 0 through the wrapper.
- The wrapper stopping or killing any process, even one holding a needed port. Relaying the user's interrupt, as SIGINT, to the processes it started is the one signal it sends.

## Approaches

- **A. Quote the arguments into firebase's command string** (the handover's suggestion). One string, built with shell quoting. Fragile with `--grep` patterns that contain quotes, `|`, `$` or Greek text; every quoting bug becomes a wrong test selection.
- **B. Pass the arguments in an environment variable (chosen).** `firebase emulators:exec` spawns its script with `shell: true` and `env: { ...process.env, ...emulatorVars }` (`firebase-tools/lib/emulator/commandUtils.js:234–248`), so an environment variable reaches the inner step unchanged. Firebase's command string is then fixed and holds no user input; the inner step starts Playwright or `node --test` with an argument array and no shell.
- **C. Start the emulators from Playwright's `globalSetup`.** Dropped: it changes the e2e harness and does nothing for `test:emu`.

## Design

### `scripts/with-emulators.mjs`

- `package.json`: `"test:e2e": "node scripts/with-emulators.mjs e2e"`, `"test:emu": "node scripts/with-emulators.mjs emu"`. `test` and `dev` are unchanged.
- **Outer step** (`node scripts/with-emulators.mjs <e2e|emu> [args…]`):
  1. Checks the ports: e2e needs 8080, 9099 and 4173; emu needs 8080 and 9099. A port is checked by briefly listening on `127.0.0.1:<port>`.
     - `EADDRINUSE`: names the port and what it is for, shows what holds it when `lsof` can tell, and suggests the likely cause (a leftover emulator from an aborted run, or `npm run dev`). Exits non-zero.
     - `EPERM`/`EACCES`: says this sandbox can't bind ports and the controller runs emulator and e2e suites. Exits non-zero.
  2. Puts the user arguments, JSON-encoded, in one environment variable.
  3. Runs the local firebase-tools binary with an argument array (no shell): `emulators:exec --only firestore,auth --project demo-scoretracker "node scripts/with-emulators.mjs --inner <mode>"`.
  4. Exits with firebase's exit code; forwards SIGINT/SIGTERM to the child.
- **Inner step** (`--inner <mode>`, run by firebase):
  - e2e: runs Playwright's `test` command with the user arguments appended.
  - emu: runs `node --test --test-concurrency=1` with the named files, or the default glob `tests/emulator/**/*.test.js` when none are named. `test:emu` takes existing `*.test.js` files only, checked before anything starts; a flag, a glob or a missing file is a usage error. (Changed after the Codex plan reviews, 13/12/2026: Node 26 ignores test flags placed after a file, passes on an unmatched glob, ignores a missing file next to an existing one and counts a non-test file as a pass, so anything looser could pass with zero or partial selections.)
  - Spawns with an argument array and no shell, inherits stdio, exits with the child's code.
- The argument building, port list and messages are pure exported functions, unit tested in `tests/unit/with-emulators.test.js` (picked up by `npm test`). The script runs its main only when executed directly, not when imported.

### `AGENTS.md` and `CLAUDE.md`

- `CLAUDE.md` holds one line: `@AGENTS.md`.
- `AGENTS.md`, modelled on DimosCom's (short, rules that are easy to break and expensive to find broken), covers:
  - what the app is and where the design lives;
  - **commands:** unit, emulator, focused e2e, full e2e, `PW_WORKERS=1` for a serial run, `--reporter=list`, the JDK 21 prerequisite;
  - **test tiers:** implementers run unit tests plus focused e2e, with WebKit for the paths the change touches; the controller runs the full suite once per merge;
  - **judging a failure:** the known WebKit flake shapes, rerunning the file alone, and comparing head and baseline with `--repeat-each`; Playwright `--only-changed` can select zero tests and pass, so it is for triage only; `--last-failed` is diagnostic, and the first failures are reported before any retry;
  - **test rules:** no fixed sleeps or can't-fail assertions, writes checked in Firestore, new specs import `./fixtures.js`, the 360 px worst case;
  - **mixed module cache:** the service worker can mix this release's files with the previous one's, with the standing import, state-field and string rules;
  - **Codex sandbox:** it can't bind ports or commit, so the controller runs emulator and e2e suites and commits;
  - **deploy:** a push to `main` deploys the live site (GitHub Pages); check for a live game first and never push without the owner asking;
  - **plan ledger:** where it lives and its format (below).
- `README.md` (Local development) gains the focused forms.

### Plan ledger

- File: `docs/superpowers/plans/<plan-file-name>-ledger.md`, next to its plan, written by the controller and committed with each task's merge, so a crash or a deleted scratch folder loses nothing.
- Contents, concise:
  - header: plan, spec, branch, base SHA;
  - one table row per task: tier, implementer model, fix rounds, review findings per round by severity (for example `R0 1I 2M · R1 0`), verified SHA, verify command and test count;
  - rulings, one line each: decision, reason, cost if wrong;
  - deferred items, one line each, with where they were deferred to.
- Raw review output, prompts and diffs stay in the git-ignored `.superpowers/sdd/`.
- This plan's own ledger is the pilot. When it has worked, the owner is asked to add a one-line rule to the global CLAUDE.md.

### Routing (scoretracker Codex exception)

- Codex (`gpt-6.3-astra`, `high`) writes the wrapper, its unit tests and the `package.json` change; Sonnet `high` reviews.
- The main session writes `AGENTS.md`, `CLAUDE.md`, the README change and the ledger; Codex `high` reviews read-only.
- The controller runs the emulator and e2e suites and commits. The final branch review is Opus `effort: high`.

### Signals and exit codes (added after the Codex plan review, 13/12/2026)

- Firebase races its signal handler against the script and exits 0 after a signal, and never stops the script it started (`firebase-tools/lib/commands/emulators-exec.js:18`, `lib/emulator/commandUtils.js:166–216`). Firestore's Java and Playwright's web server run in process groups of their own, stopped by firebase and Playwright on SIGINT. So the outer step runs firebase in its own process group, relays any interrupt it receives to that group as SIGINT (the path Ctrl-C takes today, now taken exactly once), never kills anything, and exits 128 + the first signal's number. Because firebase can also exit 0 after a failing script, the inner step records its runner's exit code in a file the outer step reads. The plan's Global Constraints hold the details.
- Playwright flags that can pass with zero tests (`--pass-with-no-tests`, `--only-changed`, `--shard`, `--test-list`, `--test-list-invert`) are the caller's explicit choice and documented as triage tools; the wrapper adds none.

## Left to the builder

- Settled in the plan: Firebase picks its hub and logging ports automatically, so they get no pre-check.
- How the inner step finds Playwright's CLI (local `node_modules/.bin` or the package's CLI path), as long as no shell is involved.
- Confirming that Playwright and `node --test` fail on a zero-test selection, and covering it in the controller's smoke checks.

## Verification (controller)

- `npm test` passes, including the new unit tests.
- Focused e2e: one file on `--project=webkit` with a `--grep` holding spaces, `|` and `;` runs only the matching tests. No e2e title holds Greek or quotes, so those are covered by the unit round trip through the environment variable and by the absence of a shell.
- A `--grep` that matches nothing, and a mistyped file path, both exit non-zero.
- `npm run test:emu -- tests/emulator/rules.test.js` runs only that file.
- With a listener on 8080, the wrapper prints the port message and starts nothing.
- A full `npm run test:e2e` and `npm run test:emu` run the same tests as on `main`.

## After merge

- Point the memories that `AGENTS.md` now covers (`e2e-focused-command`, parts of `codex-sandbox-limits` and `sonnet-dispatch-checklist`) at `AGENTS.md`, or drop what it fully repeats.
