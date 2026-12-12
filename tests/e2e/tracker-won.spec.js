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

// One row, left to right in the order of `boxes` (name -> rect from rects()).
//   min: the least target size, { width, height } (height left out: not checked);
//   align: 'top' (the same top) or 'centre' (the same centre line, for rows that centre shorter buttons), or null;
//   fits: each label fits its button (scrollWidth <= clientWidth) on one line;
//   widest: the name of the button that must be wider than every other one;
//   groupGap: the gap between the second and third button is at least twice the gap between the first and second.
function expectOneRow(boxes, { label = '', min, align = 'top', fits = true, widest = null, groupGap = true }) {
  const entries = Object.entries(boxes);
  for (let n = 1; n < entries.length; n += 1) {
    const [beforeName, before] = entries[n - 1];
    const [name, box] = entries[n];
    expect(before.right, `${label} ${beforeName} before ${name}`).toBeLessThanOrEqual(box.left + 0.5);
  }
  const [, first] = entries[0];
  for (const [name, box] of entries.slice(1)) {
    if (align === 'top') expect(Math.abs(box.top - first.top), `${label} ${name} on the first button's top`).toBeLessThanOrEqual(0.5);
    if (align === 'centre') {
      const centre = rect => (rect.top + rect.bottom) / 2;
      expect(Math.abs(centre(box) - centre(first)), `${label} ${name} on the first button's centre line`).toBeLessThanOrEqual(1);
    }
  }
  for (const [name, box] of entries) {
    expect(box.width, `${label} ${name} width`).toBeGreaterThanOrEqual(min.width);
    if (min.height !== undefined) expect(box.height, `${label} ${name} height`).toBeGreaterThanOrEqual(min.height);
    if (fits) {
      expect(box.scrollWidth, `${label} ${name} label fits`).toBeLessThanOrEqual(box.clientWidth);
      expect(box.lines, `${label} ${name} label on one line`).toBe(1);
    }
  }
  if (widest) {
    for (const [name, box] of entries.filter(([name]) => name !== widest)) {
      expect(boxes[widest].width, `${label} ${widest} wider than ${name}`).toBeGreaterThan(box.width);
    }
  }
  if (groupGap) {
    const [[, a], [, b], [, c]] = entries;
    const inside = b.left - a.right;
    const between = c.left - b.right;
    expect(inside, `${label} gap inside the attack group`).toBeGreaterThan(0);
    expect(between, `${label} gap between the groups`).toBeGreaterThanOrEqual(2 * inside);
  }
}

// The stacked tile: attack on the left (GOAL over WON), fouls on the right (EXCL over PEN), two shared rows, every
// button at least `min` px each way with its label on one line, and a group gap wider than the gap between the rows.
function expectStacked({ goal, won, excl, pen }, { min }) {
  expect(Math.abs(goal.left - won.left), 'GOAL and WON share a column').toBeLessThanOrEqual(1);
  expect(Math.abs(excl.left - pen.left), 'EXCL and PEN share a column').toBeLessThanOrEqual(1);
  expect(goal.right, 'attack column before the foul column').toBeLessThanOrEqual(excl.left - 4);
  expect(goal.bottom, 'GOAL above WON').toBeLessThanOrEqual(won.top + 0.5);
  expect(excl.bottom, 'EXCL above PEN').toBeLessThanOrEqual(pen.top + 0.5);
  expect(Math.abs(goal.top - excl.top), 'GOAL and EXCL share the first row').toBeLessThanOrEqual(0.5);
  expect(Math.abs(won.top - pen.top), 'WON and PEN share the second row').toBeLessThanOrEqual(0.5);
  for (const [name, box] of Object.entries({ goal, won, excl, pen })) {
    expect(box.height, `${name} height`).toBeGreaterThanOrEqual(min);
    expect(box.width, `${name} width`).toBeGreaterThanOrEqual(min);
    expect(box.scrollWidth, `${name} label fits`).toBeLessThanOrEqual(box.clientWidth);
    expect(box.lines, `${name} label on one line`).toBe(1);
  }
  expect(excl.left - goal.right, 'a group gap that is wider than the gap between rows').toBeGreaterThan(won.top - goal.bottom);
}

// The height of tile `cap` as the previous live.js would draw every tile (no grouping, no WON), measured with every
// tile changed, so a taller grouped neighbour in the same grid row cannot stretch the measured tile.
const legacyHeight = (page, cap) => page.locator('[data-testid="tiles"]').evaluate((list, cap) => {
  for (const row of list.querySelectorAll('.tile-actions--grouped')) {
    row.classList.remove('tile-actions--grouped');
    row.style.gridTemplateColumns = '';
  }
  for (const won of list.querySelectorAll('[data-testid="tile-won"]')) won.remove();
  return list.querySelector(`[data-testid="tile"][data-cap="${cap}"]`).getBoundingClientRect().height;
}, cap);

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
    // Left to right: GOAL, WON, EXCL, PEN, all on one row (the same top).
    expectOneRow({ goal, won, excl, pen }, { label: `#${cap}`, min: { width: 48, height: 48 }, widest: 'goal' });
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

  // The grouped row is no taller than the three-button row it replaces (every tile with the grouping and WON taken off).
  const grouped = (await tile(page, 13).boundingBox()).height;
  expect(grouped).toBeCloseTo(await legacyHeight(page, 13), 0);
});

