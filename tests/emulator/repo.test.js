import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  collection, disableNetwork, doc, enableNetwork, getDocFromCache, getDocFromServer, getDocs, setDoc, Timestamp, updateDoc, waitForPendingWrites,
} from 'firebase/firestore';
import { makeEvent, withPlayer } from '../../js/model.js';
import { makeClient, testEnv } from './helpers.js';

const roster = [
  { id: 'a', name: 'Alexiou', cap: 5, archived: false },
  { id: 'b', name: 'Papadakis', cap: 2, archived: false },
];
const lineup = [{ playerId: 'a', name: 'Alexiou', cap: 11 }];
const gameInput = { opponent: 'Rivals', date: '2026-11-08', lineup, roster };
const gameInfo = { opponent: 'Rivals', date: '2026-11-08', season: '2026-27' };
let clientNumber = 0;
const client = () => makeClient(`repo-${++clientNumber}`);
const read = async (db, path) => (await getDocFromServer(doc(db, path))).data();

async function activeClient() {
  const result = await client();
  await result.repo.unlock(result.uid, 'AB12CD');
  return result;
}

async function createGame(repo, input = gameInput) {
  const result = repo.createGame(input);
  assert.equal(typeof result.id, 'string');
  assert.ok(result.done instanceof Promise);
  await result.done;
  return result.id;
}

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'secrets/editCode'), { code: 'AB12CD' });
  });
});

test('unlock rejects a wrong code with permission-denied and leaves control untouched', async () => {
  const { db, uid, repo } = await client();
  await assert.rejects(repo.unlock(uid, 'ZZZZZZ'), { code: 'permission-denied' });
  assert.equal(await read(db, 'control/tracker'), undefined);
  assert.equal(await read(db, `editors/${uid}`), undefined);
});

test('unlock with the right code makes this uid the active tracker', async () => {
  const { db, uid } = await activeClient();
  const control = await read(db, 'control/tracker');
  const editor = await read(db, `editors/${uid}`);
  assert.equal(control.activeUid, uid);
  assert.ok(control.claimedAt instanceof Timestamp);
  assert.equal(editor.code, 'AB12CD');
  assert.ok(editor.claimedAt instanceof Timestamp);
});

test('createGame writes a live game, sets team.currentGameId and roster caps', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo);
  const game = await read(db, `games/${id}`);
  const team = await read(db, 'team/main');
  assert.equal(game.opponent, 'Rivals');
  assert.equal(game.date, '2026-11-08');
  assert.equal(game.season, '2026-27');
  assert.equal(game.status, 'live');
  assert.equal(game.situations, true);
  assert.equal(game.period, 1);
  assert.deepEqual(game.lineup, lineup);
  assert.deepEqual(game.events, []);
  assert.ok(game.createdAt instanceof Timestamp);
  assert.ok(game.updatedAt instanceof Timestamp);
  assert.equal(team.currentGameId, id);
  assert.equal(team.roster.find(player => player.id === 'a').cap, 11);
  assert.equal(team.roster.find(player => player.id === 'b').cap, 2);
  assert.ok(team.updatedAt instanceof Timestamp);
});

test('add, replace, remove events round-trip; unknown-scorer goal has no playerId field', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo);
  const event = makeEvent('goal', 1, null, 1000, 'goal-1');
  await repo.addEvent(id, event);
  await repo.addEvent(id, event);
  let game = await read(db, `games/${id}`);
  assert.deepEqual(game.events, [event]);
  assert.equal('playerId' in game.events[0], false);
  const other = makeEvent('oppGoal', 1, null, 2000, 'goal-2');
  await repo.addEvent(id, other);
  const replacement = withPlayer(event, 'a');
  await repo.replaceEvent(id, event, replacement);
  game = await read(db, `games/${id}`);
  assert.deepEqual(game.events, [other, replacement]);
  await repo.removeEvent(id, replacement);
  await repo.removeEvent(id, other);
  assert.deepEqual((await read(db, `games/${id}`)).events, []);
});

test('createGame takes an explicit season and otherwise follows the date', async () => {
  const { db, repo } = await activeClient();
  const explicit = await createGame(repo, { ...gameInput, season: '2025-26' });
  assert.equal((await read(db, `games/${explicit}`)).season, '2025-26');
  const derived = await createGame(repo);
  assert.equal((await read(db, `games/${derived}`)).season, '2026-27');
});

test('updateGameInfo changes opponent, date and season and nothing else; inactive trackers are refused', async () => {
  const first = await activeClient();
  const id = await createGame(first.repo);
  const event = makeEvent('goal', 1, 'a', 1000, 'goal-1');
  await first.repo.addEvent(id, event);
  await first.repo.updateGameInfo(id, { opponent: 'Harbour WPC', date: '2026-07-01', season: '2025-26' });
  const game = await read(first.db, `games/${id}`);
  assert.equal(game.opponent, 'Harbour WPC');
  assert.equal(game.date, '2026-07-01');
  assert.equal(game.season, '2025-26');
  assert.equal(game.status, 'live');
  assert.deepEqual(game.events, [event]);
  assert.deepEqual(game.lineup, lineup);

  const second = await activeClient();
  await assert.rejects(first.repo.updateGameInfo(id, { opponent: 'X', date: '2026-07-02', season: '2025-26' }), { code: 'permission-denied' });
  assert.equal((await read(second.db, `games/${id}`)).opponent, 'Harbour WPC');
});

