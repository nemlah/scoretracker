import { execSync } from 'node:child_process';
import { test, expect } from './fixtures.js';
import { closeAll, get, resetAll, seed } from './helpers.js';
import {
  CODE, HOME_URL, SERVER_WAIT, collectProblems, unlockTracker, waitForTrackerControl,
} from './tracker-helpers.js';

// The WON button on the player tile (credits an exclusion won), the grouped attack / foul layout, the goalie sheet
// entry and Undo. A game is always seeded straight to the server and opened through Home.
const PREVIOUS = 'd7d5581';
const previous = path => execSync(`git show ${PREVIOUS}:${path}`, { encoding: 'utf8', maxBuffer: 1 << 20 });
const serve = (page, path, body, type) => page.route(`**/${path}*`, route => route.fulfill({ contentType: type, body }));

const LONG = 'Παπαδημητρόπουλος';
const roster = [
  { id: 'p2', name: 'Papadakis', cap: 2, archived: false },
  { id: 'p5', name: 'Alexiou', cap: 5, archived: false },
  { id: 'p7', name: 'Georgiou', cap: 7, archived: false },
];
const lineup = roster.map(player => ({ playerId: player.id, name: player.name, cap: player.cap }));

let problems;
test.beforeEach(async ({ page }) => {
  problems = [];
  collectProblems(page, problems);
  await resetAll();
  await seed('secrets/editCode', { code: CODE });
});
test.afterEach(() => {
  expect(problems).toEqual([]);
});
test.afterAll(closeAll);

const tile = (page, cap) => page.locator(`[data-testid="tile"][data-cap="${cap}"]`);
const band = page => page.getByTestId('situation-band');
const gameEvents = async () => (await get('games/g1')).events;
const eventTypes = async () => (await gameEvents()).map(event => event.type);
// Viewport coordinates of each test id inside `scope` (a page or a locator).
const rects = (scope, ids) => Promise.all(ids.map(id => scope.getByTestId(id).evaluate(el => {
  const r = el.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(el);
  // The label's line boxes: more than one means it wrapped inside its button.
  const lines = new Set([...range.getClientRects()].map(line => Math.round(line.top))).size;
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, lines };
})));
const ROW = ['tile-goal', 'tile-won', 'tile-excl', 'tile-pen'];

async function openSeeded(page, game, rosterEntries = roster) {
  await seed('team/main', { roster: rosterEntries, currentGameId: 'g1' });
  await seed('games/g1', {
    opponent: 'Seeded FC', date: '2026-11-01', season: '2026-27', status: 'live', period: 1, lineup, events: [], situations: true, ...game,
  });
  await page.goto(HOME_URL);
  await unlockTracker(page);
  await page.getByTestId('home-resume').click();
  await expect(page.getByTestId('score-us')).toBeVisible();
}

test('WON opens the man-up and credits the player', async ({ page }) => {
  await openSeeded(page, {});
  await expect(band(page)).toBeHidden();
  await tile(page, 5).getByTestId('tile-won').click();
  await expect(band(page)).toHaveAttribute('data-state', 'manUp');
  await expect(page.getByTestId('undo')).toContainText('Exclusion won');
  await expect(page.getByTestId('undo')).toHaveText('Undo: Exclusion won · #5 Alexiou (Q1)');
  await expect.poll(gameEvents).toMatchObject([{ type: 'manUp', playerId: 'p5', period: 1 }]);
});

test('WON during a man-down ends it and opens the man-up; Undo brings the man-down back', async ({ page }) => {
  const excl = { id: 'x1', type: 'excl', period: 1, ts: Date.now() - 30000, playerId: 'p2' };
  await openSeeded(page, { events: [excl] });
  await expect(band(page)).toHaveAttribute('data-state', 'manDown');
  await tile(page, 5).getByTestId('tile-won').click();
  await expect(band(page)).toHaveAttribute('data-state', 'manUp');
  await expect.poll(eventTypes).toEqual(['excl', 'manUp']);
  expect((await gameEvents())[1].playerId).toBe('p5');
  await expect(page.getByTestId('undo')).toBeEnabled();
  await page.getByTestId('undo').click();
  await expect(band(page)).toHaveAttribute('data-state', 'manDown');
  await expect.poll(eventTypes).toEqual(['excl']);
});

