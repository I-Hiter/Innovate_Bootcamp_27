const assert = require("node:assert/strict");
const { test } = require("node:test");
const T = require("../bootcamp-tournament-rules.js");

const now = Date.now();
const finishedClock = seconds => ({ startAt: now - 300_000, elapsedMs: seconds * 1000 });

test("team names are optional, survive an event reset, and stay tied to their team IDs", () => {
  const state = T.emptyState();
  assert.equal(T.teamName(state, "A"), "A队");
  state.teamNames = { A: '银河 <A> & "翼"', D: "星火" };
  state.draw = [...T.TEAMS];
  qualifier(state, "A", 1);
  assert.ok(T.validState(state));
  const reset = T.resetEvent(state);
  assert.deepEqual(reset.draw, []);
  assert.deepEqual(reset.qualification, {});
  assert.equal(T.teamName(reset, "A"), state.teamNames.A);
  assert.equal(T.teamName(reset, "D"), "星火");
  assert.ok(T.validState(reset));
  delete reset.teamNames.A;
  assert.equal(T.teamName(reset, "A"), "A队");
  assert.equal(T.teamName(state, "A"), '银河 <A> & "翼"');
  assert.equal(T.validState({ ...reset, teamNames: { E: "无效" } }), false);
  assert.equal(T.validState({ ...reset, teamNames: { A: " ".repeat(30) } }), false);
  assert.ok(T.validState({ ...reset, teamNames: { A: "队".repeat(48) } }));
  assert.equal(T.validState({ ...reset, teamNames: { A: "队".repeat(49) } }), false);
});

function qualifier(state, team, areas, seconds = 240) {
  const record = T.newRecord([team]);
  record.rounds[0].areas = record.rounds[0].areas.map((_, index) => index < areas);
  record.rounds[0].timer = finishedClock(seconds);
  record.submitted = true;
  state.qualification[team] = record;
  return record.rounds[0];
}

function fullAttack(round) {
  round.areas.fill(true);
  round.bonus = true;
  for (const item of [...round.pickup, ...round.placement]) {
    item.done = true;
    item.multiplier = 14;
  }
}

function play(state, id, winningTeam, extra = false) {
  const match = T.bracket(state).matches[id];
  assert.ok(match.ready, id);
  const record = T.newRecord(match.teams);
  const winner = match.teams.indexOf(winningTeam);
  assert.notEqual(winner, -1);
  record.rounds[winner].bonus = true;
  record.rounds[winner].areas[0] = extra;
  for (const round of record.rounds) round.timer = finishedClock(240);
  record.submitted = true;
  if (!Object.keys(state.elimination).length) state.seedOrder = T.seedOrder(state);
  state.elimination[id] = record;
  assert.equal(T.bracket(state).matches[id].outcome.winner.team, winningTeam);
  assert.ok(T.validState(JSON.parse(JSON.stringify(state))));
}

test("score matches the template, including dropped objects and defender interference", () => {
  const record = T.newRecord(["A", "B"]);
  const [first, second] = record.rounds;
  first.areas = [true, false, true];
  first.pickup = [
    { done: true, dropped: true, multiplier: 10 },
    { done: true, dropped: true, multiplier: 12 },
    { done: true, dropped: false, multiplier: 14 },
  ];
  first.placement = [
    { done: true, blocked: true, multiplier: 14 },
    { done: true, blocked: false, multiplier: 12 },
    { done: false, blocked: true, multiplier: 14 },
  ];
  first.bonus = true;
  second.placement[1] = { done: true, blocked: true, multiplier: 10 };
  second.areas[0] = true;
  assert.equal(T.roundScore(first).attack, 20 + 60 + 70 + 36 + 50);
  assert.equal(T.roundScore(first).defense, 28);
  assert.deepEqual(T.totals(record), [266, 38]);
});

test("resetting scores clears both rounds and retains their preparation and race clocks", () => {
  const record = T.newRecord(["A", "B"]);
  record.tieWinner = "A";
  const [first, second] = record.rounds;
  first.areas[0] = true;
  first.pickup[0] = { done: true, dropped: true, multiplier: 14 };
  first.timer = finishedClock(180);
  second.placement[0] = { done: true, blocked: true, multiplier: 12 };
  second.bonus = true;
  second.preparation = { startAt: now, elapsedMs: null };
  const reset = T.resetScores(record);
  assert.deepEqual(T.totals(reset), [0, 0]);
  assert.deepEqual(reset.rounds[0].pickup[0], { done: false, dropped: false, multiplier: 10 });
  assert.deepEqual(reset.rounds[1].placement[0], { done: false, blocked: false, multiplier: 10 });
  assert.equal(reset.tieWinner, null);
  assert.deepEqual(reset.rounds[0].timer, first.timer);
  assert.deepEqual(reset.rounds[1].preparation, second.preparation);
  assert.ok(first.areas[0]);
});