test('endGame repoints currentGameId to the newest game when a newer one exists', async () => {
  const { db, repo } = await activeClient();
  const older = await createGame(repo, { ...gameInput, date: '2026-11-01' });
  const newest = await createGame(repo, { ...gameInput, date: '2026-11-10' });
  await repo.endGame(newest);
  assert.equal((await read(db, 'team/main')).currentGameId, newest);
  // Reopening the older game points the team at it; ending it again goes back to the newest.
  await repo.reopenGame(older);
  assert.equal((await read(db, 'team/main')).currentGameId, older);
  await repo.endGame(older);
  assert.equal((await read(db, `games/${older}`)).status, 'final');
  assert.equal((await read(db, 'team/main')).currentGameId, newest);
  // Ending the newest game leaves the pointer alone, and the team's other fields survive.
  await repo.reopenGame(newest);
  await repo.endGame(newest);
  const team = await read(db, 'team/main');
  assert.equal(team.currentGameId, newest);
  assert.deepEqual(team.roster.map(player => player.id), ['a', 'b']);
});

const SAME_DAY = '2026-11-08';

// Games with explicit creation times, written with the rules off; the team points at `current`.
async function seedSameDayGames(ids, current) {
  await testEnv.withSecurityRulesDisabled(async context => {
    const firestore = context.firestore();
    for (const [index, id] of ids.entries()) {
      await setDoc(doc(firestore, `games/${id}`), {
        ...gameInfo, date: SAME_DAY, status: 'final', lineup, roster, events: [], period: 1,
        createdAt: Timestamp.fromMillis(index + 1),
      });
    }
    await setDoc(doc(firestore, 'team/main'), { currentGameId: current, roster }, { merge: true });
  });
}

test('ending a reopened game re-points to the later-created game on the same date', async () => {
  const { db, repo } = await activeClient();
  // The later-created game has the lower id, so an id-only tie-break would get this wrong.
  await seedSameDayGames(['z-first', 'a-second'], 'a-second');
  await repo.reopenGame('z-first');
  assert.equal((await read(db, 'team/main')).currentGameId, 'z-first');
  await repo.endGame('z-first', SAME_DAY);
  assert.equal((await read(db, 'games/z-first')).status, 'final');
  assert.equal((await read(db, 'team/main')).currentGameId, 'a-second');
});

test('ending the newest same-date game keeps the pointer', async () => {
  const { db, repo } = await activeClient();
  // The newest game has the lower id, so an id-only tie-break would move the pointer.
  await seedSameDayGames(['z-first', 'a-second'], 'z-first');
  await repo.reopenGame('a-second');
  await repo.endGame('a-second', SAME_DAY);
  assert.equal((await read(db, 'games/a-second')).status, 'final');
  assert.equal((await read(db, 'team/main')).currentGameId, 'a-second');
});

test('an old caller without a date still ends the game and keeps today\'s strict comparison', async () => {
  const { db, repo } = await activeClient();
  await seedSameDayGames(['g1', 'g2'], 'g2');
  await repo.reopenGame('g1');
  await repo.endGame('g1');
  assert.equal((await read(db, 'games/g1')).status, 'final');
  assert.equal((await read(db, 'team/main')).currentGameId, 'g1');
});

test('deleting the current game picks the later-created game on the newest remaining date', async () => {
  const { db, repo } = await activeClient();
  // Firestore breaks date ties by id, descending: z-first, y-second, m-fourth, a-third. The
  // two-row date query therefore never returns the expected game (a-third, the lowest id), so
  // only the second read, of every game on that date, can find it.
  await seedSameDayGames(['z-first', 'y-second', 'a-third', 'm-fourth'], 'm-fourth');
  await repo.deleteGame('m-fourth');
  assert.equal(await read(db, 'games/m-fourth'), undefined);
  assert.equal((await read(db, 'team/main')).currentGameId, 'a-third');
});

test('endGame still ends the game when the server cannot be asked', async () => {
  const { db, repo } = await activeClient();
  const older = await createGame(repo, { ...gameInput, date: '2026-11-01' });
  await createGame(repo, { ...gameInput, date: '2026-11-10' });
  await repo.reopenGame(older);
  await disableNetwork(db);
  const ending = repo.endGame(older);
  await enableNetwork(db);
  await ending;
  assert.equal((await read(db, `games/${older}`)).status, 'final');
});

test('endGame marks final and writes stats/{season}', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo);
  await repo.addEvent(id, makeEvent('goal', 1, 'a', 1000, 'goal-1'));
  await repo.endGame(id);
  await repo.recomputeSeason('2026-27');
  assert.equal((await read(db, `games/${id}`)).status, 'final');
  const stats = await read(db, 'stats/2026-27');
  assert.equal(stats.players.a.goals, 1);
  assert.equal(stats.results.length, 1);
  assert.equal(stats.results[0].gameId, id);
  assert.ok(stats.updatedAt instanceof Timestamp);
});

