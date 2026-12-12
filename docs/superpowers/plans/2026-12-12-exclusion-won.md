# Exclusion Won Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A one-tap WON button on each player tile credits the player who drew an exclusion and opens the man-up. Exclusions won is counted per game and per season, can be corrected in the Events sheet, and every reader tolerates event types and properties it does not know.

**Architecture:**
- The credit is a `playerId` on the existing `manUp` event, with no new type.
- Pure logic changes in `js/model.js`, `js/situations.js`, `js/journal.js`, `js/tracker/taps.js` and `js/strings.js`, each with unit tests.
- `js/repo.js` `gameData()` becomes the single filter that keeps unknown event types out of every derivation, and puts them in a new `otherEvents` field.
- The tile, the Events sheet and the viewer read the new exports and strings through namespaces with fallbacks, and each has e2e tests, including tests on a mixed cache.

**Tech Stack:** Vanilla ES modules, no build step; Firebase JS SDK 12.19.0; `node --test` (unit and emulator tests); Playwright 1.64.1 (e2e); Firebase emulators.

**Spec:** `docs/superpowers/specs/2026-12-12-exclusion-won-design.md`. Read it before any task: it holds the reasons, the accepted mixed-cache effects and the owner's decisions.

## Global Constraints

- Branch `exclusion-won` in a worktree off `main` at `d7d5581`. The spec and this plan are committed first on the branch.
- **Mixed module cache** (from the spec):
  - A new export of an existing module is read through a namespace import with `?.` and a fallback. No new named imports of new exports.
  - An existing export keeps its signature. A changed return shape may only add fields.
  - A new string is read outside `strings.js` as `strings.hasString?.(key) === true ? t(key) : '<English>'`. Inside `strings.js` it is used directly.
  - New state is read with a fallback: `game.otherEvents ?? []` and `ctx.tapper?.creditsManUp === true`.
  - No new files under `js/` or `css/`, so the service worker `SHELL` list does not change.
  - Compare every changed module against `git show d7d5581:<path>`.
- **Mixed-cache e2e pattern:** `test.use({ serviceWorkers: 'block' })`, then `execSync('git show d7d5581:<path>', { encoding: 'utf8', maxBuffer: 1 << 20 })` served with `page.route` before navigating (see `tests/e2e/mixed-cache.spec.js`). Every such test asserts an observable fallback.
- No change to `firestore.rules`.
- **`instrumentRepo` anchors:** `tests/e2e/helpers.js` string-matches these lines in `js/repo.js`. Keep them verbatim:
  - `cb(data, { fromCache, hasPendingWrites });` (line 139)
  - `async listGames() {` (line 227)
  - `updateGameInfo(gameId, info) {` (line 352)
- **Field and key names** (fixed here so tasks agree):
  - stat field `exclWon`;
  - game field `otherEvents`;
  - tapper flag `creditsManUp`;
  - model exports `splitEvents` and `timelineRowsWithCredits`;
  - CSS class `tile-actions--grouped`;
  - test ids `tile-won`, `more-won`, `ev-won`, `player-won`, `season-won`, `tl-won`.
- **Test rules, all tasks:**
  - No `waitForTimeout`, except in a "nothing happened" check that has a comment saying why there is nothing to wait on.
  - Every assertion must be able to fail on `d7d5581`.
  - Writes are checked in Firestore, not only in the DOM.
  - New e2e specs import `./fixtures.js`.
- **360 px worst case:** new tracker UI is tested at 360 × 740 with a two-digit cap and a long Greek name (for example `#13 Παπαδημητρόπουλος`), with no sideways page scroll.
- **Commands:**
  - Unit: `npm test`.
  - Emulator: `PATH=/opt/homebrew/opt/openjdk@21/bin:$PATH npm run test:emu`.
  - One e2e file: `PATH=/opt/homebrew/opt/openjdk@21/bin:$PATH npx firebase emulators:exec --only firestore,auth --project demo-scoretracker "playwright test tests/e2e/<file> --reporter=list"`.
  - Full e2e: `PATH=/opt/homebrew/opt/openjdk@21/bin:$PATH npm run test:e2e -- --reporter=list`. The extra args are ignored, so read the list reporter's output.