test("preparation expires independently and the race records the full four minutes on expiry", () => {
  const state = T.emptyState();
  state.draw = T.drawTeams(() => 0.5);
  assert.deepEqual([...state.draw].sort(), T.TEAMS);
  const record = state.qualification.A = T.newRecord(["A"]);
  const [round] = record.rounds;
  round.preparation = { startAt: now, elapsedMs: null };
  assert.deepEqual(T.clock(round.preparation, T.PREP_MS, now + 59_999), { phase: "running", remaining: 1, elapsed: 59_999 });
  T.settleClocks(state, now + 60_000);
  assert.equal(round.preparation.elapsedMs, 60_000);
  assert.equal(round.timer, null);
  round.timer = { startAt: now + 60_000, elapsedMs: null };
  assert.deepEqual(T.clock(round.timer, T.RACE_MS, now + 73_500), { phase: "running", remaining: 226_500, elapsed: 13_500 });
  T.settleClocks(state, now + 900_000);
  assert.equal(T.savedTime(round), 240_000);
  assert.equal(T.runningClocks(state).length, 0);
});

test("legacy race times migrate and a skipped timer does not win a full-score time tie-break", () => {
  const old = T.emptyState();
  old.version = 1;
  old.draw = [...T.TEAMS];
  qualifier(old, "A", 1, 240);
  delete old.qualification.A.rounds[0].preparation;
  const state = T.upgradeState(old, now);
  assert.ok(T.validState(state));
  assert.equal(state.qualification.A.rounds[0].preparation.elapsedMs, T.PREP_MS);
  assert.equal(T.savedTime(state.qualification.A.rounds[0]), T.RACE_MS);
  qualifier(state, "B", 1, 220);
  fullAttack(state.qualification.B.rounds[0]);
  const round = state.qualification.A.rounds[0];
  fullAttack(round);
  round.timer = { startAt: null, elapsedMs: null, skipped: true };
  assert.ok(T.timerFinished(round.timer));
  assert.ok(T.validState(state));
  assert.deepEqual(T.rankings(state).map(entry => entry.team), ["B", "A"]);
});

test("seeding waits for all results; tie-breaks and winner ordering determine the red slot", () => {
  const state = T.emptyState();
  state.draw = ["D", "C", "A", "B"];
  qualifier(state, "A", 2, 240);
  qualifier(state, "B", 2, 205);
  qualifier(state, "D", 2, 205);
  assert.equal(T.bracket(state).matches.r1a.ready, false);
  qualifier(state, "C", 3);
  assert.equal(T.bracket(state).matches.r1a.ready, false);
  state.weights = { A: 1100, B: 1200, C: 2000, D: 1050 };
  assert.deepEqual(T.rankings(state).map(entry => entry.team), ["C", "D", "A", "B"]);
  state.weights.A = 1300;
  assert.deepEqual(T.rankings(state).map(entry => entry.team), ["C", "D", "B", "A"]);
  assert.deepEqual(T.bracket(state).matches.r1a.teams, ["C", "D"]);
  assert.deepEqual(T.bracket(state).matches.r1b.teams, ["B", "A"]);
  play(state, "r1a", "C");
  state.weights.B = 1350;
  state.weights.A = 1150;
  assert.deepEqual(T.seedOrder(state), ["C", "D", "B", "A"]);
  play(state, "r1b", "B", true);
  assert.deepEqual(T.bracket(state).matches.upper.teams, ["B", "C"]);
  assert.equal(T.canReopen(state, "qualification", "A"), false);
  play(state, "upper", "C");
  assert.equal(T.canReopen(state, "elimination", "r1a"), false);
});

test("qualification compares whole seconds at full score and weighs teams tied to the second", () => {
  const state = T.emptyState();
  state.draw = [...T.TEAMS];
  state.weights = { A: 900, B: 1200, C: 2000, D: 500 };
  const first = qualifier(state, "A", 0, 101.150);
  const second = qualifier(state, "B", 0, 100.125);
  qualifier(state, "C", 3, 110);
  qualifier(state, "D", 2, 95);
  fullAttack(first);
  fullAttack(second);
  assert.equal(T.totals(state.qualification.A)[0], 388);
  assert.deepEqual(T.seedOrder(state), ["B", "A", "C", "D"]);
  first.timer = finishedClock(100.150);
  assert.equal(T.officialSeconds(T.savedTime(first)), 101);
  assert.deepEqual(T.seedOrder(state), ["A", "B", "C", "D"]);
  state.weights.B = 900;
  assert.equal(T.seedOrder(state), null);
  assert.equal(T.bracket(state).matches.r1a.ready, false);
});