test('recomputeSeason stores four quarter score maps in each result', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo);
  await repo.addEvent(id, makeEvent('goal', 1, 'a', 1000, 'goal-1'));
  await repo.setPeriod(id, 2);
  await repo.addEvent(id, makeEvent('oppGoal', 2, null, 2000, 'goal-2'));
  await repo.endGame(id);
  await repo.recomputeSeason('2026-27');

  const { results } = await read(db, 'stats/2026-27');
  assert.equal(results.length, 1);
  assert.equal(results[0].gameId, id);
  assert.deepEqual(results[0].quarters, [
    { us: 1, them: 0 }, { us: 0, them: 1 }, { us: 0, them: 0 }, { us: 0, them: 0 },
  ]);
});

test('recomputeSeason stores per-game player lines and excludes friendlies from totals', async () => {
  const { db, repo } = await activeClient();
  const league = await createGame(repo, { ...gameInput, competition: 'league', phaseId: 'p1' });
  await repo.addEvent(league, makeEvent('goal', 1, 'a', 1000, 'goal-1'));
  await repo.endGame(league);
  const friendly = await createGame(repo, { ...gameInput, date: '2026-11-09', competition: 'friendly' });
  await repo.addEvent(friendly, makeEvent('excl', 1, 'a', 2000, 'excl-1'));
  await repo.endGame(friendly);
  await repo.recomputeSeason('2026-27');

  const { players, results } = await read(db, 'stats/2026-27');
  assert.deepEqual(results.map(row => row.gameId), [friendly, league]);
  assert.deepEqual(results[0].players, { a: { name: 'Alexiou', goals: 0, exclWon: 0, excl: 1, pens: 0 } });
  assert.deepEqual(results[1].players, { a: { name: 'Alexiou', goals: 1, exclWon: 0, excl: 0, pens: 0 } });
  assert.equal(results[1].phaseId, 'p1');
  assert.deepEqual(players, { a: { name: 'Alexiou', games: 1, goals: 1, exclWon: 0, excl: 0, pens: 0 } });
});

test('recomputeSeason includes this client\'s queued writes', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo);
  await repo.addEvent(id, makeEvent('goal', 1, 'a', 1000, 'goal-1'));
  // Queued while offline, as after an offline edit and a reload: the recount must wait for the
  // queue to reach the server instead of aggregating what the server had before.
  await disableNetwork(db);
  const queued = [
    repo.addEvent(id, makeEvent('goal', 2, 'a', 2000, 'goal-2')),
    repo.endGame(id),
  ];
  await enableNetwork(db);
  await repo.recomputeSeason('2026-27');
  await Promise.all(queued);
  const stats = await read(db, 'stats/2026-27');
  assert.equal(stats.results.length, 1);
  assert.equal(stats.results[0].us, 2);
  assert.equal(stats.players.a.goals, 2);
});

test("after takeover by a second client, the first client's addEvent rejects with permission-denied", async () => {
  const first = await activeClient();
  const id = await createGame(first.repo);
  const second = await activeClient();
  const event = makeEvent('goal', 1, 'a', 1000, 'goal-1');
  await assert.rejects(first.repo.addEvent(id, event), { code: 'permission-denied' });
  assert.deepEqual((await read(second.db, `games/${id}`)).events, []);
  await first.repo.takeOver(first.uid);
  await first.repo.addEvent(id, event);
  assert.deepEqual((await read(first.db, `games/${id}`)).events, [event]);
});

test('deleteGame rejects an inactive tracker and leaves the game and team unchanged', async () => {
  const first = await activeClient();
  await createGame(first.repo, { ...gameInput, date: '2026-11-01' });
  const id = await createGame(first.repo);
  const second = await activeClient();
  const gameBefore = await read(second.db, `games/${id}`);
  const teamBefore = await read(second.db, 'team/main');
  assert.equal(teamBefore.currentGameId, id);

  await assert.rejects(first.repo.deleteGame(id), { code: 'permission-denied' });

  assert.deepEqual(await read(second.db, `games/${id}`), gameBefore);
  assert.deepEqual(await read(second.db, 'team/main'), teamBefore);
});

test('deleteGame repoints currentGameId to the newest remaining game and recomputeSeason drops it', async () => {
  const { db, repo } = await activeClient();
  const older = await createGame(repo, { ...gameInput, date: '2026-11-01' });
  const newest = await createGame(repo, { ...gameInput, date: '2026-11-10' });
  const middle = await createGame(repo);
  for (const id of [older, newest, middle]) await repo.endGame(id);
  await repo.recomputeSeason('2026-27');
  assert.equal((await read(db, 'stats/2026-27')).results.length, 3);
  await repo.deleteGame(middle);
  assert.equal(await read(db, `games/${middle}`), undefined);
  assert.equal((await read(db, 'team/main')).currentGameId, newest);
  // Deletion leaves stats for the caller to refresh.
  assert.equal((await read(db, 'stats/2026-27')).results.length, 3);
  await repo.recomputeSeason('2026-27');
  assert.deepEqual((await read(db, 'stats/2026-27')).results.map(result => result.gameId), [newest, older]);
  await repo.deleteGame(newest);
  assert.equal((await read(db, 'team/main')).currentGameId, older);
  await repo.deleteGame(older);
  assert.equal((await read(db, 'team/main')).currentGameId, null);
  await repo.recomputeSeason('2026-27');
  const stats = await read(db, 'stats/2026-27');
  assert.deepEqual(stats.players, {});
  assert.deepEqual(stats.results, []);
});