- **Routing** (owner override of 12/12/2026, see memory `routing-global-config`):
  - **Tasks 1–5, 7 and 8 (Codex).** Codex `gpt-6.3-astra` at effort `high` implements them through the companion `task --write`, in the task's worktree. Codex runs `npm test`, plus `npx playwright test --list` for e2e files.
  - **What Codex can't do.** It can't commit or bind ports. The controller runs emulator and e2e tests, sends failures back as fix rounds, and commits with `Co-Authored-By: GPT-6.3 Astra (Codex) <noreply@openai.com>`.
  - **Task 6 (tile layout).** Needs a browser to measure, so it goes to a Sonnet implementer (`effort: high`). Sonnet runs every test itself, commits with its own trailer, and gets the full Sonnet dispatch checklist.
  - **Reviews:**
    - Sonnet (`high`) reviews the code Codex writes.
    - Codex (`high`, read-only) reviews Task 6.
    - Gemini is the second reviewer on high-tier tasks.
    - The final branch review is Opus plus Gemini.
  - **Fix-round log.** Record the fix rounds for each task in the ledger. The owner wants to compare Codex's code quality.
- **Order:**
  - Tasks 1–5 touch separate files and run in parallel, at most 3 Codex runs at once (Plus allowance).
  - Tasks 6, 7 and 8 start after 1–5 are merged and can run in parallel.
  - The controller merges one task at a time and runs `npm test` after each merge.

## Review Focus

1. **A phone mixing releases.** An older `taps.js`, `tracker.css`, `strings.js`, `model.js` or `events.js` beside new files gives the accepted outcomes in the spec's table: no WON, key names, no Won column. Never a lost tap, a crash or a taller tile. Tests in Tasks 6, 7 and 8.
2. **Two WON taps within a second.** On the same player the second is a duplicate and refused. On two different players (6 v 4) both are credited. Tests in Task 4.
3. **Toggling the Man-up goal switch.** Turning it off and on again on a credited man-up returns to the starting events. No two man-up starts or ends ever share a `ts`, and the credited start is never deleted. Test in Task 3.
4. **Undo after a WON that ended a man-down.** The man-down reopens and the band shows it again. Tests in Task 4 (replay) and Task 6 (UI).
5. **Crediting in a final game.** The season stats document's `exclWon` for that player changes after the recount, and the Player totals tab shows it. Test in Task 7.

## Event audit (spec, "Tolerant readers")

An audit on 12/12/2026 found 91 places that branch on `event.type` or `period`, or copy or rebuild an event, in 12 files. Each is handled as follows.

| Where | What it does | Handled by |
|---|---|---|
| `model.js`: `deriveScore`, `hasShootout`, `playerLines`, `foulOutIds`, `latestNewGoal`, `timelineRows`, `isDuplicateTap`, `gameResult` | branch on type or period | the `gameData` filter (Task 2) gives them known types only |
| `model.js`: `withPlayer`, `lastEvent`, `timeline` | copy events | keep every property (Task 1) |
| `model.js`: `makeEvent` | builds new events | none needed: a new event has no unknown properties |
| `situations.js`: replay; `manUpSwitch` | branch on type and period; build new events | filtered input (Task 2); the switch rule (Task 3) |
| `goalies.js`: replay; `inGoalSwitch` | branch on type; the `{ ...correction }` copy | filtered input; the copy already keeps properties |
| `teamStats.js`: `goalFlow`, `gameTeamStats` | branch on type and period | filtered input |
| `viewer.js`: `quarterGoals`, the shootout check, `EVENT_LINES`/`EVENT_ICONS`, `timelineName`/`timelineItem` | branch on type and period | filtered input; credited `manUp` rows (Task 8) |
| `strings.js`: `eventLabel`, `timelineEntry` | branch on type | `eventLabel` (Task 5). `timelineEntry` only gets `timeline()` events, which never include `manUp` |
| `journal.js`: `validEntry`, `copyEntry`, `record` | check type; copy entries | tolerant (Task 2); the copies already spread |
| `repo.js`: `gameData`, `newerGameId`, `deleteGame` | read game documents | `gameData` splits (Task 2). The other two compare only dates and order |
| `taps.js`: `tap`, `undo`, `retryFailed` | branch on type; rebuild | Task 4 |
| `events.js`: `groupEvents`, `buildRow`, `onGoalie`, `onScorer`, `onAddUnknown` | branch on type and period; rebuild | Task 7 (rebuilds go through `withPlayer`) |
| `live.js`: fouls, `hasShootout`, Undo | branch on type and period | filtered input; Undo (Task 6) |
| `games.js`: `hasShootout` | period | filtered input |
| `app.js:399`, `app.js:441`, `recovery.js:23`, `lineup.js:96` | failed-entry labels; reconcile; delete guard | `eventLabel` (Task 5); combined arrays (Task 2) |

