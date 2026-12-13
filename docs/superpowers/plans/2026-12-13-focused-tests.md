# Focused Test Runs, AGENTS.md and Plan Ledger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run test:e2e -- …` and `npm run test:emu -- …` run exactly the files and filters given, with a clear message when a port is taken; the repo carries its standing rules in `AGENTS.md`; each plan gets a committed ledger.

**Architecture:**
- `scripts/with-emulators.mjs` has an outer step (port checks, then `firebase emulators:exec` with a fixed inner command) and an inner step (`--inner`) that reads the user's arguments from an environment variable and spawns Playwright or `node --test` with an argument array, never a shell.
- Every decision (argument parsing, argv building, port lists, messages, lsof and TAP parsing) is a pure export with unit tests; the script's `main` runs only when executed directly.
- `AGENTS.md` (imported by a one-line `CLAUDE.md`) carries commands, test tiers and standing rules. This plan's ledger pilots the committed ledger format.

**Tech Stack:** Node 22+ ES modules (`"type": "module"`, Node 26.13 on this Mac); `node:test` + `node:assert/strict`; Playwright 1.64.1; firebase-tools 15.34.2.

**Spec:** `docs/superpowers/specs/2026-12-13-focused-tests-agents-ledger-design.md`. Read it first: it holds the reasons, the non-goals and the anti-goals.

## Global Constraints

- Branch `feat/focused-tests-ledger` off `main` at `70df5ed`; the spec is committed at `2ef62fa`, this plan next.
- No new dependencies (Codex has no network). Use only Node built-ins and the existing `node_modules`.
- No shell anywhere in the wrapper: every `spawn` gets an argument array and `shell` stays off. Firebase's own command string is the fixed `node scripts/with-emulators.mjs --inner <mode>` and holds no user input.
- Fixed values: env var `WITH_EMULATORS_ARGS`; project `demo-scoretracker`; `--only firestore,auth`; ports 8080 (Firestore emulator), 9099 (Auth emulator), 4173 (Playwright web server, `scripts/serve.mjs`); default emulator glob `tests/emulator/**/*.test.js`; `--test-concurrency=1`.
- Firebase picks its hub and logging ports itself (`FIND_AVAILBLE_PORT_BY_DEFAULT` in firebase-tools `lib/emulator/constants.js`: hub, logging and ui are `true`), so they get no pre-check.
- Entry points: Playwright `node_modules/@playwright/test/cli.js`, firebase `node_modules/firebase-tools/lib/bin/firebase.js`, both run with `process.execPath`, `cwd` the repo root (resolved from `import.meta.url`).
- Exit codes: the child's code; `1` when the child dies by a signal, a port check fails, or an emulator run matched no tests; `2` for a usage error.
- The wrapper never stops or kills any process except its own child, not even one holding a needed port.
- Signals: SIGINT is not forwarded (the terminal already sends it to the whole process group; a second SIGINT makes firebase skip its clean shutdown). SIGTERM is forwarded to the child, by both steps.
- Unit tests never bind ports or spawn firebase: Codex's sandbox can't bind (`listen EPERM`), and `npm test` must pass there.
- JDK 21 stays a documented prerequisite; nothing hardcodes the Homebrew path. Controller commands below prefix `PATH=/opt/homebrew/opt/openjdk@21/bin:$PATH` because this Mac needs it.
- **Ledger:** the controller creates `docs/superpowers/plans/2026-12-13-focused-tests-ledger.md` before Task 1 in the spec's format and commits it with each merge. Record fix rounds and findings per round for each task (the owner compares Codex and Claude). Raw output stays in `.superpowers/sdd/`.
- **Routing** (scoretracker Codex exception, `~/.claude/CLAUDE.md`):
  - Task 1: Codex `gpt-6.3-astra` `high` implements in worktree `.worktrees/focused-t1` through `task --write`; it runs `npm test` and the no-port checks itself. The controller runs every port-binding check and commits with `Co-Authored-By: GPT-6.3 Astra (Codex) <noreply@openai.com>`. Sonnet `high` reviews. Fix rounds 1–3 Codex, 4–5 Opus `high`.
  - Task 2: the main session writes it on the feature branch; Codex `high` reviews read-only (`task --fresh`, no `--write`).
  - Tasks 1 and 2 touch different files and run in parallel. The final branch review is Opus `effort: high`.