test('deleting a game that is not the current one leaves currentGameId alone', async () => {
  const { db, repo } = await activeClient();
  const newer = await createGame(repo, { ...gameInput, date: '2026-11-10' });
  const old = await createGame(repo, { ...gameInput, date: '2026-11-05' });
  await repo.endGame(newer);
  await repo.endGame(old);
  const live = await createGame(repo, { ...gameInput, date: '2026-11-01' });
  assert.equal((await read(db, 'team/main')).currentGameId, live);
  await repo.deleteGame(old);
  assert.equal(await read(db, `games/${old}`), undefined);
  assert.equal((await read(db, 'team/main')).currentGameId, live);
  assert.equal((await read(db, `games/${live}`)).status, 'live');
  // Deleting the current game still moves the pointer to the newest remaining one.
  await repo.deleteGame(live);
  assert.equal((await read(db, 'team/main')).currentGameId, newer);
});

test('roster, lineup, period and reopen updates preserve team fields; listGames sorts by date', async () => {
  const { db, repo } = await activeClient();
  const newest = await createGame(repo, { ...gameInput, date: '2026-11-10' });
  const older = await createGame(repo);
  const renamedRoster = roster.map(player => ({ ...player, name: `New ${player.name}` }));
  await repo.saveRoster(renamedRoster);
  assert.equal((await read(db, 'team/main')).currentGameId, older);
  const changedLineup = [{ playerId: 'a', name: 'New Alexiou', cap: 7 }];
  await repo.setLineup(older, changedLineup, renamedRoster);
  await repo.setPeriod(older, 'SO');
  const game = await read(db, `games/${older}`);
  assert.deepEqual(game.lineup, changedLineup);
  assert.equal(game.period, 'SO');
  assert.ok(game.updatedAt instanceof Timestamp);
  let team = await read(db, 'team/main');
  assert.equal(team.roster[0].cap, 7);
  assert.equal(team.currentGameId, older);
  await repo.endGame(newest);
  await repo.reopenGame(newest);
  assert.equal((await read(db, `games/${newest}`)).status, 'live');
  team = await read(db, 'team/main');
  assert.equal(team.currentGameId, newest);
  assert.equal(team.roster[0].cap, 7);
  assert.ok(team.updatedAt instanceof Timestamp);
  assert.deepEqual((await repo.listGames()).map(game => game.id), [newest, older]);
});

function nextSnapshot(subscribe, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      unsubscribe();
      reject(new Error('Timed out waiting for repository snapshot'));
    }, 5000);
    const unsubscribe = subscribe((data, meta) => {
      if (!predicate(data, meta)) return;
      clearTimeout(timeout);
      unsubscribe();
      resolve({ data, meta });
    });
  });
}

test('watchers deliver null or document data and metadata; watchGame reports write confirmation', async () => {
  const { uid, repo } = await activeClient();
  const serverConfirmed = (_data, meta) => !meta.fromCache && !meta.hasPendingWrites;
  const emptyTeam = await nextSnapshot(cb => repo.watchTeam(cb), serverConfirmed);
  assert.deepEqual(emptyTeam, { data: null, meta: { fromCache: false, hasPendingWrites: false } });
  const emptyStats = await nextSnapshot(cb => repo.watchStats('2026-27', cb), serverConfirmed);
  assert.equal(emptyStats.data, null);
  const control = await nextSnapshot(cb => repo.watchControl(cb), serverConfirmed);
  assert.equal(control.data.activeUid, uid);
  const editor = await nextSnapshot(cb => repo.watchOwnEditor(uid, cb), serverConfirmed);
  assert.equal(editor.data.code, 'AB12CD');
  const id = await createGame(repo);
  const event = makeEvent('goal', 1, 'a', 1000, 'goal-1');
  const pending = nextSnapshot(cb => repo.watchGame(id, cb), (data, meta) =>
    data?.events.length === 1 && meta.hasPendingWrites);
  const confirmed = nextSnapshot(cb => repo.watchGame(id, cb), (data, meta) =>
    data?.events.length === 1 && serverConfirmed(data, meta));
  await repo.addEvent(id, event);
  const snapshots = await Promise.all([pending, confirmed]);
  for (const snapshot of snapshots) {
    assert.equal(snapshot.data.id, id);
    assert.deepEqual(snapshot.data.events, [event]);
    assert.equal(typeof snapshot.meta.fromCache, 'boolean');
  }
  assert.equal(snapshots[0].meta.hasPendingWrites, true);
  assert.equal(snapshots[1].meta.hasPendingWrites, false);
  await repo.deleteGame(id);
  const deleted = await nextSnapshot(cb => repo.watchGame(id, cb), serverConfirmed);
  assert.equal(deleted.data, null);
});