---

### Task 1: Model — event split, property-preserving copies, exclusions won

Tier: high (season stats document format). Implementer: Codex.

**Files:**
- Modify: `js/model.js`. Change `withPlayer` (186), `playerLines` (204), `scoringLines` (220), `lastEvent` (224), `timeline` and `timelineRows` (260–289), `seasonRow` and `sumLines` (424–460).
- Create: `tests/unit/model.exclWon.test.js`

**Interfaces:**
- Produces:
  - `splitEvents(events: unknown[]) → { known: Event[], other: object[] }`. `known` holds the items whose `type` is in `EVENT_TYPES`, in order. `other` holds every other non-null object, in order. Anything else is dropped.
  - `withPlayer(event, playerId)` returns a copy that keeps every property. It sets `playerId` when `playerId != null` and deletes it otherwise.
  - `lastEvent(events)` keeps today's choice (latest `ts`, a tie goes to the later array entry) and returns a copy that keeps every property.
  - `playerLines` lines gain `exclWon: number`: the count of `manUp` events in periods 1–4 whose `playerId` is the player.
  - `scoringLines` keeps a line when `goals + soGoals + excl + pens + (exclWon ?? 0) > 0`.
  - `seasonRow(game, names).players[id]` gains `exclWon`.
  - `sumLines(rows).players[id]` gains `exclWon`, summed as `exclWon ?? 0`.
  - `timelineRowsWithCredits(events)` has the same shape as `timelineRows`, plus every credited `manUp` (a string `playerId`, period 1–4) placed in its period's group in display order (newest first, ties as in `timeline`). A credited event has no `score` and changes no score or `goals` count. A period with only credited events still gets a group.
  - `timeline` and `timelineRows` are unchanged: they still exclude every `manUp`.

- [ ] **Step 1: Write the failing tests** in `tests/unit/model.exclWon.test.js`:

```js
test('splitEvents keeps known types in order and moves the rest to other', () => {
  const g = { id: 'g', type: 'goal', period: 1, ts: 1 };
  const x = { id: 'x', type: 'assist', period: 1, ts: 2 };
  const m = { id: 'm', type: 'manUp', period: 1, ts: 3, playerId: 'a' };
  assert.deepEqual(splitEvents([g, x, null, m]), { known: [g, m], other: [x] });
});
test('withPlayer keeps unknown properties and does not mutate', () => {
  const e = { id: 'g', type: 'goal', period: 1, ts: 5, playerId: 'a', assist: 'b' };
  assert.deepEqual(withPlayer(e, 'c'), { ...e, playerId: 'c' });
  assert.equal(Object.hasOwn(withPlayer(e, null), 'playerId'), false);
  assert.equal(withPlayer(e, null).assist, 'b');
  assert.equal(e.playerId, 'a');
});
test('lastEvent returns a copy with unknown properties', () => { /* latest has assist: 'b'; result !== input, deepEqual input */ });
test('playerLines counts exclusions won from credited man-ups in periods 1-4', () => {
  // lineup a, b; events: manUp a Q1, manUp a Q2 (a second start while one is open), manUp (no player) Q1,
  // manUpEnd with playerId a Q1, manUp a period 'SO'
  // → a.exclWon === 2, b.exclWon === 0
});
test('scoringLines keeps a player whose only stat is an exclusion won', () => { /* … */ });
test('seasonRow and sumLines carry exclWon; a stored row without it counts 0', () => {
  // seasonRow(game with one credited manUp for a).players.a.exclWon === 1
  // sumLines([{ players: { a: { name, goals: 0, excl: 0, pens: 0 } } }, rowWithExclWon1]).players.a.exclWon === 1
});
test('timelineRowsWithCredits adds credited man-ups without changing scores', () => {
  // Q1: goal ts 1, credited manUp ts 2, oppGoal ts 3, uncredited manUp ts 4; Q2: credited manUp only
  // → Q2 group exists with goals {us:0, them:0}; Q1 events in order [oppGoal, manUp(credited), goal];
  //   scores equal timelineRows' scores; the uncredited manUp is absent; the manUp has no score
});
test('timelineRows still excludes every manUp', () => { /* the credited one too */ });
test('a credited man-up counts as a player event', () => {
  assert.equal(playerHasEvents([{ id: 'm', type: 'manUp', period: 1, ts: 1, playerId: 'a' }], 'a'), true);
});
```

