import { execSync } from 'node:child_process';
import { test, expect } from './fixtures.js';
import { aggregateSeason, seasonFor, todayIso } from '../../js/model.js';
import { closeAll, consoleProblems, cssColour, noSideScroll, open, resetAll, seed, tab } from './helpers.js';
import { formatConsoleProblem } from './tracker-helpers.js';
import { isFirestoreChannelLoss } from './network-noise.js';

const SEASON = seasonFor(todayIso());
const roster = [
  { id: 'p5', name: 'Alexiou', cap: 5, archived: false },
  { id: 'p13', name: 'Παπαδημητρόπουλος', cap: 13, archived: false },
];
const lineup = roster.map(({ id, name, cap }) => ({ playerId: id, name, cap }));
let clock = 1000;
const ev = (type, period, playerId) => ({
  id: `e${clock}`, type, period, ts: (clock += 10), ...(playerId ? { playerId } : {}),
});
const game = (id, events, competition = 'league') => ({
  id, opponent: 'Opponent FC', date: '2026-11-08', season: SEASON, status: 'final', period: 4,
  situations: true, competition, lineup, events,
});
const credits = () => [
  ev('manUp', 1, 'p13'), ev('manUp', 1, 'p5'), ev('goal', 1, 'p5'), ev('manUp', 2, 'p13'),
];
const seedStats = list => seed(`stats/${SEASON}`, aggregateSeason(list, roster));
const seasonWon = (page, name) => page.getByTestId('season-row').filter({ hasText: name }).getByTestId('season-won');

async function openGame(page, events) {
  await seed('games/g1', game('g1', events));
  await open(page, '#/game/g1');
}

async function openPlayers(page) {
  await open(page);
  await expect(page.getByTestId('result-row')).not.toHaveCount(0);
  await tab(page, 'players').click();
}

let problems;
test.beforeEach(async ({ page }) => {
  problems = consoleProblems(page, { ignore: isFirestoreChannelLoss, format: formatConsoleProblem });
  await resetAll();
  await seed('team/main', { roster });
});
test.afterEach(() => {
  expect(problems).toEqual([]);
});
test.afterAll(closeAll);

test('the players table shows exclusions won after Goals', async ({ page }) => {
  await openGame(page, credits());
  await tab(page, 'players').click();
  const table = page.getByRole('table', { name: 'Our players' });
  await expect(table.locator('th')).toHaveText(['Player', 'Goals', 'Won', 'Excl.', 'Pen.']);
  await expect(table.locator('[data-cap="5"]').getByTestId('player-won')).toHaveText('1');
  const onlyWon = table.locator('[data-cap="13"]');
  await expect(onlyWon.getByTestId('player-won')).toHaveText('2');
  await expect(onlyWon.locator('td.num')).toHaveText(['0', '2', '0', '0']);
  await expect(table.locator('th').nth(3)).toHaveCSS('border-left-style', 'solid');
  await expect(onlyWon.getByTestId('player-excl')).toHaveCSS('border-left-style', 'solid');
});

test('a credited man-up has its own timeline line', async ({ page }) => {
  await openGame(page, [
    ev('manUp', 1), ev('manUpEnd', 1), ev('oppGoal', 1), ev('manUp', 1, 'p5'), ev('goal', 1, 'p13'),
  ]);
  const rows = page.getByTestId('timeline-item');
  await expect(rows).toHaveCount(3);
  const won = rows.nth(1);
  await expect(won).toHaveAttribute('data-side', 'us');
  await expect(won.getByTestId('tl-name')).toHaveText('#5 Alexiou');
  await expect(won.getByTestId('tl-won')).toHaveText('Exclusion won');
  const icon = won.locator('.tl-mid .tl-icon.tl-icon--won');
  await expect(icon).toHaveText('W');
  await expect(icon).toHaveCSS('background-color', await cssColour(page.getByTestId('tl-manup'), 'backgroundColor'));
  await expect(won).not.toHaveClass(/tl-goal/);
  await expect(won.getByTestId('tl-score')).toHaveCount(0);
  await expect(page.getByTestId('tl-score')).toHaveText(['1–1', '0–1']);
  await expect(page.getByTestId('tl-quarter')).toHaveText('Q1 1–1');
});