test('createGame stores the competition and a trimmed tournament name', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo, { ...gameInput, competition: 'tournament', competitionName: '  Summer Cup ' });
  const game = await read(db, `games/${id}`);
  assert.equal(game.competition, 'tournament');
  assert.equal(game.competitionName, 'Summer Cup');
  const cup = await createGame(repo, { ...gameInput, competition: 'cup', competitionName: 'ignored' });
  const cupGame = await read(db, `games/${cup}`);
  assert.equal(cupGame.competition, 'cup');
  assert.equal('competitionName' in cupGame, false);
});

test('createGame without a competition stores no competition key', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo);
  const game = await read(db, `games/${id}`);
  assert.equal('competition' in game, false);
  assert.equal('competitionName' in game, false);
});

test('createGame commits the game and its new tournament entry together', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo, {
    ...gameInput,
    competition: 'tournament',
    competitionName: 'Splash - Volos',
    newEntry: { list: 'tournaments', name: 'Splash - Volos' },
  });
  const game = await read(db, `games/${id}`);
  const { tournaments } = await read(db, 'team/main');
  assert.equal(typeof game.tournamentId, 'string');
  assert.equal(game.competitionName, 'Splash - Volos');
  assert.deepEqual(tournaments, { [game.tournamentId]: { name: 'Splash - Volos' } });
});

test('createGame omits null and undefined list ids', async () => {
  const { db, repo } = await activeClient();
  const tournament = await createGame(repo, {
    ...gameInput, competition: 'tournament', competitionName: 'Summer Cup', tournamentId: null,
  });
  const league = await createGame(repo, { ...gameInput, competition: 'league', phaseId: undefined });
  assert.equal('tournamentId' in (await read(db, `games/${tournament}`)), false);
  assert.equal('phaseId' in (await read(db, `games/${league}`)), false);
});

test('list entry writes preserve other entries and the roster', async () => {
  const { db, repo } = await activeClient();
  await repo.saveRoster(roster);
  const first = repo.addListEntry('phases', '  Round 1  ');
  const second = repo.addListEntry('phases', 'Round 2');
  assert.equal(typeof first.id, 'string');
  assert.equal(typeof second.id, 'string');
  assert.notEqual(first.id, second.id);
  assert.ok(first.done instanceof Promise);
  assert.ok(second.done instanceof Promise);
  await Promise.all([first.done, second.done]);

  let team = await read(db, 'team/main');
  assert.deepEqual(team.phases, { [first.id]: { name: 'Round 1' }, [second.id]: { name: 'Round 2' } });
  await repo.renameListEntry('phases', first.id, '  Group stage  ');
  team = await read(db, 'team/main');
  assert.deepEqual(team.phases, { [first.id]: { name: 'Group stage' }, [second.id]: { name: 'Round 2' } });
  assert.deepEqual(team.roster, roster);

  await repo.removeListEntry('phases', first.id);
  team = await read(db, 'team/main');
  assert.deepEqual(team.phases, { [second.id]: { name: 'Round 2' } });
  assert.deepEqual(team.roster, roster);
});

test('list entry methods reject invalid lists and names before writing', async () => {
  const { db, repo } = await activeClient();
  assert.throws(() => repo.addListEntry('roster', 'Round 1'));
  assert.throws(() => repo.renameListEntry('roster', 'p1', 'Round 1'));
  assert.throws(() => repo.removeListEntry('roster', 'p1'));
  assert.throws(() => repo.addListEntry('phases', '   '));
  assert.throws(() => repo.renameListEntry('phases', 'p1', 'x'.repeat(41)));
  assert.equal(await read(db, 'team/main'), undefined);
});

test('updateGameInfo moves a tournament game to friendly and removes the name', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo, { ...gameInput, competition: 'tournament', competitionName: 'Summer Cup' });
  await repo.updateGameInfo(id, { opponent: 'Rivals', date: '2026-11-08', season: '2026-27', competition: 'friendly' });
  const game = await read(db, `games/${id}`);
  assert.equal(game.competition, 'friendly');
  assert.equal('competitionName' in game, false);
});

test('updateGameInfo called without a competition leaves the stored one untouched', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo, {
    ...gameInput, competition: 'tournament', competitionName: 'Summer Cup', tournamentId: 't1',
  });
  const lists = { tournaments: { t1: { name: 'Summer Cup' } }, phases: { p1: { name: 'Round 1' } } };
  await setDoc(doc(db, 'team', 'main'), lists, { merge: true });
  await repo.updateGameInfo(id, {
    opponent: 'Harbour WPC', date: '2026-07-01', season: '2025-26',
    tournamentId: 't2', phaseId: 'p1', newEntry: { list: 'tournaments', name: 'New Cup' },
  });
  const game = await read(db, `games/${id}`);
  assert.equal(game.opponent, 'Harbour WPC');
  assert.equal(game.date, '2026-07-01');
  assert.equal(game.season, '2025-26');
  assert.equal(game.competition, 'tournament');
  assert.equal(game.competitionName, 'Summer Cup');
  assert.equal(game.tournamentId, 't1');
  assert.equal('phaseId' in game, false);
  const { tournaments, phases } = await read(db, 'team/main');
  assert.deepEqual({ tournaments, phases }, lists);
});