- [ ] **Step 2:** Run `npm test`. The new tests fail: `splitEvents` and `timelineRowsWithCredits` are not exported, and `exclWon` is undefined. `playerHasEvents` already passes; it pins existing behaviour.
- [ ] **Step 3:** Implement the Interfaces above in `js/model.js`.
  - `timelineRowsWithCredits` and `timeline` share one internal builder that takes the inclusion predicate. The score walk skips non-goal events, as today.
  - `makeEvent` is unchanged.
- [ ] **Step 4:** Run `npm test`. All pass, existing model tests included.
- [ ] **Step 5:** The controller commits `js/model.js tests/unit/model.exclWon.test.js` with the message `feat(model): exclusions won count, event split, property-preserving copies`.

### Task 2: Unknown event types on the data path — journal, repo, reconcile

Tier: high (journal persistence). Implementer: Codex. The controller runs the emulator test.

**Files:**
- Modify:
  - `js/journal.js` at `validEntry` (14–24), `load` (40–58) and `reconcile` (88–109);
  - `js/repo.js` at `gameData` (111–116);
  - `js/tracker/app.js:441`;
  - `js/tracker/recovery.js:23`;
  - `js/tracker/views/lineup.js:96`.
- Test: `tests/unit/journal.test.js`, `tests/emulator/repo.test.js`

**Interfaces:**
- Consumes: `model.splitEvents` (Task 1) through the existing namespace import in `repo.js`. The fallback when it is absent is filtering by `model.EVENT_TYPES`.
- Produces:
  - Every game object from the repo has `events` (known types, after `uniqueEvents`) and `otherEvents` (the rest, the same objects).
  - The journal's `validEntry` accepts any non-empty string `type`.
  - `load` drops invalid entries one by one.
  - `reconcile` confirms a `replace` only when the server event equals the entry's event, property for property, with key order ignored.
  - `remember()` still stores the raw array, so `versionsOf` covers other-type events.

- [ ] **Step 1: Write the failing tests.**
  - In `journal.test.js`, replace `entries of every event type load; an unknown type still empties the journal` (line 18) with:
    - `a stored entry with an unknown event type is kept`;
    - `one invalid stored entry is dropped and the valid ones are kept` (an entry missing `gameId` beside a valid one, so 1 entry loads).
  - Add `reconcile confirms a replace only when the whole event matches`:
    - the entry is a replace of `{…, playerId: 'a', assist: 'b'}`;
    - a server event with `playerId: 'a'` and no `assist` makes it `failed`;
    - a server event with the same properties in another key order makes it `confirmed`.
  - In `tests/emulator/repo.test.js`, add `a game read keeps unknown-type events out of events and in otherEvents`. Seed a game whose `events` hold a goal and `{ id: 'x1', type: 'futureType', period: 'SO', ts: 5 }`. The watched game then has 1 event and `otherEvents` holds `x1`. `removeEvent` of `x1` removes it on the server.
- [ ] **Step 2:** Run `npm test`. The new journal tests fail. The controller runs the emulator suite: the new repo test fails because `otherEvents` is undefined.
- [ ] **Step 3: Implement.**
  - `journal.js` no longer imports `EVENT_TYPES`.
  - `gameData` returns `{ ...data, events: known, otherEvents: other }`. The early return for a non-array `events` is unchanged.
  - `app.js:441` and `recovery.js:23` pass `[...(game.events ?? []), ...(game.otherEvents ?? [])]` to `journal.reconcile`.
  - `lineup.js:96` uses the same combined array, so a player with any event, of any type, can't be deleted.
- [ ] **Step 4:** Run `npm test` and the emulator suite. Both pass.
- [ ] **Step 5:** The controller commits with the message `feat(journal,repo): keep unknown event types, filter them out of derivations`.

### Task 3: Man-up goal switch — keep credited starts, never tie a timestamp