## Review Focus

1. **Ctrl-C mid-run:** after interrupting a run, no emulator still holds 8080 or 9099 (a leftover emulator is how the conflicts of 19/11 and 12/12 began). Task 1, Step 8.
2. **Environment passes through:** `PW_WORKERS=1` reaches Playwright through the wrapper and firebase. Task 1, Step 8.
3. **Awkward filters arrive byte for byte:** a `--grep` holding spaces, `|`, quotes and Greek selects exactly what `playwright test --list` selects with the same arguments. Task 1, Steps 1 and 8.
4. **A port held on all interfaces** (a process on `[::]:8080`): the wrapper either reports the port as taken or lets firebase start and the tests pass; never a hang or a message that blames the wrong thing. Task 1, Step 8.
5. **Emulator flags without files:** `npm run test:emu -- --test-name-pattern=<nothing>` runs every file and fails because nothing matched, instead of passing with zero tests. Task 1, Steps 1 and 8.

---

### Task 1: The `with-emulators` wrapper

**Files:**
- Create: `scripts/with-emulators.mjs`
- Create: `tests/unit/with-emulators.test.js`
- Modify: `package.json` (`scripts.test:e2e`, `scripts.test:emu`)

**Interfaces:**
- Produces (all named exports of `scripts/with-emulators.mjs`):
  - `ARGS_ENV = 'WITH_EMULATORS_ARGS'`
  - `parseCli(argv: string[]): { inner: boolean, mode: 'e2e'|'emu', args: string[] }` — `argv` is `process.argv.slice(2)`. Outer form `<mode> ...args`; inner form `--inner <mode>` (args then come from the env var). Throws an `Error` whose message contains `usage: node scripts/with-emulators.mjs <e2e|emu> [args…]` for a missing or unknown mode.
  - `encodeArgs(args: string[]): string` (JSON) and `decodeArgs(value: string|undefined): string[]` — `undefined` gives `[]`; anything that isn't a JSON array of strings throws.
  - `firebaseArgv(mode): string[]` — exactly `['emulators:exec', '--only', 'firestore,auth', '--project', 'demo-scoretracker', 'node scripts/with-emulators.mjs --inner ' + mode]`.
  - `isFileArg(arg: string): boolean` — true when `arg` does not start with `-` and either ends in `.js`, `.mjs` or `.cjs` or contains `*`.
  - `innerSpawn(mode, args, { tapFile }?: { tapFile?: string }): { tool: 'playwright'|'node', argv: string[] }`
    - e2e: `{ tool: 'playwright', argv: ['test', ...args] }`.
    - emu: `['--test', '--test-concurrency=1']`, then — only when `tapFile` is given and no arg starts with `--test-reporter` — `'--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=tap', '--test-reporter-destination=' + tapFile`, then `...args`, then `'tests/emulator/**/*.test.js'` when no arg is a file arg.
  - `testsRun(tap: string): number|null` — the number on the last `# tests N` line, `null` if there is none.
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
  - `parseCli rejects a missing or unknown mode`: `[]`, `['unit']` and `['--inner']` throw with `usage:` in the message.
  - `arguments survive the environment round trip`: `decodeArgs(encodeArgs(a))` deep-equals `a` for `['--grep', 'a|b', "it's", '"q"', 'Παπαδημητρόπουλος', 'two words', '', 'line\nbreak', '$(x)']`; `decodeArgs(undefined)` is `[]`; `decodeArgs('{"a":1}')` and `decodeArgs('[1]')` throw.
  - `firebase gets a fixed inner command`: `firebaseArgv('e2e')` and `firebaseArgv('emu')` equal the exact arrays above.
  - `e2e appends the arguments to playwright test`: `innerSpawn('e2e', [])` is `{ tool: 'playwright', argv: ['test'] }`; with `['tests/e2e/a.spec.js', '--project=webkit']` they follow `'test'` in order.
  - `emu adds the default glob only when no file is named`: `innerSpawn('emu', [])` argv is `['--test', '--test-concurrency=1', 'tests/emulator/**/*.test.js']`; `['--test-name-pattern=rules']` keeps the glob after the flag; `['tests/emulator/rules.test.js']` and `['./tests/emulator/repo.test.js']` get no glob.
  - `emu adds the count reporter unless the caller chose a reporter`: with `{ tapFile: '/t/x.tap' }` the four reporter flags follow `--test-concurrency=1`; with `['--test-reporter=dot']` they are absent.
  - `testsRun reads the TAP summary`: `'ok 1 - a\n# tests 3\n# pass 3\n'` gives 3; `'# tests 0\n'` gives 0; `''` gives `null`.
  - `ports per mode`: `portsFor('e2e').map(p => p.port)` is `[8080, 9099, 4173]`; `portsFor('emu')` is `[8080, 9099]`.
  - `parseLsof names the first listener`: `'p4242\ncjava\np77\ncnode\n'` gives `'java (pid 4242)'`; `''` gives `null`.
  - `a taken port says what holds it and how to look`: `portMessage({ port: 8080, use: 'Firestore emulator' }, 'EADDRINUSE', 'java (pid 4242)')` contains `8080`, `Firestore emulator`, `java (pid 4242)`, `lsof -nP -iTCP:8080 -sTCP:LISTEN` and `npm run dev`; with holder `null` it still contains the lsof command.
  - `a sandbox says the controller runs the suite`: the `EPERM` message contains `8080` and `controller`, and not `lsof`.