test('updateGameInfo keeps a tournament link on a free-text edit and accepts an explicit replacement', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo, {
    ...gameInput, competition: 'tournament', competitionName: 'Summer Cup', tournamentId: 't1',
  });
  await setDoc(doc(db, 'games', id), { phaseId: 'p1' }, { merge: true });
  const info = { ...gameInfo, competition: 'tournament', competitionName: 'New text' };
  await repo.updateGameInfo(id, info);
  let game = await read(db, `games/${id}`);
  assert.equal(game.competitionName, 'New text');
  assert.equal(game.tournamentId, 't1');
  assert.equal('phaseId' in game, false);

  await repo.updateGameInfo(id, { ...info, tournamentId: 't2' });
  game = await read(db, `games/${id}`);
  assert.equal(game.tournamentId, 't2');
});

test('updateGameInfo keeps an omitted league phase and removes an explicit null phase', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo, { ...gameInput, competition: 'league', phaseId: 'p1' });
  await repo.updateGameInfo(id, { ...gameInfo, competition: 'league' });
  assert.equal((await read(db, `games/${id}`)).phaseId, 'p1');

  await setDoc(doc(db, 'games', id), { tournamentId: 't1' }, { merge: true });
  await repo.updateGameInfo(id, { ...gameInfo, competition: 'league', phaseId: null });
  const game = await read(db, `games/${id}`);
  assert.equal(game.competition, 'league');
  assert.equal('phaseId' in game, false);
  assert.equal('tournamentId' in game, false);
});

test('updateGameInfo removes both list ids when switching to cup', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo, { ...gameInput, competition: 'league', phaseId: 'p1' });
  await setDoc(doc(db, 'games', id), { tournamentId: 't1' }, { merge: true });
  await repo.updateGameInfo(id, { ...gameInfo, competition: 'cup' });
  const game = await read(db, `games/${id}`);
  assert.equal(game.competition, 'cup');
  assert.equal('phaseId' in game, false);
  assert.equal('tournamentId' in game, false);
});

test('updateGameInfo commits the league game update and its new phase together', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo);
  await repo.updateGameInfo(id, {
    ...gameInfo, competition: 'league', phaseId: null, newEntry: { list: 'phases', name: '  Round 1  ' },
  });
  const game = await read(db, `games/${id}`);
  const { phases } = await read(db, 'team/main');
  assert.equal(game.competition, 'league');
  assert.equal(typeof game.phaseId, 'string');
  assert.deepEqual(phases, { [game.phaseId]: { name: 'Round 1' } });
});

test('updateGameInfo on a missing game leaves the team unchanged', async () => {
  const { db, repo } = await activeClient();
  await createGame(repo);
  const team = await read(db, 'team/main');
  await assert.rejects(repo.updateGameInfo('missing', {
    ...gameInfo, competition: 'league', newEntry: { list: 'phases', name: 'Round 1' },
  }), { code: 'not-found' });
  assert.deepEqual(await read(db, 'team/main'), team);
});

test('listGamesFromServer waits for this client’s pending game creation', async () => {
  const { db, repo } = await activeClient();
  await disableNetwork(db);
  const { id, done } = repo.createGame(gameInput);
  // The server read starts while the write is still queued and the client is offline: it has to wait for the
  // write; a read that did not wait would fail offline, or answer without the game.
  let settled = false;
  const listing = repo.listGamesFromServer();
  listing.then(() => { settled = true; }, () => { settled = true; });
  await new Promise(resolve => setTimeout(resolve, 100)); // nothing can settle it while the write is queued
  assert.equal(settled, false);
  await enableNetwork(db);
  const games = await listing;
  await done;
  assert.deepEqual(games.map(game => game.id), [id]);
});

test('createGame and updateGameInfo refuse an invalid competition synchronously and write nothing', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo);
  const before = await read(db, `games/${id}`);
  const info = { opponent: 'Changed', date: '2026-11-09', season: '2026-27' };
  const bad = [
    { competition: 'tournament' },
    { competition: 'tournament', competitionName: '   ' },
    { competition: 'tournament', competitionName: 'x'.repeat(41) },
    { competition: 'bogus' },
    { competition: 'league', newEntry: { list: 'tournaments', name: 'Splash - Volos' } },
    { competition: 'league', newEntry: { list: 'phases', name: '   ' } },
  ];
  for (const fields of bad) {
    assert.throws(() => repo.createGame({ ...gameInput, ...fields }), { message: 'invalid competition' });
    assert.throws(() => repo.updateGameInfo(id, { ...info, ...fields }), { message: 'invalid competition' });
  }
  assert.deepEqual(await read(db, `games/${id}`), before);
  const games = await getDocs(collection(db, 'games'));
  assert.equal(games.size, 1);
});

test('the repo reports that it knows competitions', async () => {
  const { repo } = await client();
  assert.equal(repo.competitions, true);
  assert.equal(repo.competitionLists, true);
});

