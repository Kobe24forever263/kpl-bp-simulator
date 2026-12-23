/* KPL 10 Official Broadcast Global BP Simulator Controller (Bilingual ZH/EN) */
(() => {
  "use strict";

  const I = window.KPL_I18N;
  const STANDARD_ROLES = ["对抗路", "打野", "中路", "发育路", "游走"];

  // Common typos / homophones / KPL nicknames for convenient hero search (works in both ZH & EN)
  const HERO_SEARCH_ALIASES = {
    "卢雅那": ["卢雅纳", "鲁雅那", "鲁雅纳", "luyana", "lyn", "luara"],
    "阿轲": ["阿珂", "荆轲", "arke"],
    "苍": ["成吉思汗", "老村长", "cang"],
    "蚩奼": ["蚩尤", "chicha"],
    "心魔六耳": ["六耳", "六耳猕猴", "macaque"],
    "不知火舞": ["火舞", "mai"],
    "公孙离": ["阿离", "gsl", "arli"],
    "孙尚香": ["香香", "大小姐", "lady sun"],
    "马可波罗": ["马可", "菠萝", "marco"],
    "百里守约": ["守约", "shouyue"],
    "百里玄策": ["玄策", "xuance"],
    "干将莫邪": ["干将", "gan"],
    "鲁班七号": ["小鲁班", "卤蛋", "luban"],
    "鲁班大师": ["鲁大", "luban master"],
    "太乙真人": ["太乙", "真人", "taiyi"],
    "上官婉儿": ["婉儿", "shangguan"],
    "元流之子(坦克)": ["元坦", "元流坦", "flowborn"],
    "元流之子(辅助)": ["元辅", "元流辅", "flowborn"],
    "元流之子(法师)": ["元法", "元流法", "flowborn"],
    "元流之子(射手)": ["元射", "元流射", "flowborn"],
    "元流之子(刺客)": ["元刺", "元流刺", "flowborn"],
  };

  function heroMatchesQuery(heroName, query) {
    if (!query) return true;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    if (heroName.toLowerCase().includes(q)) return true;
    const en = I.heroEnName(heroName);
    if (en && en.toLowerCase().includes(q)) return true;
    const aliases = HERO_SEARCH_ALIASES[heroName];
    if (aliases && aliases.some((a) => a.toLowerCase().includes(q) || q.includes(a.toLowerCase()))) {
      return true;
    }
    return false;
  }

  // Authentic KPL geometric lane icons (inline SVG)
  const LANE_SVG_PATHS = {
    "对抗路": `<path d="M3 3h10v2.5H5.5V13H3V3zm4.5 4.5H13V13H7.5V7.5z"/>`,
    "打野": `<path d="M8 1.5l2.2 4.3 4.3 2.2-4.3 2.2L8 14.5l-2.2-4.3L1.5 8l4.3-2.2L8 1.5z"/>`,
    "中路": `<path d="M2.5 11.5L11.5 2.5l2 2-9 9-2-2zM3 3h4v2H5v2H3V3zm10 10H9v-2h2V9h2v4z"/>`,
    "发育路": `<path d="M13 13H3v-2.5h7.5V3H13v10zM3 3h5.5v5.5H3V3z"/>`,
    "游走": `<path d="M8 2c3.3 0 6 2.2 6 5.2 0 2.5-2.1 4.7-6 6.8-3.9-2.1-6-4.3-6-6.8C2 4.2 4.7 2 8 2zm0 2.4a2.4 2.4 0 100 4.8 2.4 2.4 0 000-4.8z"/>`,
  };

  function laneIconSvg(role) {
    const path = LANE_SVG_PATHS[role] || LANE_SVG_PATHS["中路"];
    return `<svg class="lane-svg r-${esc(role)}" viewBox="0 0 16 16" aria-hidden="true">${path}</svg>`;
  }

  const App = {
    bootstrap: null,
    lobbyMode: "historical",
    selectedMatchId: null,
    histStartGame: 1,
    histSwapSides: false,
    customBlueTeam: null,
    customRedTeam: null,
    customFormat: "bo7",

    session: null,
    recommendations: null,
    advisorVisible: true,
    previewHero: null,
    roleFilter: "all",
    searchQuery: "",
    onlyAvail: false,
    onlyOppUsed: false,
    onlyMetaTop: false,
    autoPlayTimer: null,
    aiBusy: false,

    timerSeconds: 0,
    timerInterval: null,
    timerLimit: 0,

    peakBlue: {},
    peakRed: {},
    peakActiveSide: "blue",
    peakActiveRole: "对抗路",

    sfxEnabled: true,
    audioCtx: null,
    lastRevealData: null,
  };

  const $ = (id) => document.getElementById(id);
  const isEn = () => I.getLang() === "en";

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(msg, isError = false) {
    const el = $("toast");
    el.textContent = msg;
    el.className = "toast" + (isError ? " error" : "");
    clearTimeout(App._toastTimer);
    App._toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  async function apiGet(url) {
    if (window.KPL_STATIC_ENGINE) return await window.KPL_STATIC_ENGINE.handleGet(url);
    const res = await fetch(url);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  async function apiPost(url, body = {}) {
    if (window.KPL_STATIC_ENGINE) return await window.KPL_STATIC_ENGINE.handlePost(url, body);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function teamLogoHtml(team, logoUrl, size = "") {
    const cls = size ? ` ${size}` : "";
    const disp = I.teamName(team);
    if (logoUrl) {
      return `<img class="team-logo-img${cls}" src="${esc(logoUrl)}" alt="${esc(disp)}" />`;
    }
    return `<span class="team-logo-fallback${cls}">${esc((disp || "?").slice(0, 2))}</span>`;
  }

  function heroShortGlyph(name) {
    if (!name) return "?";
    const disp = I.heroName(name);
    if (!isEn() && name.startsWith("元流之子")) {
      const m = name.match(/\((.+)\)/);
      return m ? "元·" + m[1][0] : "元流";
    }
    return disp.slice(0, isEn() ? 3 : 2);
  }

  function heroIconUrl(name) {
    if (!name || name === "空Ban" || name === "__EMPTY_BAN__") return null;
    const prefix = window.KPL_STATIC_ENGINE ? "./hero_icons/" : "/hero_icons/";
    return `${prefix}${encodeURIComponent(name)}.jpg`;
  }

  function heroSplashUrl(name) {
    if (!name || name === "空Ban" || name === "__EMPTY_BAN__") return null;
    const prefix = window.KPL_STATIC_ENGINE ? "./hero_splashes/" : "/hero_splashes/";
    return `${prefix}${encodeURIComponent(name)}.jpg`;
  }

  function heroAvatarInner(name) {
    const url = heroIconUrl(name);
    if (!url) return esc(heroShortGlyph(name));
    return `<img src="${url}" alt="${esc(I.heroName(name))}" loading="lazy" onerror="this.remove()" />`;
  }

  function heroMiniImg(name, cls = "hero-avatar-sm") {
    const url = heroIconUrl(name);
    if (!url) return "";
    return `<img class="${cls}" src="${url}" alt="${esc(I.heroName(name))}" loading="lazy" onerror="this.style.display='none'" />`;
  }

  function playSfx(type) {
    if (!App.sfxEnabled) return;
    try {
      if (!App.audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        App.audioCtx = new AC();
      }
      const ctx = App.audioCtx;
      if (ctx.state === "suspended") ctx.resume();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      if (type === "ban") {
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.exponentialRampToValueAtTime(92, now + 0.16);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.start(now);
        osc.stop(now + 0.19);
      } else if (type === "pick") {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(440, now);
        osc.frequency.exponentialRampToValueAtTime(660, now + 0.12);
        gain.gain.setValueAtTime(0.09, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.start(now);
        osc.stop(now + 0.19);
      } else if (type === "tick") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(880, now);
        gain.gain.setValueAtTime(0.04, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
        osc.start(now);
        osc.stop(now + 0.07);
      } else if (type === "done") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(523, now);
        osc.frequency.setValueAtTime(659, now + 0.1);
        osc.frequency.setValueAtTime(784, now + 0.2);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
        osc.start(now);
        osc.stop(now + 0.44);
      }
    } catch (_) {}
  }

  // ==================== BILINGUAL UI SYNCHRONIZER ====================
  function populateLocalizedSelects() {
    if (!App.bootstrap) return;

    // Preserve current selections across language toggle
    const agentSelectIds = ["hist-blue-agent", "hist-red-agent", "custom-blue-agent", "custom-red-agent", "stage-advisor-select"];
    const agentOpts = App.bootstrap.agents
      .map((a) => {
        const ai = I.agentInfo(a);
        return `<option value="${esc(a.id)}">${esc(ai.name)}</option>`;
      })
      .join("");
    agentSelectIds.forEach((id) => {
      const el = $(id);
      const prev = el.value;
      el.innerHTML = agentOpts;
      if (prev) el.value = prev;
    });

    const patchSel = $("custom-patch-select");
    const prevPatch = patchSel.value;
    patchSel.innerHTML = App.bootstrap.patch_presets
      .map((p) => `<option value="${esc(p.id)}">${esc(I.patchInfo(p).label)}</option>`)
      .join("");
    if (prevPatch) patchSel.value = prevPatch;
    updatePatchDesc();

    // Tournament filter options
    $("hist-tourn-filter").querySelectorAll("option[data-tourn]").forEach((opt) => {
      opt.textContent = I.tournName(opt.dataset.tourn);
    });
  }

  function applyLanguageUI() {
    const lang = I.getLang();
    I.setLang(lang);

    // Sync all language switch buttons
    document.querySelectorAll(".lang-switch .lang-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.lang === lang);
    });

    // Static text nodes
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = I.t(el.dataset.i18n);
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      el.placeholder = I.t(el.dataset.i18nPlaceholder);
    });

    // Role tabs with KPL SVG lane icons
    $("hero-role-tabs").querySelectorAll(".role-tab").forEach((tab) => {
      const r = tab.dataset.role;
      if (r === "all") {
        tab.textContent = I.t("roleAll");
      } else if (r) {
        tab.innerHTML = `${laneIconSvg(r)}<span>${esc(I.roleName(r))}</span>`;
      }
    });

    // Toggleable topbar buttons
    $("btn-toggle-sfx").textContent = App.sfxEnabled ? I.t("sfxOn") : I.t("sfxOff");
    $("btn-toggle-advisor").textContent = App.advisorVisible ? I.t("advisorOn") : I.t("advisorOff");
    $("btn-auto-play").textContent = App.autoPlayTimer ? I.t("pauseAutoBtn") : I.t("autoPlayBtn");

    // Lobby zero-leakage badge
    if (App.bootstrap) {
      const zl = App.bootstrap.zero_leakage_info;
      $("lobby-leak-pill").innerHTML = isEn()
        ? `<span class="dot-green"></span><span>Pre-2026 Weights · ${zl.historical_test_bo7_count} 2026 BO7s · ${zl.total_heroes} Heroes</span>`
        : `<span class="dot-green"></span><span>训练时间边界 · 权重训练 &lt; 2026-01-01 · 覆盖 ${zl.historical_test_bo7_count} 场 2026 测试集 BO7 · ${zl.total_heroes} 英雄</span>`;
    }

    populateLocalizedSelects();
    if (App.bootstrap) {
      renderHistoricalMatchList();
      renderHistoricalPreview();
      renderCustomLobby();
      updateCustomAgentDesc();
    }
    if (App.session) {
      renderStage();
      renderAdvisorPane();
      if (!$("settlement-modal").classList.contains("hidden")) {
        openSettlementModal();
      }
      if (!$("reveal-modal").classList.contains("hidden") && App.lastRevealData) {
        renderRevealModalBody(App.lastRevealData);
      }
    }
  }

  function bindLanguageSwitchers() {
    document.querySelectorAll(".lang-switch .lang-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (I.getLang() === btn.dataset.lang) return;
        I.setLang(btn.dataset.lang);
        applyLanguageUI();
      });
    });
  }

  // ==================== BOOTSTRAP & LOBBY ====================
  async function init() {
    bindLanguageSwitchers();
    try {
      App.bootstrap = await apiGet("/api/bootstrap");
    } catch (e) {
      showToast((isEn() ? "Failed to load data: " : "加载数据失败: ") + e.message, true);
      return;
    }

    const teams = App.bootstrap.teams;
    const wolves = teams.find((t) => t.name === "重庆狼队") || teams[0];
    const ag = teams.find((t) => t.name === "成都AG超玩会") || teams[1];
    App.customBlueTeam = wolves.name;
    App.customRedTeam = ag.name;

    if (App.bootstrap.matches.length > 0) {
      App.selectedMatchId = App.bootstrap.matches[0].series_id;
    }

    bindLobbyEvents();
    bindStageEvents();
    applyLanguageUI();
  }

  function bindLobbyEvents() {
    document.querySelectorAll(".mode-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        App.lobbyMode = btn.dataset.mode;
        document.querySelectorAll(".mode-tab").forEach((b) => b.classList.toggle("active", b === btn));
        $("panel-historical").classList.toggle("active", App.lobbyMode === "historical");
        $("panel-custom").classList.toggle("active", App.lobbyMode === "custom");
      });
    });

    $("hist-search").addEventListener("input", renderHistoricalMatchList);
    $("hist-tourn-filter").addEventListener("change", renderHistoricalMatchList);
    $("hist-g7-only").addEventListener("change", renderHistoricalMatchList);
    $("spoiler-shield-cb").addEventListener("change", renderHistoricalMatchList);

    $("btn-hist-swap").addEventListener("click", () => {
      App.histSwapSides = !App.histSwapSides;
      renderHistoricalSideLabels();
    });

    $("btn-start-historical").addEventListener("click", startHistoricalSession);

    $("btn-custom-swap").addEventListener("click", () => {
      const tmp = App.customBlueTeam;
      App.customBlueTeam = App.customRedTeam;
      App.customRedTeam = tmp;
      renderCustomLobby();
    });

    $("custom-patch-select").addEventListener("change", updatePatchDesc);
    $("custom-blue-agent").addEventListener("change", updateCustomAgentDesc);
    $("custom-red-agent").addEventListener("change", updateCustomAgentDesc);

    $("custom-format-pills").querySelectorAll(".pill").forEach((p) => {
      p.addEventListener("click", () => {
        App.customFormat = p.dataset.format;
        $("custom-format-pills").querySelectorAll(".pill").forEach((x) => x.classList.toggle("active", x === p));
      });
    });

    $("btn-start-custom").addEventListener("click", startCustomSession);
  }

  function updatePatchDesc() {
    const pid = $("custom-patch-select").value;
    const p = App.bootstrap?.patch_presets?.find((x) => x.id === pid);
    $("custom-patch-desc").textContent = p ? I.patchInfo(p).desc : "";
  }

  function updateCustomAgentDesc() {
    if (!App.bootstrap) return;
    const ba = I.agentInfo(App.bootstrap.agents.find((a) => a.id === $("custom-blue-agent").value));
    const ra = I.agentInfo(App.bootstrap.agents.find((a) => a.id === $("custom-red-agent").value));
    const bLbl = isEn() ? `Blue AI (${ba.short}):` : `蓝方权重 (${ba.short}):`;
    const rLbl = isEn() ? `Red AI (${ra.short}):` : `红方权重 (${ra.short}):`;
    $("custom-agent-desc").innerHTML = `
      <div><strong style="color:var(--blue-bright)">${esc(bLbl)}</strong> ${esc(ba.desc)}</div>
      <div style="margin-top:4px"><strong style="color:var(--red-bright)">${esc(rLbl)}</strong> ${esc(ra.desc)}</div>
    `;
  }

  function renderHistoricalMatchList() {
    const q = $("hist-search").value.trim().toLowerCase();
    const tourn = $("hist-tourn-filter").value;
    const g7Only = $("hist-g7-only").checked;
    const spoilerShield = $("spoiler-shield-cb").checked;

    const list = App.bootstrap.matches.filter((m) => {
      if (tourn !== "all" && m.tournament_id !== tourn) return false;
      if (g7Only && !m.has_peak_g7) return false;
      if (q) {
        const hay = `${m.team_a} ${m.team_b} ${I.teamName(m.team_a)} ${I.teamName(m.team_b)} ${m.tournament_name} ${I.tournName(m.tournament_name)} ${m.stage} ${I.stageName(m.stage)} ${m.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const container = $("hist-match-list");
    if (!list.length) {
      container.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-dim)">${esc(I.t("noHistMatches"))}</div>`;
      return;
    }

    container.innerHTML = list
      .map((m) => {
        const sel = m.series_id === App.selectedMatchId ? " selected" : "";
        const gInfo = spoilerShield ? "BO7" : isEn() ? `${m.recorded_games}G` : `${m.recorded_games}局`;
        const tournShort = isEn()
          ? I.tournName(m.tournament_name).replace("2026 ", "")
          : m.tournament_name.replace("2026年", "").replace("KPL", "");
        return `
          <div class="match-item${sel}" data-sid="${esc(m.series_id)}">
            <div>
              <div class="mi-date">${esc(m.date)}</div>
              <div class="mi-stage">${esc(tournShort)} · ${esc(I.stageName(m.stage))}</div>
            </div>
            <div class="mi-teams">
              ${teamLogoHtml(m.team_a, m.team_a_logo)}
              <span>${esc(I.teamName(m.team_a))}</span>
              <span class="mi-vs">VS</span>
              ${teamLogoHtml(m.team_b, m.team_b_logo)}
              <span>${esc(I.teamName(m.team_b))}</span>
            </div>
            <div class="mi-badges">
              <span class="mini-badge">${gInfo}</span>
              ${m.has_peak_g7 ? `<span class="mini-badge g7">G7</span>` : ""}
              ${m.has_v3_qwen_ref ? `<span class="mini-badge qwen">Qwen3.8</span>` : ""}
            </div>
          </div>
        `;
      })
      .join("");

    container.querySelectorAll(".match-item").forEach((el) => {
      el.addEventListener("click", () => {
        App.selectedMatchId = el.dataset.sid;
        App.histStartGame = 1;
        App.histSwapSides = false;
        renderHistoricalMatchList();
        renderHistoricalPreview();
      });
    });
  }

  function renderHistoricalPreview() {
    const m = App.bootstrap.matches.find((x) => x.series_id === App.selectedMatchId);
    if (!m) return;

    $("hist-selected-preview").innerHTML = `
      <div class="mp-header">${esc(m.date)} · ${esc(I.tournName(m.tournament_name))} · ${esc(I.stageName(m.stage))}</div>
      <div class="mp-teams">
        <div class="mp-team">
          ${teamLogoHtml(m.team_a, m.team_a_logo, "lg")}
          <span>${esc(I.teamName(m.team_a))}</span>
        </div>
        <div class="mp-vs">BO7</div>
        <div class="mp-team">
          ${teamLogoHtml(m.team_b, m.team_b_logo, "lg")}
          <span>${esc(I.teamName(m.team_b))}</span>
        </div>
      </div>
    `;

    const pills = $("hist-game-pills");
    pills.innerHTML = m.games
      .map((g) => {
        const active = g.game_no === App.histStartGame ? " active" : "";
        const peakCls = g.is_peak_game ? " peak-pill" : "";
        const label = g.is_peak_game
          ? isEn()
            ? `G7 Peak Blind (3:3)`
            : `G7 巅峰对决 (3:3)`
          : isEn()
          ? `Game ${g.game_no}${g.game_no > 1 ? ` (Locked ${g.blue_prev_count}/${g.red_prev_count})` : ""}`
          : `第 ${g.game_no} 局${g.game_no > 1 ? ` (已锁${g.blue_prev_count}/${g.red_prev_count})` : ""}`;
        return `<button type="button" class="pill${active}${peakCls}" data-gno="${g.game_no}">${label}</button>`;
      })
      .join("");

    pills.querySelectorAll(".pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        App.histStartGame = Number(btn.dataset.gno);
        renderHistoricalPreview();
      });
    });

    $("hist-leak-audit").textContent = isEn()
      ? `Time-Bounded Replay: Policy weights trained on pre-2026 games; historical KB cutoff < ${m.date} (latest prior game ${m.max_source_game_date || "--"}, ${m.prior_games_total} prior games). Actual BP & outcome stay hidden until revealed.`
      : `时间边界：模型权重训练截止 2025-12-31；本场因果 KB 截止 < ${m.date}（最新前置局 ${m.max_source_game_date || "--"}，共 ${m.prior_games_total} 局前置历史）。BP 期间完全屏蔽真实赛果与选手选人。`;

    renderHistoricalSideLabels();
  }

  function renderHistoricalSideLabels() {
    const m = App.bootstrap.matches.find((x) => x.series_id === App.selectedMatchId);
    if (!m) return;
    const g = m.games.find((x) => x.game_no === App.histStartGame) || m.games[0];
    const blue = App.histSwapSides ? g.red_team : g.blue_team;
    const red = App.histSwapSides ? g.blue_team : g.red_team;
    $("hist-blue-label").textContent = `${I.t("blueSide")}: ${I.teamName(blue)}`;
    $("hist-red-label").textContent = `${I.t("redSide")}: ${I.teamName(red)}`;
  }

  function renderCustomLobby() {
    const teams = App.bootstrap.teams;
    const bTeam = teams.find((t) => t.name === App.customBlueTeam) || teams[0];
    const rTeam = teams.find((t) => t.name === App.customRedTeam) || teams[1];
    const wrLbl = isEn() ? "2026 WR" : "2026胜率";

    $("custom-blue-display").innerHTML = `
      ${teamLogoHtml(bTeam.name, bTeam.logo, "lg")}
      <div>
        <div>${esc(I.teamName(bTeam.name))}</div>
        <div class="vs-team-elo">Causal Elo ${bTeam.elo} · ${wrLbl} ${(bTeam.win_rate_2026 * 100).toFixed(1)}%</div>
      </div>
    `;
    $("custom-blue-roster").innerHTML = (bTeam.roster || [])
      .map((r) => `<span class="roster-pill">${esc(I.roleShort(r.role))}·${esc(I.playerName(r.player))}</span>`)
      .join("");

    $("custom-red-display").innerHTML = `
      ${teamLogoHtml(rTeam.name, rTeam.logo, "lg")}
      <div>
        <div>${esc(I.teamName(rTeam.name))}</div>
        <div class="vs-team-elo">Causal Elo ${rTeam.elo} · ${wrLbl} ${(rTeam.win_rate_2026 * 100).toFixed(1)}%</div>
      </div>
    `;
    $("custom-red-roster").innerHTML = (rTeam.roster || [])
      .map((r) => `<span class="roster-pill">${esc(I.roleShort(r.role))}·${esc(I.playerName(r.player))}</span>`)
      .join("");

    const renderGrid = (containerId, side) => {
      const container = $(containerId);
      container.innerHTML = teams
        .map((t) => {
          const isSel = side === "blue" ? t.name === App.customBlueTeam : t.name === App.customRedTeam;
          const isOther = side === "blue" ? t.name === App.customRedTeam : t.name === App.customBlueTeam;
          const cls = isSel ? ` selected-${side}` : isOther ? " disabled-other" : "";
          return `
            <button type="button" class="team-chip${cls}" data-team="${esc(t.name)}">
              ${teamLogoHtml(t.name, t.logo)}
              <span>${esc(I.teamName(t.name))}</span>
            </button>
          `;
        })
        .join("");

      container.querySelectorAll(".team-chip").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (side === "blue") App.customBlueTeam = btn.dataset.team;
          else App.customRedTeam = btn.dataset.team;
          renderCustomLobby();
        });
      });
    };

    renderGrid("custom-blue-grid", "blue");
    renderGrid("custom-red-grid", "red");
  }

  async function startHistoricalSession() {
    if (!App.selectedMatchId) return;
    const btn = $("btn-start-historical");
    btn.disabled = true;
    btn.textContent = I.t("btnStartingHist");
    try {
      const state = await apiPost("/api/session/create", {
        mode: "historical",
        series_id: App.selectedMatchId,
        start_game_no: App.histStartGame,
        swap_sides: App.histSwapSides,
        control_mode: $("hist-control-mode").value,
        blue_agent: $("hist-blue-agent").value,
        red_agent: $("hist-red-agent").value,
        advisor_agent: $("hist-blue-agent").value,
      });
      enterStage(state);
    } catch (e) {
      showToast((isEn() ? "Failed to start match: " : "创建历史对局失败: ") + e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = I.t("btnStartHist");
    }
  }

  async function startCustomSession() {
    const btn = $("btn-start-custom");
    btn.disabled = true;
    btn.textContent = I.t("btnStartingCustom");
    try {
      const state = await apiPost("/api/session/create", {
        mode: "custom",
        blue_team: App.customBlueTeam,
        red_team: App.customRedTeam,
        patch_id: $("custom-patch-select").value,
        format: App.customFormat,
        control_mode: $("custom-control-mode").value,
        blue_agent: $("custom-blue-agent").value,
        red_agent: $("custom-red-agent").value,
        advisor_agent: $("custom-blue-agent").value,
      });
      enterStage(state);
    } catch (e) {
      showToast((isEn() ? "Failed to start scrim: " : "创建模拟对战失败: ") + e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = I.t("btnStartCustom");
    }
  }

  // ==================== STAGE LIFECYCLE ====================
  function enterStage(state) {
    stopAutoPlay();
    stopCountdown();
    App.session = state;
    App.previewHero = null;
    App.recommendations = null;
    App.lastRevealData = null;
    resetPeakDraft();

    $("lobby-view").classList.remove("active");
    $("stage-view").classList.add("active");
    $("stage-advisor-select").value = state.controls.advisor_agent;

    renderStage();
    refreshRecommendations();
    maybeScheduleAITurn();
  }

  function resetPeakDraft() {
    App.peakBlue = {};
    App.peakRed = {};
    STANDARD_ROLES.forEach((r) => {
      App.peakBlue[r] = null;
      App.peakRed[r] = null;
    });
    App.peakActiveSide = App.session?.controls?.control_mode === "human_red" ? "red" : "blue";
    App.peakActiveRole = STANDARD_ROLES[0];
  }

  function bindStageEvents() {
    $("btn-back-lobby").addEventListener("click", () => {
      stopAutoPlay();
      stopCountdown();
      $("stage-view").classList.remove("active");
      $("lobby-view").classList.add("active");
    });

    $("stage-timer-mode").addEventListener("change", () => {
      App.timerLimit = Number($("stage-timer-mode").value);
      restartCountdownIfHuman();
      renderBroadcastClock();
    });

    $("btn-toggle-sfx").addEventListener("click", () => {
      App.sfxEnabled = !App.sfxEnabled;
      $("btn-toggle-sfx").textContent = App.sfxEnabled ? I.t("sfxOn") : I.t("sfxOff");
    });

    $("btn-toggle-advisor").addEventListener("click", () => {
      App.advisorVisible = !App.advisorVisible;
      $("btn-toggle-advisor").textContent = App.advisorVisible ? I.t("advisorOn") : I.t("advisorOff");
      renderAdvisorPane();
      renderHeroGrid();
    });

    $("stage-advisor-select").addEventListener("change", async () => {
      if (!App.session) return;
      try {
        App.session = await apiPost(`/api/session/${App.session.session_id}/controls`, {
          advisor_agent: $("stage-advisor-select").value,
        });
        refreshRecommendations();
      } catch (e) {
        showToast(e.message, true);
      }
    });

    $("btn-undo").addEventListener("click", async () => {
      if (!App.session) return;
      stopAutoPlay();
      try {
        App.session = await apiPost(`/api/session/${App.session.session_id}/undo`);
        App.previewHero = null;
        renderStage();
        refreshRecommendations();
      } catch (e) {
        showToast(e.message, true);
      }
    });

    $("btn-ai-step").addEventListener("click", () => runOneAIStep(false));
    $("btn-auto-play").addEventListener("click", toggleAutoPlay);
    $("btn-reveal-real").addEventListener("click", () => openRevealModal());

    $("hero-role-tabs").querySelectorAll(".role-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        App.roleFilter = tab.dataset.role;
        $("hero-role-tabs").querySelectorAll(".role-tab").forEach((t) => t.classList.toggle("active", t === tab));
        renderHeroGrid();
      });
    });

    $("hero-search-input").addEventListener("input", (e) => {
      App.searchQuery = e.target.value.trim().toLowerCase();
      renderHeroGrid();
    });

    const toggleChip = (id, key) => {
      $(id).addEventListener("click", () => {
        App[key] = !App[key];
        $(id).dataset.active = String(App[key]);
        renderHeroGrid();
      });
    };
    toggleChip("chip-only-avail", "onlyAvail");
    toggleChip("chip-opp-used", "onlyOppUsed");
    toggleChip("chip-meta-top", "onlyMetaTop");

    $("btn-empty-ban").addEventListener("click", () => lockHeroAction("__EMPTY_BAN__"));

    $("peak-search").addEventListener("input", renderPeakHeroGrid);
    $("btn-peak-ai-fill").addEventListener("click", fillPeakWithAI);
    $("btn-peak-submit").addEventListener("click", submitPeakLineups);

    document.querySelectorAll(".intel-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.intel;
        document.querySelectorAll(".intel-tab").forEach((t) => t.classList.toggle("active", t === tab));
        document.querySelectorAll(".intel-pane").forEach((p) => p.classList.toggle("active", p.id === `intel-${target}`));
      });
    });

    $("kpl-center-clock").addEventListener("click", () => {
      if (App.session?.game?.is_done) openSettlementModal();
    });

    $("btn-close-settle").addEventListener("click", () => $("settlement-modal").classList.add("hidden"));
    $("btn-close-reveal").addEventListener("click", () => $("reveal-modal").classList.add("hidden"));
  }

  // ==================== BROADCAST STAGE RENDERING ====================
  function renderStage() {
    const s = App.session;
    if (!s) return;
    const g = s.game;
    const zl = s.zero_leakage;

    $("stage-meta-title").textContent =
      `${I.tournName(s.tournament_name)}${s.stage ? " · " + I.stageName(s.stage) : ""} (${s.series_date})`;
    $("stage-leak-badge").textContent = isEn()
      ? `Time-Bounded · W<2026 · KB<${zl.causal_cutoff_date} (${zl.prior_games_total}G)`
      : `时间受限 · 权重<2026 · KB<${zl.causal_cutoff_date} (${zl.prior_games_total}局)`;
    $("btn-undo").disabled = !s.controls.can_undo || App.aiBusy;
    $("btn-reveal-real").classList.toggle("hidden", !s.can_reveal_real);

    // KPL Scoreboard Bar
    $("broadcast-header").classList.toggle("peak-mode", g.is_peak_game);
    $("sb-blue-logo").innerHTML = teamLogoHtml(g.blue_team, g.blue_logo, "sb");
    $("sb-red-logo").innerHTML = teamLogoHtml(g.red_team, g.red_logo, "sb");
    $("sb-blue-name").textContent = I.teamName(g.blue_team);
    $("sb-red-name").textContent = I.teamName(g.red_team);
    $("sb-blue-score").textContent = g.blue_score;
    $("sb-red-score").textContent = g.red_score;

    const prog = $("kpl-turn-progress");
    if (g.is_done || s.series.is_series_done) {
      prog.className = "kpl-turn-progress idle";
    } else if (g.is_peak_game) {
      prog.className = "kpl-turn-progress gold";
    } else {
      prog.className = `kpl-turn-progress ${g.current_side}`;
    }

    renderBanStrip("blue-bans-strip", g.blue_bans, "blue", g);
    renderBanStrip("red-bans-strip", g.red_bans, "red", g);
    renderBroadcastHeroCards("blue", g.blue_picks, g);
    renderBroadcastHeroCards("red", g.red_picks, g);
    renderBroadcastClock();

    // Win-Rate Meter
    const wp = s.win_probs;
    const bPct = (wp.model_a_draft_only * 100).toFixed(1);
    const rPct = ((1 - wp.model_a_draft_only) * 100).toFixed(1);
    $("wr-blue-pct").textContent = `${bPct}%`;
    $("wr-red-pct").textContent = `${rPct}%`;
    $("wr-fill-blue").style.width = `${bPct}%`;
    $("wr-detail-text").textContent = `A ${bPct}% · B ${(wp.oracle_b_draft_only * 100).toFixed(1)}% · Elo ${(wp.full_with_elo * 100).toFixed(1)}%`;

    // Timeline Ribbon
    const tl = $("timeline-ribbon");
    if (g.is_peak_game) {
      tl.innerHTML = `<span class="tl-step current" style="padding:2px 10px">${isEn() ? "GAME 7 PEAK · POOL RESET · BLIND MIRROR" : "GAME 7 巅峰对决 · 全局池重置 · 双边盲选镜像"}</span>`;
    } else {
      let html = "";
      g.timeline.forEach((st, idx) => {
        if (idx === 4 || idx === 10 || idx === 16) html += `<span class="tl-sep"></span>`;
        let cls = "tl-step";
        if (st.action === "ban") cls += " ban-step";
        if (st.is_current) cls += " current";
        else if (st.hero) cls += st.side === "blue" ? " done-blue" : " done-red";
        const dispHero = st.hero ? I.heroName(st.hero) : null;
        const shortLabel = dispHero
          ? dispHero.slice(0, isEn() ? 3 : 2)
          : `${st.side === "blue" ? "B" : "R"}${st.action === "ban" ? I.t("banChar") : I.t("pickChar")}`;
        const sideLabel = st.side === "blue" ? I.t("blueSide") : I.t("redSide");
        const actLabel = st.action === "ban" ? I.t("banVerb") : I.t("pickVerb");
        html += `<span class="${cls}" title="#${st.step_idx} ${sideLabel} ${actLabel}: ${esc(dispHero || I.t("waitingSlot"))}">${esc(shortLabel)}</span>`;
      });
      tl.innerHTML = html;
    }

    // Honor of Kings In-Game Draft Header Banner
    const dhPhase = $("hok-dh-phase");
    const dhTurn = $("hok-dh-turn");
    if (dhPhase && dhTurn) {
      if (g.is_done) {
        dhPhase.textContent = I.t("draftLocked");
        dhTurn.className = "hok-dh-turn";
        dhTurn.textContent = I.t("draftDoneDesc");
      } else {
        dhPhase.textContent = I.phaseLabel(g.current_phase, g.current_phase_label);
        dhTurn.className = `hok-dh-turn ${g.current_side}-turn`;
        const sideDisp = g.current_side === "blue" ? I.t("blueSide") : I.t("redSide");
        const actDisp = g.current_action === "ban" ? I.t("banVerb") : I.t("pickVerb");
        const actor = s.controls.is_human_turn ? I.t("yourTurn") : I.t("aiThinking");
        dhTurn.textContent = `${actor} · ${sideDisp} ${I.teamName(g.acting_team)} ${actDisp}`;
      }
    }

    // Center Studio: Regular vs Peak G7
    if (g.is_peak_game && !g.is_done) {
      $("regular-pool-studio").classList.add("hidden");
      $("peak-g7-studio").classList.remove("hidden");
      renderPeakStudio();
    } else {
      $("regular-pool-studio").classList.remove("hidden");
      $("peak-g7-studio").classList.add("hidden");
      renderHeroGrid();
      renderConfirmDock();
    }

    renderLedgerPane();
    renderRostersPane();

    if (g.is_done && s.pending_settlement && !s.series.is_series_done) {
      openSettlementModal();
    } else if (s.series.is_series_done) {
      openSettlementModal();
    }
  }

  function renderBanStrip(containerId, bans, side, g) {
    const isBanTurn = !g.is_done && !g.is_peak_game && g.current_side === side && g.current_action === "ban";
    const activeIdx = isBanTurn ? bans.length : -1;
    let html = "";
    for (let i = 0; i < 5; i++) {
      const hero = bans[i];
      const isPreviewBan = i === activeIdx && App.previewHero && App.session.controls.is_human_turn;
      const showHero = hero || (isPreviewBan ? App.previewHero : null);
      let cls = "ban-slot";
      if (hero) cls += " filled";
      else if (i === activeIdx) cls += side === "blue" ? " active-blue" : " active-red";

      const dispName = showHero ? I.heroName(showHero) : "";
      const bgImg = showHero && heroIconUrl(showHero)
        ? `<img class="ban-slot-bg" src="${heroIconUrl(showHero)}" alt="${esc(dispName)}" loading="lazy" onerror="this.style.display='none'" />`
        : "";
      html += `
        <div class="${cls}" title="${showHero ? esc(dispName) : I.t("waitingSlot")}">
          ${bgImg}
          <div class="ban-slot-idx">${side === "blue" ? "B" : "R"}${i + 1}</div>
          <div class="ban-hero-name">${showHero ? esc(dispName) : (i === activeIdx ? I.t("banChar") : "")}</div>
        </div>
      `;
    }
    $(containerId).innerHTML = html;
  }

  function renderBroadcastHeroCards(side, picks, g) {
    const isPickTurn = !g.is_done && !g.is_peak_game && g.current_side === side && g.current_action === "pick";
    const activeIdx = isPickTurn ? picks.length : -1;
    const team = side === "blue" ? g.blue_team : g.red_team;
    const roster = g.rosters[team] || [];
    const order = side === "blue" ? [0, 1, 2, 3, 4] : [4, 3, 2, 1, 0];

    let html = "";
    for (const idx of order) {
      const p = picks[idx];
      const isActive = idx === activeIdx;
      const isPreview = isActive && App.previewHero && App.session.controls.is_human_turn;

      let cls = `kpl-hero-card ${side}`;
      if (p) cls += " filled";
      if (isActive) cls += ` active-${side}`;
      if (isPreview) cls += " previewing";

      if (p) {
        const splash = heroSplashUrl(p.hero);
        const iconFallback = heroIconUrl(p.hero) || "";
        const playerName = I.playerName(p.player) || `${side === "blue" ? "B" : "R"}${idx + 1}`;
        const heroDisp = I.heroName(p.hero);
        const flexBadge = p.viable_roles && p.viable_roles.length > 1
          ? `<span class="kpl-card-top-tag">${esc(I.t("flexTag"))}</span>`
          : "";
        html += `
          <div class="${cls}" title="${esc(heroDisp)} (${esc(I.roleName(p.assigned_role))} · ${esc(playerName)})">
            ${flexBadge}
            <img class="kpl-card-splash" src="${splash}" alt="${esc(heroDisp)}" onerror="this.src='${iconFallback}'" />
            <div class="kpl-card-nameplate">
              <div class="kpl-player-line">
                ${laneIconSvg(p.assigned_role)}
                <span>${esc(playerName)}</span>
              </div>
              <div class="kpl-hero-subname">${esc(heroDisp)}</div>
            </div>
          </div>
        `;
      } else if (isPreview) {
        const previewObj = App.session.heroes.find((h) => h.name === App.previewHero);
        const pRole = previewObj?.primary_role || "中路";
        const splash = heroSplashUrl(App.previewHero);
        const iconFallback = heroIconUrl(App.previewHero) || "";
        const heroDisp = I.heroName(App.previewHero);
        html += `
          <div class="${cls}">
            <span class="kpl-card-top-tag preview-badge">${esc(I.t("previewBadge"))}</span>
            <img class="kpl-card-splash" src="${splash}" alt="${esc(heroDisp)}" onerror="this.src='${iconFallback}'" />
            <div class="kpl-card-nameplate">
              <div class="kpl-player-line">
                ${laneIconSvg(pRole)}
                <span>${esc(heroDisp)}</span>
              </div>
              <div class="kpl-hero-subname">${esc(I.t("clickToLock"))}</div>
            </div>
          </div>
        `;
      } else {
        const fallbackPlayer = I.playerName(roster[idx]?.player || "");
        const fallbackRole = roster[idx]?.role || "";
        const slotFallback = isEn() ? `Pick ${idx + 1}` : `第 ${idx + 1} 选位`;
        html += `
          <div class="${cls}">
            <div class="kpl-card-empty-bg">
              <span>${side === "blue" ? "B" : "R"}${idx + 1}</span>
              <span class="kpl-card-empty-sub">${isActive ? "PICKING..." : "WAITING"}</span>
            </div>
            <div class="kpl-card-nameplate">
              <div class="kpl-player-line" style="color:var(--text-sub);font-size:11.5px">
                ${fallbackRole ? laneIconSvg(fallbackRole) : ""}
                <span>${esc(fallbackPlayer || slotFallback)}</span>
              </div>
              <div class="kpl-hero-subname">${esc(isActive ? I.t("pickingNow") : I.t("waitingSlot"))}</div>
            </div>
          </div>
        `;
      }
    }
    $(`${side}-pick-slots`).innerHTML = html;
  }

  function renderBroadcastClock() {
    const s = App.session;
    if (!s) return;
    const g = s.game;
    const clock = $("kpl-center-clock");
    const numEl = $("turn-timer");
    const phaseEnEl = $("clock-phase-en");
    const turnCnEl = $("clock-turn-cn");

    $("sb-game-tag").textContent = g.is_peak_game
      ? isEn() ? "GAME 7 · PEAK" : "GAME 7 · 巅峰"
      : `GAME ${g.game_no} · BO${s.series.bo}`;

    if (g.is_done || s.series.is_series_done) {
      clock.className = "kpl-center-clock done-emblem";
      numEl.className = "clock-big-num kpl10-logo";
      numEl.textContent = "KPL 10";
      phaseEnEl.textContent = s.series.is_series_done ? "SERIES FINISHED" : "DRAFT LOCKED";
      turnCnEl.textContent = s.series.is_series_done
        ? isEn()
          ? `${I.teamName(s.series.series_winner)} Wins`
          : `${s.series.series_winner} 获胜`
        : I.t("openSettle");
      return;
    }

    if (g.is_peak_game) {
      clock.className = "kpl-center-clock";
      numEl.className = "clock-big-num";
      numEl.textContent = "G7";
      phaseEnEl.textContent = "PEAK BLIND";
      turnCnEl.textContent = isEn() ? "Simultaneous Blind Pick" : "双边巅峰盲选";
      return;
    }

    clock.className = `kpl-center-clock ${g.current_side === "blue" ? "blue-turn" : "red-turn"}`;
    numEl.className = "clock-big-num";
    if (App.timerLimit > 0 && s.controls.is_human_turn) {
      numEl.textContent = String(Math.max(0, App.timerSeconds)).padStart(2, "0");
      if (App.timerSeconds <= 5 && App.timerSeconds > 0) numEl.classList.add("urgent");
    } else if (!s.controls.is_human_turn) {
      numEl.textContent = "AI";
    } else {
      numEl.textContent = String(g.step_idx).padStart(2, "0");
    }

    phaseEnEl.textContent = g.current_action === "ban" ? "BANNING" : "PICKING";
    const arrow = g.current_side === "blue" ? `◀ ${I.t("blueSide")}` : `${I.t("redSide")} ▶`;
    const actDisp = g.current_action === "ban" ? I.t("banVerb") : I.t("pickVerb");
    turnCnEl.textContent = `${arrow} ${actDisp} (${g.step_idx}/20)`;
  }

  function renderHeroGrid() {
    const s = App.session;
    if (!s) return;
    const g = s.game;
    const recSet = new Set(
      App.advisorVisible && App.recommendations?.recommendations
        ? App.recommendations.recommendations.slice(0, 3).map((r) => r.hero)
        : []
    );

    const filtered = s.heroes.filter((h) => {
      if (App.roleFilter !== "all" && !h.viable_roles.includes(App.roleFilter) && h.primary_role !== App.roleFilter) {
        return false;
      }
      if (App.searchQuery && !heroMatchesQuery(h.name, App.searchQuery)) return false;
      if (App.onlyAvail && !h.selectable) return false;
      if (App.onlyOppUsed && h.status !== "opp_used_reusable") return false;
      if (App.onlyMetaTop && h.tier !== "T0" && h.tier !== "T1") return false;
      return true;
    });

    const grid = $("hero-grid");
    if (!filtered.length) {
      grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:24px;color:var(--text-dim)">${esc(I.t("noHeroesMatch"))}</div>`;
      return;
    }

    const canInteract = s.controls.is_human_turn && !g.is_done && !App.aiBusy;

    grid.innerHTML = filtered
      .map((h) => {
        let cls = "hero-tile";
        let badge = "";
        let lockOverlay = "";
        if (!h.selectable) cls += " disabled";
        if (h.name === App.previewHero) cls += " selected";
        if (h.status === "opp_used_reusable") {
          cls += " opp-reusable";
          badge = `<span class="ht-status-badge leverage">${esc(I.t("badgeLeverage"))}</span>`;
        } else if (h.status === "self_global_locked") {
          lockOverlay = `<span class="ht-lock-overlay">${esc(I.t("lockUsed"))}</span>`;
        } else if (h.status === "used_in_game") {
          lockOverlay = `<span class="ht-lock-overlay">${esc(I.t("lockInGame"))}</span>`;
        } else if (h.status === "yuanliu_locked") {
          lockOverlay = `<span class="ht-lock-overlay conflict">${esc(I.t("lockYuanliu"))}</span>`;
        } else if (h.status === "role_conflict") {
          lockOverlay = `<span class="ht-lock-overlay conflict">${esc(I.t("lockConflict"))}</span>`;
        }
        if (recSet.has(h.name) && h.selectable) cls += " ai-recommended";

        const tierBadge = h.tier && h.tier !== "Niche" ? `<span class="ht-tier ${h.tier}">${h.tier}</span>` : "";
        const rolesStr = (h.viable_roles || [h.primary_role]).map((r) => I.roleShort(r)).join("/");
        const disp = I.heroName(h.name);
        const titleRoles = (h.viable_roles || [h.primary_role]).map((r) => I.roleName(r)).join("/");
        return `
          <div class="${cls}" data-hero="${esc(h.name)}" data-selectable="${h.selectable}" title="${esc(disp)} · ${esc(titleRoles)} · BP ${(h.bp_rate * 100).toFixed(1)}%">
            ${tierBadge}
            ${badge}
            <div class="ht-crest">${heroAvatarInner(h.name)}${lockOverlay}</div>
            <div class="ht-name">${esc(disp)}</div>
            <div class="ht-meta">${esc(rolesStr)} · ${(h.bp_rate * 100).toFixed(0)}%</div>
          </div>
        `;
      })
      .join("");

    grid.querySelectorAll(".hero-tile").forEach((tile) => {
      tile.addEventListener("click", () => {
        if (!canInteract || tile.dataset.selectable !== "true") return;
        App.previewHero = tile.dataset.hero;
        renderHeroGrid();
        renderConfirmDock();
        renderBanStrip("blue-bans-strip", g.blue_bans, "blue", g);
        renderBanStrip("red-bans-strip", g.red_bans, "red", g);
        renderBroadcastHeroCards("blue", g.blue_picks, g);
        renderBroadcastHeroCards("red", g.red_picks, g);
      });
      tile.addEventListener("dblclick", () => {
        if (!canInteract || tile.dataset.selectable !== "true") return;
        lockHeroAction(tile.dataset.hero);
      });
    });
  }

  function renderConfirmDock() {
    const s = App.session;
    const g = s.game;
    const info = $("preview-hero-info");
    const lockBtn = $("btn-lock-action");
    const emptyBanBtn = $("btn-empty-ban");

    if (g.is_done) {
      info.innerHTML = `<span class="preview-placeholder">${
        isEn()
          ? "All 20 draft steps locked. Open settlement or compare with the real pro match."
          : "本局 20 手 BP 已锁定，可点击结算本局或揭晓真实比赛对照。"
      }</span>`;
      emptyBanBtn.classList.add("hidden");
      lockBtn.disabled = false;
      lockBtn.className = "btn-lock hok-confirm-btn";
      lockBtn.textContent = I.t("openSettle");
      lockBtn.onclick = () => openSettlementModal();
      return;
    }

    lockBtn.onclick = () => {
      if (App.previewHero) lockHeroAction(App.previewHero);
    };

    const isHuman = s.controls.is_human_turn && !App.aiBusy;
    emptyBanBtn.classList.toggle("hidden", !(isHuman && g.current_action === "ban"));

    if (!App.previewHero) {
      const sideDisp = g.current_side === "blue" ? I.t("blueSide") : I.t("redSide");
      const actDisp = g.current_action === "ban" ? I.t("banVerb") : I.t("pickVerb");
      info.innerHTML = `<span class="preview-placeholder">${
        isHuman
          ? isEn()
            ? `Your turn (${sideDisp} · ${esc(I.teamName(g.acting_team))} ${actDisp}): click a hero portrait to preview live below`
            : `轮到你执教 ${sideDisp} ${esc(g.acting_team)} ${actDisp}：点击圆形英雄头像在下方转播槽实时预览`
          : isEn()
          ? `AI Coach is evaluating move for ${sideDisp} ${esc(I.teamName(g.acting_team))}...`
          : `AI 教练正在为 ${sideDisp} ${esc(g.acting_team)} 决策...`
      }</span>`;
      lockBtn.disabled = true;
      lockBtn.className = "btn-lock hok-confirm-btn" + (g.current_action === "ban" ? " ban-mode" : "");
      lockBtn.textContent = g.current_action === "ban" ? I.t("confirmBan") : I.t("confirmLock");
      return;
    }

    const h = s.heroes.find((x) => x.name === App.previewHero);
    if (!h || !h.selectable) {
      App.previewHero = null;
      renderConfirmDock();
      return;
    }

    const disp = I.heroName(h.name);
    const leverageHint =
      h.status === "opp_used_reusable"
        ? `<span class="ht-status-badge leverage" style="position:static;margin-left:4px">${esc(I.t("oppUsed"))}</span>`
        : "";
    const rolesDisp = h.viable_roles.map((r) => I.roleName(r)).join(" / ");
    info.innerHTML = `
      <div class="hero-crest">${heroAvatarInner(h.name)}</div>
      <div>
        <div style="font-weight:800;font-size:13.5px;color:#fff6d6">${esc(disp)} ${leverageHint}</div>
        <div style="font-size:11px;color:#93abc9">
          ${isEn() ? "Roles" : "分路"}: ${esc(rolesDisp)} · ${isEn() ? "Patch BP" : "版本BP率"} ${(h.bp_rate * 100).toFixed(1)}% · ${isEn() ? "WR" : "平滑胜率"} ${(h.smoothed_wr * 100).toFixed(1)}%
        </div>
      </div>
    `;
    lockBtn.disabled = !isHuman;
    lockBtn.className = "btn-lock hok-confirm-btn" + (g.current_action === "ban" ? " ban-mode" : "");
    lockBtn.textContent =
      g.current_action === "ban"
        ? isEn() ? `BAN · ${disp}` : `禁用 · ${disp}`
        : isEn() ? `LOCK · ${disp}` : `确定 · ${disp}`;
  }

  // ==================== PEAK GAME 7 STUDIO ====================
  function renderPeakStudio() {
    const s = App.session;
    const cm = s.controls.control_mode;
    const sides = cm === "human_both" ? ["blue", "red"] : cm === "human_red" ? ["red"] : ["blue"];
    if (!sides.includes(App.peakActiveSide)) App.peakActiveSide = sides[0];

    let slotsHtml = "";
    sides.forEach((side) => {
      const teamName = side === "blue" ? s.game.blue_team : s.game.red_team;
      const map = side === "blue" ? App.peakBlue : App.peakRed;
      slotsHtml += `<div style="font-size:11px;font-weight:800;color:${side === "blue" ? "var(--blue-bright)" : "var(--red-bright)"};margin:3px 0 1px">${side === "blue" ? I.t("blueSide") : I.t("redSide")} · ${esc(I.teamName(teamName))}</div>`;
      STANDARD_ROLES.forEach((role) => {
        const active = App.peakActiveSide === side && App.peakActiveRole === role ? " active" : "";
        slotsHtml += `
          <button type="button" class="peak-role-btn${active}" data-side="${side}" data-role="${role}">
            <span class="role-pill r-${role}">${esc(I.roleName(role))}</span>
            <span>${esc(map[role] ? I.heroName(map[role]) : I.t("peakClickPick"))}</span>
          </button>
        `;
      });
    });

    const panel = $("peak-slots-panel");
    panel.innerHTML = slotsHtml;
    panel.querySelectorAll(".peak-role-btn").forEach((b) => {
      b.addEventListener("click", () => {
        App.peakActiveSide = b.dataset.side;
        App.peakActiveRole = b.dataset.role;
        renderPeakStudio();
      });
    });
    renderPeakHeroGrid();
  }

  function renderPeakHeroGrid() {
    const s = App.session;
    if (!s) return;
    const q = $("peak-search").value.trim().toLowerCase();
    const map = App.peakActiveSide === "blue" ? App.peakBlue : App.peakRed;
    const chosenSet = new Set(Object.values(map).filter(Boolean));

    const heroes = s.heroes.filter((h) => {
      if (q && !heroMatchesQuery(h.name, q)) return false;
      if (!q && !h.viable_roles.includes(App.peakActiveRole) && h.primary_role !== App.peakActiveRole) return false;
      return true;
    });

    const grid = $("peak-hero-grid");
    const otherChosen = Object.entries(map)
      .filter(([r, v]) => r !== App.peakActiveRole && Boolean(v))
      .map(([, v]) => v);
    const hasYuanliuElsewhere = otherChosen.some((v) => v.startsWith("元流之子"));

    grid.innerHTML = heroes
      .map((h) => {
        const isUsedBySelf =
          (chosenSet.has(h.name) && map[App.peakActiveRole] !== h.name) ||
          (hasYuanliuElsewhere && h.name.startsWith("元流之子"));
        const isSel = map[App.peakActiveRole] === h.name;
        const lockOv = isUsedBySelf
          ? `<span class="ht-lock-overlay conflict">${esc(h.name.startsWith("元流之子") && hasYuanliuElsewhere ? I.t("peakYuanliuLocked") : I.t("peakLocked"))}</span>`
          : "";
        return `
          <div class="hero-tile${isSel ? " selected" : ""}${isUsedBySelf ? " disabled" : ""}" data-hero="${esc(h.name)}">
            <div class="ht-crest">${heroAvatarInner(h.name)}${lockOv}</div>
            <div class="ht-name">${esc(I.heroName(h.name))}</div>
            <div class="ht-meta">${(h.bp_rate * 100).toFixed(0)}%</div>
          </div>
        `;
      })
      .join("");

    grid.querySelectorAll(".hero-tile").forEach((tile) => {
      tile.addEventListener("click", () => {
        if (tile.classList.contains("disabled")) return;
        map[App.peakActiveRole] = tile.dataset.hero;
        const nextEmpty = STANDARD_ROLES.find((r) => !map[r]);
        if (nextEmpty) App.peakActiveRole = nextEmpty;
        playSfx("pick");
        renderPeakStudio();
      });
    });
  }

  async function fillPeakWithAI() {
    if (!App.session) return;
    try {
      const rec = await apiGet(`/api/session/${App.session.session_id}/recommend`);
      if (rec.recommended_blue_peak) rec.recommended_blue_peak.forEach((x) => { App.peakBlue[x.role] = x.hero; });
      if (rec.recommended_red_peak) rec.recommended_red_peak.forEach((x) => { App.peakRed[x.role] = x.hero; });
      renderPeakStudio();
      showToast(I.t("peakFilledToast"));
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function submitPeakLineups() {
    const s = App.session;
    if (!s) return;
    const cm = s.controls.control_mode;
    let b5 = null;
    let r5 = null;
    if (cm === "human_blue" || cm === "human_both") {
      b5 = STANDARD_ROLES.map((r) => App.peakBlue[r]);
      if (b5.some((x) => !x)) {
        showToast(isEn() ? "Please select all 5 heroes for Blue Side!" : "请先为蓝方选齐 5 个分路的巅峰英雄！", true);
        return;
      }
    }
    if (cm === "human_red" || cm === "human_both") {
      r5 = STANDARD_ROLES.map((r) => App.peakRed[r]);
      if (r5.some((x) => !x)) {
        showToast(isEn() ? "Please select all 5 heroes for Red Side!" : "请先为红方选齐 5 个分路的巅峰英雄！", true);
        return;
      }
    }
    try {
      App.session = await apiPost(`/api/session/${s.session_id}/peak_submit`, { blue_lineup: b5, red_lineup: r5 });
      playSfx("done");
      renderStage();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  // ==================== ACTIONS & AI LOOP ====================
  async function lockHeroAction(hero) {
    const s = App.session;
    if (!s || s.game.is_done || App.aiBusy) return;
    const act = s.game.current_action;
    stopCountdown();
    try {
      App.session = await apiPost(`/api/session/${s.session_id}/action`, { hero });
      App.previewHero = null;
      playSfx(App.session.game.is_done ? "done" : act === "ban" ? "ban" : "pick");
      renderStage();
      await refreshRecommendations();
      maybeScheduleAITurn();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function runOneAIStep(silent = false) {
    const s = App.session;
    if (!s || s.game.is_done || App.aiBusy) return;
    App.aiBusy = true;
    stopCountdown();
    renderBroadcastClock();
    try {
      const act = s.game.current_action;
      const next = await apiPost(`/api/session/${s.session_id}/ai_step`);
      App.session = next;
      App.previewHero = null;
      playSfx(next.game.is_done ? "done" : act === "ban" ? "ban" : "pick");
      if (!silent && next.last_ai_move) {
        const m = next.last_ai_move;
        const sideDisp = m.side === "blue" ? I.t("blueSide") : I.t("redSide");
        showToast(
          isEn()
            ? `${sideDisp} AI (${m.agent}) locked: ${I.heroName(m.hero)}`
            : `${sideDisp} AI (${m.agent}) 锁定: ${m.hero}`
        );
      }
      renderStage();
      await refreshRecommendations();
    } catch (e) {
      stopAutoPlay();
      showToast((isEn() ? "AI inference error: " : "AI 推理失败: ") + e.message, true);
    } finally {
      App.aiBusy = false;
      renderStage();
    }
    if (!silent) maybeScheduleAITurn();
  }

  function maybeScheduleAITurn() {
    const s = App.session;
    if (!s || s.game.is_done || App.autoPlayTimer) return;
    if (s.game.is_peak_game) {
      if (s.controls.control_mode === "ai_vs_ai") setTimeout(() => runOneAIStep(true), 600);
      return;
    }
    if (!s.controls.is_human_turn) {
      setTimeout(async () => {
        if (!App.session || App.session.game.is_done || App.session.controls.is_human_turn) return;
        await runOneAIStep(true);
        maybeScheduleAITurn();
      }, 460);
    } else {
      restartCountdownIfHuman();
    }
  }

  function toggleAutoPlay() {
    if (App.autoPlayTimer) {
      stopAutoPlay();
      return;
    }
    if (!App.session || App.session.game.is_done) return;
    $("btn-auto-play").textContent = I.t("pauseAutoBtn");
    const stepLoop = async () => {
      if (!App.session || App.session.game.is_done) {
        stopAutoPlay();
        return;
      }
      await runOneAIStep(true);
      if (App.autoPlayTimer && App.session && !App.session.game.is_done) {
        App.autoPlayTimer = setTimeout(stepLoop, 420);
      } else {
        stopAutoPlay();
      }
    };
    App.autoPlayTimer = setTimeout(stepLoop, 120);
  }

  function stopAutoPlay() {
    if (App.autoPlayTimer) {
      clearTimeout(App.autoPlayTimer);
      App.autoPlayTimer = null;
    }
    $("btn-auto-play").textContent = I.t("autoPlayBtn");
  }

  function stopCountdown() {
    if (App.timerInterval) {
      clearInterval(App.timerInterval);
      App.timerInterval = null;
    }
  }

  function restartCountdownIfHuman() {
    stopCountdown();
    const s = App.session;
    if (!s || s.game.is_done || s.game.is_peak_game || !s.controls.is_human_turn || App.timerLimit <= 0) return;
    App.timerSeconds = App.timerLimit;
    renderBroadcastClock();

    App.timerInterval = setInterval(() => {
      App.timerSeconds -= 1;
      renderBroadcastClock();
      if (App.timerSeconds <= 5 && App.timerSeconds > 0) playSfx("tick");
      if (App.timerSeconds <= 0) {
        stopCountdown();
        showToast(I.t("timeoutAutoToast"));
        runOneAIStep(true).then(maybeScheduleAITurn);
      }
    }, 1000);
  }

  // ==================== INTEL PANES ====================
  async function refreshRecommendations() {
    const s = App.session;
    if (!s || s.game.is_done) {
      App.recommendations = null;
      renderAdvisorPane();
      return;
    }
    try {
      App.recommendations = await apiGet(`/api/session/${s.session_id}/recommend?top_k=6`);
      renderAdvisorPane();
      renderHeroGrid();
    } catch (_) {}
  }

  function renderAdvisorPane() {
    $("advisor-hidden-notice").classList.toggle("hidden", App.advisorVisible);
    $("advisor-content").classList.toggle("hidden", !App.advisorVisible);
    if (!App.advisorVisible) return;

    const rec = App.recommendations;
    const listEl = $("advisor-rec-list");
    const qwenCol = $("advisor-qwen-col");

    if (!rec || rec.done) {
      listEl.innerHTML = `<div style="color:var(--text-dim);font-size:12px">${esc(I.t("draftLocked"))}</div>`;
      qwenCol.classList.add("hidden");
      return;
    }

    if (rec.is_peak_game) {
      $("advisor-live-title").textContent = isEn() ? "AI Peak Lineup Equilibrium" : "巅峰对决均衡推荐";
      const fmtLineup = (arr) => arr.map((x) => `${I.roleShort(x.role)}·${I.heroName(x.hero)}`).join(" / ");
      listEl.innerHTML = `
        <div class="rec-card"><div class="rec-top"><span class="rec-hero" style="color:var(--blue-bright)">${esc(I.t("peakBlueRec"))}</span></div><div style="font-size:11.5px">${esc(fmtLineup(rec.recommended_blue_peak || []))}</div></div>
        <div class="rec-card"><div class="rec-top"><span class="rec-hero" style="color:var(--red-bright)">${esc(I.t("peakRedRec"))}</span></div><div style="font-size:11.5px">${esc(fmtLineup(rec.recommended_red_peak || []))}</div></div>
      `;
      qwenCol.classList.add("hidden");
      return;
    }

    const sideDisp = rec.side === "blue" ? I.t("blueSide") : I.t("redSide");
    const actDisp = rec.action === "ban" ? I.t("banVerb") : I.t("pickVerb");
    $("advisor-live-title").textContent = isEn()
      ? `${sideDisp} ${actDisp} · Top-6`
      : `${sideDisp}${rec.action === "ban" ? "禁" : "选"} · 时间受限 Top-6`;

    listEl.innerHTML = (rec.recommendations || [])
      .map((r) => {
        const pct = (r.prob * 100).toFixed(1);
        const tagsHtml = (r.tags || []).map((t) => `<span class="rec-tag">${esc(I.translateTag(t))}</span>`).join("");
        return `
          <div class="rec-card" data-hero="${esc(r.hero)}" title="${isEn() ? "Click to preview, double-click to lock" : "点击预览，双击锁定"}">
            <div class="rec-top">
              <span class="rec-rank">#${r.rank}</span>
              ${heroMiniImg(r.hero)}
              <span class="rec-hero">${esc(I.heroName(r.hero))}</span>
              <span class="role-pill r-${esc(r.primary_role)}">${esc(I.roleShort(r.primary_role))}</span>
              <span class="rec-prob">${pct}%</span>
            </div>
            <div class="rec-bar"><div class="rec-bar-fill" style="width:${Math.min(100, r.prob * 180)}%"></div></div>
            <div class="rec-tags">${tagsHtml || `<span class="rec-tag">${esc(I.t("causalBestTag"))}</span>`}</div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll(".rec-card").forEach((card) => {
      card.addEventListener("click", () => {
        if (!App.session?.controls?.is_human_turn || App.aiBusy) return;
        App.previewHero = card.dataset.hero;
        renderHeroGrid();
        renderConfirmDock();
        const g = App.session.game;
        renderBanStrip("blue-bans-strip", g.blue_bans, "blue", g);
        renderBanStrip("red-bans-strip", g.red_bans, "red", g);
        renderBroadcastHeroCards("blue", g.blue_picks, g);
        renderBroadcastHeroCards("red", g.red_picks, g);
      });
      card.addEventListener("dblclick", () => {
        if (!App.session?.controls?.is_human_turn || App.aiBusy) return;
        lockHeroAction(card.dataset.hero);
      });
    });

    if (rec.v3_qwen_lora_ref && rec.v3_qwen_lora_ref.top_candidates) {
      qwenCol.classList.remove("hidden");
      $("advisor-qwen-list").innerHTML = rec.v3_qwen_lora_ref.top_candidates
        .slice(0, 3)
        .map(
          (c, i) => `
          <div class="rec-card" data-hero="${esc(c.hero)}">
            <div class="rec-top">
              <span class="rec-rank">#${i + 1}</span>
              ${heroMiniImg(c.hero)}
              <span class="rec-hero">${esc(I.heroName(c.hero))}</span>
              <span class="rec-prob">${(c.prob * 100).toFixed(1)}%</span>
            </div>
            <div class="rec-tags">
              <span class="rec-tag">GBDT ${c.ensemble_score.toFixed(2)}</span>
              <span class="rec-tag">Qwen logP ${c.qwen_logprob.toFixed(2)}</span>
            </div>
          </div>
        `
        )
        .join("");
    } else {
      qwenCol.classList.add("hidden");
    }
  }

  function renderLedgerPane() {
    const s = App.session;
    if (!s) return;
    const ld = s.ledger;
    const g = s.game;
    const mb = ld.macro_blue || {};
    const mr = ld.macro_red || {};
    const boundaryNote =
      g.game_no >= 6 || g.blue_score >= 3 || g.red_score >= 3
        ? `<span style="color:var(--kpl-gold-bright)">${esc(I.t("boundaryNote"))}</span>`
        : "";

    $("ledger-macro-box").innerHTML = `
      <div class="macro-box blue">
        <div style="color:var(--blue-bright);font-weight:700">${esc(I.teamName(g.blue_team))}</div>
        <div class="macro-mode">${esc(mb.budget_mode || "Balanced")}</div>
        <div>γ = <strong>${ld.gamma_blue.toFixed(3)}</strong> · ${esc(I.t("pinchLabel"))} ${esc((mb.pinch_roles || []).map((r) => I.roleShort(r)).join("/") || "—")}</div>
      </div>
      <div class="macro-box red">
        <div style="color:var(--red-bright);font-weight:700">${esc(I.teamName(g.red_team))}</div>
        <div class="macro-mode">${esc(mr.budget_mode || "Balanced")}</div>
        <div>γ = <strong>${ld.gamma_red.toFixed(3)}</strong> · ${esc(I.t("pinchLabel"))} ${esc((mr.pinch_roles || []).map((r) => I.roleShort(r)).join("/") || "—")}</div>
      </div>
      <div style="grid-column:1/-1;font-size:10.5px;color:var(--text-sub)">
        ${esc(I.t("poolDiffLabel"))} <strong style="color:${ld.blue_pool_potential >= 0 ? "var(--blue-bright)" : "var(--red-bright)"}">${ld.blue_pool_potential >= 0 ? "+" : ""}${ld.blue_pool_potential}</strong> ${boundaryNote}
      </div>
    `;

    const maxH = Math.max(1.0, ...STANDARD_ROLES.map((r) => Math.max(ld.blue_role_health[r] || 0, ld.red_role_health[r] || 0)));
    $("ledger-health-bars").innerHTML = STANDARD_ROLES.map((r) => {
      const bv = ld.blue_role_health[r] || 0;
      const rv = ld.red_role_health[r] || 0;
      return `
        <div class="hb-row">
          <span class="role-pill r-${r}">${esc(I.roleShort(r))}</span>
          <div class="hb-track"><div class="hb-fill-blue" style="width:${(bv / maxH) * 100}%"></div></div>
          <span class="hb-val">${bv.toFixed(1)}</span>
          <div class="hb-track"><div class="hb-fill-red" style="width:${(rv / maxH) * 100}%"></div></div>
          <span class="hb-val">${rv.toFixed(1)}</span>
        </div>
      `;
    }).join("");

    const archStr = (pairs) =>
      pairs && pairs.length
        ? pairs.slice(0, 4).map((p) => `<span class="arch-chip">${esc(I.heroName(p[0]))}+${esc(I.heroName(p[1]))}</span>`).join("")
        : `<span style="color:var(--text-dim)">${esc(I.t("noneText"))}</span>`;
    const levStr = (arr) =>
      arr && arr.length
        ? arr.slice(0, 6).map((h) => `<span class="used-chip" style="color:#fde68a">${heroMiniImg(h, "hero-avatar-xs")}${esc(I.heroName(h))}</span>`).join("")
        : `<span style="color:var(--text-dim)">${esc(I.t("noneText"))}</span>`;

    $("ledger-archetypes-box").innerHTML = `
      <div><strong style="color:var(--blue-bright)">${esc(I.t("blueReuseLabel"))}</strong><div class="chip-list" style="margin-top:2px">${levStr(ld.blue_opp_locked_only)}</div></div>
      <div><strong style="color:var(--red-bright)">${esc(I.t("redReuseLabel"))}</strong><div class="chip-list" style="margin-top:2px">${levStr(ld.red_opp_locked_only)}</div></div>
      <div><strong>${esc(I.t("intactArchLabel"))}</strong><div class="chip-list" style="margin-top:2px">${archStr(ld.blue_intact_archetypes)}</div></div>
    `;
  }

  function renderRostersPane() {
    const s = App.session;
    if (!s) return;
    const g = s.game;

    $("blue-used-count").textContent = g.blue_prev_used.length;
    $("blue-used-chips").innerHTML = g.blue_prev_used.length
      ? g.blue_prev_used.map((h) => `<span class="used-chip">${heroMiniImg(h, "hero-avatar-xs")}${esc(I.heroName(h))}</span>`).join("")
      : `<span style="font-size:10px;color:var(--text-dim)">${esc(I.t("noneText"))}</span>`;

    $("red-used-count").textContent = g.red_prev_used.length;
    $("red-used-chips").innerHTML = g.red_prev_used.length
      ? g.red_prev_used.map((h) => `<span class="used-chip">${heroMiniImg(h, "hero-avatar-xs")}${esc(I.heroName(h))}</span>`).join("")
      : `<span style="font-size:10px;color:var(--text-dim)">${esc(I.t("noneText"))}</span>`;

    const renderTeamRoster = (team, side) => {
      const plist = g.rosters[team] || [];
      return `
        <div class="pane-subtitle" style="color:${side === "blue" ? "var(--blue-bright)" : "var(--red-bright)"};margin-bottom:4px">${side === "blue" ? I.t("blueSide") : I.t("redSide")} · ${esc(I.teamName(team))}</div>
        ${plist
          .map(
            (p) => `
          <div class="player-row">
            <div><span class="role-pill r-${esc(p.role)}">${esc(I.roleShort(p.role))}</span> <strong>${esc(I.playerName(p.player))}</strong></div>
            <div style="color:var(--text-sub);font-size:10.5px">${esc((p.signature_heroes || []).slice(0, 3).map((h) => I.heroName(h)).join("/") || "—")}</div>
          </div>
        `
          )
          .join("")}
      `;
    };
    $("roster-blue-panel").innerHTML = renderTeamRoster(g.blue_team, "blue");
    $("roster-red-panel").innerHTML = renderTeamRoster(g.red_team, "red");

    const logs = s.series.completed_games || [];
    $("series-log-panel").innerHTML = `
      <div class="pane-subtitle" style="margin-bottom:4px">${esc(I.t("completedGamesTitle"))} (${logs.length})</div>
      ${
        logs.length
          ? logs
              .map(
                (cg) => `
          <div class="player-row">
            <div><strong>G${cg.game_no}${cg.is_peak_game ? (isEn() ? "(Peak)" : "(巅峰)") : ""}</strong> ${esc(I.teamName(cg.blue_team))} vs ${esc(I.teamName(cg.red_team))}</div>
            <div style="color:#6ee7b7;font-weight:700">${esc(I.teamName(cg.winner_team))}${isEn() ? " W" : "胜"}</div>
          </div>
        `
              )
              .join("")
          : `<div style="color:var(--text-dim)">${esc(I.t("noCompletedGames"))}</div>`
      }
    `;
  }

  // ==================== SETTLEMENT & REVEAL MODALS ====================
  function openSettlementModal() {
    const s = App.session;
    if (!s) return;
    const modal = $("settlement-modal");
    const body = $("settle-body");
    const footer = $("settle-footer");

    if (s.series.is_series_done) {
      $("settle-title").textContent = isEn()
        ? `🏆 BO${s.series.bo} Series Complete · ${I.teamName(s.series.series_winner)} Wins!`
        : `🏆 BO${s.series.bo} 系列赛结束 · ${s.series.series_winner} 获胜！`;
      body.innerHTML = `
        <div style="text-align:center;padding:12px 0 18px">
          <div style="font-size:24px;font-weight:900;color:var(--kpl-gold-bright)">
            ${esc(I.teamName(s.series.team_a))} ${s.series.score_a} : ${s.series.score_b} ${esc(I.teamName(s.series.team_b))}
          </div>
          <div style="color:var(--text-sub);margin-top:6px">${
            isEn()
              ? `Completed ${s.series.completed_games.length} full simulated games`
              : `共完成 ${s.series.completed_games.length} 局完整模拟对战`
          }</div>
        </div>
        ${s.series.completed_games
          .map(
            (cg) => `
          <div class="player-row">
            <div><strong>GAME ${cg.game_no}</strong> · ${esc(I.t("blueSide"))} ${esc(I.teamName(cg.blue_team))} [${esc(cg.blue_picks.map((h) => I.heroName(h)).join(", "))}] vs ${esc(I.t("redSide"))} ${esc(I.teamName(cg.red_team))} [${esc(cg.red_picks.map((h) => I.heroName(h)).join(", "))}]</div>
            <div style="color:#6ee7b7;font-weight:700;white-space:nowrap;margin-left:8px">${esc(I.teamName(cg.winner_team))}${isEn() ? " W" : " 胜"}</div>
          </div>
        `
          )
          .join("")}
      `;
      footer.innerHTML = `
        ${s.can_reveal_real ? `<button type="button" class="btn-gold" id="modal-btn-reveal">${esc(I.t("revealSeriesBtn"))}</button>` : ""}
        <button type="button" class="btn-crimson" id="modal-btn-lobby">${esc(I.t("backLobbyNewBtn"))}</button>
      `;
      if ($("modal-btn-reveal")) {
        $("modal-btn-reveal").onclick = () => {
          modal.classList.add("hidden");
          openRevealModal();
        };
      }
      $("modal-btn-lobby").onclick = () => {
        modal.classList.add("hidden");
        $("btn-back-lobby").click();
      };
      modal.classList.remove("hidden");
      return;
    }

    const p = s.pending_settlement;
    if (!p) return;
    const wp = p.win_probs;
    $("settle-title").textContent = isEn()
      ? `GAME ${p.game_no}${p.is_peak_game ? " Peak Blind" : ""} Locked · Oracle B Evaluation`
      : `GAME ${p.game_no}${p.is_peak_game ? " 巅峰对决" : ""} BP 锁定 · 独立裁判 Oracle B 评估`;

    const mirrorNote =
      p.mirror_heroes && p.mirror_heroes.length
        ? `<div style="margin-bottom:10px;padding:7px 10px;border-radius:7px;background:var(--gold-bg);color:var(--gold-bright);font-size:12px">★ ${isEn() ? "Mirror Heroes: " : "巅峰镜像英雄："}${esc(p.mirror_heroes.map((h) => I.heroName(h)).join(isEn() ? ", " : "、"))}</div>`
        : "";

    const blueDisp = I.teamName(p.blue_team);
    const redDisp = I.teamName(p.red_team);

    body.innerHTML = `
      ${mirrorNote}
      <div class="settle-grid">
        <div class="settle-box blue">
          <div style="font-weight:800;color:var(--blue-bright);margin-bottom:6px">${esc(I.t("blueSide"))} · ${esc(blueDisp)}</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;font-size:12px;font-weight:700">${p.blue_picks.map((h) => `<span style="display:inline-flex;align-items:center;gap:4px">${heroMiniImg(h)}${esc(I.heroName(h))}</span>`).join("")}</div>
          <div style="font-size:11px;color:var(--text-dim);margin-top:6px">${esc(I.t("bansLabel"))}: ${esc(p.blue_bans.map((h) => I.heroName(h)).join(" / ") || I.t("noBansPeak"))}</div>
        </div>
        <div class="settle-box red">
          <div style="font-weight:800;color:var(--red-bright);margin-bottom:6px">${esc(I.t("redSide"))} · ${esc(redDisp)}</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;font-size:12px;font-weight:700">${p.red_picks.map((h) => `<span style="display:inline-flex;align-items:center;gap:4px">${heroMiniImg(h)}${esc(I.heroName(h))}</span>`).join("")}</div>
          <div style="font-size:11px;color:var(--text-dim);margin-top:6px">${esc(I.t("bansLabel"))}: ${esc(p.red_bans.map((h) => I.heroName(h)).join(" / ") || I.t("noBansPeak"))}</div>
        </div>
      </div>

      <div style="padding:10px 12px;border-radius:8px;background:rgba(255,255,255,0.03);border:1px solid var(--border);margin-bottom:12px">
        <div style="font-weight:700;margin-bottom:6px">${esc(I.t("settleOracleTitle"))}</div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;font-family:var(--font-mono);font-size:12px">
          <div>Model A (${isEn() ? "Draft" : "纯阵容"}): <strong style="color:var(--blue-bright)">${(wp.model_a_draft_only * 100).toFixed(1)}%</strong></div>
          <div>Oracle B (${isEn() ? "Judge" : "独立裁判"}): <strong style="color:#6ee7b7">${(wp.oracle_b_draft_only * 100).toFixed(1)}%</strong></div>
          <div>${isEn() ? "Full w/ Elo" : "综合含 Elo"}: <strong>${(wp.full_with_elo * 100).toFixed(1)}%</strong></div>
        </div>
      </div>

      <div class="form-group">
        <label>${esc(I.t("settleNextSideLabel"))}</label>
        <select id="settle-next-blue">
          <option value="">${esc(I.t("settleNextSideDefault"))}</option>
          <option value="${esc(p.blue_team)}">${isEn() ? `Next Game Blue: ${blueDisp}` : `下一局由 ${p.blue_team} 执蓝方`}</option>
          <option value="${esc(p.red_team)}">${isEn() ? `Next Game Blue: ${redDisp}` : `下一局由 ${p.red_team} 执蓝方`}</option>
        </select>
      </div>
    `;

    footer.innerHTML = `
      ${s.can_reveal_real ? `<button type="button" class="btn-outline" id="btn-settle-reveal">${esc(I.t("settleRevealBtn"))}</button>` : ""}
      <button type="button" class="btn-outline" style="border-color:var(--blue-bright);color:var(--blue-bright)" id="btn-win-blue">${isEn() ? `Blue (${blueDisp}) Wins` : `判蓝方 (${p.blue_team}) 胜`}</button>
      <button type="button" class="btn-outline" style="border-color:var(--red-bright);color:var(--red-bright)" id="btn-win-red">${isEn() ? `Red (${redDisp}) Wins` : `判红方 (${p.red_team}) 胜`}</button>
      <button type="button" class="btn-gold" id="btn-win-sim">${esc(I.t("settleSimBtn"))}</button>
    `;

    if ($("btn-settle-reveal")) $("btn-settle-reveal").onclick = () => openRevealModal(p.game_no);
    const doSettle = async (winnerSide) => {
      const nextBlue = $("settle-next-blue").value || null;
      try {
        App.session = await apiPost(`/api/session/${s.session_id}/settle`, {
          winner_side: winnerSide,
          next_blue_team: nextBlue,
        });
        modal.classList.add("hidden");
        resetPeakDraft();
        renderStage();
        refreshRecommendations();
        if (!App.session.series.is_series_done) {
          showToast(
            isEn()
              ? `Entered GAME ${App.session.game.game_no}! Global BP hero locks updated.`
              : `已进入 GAME ${App.session.game.game_no}！全局 BP 已用池已自动更新。`
          );
          maybeScheduleAITurn();
        }
      } catch (e) {
        showToast(e.message, true);
      }
    };
    $("btn-win-blue").onclick = () => doSettle("blue");
    $("btn-win-red").onclick = () => doSettle("red");
    $("btn-win-sim").onclick = () => doSettle("simulate");
    modal.classList.remove("hidden");
  }

  function renderRevealModalBody(data) {
    const bDisp = I.teamName(data.blue_team);
    const rDisp = I.teamName(data.red_team);
    $("reveal-title").textContent = `${I.t("revealTitlePrefix")} · GAME ${data.game_no} (${bDisp} vs ${rDisp})`;

    const cmp = data.comparison;
    const sep = isEn() ? ", " : "、";
    const cmpBanner = cmp
      ? `<div style="padding:9px 12px;border-radius:8px;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.35);margin-bottom:12px;font-size:12.5px">
           ${
             isEn()
               ? `<strong>Sim vs Actual Overlap:</strong> <strong>${cmp.total_pick_overlap}/10</strong> heroes matched (Blue ${cmp.blue_pick_overlap.length}: ${esc(cmp.blue_pick_overlap.map((h) => I.heroName(h)).join(sep) || "None")}; Red ${cmp.red_pick_overlap.length}: ${esc(cmp.red_pick_overlap.map((h) => I.heroName(h)).join(sep) || "None")})${cmp.same_sides ? ` · Exact step hits: <strong>${cmp.exact_step_matches}/20</strong>` : " · (Sides swapped)"}`
               : `<strong>模拟 vs 真实重合度：</strong>10 人阵容重合 <strong>${cmp.total_pick_overlap}/10</strong>（蓝方重合 ${cmp.blue_pick_overlap.length}：${esc(cmp.blue_pick_overlap.join(sep) || "无")}；红方重合 ${cmp.red_pick_overlap.length}：${esc(cmp.red_pick_overlap.join(sep) || "无")}）${cmp.same_sides ? ` · 逐步精准命中 <strong>${cmp.exact_step_matches}/20</strong>` : " · （已互换红蓝方）"}`
           }
         </div>`
      : "";

    const stepsHtml = (data.bp_steps || [])
      .map((st) => {
        const sideHtml = st.side === "blue"
          ? `<span style="color:var(--blue-bright)">${esc(I.t("blueSide"))}</span>`
          : `<span style="color:var(--red-bright)">${esc(I.t("redSide"))}</span>`;
        const actDisp = st.action === "ban" ? I.t("banVerb") : I.t("pickVerb");
        return `<tr><td>#${st.step_idx}</td><td>${esc(st.phase)}</td><td>${sideHtml}</td><td>${esc(actDisp)}</td><td><strong>${esc(I.heroName(st.hero))}</strong></td><td>${esc(st.role ? I.roleName(st.role) : "—")} ${esc(I.playerName(st.player || ""))}</td></tr>`;
      })
      .join("");

    $("reveal-body").innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:12.5px;color:var(--text-sub)">
        <span>${esc(I.t("realFinalScore"))}<strong style="color:var(--kpl-gold-bright)">${esc(data.series_final_score)}</strong></span>
        <span>${esc(I.t("realGameWinner"))}<strong style="color:#6ee7b7">${esc(I.teamName(data.winner_team))}</strong> (${esc(I.t("realKills"))} ${data.blue_kills ?? "-"} : ${data.red_kills ?? "-"})</span>
      </div>
      ${cmpBanner}
      <div class="settle-grid">
        <div class="settle-box blue">
          <div style="font-weight:800;color:var(--blue-bright);margin-bottom:6px">${esc(I.t("realBlueTitle"))} · ${esc(bDisp)}</div>
          ${data.blue_lineup.map((e) => `<div style="display:flex;align-items:center;gap:5px;margin:3px 0">${heroMiniImg(e.hero)}<span class="role-pill r-${esc(e.role)}">${esc(I.roleName(e.role))}</span> ${esc(I.playerName(e.player))} · <strong>${esc(I.heroName(e.hero))}</strong></div>`).join("")}
          <div style="font-size:11px;color:var(--text-dim);margin-top:6px">${esc(I.t("bansLabel"))}: ${esc(data.blue_bans.map((h) => I.heroName(h)).join(" / ") || I.t("noneText"))}</div>
        </div>
        <div class="settle-box red">
          <div style="font-weight:800;color:var(--red-bright);margin-bottom:6px">${esc(I.t("realRedTitle"))} · ${esc(rDisp)}</div>
          ${data.red_lineup.map((e) => `<div style="display:flex;align-items:center;gap:5px;margin:3px 0">${heroMiniImg(e.hero)}<span class="role-pill r-${esc(e.role)}">${esc(I.roleName(e.role))}</span> ${esc(I.playerName(e.player))} · <strong>${esc(I.heroName(e.hero))}</strong></div>`).join("")}
          <div style="font-size:11px;color:var(--text-dim);margin-top:6px">${esc(I.t("bansLabel"))}: ${esc(data.red_bans.map((h) => I.heroName(h)).join(" / ") || I.t("noneText"))}</div>
        </div>
      </div>
      ${
        stepsHtml
          ? `<table class="compare-table"><thead><tr><th>${esc(I.t("thStep"))}</th><th>${esc(I.t("thPhase"))}</th><th>${esc(I.t("thSide"))}</th><th>${esc(I.t("thAction"))}</th><th>${esc(I.t("thHero"))}</th><th>${esc(I.t("thRolePlayer"))}</th></tr></thead><tbody>${stepsHtml}</tbody></table>`
          : ""
      }
    `;
  }

  async function openRevealModal(gameNo = null) {
    const s = App.session;
    if (!s || !s.can_reveal_real) return;
    try {
      const url = `/api/session/${s.session_id}/reveal` + (gameNo ? `?game_no=${gameNo}` : "");
      const data = await apiGet(url);
      App.lastRevealData = data;
      renderRevealModalBody(data);
      $("reveal-modal").classList.remove("hidden");
    } catch (e) {
      showToast(e.message, true);
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
