# AGENTS.md: Water polo score tracker (scoretracker)

A live score tracker for water polo. The viewer (`index.html`) shows games to spectators; the tracker (`track.html`) is the scorekeeper's phone app, unlocked with an edit code. Vanilla ES modules with no build step, Firestore and Firebase Auth, served by GitHub Pages from `main`. Specs and plans live under `docs/superpowers/`. `docs/session-log.md` records where work stopped.

These are the rules that are easy to break and expensive to find broken. When a change needs to bend one, say so; don't route around it.

## Commands

- `npm test`: unit tests (`tests/unit`), no ports, no emulators.
- `npm run test:emu`: Firestore rules and repository tests (`tests/emulator`) under the emulators. `npm run test:emu -- tests/emulator/rules.test.js` runs only the files named. It takes existing `*.test.js` paths only, in plain characters (letters, digits, `_`, `.`, `/`, `-`): a flag, a glob, a missing file or any other character is refused before anything starts.
- `npm run test:e2e`: the full Playwright suite (chromium and webkit) under the emulators, on 3 workers. `npm run test:e2e -- tests/e2e/viewer.spec.js --project=webkit --grep "live game"` passes everything after `--` to `playwright test` unchanged. Interactive modes (`--ui`, `--debug`) need a terminal, which the wrapper does not give them: run `npx firebase emulators:exec --only firestore,auth --project demo-scoretracker "npx playwright test --ui"` instead. `PW_WORKERS=1 npm run test:e2e` runs serially, for hunting a flake.
- Keep the `list` reporter (`--reporter=list`, the config's default): it names every failure, so a flake can be identified afterwards.
- Emulator and e2e runs need JDK 21 on the PATH (README, Local development) and free ports 8080, 9099 and, for e2e, 4173. A taken port is reported before anything starts, naming what holds it when `lsof` can; the wrapper never stops another process. The wrapper needs macOS or Linux (it relays Ctrl-C to a process group). Don't run them next to `npm run dev`.
- Ctrl-C stops a run cleanly (exit 130); a repeat within 500 ms counts as the same Ctrl-C. A later second Ctrl-C, while firebase is still shutting down, forces it out and can leave an emulator running. After firebase exits, the wrapper waits up to 10 s for the processes it started, then up to 10 s for the ports; Ctrl-C does not cut those waits short. A port still taken after that is reported, and the next run's port check names it.

## Test tiers

- Implementers run `npm test` and focused e2e for the files their change touches, on WebKit as well as chromium (leave out `--project`, or add a `--project=webkit` run).
- The controller runs the full emulator and e2e suites once per merge, and compares test counts with the base branch.

## Judging a failure

- Report the first failures as they are, before any rerun.
- An e2e failure blocks unless the file passes alone and the failure has a known WebKit shape. Known shapes, all WebKit under full-suite load: a `home-new` or live-banner wait timing out after unlock (tracker-look, tracker-access, tracker-loaded); the timing races at tracker-goalies :246, :302, :307, :540, tracker-situations :133, :239 and tracker-access :156, :171, :203, :222, :253, :310, :341, :357 (lines as of 20/11/2026; match by title if lines moved). "Two open devices do not take control from each other without input" is not waived. Anything else blocks, a console gate tripped by "network connection was lost" included: waiving it is the owner's call.
- For a known shape, compare rates: run the file with `--repeat-each=5` on the head and on the base. Measured baselines: tracker-access 1/120 (27/11), tracker-look 2/195 (12/12). A head rate clearly above the base blocks.
- `--last-failed` is for diagnosis. `--pass-with-no-tests`, `--only-changed`, `--shard`, `--test-list` and `--test-list-invert` can pass with zero tests: triage only, never as evidence that a change works.

## Test rules

- No `waitForTimeout` or fixed sleeps, except to show that nothing happened, with a comment saying why there is nothing to wait on.
- Every assertion must be able to fail. A wrap or geometry test proves at least two rows, in a narrower viewport if needed; a geometry check on an async element waits for it to be visible first.
- Writes are checked in Firestore, not only in the DOM.
- New specs import `test` and `expect` from `./fixtures.js`. A new external URL in the app needs a fixture route, or every test fails. A test that simulates another device uses the takeover helper in `tracker-helpers.js`.
- **360 px is the worst case:** test the combined worst case (two-digit cap, long Greek name, longest counts and labels, all badges) for height, ellipsis and no sideways page scroll, plus landscape when the layout changes.

## Mixed module cache

The service worker (`sw.js`) serves each file network-first with a 3 s fallback, so a phone can run this release's files next to the previous release's. Until releases are versioned:

- No new named imports of new exports: use a namespace import plus `?.` with a fallback.
- New state fields are read with a fallback (`state.writable ?? state.active`).
- New strings degrade to their key names.
- Check every changed module against `git show <previous main>:<path>`; `tests/e2e/mixed-cache.spec.js` is the pattern for a test.

## Codex sandbox

Codex can't bind ports (`listen EPERM`), commit (`.git/index.lock`) or reach the network. It runs `npm test` and `npx playwright test --list`; the controller runs the emulator and e2e suites and commits Codex's work with its trailer. To run e2e while Codex edits a worktree, use a detached second worktree at the commit under test.

## Deploy

- A push to `main` deploys the live site through GitHub Pages within about 30 s. Never push without the owner asking.
- Before any push, check that no game is live (the `games` collection of the live project, `status` per game). Never deploy during a live game.
- After a deploy, every phone opens the tracker and the viewer once on Wi-Fi before the next game.

## Plan ledger

Each plan has a ledger next to it, `docs/superpowers/plans/<plan-file-name>-ledger.md`, written by the controller and committed with each task's merge:

- a header: plan, spec, branch, base SHA;
- one table row per task: tier, implementer model, fix rounds, findings per round by severity (`R0 1I 2M · R1 0`), verified SHA, verify command and test count;
- rulings, one line each: decision, reason, cost if wrong;
- deferred items, one line each, with where they went.

Raw prompts, reports, review output and diffs stay in the git-ignored `.superpowers/sdd/`.
