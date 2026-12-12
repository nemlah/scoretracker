import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../../js/model.js';

const { splitEvents, withPlayer, lastEvent, playerLines, scoringLines, seasonRow, sumLines,
  timeline, timelineRows, timelineRowsWithCredits, playerHasEvents } = model;
const lineup = [{ playerId: 'a', name: 'Alexiou', cap: 2 }, { playerId: 'b', name: 'Papadakis', cap: 5 }];
const ev = (type, period, playerId, ts, id = `e${ts}`) => model.makeEvent(type, period, playerId, ts, id);

test('splitEvents keeps known types in order and moves the rest to other', () => {
  const g = { id: 'g', type: 'goal', period: 1, ts: 1 };
  const x = { id: 'x', type: 'assist', period: 1, ts: 2 };
  const m = { id: 'm', type: 'manUp', period: 1, ts: 3, playerId: 'a' };
  assert.deepEqual(splitEvents([g, x, null, m]), { known: [g, m], other: [x] });
  assert.deepEqual(splitEvents([x, 1, g, 'goal', {}, false, undefined, m]), { known: [g, m], other: [x, {}] });
});

test('withPlayer keeps unknown properties and does not mutate', () => {
  const e = { id: 'g', type: 'goal', period: 1, ts: 5, playerId: 'a', assist: 'b' };
  assert.deepEqual(withPlayer(e, 'c'), { ...e, playerId: 'c' });
  assert.equal(Object.hasOwn(withPlayer(e, null), 'playerId'), false);
  assert.equal(withPlayer(e, null).assist, 'b');
  assert.equal(e.playerId, 'a');
});

test('lastEvent returns a copy with unknown properties', () => {
  const latest = { ...ev('goal', 1, null, 5), playerId: null, assist: 'b' };
  const result = lastEvent([ev('oppGoal', 1, null, 5, 'first'), latest, ev('goal', 1, 'b', 1)]);
  assert.notEqual(result, latest);
  assert.deepEqual(result, latest);
});

test('playerLines counts exclusions won from credited man-ups in periods 1-4', () => {
  const events = [
    ev('manUp', 1, 'a', 1), ev('manUp', 2, 'a', 2), ev('manUp', 1, null, 3),
    ev('manUpEnd', 1, 'a', 4), ev('manUp', 'SO', 'a', 5),
  ];
  const [a, b] = playerLines(lineup, events);
  assert.equal(a.exclWon, 2);
  assert.equal(b.exclWon, 0);
});

test('two exclusions won during one man-up count twice for the player', () => {
  const events = [ev('manUp', 4, 'a', 1), ev('manUp', 4, 'a', 2)];
  const row = seasonRow({ lineup, events, situations: true, status: 'final', period: 4 }, new Map());
  assert.equal(row.players.a.exclWon, 2);
  assert.equal(row.manUp.played, 1);
});

test('scoringLines keeps a player whose only stat is an exclusion won', () => {
  const lines = playerLines(lineup, [ev('manUp', 3, 'a', 1)]);
  assert.deepEqual(scoringLines(lines).map(line => line.playerId), ['a']);
});

test('seasonRow and sumLines carry exclWon; a stored row without it counts 0', () => {
  const row = seasonRow({ lineup, events: [ev('manUp', 1, 'a', 1)] }, new Map());
  assert.equal(row.players.a.exclWon, 1);
  const old = { players: { a: { name: 'Alexiou', goals: 0, excl: 0, pens: 0 } } };
  assert.equal(sumLines([old, row]).players.a.exclWon, 1);
  assert.equal(sumLines([row, old, row]).players.a.exclWon, 2);
});

test('timelineRowsWithCredits adds credited man-ups without changing scores', () => {
  const credit = ev('manUp', 1, 'a', 2);
  const second = ev('manUp', 2, 'b', 5);
  const events = [ev('goal', 1, 'a', 1), credit, ev('oppGoal', 1, null, 3), ev('manUp', 1, null, 4), second];
  const [first] = timelineRows(events);
  assert.deepEqual(timelineRowsWithCredits(events), [
    { period: 2, goals: { us: 0, them: 0 }, events: [second] },
    { period: 1, goals: { us: 1, them: 1 }, events: [first.events[0], credit, first.events[1]] },
  ]);
});

test('timelineRowsWithCredits reverses ties and requires a string playerId in regulation', () => {
  const a = ev('manUp', 4, 'a', 1, 'a');
  const b = ev('manUp', 4, 'b', 1, 'b');
  const events = [a, b, ev('manUp', 4, 7, 2), ev('manUp', 'SO', 'a', 3), ev('manUpEnd', 4, 'b', 4)];
  assert.deepEqual(timelineRowsWithCredits(events), [{ period: 4, goals: { us: 0, them: 0 }, events: [b, a] }]);
});

test('timelineRows still excludes every manUp', () => {
  const events = [ev('manUp', 1, 'a', 1), ev('manUp', 2, null, 2)];
  assert.deepEqual(timelineRows(events), []);
  assert.deepEqual(timeline(events), []);
});

test('a credited man-up counts as a player event', () => {
  assert.equal(playerHasEvents([{ id: 'm', type: 'manUp', period: 1, ts: 1, playerId: 'a' }], 'a'), true);
});
