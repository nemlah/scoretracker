# Exclusion won and the grouped player tile — Design

Date: 12/12/2026
Status: approved by the owner 12/12/2026
Extends: `2026-11-14-man-up-man-down-design.md` (man-up rules) and
`2026-11-19-direction-b-redesign-design.md` (R3 tracker tile). Where this
document and those disagree, this one wins.

## Intent

Drawing an exclusion is a player skill, like scoring. The owner wants
**exclusions won** tracked per player, the way goals are: counted in the game,
summed over the season, shown next to each player's other stats.

The scorekeeper is alone on the pool deck, one-handed, under time pressure.
The new action must be one tap and must not make the tiles harder to hit.
More player stats (penalty won, assists) are likely later, so this round also
sets how the tile grows and makes the data side ready for new event types.

## Goals

1. **One tap credits a player and opens the man-up.** A WON button on each
   player tile replaces "tap MAN-UP" for the common case: it opens the man-up
   (tint, seconds counter) and records which of our players drew the
   exclusion.
2. **Grouped tile.** The tile's buttons are split into attack (GOAL, WON) and
   fouls (EXCL, PEN), visibly separated. Within each group the more frequent
   action sits further left; the attack group comes first.
3. **Exclusions won as a player stat.** Per game (viewer Players tab) and per
   season (Player totals and `stats/{season}`), alongside goals.
4. **Fixable afterwards.** A man-up can be credited, re-credited or
   un-credited in the Events sheet, in live and past games.
5. **Ready for the next stat.** Every reader ignores event types and keeps
   event properties it does not know, so a future stat (a new event type, or
   a new property such as an assist on a goal) needs no separate preparatory
   release.

## Non-goals

- Penalty won and assists. Only their place in the design is set (see
  "Growing the tile").
- A popup after the dock MAN-UP button. The owner picked the tile button.
- Backfilling exclusions won for games played before this release (the
  Events sheet picker allows it by hand; nothing does it automatically).
- Showing exclusions won on the Team tab.

## Anti-goals

- A second tap for the common case (crediting the player who drew the
  exclusion).
- Tiles that get taller, or any button below 48 px at 360 px wide.
- Two records of the same exclusion that can disagree (for example the
  man-up undone but the "won" still counted).
- A release that makes older phones mislabel or lose taps.

## Constraints

- Everything in the base and man-up designs' Constraints still applies
  (static site, no build step, Firestore Spark plan, iOS Safari / Android
  Chrome, Europe/Athens, DD/MM/YYYY, deploy only when no game is live).
- **Mixed module cache.** The service worker is network-first per file with
  a 3 s fallback, so a phone can run some files from this release and some
  from the previous one. No new named imports of new exports (namespace
  import with `?.` and a fallback), new state read with a fallback, new
  strings degrade to their key names. Every changed module is checked
  against the previous main.
- Firestore rules do no event-shape validation; no rules change.
- Games without the man-up marker (`game.situations !== true`; today only
  the ΡΟΗ game of 14/11/2026) have no man-ups and so no exclusions won.

## Approaches considered

| Option | Trade-off |
|---|---|
| A. Player on the `manUp` event, set by a popup after the dock MAN-UP tap | One release (old readers ignore the extra property); one record per exclusion. Costs a second tap on every man-up. |
| B. A separate "exclusion won" event type | Stat independent of man-up tracking. Needs two releases (today unknown types are mislabelled and wipe the journal), and two records that can disagree. Rejected. |
| **C. A WON button on the player tile (chosen by the owner), storing the player on the `manUp` event as in A** | One tap, player known at tap time, one record, one release. Needs a tile re-layout: a fourth button. |

