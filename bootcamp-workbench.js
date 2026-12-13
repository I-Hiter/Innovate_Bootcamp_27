(() => {
  "use strict";

  const T = window.Tournament;
  const STORAGE_KEY = "innovate-bootcamp-27-tournament-v1";
  const liveConfig = window.BootcampLiveConfig || {};
  const sharedMode = liveConfig.enabled === true;
  const app = document.querySelector("#app");
  const status = document.querySelector("#storage-status");
  const liveLink = document.querySelector("#live-link");
  const notice = document.querySelector("#notice");
  const importFile = document.querySelector("#import-file");
  const drawDialog = document.querySelector("#draw-dialog");
  const drawPreview = document.querySelector("#draw-preview");
  const resetDialog = document.querySelector("#reset-dialog");
  const resetFeedback = resetDialog.querySelector("#reset-feedback");
  const resetCancel = resetDialog.querySelector('[data-action="cancel-reset"]');
  const resetConfirm = resetDialog.querySelector('[data-action="confirm-reset"]');
  const exportDialog = document.querySelector("#export-dialog");
  const exportFeedback = document.querySelector("#export-feedback");
  const judgeDialog = document.querySelector("#judge-dialog");
  const judgeForm = document.querySelector("#judge-form");
  const judgeFeedback = document.querySelector("#judge-feedback");
  const htmlEntities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const sources = {
    r1a: ["排位第 1", "排位第 2"],
    r1b: ["排位第 3", "排位第 4"],
    upper: ["首轮获胜队 · 高分", "首轮获胜队 · 次高分"],
    lower1: ["首轮落败队 · 高分", "首轮落败队 · 次高分"],
    lower2: ["第 3 场落败队", "第 4 场获胜队"],
    final: ["第 3 场获胜队", "第 5 场获胜队"],
    reset: ["决赛红方", "决赛蓝方"],
  };
  let state = T.emptyState();
  let stored = null;
  let selectedRound = 0;
  let followLiveRound = true;
  let noticeTimeout;
  let storageIssue = false;
  let pendingDraw = [];
  let resetRequest = null;
  let exportSnapshot = null;
  let bracketObserver;
  let liveClient = null;
  let sharedRevision = null;
  let sharedReferee = false;
  let sharedConnected = false;
  let savingShared = false;
  let signingIn = false;
  let refreshRequest = 0;
  const bracketRoutes = [
    ["r1a", "upper", "win", .35], ["r1b", "upper", "win", .35],
    ["r1a", "lower1", "loss", .7], ["r1b", "lower1", "loss", .7],
    ["upper", "final", "win", .4], ["upper", "lower2", "loss", .7],
    ["lower1", "lower2", "win", .35], ["lower2", "final", "win", .7],
    ["final", "reset", "win", .5],
  ];

  function tell(message) {
    clearTimeout(noticeTimeout);
    notice.textContent = message;
    notice.hidden = false;
    noticeTimeout = setTimeout(() => { notice.hidden = true; }, 5500);
  }

  function storageLabel(problem) {
    status.classList.toggle("warning", problem);
    if (sharedMode) {
      if (!sharedConnected) status.lastChild.textContent = problem ? "共享赛事连接中断" : "正在连接共享赛事";
      else if (savingShared) status.lastChild.textContent = "正在保存到云端";
      else status.lastChild.textContent = sharedReferee ? "裁判 · 云端保存" : "实时赛果 · 只读";
      return;
    }
    status.lastChild.textContent = problem ? "本机存储不可用" : "本机自动保存";
  }

  function canEdit() {
    return !sharedMode || (sharedReferee && sharedConnected);
  }

  function stateVersion() {
    return sharedMode ? sharedRevision : stored;
  }

  function acceptSharedRow(row) {
    if (!T.validState(row.state) || !Number.isSafeInteger(row.revision) || row.revision < 0) {
      throw new Error("Invalid shared tournament data");
    }
    if (sharedReferee !== row.referee) selectedRound = 0;
    state = row.state;
    sharedRevision = row.revision;
    sharedReferee = row.referee;
    sharedConnected = true;
  }

  async function refreshSharedState() {
    if (!liveClient || savingShared || signingIn) return false;
    const request = ++refreshRequest;
    try {
      const row = await liveClient.read();
      if (request !== refreshRequest) return false;
      const changed = sharedReferee !== row.referee || sharedRevision !== row.revision || !sharedConnected;
      acceptSharedRow(row);
      storageLabel(false);
      if (changed) render();
      return true;
    } catch {
      if (request === refreshRequest) {
        sharedConnected = false;
        storageLabel(true);
        render();
      }
      return false;
    }
  }

  async function startShared() {
    try {
      liveClient = await window.BootcampLiveSync.connect(liveConfig);
      liveClient.watch(refreshSharedState);
      await refreshSharedState();
      if (!sharedConnected) render();
    } catch {
      storageLabel(true);
    }
    if (liveClient) {
      setInterval(refreshSharedState, 15_000);
      window.addEventListener("online", refreshSharedState);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) refreshSharedState();
      });
    }
  }

  async function saveShared(next) {
    if (!canEdit() || !liveClient) {
      tell("请在共享赛事连接后使用已授权的裁判账号登记。");
      return false;
    }
    if (savingShared) {
      tell("上一项操作正在保存，请稍后重试。");
      return false;
    }
    savingShared = true;
    refreshRequest += 1;
    storageLabel(false);
    let message;
    try {
      if (!T.validState(next)) throw new Error("Invalid tournament data");
      const row = await liveClient.save(next, sharedRevision);
      if (row) {
        acceptSharedRow(row);
        return true;
      }
      message = "赛事数据有更新，请核对后重新操作。";
    } catch {
      message = "云端保存未确认，正在重新读取赛果。";
    } finally {
      savingShared = false;
      storageLabel(!sharedConnected);
    }
    await refreshSharedState();
    tell(message);
    return false;
  }

  function loadState() {
    try {
      stored = localStorage.getItem(STORAGE_KEY);
      const loaded = stored === null ? T.emptyState() : T.upgradeState(JSON.parse(stored));
      if (!T.validState(loaded)) throw new Error("Invalid tournament data");
      state = loaded;
      storageIssue = false;
      storageLabel(false);
    } catch {
      storageIssue = true;
      storageLabel(true);
      tell("无法读取本机赛事数据。已有备份时可通过「导入备份」恢复。");
    }
  }

  function save(next, restoring = false) {
    if (!restoring && !next.seedOrder && !Object.keys(state.elimination).length && Object.keys(next.elimination).length) {
      next.seedOrder = T.seedOrder(state);
    }
    return sharedMode ? saveShared(next) : saveLocal(next, restoring);
  }

  function saveLocal(next, restoring) {
    if (storageIssue && !restoring) {
      tell("本机存储不可用，操作未保存。");
      return false;
    }
    try {
      if (localStorage.getItem(STORAGE_KEY) !== stored) {
        loadState();
        render();
        tell("赛事记录已在另一个标签页更新，请重新操作。");
        return false;
      }
      const serialized = JSON.stringify(next);
      localStorage.setItem(STORAGE_KEY, serialized);
      stored = serialized;
      state = next;
      storageIssue = false;
      storageLabel(false);
      return true;
    } catch {
      storageIssue = true;
      storageLabel(true);
      tell("保存失败，请检查浏览器是否允许保存本机数据。");
      return false;
    }
  }

  function previousLocalState() {
    if (!sharedMode || !canEdit()) return null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const previous = raw && T.upgradeState(JSON.parse(raw));
      return previous && T.validState(previous) && previous.draw.length ? previous : null;
    } catch {
      return null;
    }
  }

  function clockText(seconds) {
    return [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, "0")).join(":");
  }

  function timeLabel(round) {
    if (round.timer?.skipped) return "已跳过";
    const seconds = T.officialSeconds(T.savedTime(round));
    return seconds === null ? "—" : clockText(seconds);
  }

  function route() {
    const [, stage, id] = location.hash.match(/^#score\/(q|e)\/([a-zA-Z0-9]+)$/) || [];
    if (stage === "q" && T.TEAMS.includes(id)) {
      return { kind: "qualification", id, teams: [id], ready: state.draw.includes(id), title: `${teamLabel(id)}排位赛` };
    }
    if (stage === "e" && T.MATCHES.some(match => match.id === id)) {
      const { ready, teams } = T.bracket(state).matches[id];
      return { kind: "elimination", id, teams, ready, title: T.MATCHES.find(match => match.id === id).title };
    }
    return null;
  }

  function scoreLink(kind, id) {
    return `#score/${kind === "qualification" ? "q" : "e"}/${id}`;
  }

  function findLive() {
    for (const kind of ["qualification", "elimination"]) {
      for (const [id, record] of Object.entries(state[kind])) {
        if (record.rounds.some(round => [round.preparation, round.timer].some(timer => timer && !T.timerFinished(timer)))) {
          return scoreLink(kind, id);
        }
      }
    }
    return null;
  }

  function teamMark(team, color = "") {
    return `<span class="team-mark ${color}" aria-hidden="true">${team || "–"}</span>`;
  }

  function teamLabel(team) {
    return T.teamName(state, team).replace(/[&<>"']/g, character => htmlEntities[character]);
  }

  function badge(label, style = "") {
    return `<span class="badge ${style}">${label}</span>`;
  }

  function canDraw() {
    return canEdit() && Object.keys(state.qualification).length === 0;
  }

  function previewDraw() {
    pendingDraw = T.drawTeams();
    drawPreview.innerHTML = pendingDraw.map(team => `<li>${teamMark(team)}<strong>${teamLabel(team)}</strong></li>`).join("");
  }

  function matchCard(match, shortTitle) {
    const { id, teams, ready, record, outcome } = match;
    const scores = outcome ? T.totals(record) : [];
    const number = T.MATCHES.findIndex(entry => entry.id === id) + 1;
    const body = `
      <div class="match-head"><span class="match-number">${String(number).padStart(2, "0")}</span><span>${shortTitle}</span>
        ${outcome ? badge("已结束", "done") : ready ? badge(record ? "计分中" : "待比赛", "ready") : ""}</div>
      ${teams.map((team, index) => `
        <div class="match-team ${outcome?.winner.team === team && team ? "match-winner" : ""}">
          ${teamMark(team, index === 0 ? "red" : "blue")}
          <span class="match-name">${team ? teamLabel(team) : sources[id][index]}</span>
          ${outcome?.winner.team === team && team ? badge("胜", "done") : ""}
          <strong>${scores[index] ?? "—"}</strong>
        </div>`).join("")}`;
    return ready
      ? `<a data-match="${id}" class="match-card interactive" href="${scoreLink("elimination", id)}" aria-label="${shortTitle}，${teamLabel(teams[0])} 对 ${teamLabel(teams[1])}，${outcome ? "查看计分" : "打开计分表"}">${body}</a>`
      : `<div data-match="${id}" class="match-card pending">${body}</div>`;
  }

  function drawBracketLines(board) {
    const canvas = board.querySelector("canvas");
    const { x, y, width, height } = board.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.ceil(width * ratio);
    canvas.height = Math.ceil(height * ratio);
    const pen = canvas.getContext("2d");
    if (!pen) return;
    pen.scale(ratio, ratio);
    pen.lineWidth = 1.4;
    for (const [from, to, result, bend] of bracketRoutes) {
      const origin = board.querySelector(`[data-match="${from}"]`)?.getBoundingClientRect();
      const target = board.querySelector(`[data-match="${to}"]`)?.getBoundingClientRect();
      if (!origin || !target) continue;
      const endX = target.left - x;
      const endY = target.top + target.height / 2 - y;
      pen.strokeStyle = result === "win" ? "#cfa763" : "#8ab7d0";
      pen.setLineDash(result === "win" ? [] : [4, 4]);
      pen.beginPath();
      if (from === "final") {
        const center = origin.left + origin.width / 2 - x;
        pen.moveTo(center, origin.bottom - y);
        pen.lineTo(center, target.top - y);
      } else {
        const startX = origin.right - x;
        const startY = origin.top + origin.height / 2 - y;
        const midX = startX + (endX - startX) * bend;
        pen.moveTo(startX, startY);
        pen.lineTo(midX, startY);
        pen.lineTo(midX, endY);
        pen.lineTo(endX, endY);
        pen.moveTo(endX - 5, endY - 3);
        pen.lineTo(endX, endY);
        pen.lineTo(endX - 5, endY + 3);
      }
      pen.stroke();
    }
  }

  function dashboard(stage) {
    const rank = T.rankings(state);
    const bracket = T.bracket(state);
    const { matches } = bracket;
    const complete = Object.values(matches).filter(match => match.outcome).length;
    const last = matches.reset.needed ? 7 : 6;
    return `
      <section class="hero" aria-labelledby="event-title">
        <div class="hero-copy">
          <p class="eyebrow">赛事工作台</p>
          <div class="hero-title">
            <h1 id="event-title"><span>27科创营</span> <span>结营项目</span></h1>
            <img class="bootcamp-mark" src="assets/bootcamp-logo-white.png" width="909" height="781" alt="科创训练营 Logo">
          </div>
          <p class="hero-subtitle">排位赛 / 双败淘汰赛</p>
        </div>
        <img class="hero-motto" src="assets/hit-robotics-motto.png" width="1770" height="777" alt="队训：极限犹可突破，至臻亦不可止">
        <div class="hero-stats">
          <div><span>参赛队伍</span><strong>4</strong></div>
          <div><span>排位赛进度</span><strong>${rank.length}<small> / 4</small></strong></div>
          <div><span>淘汰赛进度</span><strong>${complete}<small> / ${last}</small></strong></div>
        </div>
      </section>

      <div class="schedule-stages" id="schedule-stages">
        <nav class="schedule-tabs" aria-label="比赛阶段">
          <a href="#qualification"${stage === "qualification" ? ' aria-current="page"' : ""}>排位赛</a>
          <a href="#elimination"${stage === "elimination" ? ' aria-current="page"' : ""}>淘汰赛</a>
        </nav>
        ${stage === "elimination" ? eliminationSchedule(bracket, matches.r1a.ready) : qualificationSchedule(rank)}
      </div>
      ${canEdit() ? teamNamesPanel() : ""}`;
  }

  function teamNamesPanel() {
    return `<section class="stage team-names-panel" aria-labelledby="team-names-title">
      <div class="stage-head"><h2 id="team-names-title">队名设置</h2></div>
      <div class="team-names-grid">${T.TEAMS.map(team => `
        <form class="team-name-form" data-name-team="${team}">
          <label for="team-name-${team}">${team} 队</label>
          <input id="team-name-${team}" name="teamName" value="${teamLabel(team)}" maxlength="${T.TEAM_NAME_LIMIT}" required>
          <div class="team-name-actions">
            <button type="submit" class="button primary" aria-label="保存 ${team} 队队名">保存</button>
            <button type="button" class="button secondary" data-action="reset-team-name" data-team="${team}" aria-label="恢复 ${team} 队默认队名">恢复默认</button>
          </div>
        </form>`).join("")}</div>
    </section>`;
  }

  function qualificationSchedule(rank) {
    const draws = state.draw.length ? state.draw : [null, null, null, null];
    const seeded = Boolean(T.seedOrder(state, rank));
    return `
      <section class="stage" aria-labelledby="qualification-title">
        <div class="stage-head">
          <div><h2 id="qualification-title">排位赛</h2><p>按抽签顺序上场，每队单独进攻一轮。</p></div>
          <div class="stage-actions">
            ${state.draw.length ? badge(seeded ? "排名已确定" : rank.length === 4 ? "待区分同分队伍" : "抽签已完成", "done") : ""}
            ${canDraw() ? `<button class="button primary" type="button" data-action="draw">${state.draw.length ? "重新抽签" : "开始抽签"}</button>` : ""}
          </div>
        </div>
        <div class="table-wrap">
          <table class="schedule">
            <thead><tr><th scope="col">抽签顺序</th><th scope="col">队伍</th><th scope="col">得分</th><th scope="col">攻方用时</th><th scope="col">车体重量（kg）</th><th scope="col">排名</th><th scope="col">计分表</th></tr></thead>
            <tbody>${draws.map((team, index) => {
              const place = rank.findIndex(entry => entry.team === team);
              const entry = rank[place];
              const record = team ? state.qualification[team] : null;
              const grams = state.weights?.[team];
              const kilograms = grams == null ? null : grams / T.GRAMS_PER_KILOGRAM;
              return `<tr>
                <td class="order">${String(index + 1).padStart(2, "0")}</td>
                <td>${team
                  ? `<a class="team-link" href="${scoreLink("qualification", team)}">${teamMark(team)}<strong>${teamLabel(team)}</strong></a>`
                  : `<span class="team-link muted">${teamMark(team)}待抽签</span>`}</td>
                <td class="numeric">${entry?.score ?? "—"}</td>
                <td class="numeric">${record ? timeLabel(record.rounds[0]) : "—"}</td>
                <td class="numeric">${team && canEdit() ? `<form class="weight-form" data-weight-team="${team}">
                  <input type="number" min="0.001" step="0.001" inputmode="decimal" value="${kilograms ?? ""}" aria-label="${teamLabel(team)}车体重量（kg）">
                  <button class="button secondary" type="submit" aria-label="保存${teamLabel(team)}重量">保存</button>
                </form>` : kilograms ?? "—"}</td>
                <td>${seeded && entry ? badge(`第 ${place + 1} 名`, "seed") : "—"}</td>
                <td>${team ? `<a class="text-link" href="${scoreLink("qualification", team)}">${canEdit() && !entry ? "计分" : "查看"}</a>` : "—"}</td>
              </tr>`;
            }).join("")}</tbody>
          </table>
        </div>
        <p class="stage-note">得分高者优先，同为满分（${T.MAX_ATTACK} 分）时，用时短者优先。其余同分或用时相同，车体较轻者优先。</p>
        ${!seeded && rank.length === 4 ? '<p class="stage-note">仍有同分队伍无法区分。请核对相关队伍的重量，排位确定后会生成淘汰赛对阵。</p>' : ""}
      </section>`;
  }

  function eliminationSchedule({ matches, wins, losses, champion }, seeded) {
    const decidingFinal = matches.reset.needed ? matches.reset : matches.final;
    const runnerUp = champion ? decidingFinal.outcome.loser.team : null;
    return `
      <section class="stage elimination-stage" aria-labelledby="elimination-title">
        <div class="stage-head">
          <div><h2 id="elimination-title">淘汰赛</h2><p>红方先攻，第二轮攻守交换。<br>两轮总分高者优先。若总分相同，各自攻方用时短者优先，再为重量较轻者优先。</p></div>
          ${champion ? "" : badge(seeded ? "对阵已生成" : "等待排位结果", seeded ? "done" : "")}
        </div>
        <div class="bracket-key">
          <span class="win-line">WIN</span><span class="loss-line">LOSS</span><span class="bracket-scroll-hint">左右滑动查看完整对阵</span>
        </div>
        <div class="bracket-scroll" tabindex="0" role="region" aria-label="双败淘汰赛对阵">
          <div class="bracket">
            <canvas aria-hidden="true"></canvas>
            <h3 class="bracket-stage bracket-opening">淘汰赛首轮</h3>
            <h3 class="bracket-stage bracket-groups">半决赛首轮</h3>
            <h3 class="bracket-stage bracket-advance">半决赛次轮</h3>
            <h3 class="bracket-stage bracket-finals">冠军争夺战</h3>
            <div class="bracket-lane upper-lane"><span>胜者组</span></div>
            <div class="bracket-lane lower-lane"><span>败者组</span></div>
            ${matchCard(matches.r1a, "首轮 · 第 1 场")}
            ${matchCard(matches.r1b, "首轮 · 第 2 场")}
            ${matchCard(matches.upper, "胜者组")}
            ${matchCard(matches.lower1, "败者组 · 第 1 场")}
            ${matchCard(matches.lower2, "败者组 · 第 2 场")}
            ${matchCard(matches.final, "决赛")}
            ${matches.reset.needed ? matchCard(matches.reset, "决赛加赛") : ""}
          </div>
        </div>
        <div class="losses" aria-label="各队淘汰赛胜负">
          ${T.TEAMS.map(team => {
            const eliminated = team !== runnerUp && losses[team] >= 2;
            return `<span class="${eliminated ? "eliminated" : ""}">${teamLabel(team)} <strong>${wins[team]} 胜 ${losses[team]} 负</strong>${eliminated ? " · 淘汰" : ""}</span>`;
          }).join("")}
        </div>
      </section>`;
  }

  function scoreChecks(round, score, locked, qualifying) {
    const disabled = locked ? "disabled" : "";
    const checkbox = (group, index, field, label, checked) => `<input type="checkbox" aria-label="${label}" data-group="${group}" data-index="${index}" data-field="${field}" ${checked ? "checked" : ""} ${disabled}>`;
    const multiplier = (group, index, label, value) => `
      <select aria-label="${label}倍率" data-group="${group}" data-index="${index}" data-field="multiplier" ${disabled}>
        ${T.MULTIPLIERS.map(option => `<option value="${option}" ${option === value ? "selected" : ""}>${option / 10}×</option>`).join("")}
      </select>`;
    return `
      <section class="score-section" aria-labelledby="area-title">
        <h3 id="area-title">到达区域 <span>每区 +10</span></h3>
        <div class="area-grid">${["B 区", "C 区", "D 区"].map((label, index) =>
          `<label class="check-tile">${checkbox("areas", index, "", `到达${label}`, round.areas[index])}<span>${label}</span>
          <strong data-points="areas-${index}">${score.areas[index]}</strong></label>`).join("")}</div>
      </section>
      <section class="score-section" aria-labelledby="pickup-title">
        <h3 id="pickup-title">取物得分</h3>
        <div class="table-wrap"><table class="score-table">
          <thead><tr><th scope="col">项目</th><th scope="col">完成</th><th scope="col">掉落</th><th scope="col">倍率</th><th scope="col">得分</th></tr></thead>
          <tbody>${T.PICKUP.map(([label, base], index) => {
            const item = round.pickup[index];
            return `<tr><th scope="row">${label} <small>+${base}</small></th>
              <td>${checkbox("pickup", index, "done", `取物${label}完成`, item.done)}</td>
              <td>${checkbox("pickup", index, "dropped", `取物${label}掉落`, item.dropped)}</td>
              <td>${multiplier("pickup", index, `取物${label}`, item.multiplier)}</td>
              <td data-points="pickup-${index}">${score.pickup[index]}</td></tr>`;
          }).join("")}</tbody>
        </table></div>
      </section>
      <section class="score-section" aria-labelledby="place-title">
        <h3 id="place-title">置物得分</h3>
        <div class="table-wrap"><table class="score-table">
          <thead><tr><th scope="col">项目</th><th scope="col">完成</th>${qualifying ? "" : '<th scope="col">被干扰</th>'}<th scope="col">倍率</th><th scope="col">攻方</th>${qualifying ? "" : '<th scope="col">守方</th>'}</tr></thead>
          <tbody>
            ${T.PLACEMENT.map(([label, base], index) => {
              const item = round.placement[index];
              return `<tr><th scope="row">${label} <small>+${base}</small></th>
                <td>${checkbox("placement", index, "done", `${label}完成`, item.done)}</td>
                ${qualifying ? "" : `<td>${checkbox("placement", index, "blocked", `${label}被干扰`, item.blocked)}</td>`}
                <td>${multiplier("placement", index, label, item.multiplier)}</td>
                <td data-points="placed-${index}">${score.placed[index]}</td>
                ${qualifying ? "" : `<td data-points="defended-${index}">${score.defended[index]}</td>`}</tr>`;
            }).join("")}
            <tr><th scope="row">额外 <small>+50</small></th><td>${checkbox("bonus", 0, "", "额外得分", round.bonus)}</td>
              ${qualifying ? "" : "<td>—</td>"}<td>—</td><td data-points="bonus">${score.bonus}</td>${qualifying ? "" : "<td>—</td>"}</tr>
          </tbody>
        </table></div>
      </section>`;
  }

  function tieControls(record) {
    if (record.teams.length === 1 || record.submitted || !record.rounds.every(round => T.timerFinished(round.timer))) return "";
    const { winner, reason } = T.matchDecision(record, state.weights);
    if (reason === "score") return "";
    if (reason === "weight-missing") {
      return '<p class="tie-controls">请先到<a class="text-link" href="#qualification">排位赛</a>登记双方车体重量，再提交成绩。</p>';
    }
    if (reason === "weight-equal") {
      return '<p class="tie-controls">双方车体重量相同，当前无法判定胜负。请核对称重记录。</p>';
    }
    const criterion = reason === "time" ? "攻方用时" : "车体重量";
    return `<p class="tie-controls">按${criterion}判定，${teamLabel(winner)}获胜。</p>`;
  }

  function resultsView() {
    const titles = ["冠军", "亚军", "季军", "殿军"];
    const placements = T.standings(state);
    return `
      <section class="results-banner" aria-labelledby="results-title">
        <h1 id="results-title">赛事名次</h1>
        <p>${placements[0].team ? "最终名次已确定" : "名次随淘汰赛结果更新"}</p>
      </section>
      <ol class="results-grid">
        ${placements.map(({ place, team, stats }) => `
          <li class="result-card" data-place="${place}">
            <div class="result-place"><span>${String(place).padStart(2, "0")}</span>${titles[place - 1]}</div>
            <h2>${teamMark(team)}${team ? teamLabel(team) : "待决出"}</h2>
            <dl class="result-stats">
              <div><dt>胜场数</dt><dd>${stats?.wins ?? "—"}</dd></div>
              <div><dt>最高得分</dt><dd>${stats?.highScore ?? "—"}</dd></div>
              <div><dt>最快完成时间</dt><dd>${stats?.bestTimeMs == null ? "—" : clockText(T.officialSeconds(stats.bestTimeMs))}</dd></div>
            </dl>
          </li>`).join("")}
      </ol>
      <p class="results-note">胜场数按淘汰赛统计。最高得分取已登记的单场总分，最快完成时间取已登记的攻方正式用时。</p>
    `;
  }

  function scoreView(view) {
    const back = `<a class="text-link back" href="#${view.kind}">返回赛程</a>`;
    if (!view.ready) return `${back}<section class="stage empty"><h1>${view.title}</h1><p>对阵确定后可查看计分表。</p></section>`;
    const qualifying = view.kind === "qualification";
    const saved = state[view.kind][view.id];
    const readOnly = !canEdit();
    const record = saved || T.newRecord(view.teams);
    const secondRound = record.rounds[1];
    if (readOnly && followLiveRound) selectedRound = secondRound?.preparation || secondRound?.timer ? 1 : 0;
    const round = record.rounds[selectedRound];
    const score = T.roundScore(round);
    const totals = T.totals(record);
    const attacker = record.teams[selectedRound];
    const defender = qualifying ? null : record.teams[1 - selectedRound];
    const allTimed = record.rounds.every(item => T.timerFinished(item.timer));
    const mayReopen = T.canReopen(state, view.kind, view.id);
    const progress = record.submitted ? badge("成绩已登记", "done")
      : badge(readOnly ? saved ? "计分中" : "待比赛" : "裁判计分", "ready");
    return `
      <section class="score-heading">
        ${back}
        <div class="score-title"><h1>${view.title}</h1>${progress}${readOnly ? badge("观众只读") : ""}</div>
        <p>${qualifying ? "单队进攻 · 一轮决出排位成绩" : `${teamLabel(record.teams[0])}对${teamLabel(record.teams[1])}`}</p>
      </section>
      <div class="score-layout">
        <div class="score-panel">
          <div class="round-selector" aria-label="比赛轮次">
            ${record.rounds.map((item, index) => `<button type="button" data-action="round" data-round="${index}"
              aria-pressed="${selectedRound === index}" ${index === 1 && !T.timerFinished(record.rounds[0].timer) && !item.preparation ? "disabled" : ""}>
              <span>第 ${index + 1} 轮</span><strong>${teamLabel(record.teams[index])}进攻</strong><small>${timeLabel(item)}</small>
            </button>`).join("")}
          </div>
          <div class="round-teams">
            <span>${teamMark(attacker, qualifying ? "" : selectedRound ? "blue" : "red")} 攻方 · ${teamLabel(attacker)}</span>
            ${defender ? `<span>${teamMark(defender, selectedRound ? "red" : "blue")} 守方 · ${teamLabel(defender)}</span>` : ""}
          </div>
          ${scoreChecks(round, score, record.submitted || readOnly, qualifying)}
        </div>
        <aside class="score-aside">
          <section class="timer-panel" aria-labelledby="timer-title">
            <h2 id="timer-title">本轮计时</h2>
            ${[["preparation", "准备阶段"], ["timer", "正式比赛"]].map(([key, label]) => `
              <div class="timer-block" data-clock="${key}">
                <h3>${label}</h3>
                <span class="clock-phase" aria-live="polite"></span>
                <div class="clock-value"></div>
                <div class="clock-action"></div>
              </div>`).join("")}
          </section>
          <section class="totals-panel" aria-labelledby="totals-title">
            <h2 id="totals-title">计分汇总</h2>
            <div class="round-points"><span>本轮攻方 <strong data-points="attack">${score.attack}</strong></span>
              ${qualifying ? "" : `<span>本轮守方 <strong data-points="defense">${score.defense}</strong></span>`}</div>
            ${record.teams.map((team, index) => `<div class="team-total">
              ${teamMark(team, qualifying ? "" : index === 0 ? "red" : "blue")}
              <span>${teamLabel(team)}总分</span><strong data-points="total-${index}">${totals[index]}</strong>
            </div>`).join("")}
            <div id="tie-controls">${readOnly ? "" : tieControls(record)}</div>
            ${readOnly ? "" : record.submitted
              ? mayReopen ? '<button class="button secondary full" type="button" data-action="reopen">更正成绩</button>'
                : '<p class="aside-note">后续场次已开始登记，这场成绩已锁定。</p>'
              : `<button class="button primary full" type="button" data-action="submit" ${allTimed ? "" : "disabled"}>登记成绩</button>
                ${allTimed ? "" : '<p class="aside-note">所有轮次结束后即可登记。</p>'}
                <button class="button danger-outline full" type="button" data-action="open-score-reset">重置所有计分</button>`}
          </section>
        </aside>
      </div>`;
  }

  function render() {
    bracketObserver?.disconnect();
    const view = route();
    const results = location.hash === "#results";
    const stage = location.hash === "#elimination" ? "elimination" : "qualification";
    const current = results ? "results" : "schedule";
    for (const link of document.querySelectorAll("[data-nav]")) {
      if (link.dataset.nav === current) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    app.innerHTML = view ? scoreView(view) : results ? resultsView() : dashboard(stage);
    const eventReset = document.querySelector('[data-action="open-event-reset"]');
    eventReset.disabled = !state.draw.length || storageIssue || !canEdit();
    for (const action of ["export", "import", "open-event-reset"]) {
      document.querySelector(`[data-action="${action}"]`).hidden = !canEdit();
    }
    const login = document.querySelector('[data-action="judge-login"]');
    login.hidden = !sharedMode || sharedReferee;
    login.disabled = !liveClient;
    document.querySelector('[data-action="judge-logout"]').hidden = !sharedMode || !sharedReferee;
    document.querySelector('[data-action="import-local-tournament"]').hidden = !previousLocalState();
    const board = app.querySelector(".bracket");
    if (board) {
      bracketObserver = new ResizeObserver(() => drawBracketLines(board));
      bracketObserver.observe(board);
      drawBracketLines(board);
    }
    const live = findLive();
    liveLink.hidden = !live;
    if (live) liveLink.href = live;
    paintClock();
  }

  function paintClock(now = Date.now()) {
    const view = route();
    if (!view?.ready) return;
    const record = state[view.kind][view.id] || T.newRecord(view.teams);
    const round = record.rounds[selectedRound];
    const active = Boolean(findLive());
    for (const block of app.querySelectorAll("[data-clock]")) {
      const key = block.dataset.clock;
      const formal = key === "timer";
      const timer = round[key];
      const time = T.clock(timer, formal ? T.RACE_MS : T.PREP_MS, now);
      const available = timerReady(record, key);
      const phase = block.querySelector(".clock-phase");
      const value = block.querySelector(".clock-value");
      const actions = block.querySelector(".clock-action");
      const labels = {
        idle: available ? "待开始" : "待上一阶段完成",
        running: "倒计时",
        done: formal ? "正式用时" : "已完成",
        skipped: "已跳过",
      };
      if (phase.textContent !== labels[time.phase]) phase.textContent = labels[time.phase];
      const visibleTime = time.phase === "done" ? time.elapsed : time.remaining;
      value.textContent = time.phase === "skipped" ? "—" : clockText(T.officialSeconds(visibleTime));
      value.dataset.phase = time.phase;
      block.dataset.phase = time.phase;
      if (record.submitted || !canEdit()) continue;
      const start = !available || active || time.phase !== "idle";
      const skip = !available || !["idle", "running"].includes(time.phase);
      const reset = !timer;
      const finish = formal && time.phase === "running";
      const controls = [start, skip, reset, finish].join();
      if (actions.dataset.controls === controls) continue;
      actions.dataset.controls = controls;
      const button = (action, label, style, disabled = false) =>
        `<button class="button ${style}" type="button" data-action="${action}" data-stage="${key}"
          aria-label="${label}${formal ? "正式比赛" : "准备"}" ${disabled ? "disabled" : ""}>${label}</button>`;
      actions.innerHTML = `
        ${finish ? button("finish", "结束", "primary") : button("start", "开始", "primary", start)}
        ${button("skip", "跳过", "secondary", skip)}
        ${button("reset", "重置", "secondary", reset)}`;
    }
  }

  function timerReady(record, key) {
    const round = record.rounds[selectedRound];
    if (round[key]) return true;
    return (selectedRound === 0 || T.timerFinished(record.rounds[0].timer))
      && (key === "preparation" || T.timerFinished(round.preparation));
  }

  function refreshScores(record) {
    const score = T.roundScore(record.rounds[selectedRound]);
    const values = { bonus: score.bonus, attack: score.attack, defense: score.defense };
    for (const key of ["areas", "pickup", "placed", "defended"]) {
      score[key].forEach((points, index) => { values[`${key}-${index}`] = points; });
    }
    T.totals(record).forEach((points, index) => { values[`total-${index}`] = points; });
    for (const output of app.querySelectorAll("[data-points]")) output.textContent = values[output.dataset.points];
    document.querySelector("#tie-controls").innerHTML = tieControls(record);
  }

  async function scoreAction(action, view, timerKey) {
    const next = structuredClone(state);
    const now = Date.now();
    T.settleClocks(next, now);
    const record = next[view.kind][view.id] ||= T.newRecord(view.teams);
    const round = record.rounds[selectedRound];
    if (action === "reopen") {
      if (!record.submitted || !T.canReopen(next, view.kind, view.id)) return;
      record.submitted = false;
      record.tieWinner = null;
    } else if (record.submitted) {
      return;
    } else if (action === "submit") {
      if (!record.rounds.every(item => T.timerFinished(item.timer))) return;
      if (record.teams.length === 2) {
        const { winner, reason } = T.matchDecision(record, next.weights);
        if (!winner) {
          tell(reason === "weight-missing" ? "请先登记双方车体重量。" : "双方车体同重，暂无法判定胜负。");
          return;
        }
        record.tieWinner = reason === "score" ? null : winner;
      }
      record.submitted = true;
    } else {
      if (!["preparation", "timer"].includes(timerKey)) return;
      const timer = round[timerKey];
      const formal = timerKey === "timer";
      if (action === "reset") {
        if (!timer) return;
        round[timerKey] = null;
      } else {
        if (!timerReady(record, timerKey) || T.timerFinished(timer)) return;
        if (action === "start" && !timer && T.runningClocks(next).length === 0) {
          round[timerKey] = { startAt: now, elapsedMs: null };
        } else if (action === "skip") {
          round[timerKey] = { startAt: null, elapsedMs: null, skipped: true };
        } else if (action === "finish" && formal && timer) {
          timer.elapsedMs = T.officialSeconds(T.clock(timer, T.RACE_MS, now).elapsed) * 1000;
        } else {
          return;
        }
      }
    }
    if (!await save(next)) return;
    if (action === "submit") {
      location.hash = view.kind;
      tell("已登记成绩并更新赛程。");
    } else {
      render();
    }
  }

  function makeBackup() {
    const next = structuredClone(state);
    T.settleClocks(next);
    const timestamp = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Shanghai",
      dateStyle: "short",
      timeStyle: "medium",
    }).format(new Date()).replace(" ", "_").replaceAll(":", "-");
    return {
      state: next,
      text: JSON.stringify(next, null, 2),
      name: `科创营结营比赛-赛事备份-${timestamp}.json`,
    };
  }

  function downloadBackup({ text, name }) {
    downloadFile(`data:application/json;charset=utf-8,${encodeURIComponent(text)}`, name);
  }

  function downloadExcel(snapshot) {
    const file = window.BootcampExcelExport.write(snapshot.state);
    const name = snapshot.name.replace("赛事备份", "赛事赛果").replace(/\.json$/, ".xlsx");
    downloadFile(`data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${file}`, name);
  }

  function downloadResetArchive(snapshot) {
    const excel = window.BootcampExcelExport.write(snapshot.state);
    const { CFB } = window.XLSX;
    const zip = CFB.utils.cfb_new();
    CFB.utils.cfb_add(zip, "event-backup.json", new TextEncoder().encode(snapshot.text));
    CFB.utils.cfb_add(zip, "event-results.xlsx", Uint8Array.from(atob(excel), character => character.charCodeAt(0)));
    const data = CFB.write(zip, { fileType: "zip", type: "base64", compression: true });
    const name = snapshot.name.replace("赛事备份", "重置前备份").replace(/\.json$/, ".zip");
    downloadFile(`data:application/zip;base64,${data}`, name);
  }

  function downloadFile(href, name) {
    const download = document.createElement("a");
    download.href = href;
    download.download = name;
    document.body.append(download);
    download.click();
    download.remove();
  }

  function resetStatus(message = "") {
    resetFeedback.textContent = message;
    resetFeedback.hidden = !message;
  }

  function openReset(kind, view = null) {
    resetRequest = { kind, view, source: stateVersion(), pending: false };
    const event = kind === "event";
    resetDialog.querySelector("#reset-title").textContent = event ? "重置整场赛事？" : "重置所有计分？";
    resetDialog.querySelector("#reset-description").textContent = event
      ? "确认后会自动下载 ZIP，内含 JSON 备份和 Excel 赛果。随后清空抽签、比分、用时和赛事名次，保留队名。"
      : "清空当前计分表全部轮次的计分项目、倍率和同分判定。保留当前计时记录。";
    resetConfirm.textContent = event ? "确认重置" : "确认重置计分";
    resetConfirm.disabled = false;
    resetCancel.disabled = false;
    resetStatus();
    resetDialog.showModal();
  }

  async function confirmReset() {
    const request = resetRequest;
    if (!request || request.pending) return;
    if (request.source !== stateVersion()) {
      if (request.kind === "event") {
        request.source = stateVersion();
        resetStatus("赛事记录已更新，请再次确认重置。");
      } else {
        resetDialog.close();
        tell("赛事记录已更新，请重新打开计分重置确认。");
      }
      return;
    }
    request.pending = true;
    resetConfirm.disabled = true;
    resetCancel.disabled = true;
    resetStatus();
    try {
      if (request.kind === "event") {
        try {
          downloadResetArchive(makeBackup());
        } catch {
          resetStatus("备份和 Excel 打包失败，赛事仍保留。请重试。");
          return;
        }
        if (!await save(T.resetEvent(state))) {
          resetStatus("赛事重置未保存，请检查赛事连接后重试。");
          return;
        }
        resetDialog.close();
        location.hash = "";
        navigate();
        tell("已重置赛事，队名已保留。");
        return;
      }
      const { kind, id } = request.view;
      const record = state[kind][id];
      if (record?.submitted) return;
      if (record && !await save({ ...state, [kind]: { ...state[kind], [id]: T.resetScores(record) } })) {
        resetStatus("计分重置未保存，请重试。");
        return;
      }
      resetDialog.close();
      render();
      tell("已重置当前计分表的所有计分。");
    } finally {
      request.pending = false;
      if (resetRequest === request) {
        resetConfirm.disabled = false;
        resetCancel.disabled = false;
      }
    }
  }

  async function saveTeamName(team, name) {
    if (!canEdit() || !T.TEAMS.includes(team)) return;
    if (!T.validTeamName(name)) {
      tell(`请输入 1 到 ${T.TEAM_NAME_LIMIT} 个字符的队名。`);
      return;
    }
    const teamNames = { ...state.teamNames };
    const useDefault = name === T.defaultTeamName(team);
    if (useDefault) delete teamNames[team];
    else teamNames[team] = name;
    if (await save({ ...state, teamNames })) {
      render();
      tell(useDefault ? "已恢复默认队名。" : "已保存队名。");
    }
  }

  judgeForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!liveClient || signingIn) return;
    const email = judgeForm.elements.email.value;
    const password = judgeForm.elements.password.value;
    const submit = judgeForm.querySelector('button[type="submit"]');
    signingIn = true;
    refreshRequest += 1;
    submit.disabled = true;
    judgeFeedback.textContent = "正在登录…";
    judgeFeedback.hidden = false;
    try {
      await liveClient.signIn(email, password);
      const row = await liveClient.read();
      if (!row.referee) {
        await liveClient.signOut();
        judgeFeedback.textContent = "该账号尚未加入裁判名单。";
        return;
      }
      acceptSharedRow(row);
      judgeDialog.close();
      render();
      storageLabel(false);
      tell("已进入裁判模式。");
    } catch {
      judgeFeedback.textContent = "未能登录裁判账号，请核对邮箱、密码和网络后重试。";
    } finally {
      signingIn = false;
      submit.disabled = false;
      judgeForm.elements.password.value = "";
      if (!sharedReferee) refreshSharedState();
    }
  });

  document.addEventListener("click", async event => {
    const control = event.target.closest("[data-action]");
    if (!control) return;
    const { action } = control.dataset;
    if (action === "judge-login" && liveClient) {
      judgeForm.reset();
      judgeFeedback.hidden = true;
      judgeDialog.showModal();
      return;
    }
    if (action === "cancel-judge-login" && !signingIn) return judgeDialog.close();
    if (action === "cancel-reset" && !resetRequest?.pending) return resetDialog.close();
    if (action === "cancel-draw") return drawDialog.close();
    if (action === "close-export") return exportDialog.close();
    if (action === "judge-logout" && liveClient) {
      if (savingShared) return tell("当前操作正在保存，请稍后退出。");
      try {
        await liveClient.signOut();
        state = T.emptyState();
        sharedReferee = false;
        sharedConnected = false;
        sharedRevision = null;
        storageLabel(false);
        render();
        await refreshSharedState();
      } catch {
        tell("退出失败，请稍后重试。");
      }
      return;
    }
    const view = route();
    if (action === "round" && view?.ready) {
      selectedRound = Number(control.dataset.round);
      if (!canEdit()) followLiveRound = false;
      render();
      app.querySelector(`[data-round="${selectedRound}"]`)?.focus();
      return;
    }
    if (!canEdit()) return;
    if (action === "export") {
      exportSnapshot = makeBackup();
      exportFeedback.hidden = true;
      exportDialog.showModal();
      return;
    }
    if (action === "export-json" && exportSnapshot) return downloadBackup(exportSnapshot);
    if (action === "export-excel" && exportSnapshot) {
      try {
        downloadExcel(exportSnapshot);
        exportFeedback.hidden = true;
      } catch {
        exportFeedback.textContent = "Excel 文件未能生成，请刷新页面后重试。";
        exportFeedback.hidden = false;
      }
      return;
    }
    if (action === "import") return importFile.click();
    if (action === "import-local-tournament") {
      const previous = previousLocalState();
      if (!previous) return;
      const message = state.draw.length
        ? "导入将替换当前共享赛程，并向观众发布本机已登记的赛果。确定继续吗？"
        : "将本机赛程和已登记的赛果发布到共享赛事。确定继续吗？";
      if (!window.confirm(message)) return;
      T.settleClocks(previous);
      if (await save(previous, true)) {
        selectedRound = 0;
        render();
        tell("已发布本机赛事记录。");
      }
      return;
    }
    if (action === "open-event-reset" && state.draw.length && !storageIssue) return openReset("event");
    if (action === "confirm-reset") return confirmReset();
    if (action === "reset-team-name") return saveTeamName(control.dataset.team, T.defaultTeamName(control.dataset.team));
    if (action === "draw" && canDraw()) {
      previewDraw();
      drawDialog.showModal();
      return;
    }
    if (action === "reroll") return previewDraw();
    if (action === "confirm-draw" && canDraw() && pendingDraw.length) {
      if (await save({ ...state, draw: pendingDraw })) {
        drawDialog.close();
        render();
      }
      return;
    }
    if (!view?.ready) return;
    if (action === "open-score-reset" && !state[view.kind][view.id]?.submitted) return openReset("scores", view);
    scoreAction(action, view, control.dataset.stage);
  });

  app.addEventListener("submit", async event => {
    const form = event.target;
    if (form.dataset.nameTeam) {
      event.preventDefault();
      await saveTeamName(form.dataset.nameTeam, form.elements.teamName.value.trim());
      return;
    }
    const team = form.dataset.weightTeam;
    if (!team) return;
    event.preventDefault();
    if (!canEdit() || !state.draw.includes(team)) return;
    const input = form.querySelector("input");
    const grams = Math.round(input.valueAsNumber * T.GRAMS_PER_KILOGRAM);
    if (input.value !== "" && (!input.validity.valid || !Number.isSafeInteger(grams) || grams <= 0)) {
      tell("请输入大于零的公斤数，最多三位小数。");
      return;
    }
    const weights = { ...state.weights };
    if (input.value === "") delete weights[team];
    else weights[team] = grams;
    if (await save({ ...state, weights })) {
      render();
      tell(input.value === "" ? `已清除 ${team} 队车体重量。` : `已保存 ${team} 队车体重量。`);
    }
  });

  app.addEventListener("change", async event => {
    const input = event.target;
    const view = route();
    const { group, index, field } = input.dataset;
    if (!canEdit() || !view?.ready || !group) return;
    const next = structuredClone(state);
    const record = next[view.kind][view.id] ||= T.newRecord(view.teams);
    if (record.submitted) return;
    const round = record.rounds[selectedRound];
    if (group === "areas") round.areas[index] = input.checked;
    else if (group === "bonus") round.bonus = input.checked;
    else round[group][index][field] = field === "multiplier" ? Number(input.value) : input.checked;
    record.tieWinner = null;
    if (await save(next)) {
      if (sharedMode) render();
      else refreshScores(record);
    } else {
      render();
    }
  });

  importFile.addEventListener("change", async () => {
    const [file] = importFile.files;
    importFile.value = "";
    if (!file || !canEdit()) return;
    try {
      if (file.size > 100_000) throw new Error("File too large");
      const imported = T.upgradeState(JSON.parse(await file.text()));
      if (!T.validState(imported)) throw new Error("Invalid tournament backup");
      if ((state.draw.length || storageIssue)
        && !window.confirm(`导入将替换${sharedMode ? "共享赛事" : "本机"}当前的记录，确定继续吗？`)) return;
      T.settleClocks(imported);
      if (await save(imported, true)) {
        selectedRound = 0;
        render();
        tell("已导入赛事备份。");
      }
    } catch {
      tell("无法导入，请选择由本工作台导出的完整 JSON 备份。");
    }
  });

  drawDialog.addEventListener("close", () => { pendingDraw = []; });
  resetDialog.addEventListener("cancel", event => { if (resetRequest?.pending) event.preventDefault(); });
  resetDialog.addEventListener("close", () => { resetRequest = null; });
  exportDialog.addEventListener("close", () => { exportSnapshot = null; });
  judgeDialog.addEventListener("cancel", event => {
    if (signingIn) event.preventDefault();
  });

  window.addEventListener("storage", event => {
    if (sharedMode || (event.key !== STORAGE_KEY && event.key !== null)) return;
    loadState();
    selectedRound = 0;
    render();
  });

  function navigate() {
    const usingStageTabs = Boolean(document.activeElement?.closest(".schedule-tabs"));
    selectedRound = 0;
    followLiveRound = true;
    render();
    if (["#elimination", "#qualification"].includes(location.hash)) {
      document.querySelector("#schedule-stages")?.scrollIntoView();
      if (usingStageTabs) app.querySelector('.schedule-tabs [aria-current="page"]')?.focus({ preventScroll: true });
    } else {
      window.scrollTo(0, 0);
    }
  }

  window.addEventListener("hashchange", navigate);
  if (sharedMode) {
    storageLabel(false);
    startShared();
  } else {
    loadState();
  }
  navigate();

  setInterval(async () => {
    const now = Date.now();
    const expired = T.runningClocks(state).some(({ timer, duration }) => T.clock(timer, duration, now).phase === "done");
    if (expired && !storageIssue && canEdit() && !savingShared) {
      const next = structuredClone(state);
      T.settleClocks(next, now);
      if (await save(next)) render();
    }
    paintClock(now);
  }, 200);
})();