test('the grouped tile at 360 x 740 keeps one row of four 48 px targets, with a wider gap between the groups', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const base = Date.now() - 60000;
  const goals = Array.from({ length: 12 }, (_, n) => ({ id: `g${n}`, type: 'goal', period: 1, ts: base + n, playerId: 'p13' }));
  const foul = (id, type, ts, playerId) => ({ id, type, period: 1, ts: base + ts, playerId });
  await openSeeded(page, {
    lineup: [
      { playerId: 'p2', name: 'Papadakis', cap: 2 },
      { playerId: 'p13', name: LONG, cap: 13 },
      { playerId: 'p12', name: LONG, cap: 12 },
    ],
    events: [
      ...goals,
      foul('f1', 'excl', 100, 'p13'), foul('f2', 'pen', 200, 'p13'),
      foul('o1', 'excl', 300, 'p12'), foul('o2', 'pen', 400, 'p12'), foul('o3', 'excl', 500, 'p12'),
    ],
  });
  await expect(tile(page, 13).getByTestId('tile-goals')).toHaveText('12');
  await expect(tile(page, 12).getByTestId('tile-out')).toBeVisible();
  await expect(tile(page, 13).getByTestId('tile-won')).toBeEnabled();
  await expect(tile(page, 12).getByTestId('tile-won')).toBeDisabled();
  await expect(tile(page, 13).locator('.tile-actions')).toHaveClass(/tile-actions--grouped/);

  const heights = [];
  for (const cap of [2, 13, 12]) {
    const [goal, won, excl, pen] = await rects(tile(page, cap), ROW);
    const label = `#${cap}`;
    // Left to right: GOAL, WON, EXCL, PEN, all on one row (the same top).
    expect(goal.right, `${label} GOAL before WON`).toBeLessThanOrEqual(won.left + 0.5);
    expect(won.right, `${label} WON before EXCL`).toBeLessThanOrEqual(excl.left + 0.5);
    expect(excl.right, `${label} EXCL before PEN`).toBeLessThanOrEqual(pen.left + 0.5);
    for (const other of [won, excl, pen]) expect(Math.abs(other.top - goal.top), `${label} one top`).toBeLessThanOrEqual(0.5);
    for (const [name, box] of Object.entries({ goal, won, excl, pen })) {
      expect(box.width, `${label} ${name} width`).toBeGreaterThanOrEqual(48);
      expect(box.height, `${label} ${name} height`).toBeGreaterThanOrEqual(48);
      expect(box.scrollWidth, `${label} ${name} label fits`).toBeLessThanOrEqual(box.clientWidth);
      expect(box.lines, `${label} ${name} label on one line`).toBe(1);
    }
    expect(goal.width, `${label} GOAL is the widest`).toBeGreaterThan(Math.max(won.width, excl.width, pen.width));
    const inside = won.left - goal.right;
    const between = excl.left - won.right;
    expect(inside, `${label} gap inside the attack group`).toBeGreaterThan(0);
    expect(between, `${label} gap between the groups`).toBeGreaterThanOrEqual(2 * inside);
    heights.push((await tile(page, cap).boundingBox()).height);
  }
  // The badges do not change the tile's height, and the name is cut by its ellipsis on one line.
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(0.5);
  const name = await tile(page, 13).locator('.tile-name').evaluate(el => {
    const style = getComputedStyle(el);
    return { cut: el.scrollWidth > el.clientWidth, ellipsis: style.textOverflow === 'ellipsis', lines: el.getBoundingClientRect().height / parseFloat(style.lineHeight) };
  });
  expect(name.cut, 'the long name is cut').toBe(true);
  expect(name.ellipsis, 'with an ellipsis').toBe(true);
  expect(name.lines, 'on one line').toBeLessThan(1.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(360);

  // The grouped row is no taller than the three-button row it replaces (the same tile with the grouping taken off).
  const grouped = (await tile(page, 13).boundingBox()).height;
  const ungrouped = await tile(page, 13).evaluate(el => {
    const row = el.querySelector('.tile-actions');
    row.classList.remove('tile-actions--grouped');
    row.style.gridTemplateColumns = '';
    el.querySelector('[data-testid="tile-won"]').hidden = true;
    return el.getBoundingClientRect().height;
  });
  expect(grouped).toBeCloseTo(ungrouped, 0);
});