Tier: high (state replay). Implementer: Codex.

**Files:**
- Modify: `js/situations.js:82-104` (`manUpSwitch`)
- Test: `tests/unit/situations.test.js`

**Interfaces:**
- `manUpSwitch(game, goalId, on, id)` keeps its signature and still returns `null` or one `{ op: 'add'|'remove', event }`.
- The **window** of a goal is `goal.ts − 1 ≤ ts < goal.ts`, among the `manUp` and `manUpEnd` events of the goal's period.
- **on:**
  - If a `manUpEnd` in the window closed a man-up in the replay, remove it. With several, remove the one with the latest `ts`.
  - Otherwise add a `manUp` with no player at the placement `ts`.
- **off:**
  - If the scored start is in the window and has no `playerId`, remove it.
  - Otherwise add a `manUpEnd` at the placement `ts`.
- **Placement `ts`:**
  - `goal.ts − 1` when the window is empty;
  - otherwise `(latest + goal.ts) / 2`, where `latest` is the highest `ts` in the window;
  - return `null` unless `latest < placement < goal.ts`.

- [ ] **Step 1: Write the failing tests.** Every game is tracked, with a goal `g` at `ts 1000` in Q1.
  - `switch off keeps a credited start at goal.ts-1 and adds an end at 999.5`
  - `switch off removes an uncredited start anywhere in the window` (starts at `999` and at `999.5`)
  - `switch off adds an end at 999 when the credited start is earlier` (start at `500`)
  - `switch on removes the end that closed the man-up at a fractional ts` (credited start `999`, end `999.5`)
  - `switch on beside an orphan end at 999 adds the start at 999.5`
  - `events after the goal or in another period do not move the placement` (a `manUp` at `1001`; a Q2 `manUpEnd` at `999`, so placement is `999`)
  - `the switch refuses when the halfway point is not strictly between`: `const latest = 1000 - 2 ** -43;` (one ulp below 1000). An orphan end at `latest`, switch on, returns `null`.
  - `off, on, off, on on a credited man-up returns to the start events with no repeated ts` (Review Focus 3). Apply each returned op to the events. At every step, no two `manUp`/`manUpEnd` share a `ts`, and the credited start is still there.
- [ ] **Step 2:** Run `npm test`. The new tests fail and the existing `manUpSwitch` tests still pass.
- [ ] **Step 3:** Implement the rules above in `js/situations.js`. No import from `model.js`; keep the module free of that cycle.
- [ ] **Step 4:** Run `npm test`. All pass.
- [ ] **Step 5:** The controller commits with the message `fix(situations): the man-up goal switch keeps credited starts and never ties a ts`.

### Task 4: Tapper — credited man-up taps

Tier: high (tap rules and journal). Implementer: Codex.

**Files:**
- Modify: `js/tracker/taps.js` at `tap` (40–74), `undo` (76–88), `retryFailed` (93–110) and the returned object (133)
- Test: `tests/unit/taps.test.js`

**Interfaces:**
- `tap('manUp', playerId)` with a non-null `playerId` is a **credited man-up**. It is accepted when:
  - the game is live and tracked and the period is 1–4;
  - the player is in the lineup and not OUT (`playerLines`);
  - it is not a duplicate (`isDuplicateTap`).
- It is accepted whatever is open. The event is `makeEvent('manUp', period, playerId, now)`, and it is journalled and sent like any tap.
- `tap('manUp')` without a player keeps today's guard (only when nothing is open). `manUpEnd` and `manDownEnd` still force `playerId = null`.
- `undo()` picks `lastEvent([...game.events, ...(game.otherEvents ?? [])])`.
- `retryFailed` looks up server versions in the same combined array.
- The returned object gains `creditsManUp: true`.

- [ ] **Step 1: Write the failing tests:**
  - `WON writes a credited manUp when nothing is open`: the event has `type: 'manUp'` and `playerId: 'a'`, the journal has an `add`, and `repo.addEvent` was called.
  - `WON during a man-down writes the credited manUp; the replay closes the man-down as stopped`
  - `WON during a man-up writes another credited manUp`
  - `the uncredited MAN-UP is still refused while anything is open`
  - `WON is refused for an OUT player, a player not in the lineup, the shootout, an untracked game, and the same player within 1 s`
  - `WON on two different players within 1 s writes both` (Review Focus 2)
  - `undo after a WON that ended a man-down removes it and the man-down is open again` (Review Focus 4)
  - `undo picks the latest event across events and otherEvents`
  - `retryFailed resends a failed remove of an other-type event that the server still holds`
  - `the tapper reports creditsManUp`