The owner chose C on 12/12/2026 and asked for the attack/foul grouping and
frequency order. Storing the credit on the `manUp` event (A's data model) is
the builder's pick, accepted in the same conversation.

## Design

### Data

- WON writes the same `manUp` event the dock MAN-UP button writes, with
  `playerId` set: `{ id, type: 'manUp', period, ts, playerId }`.
- **Exclusions won** for a player = the number of `manUp` events in periods
  1–4 whose `playerId` is that player. Every such event counts, including one
  the man-up replay ignores (see "A second exclusion during a man-up").
- The dock MAN-UP button stays and writes a `manUp` with no player, as today.
- The "Man-up goal" switch in the Events sheet keeps adding a `manUp` with no
  player. One rule changes (builder's call, 12/12/2026): switching it **off**
  never deletes a credited start. Today it removes a start at exactly
  `goal.ts − 1` (one the switch added). If that start has since been credited,
  switching off keeps it and adds a `manUpEnd` instead, so the exclusion
  stays credited and the man-up counts as played and missed. Switching on
  again removes that end, as today. A phone running the previous
  `situations.js` would still delete the credited start; accepted (needs
  that mixed cache and this exact sequence).
- **The switch never writes a `ts` another man-up start or end already
  has** (builder's call, from the design re-review). A credit edit is a
  `replace`, which moves the event to the end of the `events` array, and the
  replay breaks `ts` ties by array order, so a tie could later flip the
  replay. The switch therefore adds its event at `goal.ts − 1`, or, when a
  `manUp` or `manUpEnd` of the same period already has a `ts` with
  `goal.ts − 1 ≤ ts < goal.ts`, halfway between the latest of those and
  `goal.ts` (for example `goal.ts − 0.5`). Events after the goal never
  count. Real taps have whole-millisecond timestamps, so nothing else lands
  in that gap. If the halfway point is no longer strictly between the two
  (floating-point precision runs out after about a dozen halvings at
  today's timestamps), the switch refuses and the box reverts, as for any
  other refused switch. This covers both a credited start at `goal.ts − 1` (switch off) and
  an orphan end at `goal.ts − 1` (switch on). Every switch change stays one
  `add` or one `remove`, so it remains a single write, older `events.js`
  copies handle it, and no event is moved. Switching on removes the end the
  switch added at whatever `ts` it has; an older `situations.js` looks only
  at `goal.ts − 1`, so on that phone switching on after a fractional end
  adds a start that the end still closes, and the box stays off (no data
  lost; accepted). Likewise an older `situations.js` switching on beside an
  orphan end at `goal.ts − 1` still writes a tied start, as it does today;
  a later credit edit of that start can flip the replay. Accepted: needs
  that mixed cache, an orphan end and a later credit on the same goal. The journal and replay already accept a non-integer
  `ts` (`js/journal.js:22` checks `Number.isFinite`).
- No new event type, no new game field. Old readers already ignore
  `playerId` on a `manUp` (the man-up replay, `playerLines`, the timeline
  filter and the journal's `validEntry` all accept it).
- Deleting a player from the lineup is already refused while they have any
  event (`playerHasEvents`); a credited man-up now counts as one.

### Tap rules (WON)

WON calls the tapper with `('manUp', playerId)`. The tapper accepts it when
the game is live and tracked, the period is 1–4, the player is in the lineup
and not OUT, and it is not a duplicate tap (same type and player within 1 s).
Then, by what is open:

| Open | WON does | Replay result |
|---|---|---|
| nothing | writes the credited `manUp` | opens a man-up |
| a man-down | writes the credited `manUp` | closes the man-down as **stopped**, opens the man-up (existing rule; today only the tap guard blocks it) |
| a man-up | writes the credited `manUp` | the replay ignores it as a start (existing rule); the player is still credited |

The dock MAN-UP button keeps today's guard (only when nothing is open).

**A second exclusion during a man-up.** The second opponent exclusion (6 v 4)
is credited and the open man-up continues as one man-up. If the first start
is later deleted, the replay opens the man-up at the second one, which is
correct.

Undo removes the credited `manUp` like any other last event; everything is
derived, so a man-down it closed reopens.

### Tracker: player tile

```
 7  Papadakis                2  ● ● ○
 [   GOAL   ][ WON ]  ┆  [ EXCL ][ PEN ]
  ─── attack ───          ─── fouls ───
```

- One row of four buttons, so the tile keeps its height. Order: GOAL, WON,
  then EXCL, PEN.
- The two groups are separated by a wider gap and by colour family: attack
  buttons in the team/water family, foul buttons in the existing rope-red
  and pen colours. Text stays high-contrast outdoors.
- GOAL stays the widest button. At 360 px every button is at least 48 px
  wide and its label fits without overflowing (two-digit cap, long Greek
  name, worst-case counts).
- WON is disabled like GOAL/EXCL/PEN (not writable, player OUT) and also
  hidden or disabled when the game is untracked or in the shootout.
- The tile head is unchanged: no exclusions-won count on the tracker. (The
  head has no room at 360 px; the viewer shows the stat.)
- **Goalie tiles:** their ⋯ sheet gains WON, in the same order
  (Goal, Won ┆ Excl, Pen), with the same rules.
- Undo names the credit: "Undo: Exclusion won · #7 Papadakis (Q3)". A man-up
  with no player keeps "Undo: Man-up (Q3)".
- Wide landscape (two tile columns) keeps the same one-row order and
  grouping, with GOAL the widest button.
- In short landscape (≤500 px tall), the tile pane's width determines the
  layout. At `@container grouped-tiles (max-width: 31rem)`, one row would
  leave targets under 44 px wide. This covers every landscape phone up to
  800 px wide and an 844 px phone whose notch insets narrow the pane.
  Attack stacks on the left (GOAL over WON) and fouls on the right (EXCL
  over PEN), with the same group gap and colours. Both rows stay 44 px
  tall, so the tile keeps today's height. Two tiles already slightly
  overflow a 360 px tall screen and the list scrolls, as today.

  ```
   7  Papadakis      2  ● ● ○
   [ GOAL ]  ┆  [ EXCL ]
   [ WON  ]  ┆  [ PEN  ]
  ```

### Growing the tile (rule for later stats)

- The tile row holds at most these four buttons. A fifth action goes behind
  a ⋯ button on the tile (the goalie tile's pattern), not into the row.
- Within each group, buttons are ordered by how often they happen in a game,
  most frequent on the left; the attack group comes first.
- Penalty won would be the first ⋯ action. Assists would most likely be a
  property on the goal event; how they are entered is a later design.

### Tracker: Events sheet

- `manUp` rows get a player picker, like the scorer picker on goal rows:
  "No player" plus the lineup. Changing it writes a `replace` of that event
  with the new `playerId` (or none), through the journal like a scorer change.
- A credited `manUp` row reads "Exclusion won · #7 Papadakis"; an uncredited
  one keeps "Man-up".
- Works on past (final) games too; any edit to a final game recomputes season
  stats, as today.
- A failed credit edit is retried like a failed scorer edit today: after a
  takeover it can overwrite the other tracker's newer credit, or bring back a
  start the other tracker deleted. This is the existing `replace` retry
  behaviour, accepted for credits as it is for scorers.

### Viewer

- **Players tab, game:** a new exclusions-won column. Column order follows
  the tile: Goals, Won ┆ Excl, Pen. A player with only exclusions won
  counts as "has something to show".
- **Players tab, season (Player totals):** the same column, from the stats
  document; the competition scope sums it like the other columns.
- **Timeline:** a credited man-up gets its own line, "Exclusion won · #7
  Papadakis", styled as an attack line (not a foul). Uncredited man-ups,
  man-up ends and man-down ends stay hidden, as today. `model.timeline()` and
  `timelineRows()` keep excluding every `manUp`; the new viewer adds the
  credited lines through a new export read with a fallback, and renders
  them itself (attack glyph, label from a new string key). It never passes
  a `manUp` to `timelineEntry`, because an older `strings.js` falls through
  to the exclusion label and glyph for it. With an older `strings.js` the
  line shows the key name until reload (existing rule). (Builder's call,
  from the design reviews.)
- Games before this release show 0 for every player unless credited by hand.

### Season stats document

`stats/{season}` gains a per-player exclusions-won count, both in each
result's `players` map and in the season `players` totals, so the existing
scope sums work. A stats document written by an older tracker lacks the
field; readers treat a missing count as 0, and the next recount by a new
tracker fills it.

### Tolerant readers (for the next stat)

Today an event type the code does not know is mishandled:

- `js/journal.js`: `validEntry` requires a known type, and `load()` keeps the
  stored journal only if **every** entry is valid, so one unknown type
  empties the whole journal and the phone loses all its pending taps.
- `js/strings.js` `eventLabel` and `timelineEntry`: an unknown type falls
  through to the exclusion label, so an old viewer would show it as
  "Exclusion".

- Every edit path rebuilds an event from scratch (`withPlayer` →
  `makeEvent`, `lastEvent`), so a property this release does not know (for
  example a future assist on a goal) is dropped by a scorer change or Undo.

This release changes every reader so that an unknown event type:

- **journal:** is kept with its entry (any non-empty string type is valid),
  and an entry that is truly invalid is dropped on its own instead of
  emptying the journal;
- **all derivations:** is filtered out **before** any processing, including
  logic that looks only at `period` (the replay's period-change close,
  `hasShootout`, quarter and season results), so it cannot close a situation
  or create shootout fields;
- **viewer:** is left out of the timeline, labels and every count;
- **tracker:** is left out of every count; the Events sheet and Undo show it
  with a neutral label ("Other event") so it can still be deleted or undone;
- **season stats:** changes nothing in the recount.

And an unknown **property** on a known event (builder's call, following the
owner's ask to keep assists in mind): every path that copies or rebuilds an
event (`withPlayer`, `makeEvent` callers, `lastEvent`, Events sheet
`replace`, journal entries) keeps properties it does not know, and the
journal's reconciliation compares the whole event, not only `playerId`.

**Limit.** The tolerance protects phones that have this release's files. A
phone that mixes a later release with a `model.js`/`journal.js` older than
this one can still empty its journal on an unknown type. So a later release
that writes a new type keeps the existing guard: the tapper refuses a type
its own loaded `model.js` does not know (as goalie taps do today,
`js/tracker/taps.js:51`). That guard covers taps only: Undo
(`js/tracker/taps.js:84`) and Events-sheet delete
(`js/tracker/views/events.js:155`) journal whatever event they act on. So
a phone that has **never loaded this release's `journal.js`** can still
empty its journal by undoing or deleting a newer-type event that another
tracker wrote before a takeover. Accepted, as it was for the goalie types:
the service worker only falls back to the newest copy it has fetched, so
this needs a phone that skipped this whole release, then a takeover, then
that Undo or delete. A later type-adding release needs no other
preparatory release.

This release itself writes no new event type or property, so the tolerant
readers are only exercised by tests now. The builder audits every place that
branches on `event.type` or copies an event (model, strings, situations,
goalies, teamStats, viewer, tracker views, taps, journal, repo, recount) and
lists them in the plan.

### Mixed cache: older files on a phone

| Older file | Effect | Accepted |
|---|---|---|
| `taps.js` with new `live.js` | the old tapper lacks the credited man-up flag, so WON stays hidden and the tile keeps the previous three-button layout. The dock MAN-UP still works | yes: no WON on that phone until it reloads |
| `taps.js` or `app.js` with new `repo.js` | `game.events` no longer holds other event types, so the previous tapper cannot undo or retry them. A pending remove of such an event may be confirmed or dropped | yes for this release because nothing writes other types yet. Revisit when a new event type ships |
| `viewer.js` with new `model.js` | a player whose only stat is a credited man-up shows 0 / 0 / 0 because the previous viewer has no Won column | yes, a reload fixes it |
| `situations.js` / `model.js` | credited `manUp` treated as a plain man-up; no Won count; the Man-up goal switch can delete a credited start, and switching on after a fractional end leaves the box off (see Data) | yes |
| `events.js` | no player picker on man-up rows; the switch still works (each change is one `add` or `remove`) | yes |
| `strings.js` | new labels show as key names until reload | yes (existing rule) |
| `journal.js` | accepts `manUp` with a string `playerId` | yes |
| recount in an older tracker | writes the stats document without the Won counts | yes: next new-code recount restores them |
| older viewer | no Won column or timeline line | yes |

## Decided by the owner

- Exclusions won is a player stat, tracked like goals (game and season).
- A WON button on the player tile (option C), one tap.
- Tile buttons grouped into attack (GOAL, WON) and fouls (EXCL, PEN), visibly
  separated, ordered within each group by how often they happen.
- Plan for later stats (penalty won, assists) now.
- The rest of the 12/12/2026 playback ("all ok"): WON during a man-down ends
  it as stopped and opens the man-up in one tap; WON during a man-up credits
  the player and the man-up continues; the dock MAN-UP stays without a popup;
  Events sheet player picker on man-up rows (also on past games); viewer
  game and season columns and a timeline line; earlier games count 0; the
  tolerant-readers change ships in this release; a future fifth action goes
  behind ⋯.
- Narrow landscape (tile pane ≤31 rem): attack column (GOAL over WON)
  beside fouls column (EXCL over PEN), 12/12/2026.

## Left to the builder

- Exact button labels and the viewer column heading (in `js/strings.js`;
  must fit at 360 px), exact colours and the group separator (within the
  constraints above).
- The stats document field name (for example `exclWon`).
- The neutral label wording for unknown event types.
- Whether WON is hidden or disabled in the shootout and in untracked games.
- Test approach. Expected: unit tests for the WON tap rules (each row of the
  table, OUT, duplicate, shootout, untracked), the exclusions-won count
  (including a credit the replay ignores), Undo reopening a man-down, the
  Events sheet replace, season aggregation and scope sums, and every tolerant
  reader with an unknown type (including a stored journal holding one);
  e2e for the tile layout at 360 px portrait and landscape, WON opening the
  man-up and tint, WON during a man-down, the Events sheet picker, and the
  viewer column and timeline line.