test('narrow landscape 667 x 375 stacks GOAL over WON beside EXCL over PEN', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await openSeeded(page, { events: [{ id: 'x1', type: 'excl', period: 1, ts: Date.now() - 30000, playerId: 'p2' }] });
  const [goal, won, excl, pen] = await rects(tile(page, 5), ROW);
  expect(Math.abs(goal.left - won.left), 'GOAL and WON share a column').toBeLessThanOrEqual(1);
  expect(Math.abs(excl.left - pen.left), 'EXCL and PEN share a column').toBeLessThanOrEqual(1);
  expect(goal.right, 'attack column before the foul column').toBeLessThanOrEqual(excl.left - 4);
  expect(goal.bottom, 'GOAL above WON').toBeLessThanOrEqual(won.top + 0.5);
  expect(excl.bottom, 'EXCL above PEN').toBeLessThanOrEqual(pen.top + 0.5);
  expect(Math.abs(goal.top - excl.top), 'GOAL and EXCL share the first row').toBeLessThanOrEqual(0.5);
  expect(Math.abs(won.top - pen.top), 'WON and PEN share the second row').toBeLessThanOrEqual(0.5);
  for (const [name, box] of Object.entries({ goal, won, excl, pen })) {
    expect(box.height, `${name} height`).toBeGreaterThanOrEqual(44);
    expect(box.width, `${name} width`).toBeGreaterThanOrEqual(44);
    expect(box.scrollWidth, `${name} label fits`).toBeLessThanOrEqual(box.clientWidth);
    expect(box.lines, `${name} label on one line`).toBe(1);
  }
  expect(excl.left - goal.right, 'a group gap that is wider than the gap between rows').toBeGreaterThan(won.top - goal.bottom);
  // WON adds no height: the tile is as tall as the same tile with WON taken out of the DOM.
  const withWon = await tile(page, 5).evaluate(el => el.getBoundingClientRect().height);
  const without = await tile(page, 5).evaluate(el => {
    el.querySelector('[data-testid="tile-won"]').remove();
    return el.getBoundingClientRect().height;
  });
  expect(withWon).toBe(without);
  // And it is the height of the three-button layout it replaces: the grouping taken off as well.
  const ungrouped = await tile(page, 5).evaluate(el => {
    const row = el.querySelector('.tile-actions');
    row.classList.remove('tile-actions--grouped');
    row.style.gridTemplateColumns = '';
    return el.getBoundingClientRect().height;
  });
  expect(withWon).toBe(ungrouped);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(667);
});

// An 844 x 390 phone has a notch on each short edge (47 px here, as in tracker-look.spec.js): its tiles are as narrow as a
// 667 px phone's, and four 44 px targets no longer fit one row, so the tile stacks as it does there.
test('844 x 390 with a notch on each side stacks the tile, and every button is a 44 px target', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openSeeded(page, {});
  await page.evaluate(() => {
    document.body.style.setProperty('--safe-l', '47px');
    document.body.style.setProperty('--safe-r', '47px');
  });
  const [goal, won, excl, pen] = await rects(tile(page, 5), ROW);
  expect(Math.abs(goal.left - won.left), 'GOAL and WON share a column').toBeLessThanOrEqual(1);
  expect(Math.abs(excl.left - pen.left), 'EXCL and PEN share a column').toBeLessThanOrEqual(1);
  expect(goal.bottom, 'GOAL above WON').toBeLessThanOrEqual(won.top + 0.5);
  expect(excl.bottom, 'EXCL above PEN').toBeLessThanOrEqual(pen.top + 0.5);
  expect(goal.right, 'attack column before the foul column').toBeLessThanOrEqual(excl.left - 4);
  for (const [name, box] of Object.entries({ goal, won, excl, pen })) {
    expect(box.width, `${name} width`).toBeGreaterThanOrEqual(44);
    expect(box.height, `${name} height`).toBeGreaterThanOrEqual(44);
    expect(box.lines, `${name} label on one line`).toBe(1);
  }
  expect(pen.right, 'inside the tile pane, clear of the right notch').toBeLessThanOrEqual(844 - 47 + 0.5);
});