test('narrow landscape 667 x 375 stacks GOAL over WON beside EXCL over PEN', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await openSeeded(page, { events: [{ id: 'x1', type: 'excl', period: 1, ts: Date.now() - 30000, playerId: 'p2' }] });
  const [goal, won, excl, pen] = await rects(tile(page, 5), ROW);
  expectStacked({ goal, won, excl, pen }, { min: 44 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(667);
  // Cap 5 shares its grid row with cap 2, and a grid row is as tall as its tallest tile. So both heights below are taken
  // with every tile changed the same way: no tile in the row can stretch cap 5 to hide a height change.
  const withWon = await tile(page, 5).evaluate(el => el.getBoundingClientRect().height);
  // WON adds no height: the tiles are as tall with every WON taken out of the DOM (the grouped layout kept).
  const without = await page.locator('[data-testid="tiles"]').evaluate(list => {
    const won = [...list.querySelectorAll('[data-testid="tile-won"]')];
    const parents = won.map(el => [el, el.parentNode, el.nextSibling]);
    won.forEach(el => el.remove());
    const height = list.querySelector('[data-testid="tile"][data-cap="5"]').getBoundingClientRect().height;
    for (const [el, parent, next] of parents) parent.insertBefore(el, next);
    return height;
  });
  expect(withWon).toBe(without);
  // And it is the height of the three-button layout it replaces: every tile without its grouping and WON.
  expect(withWon).toBe(await legacyHeight(page, 5));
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
  expectStacked({ goal, won, excl, pen }, { min: 44 });
  expect(pen.right, 'inside the tile pane, clear of the right notch').toBeLessThanOrEqual(844 - 47 + 0.5);
});

// The last case narrows the tile pane with an 11 px inset on each side to 498 px, just over the 31rem (496 px) where the
// row stacks: the narrowest one-row tile, where GOAL must still be the widest and Exclusion must still fit.
for (const [width, height, inset] of [[900, 400, 0], [844, 390, 0], [844, 390, 11]]) {
  test(`wide landscape ${width} x ${height}${inset ? ` with ${inset} px insets` : ''} keeps one row, in order, GOAL widest, with the groups apart`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openSeeded(page, {});
    if (inset) {
      await page.evaluate(px => {
        document.body.style.setProperty('--safe-l', `${px}px`);
        document.body.style.setProperty('--safe-r', `${px}px`);
      }, inset);
    }
    const [goal, won, excl, pen] = await rects(tile(page, 5), ROW);
    expectOneRow({ goal, won, excl, pen }, { min: { width: 44, height: 44 }, widest: 'goal' });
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
  expectOneRow({ goal, won, excl, pen }, { label: 'sheet', min: { width: 48 } });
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
  await expect(page.getByTestId('period-next')).not.toHaveText('Q1');

  await seed('games/g1', {
    opponent: 'Seeded FC', date: '2026-11-01', season: '2026-27', status: 'live', period: 1, lineup, events: [],
  });
  // The shootout snapshot also had WON disabled and GOAL enabled: wait until the untracked Q1 game is on screen.
  await expect(page.getByTestId('period-next')).toHaveText('Q1');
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
    // This live.js renders WON and hides it because the tapper cannot credit (the previous UI had no WON at all).
    await expect(tile(page, 5).getByTestId('tile-won')).toHaveCount(1);
    await expect(tile(page, 5).getByTestId('tile-won')).toBeHidden();
    await expect(tile(page, 5).locator('.tile-actions')).not.toHaveClass(/tile-actions--grouped/);
    await expect(tile(page, 5).locator('.tile-actions .btn:visible')).toHaveCount(3);
    const [goal, excl, pen] = await rects(tile(page, 5), ['tile-goal', 'tile-excl', 'tile-pen']);
    expectOneRow({ goal, excl, pen }, { min: { width: 0 }, align: null, fits: false, groupGap: false });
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
    // The previous stylesheet centres EXCL and PEN in the row, so the row is checked by the centre line, not the top.
    expectOneRow({ goal, won, excl, pen }, { min: { width: 44 }, align: 'centre', fits: false, groupGap: false });
    const tileBox = await tile(page, 5).boundingBox();
    expect(pen.right).toBeLessThanOrEqual(tileBox.x + tileBox.width);
    await tile(page, 5).getByTestId('tile-won').click();
    await expect.poll(eventTypes).toEqual(['manUp']);
  });
});