- [ ] **Step 2:** Run `npm test`. The new tests fail.
- [ ] **Step 3:** Implement the Interfaces above.
- [ ] **Step 4:** Run `npm test`. All pass.
- [ ] **Step 5:** The controller commits with the message `feat(taps): credited man-up taps; undo and retry see other event types`.

### Task 5: Strings — labels for credits and other events

Tier: medium. Implementer: Codex.

**Files:**
- Modify: `js/strings.js` (the English table, and `eventLabel` at 418–428)
- Test: `tests/unit/strings.test.js`

**Interfaces:**
- New keys, exact text:

| Key | Text |
|---|---|
| `wonButton` | `Won` |
| `wonFor` | `Exclusion won by {name}` |
| `exclWonNamed` | `Exclusion won · #{cap} {name}` |
| `otherEvent` | `Other event` |
| `colWon` | `Won` |
| `tlExclWonSr` | `Exclusion won` |
| `tlWonIcon` | `W` |
| `evWonPlayer` | `Exclusion won by` |
| `evNoPlayer` | `No player` |

- `eventLabel(event, lineup)`:
  - a `manUp` with a `playerId` gives `exclWonNamed`, or `unknownPlayer` when the player is not in the lineup;
  - a `manUp` with no player keeps `Man-up`;
  - a type not in `['goal','excl','pen','oppGoal','manUp','manUpEnd','manDownEnd','save','penSave','gkIn']` gives `otherEvent`. Keep this list local, with no new import.
- `timelineEntry` is unchanged.

- [ ] **Step 1: Write the failing tests:**
  - `eventLabel names a credited man-up` (gives `Exclusion won · #7 Papadakis`);
  - `eventLabel keeps Man-up without a player`;
  - `eventLabel labels an unknown type as Other event`;
  - `the new keys exist` (each `hasString(key) === true` and has the text above).
- [ ] **Step 2:** Run `npm test`. The new tests fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test`. All pass.
- [ ] **Step 5:** The controller commits with the message `feat(strings): exclusion won and other event labels`.

### Task 6: Tracker tile — WON button, grouped layout, goalie sheet, Undo

Tier: medium (UI), Sonnet `effort: high`. Copy the Sonnet dispatch checklist into the dispatch.

**Files:**
- Modify:
  - `js/tracker/views/live.js`: the field tile (128–152), `update` (163–191), `openMore` (78–90), `renderGame` (≈420–485);
  - `css/tracker.css`: after 420, and the landscape blocks at 788–893.
- Create: `tests/e2e/tracker-won.spec.js`

**Interfaces:**
- Consumes:
  - `ctx.tapper.creditsManUp` (Task 4);
  - strings `wonButton`, `wonFor` (Task 5), read through `hasString` with fallbacks;
  - `isTracked` from `situations.js` (already imported in `live.js`).
- **Credits on.** With `ctx.tapper?.creditsManUp === true`:
  - the field tile's `.tile-actions` holds GOAL, WON, EXCL, PEN in that order, with the extra class `tile-actions--grouped`;
  - the WON button is `btn btn--won`, `data-testid="tile-won"`, and its click is `ctx.tapper.tap('manUp', player.playerId)`.
- **Credits off.** WON is `hidden`, there is no grouped class, and today's three-button layout and rules apply unchanged.
- **The button's state:**
  - WON is disabled when `!writable || line.out || !tracked || period ∉ 1–4`. This is decided here: disabled, not hidden, so the layout never moves in the shootout.
  - `tile.update` gets one more trailing parameter, `canCredit`.
- **Fallback layout for an older stylesheet.** The grouped row carries `style="grid-template-columns: var(--tile-won-cols, repeat(4, minmax(0, 1fr)))"`, so with the previous `tracker.css` the four buttons stay on one row.
- **Goalie ⋯ sheet.** `more-won` (`choose('manUp')`) sits between `more-goal` and `more-excl`, with the same credits flag and the same disabled rule. Its row also gets `tile-actions--grouped`.
- **Undo.** Undo reads `lastEvent([...events, ...(current.otherEvents ?? [])])`. The label comes from `eventLabel`, so with the new `strings.js` a credited man-up reads `Undo: Exclusion won · #7 Papadakis (Q3)`.
- **CSS, for `.tile-actions--grouped` only.** The existing selectors stay untouched, because a previous `live.js` still uses them.
  - Portrait sets `--tile-won-cols` so GOAL is the widest column.
  - The gap between WON and EXCL is at least twice the gap inside a group.
  - WON is in the team/water colour family, and its text keeps high contrast.
  - Wide landscape keeps one row.
  - Narrow landscape (`max-height: 500px` and `max-width: 800px`) is a 2 × 2 grid: GOAL above WON, EXCL above PEN, rows `2.75rem`, and GOAL and WON at `min-height: 2.75rem`.