for (const [width, height] of [[900, 400], [844, 390]]) {
  test(`wide landscape ${width} x ${height} keeps one row, in order, with the groups apart`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openSeeded(page, {});
    const [goal, won, excl, pen] = await rects(tile(page, 5), ROW);
    expect(goal.right).toBeLessThanOrEqual(won.left + 0.5);
    expect(won.right).toBeLessThanOrEqual(excl.left + 0.5);
    expect(excl.right).toBeLessThanOrEqual(pen.left + 0.5);
    for (const other of [won, excl, pen]) expect(Math.abs(other.top - goal.top), 'one top').toBeLessThanOrEqual(0.5);
    for (const [name, box] of Object.entries({ goal, won, excl, pen })) {
      expect(box.height, `${name} height`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${name} width`).toBeGreaterThanOrEqual(44);
      expect(box.scrollWidth, `${name} label fits`).toBeLessThanOrEqual(box.clientWidth);
      expect(box.lines, `${name} label on one line`).toBe(1);
    }
    expect(excl.left - won.right).toBeGreaterThanOrEqual(2 * (won.left - goal.right));
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(width);
  });
}

test('the goalie sheet credits the goalie', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openSeeded(page, {
    lineup: [{ playerId: 'g1', name: 'Nikolaou', cap: 1, goalie: true }, { playerId: 'p5', name: 'Alexiou', cap: 5 }],
  });
  await tile(page, 1).getByTestId('tile-more').click();
  const sheet = page.getByTestId('goalie-more-sheet');
  await expect(sheet).toBeVisible();
  const [goal, won, excl, pen] = await rects(sheet, ['more-goal', 'more-won', 'more-excl', 'more-pen']);
  expect(goal.right).toBeLessThanOrEqual(won.left + 0.5);
  expect(won.right).toBeLessThanOrEqual(excl.left + 0.5);
  expect(excl.right).toBeLessThanOrEqual(pen.left + 0.5);
  for (const other of [won, excl, pen]) expect(Math.abs(other.top - goal.top), 'one top').toBeLessThanOrEqual(0.5);
  for (const box of [goal, won, excl, pen]) {
    expect(box.width).toBeGreaterThanOrEqual(48);
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
  }
  expect(excl.left - won.right).toBeGreaterThanOrEqual(2 * (won.left - goal.right));
  await sheet.getByTestId('more-won').click();
  await expect(sheet).toBeHidden();
  await expect(band(page)).toHaveAttribute('data-state', 'manUp');
  await expect(page.getByTestId('undo')).toHaveText('Undo: Exclusion won · #1 Nikolaou (Q1)');
  await expect.poll(gameEvents).toMatchObject([{ type: 'manUp', playerId: 'g1' }]);
});

test('WON is disabled in the shootout, in an untracked game, and for a read-only device', async ({ page }) => {
  await openSeeded(page, { period: 'SO', lineup: [...lineup, { playerId: 'g1', name: 'Nikolaou', cap: 1, goalie: true }] });
  await expect(tile(page, 5).getByTestId('tile-won')).toBeVisible();
  await expect(tile(page, 5).getByTestId('tile-won')).toBeDisabled();
  // The other three stay as they are in the shootout, so the disabled WON is the rule and not a dead tile.
  await expect(tile(page, 5).getByTestId('tile-goal')).toBeEnabled();
  await tile(page, 1).getByTestId('tile-more').click();
  await expect(page.getByTestId('more-won')).toBeDisabled();
  await expect(page.getByTestId('more-goal')).toBeEnabled();
  await page.getByTestId('goalie-more-close').click();
  expect(await eventTypes()).toEqual([]);

  await seed('games/g1', {
    opponent: 'Seeded FC', date: '2026-11-01', season: '2026-27', status: 'live', period: 1, lineup, events: [],
  });
  await expect(tile(page, 5).getByTestId('tile-won')).toBeDisabled();
  await expect(tile(page, 5).getByTestId('tile-goal')).toBeEnabled();

  await seed('games/g1', {
    opponent: 'Seeded FC', date: '2026-11-01', season: '2026-27', status: 'live', period: 1, lineup, events: [], situations: true,
  });
  await expect(tile(page, 5).getByTestId('tile-won')).toBeEnabled();
  await waitForTrackerControl();
  await seed('control/tracker', { activeUid: 'another-device' });
  await expect(page.getByTestId('takeover-banner')).toBeVisible();
  await expect(tile(page, 5).getByTestId('tile-won')).toBeDisabled();
});

test.describe('mixed cache', () => {
  test.use({ serviceWorkers: 'block' });

  test('with the previous taps.js there is no WON and the three-button layout', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await serve(page, 'js/tracker/taps.js', previous('js/tracker/taps.js'), 'text/javascript');
    await openSeeded(page, {});
    await expect(tile(page, 5).getByTestId('tile-won')).toBeHidden();
    await expect(tile(page, 5).locator('.tile-actions')).not.toHaveClass(/tile-actions--grouped/);
    await expect(tile(page, 5).locator('.tile-actions .btn:visible')).toHaveCount(3);
    const [goal, excl, pen] = await rects(tile(page, 5), ['tile-goal', 'tile-excl', 'tile-pen']);
    expect(goal.right).toBeLessThanOrEqual(excl.left + 0.5);
    expect(excl.right).toBeLessThanOrEqual(pen.left + 0.5);
    // The dock MAN-UP still writes its (uncredited) man-up.
    await page.getByTestId('situation').click();
    await expect(band(page)).toHaveAttribute('data-state', 'manUp');
    await expect.poll(gameEvents, { timeout: SERVER_WAIT }).toHaveLength(1);
    const [event] = await gameEvents();
    expect(event.type).toBe('manUp');
    expect(event.playerId ?? null).toBeNull();
    await expect(page.getByTestId('undo')).toHaveText('Undo: Man-up (Q1)');
  });

  test('with the previous tracker.css the four buttons stay on one row', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await serve(page, 'css/tracker.css', previous('css/tracker.css'), 'text/css');
    await openSeeded(page, {});
    await expect(tile(page, 5).getByTestId('tile-won')).toBeVisible();
    const [goal, won, excl, pen] = await rects(tile(page, 5), ROW);
    expect(goal.right).toBeLessThanOrEqual(won.left + 0.5);
    expect(won.right).toBeLessThanOrEqual(excl.left + 0.5);
    expect(excl.right).toBeLessThanOrEqual(pen.left + 0.5);
    // The previous stylesheet centres EXCL and PEN in the row, so the row is checked by the centre line, not the top.
    for (const other of [won, excl, pen]) {
      expect(Math.abs((other.top + other.bottom) / 2 - (goal.top + goal.bottom) / 2), 'one row').toBeLessThanOrEqual(1);
    }
    for (const box of [goal, won, excl, pen]) expect(box.width).toBeGreaterThanOrEqual(44);
    const tileBox = await tile(page, 5).boundingBox();
    expect(pen.right).toBeLessThanOrEqual(tileBox.x + tileBox.width);
    await tile(page, 5).getByTestId('tile-won').click();
    await expect.poll(eventTypes).toEqual(['manUp']);
  });
});
