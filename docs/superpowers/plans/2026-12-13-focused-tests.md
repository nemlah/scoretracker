# Focused Test Runs, AGENTS.md and Plan Ledger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run test:e2e -- …` and `npm run test:emu -- …` run exactly the files and filters given, with a clear message when a port is taken; the repo carries its standing rules in `AGENTS.md`; each plan gets a committed ledger.

**Architecture:**
- `scripts/with-emulators.mjs` has an outer step (port checks, then `firebase emulators:exec` with a fixed inner command) and an inner step (`--inner`) that reads the user's arguments from an environment variable and spawns Playwright or `node --test` with an argument array, never a shell.
- Every decision (argument parsing and checks, argv building, port lists, messages, lsof parsing, the exit code) is a pure export with unit tests; the script's `main` runs only when executed directly.
- `AGENTS.md` (imported by a one-line `CLAUDE.md`) carries commands, test tiers and standing rules. This plan's ledger pilots the committed ledger format.

**Tech Stack:** Node 22+ ES modules (`"type": "module"`, Node 26.13 on this Mac); `node:test` + `node:assert/strict`; Playwright 1.64.1; firebase-tools 15.34.2.

**Spec:** `docs/superpowers/specs/2026-12-13-focused-tests-agents-ledger-design.md`. Read it first: it holds the reasons, the non-goals and the anti-goals.

## Global Constraints