- [ ] **Step 1: Write the failing e2e tests** in `tests/e2e/tracker-won.spec.js`:
  - `WON opens the man-up and credits the player`: the band has `data-state="manUp"`, the Firestore event is a `manUp` with that `playerId`, and the Undo text contains `Exclusion won`.
  - `WON during a man-down ends it and opens the man-up`. Then Undo, and the band is back on man-down (Review Focus 4).
  - `the grouped tile at 360 x 740` (worst-case fixture):
    - the button x order is GOAL < WON < EXCL < PEN, and all four share one top;
    - each button is at least 48 px wide and 48 px tall, and its `scrollWidth ≤ clientWidth`;
    - the WON→EXCL gap is at least 2 × the GOAL→WON gap;
    - `document.documentElement.scrollWidth ≤ 360`.
  - `narrow landscape 667 x 375 stacks GOAL over WON beside EXCL over PEN`: positions are checked, each button is at least 44 px tall, and the tile height equals the same tile's height with `tile-won` removed from the DOM.
  - `wide landscape 900 x 400 keeps one row`.
  - `the goalie sheet credits the goalie`.
  - `WON is disabled in the shootout`.
  - Mixed cache: `with the previous taps.js there is no WON and the three-button layout`. Serve `git show d7d5581:js/tracker/taps.js`. Then `tile-won` is hidden, and the dock MAN-UP still writes a `manUp`.
  - Mixed cache: `with the previous tracker.css the four buttons stay on one row`.
- [ ] **Step 2:** Run the file. The tests fail because there is no `tile-won`.
- [ ] **Step 3:** Implement the Interfaces above.
- [ ] **Step 4:** Run the file, then `tracker-live.spec.js`, `tracker-look.spec.js`, `tracker-situations.spec.js`, `tracker-goalies.spec.js` and `mixed-cache.spec.js`. All pass.
- [ ] **Step 5:** Sonnet commits with the message `feat(tracker): WON on the player tile, grouped attack and foul buttons`.

### Task 7: Events sheet — man-up player picker and other-event rows

Tier: medium. Implementer: Codex. The controller runs the e2e.

**Files:**
- Modify: `js/tracker/views/events.js` at `scorerOptions` (51–61), `onScorer` (≈205–220), `buildRow` (≈245–300), `syncRow` and `update` (≈420–445)
- Test: `tests/e2e/tracker-events.spec.js`

**Interfaces:**
- Consumes:
  - `withPlayer`, which keeps properties (Task 1);
  - `eventLabel`, and the strings `evWonPlayer` and `evNoPlayer` read with fallbacks (Task 5);
  - `game.otherEvents ?? []` (Task 2);
  - `manUpSwitch` (Task 3).
- The sheet lists `[...current.events, ...(current.otherEvents ?? [])]`.
- **`manUp` rows** get a select, `data-testid="ev-won"` and `aria-label` `evWonPlayer`:
  - the options are `evNoPlayer` and then the lineup by cap. A credited player who is no longer in the lineup still shows as `unknownPlayer`, as the scorer picker does;
  - a change writes a `replace` with `withPlayer(event, value || null)` through the same journal and repo path as a scorer change, in live and final games;
  - a change to a final game recounts the season as today.
- **Other-type rows** have the `otherEvent` label, no icon, no picker, and only Delete.
- `scorerOptions` takes the label of the first option as a parameter, so goal rows keep `scorerUnknown`.