// Reproduces a possible stale-write sequence: racing corrections can leave two array entries
// with one event id.
const seedEvents = (id, events) => testEnv.withSecurityRulesDisabled(
  context => updateDoc(doc(context.firestore(), `games/${id}`), { events }),
);
const goalA = { id: 'e1', type: 'goal', period: 1, ts: 1000, playerId: 'a' };
const goalB = { ...goalA, playerId: 'b' };
const goalC = { ...goalA, playerId: 'c' };

test('a game read through the repo keeps the last version of a duplicated event id', async () => {
  const { repo } = await activeClient();
  const id = await createGame(repo);
  const other = makeEvent('oppGoal', 1, null, 2000, 'e2');
  await seedEvents(id, [goalA, other, goalB]);
  const game = await repo.readGameFromServer(id);
  assert.deepEqual(game.events, [other, goalB]);
});

test('a game read keeps unknown-type events out of events and in otherEvents', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo);
  const future = { id: 'x1', type: 'futureType', period: 'SO', ts: 5 };
  await seedEvents(id, [goalA, future]);
  const { data: game } = await nextSnapshot(cb => repo.watchGame(id, cb),
    (_data, meta) => !meta.fromCache && !meta.hasPendingWrites);
  assert.deepEqual(game.otherEvents, [future]);
  assert.deepEqual(game.events, [goalA]);
  await repo.removeEvent(id, game.otherEvents[0]);
  assert.deepEqual((await read(db, `games/${id}`)).events, [goalA]);
});

test('removeEvent clears every version of an id the repo has seen', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo);
  await seedEvents(id, [goalA, goalB]);
  const game = await repo.readGameFromServer(id);
  assert.deepEqual(game.events, [goalB]);
  await repo.removeEvent(id, game.events[0]);
  assert.deepEqual((await read(db, `games/${id}`)).events, []);
});

test('replaceEvent leaves only the new version', async () => {
  const { db, repo } = await activeClient();
  const id = await createGame(repo);
  await seedEvents(id, [goalA, goalB]);
  const game = await repo.readGameFromServer(id);
  await repo.replaceEvent(id, game.events[0], goalC);
  assert.deepEqual((await read(db, `games/${id}`)).events, [goalC]);
});

test('two replacements against the same stale version leave one version, counted once', async () => {
  const first = await activeClient();
  const id = await createGame(first.repo);
  await seedEvents(id, [goalA]);
  // The second unlock makes client 2 the active tracker; each takeOver below hands the
  // right to the client about to write, as two tabs of one scorer do.
  const second = await activeClient();
  assert.deepEqual((await first.repo.readGameFromServer(id)).events, [goalA]);
  assert.deepEqual((await second.repo.readGameFromServer(id)).events, [goalA]);

  await first.repo.takeOver(first.uid);
  await first.repo.replaceEvent(id, goalA, goalB);
  await second.repo.takeOver(second.uid);
  await second.repo.replaceEvent(id, goalA, goalC);
  // Both versions are now on the server: a stale write can leave this state.
  assert.deepEqual((await read(second.db, `games/${id}`)).events, [goalB, goalC]);

  const visible = await second.repo.readGameFromServer(id);
  assert.deepEqual(visible.events, [goalC]);
  const goalD = { ...goalC, playerId: 'a' };
  await second.repo.replaceEvent(id, visible.events[0], goalD);
  const raw = (await read(second.db, `games/${id}`)).events;
  assert.deepEqual(raw, [goalD]);

  await second.repo.endGame(id);
  await second.repo.recomputeSeason('2026-27');
  const stats = await read(second.db, 'stats/2026-27');
  assert.equal(stats.results[0].us, 1);
  assert.equal(Object.values(stats.players).reduce((sum, player) => sum + player.goals, 0), 1);
});

test('a rejected deleteGame keeps the remembered versions for a later removal', async () => {
  const first = await activeClient();
  const id = await createGame(first.repo);
  await seedEvents(id, [goalA, goalB]);
  const game = await first.repo.readGameFromServer(id);
  assert.deepEqual(game.events, [goalB]);
  // Client 2 takes control, so client 1's delete is refused and the game stays.
  await activeClient();
  await assert.rejects(first.repo.deleteGame(id), { code: 'permission-denied' });
  await first.repo.takeOver(first.uid);
  await first.repo.removeEvent(id, game.events[0]);
  assert.deepEqual((await read(first.db, `games/${id}`)).events, []);
});

