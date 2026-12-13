(() => {
  "use strict";

  const Excel = window.XLSX;
  const T = window.Tournament;

  function duration(ms) {
    return ms == null ? null : { t: "n", v: T.officialSeconds(ms) / 86400, z: "[m]:ss" };
  }

  function officialTime(round) {
    if (!round) return null;
    return round.timer?.skipped ? "已跳过" : duration(T.savedTime(round));
  }

  function addSheet(book, name, headers, rows, widths) {
    const sheet = Excel.utils.aoa_to_sheet([headers, ...rows]);
    sheet["!cols"] = widths.map(wch => ({ wch }));
    sheet["!rows"] = [{ hpt: 21 }];
    sheet["!autofilter"] = { ref: sheet["!ref"] };
    Excel.utils.book_append_sheet(book, sheet, name);
  }

  function write(state) {
    const book = Excel.utils.book_new();
    const teamName = team => team ? T.teamName(state, team) : "待定";
    const rank = T.rankings(state);
    const seeded = Boolean(T.seedOrder(state, rank));
    const { matches, losses } = T.bracket(state);
    const places = ["冠军", "亚军", "季军", "殿军"];

    addSheet(book, "赛事名次", ["名次", "队伍", "淘汰赛胜场", "淘汰赛负场", "单场最高得分", "最快正式用时"],
      T.standings(state).map(({ place, team, stats }) => [
        places[place - 1], team ? teamName(team) : "待决出", stats?.wins, team ? losses[team] : null,
        stats?.highScore, duration(stats?.bestTimeMs),
      ]), [12, 13, 15, 15, 17, 18]);

    const draws = state.draw.length ? state.draw : T.TEAMS.map(() => null);
    addSheet(book, "排位赛", ["抽签顺序", "队伍", "排名", "得分", "正式用时", "状态", "车体重量（kg）"],
      draws.map((team, index) => {
        const position = rank.findIndex(entry => entry.team === team);
        const record = team ? state.qualification[team] : null;
        const grams = state.weights?.[team];
        return [
          index + 1, teamName(team), seeded ? position + 1 : null,
          rank[position]?.score, officialTime(record?.rounds[0]),
          !team ? "待抽签" : record?.submitted ? "已登记" : "待登记",
          grams == null ? null : grams / T.GRAMS_PER_KILOGRAM,
        ];
      }), [14, 13, 10, 10, 17, 14, 18]);

    addSheet(book, "淘汰赛",
      ["场次", "阶段", "红方", "红方得分", "红方正式用时", "蓝方", "蓝方得分", "蓝方正式用时", "获胜队", "状态"],
      T.MATCHES.flatMap(({ id, title }, index) => {
        const { teams, record, outcome, ready, needed } = matches[id];
        if (!needed) return [];
        const scores = outcome ? T.totals(record) : [];
        return [[
          index + 1, title, teamName(teams[0]), scores[0], officialTime(record?.rounds[0]),
          teamName(teams[1]), scores[1], officialTime(record?.rounds[1]),
          outcome ? teamName(outcome.winner.team) : null,
          outcome ? "已结束" : ready ? record ? "计分中" : "待比赛" : "待对阵",
        ]];
      }), [10, 27, 12, 13, 18, 12, 13, 18, 12, 13]);

    const details = draws.flatMap((team, index) => {
      const record = state.qualification[team];
      return record?.submitted ? [{ name: `排位 ${index + 1} · ${team} 队`, record }] : [];
    });
    T.MATCHES.forEach(({ id, title }, index) => {
      const { record, outcome } = matches[id];
      if (outcome) details.push({ name: `${index + 1} · ${title}`, record, winner: outcome.winner.team });
    });
    return window.BootcampScoreSheetExport.write(book, details, teamName);
  }

  window.BootcampExcelExport = { write };
})();
