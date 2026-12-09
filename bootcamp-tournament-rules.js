(function (root) {
  "use strict";

  const TEAMS = ["A", "B", "C", "D"];
  const PREP_MS = 60_000;
  const RACE_MS = 240_000;
  const PICKUP = [["正", 30], ["斜1", 50], ["斜2", 50]];
  const PLACEMENT = [["置1", 20], ["置2", 30], ["置3", 40]];
  const MULTIPLIERS = [10, 12, 14];
  const MATCHES = [
    { id: "r1a", title: "淘汰赛第一轮 · 第 1 场", sources: [] },
    { id: "r1b", title: "淘汰赛第一轮 · 第 2 场", sources: [] },
    { id: "upper", title: "胜者组", sources: ["r1a", "r1b"] },
    { id: "lower1", title: "败者组第一轮", sources: ["r1a", "r1b"] },
    { id: "lower2", title: "败者组第二轮", sources: ["upper", "lower1"] },
    { id: "final", title: "决赛", sources: ["upper", "lower2"] },
    { id: "reset", title: "决赛加赛", sources: ["final"] },
  ];

  function emptyState() {
    return { version: 2, draw: [], qualification: {}, elimination: {} };
  }

  function drawTeams(random = Math.random) {
    const draw = [...TEAMS];
    for (let index = draw.length - 1; index > 0; index -= 1) {
      const other = Math.floor(random() * (index + 1));
      [draw[index], draw[other]] = [draw[other], draw[index]];
    }
    return draw;
  }

  function newRound() {
    return {
      areas: [false, false, false],
      pickup: PICKUP.map(() => ({ done: false, dropped: false, multiplier: 10 })),
      placement: PLACEMENT.map(() => ({ done: false, blocked: false, multiplier: 10 })),
      bonus: false,
      preparation: null,
      timer: null,
    };
  }

  function newRecord(teams) {
    return { teams: [...teams], rounds: teams.map(newRound), submitted: false, tieWinner: null };
  }

  function resetScores(record) {
    return {
      ...record,
      tieWinner: null,
      rounds: record.rounds.map(({ preparation, timer }) => ({ ...newRound(), preparation, timer })),
    };
  }

  function roundScore(round) {
    const areas = round.areas.map(reached => reached ? 10 : 0);
    const pickup = round.pickup.map((item, index) => {
      // The template applies 1.4×, then 1.2×, before checking whether the item dropped.
      const multiplier = item.dropped && item.multiplier === 10 ? 0 : item.multiplier;
      return item.done ? PICKUP[index][1] * multiplier / 10 : 0;
    });
    const placement = round.placement.map((item, index) =>
      item.done ? PLACEMENT[index][1] * item.multiplier / 10 : 0);
    const placed = placement.map((points, index) => round.placement[index].blocked ? 0 : points);
    const defended = placement.map((points, index) => round.placement[index].blocked ? points : 0);
    const sum = values => values.reduce((total, points) => total + points, 0);
    const bonus = round.bonus ? 50 : 0;
    return {
      areas, pickup, placed, defended, bonus,
      attack: sum(areas) + sum(pickup) + sum(placed) + bonus,
      defense: sum(defended),
    };
  }

  function totals(record) {
    const [first, second] = record.rounds.map(roundScore);
    return second ? [first.attack + second.defense, first.defense + second.attack] : [first.attack];
  }

  function clock(timer, duration, now = Date.now()) {
    if (!timer) return { phase: "idle", remaining: duration, elapsed: null };
    if (timer.skipped) return { phase: "skipped", remaining: 0, elapsed: null };
    if (timer.elapsedMs !== null) return { phase: "done", remaining: 0, elapsed: timer.elapsedMs };
    const elapsed = Math.min(Math.max(0, now - timer.startAt), duration);
    return {
      phase: elapsed === duration ? "done" : "running",
      remaining: duration - elapsed,
      elapsed,
    };
  }

  function timerFinished(timer) {
    return Boolean(timer && (timer.skipped || timer.elapsedMs !== null));
  }

  function savedTime(round) {
    return round.timer?.elapsedMs ?? null;
  }

  function rankings(state) {
    const skippedTime = RACE_MS / 1000 + 1;
    return state.draw.flatMap((team, order) => {
      const record = state.qualification[team];
      if (!record?.submitted) return [];
      const elapsed = savedTime(record.rounds[0]);
      return [{ team, order, score: totals(record)[0], seconds: elapsed === null ? null : Math.ceil(elapsed / 1000) }];
    }).sort((a, b) => b.score - a.score
      || (a.seconds ?? skippedTime) - (b.seconds ?? skippedTime) || a.order - b.order);
  }

  function result(record) {
    if (!record?.submitted) return null;
    const scores = totals(record);
    const [red, blue] = record.teams;
    const winner = scores[0] === scores[1] ? record.tieWinner : scores[0] > scores[1] ? red : blue;
    const teamResult = team => ({ team, score: scores[record.teams.indexOf(team)] });
    return { winner: teamResult(winner), loser: teamResult(winner === red ? blue : red) };
  }

  function openingPairs(state, rank) {
    if (rank.length !== TEAMS.length) return [[null, null], [null, null]];
    const [first, second, third, fourth] = rank;
    const legacy = [[first, fourth], [second, third]];
    // Keep the original pairings for tournaments with a first-round score sheet already started.
    const hasLegacyRecord = ["r1a", "r1b"].some((id, index) => {
      const teams = state.elimination[id]?.teams;
      return Array.isArray(teams) && teams.length === 2
        && legacy[index].every((team, slot) => teams[slot] === team);
    });
    return hasLegacyRecord ? legacy : [[first, second], [third, fourth]];
  }

  function bracket(state, firstRound) {
    const rank = rankings(state).map(entry => entry.team);
    const pairs = firstRound ?? openingPairs(state, rank);
    const losses = Object.fromEntries(TEAMS.map(team => [team, 0]));
    const wins = Object.fromEntries(TEAMS.map(team => [team, 0]));
    const matches = {};

    function add(id, teams, needed = true) {
      const ready = needed && teams.every(Boolean);
      const rounds = ready ? state.elimination[id] : null;
      const record = rounds && rounds.teams.every((team, index) => team === teams[index]) ? rounds : null;
      const outcome = result(record);
      if (outcome) {
        wins[outcome.winner.team] += 1;
        losses[outcome.loser.team] += 1;
      }
      matches[id] = { id, teams, ready, needed, record, outcome };
      return matches[id];
    }

    function paired(first, second, side) {
      if (!first.outcome || !second.outcome) return [null, null];
      return [first.outcome[side], second.outcome[side]]
        .sort((a, b) => b.score - a.score || rank.indexOf(a.team) - rank.indexOf(b.team))
        .map(entry => entry.team);
    }

    const first = add("r1a", pairs[0]);
    const second = add("r1b", pairs[1]);
    const upper = add("upper", paired(first, second, "winner"));
    const lower1 = add("lower1", paired(first, second, "loser"));
    const lower2 = add("lower2", [upper.outcome?.loser.team, lower1.outcome?.winner.team]);
    const final = add("final", [upper.outcome?.winner.team, lower2.outcome?.winner.team]);
    const needsReset = Boolean(final.outcome && losses[final.outcome.loser.team] < 2);
    const reset = add("reset", final.teams, needsReset);
    const champion = (needsReset ? reset.outcome : final.outcome)?.winner.team ?? null;
    return { matches, wins, losses, champion };
  }

  function standings(state) {
    const { matches, wins } = bracket(state);
    const decidingFinal = matches.reset.needed ? matches.reset : matches.final;
    const placements = [
      decidingFinal.outcome?.winner.team,
      decidingFinal.outcome?.loser.team,
      matches.lower2.outcome?.loser.team,
      matches.lower1.outcome?.loser.team,
    ];
    const stats = Object.fromEntries(TEAMS.map(team =>
      [team, { wins: wins[team], highScore: null, bestTimeMs: null }]));

    function addScores(record) {
      const scores = totals(record);
      record.teams.forEach((team, index) => {
        const entry = stats[team];
        entry.highScore = Math.max(entry.highScore ?? 0, scores[index]);
        const elapsed = savedTime(record.rounds[index]);
        if (elapsed !== null) entry.bestTimeMs = Math.min(entry.bestTimeMs ?? elapsed, elapsed);
      });
    }

    for (const record of Object.values(state.qualification)) {
      if (record.submitted) addScores(record);
    }
    for (const { record, outcome } of Object.values(matches)) {
      if (!outcome) continue;
      addScores(record);
    }
    return placements.map((team, index) => ({
      place: index + 1,
      team: team ?? null,
      stats: team ? stats[team] : null,
    }));
  }

  function canReopen(state, kind, id) {
    if (kind === "qualification") return Object.keys(state.elimination).length === 0;
    const affected = new Set([id]);
    for (const match of MATCHES) {
      if (match.sources.some(source => affected.has(source))) {
        if (state.elimination[match.id]) return false;
        affected.add(match.id);
      }
    }
    return true;
  }

  function runningClocks(state) {
    return Object.values(state.qualification).concat(Object.values(state.elimination))
      .flatMap(record => record.rounds)
      .flatMap(round => [
        { timer: round.preparation, duration: PREP_MS },
        { timer: round.timer, duration: RACE_MS },
      ])
      .filter(({ timer }) => timer && !timerFinished(timer));
  }

  function settleClocks(state, now = Date.now()) {
    for (const { timer, duration } of runningClocks(state)) {
      if (clock(timer, duration, now).phase === "done") timer.elapsedMs = duration;
    }
  }

  function upgradeState(state, now = Date.now()) {
    if (state?.version !== 1) return state;
    const upgraded = structuredClone(state);
    upgraded.version = 2;
    for (const record of Object.values(upgraded.qualification).concat(Object.values(upgraded.elimination))) {
      for (const round of record.rounds) {
        const timer = round.timer;
        round.preparation = null;
        if (!timer) continue;
        const raceStart = timer.startAt + PREP_MS;
        const startedRace = timer.elapsedMs !== null || now >= raceStart;
        round.preparation = { startAt: timer.startAt, elapsedMs: startedRace ? PREP_MS : null };
        round.timer = startedRace ? { startAt: raceStart, elapsedMs: timer.elapsedMs } : null;
      }
    }
    settleClocks(upgraded, now);
    return upgraded;
  }

  function validState(state) {
    const map = value => value && typeof value === "object" && !Array.isArray(value);
    const flags = (...values) => values.every(value => typeof value === "boolean");
    const list = (value, length) => Array.isArray(value) && value.length === length;
    const validTimer = (timer, duration) => timer === null || (map(timer) && (timer.skipped === true
      ? timer.startAt === null && timer.elapsedMs === null
      : timer.skipped === undefined && Number.isSafeInteger(timer.startAt) && timer.startAt > 0
        && (timer.elapsedMs === null || (Number.isInteger(timer.elapsedMs)
          && timer.elapsedMs >= 0 && timer.elapsedMs <= duration))));
    const validItems = (items, flag) => list(items, 3) && items.every(item =>
      map(item) && flags(item.done, item[flag]) && MULTIPLIERS.includes(item.multiplier));
    const validRound = round => map(round) && list(round.areas, 3) && flags(...round.areas, round.bonus)
      && validItems(round.pickup, "dropped") && validItems(round.placement, "blocked")
      && validTimer(round.preparation, PREP_MS) && validTimer(round.timer, RACE_MS);
    const validRecord = (record, teams) => map(record) && list(record.teams, teams.length)
      && record.teams.every((team, index) => team === teams[index])
      && list(record.rounds, teams.length) && record.rounds.every(validRound)
      && flags(record.submitted) && (!record.submitted || record.rounds.every(round => timerFinished(round.timer)))
      && (record.tieWinner === null || (teams.length === 2 && teams.includes(record.tieWinner)))
      && (!record.submitted || teams.length === 1 || totals(record)[0] !== totals(record)[1] || record.tieWinner !== null);

    if (!map(state) || state.version !== 2 || !Array.isArray(state.draw)
      || ![0, TEAMS.length].includes(state.draw.length) || new Set(state.draw).size !== state.draw.length
      || !state.draw.every(team => TEAMS.includes(team)) || !map(state.qualification) || !map(state.elimination)) {
      return false;
    }
    if (!Object.entries(state.qualification).every(([team, record]) =>
      state.draw.includes(team) && validRecord(record, [team]))) return false;
    if (!Object.keys(state.elimination).every(id => MATCHES.some(match => match.id === id))) return false;
    const checked = { ...state, elimination: {} };
    const pairs = openingPairs(state, rankings(state).map(entry => entry.team));
    for (const { id } of MATCHES) {
      if (!Object.hasOwn(state.elimination, id)) continue;
      const match = bracket(checked, pairs).matches[id];
      const record = state.elimination[id];
      if (!match.ready || !validRecord(record, match.teams)) return false;
      checked.elimination[id] = record;
    }
    return runningClocks(state).length <= 1;
  }

  const tournament = {
    TEAMS, PREP_MS, RACE_MS, PICKUP, PLACEMENT, MULTIPLIERS, MATCHES,
    emptyState, drawTeams, newRecord, resetScores, roundScore, totals, clock, savedTime, rankings,
    bracket, standings, canReopen, runningClocks, settleClocks, timerFinished, upgradeState, validState,
  };
  if (typeof module === "object") module.exports = tournament;
  else root.Tournament = tournament;
}(globalThis));