- [ ] **Step 2: Run** `node --test tests/unit/with-emulators.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the exports** in `scripts/with-emulators.mjs` to the Interfaces above.
- [ ] **Step 4: Implement `main()`** and run it only when `process.argv[1]` resolves to this file (`import.meta.url === pathToFileURL(process.argv[1]).href`).
  - Outer: `parseCli` (usage error → message on stderr, exit 2); for each of `portsFor(mode)` in order, `checkPort`; on the first failure print `portMessage(…, holderOf(port))` to stderr and exit 1. Then spawn firebase with `firebaseArgv(mode)`, `env: { ...process.env, [ARGS_ENV]: encodeArgs(args) }`, `stdio: 'inherit'`; exit with its code.
  - Inner: `decodeArgs(process.env[ARGS_ENV])`. e2e: spawn Playwright's CLI with `innerSpawn` argv. emu: make a temp dir (`fs.mkdtempSync(path.join(os.tmpdir(), 'with-emulators-'))`), pass `tapFile` inside it, spawn `process.execPath`; after exit, if the code is 0 and `testsRun(<tap file>) === 0`, print `No emulator tests matched the arguments: <args>` to stderr and exit 1; remove the temp dir in every case.
- [ ] **Step 5: Run** `npm test`. Expected: all unit tests pass, the new file included.
- [ ] **Step 6: Change `package.json`:** `"test:e2e": "node scripts/with-emulators.mjs e2e"`, `"test:emu": "node scripts/with-emulators.mjs emu"`. `test` and `dev` stay as they are.
- [ ] **Step 7: No-port checks (Codex runs these).**
  - `node scripts/with-emulators.mjs` and `node scripts/with-emulators.mjs unit` print the usage line and exit 2.
  - `npm run test:emu` inside the Codex sandbox prints the `EPERM` message naming 8080 and exits 1 without starting firebase.
  - `npx playwright test --list tests/e2e/viewer-won.spec.js --project=webkit` still lists tests (config unchanged).
- [ ] **Step 8: Controller checks** (`PATH=/opt/homebrew/opt/openjdk@21/bin:$PATH` in front of each; record the results in the ledger):
  1. Byte-for-byte filter: `npx playwright test --list tests/e2e/viewer-won.spec.js --project=webkit --grep "exclusions won|Παπαδ \"x\""` lists N tests (N ≥ 1). `npm run test:e2e -- tests/e2e/viewer-won.spec.js --project=webkit --grep "exclusions won|Παπαδ \"x\""` runs exactly N and passes.
  2. Zero selections fail: `npm run test:e2e -- --grep "zz-no-such-title"` and `npm run test:e2e -- tests/e2e/nope.spec.js` exit non-zero; so do `npm run test:emu -- tests/emulator/nope.test.js` and `npm run test:emu -- --test-name-pattern=zz-no-such-test` (the latter with the "No emulator tests matched" line).
  3. Emulator focus: `npm run test:emu -- tests/emulator/rules.test.js` reports only that file's tests and passes.
  4. A failure propagates: a scratchpad file `fail.test.js` holding one failing `node:test` test, run as `npm run test:emu -- <absolute path>`, exits non-zero.
  5. Environment: `PW_WORKERS=1 npm run test:e2e -- tests/e2e/viewer.spec.js --project=chromium` prints `using 1 worker`.
  6. Taken port: a controller-started `node -e "require('net').createServer().listen(8080, '127.0.0.1')"` → `npm run test:emu` prints the 8080 message naming `node (pid …)`, exits 1, and no "Starting emulators" line appears. Then a listener on all interfaces (`.listen(8080)`) → either the same message, or the run starts and passes (Review Focus 4). Stop only the listener the controller started, by its pid.
  7. Ctrl-C: start `npm run test:e2e -- tests/e2e/viewer.spec.js` in its own process group (`set -m`), wait (Monitor, no sleeps) for Playwright's `Running` line, send SIGINT to the group, then wait until 8080 and 9099 are free; they must free within 30 s.
- [ ] **Step 9: Commit** (controller): `git add scripts/with-emulators.mjs tests/unit/with-emulators.test.js package.json` with the message `feat(test): with-emulators wrapper for focused e2e and emulator runs` and the Codex trailer. Merge into the feature branch, run `npm test`, commit the ledger.

### Task 2: `AGENTS.md`, `CLAUDE.md` and the README

**Files:**
- Create: `AGENTS.md`, `CLAUDE.md`
- Modify: `README.md` (Local development, the test commands paragraph)

**Interfaces:**
- Consumes: Task 1's command forms — `npm run test:e2e -- <files> [playwright flags]`, `npm run test:emu -- <files> [node --test flags]`, the port and sandbox messages, and that `--test-name-pattern` matching nothing fails.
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
- [ ] **Step 4: Check every command in `AGENTS.md` and `README.md` runs as written** (controller, after Task 1 is merged): run each one or, for the full suites, its `--list` form. Fix any that don't.
- [ ] **Step 5: Commit** `AGENTS.md CLAUDE.md README.md` with the message `docs: AGENTS.md with commands, test tiers and standing rules` and the Claude trailer.

### Final

- [ ] The controller runs `npm test`, `npm run test:emu` and the full `npm run test:e2e` on the branch head. Test counts match `main` (`npx playwright test --list` on both); any e2e failure is judged by `AGENTS.md`'s failure rules.
- [ ] Final branch review: Opus `effort: high`, fresh context, range `70df5ed..HEAD`. Findings and rulings go in the ledger.
- [ ] After merge: update the memories `AGENTS.md` now covers (spec, "After merge"), and ask the owner to add the one-line ledger rule to the global CLAUDE.md.
- [ ] Session-log note in `docs/session-log.md` (mechanic) with the fix rounds per task and implementer.