- Branch `feat/focused-tests-ledger` off `main` at `70df5ed`; the spec is committed at `2ef62fa`, this plan next.
- No new dependencies (Codex has no network). Use only Node built-ins and the existing `node_modules`.
- No shell anywhere in the wrapper: every `spawn` gets an argument array and `shell` stays off. Firebase's own command string is the fixed `node scripts/with-emulators.mjs --inner <mode>` and holds no user input.
- Fixed values: env vars `WITH_EMULATORS_ARGS` and `WITH_EMULATORS_RESULT`; project `demo-scoretracker`; `--only firestore,auth`; ports 8080 (Firestore emulator), 9099 (Auth emulator), 4173 (Playwright web server, `scripts/serve.mjs`); default emulator glob `tests/emulator/**/*.test.js`; `--test-concurrency=1`.
- Firebase picks its hub and logging ports itself (`FIND_AVAILBLE_PORT_BY_DEFAULT` in firebase-tools `lib/emulator/constants.js`: hub, logging and ui are `true`), so they get no pre-check.
- Entry points: Playwright `node_modules/@playwright/test/cli.js`, firebase `node_modules/firebase-tools/lib/bin/firebase.js`, both run with `process.execPath`, `cwd` the repo root (resolved from `import.meta.url`).
- Exit codes: `2` for a usage error (bad mode, bad `test:emu` argument), `1` when a port check fails, otherwise `finalCode` (Interfaces). Firebase alone can't be trusted: it exits 0 when its shutdown race wins, after a signal or a failing script (`firebase-tools/lib/commands/emulators-exec.js:18`, `lib/emulator/commandUtils.js:180–184, 258–276`), so the inner step writes its child's exit code to the file named by `WITH_EMULATORS_RESULT`, and firebase's 0 counts only when that file says 0.
- The wrapper never kills or stops a process. Its only signal is SIGINT to the process group it started, relaying an interrupt it received.
- **Signals.** Ctrl-C today reaches firebase, Playwright and its workers together as SIGINT; that is the shutdown path both tools handle, and each stops the processes it detached itself (Firestore's Java: `firebase-tools/lib/emulator/downloadableEmulators.js:332–343`; Playwright's web server). The wrapper keeps that path and makes it the only one:
  - The outer step spawns firebase with `detached: true`, so firebase, the shell it starts and the inner step with its runner form process group G. The terminal's Ctrl-C then reaches only npm and the outer step.
  - Whatever the outer step receives (SIGINT, SIGTERM or SIGHUP), it sends **SIGINT** to G (`process.kill(-child.pid, 'SIGINT')`, ignoring `ESRCH`) and keeps the first signal received for the exit code. A signal within 500 ms of the last one relayed is dropped (npm forwards Ctrl-C to its child on top of the terminal's delivery; firebase drops repeats within 100 ms but counts later ones).
  - A later signal is relayed again, as SIGINT. Firebase treats a second SIGINT as "stop right now" and prints the emulator pids it leaves behind (`commandUtils.js:185–207`); that is the user's explicit choice, and the next run's port check names the leftover.
  - No SIGKILL, no escalation. Playwright and node stop on the same SIGINT.
  - Firebase gives Java 4 s to stop and then exits anyway, leaving it running (`downloadableEmulators.js:31, 415–427`; the failure is swallowed). So after firebase exits, on every run, the outer step waits up to 10 s for each of `portsFor(mode)` to be free (`checkPort` every 250 ms). A port still taken gets `leftoverMessage` on stderr; the exit code stays `finalCode`.
  - The inner step installs no-op handlers for SIGINT, SIGTERM and SIGHUP, so it outlives its child (which gets the group's SIGINT itself), writes the child's code to the result file and exits with it.
- **Zero tests:**
  - e2e: the wrapper adds no Playwright flag. A `--grep` or path matching nothing fails by Playwright's default. `--pass-with-no-tests`, `--only-changed`, `--shard`, `--test-list` and `--test-list-invert` can pass with zero tests; they are the caller's explicit choice and triage tools (`AGENTS.md` says so).
  - emu: `test:emu` takes existing test files only (the handover asked for a file filter). Node 26 passes on an unmatched glob, ignores a missing file when another file exists, and counts a non-test file as a pass, so the outer step checks every argument before any port check or spawn (`checkEmuArgs`). No arguments runs the default glob.
- Unit tests never bind ports or spawn firebase: Codex's sandbox can't bind (`listen EPERM`), and `npm test` must pass there.
- JDK 21 stays a documented prerequisite; nothing hardcodes the Homebrew path. Controller commands below prefix `PATH=/opt/homebrew/opt/openjdk@21/bin:$PATH` because this Mac needs it.
- **Ledger:** the controller creates `docs/superpowers/plans/2026-12-13-focused-tests-ledger.md` before Task 1 in the spec's format and commits it with each merge. Record fix rounds and findings per round for each task (the owner compares Codex and Claude). Raw output stays in `.superpowers/sdd/`.
- **Routing** (scoretracker Codex exception, `~/.claude/CLAUDE.md`):
  - Task 1: Codex `gpt-6.3-astra` `high` implements in worktree `.worktrees/focused-t1` through `task --write`; it runs `npm test` and the no-port checks itself. The controller runs every port-binding check and commits with `Co-Authored-By: GPT-6.3 Astra (Codex) <noreply@openai.com>`. Sonnet `high` reviews. Fix rounds 1–3 Codex, 4–5 Opus `high`.
  - Task 2: the main session writes it on the feature branch; Codex `high` reviews read-only (`task --fresh`, no `--write`).
  - Tasks 1 and 2 touch different files and run in parallel. The final branch review is Opus `effort: high`.

## Review Focus

1. **Interrupting a run:** after one Ctrl-C (which npm also forwards) or a SIGTERM to the wrapper's pid alone, on either suite, firebase does exactly one clean shutdown, no process from the run survives (Java and the web server included), 8080, 9099 and 4173 are free within 30 s, and the exit code is 130 or 143 (a leftover emulator is how the conflicts of 19/11 and 12/12 began). Task 1, Steps 1 and 8.7.
2. **Environment passes through:** `PW_WORKERS=1` reaches Playwright through the wrapper and firebase. Task 1, Step 8.5.
3. **Awkward filters arrive byte for byte:** a `--grep` holding spaces, `|` and `;` selects exactly what `playwright test --list` selects with the same arguments; quotes, `$` and Greek survive the environment round trip. Task 1, Steps 1 and 8.1.
4. **A port held on all interfaces** (a process on `[::]:8080`): the wrapper either reports the port as taken or lets firebase start and the tests pass; never a hang or a message that blames the wrong thing. Task 1, Step 8.6.
5. **A `test:emu` argument that isn't one existing test file** (a flag, a glob, a typo next to a real file, a non-test `.js`): refused with a usage message before anything starts, never run as a green partial or empty selection. Task 1, Steps 1, 7 and 8.2.

---

### Task 1: The `with-emulators` wrapper

**Files:**
- Create: `scripts/with-emulators.mjs`
- Create: `tests/unit/with-emulators.test.js`
- Modify: `package.json` (`scripts.test:e2e`, `scripts.test:emu`)

**Interfaces:**
- Produces (all named exports of `scripts/with-emulators.mjs`):
  - `ARGS_ENV = 'WITH_EMULATORS_ARGS'`
  - `parseCli(argv: string[]): { inner: boolean, mode: 'e2e'|'emu', args: string[] }` — `argv` is `process.argv.slice(2)`. Outer form `<mode> ...args`; inner form `--inner <mode>` (args then come from the env var). Throws an `Error` whose message contains `usage: node scripts/with-emulators.mjs <e2e|emu> [args…]` for a missing or unknown mode, or for any argument after `--inner <mode>`.
  - `checkEmuArgs(args: string[], isFile: (path: string) => boolean): void` — throws an `Error` naming the argument, for the first argument that starts with `-` (`test:emu takes test file paths only`), contains any character other than letters, digits, `_`, `.`, `/` and `-` (`plain file paths only`: this rules out globs, extglobs and backslashes), doesn't end in `.test.js` (`not a test file`), or for which `isFile` is false (`no such test file`). `main` passes `p => fs.statSync(p, { throwIfNoEntry: false })?.isFile() === true`.
  - `RESULT_ENV = 'WITH_EMULATORS_RESULT'`
  - `finalCode({ signal, firebaseCode, firebaseSignal, innerCode }): number` — `signal` is the first signal the outer step received (`null` if none); `firebaseCode`/`firebaseSignal` from firebase's `exit` event; `innerCode` is `parseResult` of the result file (`null` if the file is missing). In order: `signal` → 128 + its number (`os.constants.signals`); `firebaseSignal` → 1; `firebaseCode !== 0` → `firebaseCode`; `innerCode === null` → 1; otherwise `innerCode`.
  - `parseResult(text: string|null): number|null` — an integer 0–255 written as 1–3 decimal digits, optionally followed by one `\n`; anything else (`null`, `''`, `'x'`, `'256'`, `' 0'`) is `null`.
  - `leftoverMessage({ port, use }, holder: string|null): string` — the port and its use are still taken after the run ended; the holder when known; that firebase gives an emulator 4 s to stop and then leaves it; the `lsof` command; and that the wrapper stopped nothing.
  - `encodeArgs(args: string[]): string` (JSON) and `decodeArgs(value: string|undefined): string[]` — `undefined` gives `[]`; anything that isn't a JSON array of strings throws.
  - `firebaseArgv(mode): string[]` — exactly `['emulators:exec', '--only', 'firestore,auth', '--project', 'demo-scoretracker', 'node scripts/with-emulators.mjs --inner ' + mode]`.
  - `innerSpawn(mode, args): { tool: 'playwright'|'node', argv: string[] }`
    - e2e: `{ tool: 'playwright', argv: ['test', ...args] }`.
    - emu: `{ tool: 'node', argv: ['--test', '--test-concurrency=1', ...(args.length ? args : ['tests/emulator/**/*.test.js'])] }`.
  - `portsFor(mode): Array<{ port: number, use: string }>` — e2e: 8080 `Firestore emulator`, 9099 `Auth emulator`, 4173 `Playwright web server (scripts/serve.mjs)`; emu: the first two.
  - `parseLsof(output: string): string|null` — from `lsof -nP -iTCP:<port> -sTCP:LISTEN -Fpc` output, the first process as `<command> (pid <pid>)`; `null` for empty output.
  - `portMessage({ port, use }, code: string, holder: string|null): string`
    - `EADDRINUSE`: names the port and its use; the holder when known; the likely causes (an emulator left over from an aborted run, or `npm run dev`); the command `lsof -nP -iTCP:<port> -sTCP:LISTEN`; and that nothing was started or stopped.
    - `EPERM` or `EACCES`: says this environment can't open ports (a sandbox) and that the controller runs the emulator and e2e suites.
- Consumes: nothing from Task 2.
- Not exported, not unit tested (port-binding or spawning): `checkPort(port): Promise<string|null>` (listens on `127.0.0.1:<port>` and closes; returns the error code or `null`), `holderOf(port): string|null` (runs lsof, `null` on any failure), `main()`.

- [ ] **Step 1: Write the failing tests** in `tests/unit/with-emulators.test.js` (`import { test } from 'node:test'`, `assert` from `node:assert/strict`):
  - `parseCli keeps every argument verbatim`: `['e2e', 'tests/e2e/viewer-won.spec.js', '--project=webkit', '--grep', 'Won | Νίκος "x" $HOME', '']` gives `{ inner: false, mode: 'e2e', args: [all five after the mode] }`.
  - `parseCli reads the inner form`: `['--inner', 'emu']` gives `{ inner: true, mode: 'emu', args: [] }`.
  - `parseCli rejects a missing or unknown mode`: `[]`, `['unit']`, `['--inner']` and `['--inner', 'emu', 'extra']` throw with `usage:` in the message.
  - `checkEmuArgs accepts existing test files`: with `isFile = p => p !== 'tests/emulator/nope.test.js'`, `[]` and `['tests/emulator/rules.test.js', '/abs/fail.test.js']` don't throw.
  - `checkEmuArgs names the bad argument`: with the same `isFile`, each of `['--test-name-pattern=rules']`, `['tests/emulator/rules.test.js', '--test-only']`, `['tests/emulator/nope*.test.js']`, `['js/accent.js']`, `['tests/emulator/@(a|b).test.js']`, `['tests\\emulator\\rules.test.js']` and `['tests/unit/accent.test.js', 'tests/emulator/nope.test.js']` throws, and the message contains the offending argument.
  - `finalCode trusts the inner result, then the first signal`: `{ signal: null, firebaseCode: 0, firebaseSignal: null, innerCode: 0 }` → 0; `innerCode: 1` with `firebaseCode: 0` → 1; `innerCode: null` with `firebaseCode: 0` → 1; `firebaseCode: 3, innerCode: 3` → 3; `firebaseSignal: 'SIGKILL'` → 1; `signal: 'SIGINT'` with `firebaseCode: 0, innerCode: 0` → 130; `signal: 'SIGTERM'` → 143.
  - `arguments survive the environment round trip`: `decodeArgs(encodeArgs(a))` deep-equals `a` for `['--grep', 'a|b', "it's", '"q"', 'Παπαδημητρόπουλος', 'two words', '', 'line\nbreak', '$(x)']`; `decodeArgs(undefined)` is `[]`; `decodeArgs('{"a":1}')` and `decodeArgs('[1]')` throw.
  - `firebase gets a fixed inner command`: `firebaseArgv('e2e')` and `firebaseArgv('emu')` equal the exact arrays above.
  - `e2e appends the arguments to playwright test`: `innerSpawn('e2e', [])` is `{ tool: 'playwright', argv: ['test'] }`; with `['tests/e2e/a.spec.js', '--project=webkit']` they follow `'test'` in order.
  - `emu runs the named files, or every file`: `innerSpawn('emu', [])` is `{ tool: 'node', argv: ['--test', '--test-concurrency=1', 'tests/emulator/**/*.test.js'] }`; with `['tests/emulator/rules.test.js', './tests/emulator/repo.test.js']` those two replace the glob.
  - `parseResult accepts only an exit code`: `'0'` → 0, `'1\n'` → 1, `'255'` → 255; `null`, `''`, `'x'`, `'256'`, `' 0'`, `'1\n\n'` → `null`.
  - `a leftover port says so without stopping it`: `leftoverMessage({ port: 8080, use: 'Firestore emulator' }, 'java (pid 4242)')` contains `8080`, `java (pid 4242)`, `4 s` and `lsof -nP -iTCP:8080 -sTCP:LISTEN`.
  - `ports per mode`: `portsFor('e2e').map(p => p.port)` is `[8080, 9099, 4173]`; `portsFor('emu')` is `[8080, 9099]`.
  - `parseLsof names the first listener`: `'p4242\ncjava\np77\ncnode\n'` gives `'java (pid 4242)'`; `''` gives `null`.
  - `a taken port says what holds it and how to look`: `portMessage({ port: 8080, use: 'Firestore emulator' }, 'EADDRINUSE', 'java (pid 4242)')` contains `8080`, `Firestore emulator`, `java (pid 4242)`, `lsof -nP -iTCP:8080 -sTCP:LISTEN` and `npm run dev`; with holder `null` it still contains the lsof command.
  - `a sandbox says the controller runs the suite`: the `EPERM` message contains `8080` and `controller`, and not `lsof`.
- [ ] **Step 2: Run** `node --test tests/unit/with-emulators.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the exports** in `scripts/with-emulators.mjs` to the Interfaces above.
- [ ] **Step 4: Implement `main()`** and run it only when `process.argv[1]` resolves to this file (`import.meta.url === pathToFileURL(process.argv[1]).href`).
  - Outer: `parseCli`, and `checkEmuArgs` in emu mode (either throws → message on stderr, exit 2); for each of `portsFor(mode)` in order, `checkPort`; on the first failure print `portMessage(…, holderOf(port))` to stderr and exit 1. Make a temp dir (`fs.mkdtempSync(path.join(os.tmpdir(), 'with-emulators-'))`) and name `result` inside it. Spawn firebase with `firebaseArgv(mode)`, `env: { ...process.env, [ARGS_ENV]: encodeArgs(args), [RESULT_ENV]: <result path> }`, `stdio: 'inherit'`, `detached: true`; relay signals as Global Constraints say. On firebase's `exit`: read the result file through `parseResult`, remove the temp dir, run the leftover-port wait, and exit with `finalCode(…)`; when that is non-zero while firebase said 0, print one stderr line saying why (interrupted, or the test runner reported no result).
  - Inner: `decodeArgs(process.env[ARGS_ENV])`, the no-op signal handlers, then spawn `innerSpawn(mode, args)` with `stdio: 'inherit'` (`playwright` → Playwright's CLI under `process.execPath`; `node` → `process.execPath`). On its exit, write the code (1 if it died by a signal) to `process.env[RESULT_ENV]` when set, and exit with it.
- [ ] **Step 5: Run** `npm test`. Expected: all unit tests pass, the new file included.
- [ ] **Step 6: Change `package.json`:** `"test:e2e": "node scripts/with-emulators.mjs e2e"`, `"test:emu": "node scripts/with-emulators.mjs emu"`. `test` and `dev` stay as they are.
- [ ] **Step 7: No-port checks (Codex runs these).**
  - `node scripts/with-emulators.mjs` and `node scripts/with-emulators.mjs unit` print the usage line and exit 2.
  - `npm run test:emu -- tests/emulator/nope.test.js`, `npm run test:emu -- 'tests/emulator/nope*.test.js'` and `npm run test:emu -- tests/emulator/rules.test.js tests/emulator/nope.test.js` exit 2 naming the bad argument, before any port message.
  - `npm run test:emu` inside the Codex sandbox prints the `EPERM` message naming 8080 and exits 1 without starting firebase.
  - `npx playwright test --list tests/e2e/viewer-won.spec.js --project=webkit` still lists tests (config unchanged); if a cold Playwright cache makes it fail in the sandbox, report that and the controller runs it.
- [ ] **Step 8: Controller checks** (`PATH=/opt/homebrew/opt/openjdk@21/bin:$PATH` in front of each; record the results in the ledger):
  1. Byte-for-byte filter: with `--grep "exclusions won after|own timeline line|Won; a stats document"`, each alternative matches one title in `tests/e2e/viewer-won.spec.js`, and a shell would split on the `;` and spaces. `npx playwright test --list tests/e2e/viewer-won.spec.js --project=webkit` with that grep lists 3 tests; `npm run test:e2e --` with the same arguments runs exactly 3 and passes.
  2. Zero selections fail: `npm run test:e2e -- --grep "zz-no-such-title"` and `npm run test:e2e -- tests/e2e/nope.spec.js` exit non-zero. `npm run test:emu -- --test-name-pattern=rules` and `npm run test:emu -- js/accent.js` exit 2 naming the argument, and start nothing.
  3. Emulator focus: `npm run test:emu -- tests/emulator/rules.test.js` reports only that file's tests and passes.
  4. A failure propagates: a scratchpad file `fail.test.js` holding one failing `node:test` test, run as `npm run test:emu -- <absolute path>`, exits non-zero.
  5. Environment: `npm run test:e2e -- tests/e2e/viewer.spec.js tests/e2e/viewer-won.spec.js --project=chromium` prints `using 2 workers`; with `PW_WORKERS=1` in front it prints `using 1 worker` (one file alone always uses one worker).
  6. Taken port: a controller-started `node -e "require('net').createServer().listen(8080, '127.0.0.1')"` → `npm run test:emu` prints the 8080 message naming `node (pid …)`, exits 1, and no "Starting emulators" line appears. Then a listener on all interfaces (`.listen(8080)`) → either the same message, or the run starts and passes (Review Focus 4). Stop only the listener the controller started, by its pid.
  7. Interrupting (Monitor waits, no sleeps). Before each signal record the pids of the run: the outer step, firebase (G), the Java process on 8080 and, for e2e, the `scripts/serve.mjs` process on 4173 (`lsof -nP -iTCP:<port> -sTCP:LISTEN -t`).
     - Ctrl-C, e2e: start `npm run test:e2e -- tests/e2e/viewer.spec.js` in its own process group (`set -m`), wait for Playwright's `Running` line, send SIGINT to that group. Exit 130; the log shows "Received SIGINT (Ctrl-C) for the first time" once and no "forced the Emulator Suite to exit".
     - Ctrl-C, emu: the same with `npm run test:emu`, signalled after the first test result line. Exit 130, same log rules.
     - SIGTERM to the pid alone: start `node scripts/with-emulators.mjs e2e tests/e2e/viewer.spec.js`, wait for `Running`, `kill -TERM <outer pid>`. Exit 143, same log rules.
     - Two Ctrl-C less than 500 ms apart (one `kill -INT` to the group, then a second at once): same as one Ctrl-C.
     - After each: none of the recorded pids is alive, `pgrep -g <G>` finds nothing, and 8080, 9099 and 4173 are free within 30 s.
     - Two Ctrl-C more than 1 s apart, e2e, the second while firebase is still shutting down: the log shows firebase's forced-exit warning with its pid table, the wrapper prints `leftoverMessage` for any port still taken after 10 s, and the run exits 130. If firebase finished before the second signal, record that instead. Stop only the pids the table or the message lists, then confirm the ports are free.
- [ ] **Step 9: Commit** (controller): `git add scripts/with-emulators.mjs tests/unit/with-emulators.test.js package.json` with the message `feat(test): with-emulators wrapper for focused e2e and emulator runs` and the Codex trailer. Merge into the feature branch, run `npm test`, commit the ledger.

### Task 2: `AGENTS.md`, `CLAUDE.md` and the README

**Files:**
- Create: `AGENTS.md`, `CLAUDE.md`
- Modify: `README.md` (Local development, the test commands paragraph)

**Interfaces:**
- Consumes: Task 1's command forms — `npm run test:e2e -- <files> [playwright flags]`, `npm run test:emu -- <files>` (file paths only), the port and sandbox messages, and the zero-test rules in Global Constraints.
- Produces: the ledger format section that later plans follow.

- [ ] **Step 1: Write `CLAUDE.md`** with the single line `@AGENTS.md`.
- [ ] **Step 2: Write `AGENTS.md`**, at most about 80 lines, in DimosCom's style (`/Users/nemlah/Code/DimosCom/AGENTS.md`: short sections of rules that are easy to break and expensive to find broken; "when a change needs to bend one, say so"). Sections, in this order, each from the spec's list:
  1. What this is: the viewer (`index.html`) and tracker (`track.html`), vanilla ES modules with no build step, Firestore and Auth, served by GitHub Pages from `main`; specs and plans under `docs/superpowers/`; `docs/session-log.md`.
  2. Commands, with the JDK 21 note pointing to the README.
  3. Test tiers.
  4. Judging a failure, with the known WebKit shapes from memory `e2e-known-flakes` stated as current rules, not history.
  5. Test rules and the 360 px worst case (memory `sonnet-dispatch-checklist`).
  6. Mixed module cache (same memory).
  7. Codex sandbox (memory `codex-sandbox-limits`), including the detached second worktree for running e2e while Codex edits.
  8. Deploy: pushing `main` deploys; check that no game is live before any push, and push only when the owner asks (memory `release-routine`, step 1).
  9. Plan ledger: path and format from the spec.
- [ ] **Step 3: Update `README.md`**: after the command block, one short paragraph with the focused forms (`npm run test:e2e -- tests/e2e/viewer.spec.js --project=webkit`, `npm run test:emu -- tests/emulator/rules.test.js`) and that a taken port is reported before anything starts.
- [ ] **Step 4: Check every command in `AGENTS.md` and `README.md` runs as written** (controller, after Task 1 is merged): run each one, or for the full e2e suite `npx playwright test --list` (the full emulator suite runs for real). Fix any that don't.
- [ ] **Step 5: Commit** `AGENTS.md CLAUDE.md README.md` with the message `docs: AGENTS.md with commands, test tiers and standing rules` and the Claude trailer.

### Final

- [ ] The controller runs `npm test`, `npm run test:emu` and the full `npm run test:e2e` on the branch head. Test counts match `main`: e2e by `npx playwright test --list` on both, emulator by the counts of a real `test:emu` run on both. Any e2e failure is judged by `AGENTS.md`'s failure rules.
- [ ] Final branch review: Opus `effort: high`, fresh context, range `70df5ed..HEAD`. Findings and rulings go in the ledger.
- [ ] After merge: update the memories `AGENTS.md` now covers (spec, "After merge"), and ask the owner to add the one-line ledger rule to the global CLAUDE.md.
- [ ] Session-log note in `docs/session-log.md` (mechanic) with the fix rounds per task and implementer.