test('a removal queued behind a refused replacement still clears the committed version', async () => {
  const first = await activeClient();
  const id = await createGame(first.repo);
  await seedEvents(id, [goalA]);
  assert.deepEqual((await first.repo.readGameFromServer(id)).events, [goalA]);
  const snapshots = [];
  let wake = () => {};
  const stop = first.repo.watchGame(id, (game, meta) => {
    snapshots.push({ game, meta });
    wake();
  });
  const until = async predicate => {
    while (!snapshots.some(predicate)) await new Promise(resolve => { wake = resolve; });
  };
  try {
    await until(({ game, meta }) => !meta.fromCache && !meta.hasPendingWrites && game.events.length === 1);
    await disableNetwork(first.db);
    // Queued offline: the repo's latest version of e1 is now B, and only its confirmed memory holds A.
    const replaced = assert.rejects(first.repo.replaceEvent(id, goalA, goalB), { code: 'permission-denied' });
    await until(({ game, meta }) => meta.hasPendingWrites && game.events[0]?.playerId === 'b');
    // Client 2 takes control while client 1 is offline, so client 1's queued replacement will be refused.
    await activeClient();
    const takeover = first.repo.takeOver(first.uid);
    const removed = first.repo.removeEvent(id, goalB);
    await enableNetwork(first.db);
    await Promise.all([replaced, takeover, removed]);
    await waitForPendingWrites(first.db);
    // The refused replacement left A on the server; the removal carried it only through the
    // remembered confirmed version.
    assert.deepEqual((await read(first.db, `games/${id}`)).events, []);
  } finally {
    stop();
  }
});

// Past games are read a page at a time, newest date first and, within one date, highest id first.
// Games g18..g23 share one date and the first page ends in the middle of that group (the 20th is g20).
const PAGED_ORDER = [
  'g25', 'g24', ...Array.from({ length: 14 }, (_, i) => `g${String(17 - i).padStart(2, '0')}`),
  'g23', 'g22', 'g21', 'g20', 'g19', 'g18', 'g03', 'g02', 'g01',
];

async function seedPagedGames() {
  await testEnv.withSecurityRulesDisabled(async context => {
    const firestore = context.firestore();
    for (const [index, id] of PAGED_ORDER.entries()) {
      let date = `2026-11-${String(30 - index).padStart(2, '0')}`;
      if (index >= 16 && index <= 21) date = '2026-10-15';
      else if (index > 21) date = `2026-09-${String(30 - index).padStart(2, '0')}`;
      await setDoc(doc(firestore, `games/${id}`), {
        ...gameInfo, date, status: 'final', lineup, roster, events: [], period: 4,
      });
    }
  });
}

test('listGamesPage pages 25 games as 20 and 5, in date then id descending order, across a tied date', async () => {
  const { repo } = await client();
  await seedPagedGames();
  const first = await repo.listGamesPage();
  assert.deepEqual(first.games.map(game => game.id), PAGED_ORDER.slice(0, 20));
  assert.equal(first.more, true);
  assert.equal(first.fromCache, false);
  assert.equal(first.cursor.id, 'g20');
  assert.deepEqual(first.snapshots.map(snapshot => snapshot.id), PAGED_ORDER.slice(0, 20));
  const second = await repo.listGamesPage({ after: first.cursor });
  assert.deepEqual(second.games.map(game => game.id), PAGED_ORDER.slice(20));
  assert.equal(second.more, false);
  const ids = [...first.games, ...second.games].map(game => game.id);
  assert.equal(new Set(ids).size, 25);
  assert.deepEqual(ids, PAGED_ORDER);
  const small = await repo.listGamesPage({ pageSize: 25 });
  assert.equal(small.games.length, 25);
  assert.equal(small.more, false);
});

test('countGames counts the games on the server', async () => {
  const { repo } = await client();
  assert.equal(await repo.countGames(), 0);
  await seedPagedGames();
  assert.equal(await repo.countGames(), 25);
});

test('listEntryInUse is true only for an entry a game links', async () => {
  const { repo } = await client();
  await testEnv.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'games/linked'), {
      ...gameInfo, status: 'final', lineup, roster, events: [], period: 4,
      competition: 'tournament', competitionName: 'Cup', tournamentId: 't1', phaseId: 'p1',
    });
  });
  assert.equal(await repo.listEntryInUse('tournaments', 't1'), true);
  assert.equal(await repo.listEntryInUse('tournaments', 't2'), false);
  assert.equal(await repo.listEntryInUse('phases', 'p1'), true);
  assert.equal(await repo.listEntryInUse('phases', 'p2'), false);
});

// The tracker's "a game the cache lacks is not loaded" fix relies on a refused createGame leaving
// no trace in the client's cache: the pointer and the new game roll back when the server refuses.
test('a refused createGame rolls back the game and the pointer in the client\'s cache', async () => {
  const first = await activeClient();
  const previous = await createGame(first.repo);
  // Cache team/main, then lose control to a second client: first stays a valid editor but is not active.
  assert.equal((await read(first.db, 'team/main')).currentGameId, previous);
  await activeClient();

  const { id, done } = first.repo.createGame({ ...gameInput, opponent: 'Refused FC' });
  const refused = assert.rejects(done, { code: 'permission-denied' });
  assert.equal((await getDocFromCache(doc(first.db, 'team/main'))).data().currentGameId, id);
  await refused;

  assert.equal((await getDocFromCache(doc(first.db, 'team/main'))).data().currentGameId, previous);
  // A document the cache lacks either rejects (unavailable) or reads as missing.
  const stillCached = await getDocFromCache(doc(first.db, `games/${id}`)).then(
    snapshot => snapshot.exists(),
    error => (error.code === 'unavailable' ? false : Promise.reject(error)),
  );
  assert.equal(stillCached, false);
});
