/**
 * @typedef {Object} Open
 * @property {'manUp'|'manDown'} kind
 * @property {string} startId
 * @property {number} startTs
 * @property {1|2|3|4} period
 *
 * @typedef {Open & { outcome: 'scored'|'missed'|'stopped'|'conceded', closedBy: string|null }} Closed
 */

export const SITUATION_TYPES = Object.freeze(['manUp', 'manUpEnd', 'manDownEnd']);
export const SITUATION_REMIND_MS = 40000;

export function isTracked(game) {
  return game?.situations === true;
}

/** @returns {{ closed: Closed[], open: Open|null }} */
export function replaySituations(game) {
  const closed = [];
  let open = null;
  if (!isTracked(game)) return { closed, open };

  function close(outcome, closedBy) {
    closed.push({ ...open, outcome, closedBy });
    open = null;
  }

  // Array sort is stable, so equal timestamps keep their original array order.
  const events = [...game.events].sort((a, b) => a.ts - b.ts);
  for (const event of events) {
    if (![1, 2, 3, 4].includes(event.period)) continue;
    if (open && event.period !== open.period) {
      close(open.kind === 'manUp' ? 'missed' : 'stopped', null);
    }
    switch (event.type) {
      case 'goal':
        if (open) close(open.kind === 'manUp' ? 'scored' : 'stopped', event.id);
        break;
      case 'oppGoal':
        if (open) close(open.kind === 'manUp' ? 'missed' : 'conceded', event.id);
        break;
      case 'excl':
        if (open?.kind === 'manUp') close('missed', event.id);
        if (!open) open = { kind: 'manDown', startId: event.id, startTs: event.ts, period: event.period };
        break;
      case 'manUp':
        if (open?.kind === 'manDown') close('stopped', event.id);
        if (!open) open = { kind: 'manUp', startId: event.id, startTs: event.ts, period: event.period };
        break;
      case 'manUpEnd':
        if (open?.kind === 'manUp') close('missed', event.id);
        break;
      case 'manDownEnd':
        if (open?.kind === 'manDown') close('stopped', event.id);
        break;
    }
  }
  if (open && (game.status === 'final' || game.period !== open.period)) {
    close(open.kind === 'manUp' ? 'missed' : 'stopped', null);
  }
  return { closed, open };
}

export function situationCounts(game) {
  if (!isTracked(game)) return null;
  const counts = { manUp: { played: 0, scored: 0 }, manDown: { played: 0, stopped: 0 } };
  for (const situation of replaySituations(game).closed) {
    counts[situation.kind].played += 1;
    if (situation.outcome === 'scored') counts.manUp.scored += 1;
    if (situation.outcome === 'stopped') counts.manDown.stopped += 1;
  }
  return counts;
}

export function manUpGoalIds(game) {
  return new Set(replaySituations(game).closed
    .filter(situation => situation.kind === 'manUp' && situation.outcome === 'scored')
    .map(situation => situation.closedBy));
}

export function manUpSwitch(game, goalId, on, id = crypto.randomUUID()) {
  if (!isTracked(game)) return null;
  const goal = game.events.find(event => event.id === goalId && event.type === 'goal');
  if (!goal || ![1, 2, 3, 4].includes(goal.period)) return null;
  const { closed } = replaySituations(game);
  const scored = closed.find(situation => situation.kind === 'manUp'
    && situation.outcome === 'scored' && situation.closedBy === goalId);
  if (on === Boolean(scored)) return null;

  // Removing an event can make a previously ignored start or end take its place.
  function checkedChange(op, event) {
    const events = op === 'add'
      ? [...game.events, event]
      : game.events.filter(e => e.id !== event.id);
    if (manUpGoalIds({ ...game, events }).has(goalId) !== on) return null;
    return { op, event };
  }

  const inWindow = game.events.filter(event => event.period === goal.period
    && (event.type === 'manUp' || event.type === 'manUpEnd')
    && goal.ts - 1 <= event.ts && event.ts < goal.ts)
    .sort((a, b) => b.ts - a.ts);
  if (on) {
    // Only an end that really closed a man-up is undone; an orphan end (its start was deleted) stays.
    const end = inWindow.find(event => event.type === 'manUpEnd'
      && closed.some(situation => situation.kind === 'manUp' && situation.closedBy === event.id));
    if (end) return checkedChange('remove', end);
  } else {
    const start = inWindow.find(event => event.id === scored.startId);
    if (start && start.playerId == null) return checkedChange('remove', start);
  }

  // A credit edit can reorder tied events, so refuse if rounding leaves no gap.
  const latest = inWindow[0]?.ts;
  const ts = latest == null ? goal.ts - 1 : (latest + goal.ts) / 2;
  if (!(ts < goal.ts) || (latest != null && !(latest < ts))) return null;
  return checkedChange('add', { id, type: on ? 'manUp' : 'manUpEnd', period: goal.period, ts });
}
