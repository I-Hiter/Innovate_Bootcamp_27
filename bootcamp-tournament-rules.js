(function (root) {
  "use strict";

  const TEAMS = ["A", "B", "C", "D"];
  const TEAM_NAME_LIMIT = 48;
  const PREP_MS = 60_000;
  const RACE_MS = 240_000;
  const GRAMS_PER_KILOGRAM = 1000;
  const PICKUP = [["正", 30], ["斜1", 50], ["斜2", 50]];
  const PLACEMENT = [["置1", 20], ["置2", 30], ["置3", 40]];
  const MULTIPLIERS = [10, 12, 14];
  const MAX_ATTACK = 3 * 10 + 50 + [...PICKUP, ...PLACEMENT]
    .reduce((total, [, points]) => total + points * Math.max(...MULTIPLIERS) / 10, 0);
  const MATCHES = [
    { id: "r1a", title: "淘汰赛第一轮 · 第 1 场", sources: [] },
    { id: "r1b", title: "淘汰赛第一轮 · 第 2 场", sources: [] },
    { id: "upper", title: "胜者组", sources: ["r1a", "r1b"] },
    { id: "lower1", title: "败者组第一轮", sources: ["r1a", "r1b"] },
    { id: "lower2", title: "败者组第二轮", sources: ["upper", "lower1"] },
    { id: "final", title: "决赛", sources: ["upper", "lower2"] },
  ];

  function emptyState() {
    return { version: 2, draw: [], qualification: {}, elimination: {} };
  }

  function resetEvent(state) {
    return { ...emptyState(), teamNames: { ...state.teamNames } };
  }

  function defaultTeamName(team) {
    return team + "队";
  }

  function teamName(state, team) {
    return state.teamNames?.[team] ?? defaultTeamName(team);
  }

  function validTeamName(name) {
    return typeof name === "string" && name.length > 0 && name.length <= TEAM_NAME_LIMIT
      && name === name.trim() && !/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/u.test(name);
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

  function officialSeconds(elapsedMs) {
    return elapsedMs == null ? null : Math.ceil(elapsedMs / 1000);
  }

  function performances(record, weights = {}) {
    const scores = totals(record);
    return record.teams.map((team, index) => ({
      team,
      score: scores[index],
      seconds: officialSeconds(savedTime(record.rounds[index])),
      grams: weights[team] ?? null,
    }));
  }

  function compareAttackTime(a, b) {
    const skipped = RACE_MS / 1000 + 1;
    return (a.seconds ?? skipped) - (b.seconds ?? skipped);
  }

  function compareQualificationScore(a, b) {
    return b.score - a.score || (a.score === MAX_ATTACK ? compareAttackTime(a, b) : 0);
  }

  function compareWeight(a, b) {
    return a.grams !== null && b.grams !== null ? a.grams - b.grams : 0;
  }

  function rankings(state) {
    const entries = state.draw.flatMap((team, order) => {
      const record = state.qualification[team];
      if (!record?.submitted) return [];
      return [{ ...performances(record, state.weights)[0], order }];
    });
    if (state.seedOrder) return entries.sort((a, b) =>
      state.seedOrder.indexOf(a.team) - state.seedOrder.indexOf(b.team));
    if (Object.keys(state.elimination).length) {
      // Pre-upgrade brackets already used whole-second time and draw order for seeding.
      return entries.sort((a, b) => b.score - a.score || compareAttackTime(a, b) || a.order - b.order);
    }
    return entries.sort((a, b) => compareQualificationScore(a, b)
      || (a.grams ?? Number.POSITIVE_INFINITY) - (b.grams ?? Number.POSITIVE_INFINITY)
      || a.order - b.order);
  }

  function seedOrder(state, rank = rankings(state)) {
    if (rank.length !== TEAMS.length) return null;
    if (!state.seedOrder && !Object.keys(state.elimination).length
      && rank.slice(1).some((entry, index) => {
        const previous = rank[index];
        return !compareQualificationScore(previous, entry) && !compareWeight(previous, entry);
      })) return null;
    return rank.map(entry => entry.team);
  }

  function matchDecision(record, weights) {
    const [red, blue] = performances(record, weights);
    if (red.score !== blue.score) return { winner: red.score > blue.score ? red.team : blue.team, reason: "score" };
    const time = compareAttackTime(red, blue);
    if (time) return { winner: time < 0 ? red.team : blue.team, reason: "time" };
    if (red.grams === null || blue.grams === null) return { winner: null, reason: "weight-missing" };
    const weight = compareWeight(red, blue);
    return weight ? { winner: weight < 0 ? red.team : blue.team, reason: "weight" }
      : { winner: null, reason: "weight-equal" };
  }

  function result(record, weights) {
    if (!record?.submitted) return null;
    const [red, blue] = record.teams;
    const entries = performances(record, weights);
    const winner = entries[0].score === entries[1].score ? record.tieWinner
      : entries[0].score > entries[1].score ? red : blue;
    if (![red, blue].includes(winner)) return null;
    const index = winner === red ? 0 : 1;
    return { winner: entries[index], loser: entries[1 - index] };
  }

  function openingPairs(state, rank) {
    if (!rank) return [[null, null], [null, null]];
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

  function bracket(state, firstRound, savedMatches = state.elimination) {
    const rank = seedOrder(state);
    const pairs = firstRound ?? openingPairs(state, rank);
    const losses = Object.fromEntries(TEAMS.map(team => [team, 0]));
    const wins = Object.fromEntries(TEAMS.map(team => [team, 0]));
    const matches = {};

    function add(id, teams) {
      const ready = teams.every(Boolean);
      const rounds = ready ? state.elimination[id] : null;
      const record = rounds && rounds.teams.every((team, index) => team === teams[index]) ? rounds : null;
      const outcome = result(record, state.weights);
      if (outcome) {
        wins[outcome.winner.team] += 1;
        losses[outcome.loser.team] += 1;
      }
      matches[id] = { id, teams, ready, record, outcome };
      return matches[id];
    }

    function paired(first, second, side, id) {
      if (!first.outcome || !second.outcome) return [null, null];
      const candidates = [first.outcome[side], second.outcome[side]];
      const saved = savedMatches[id]?.teams;
      if (Array.isArray(saved) && saved.length === 2 && saved[0] !== saved[1]
        && saved.every(team => candidates.some(candidate => candidate.team === team))) return saved;
      return candidates
        .sort((a, b) => b.score - a.score || compareAttackTime(a, b)
          || compareWeight(a, b) || rank.indexOf(a.team) - rank.indexOf(b.team))
        .map(entry => entry.team);
    }

    const first = add("r1a", pairs[0]);
    const second = add("r1b", pairs[1]);
    const upper = add("upper", paired(first, second, "winner", "upper"));
    const lower1 = add("lower1", paired(first, second, "loser", "lower1"));
    const lower2 = add("lower2", [upper.outcome?.loser.team, lower1.outcome?.winner.team]);
    const final = add("final", [upper.outcome?.winner.team, lower2.outcome?.winner.team]);
    const champion = final.outcome?.winner.team ?? null;
    return { matches, wins, losses, champion };
  }

  function standings(state) {
    const { matches, wins } = bracket(state);
    const placements = [
      matches.final.outcome?.winner.team,
      matches.final.outcome?.loser.team,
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
    const matches = MATCHES.map(({ id }) => state.elimination[id]).filter(Boolean);
    return Object.values(state.qualification).concat(matches)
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
    if (state.teamNames !== undefined && (!map(state.teamNames) || !Object.entries(state.teamNames).every(([team, name]) =>
      TEAMS.includes(team) && validTeamName(name)))) return false;
    if (state.weights !== undefined && (!map(state.weights) || !Object.entries(state.weights).every(([team, grams]) =>
      state.draw.includes(team) && Number.isSafeInteger(grams) && grams > 0))) return false;
    if (state.seedOrder !== undefined && (!list(state.seedOrder, TEAMS.length)
      || new Set(state.seedOrder).size !== TEAMS.length
      || !state.seedOrder.every(team => state.draw.includes(team) && state.qualification[team]?.submitted))) return false;
    if (!Object.keys(state.elimination).every(id => id === "reset" || MATCHES.some(match => match.id === id))) return false;
    const checked = { ...state, elimination: {} };
    const pairs = openingPairs(state, seedOrder(state));
    for (const { id } of MATCHES) {
      if (!Object.hasOwn(state.elimination, id)) continue;
      const record = state.elimination[id];
      const match = bracket(checked, pairs, state.elimination).matches[id];
      if (!match.ready || !validRecord(record, match.teams)) return false;
      checked.elimination[id] = record;
    }
    // Keep existing backups readable while excluding the former extra match from the active bracket.
    if (Object.hasOwn(state.elimination, "reset")) {
      const final = bracket(checked, pairs, state.elimination).matches.final;
      if (!final.ready || !validRecord(state.elimination.reset, final.teams)) return false;
    }
    return runningClocks(state).length <= 1;
  }

  const tournament = {
    TEAMS, TEAM_NAME_LIMIT, PREP_MS, RACE_MS, GRAMS_PER_KILOGRAM, PICKUP, PLACEMENT, MULTIPLIERS, MAX_ATTACK, MATCHES,
    emptyState, resetEvent, defaultTeamName, teamName, validTeamName, drawTeams, newRecord, resetScores, roundScore, totals, clock, savedTime, officialSeconds, rankings,
    seedOrder, matchDecision, bracket, standings, canReopen, runningClocks, settleClocks, timerFinished, upgradeState, validState,
  };
  if (typeof module === "object") module.exports = tournament;
  else root.Tournament = tournament;
}(globalThis));