- [ ] **Step 1: Write the failing e2e tests:**
  - `credit a man-up from the Events sheet`: in Firestore the event has `playerId`, and the row reads `Exclusion won · #…`. Then pick `No player`, and in Firestore the event has no `playerId` key.
  - `crediting in a final game updates the season stats` (Review Focus 5): `stats/{season}.players[id].exclWon` goes from 0 to 1.
  - `an unknown event type shows as Other event and can be deleted` (seeded `{ type: 'futureType' }`): the row text is `Other event`, and after Delete the event is gone from Firestore.
  - `switching Man-up goal off on a credited start keeps the credit` (seeded credited start at goal.ts − 1): Firestore then holds the start with its `playerId` and a `manUpEnd` at `goal.ts − 0.5`.
  - Mixed cache: `with the previous events.js the man-up goal switch still works`. Serve `git show d7d5581:js/tracker/views/events.js`. There is no `ev-won`, and toggling the switch writes one event.
- [ ] **Step 2:** The controller runs the file. The new tests fail.
- [ ] **Step 3:** Implement the Interfaces above.
- [ ] **Step 4:** The controller runs the file and `tracker-situations.spec.js`. Both pass.
- [ ] **Step 5:** The controller commits with the message `feat(events): credit or un-credit a man-up; list other event types`.

### Task 8: Viewer — Won columns and credited timeline lines

Tier: medium. Implementer: Codex. The controller runs the e2e.

**Files:**
- Modify:
  - `js/viewer.js`: `playersSection` (731–752), `timelinePanel` and `timelineItem` (798–870), `totalsTable` (1116–1130);
  - `css/viewer.css` (the column group separator and `.tl-icon--won`).
- Create: `tests/e2e/viewer-won.spec.js`

**Interfaces:**
- Consumes:
  - `model.timelineRowsWithCredits` (Task 1) through the existing namespace import, with the fallback `timelineRows(game.events)`;
  - strings `colWon`, `tlExclWonSr` and `tlWonIcon`, read with the fallbacks `Won`, `Exclusion won` and `W`.
- **Game players table.** The columns are Player, Goals, Won, Excl., Pen.
  - Won is `line.exclWon ?? 0` in a `td` with `data-testid="player-won"`.
  - The Excl. header and cells start a group with a visible left rule.
- **Season Player totals.** The columns are Player, Games, Goals, Won, Excl., Pen, with `player.exclWon ?? 0` in `data-testid="season-won"` and the same group rule.
- **Credited timeline line.** For a `manUp` event, `timelineItem` returns a viewer-built row and never calls `timelineEntry`:
  - the row is `data-testid="timeline-item"` with `data-side="us"`;
  - the name line is `#cap name`;
  - the event line is `tlExclWonSr`, carrying `data-testid="tl-won"`;
  - the middle is a `tl-icon tl-icon--won` box with the `tlWonIcon` glyph, styled in the attack family, not the foul red;
  - it has no `tl-goal` class and no score.

- [ ] **Step 1: Write the failing e2e tests** in `tests/e2e/viewer-won.spec.js`:
  - `the players table shows exclusions won after Goals`: the header order is checked, `player-won` holds the right counts, and a player whose only stat is a Won shows a row.
  - `a credited man-up has its own timeline line`: the row text contains `Exclusion won` and the name. The uncredited man-up has no row. Scores are unchanged.
  - `season totals show Won; a stats document without exclWon shows 0`
  - `the competition scope sums Won`
  - `360 px: the players table has no sideways scroll`
  - Mixed cache: `with the previous model.js the viewer shows Won 0 and no credited line`. Serve `git show d7d5581:js/model.js`. The page renders and there are no console errors.
- [ ] **Step 2:** The controller runs the file. The tests fail.
- [ ] **Step 3:** Implement the Interfaces above.
- [ ] **Step 4:** The controller runs the file, then `viewer.spec.js`, `viewer-scope.spec.js` and `viewer-look.spec.js`. All pass.
- [ ] **Step 5:** The controller commits with the message `feat(viewer): exclusions won columns and timeline line`.

### Final

- [ ] The controller runs `npm test`, the emulator suite and the full e2e suite on the branch head. Any failure is judged against the WebKit waiver list in memory `e2e-known-flakes`.
- [ ] Final branch review: Opus plus Gemini, in parallel. Their findings go in the ledger.
- [ ] The session-log note goes to `docs/session-log.md` (mechanic), with the fix rounds for each task and implementer.