test("knockout winner compares combined score, each team's attack time and weight", () => {
  const record = T.newRecord(["A", "B"]);
  const [first, second] = record.rounds;
  first.timer = finishedClock(130);
  second.timer = finishedClock(90);
  const weights = { A: 1000, B: 1200 };
  second.bonus = true;
  assert.deepEqual(T.matchDecision(record, weights), { winner: "B", reason: "score" });
  first.bonus = true;
  assert.deepEqual(T.totals(record), [50, 50]);
  assert.deepEqual(T.matchDecision(record), { winner: "B", reason: "time" });
  first.timer = finishedClock(90.250);
  second.timer = finishedClock(90.125);
  assert.deepEqual(T.matchDecision(record, weights), { winner: "A", reason: "weight" });
  assert.deepEqual(T.matchDecision(record), { winner: null, reason: "weight-missing" });
  assert.deepEqual(T.matchDecision(record, { A: 1000, B: 1000 }), { winner: null, reason: "weight-equal" });
  first.placement[0].done = true;
  first.placement[0].blocked = true;
  assert.deepEqual(T.totals(record), [50, 70]);
  assert.deepEqual(T.matchDecision(record, weights), { winner: "B", reason: "score" });
});

test("first-round winners use attack time then weight for seeding and keep assigned colors", () => {
  const state = T.emptyState();
  state.draw = [...T.TEAMS];
  T.TEAMS.forEach((team, index) => qualifier(state, team, 3 - index));
  state.weights = { A: 1200, C: 1000 };
  play(state, "r1a", "A");
  play(state, "r1b", "C");
  state.elimination.r1a.rounds[0].timer = finishedClock(180);
  assert.deepEqual(T.bracket(state).matches.upper.teams, ["A", "C"]);
  state.elimination.r1b.rounds[0].timer = finishedClock(180);
  assert.deepEqual(T.bracket(state).matches.upper.teams, ["C", "A"]);
  state.elimination.upper = T.newRecord(["C", "A"]);
  state.weights.A = 850;
  assert.ok(T.validState(state));
  assert.deepEqual(T.bracket(state).matches.upper.teams, ["C", "A"]);
});

test("a saved first-round sheet keeps the legacy matchups", () => {
  const state = T.emptyState();
  state.draw = [...T.TEAMS];
  T.TEAMS.forEach((team, index) => qualifier(state, team, 3 - index));
  state.elimination.r1b = T.newRecord(["B", "C"]);
  assert.ok(T.validState(state));
  assert.deepEqual(T.bracket(state).matches.r1a.teams, ["A", "D"]);
  play(state, "r1b", "C");
  assert.equal(T.bracket(state).wins.C, 1);
  assert.equal(T.bracket(state).losses.B, 1);
});

test("the final decides first and second place on either team's win", () => {
  for (const finalWinner of ["A", "C"]) {
    const state = T.emptyState();
    state.draw = [...T.TEAMS];
    T.TEAMS.forEach((team, index) => qualifier(state, team, 3 - index));
    const tied = T.newRecord(["A", "B"]);
    tied.rounds.forEach(round => { round.timer = finishedClock(240); });
    tied.submitted = true;
    state.elimination.r1a = tied;
    assert.equal(T.validState(state), false);
    tied.tieWinner = "A";
    assert.ok(T.validState(state));
    play(state, "r1b", "C");
    play(state, "upper", "A");
    play(state, "lower1", "B");
    play(state, "lower2", "C");
    const lowerRound = state.elimination.lower2;
    lowerRound.rounds[lowerRound.teams.indexOf("C")].timer = finishedClock(75);
    play(state, "final", finalWinner);
    const { losses, champion, matches } = T.bracket(state);
    assert.equal(champion, finalWinner);
    assert.equal(Object.hasOwn(matches, "reset"), false);
    assert.equal(losses.A, finalWinner === "A" ? 0 : 1);
    assert.equal(losses.C, finalWinner === "A" ? 2 : 1);
    assert.equal(losses.B, 2);
    assert.equal(losses.D, 2);
    const places = T.standings(state);
    assert.deepEqual(places.map(entry => entry.team), finalWinner === "A"
      ? ["A", "C", "B", "D"] : ["C", "A", "B", "D"]);
    assert.deepEqual(places.find(entry => entry.team === "C").stats, {
      wins: finalWinner === "A" ? 2 : 3,
      highScore: 50,
      bestTimeMs: 75_000,
    });
    assert.deepEqual(places[3].stats, { wins: 0, highScore: 0, bestTimeMs: 240_000 });

    if (finalWinner === "C") {
      const oldExtra = state.elimination.reset = T.newRecord(matches.final.teams);
      oldExtra.rounds[0].timer = { startAt: now, elapsedMs: null };
      assert.ok(T.validState(state));
      assert.deepEqual(T.runningClocks(state), []);
      oldExtra.rounds.forEach(round => { round.timer = finishedClock(240); });
      oldExtra.rounds[0].bonus = true;
      oldExtra.submitted = true;
      assert.ok(T.validState(state));
      assert.deepEqual(T.standings(state), places);
    }
  }
});