test('season totals show Won; a stats document without exclWon shows 0', async ({ page }) => {
  const stats = aggregateSeason([game('g1', credits())], roster);
  await seed(`stats/${SEASON}`, stats);
  await openPlayers(page);
  const table = page.getByRole('table', { name: 'Player totals' });
  await expect(table.locator('th')).toHaveText(['Player', 'Games', 'Goals', 'Won', 'Excl.', 'Pen.']);
  await expect(seasonWon(page, 'Παπαδημητρόπουλος')).toHaveText('2');
  await expect(table.locator('th').nth(4)).toHaveCSS('border-left-style', 'solid');
  await expect(table.locator('tbody tr').first().locator('td').nth(4)).toHaveCSS('border-left-style', 'solid');

  for (const row of [stats, ...stats.results]) {
    for (const player of Object.values(row.players)) delete player.exclWon;
  }
  await seed(`stats/${SEASON}`, stats);
  await expect(table.getByTestId('season-won')).toHaveText(['0', '0']);
});

test('the competition scope sums Won', async ({ page }) => {
  await seedStats([
    game('g1', credits()), game('g2', [ev('manUp', 1, 'p13')]), game('g3', credits(), 'cup'),
  ]);
  await openPlayers(page);
  const won = seasonWon(page, 'Παπαδημητρόπουλος');
  await expect(won).toHaveText('5');
  await page.getByTestId('scope-select').selectOption('league');
  await expect(won).toHaveText('3');
});

test('360 px: the players table has no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const final = game('g1', credits());
  await seedStats([final]);
  await seed('games/g1', final);
  await openPlayers(page);
  await expect(seasonWon(page, 'Παπαδημητρόπουλος')).toBeVisible();
  const totals = page.getByRole('table', { name: 'Player totals' });
  await expect(totals.locator('th:last-child')).toHaveCSS('padding-right', '12px');
  await expect(totals.getByTestId('season-row').filter({ hasText: 'Παπαδημητρόπουλος' }).locator('td:last-child'))
    .toHaveCSS('padding-right', '12px');
  await expect.poll(async () => (await noSideScroll(page)).scroll).toBeLessThanOrEqual(360);
  await tab(page, 'results').click();
  await page.getByTestId('result-link').click();
  await expect(page.getByTestId('tl-won').first()).toBeVisible();
  await expect.poll(async () => (await noSideScroll(page)).scroll).toBeLessThanOrEqual(360);
  await tab(page, 'players').click();
  const row = page.getByTestId('player-row').filter({ hasText: 'Παπαδημητρόπουλος' });
  await expect(row.getByTestId('player-won')).toBeVisible();
  const players = page.getByRole('table', { name: 'Our players' });
  await expect(players.locator('th:last-child')).toHaveCSS('padding-right', '12px');
  await expect(row.locator('td:last-child')).toHaveCSS('padding-right', '12px');
  await expect.poll(async () => (await noSideScroll(page)).scroll).toBeLessThanOrEqual(360);
});

test.describe('mixed cache', () => {
  test.use({ serviceWorkers: 'block' });

  test('with the previous model.js the viewer shows Won 0 and no credited line', async ({ page }) => {
    const body = execSync('git show d7d5581:js/model.js', { encoding: 'utf8', maxBuffer: 1 << 20 });
    await page.route('**/js/model.js', route => route.fulfill({ contentType: 'text/javascript', body }));
    await openGame(page, credits());
    await expect(page.getByTestId('timeline-item')).toHaveCount(1);
    await expect(page.getByTestId('tl-score')).toHaveText('1–0');
    await expect(page.getByTestId('tl-won')).toHaveCount(0);
    await tab(page, 'players').click();
    await expect(page.getByTestId('player-row').filter({ hasText: 'Alexiou' }).getByTestId('player-won')).toHaveText('0');
  });
});
