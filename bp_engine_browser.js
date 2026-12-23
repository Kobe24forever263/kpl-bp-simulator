/* 100% Client-Side Zero-Leakage KPL 10-Ban BO7 BP Engine for GitHub Pages.
 * Exact port of web/engine.py + src/kpl_bp/{simulator,oracles,agents}.py using
 * exported strictly pre-2026 trained weights (Model A, Oracle B, B2_KBRanker).
 */
(() => {
  "use strict";

  const STANDARD_ROLES = ["对抗路", "打野", "中路", "发育路", "游走"];
  const EMPTY_BAN_TOKEN = "__EMPTY_BAN__";
  const YUANLIU_PREFIX = "元流之子";

  const CANONICAL_20_ORDER = [
    ["blue", "ban"], ["red", "ban"], ["blue", "ban"], ["red", "ban"],
    ["blue", "pick"], ["red", "pick"], ["red", "pick"], ["blue", "pick"], ["blue", "pick"], ["red", "pick"],
    ["red", "ban"], ["blue", "ban"], ["red", "ban"], ["blue", "ban"], ["red", "ban"], ["blue", "ban"],
    ["red", "pick"], ["blue", "pick"], ["blue", "pick"], ["red", "pick"],
  ];

  const PHASE_LABELS = {
    ban1: "第一轮禁用 (Ban 1)",
    pick1: "第一轮选择 (Pick 1)",
    ban2: "第二轮禁用 (Ban 2)",
    pick2: "第二轮选择 (Pick 2)",
    peak_blind: "巅峰对决 · 盲选镜像 (Game 7)",
  };

  const MODEL_A_DENSE_KEYS = [
    "wr_mean_diff", "bp_mean_diff", "t01_cnt_diff", "syn_mean_diff",
    "counter_mean", "counter_top_diff", "mastery_mean_diff", "mastery_wr_diff", "role_ok_diff",
  ];

  const ORACLE_B_FEATURE_KEYS = [
    "elo_diff", "wr_mean_diff", "wr_min_diff", "wr_max_diff", "bp_mean_diff",
    "t01_cnt_diff", "syn_mean_diff", "syn_max_diff", "pmi_mean_diff",
    "counter_mean", "counter_top_diff", "mastery_mean_diff", "mastery_wr_diff", "role_ok_diff",
  ];

  function isYuanliu(h) {
    return typeof h === "string" && h.startsWith(YUANLIU_PREFIX);
  }

  function sigmoid(z) {
    if (z >= 35) return 1 - 1e-15;
    if (z <= -35) return 1e-15;
    return 1 / (1 + Math.exp(-z));
  }

  function smoothed(w, n, priorN = 10, priorP = 0.5) {
    return (w + priorN * priorP) / (n + priorN);
  }

  function pairKey(h1, h2) {
    return h1 < h2 ? `${h1}\u0000${h2}` : `${h2}\u0000${h1}`;
  }

  function roundN(v, d = 4) {
    const p = Math.pow(10, d);
    return Math.round(v * p) / p;
  }

  // -------------------- Bipartite 5-Role Matching --------------------
  function maxRoleMatching(heroes, heroViableRoles) {
    const roleToHero = {};
    function dfs(hero, visited) {
      const roles = heroViableRoles[hero] || STANDARD_ROLES;
      for (const role of roles) {
        if (!STANDARD_ROLES.includes(role) || visited.has(role)) continue;
        visited.add(role);
        if (!(role in roleToHero) || dfs(roleToHero[role], visited)) {
          roleToHero[role] = hero;
          return true;
        }
      }
      return false;
    }
    let matched = 0;
    for (const h of heroes) {
      if (dfs(h, new Set())) matched += 1;
    }
    return { matched, roleToHero };
  }

  function canAddHeroForRoles(currentPicks, cand, heroViableRoles) {
    if (currentPicks.length >= 5) return false;
    const next = currentPicks.concat([cand]);
    return maxRoleMatching(next, heroViableRoles).matched === next.length;
  }

  function openRolesForLineup(currentPicks, heroViableRoles) {
    if (!currentPicks.length) return new Set(STANDARD_ROLES);
    const n = currentPicks.length;
    if (n >= 5) return new Set();
    const openSet = new Set();
    for (const r of STANDARD_ROLES) {
      const aug = Object.assign({}, heroViableRoles, { __DUMMY__: [r] });
      if (maxRoleMatching(currentPicks.concat(["__DUMMY__"]), aug).matched === n + 1) {
        openSet.add(r);
      }
    }
    return openSet;
  }

  function computeHorizonGamma(gameNo, selfScore, oppScore, budgetMode = "Balanced", gamma0 = 0.08) {
    if (gameNo >= 6 || selfScore >= 3 || oppScore >= 3) return 0.0;
    const mult = budgetMode === "All-In" ? 0.35 : budgetMode === "Tax-Opponent" ? 1.45 : 1.0;
    const decay = Math.max(0.0, 1.0 - (gameNo - 1) / 6.0);
    return roundN(gamma0 * decay * mult, 4);
  }

  function buildHeroRoleIndex(kb, trainHeroCardsHeroes, heroPool, staticDefaultRoles) {
    const viable = {};
    const primary = {};
    const metaW = {};

    if (trainHeroCardsHeroes) {
      for (const [h, info] of Object.entries(trainHeroCardsHeroes)) {
        let v = (info.viable_roles || []).filter((r) => STANDARD_ROLES.includes(r));
        const pr = info.primary_role || "未知";
        if (!v.length && STANDARD_ROLES.includes(pr)) v = [pr];
        viable[h] = v.length ? v : [...STANDARD_ROLES];
        primary[h] = STANDARD_ROLES.includes(pr) ? pr : viable[h][0];
        metaW[h] = Math.max(0.05, Number(info.bp_rate || 0.05));
      }
    }

    for (const [h, info] of Object.entries(kb.causal_hero_roles || {})) {
      let v = (info.viable_roles || []).filter((r) => STANDARD_ROLES.includes(r));
      const pr = info.primary_role || "未知";
      if (!v.length && STANDARD_ROLES.includes(pr)) v = [pr];
      if (v.length) {
        viable[h] = v;
        primary[h] = STANDARD_ROLES.includes(pr) ? pr : v[0];
        if (!(h in metaW)) metaW[h] = 0.05;
      }
    }

    for (const [h, info] of Object.entries(kb.meta_top_heroes || {})) {
      let v = (info.viable_roles || []).filter((r) => STANDARD_ROLES.includes(r));
      const pr = info.primary_role || "未知";
      if (!v.length && STANDARD_ROLES.includes(pr)) v = [pr];
      if (v.length) {
        viable[h] = v;
        primary[h] = STANDARD_ROLES.includes(pr) ? pr : v[0];
      }
      metaW[h] = Math.max(0.05, Number(info.bp_rate || 0.05));
    }

    for (const plist of Object.values(kb.player_kb || {})) {
      for (const pinfo of plist || []) {
        const prole = pinfo.role;
        if (!STANDARD_ROLES.includes(prole)) continue;
        for (const hrec of pinfo.top_heroes || []) {
          const h = hrec.hero;
          if (!viable[h]) {
            viable[h] = [prole];
            primary[h] = prole;
            if (!(h in metaW)) metaW[h] = 0.08;
          } else if (!viable[h].includes(prole) && (hrec.recent_games || 0) >= 2) {
            viable[h] = viable[h].concat([prole]);
          }
        }
      }
    }

    for (const h of heroPool) {
      if (!viable[h] || !viable[h].length || !primary[h] || primary[h] === "未知") {
        const defR = staticDefaultRoles[h];
        if (defR && defR.length) {
          viable[h] = [...defR];
          primary[h] = defR[0];
          if (!(h in metaW)) metaW[h] = 0.05;
        }
      }
    }

    return { viable, primary, metaW };
  }

  function computeRoleHealthVector(team, usedSet, currUnavail, heroPool, kb, heroViableRoles, heroMetaW) {
    const playerProf = {};
    STANDARD_ROLES.forEach((r) => { playerProf[r] = {}; });
    for (const pinfo of (kb.player_kb || {})[team] || []) {
      const prole = pinfo.role;
      if (!STANDARD_ROLES.includes(prole)) continue;
      for (const hrec of pinfo.top_heroes || []) {
        const gTot = hrec.career_games || 0;
        const gRec = hrec.recent_games || 0;
        const wr = hrec.career_wr ?? 0.5;
        playerProf[prole][hrec.hero] = Math.min(1.0, (gRec * 0.14 + gTot * 0.04) * (0.6 + 0.8 * wr));
      }
    }
    const health = {};
    STANDARD_ROLES.forEach((r) => { health[r] = 0.0; });
    for (const h of heroPool) {
      if (usedSet.has(h) || currUnavail.has(h)) continue;
      const w = heroMetaW[h] ?? 0.05;
      const vr = heroViableRoles[h] || [];
      const flexDiv = vr.length === 1 ? 1.0 : 0.75;
      for (const r of vr) {
        if (!STANDARD_ROLES.includes(r)) continue;
        const prof = playerProf[r][h] || 0.0;
        health[r] += w * flexDiv * (1.0 + 1.2 * prof);
      }
    }
    STANDARD_ROLES.forEach((r) => { health[r] = roundN(health[r], 3); });
    return health;
  }

  function poolPotentialFromHealth(selfH, oppH) {
    let score = 0;
    for (const r of STANDARD_ROLES) {
      score += Math.pow(selfH[r] || 0, 0.65) - Math.pow(oppH[r] || 0, 0.65);
    }
    return roundN(score, 4);
  }

  // -------------------- KB Index & 17-Dim Ranker Features --------------------
  function buildKBIndex(kb) {
    const meta = kb.meta_top_heroes || {};
    const arch = kb.archetype_kb || {};
    const synPmi = {};
    const synWr = {};
    for (const sp of arch.synergy_pairs || []) {
      const k = pairKey(sp.heroes[0], sp.heroes[1]);
      synPmi[k] = Number(sp.pmi || 0) / 3.0;
      synWr[k] = Number(sp.smoothed_wr ?? 0.5) - 0.5;
    }
    const cntAdv = {};
    for (const cp of arch.counter_pairs || []) {
      const adv = Number(cp.smoothed_wr ?? 0.5) - 0.5;
      cntAdv[`${cp.hero}\u0000${cp.counters}`] = adv;
      const rev = `${cp.counters}\u0000${cp.hero}`;
      if (!(rev in cntAdv)) cntAdv[rev] = -adv;
    }
    const playerProf = {};
    for (const [team, plist] of Object.entries(kb.player_kb || {})) {
      for (const pinfo of plist || []) {
        const role = pinfo.role || "未知";
        const key = `${team}\u0000${role}`;
        if (!playerProf[key]) playerProf[key] = {};
        for (const hrec of pinfo.top_heroes || []) {
          const gTot = hrec.career_games || 0;
          const gRec = hrec.recent_games || 0;
          const gT = hrec.same_tourn_games || 0;
          const wr = hrec.career_wr ?? 0.5;
          playerProf[key][hrec.hero] = Math.min(1.5, (0.18 * gT + 0.1 * gRec + 0.03 * gTot) * (0.65 + 0.7 * wr));
        }
      }
    }
    const r1By = {};
    const r1Ag = {};
    const b1Hab = {};
    const r12Hab = {};
    const prefPairs = {};
    for (const [team, tinfo] of Object.entries(kb.team_coach_kb || {})) {
      const hab = tinfo.coach_bp_habits || {};
      const denom = Math.max(5.0, Number(hab.source_games || 10));
      r1By[team] = {};
      for (const x of hab.top_r1_bans_by_team || []) r1By[team][x.hero] = Math.min(1.0, x.count / denom);
      r1Ag[team] = {};
      for (const x of hab.top_r1_bans_against_team || []) r1Ag[team][x.hero] = Math.min(1.0, x.count / denom);
      b1Hab[team] = {};
      for (const x of hab.top_blue_first_picks || []) b1Hab[team][x.hero] = Math.min(1.0, x.count / Math.max(3.0, denom * 0.5));
      r12Hab[team] = {};
      for (const x of hab.top_red_12_picks || []) r12Hab[team][x.hero] = Math.min(1.0, x.count / Math.max(3.0, denom * 0.5));
      prefPairs[team] = {};
      for (const ap of tinfo.preferred_archetypes || []) {
        const k = pairKey(ap.heroes[0], ap.heroes[1]);
        prefPairs[team][k] = Math.min(1.0, ap.games / 8.0) * (0.5 + Number(ap.win_rate ?? 0.5));
      }
    }
    return { meta, synPmi, synWr, cntAdv, playerProf, r1By, r1Ag, b1Hab, r12Hab, prefPairs };
  }

  function extractCandidateFeatures(
    hero, side, action, phase, actingTeam, oppTeam,
    selfPicks, oppPicks, oppPrevUsed, selfOpen, oppOpen,
    selfRoleH, oppRoleH, heroViableRoles, kbIdx
  ) {
    const minfo = kbIdx.meta[hero];
    const bpRate = minfo ? Number(minfo.bp_rate) : 0.015;
    const r1Ban = minfo ? Number(minfo.r1_ban_rate || 0) : 0.0;
    const b1Pick = minfo ? Number(minfo.b1_pick_rate || 0) : 0.0;
    const swr = minfo ? Number(minfo.smoothed_wr ?? 0.5) - 0.5 : 0.0;
    const vRoles = heroViableRoles[hero] || [];
    const isFlex = vRoles.length > 1 ? 1.0 : 0.0;
    const isOppLocked = oppPrevUsed.has(hero) ? 1.0 : 0.0;

    const cR1By = (kbIdx.r1By[actingTeam] || {})[hero] || 0.0;
    const cR1Ag = (kbIdx.r1Ag[oppTeam] || {})[hero] || 0.0;
    const cOpenPick = side === "blue"
      ? ((kbIdx.b1Hab[actingTeam] || {})[hero] || 0.0)
      : ((kbIdx.r12Hab[actingTeam] || {})[hero] || 0.0);

    let selfProf = 0.0, oppProf = 0.0, oppRoleOpen = 0.0, selfScarcity = 0.0, oppScarcity = 0.0;
    for (const r of vRoles) {
      if (selfOpen.has(r)) {
        selfProf = Math.max(selfProf, (kbIdx.playerProf[`${actingTeam}\u0000${r}`] || {})[hero] || 0.0);
        selfScarcity = Math.max(selfScarcity, 1.0 / (1.0 + (selfRoleH[r] ?? 1.0)));
      }
      if (oppOpen.has(r)) {
        oppRoleOpen = 1.0;
        oppProf = Math.max(oppProf, (kbIdx.playerProf[`${oppTeam}\u0000${r}`] || {})[hero] || 0.0);
        oppScarcity = Math.max(oppScarcity, 1.0 / (1.0 + (oppRoleH[r] ?? 1.0)));
      }
    }

    let synSelf = 0.0;
    const tPp = kbIdx.prefPairs[actingTeam] || {};
    for (const sh of selfPicks) {
      const k = pairKey(hero, sh);
      synSelf += (kbIdx.synPmi[k] || 0) + 1.5 * (kbIdx.synWr[k] || 0) + 0.8 * (tPp[k] || 0);
    }
    let synOpp = 0.0;
    const oPp = kbIdx.prefPairs[oppTeam] || {};
    for (const oh of oppPicks) {
      const k = pairKey(hero, oh);
      synOpp += (kbIdx.synPmi[k] || 0) + 1.5 * (kbIdx.synWr[k] || 0) + 0.8 * (oPp[k] || 0);
    }
    let cntOpp = 0.0;
    for (const oh of oppPicks) {
      cntOpp += kbIdx.cntAdv[`${hero}\u0000${oh}`] || 0.0;
    }

    return [
      bpRate, r1Ban, b1Pick, swr, isOppLocked, isFlex,
      cR1By, cR1Ag, cOpenPick, selfProf, oppProf,
      synSelf, synOpp, cntOpp, oppRoleOpen, selfScarcity, oppScarcity,
    ];
  }

  // -------------------- Oracles (Model A & Oracle B) --------------------
  function extractKbDraftFeatures(blueHeroes, redHeroes, kb, heroViableRoles, blueTeam, redTeam) {
    const meta = kb.meta_top_heroes || {};
    const arch = kb.archetype_kb || {};
    const pairLookup = {};
    for (const sp of arch.synergy_pairs || []) {
      pairLookup[pairKey(sp.heroes[0], sp.heroes[1])] = [Number(sp.smoothed_wr ?? 0.5) - 0.5, Number(sp.pmi || 0)];
    }
    const counterLookup = {};
    for (const cp of arch.counter_pairs || []) {
      const adv = Number(cp.smoothed_wr ?? 0.5) - 0.5;
      counterLookup[`${cp.hero}\u0000${cp.counters}`] = adv;
      const rev = `${cp.counters}\u0000${cp.hero}`;
      if (!(rev in counterLookup)) counterLookup[rev] = -adv;
    }

    function teamMastery(team) {
      const out = {};
      if (!team) return out;
      for (const pinfo of (kb.player_kb || {})[team] || []) {
        const ptot = Math.max(15.0, Number(pinfo.career_10ban_games || 0));
        const pBase = Number(pinfo.career_10ban_wr ?? 0.5);
        for (const hrec of pinfo.top_heroes || []) {
          const h = hrec.hero;
          const c = hrec.career_games || 0;
          const wr = hrec.career_wr ?? pBase;
          const hSwr = smoothed(wr * c, c, 6.0, pBase);
          const share = c / ptot;
          const excess = hSwr - pBase;
          if (!(h in out) || share > out[h][0]) out[h] = [share, excess];
        }
      }
      return out;
    }

    function sideStats(heroes, mast) {
      if (!heroes.length) {
        return {
          wr_mean: 0.5, wr_min: 0.5, wr_max: 0.5, bp_mean: 0.0, t01_cnt: 0.0,
          syn_mean: 0.0, syn_max: 0.0, pmi_mean: 0.0, mastery_mean: 0.0, mastery_wr: 0.0, role_ok: 1.0,
        };
      }
      const wrs = heroes.map((h) => Number((meta[h] || {}).smoothed_wr ?? 0.5));
      const bps = heroes.map((h) => Number((meta[h] || {}).bp_rate ?? 0.04));
      const t01 = bps.filter((bp) => bp >= 0.2).length;
      const synWrs = [];
      const synPmis = [];
      for (let i = 0; i < heroes.length; i++) {
        for (let j = i + 1; j < heroes.length; j++) {
          const p = pairLookup[pairKey(heroes[i], heroes[j])] || [0.0, 0.0];
          synWrs.push(p[0]);
          synPmis.push(p[1]);
        }
      }
      if (!synWrs.length) { synWrs.push(0.0); synPmis.push(0.0); }
      const mCnts = heroes.map((h) => (mast[h] ? mast[h][0] : 0.0));
      const mWrs = heroes.map((h) => (mast[h] ? mast[h][1] : 0.0));
      const { matched } = maxRoleMatching(heroes, heroViableRoles);
      const roleOk = matched === heroes.length ? 1.0 : matched / Math.max(1, heroes.length);
      const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
      return {
        wr_mean: mean(wrs),
        wr_min: Math.min(...wrs),
        wr_max: Math.max(...wrs),
        bp_mean: mean(bps),
        t01_cnt: t01,
        syn_mean: mean(synWrs),
        syn_max: Math.max(...synWrs),
        pmi_mean: mean(synPmis),
        mastery_mean: mean(mCnts),
        mastery_wr: mean(mWrs),
        role_ok: roleOk,
      };
    }

    const bs = sideStats(blueHeroes, teamMastery(blueTeam));
    const rs = sideStats(redHeroes, teamMastery(redTeam));
    const cnts = [];
    for (const bh of blueHeroes) {
      for (const rh of redHeroes) {
        if (bh !== rh) cnts.push(counterLookup[`${bh}\u0000${rh}`] || 0.0);
      }
    }
    const cntMean = cnts.length ? cnts.reduce((s, x) => s + x, 0) / cnts.length : 0.0;
    const cntTopDiff = cnts.length ? Math.max(...cnts) + Math.min(...cnts) : 0.0;

    return {
      elo_diff: 0.0,
      wr_mean_diff: bs.wr_mean - rs.wr_mean,
      wr_min_diff: bs.wr_min - rs.wr_min,
      wr_max_diff: bs.wr_max - rs.wr_max,
      bp_mean_diff: bs.bp_mean - rs.bp_mean,
      t01_cnt_diff: (bs.t01_cnt - rs.t01_cnt) / 5.0,
      syn_mean_diff: bs.syn_mean - rs.syn_mean,
      syn_max_diff: bs.syn_max - rs.syn_max,
      pmi_mean_diff: (bs.pmi_mean - rs.pmi_mean) / 3.0,
      counter_mean: cntMean,
      counter_top_diff: cntTopDiff,
      mastery_mean_diff: bs.mastery_mean - rs.mastery_mean,
      mastery_wr_diff: bs.mastery_wr - rs.mastery_wr,
      role_ok_diff: bs.role_ok - rs.role_ok,
    };
  }

  function predictModelA(modelA, blueHeroes, redHeroes, feats) {
    let z = modelA.bias;
    for (const k of MODEL_A_DENSE_KEYS) {
      z += (modelA.w_dense[k] || 0) * ((feats[k] || 0) / (modelA.feat_std[k] || 1));
    }
    let heroSum = 0;
    for (const h of blueHeroes) heroSum += modelA.w_hero[h] || 0;
    for (const h of redHeroes) heroSum -= modelA.w_hero[h] || 0;
    const denom = Math.max(1.0, 0.5 * (blueHeroes.length + redHeroes.length));
    if (denom < 5.0) heroSum *= Math.min(1.0, denom / 5.0);
    z += heroSum;
    return sigmoid(z / (modelA.temperature || 1.0));
  }

  function evalTree(node, x) {
    let cur = node;
    while (Array.isArray(cur)) {
      cur = x[cur[0]] <= cur[1] ? cur[2] : cur[3];
    }
    return cur;
  }

  function predictOracleB(oracleB, feats) {
    const x = ORACLE_B_FEATURE_KEYS.map((k) => (k === "elo_diff" ? 0.0 : (feats[k] || 0.0)));
    let margin = oracleB.base_score;
    for (const tree of oracleB.trees) {
      margin += oracleB.learning_rate * evalTree(tree, x);
    }
    return sigmoid(oracleB.platt_a * margin + oracleB.platt_b);
  }

  // -------------------- Draft State & Ledger --------------------
  class DraftState {
    constructor(cfg) {
      this.series_id = cfg.series_id;
      this.game_no = cfg.game_no;
      this.blue_team = cfg.blue_team;
      this.red_team = cfg.red_team;
      this.blue_score_before = cfg.blue_score_before;
      this.red_score_before = cfg.red_score_before;
      this.blue_prev_used = new Set(cfg.blue_prev_used || []);
      this.red_prev_used = new Set(cfg.red_prev_used || []);
      this.is_peak_game = Boolean(cfg.is_peak_game);
      this.step_idx = cfg.step_idx ?? 1;
      this.blue_bans = [...(cfg.blue_bans || [])];
      this.red_bans = [...(cfg.red_bans || [])];
      this.blue_picks = [...(cfg.blue_picks || [])];
      this.red_picks = [...(cfg.red_picks || [])];
      this.history = (cfg.history || []).map((x) => Object.assign({}, x));
    }

    clone() {
      return new DraftState(this);
    }

    get isDone() {
      if (this.is_peak_game) return this.blue_picks.length === 5 && this.red_picks.length === 5;
      return this.step_idx > 20;
    }

    currentTurn() {
      if (this.is_peak_game) return { side: "both", action: "blind_pick", phase: "peak_blind", team: this.blue_team };
      const [side, action] = CANONICAL_20_ORDER[this.step_idx - 1];
      const phase = this.step_idx <= 4 ? "ban1" : this.step_idx <= 10 ? "pick1" : this.step_idx <= 16 ? "ban2" : "pick2";
      return { side, action, phase, team: side === "blue" ? this.blue_team : this.red_team };
    }

    currentGameUsed() {
      const s = new Set();
      for (const h of [...this.blue_bans, ...this.red_bans, ...this.blue_picks, ...this.red_picks]) {
        if (h !== EMPTY_BAN_TOKEN) s.add(h);
      }
      return s;
    }

    yuanliuPicked() {
      return this.blue_picks.some(isYuanliu) || this.red_picks.some(isYuanliu);
    }

    legalActions(heroPool, heroViableRoles, enforceRole = false) {
      if (this.isDone || this.is_peak_game) return [];
      const { side, action } = this.currentTurn();
      const taken = this.currentGameUsed();
      const ylPicked = this.yuanliuPicked();

      if (action === "ban") {
        return heroPool.filter((h) => !taken.has(h) && !(ylPicked && isYuanliu(h)));
      }
      const prevUsed = side === "blue" ? this.blue_prev_used : this.red_prev_used;
      const myPicks = side === "blue" ? this.blue_picks : this.red_picks;
      let legal = heroPool.filter((h) => !taken.has(h) && !prevUsed.has(h) && !(ylPicked && isYuanliu(h)));
      if (enforceRole && heroViableRoles) {
        const roleOk = legal.filter((h) => canAddHeroForRoles(myPicks, h, heroViableRoles));
        if (roleOk.length) return roleOk;
      }
      return legal;
    }

    applyAction(hero) {
      const { side, action, phase, team } = this.currentTurn();
      if (action === "ban") {
        (side === "blue" ? this.blue_bans : this.red_bans).push(hero);
      } else {
        (side === "blue" ? this.blue_picks : this.red_picks).push(hero);
      }
      this.history.push({ step_idx: this.step_idx, phase, side, team, action, hero });
      this.step_idx += 1;
    }

    buildLedger(kb, heroPool, heroViableRoles, heroMetaW, perspectiveSide) {
      let side = perspectiveSide;
      if (!side) side = this.isDone || this.is_peak_game ? "blue" : this.currentTurn().side;
      const isBlue = side === "blue";
      const selfTeam = isBlue ? this.blue_team : this.red_team;
      const oppTeam = isBlue ? this.red_team : this.blue_team;
      const selfScore = isBlue ? this.blue_score_before : this.red_score_before;
      const oppScore = isBlue ? this.red_score_before : this.blue_score_before;
      const selfPrev = isBlue ? this.blue_prev_used : this.red_prev_used;
      const oppPrev = isBlue ? this.red_prev_used : this.blue_prev_used;
      const selfPicks = isBlue ? this.blue_picks : this.red_picks;
      const oppPicks = isBlue ? this.red_picks : this.blue_picks;

      const taken = this.currentGameUsed();
      const selfOpen = Array.from(openRolesForLineup(selfPicks, heroViableRoles));
      const oppOpen = Array.from(openRolesForLineup(oppPicks, heroViableRoles));
      const selfRoleH = computeRoleHealthVector(selfTeam, selfPrev, taken, heroPool, kb, heroViableRoles, heroMetaW);
      const oppRoleH = computeRoleHealthVector(oppTeam, oppPrev, taken, heroPool, kb, heroViableRoles, heroMetaW);

      const oppLockedOnly = Array.from(oppPrev)
        .filter((h) => !selfPrev.has(h) && !taken.has(h))
        .sort((a, b) => (heroMetaW[b] || 0) - (heroMetaW[a] || 0));

      const intact = (tPicks, tPrev, tOpenSet) => {
        const res = [];
        const pSet = new Set(tPicks);
        for (const sp of (kb.archetype_kb || {}).synergy_pairs || []) {
          const [h1, h2] = sp.heroes;
          const ok1 = pSet.has(h1) || (!taken.has(h1) && !tPrev.has(h1) && (heroViableRoles[h1] || []).some((r) => tOpenSet.has(r)));
          const ok2 = pSet.has(h2) || (!taken.has(h2) && !tPrev.has(h2) && (heroViableRoles[h2] || []).some((r) => tOpenSet.has(r)));
          if (ok1 && ok2) res.push([h1, h2]);
          if (res.length >= 6) break;
        }
        return res;
      };

      return {
        acting_score: selfScore,
        opponent_score: oppScore,
        self_open_roles: selfOpen,
        opp_open_roles: oppOpen,
        self_role_health: selfRoleH,
        opp_role_health: oppRoleH,
        opp_locked_only_heroes: oppLockedOnly,
        self_intact_archetypes: intact(selfPicks, selfPrev, new Set(selfOpen)),
        opp_intact_archetypes: intact(oppPicks, oppPrev, new Set(oppOpen)),
        pool_potential: poolPotentialFromHealth(selfRoleH, oppRoleH),
      };
    }
  }

  // -------------------- Client-Side Static Engine --------------------
  class StaticKPLBPEngine {
    constructor() {
      this.boot = null;
      this.models = null;
      this.heroPool = [];
      this.yuanliuForms = new Set();
      this.staticDefaultRoles = {};
      this.sessions = {};
      this.kbCache = {};
      this.patchCache = {};
      this.qwenCache = {};
      this.revealCache = {};
      this._initPromise = null;
    }

    async ensureInit() {
      if (this.boot && this.models) return;
      if (!this._initPromise) {
        this._initPromise = Promise.all([
          fetch("./static_data/bootstrap.json").then((r) => r.json()),
          fetch("./static_data/models.json").then((r) => r.json()),
        ]).then(([boot, models]) => {
          this.boot = boot;
          this.models = models;
          this.heroPool = boot.hero_pool || [];
          this.yuanliuForms = new Set(this.heroPool.filter(isYuanliu));
          this.staticDefaultRoles = boot.static_hero_default_roles || {};
        });
      }
      await this._initPromise;
    }

    expandFamilyLocks(usedSet) {
      const out = new Set(usedSet);
      for (const h of out) {
        if (isYuanliu(h)) {
          for (const yf of this.yuanliuForms) out.add(yf);
          break;
        }
      }
      return out;
    }

    resolveTeamLogo(team) {
      const found = (this.boot.teams || []).find((t) => t.name === team);
      return found ? found.logo : null;
    }

    // ---------- Agents ----------
    planMacroContract(draft, kb, heroViableRoles, heroMetaW, side) {
      const ledger = draft.buildLedger(kb, this.heroPool, heroViableRoles, heroMetaW, side);
      if (draft.is_peak_game) {
        return { budget_mode: "Peak-Equilibrium", gamma: 0.0, pinch_roles: [], preserve_heroes: [] };
      }
      const sSelf = ledger.acting_score;
      const sOpp = ledger.opponent_score;
      let mode = "Balanced";
      if (draft.game_no >= 6 || sSelf >= 3 || sOpp >= 3) mode = "All-In";
      else if (sSelf >= sOpp + 1 && side === "red") mode = "Tax-Opponent";
      else if (sOpp >= sSelf + 2) mode = "All-In";

      const pinchRoles = [...STANDARD_ROLES]
        .sort((a, b) => (ledger.opp_role_health[a] ?? 99) - (ledger.opp_role_health[b] ?? 99))
        .slice(0, 2);

      let preserveHeroes = [];
      if (draft.game_no <= 3 && mode !== "All-In" && ledger.self_intact_archetypes.length >= 2) {
        preserveHeroes = [...ledger.self_intact_archetypes[1]];
      }
      const gamma = computeHorizonGamma(draft.game_no, sSelf, sOpp, mode, 0.08);
      return { budget_mode: mode, gamma, pinch_roles: pinchRoles, preserve_heroes: preserveHeroes };
    }

    rankMetaFreq(draft, kbIdx, heroViableRoles) {
      const { side, action, phase } = draft.currentTurn();
      const oppPrev = side === "blue" ? draft.red_prev_used : draft.blue_prev_used;
      const oppPicks = side === "blue" ? draft.red_picks : draft.blue_picks;
      const oppOpen = openRolesForLineup(oppPicks, heroViableRoles);
      const legal = draft.legalActions(this.heroPool, heroViableRoles, action === "pick");
      const scored = legal.map((h) => {
        const m = kbIdx.meta[h];
        let base = m ? Number(m.bp_rate) : 0.005;
        if (action === "ban") {
          if (oppPrev.has(h)) base -= 10.0;
          if (phase === "ban1" && m) base += 0.5 * Number(m.r1_ban_rate || 0);
          else if (phase === "ban2") {
            const vr = heroViableRoles[h] || [];
            if (!vr.some((r) => oppOpen.has(r))) base -= 2.0;
          }
        }
        return [h, base];
      });
      scored.sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : b[0].localeCompare(a[0])));
      return scored;
    }

    rankKBRanker(draft, kb, kbIdx, heroViableRoles, heroMetaW) {
      const { side, action, phase, team } = draft.currentTurn();
      const oppTeam = side === "blue" ? draft.red_team : draft.blue_team;
      const legal = draft.legalActions(this.heroPool, heroViableRoles, action === "pick");
      const ledger = draft.buildLedger(kb, this.heroPool, heroViableRoles, heroMetaW, side);
      const selfPicks = side === "blue" ? draft.blue_picks : draft.red_picks;
      const oppPicks = side === "blue" ? draft.red_picks : draft.blue_picks;
      const oppPrev = side === "blue" ? draft.red_prev_used : draft.blue_prev_used;
      const selfOpen = new Set(ledger.self_open_roles);
      const oppOpen = new Set(ledger.opp_open_roles);
      const w = this.models.b2_ranker_weights[phase] || [];

      const scored = legal.map((h) => {
        const feat = extractCandidateFeatures(
          h, side, action, phase, team, oppTeam,
          selfPicks, oppPicks, oppPrev, selfOpen, oppOpen,
          ledger.self_role_health, ledger.opp_role_health, heroViableRoles, kbIdx
        );
        let s = 0;
        for (let i = 0; i < w.length; i++) s += w[i] * feat[i];
        if (action === "ban" && oppPrev.has(h)) s -= 8.0;
        return [h, s];
      });
      scored.sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : b[0].localeCompare(a[0])));
      return scored;
    }

    actionDistPrior(draft, kb, kbIdx, heroViableRoles, heroMetaW, topK = 2) {
      const ranked = this.rankKBRanker(draft, kb, kbIdx, heroViableRoles, heroMetaW);
      const top = ranked.slice(0, topK);
      if (!top.length) return [];
      const mx = Math.max(...top.map((x) => x[1]));
      const exps = top.map((x) => Math.exp(x[1] - mx));
      const z = exps.reduce((a, b) => a + b, 0) || 1.0;
      return top.map(([h], i) => [h, exps[i] / z]);
    }

    leafValue(state, rootSide, kb, heroViableRoles, heroMetaW, gamma) {
      const feats = extractKbDraftFeatures(state.blue_picks, state.red_picks, kb, heroViableRoles, state.blue_team, state.red_team);
      const pBlue = predictModelA(this.models.model_a, state.blue_picks, state.red_picks, feats);
      const vGame = rootSide === "blue" ? pBlue : 1.0 - pBlue;
      if (gamma <= 0) return vGame;
      const ld = state.buildLedger(kb, this.heroPool, heroViableRoles, heroMetaW, rootSide);
      return vGame + gamma * (ld.pool_potential / 5.0);
    }

    expectimax(state, rootSide, depth, kb, kbIdx, heroViableRoles, heroMetaW, gamma) {
      if (state.isDone || depth <= 0) {
        return this.leafValue(state, rootSide, kb, heroViableRoles, heroMetaW, gamma);
      }
      const { side } = state.currentTurn();
      const dist = this.actionDistPrior(state, kb, kbIdx, heroViableRoles, heroMetaW, 2);
      if (!dist.length) return this.leafValue(state, rootSide, kb, heroViableRoles, heroMetaW, gamma);
      if (side === rootSide) {
        let best = -1e9;
        for (const [h] of dist) {
          const nxt = state.clone();
          nxt.applyAction(h);
          const v = this.expectimax(nxt, rootSide, depth - 1, kb, kbIdx, heroViableRoles, heroMetaW, gamma);
          if (v > best) best = v;
        }
        return best;
      } else {
        let expVal = 0;
        for (const [h, prob] of dist) {
          const nxt = state.clone();
          nxt.applyAction(h);
          expVal += prob * this.expectimax(nxt, rootSide, depth - 1, kb, kbIdx, heroViableRoles, heroMetaW, gamma);
        }
        return expVal;
      }
    }

    rankAgent(agentId, draft, kb, kbIdx, heroViableRoles, heroMetaW, macro) {
      if (agentId === "B1_MetaFreq") return this.rankMetaFreq(draft, kbIdx, heroViableRoles);
      if (agentId === "B2_KBRanker") return this.rankKBRanker(draft, kb, kbIdx, heroViableRoles, heroMetaW);

      const isLedger = agentId === "LedgerDraft_Lite";
      const topK = isLedger ? 6 : 5;
      const { side, action, phase } = draft.currentTurn();
      const priorRanked = this.rankKBRanker(draft, kb, kbIdx, heroViableRoles, heroMetaW);
      const topCands = priorRanked.slice(0, topK);
      if (!topCands.length) return [];
      const mx = Math.max(...topCands.map((x) => x[1]));
      const exps = topCands.map((x) => Math.exp(x[1] - mx));
      const z = exps.reduce((a, b) => a + b, 0) || 1.0;

      const gamma = isLedger ? Number((macro && macro.gamma) ?? 0.0) : 0.0;
      const pinchSet = new Set((macro && macro.pinch_roles) || []);
      const reserveSet = new Set((macro && macro.preserve_heroes) || []);

      const reranked = topCands.map(([h], idx) => {
        const nxt = draft.clone();
        nxt.applyAction(h);
        let qVal = this.expectimax(nxt, side, 1, kb, kbIdx, heroViableRoles, heroMetaW, gamma);
        qVal += 0.05 * Math.log(Math.max(1e-6, exps[idx] / z));
        if (isLedger && macro) {
          const vr = heroViableRoles[h] || [];
          if (action === "ban" && phase === "ban2" && vr.some((r) => pinchSet.has(r))) qVal += 0.015;
          if (action === "pick" && reserveSet.has(h)) qVal -= 0.02;
        }
        return [h, qVal];
      });
      reranked.sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : b[0].localeCompare(a[0])));
      const minTop = reranked[reranked.length - 1][1] - 1.0;
      const tail = priorRanked.slice(topK).map(([h], i) => [h, minTop - 0.001 * (i + 1)]);
      return reranked.concat(tail);
    }

    selectPeakLineup(agentId, draft, kb, kbIdx, heroViableRoles, side) {
      const greedyPeak = (sSide) => {
        const team = sSide === "blue" ? draft.blue_team : draft.red_team;
        const picked = [];
        const used = new Set();
        let hasYl = false;
        for (const role of STANDARD_ROLES) {
          let bestH = null, bestS = -1e9;
          for (const h of this.heroPool) {
            if (used.has(h) || (hasYl && isYuanliu(h))) continue;
            if (!(heroViableRoles[h] || []).includes(role)) continue;
            const m = kbIdx.meta[h] || {};
            const prof = (kbIdx.playerProf[`${team}\u0000${role}`] || {})[h] || 0;
            let s = 2.0 * Number(m.bp_rate ?? 0.02) + 1.5 * (Number(m.smoothed_wr ?? 0.5) - 0.5) + 0.6 * prof;
            for (const prev of picked) {
              const k = pairKey(h, prev);
              s += 0.5 * (kbIdx.synPmi[k] || 0) + 0.8 * (kbIdx.synWr[k] || 0);
            }
            if (s > bestS) { bestS = s; bestH = h; }
          }
          if (!bestH) bestH = this.heroPool.find((h) => !used.has(h) && !(hasYl && isYuanliu(h)));
          picked.push(bestH);
          used.add(bestH);
          if (isYuanliu(bestH)) hasYl = true;
        }
        return picked;
      };

      const lineup = greedyPeak(side);
      if (agentId !== "LedgerDraft_Lite") return lineup;

      const oppSide = side === "blue" ? "red" : "blue";
      const predOpp = greedyPeak(oppSide);
      const team = side === "blue" ? draft.blue_team : draft.red_team;
      const roleCands = {};
      for (const role of STANDARD_ROLES) {
        const sc = this.heroPool
          .filter((h) => (heroViableRoles[h] || []).includes(role))
          .map((h) => {
            const m = kbIdx.meta[h] || {};
            const prof = (kbIdx.playerProf[`${team}\u0000${role}`] || {})[h] || 0;
            return [2.0 * Number(m.bp_rate ?? 0.02) + 0.6 * prof, h];
          })
          .sort((a, b) => b[0] - a[0]);
        roleCands[role] = sc.slice(0, 5).map((x) => x[1]);
      }

      for (let it = 0; it < 2; it++) {
        for (let ri = 0; ri < STANDARD_ROLES.length; ri++) {
          const role = STANDARD_ROLES[ri];
          const others = lineup.filter((_, idx) => idx !== ri);
          const otherSet = new Set(others);
          const otherHasYl = others.some(isYuanliu);
          let bestH = lineup[ri], bestV = -1e9;
          for (const cand of roleCands[role]) {
            if (otherSet.has(cand) || (otherHasYl && isYuanliu(cand))) continue;
            const trial = [...lineup];
            trial[ri] = cand;
            const bH = side === "blue" ? trial : predOpp;
            const rH = side === "blue" ? predOpp : trial;
            const f = extractKbDraftFeatures(bH, rH, kb, heroViableRoles, draft.blue_team, draft.red_team);
            const pBlue = predictModelA(this.models.model_a, bH, rH, f);
            const v = side === "blue" ? pBlue : 1.0 - pBlue;
            if (v > bestV) { bestV = v; bestH = cand; }
          }
          lineup[ri] = bestH;
        }
      }
      return lineup;
    }

    // ---------- Session Management ----------
    async createSession(params) {
      await this.ensureInit();
      const mode = params.mode || "historical";
      const controlMode = params.control_mode || "human_blue";
      const blueAgent = params.blue_agent || "LedgerDraft_Lite";
      const redAgent = params.red_agent || "LedgerDraft_Lite";
      const advisorAgent = params.advisor_agent || "LedgerDraft_Lite";

      let kb, seriesId, tournId, tournName, stage, seriesDate, cutoffDate, bo, teamA, teamB;
      let scoreA = 0, scoreB = 0, startGameNo = 1, isPeak = false;
      let blueTeam, redTeam, usedA = new Set(), usedB = new Set(), qwenRefs = null;

      if (mode === "historical") {
        seriesId = String(params.series_id);
        const matchMeta = this.boot.matches.find((m) => m.series_id === seriesId);
        if (!matchMeta) throw new Error(`Unknown match ${seriesId}`);
        if (!this.kbCache[seriesId]) {
          this.kbCache[seriesId] = await fetch(`./static_data/kb/${encodeURIComponent(seriesId)}.json`).then((r) => r.json());
        }
        kb = this.kbCache[seriesId];
        if (matchMeta.has_v3_qwen_ref && !this.qwenCache[seriesId]) {
          try {
            const resp = await fetch(`./static_data/qwen_ref/${encodeURIComponent(seriesId)}.json`);
            if (resp.ok) this.qwenCache[seriesId] = await resp.json();
          } catch (_) {}
        }
        qwenRefs = this.qwenCache[seriesId] || null;

        startGameNo = Number(params.start_game_no || 1);
        const swap = Boolean(params.swap_sides);
        const gPre = (kb.games_pre_state || []).find((g) => g.game_no === startGameNo) || kb.games_pre_state[0];
        blueTeam = swap ? gPre.red_team : gPre.blue_team;
        redTeam = swap ? gPre.blue_team : gPre.red_team;
        teamA = matchMeta.team_a;
        teamB = matchMeta.team_b;
        if (gPre.blue_team === teamA) {
          scoreA = gPre.blue_score_before;
          scoreB = gPre.red_score_before;
          usedA = new Set(gPre.blue_prev_used_heroes || []);
          usedB = new Set(gPre.red_prev_used_heroes || []);
        } else {
          scoreA = gPre.red_score_before;
          scoreB = gPre.blue_score_before;
          usedA = new Set(gPre.red_prev_used_heroes || []);
          usedB = new Set(gPre.blue_prev_used_heroes || []);
        }
        bo = 7;
        isPeak = startGameNo === 7;
        tournId = matchMeta.tournament_id;
        tournName = matchMeta.tournament_name;
        stage = matchMeta.stage || "";
        seriesDate = matchMeta.date;
        cutoffDate = kb.causal_cutoff_date || seriesDate;
      } else {
        blueTeam = String(params.blue_team);
        redTeam = String(params.red_team);
        if (blueTeam === redTeam) throw new Error("蓝方与红方不能选择同一支战队");
        const patchId = params.patch_id || "2026_latest";
        if (!this.patchCache[patchId]) {
          this.patchCache[patchId] = await fetch(`./static_data/patches/${encodeURIComponent(patchId)}.json`).then((r) => r.json());
        }
        const pb = this.patchCache[patchId];
        kb = {
          series_id: `custom_${pb.causal_cutoff_date.replace(/-/g, "")}_${blueTeam}_vs_${redTeam}`,
          tournament_id: pb.tournament_id,
          tournament_name: pb.tournament_name,
          series_date: pb.causal_cutoff_date,
          causal_cutoff_date: pb.causal_cutoff_date,
          max_source_game_date: pb.max_source_game_date,
          prior_games_total: pb.prior_games_total,
          prior_recent_window_games: pb.prior_recent_window_games,
          meta_top_heroes: pb.meta_top_heroes,
          archetype_kb: pb.archetype_kb,
          causal_hero_roles: pb.causal_hero_roles,
          team_coach_kb: {
            [blueTeam]: pb.team_coach_kb[blueTeam] || { causal_elo: 1500, coach_bp_habits: {}, preferred_archetypes: [] },
            [redTeam]: pb.team_coach_kb[redTeam] || { causal_elo: 1500, coach_bp_habits: {}, preferred_archetypes: [] },
          },
          player_kb: {
            [blueTeam]: pb.player_kb[blueTeam] || [],
            [redTeam]: pb.player_kb[redTeam] || [],
          },
        };
        const fmt = params.format || "bo7";
        if (fmt === "peak_g7") { bo = 7; startGameNo = 7; scoreA = 3; scoreB = 3; isPeak = true; }
        else if (fmt === "bo5") { bo = 5; }
        else if (fmt === "bo1") { bo = 1; }
        else { bo = 7; }
        teamA = blueTeam;
        teamB = redTeam;
        seriesId = kb.series_id;
        tournId = pb.tournament_id;
        tournName = pb.tournament_name;
        stage = "模拟对战";
        seriesDate = pb.causal_cutoff_date;
        cutoffDate = pb.causal_cutoff_date;
      }

      const { viable, primary, metaW } = buildHeroRoleIndex(
        kb, this.models.train_hero_cards_heroes, this.heroPool, this.staticDefaultRoles
      );
      const kbIdx = buildKBIndex(kb);
      const sid = Math.random().toString(16).slice(2, 14);
      const sess = {
        session_id: sid, mode, series_id: seriesId, tournament_id: tournId,
        tournament_name: tournName, stage, series_date: seriesDate, cutoff_date: cutoffDate,
        bo, wins_needed: Math.floor(bo / 2) + 1, team_a: teamA, team_b: teamB,
        control_mode: controlMode, blue_agent: blueAgent, red_agent: redAgent, advisor_agent: advisorAgent,
        kb, kbIdx, heroViableRoles: viable, heroPrimaryRole: primary, heroMetaW: metaW,
        score_a: scoreA, score_b: scoreB, game_no: startGameNo,
        used_by_team: { [teamA]: usedA, [teamB]: usedB },
        draft: null, undo_stack: [], completed_games: [], pending_settlement: null,
        macro_blue: null, macro_red: null, qwen_refs: qwenRefs,
      };
      this._initGameDraft(sess, blueTeam, redTeam, isPeak);
      this.sessions[sid] = sess;
      return this.serializeSession(sess);
    }

    _initGameDraft(sess, blueTeam, redTeam, isPeak) {
      const bScore = blueTeam === sess.team_a ? sess.score_a : sess.score_b;
      const rScore = blueTeam === sess.team_a ? sess.score_b : sess.score_a;
      const bPrev = isPeak ? new Set() : this.expandFamilyLocks(sess.used_by_team[blueTeam] || new Set());
      const rPrev = isPeak ? new Set() : this.expandFamilyLocks(sess.used_by_team[redTeam] || new Set());
      sess.draft = new DraftState({
        series_id: sess.series_id, game_no: sess.game_no,
        blue_team: blueTeam, red_team: redTeam,
        blue_score_before: bScore, red_score_before: rScore,
        blue_prev_used: bPrev, red_prev_used: rPrev, is_peak_game: isPeak,
      });
      sess.undo_stack = [];
      sess.pending_settlement = null;
      sess.macro_blue = this.planMacroContract(sess.draft, sess.kb, sess.heroViableRoles, sess.heroMetaW, "blue");
      sess.macro_red = this.planMacroContract(sess.draft, sess.kb, sess.heroViableRoles, sess.heroMetaW, "red");
    }

    evaluateWinProbs(sess, draft) {
      const feats = extractKbDraftFeatures(
        draft.blue_picks, draft.red_picks, sess.kb, sess.heroViableRoles, draft.blue_team, draft.red_team
      );
      const pA = predictModelA(this.models.model_a, draft.blue_picks, draft.red_picks, feats);
      const pB = predictOracleB(this.models.oracle_b, feats);
      const tKb = sess.kb.team_coach_kb || {};
      const bElo = Number((tKb[draft.blue_team] || {}).causal_elo ?? 1500);
      const rElo = Number((tKb[draft.red_team] || {}).causal_elo ?? 1500);
      const pElo = 1 / (1 + Math.pow(10, (rElo - bElo) / 400));
      const logitDraft = Math.log(Math.max(1e-6, pA) / Math.max(1e-6, 1 - pA));
      const logitElo = Math.log(Math.max(1e-6, pElo) / Math.max(1e-6, 1 - pElo));
      const pFull = 1 / (1 + Math.exp(-(0.65 * logitElo + 0.85 * logitDraft)));
      return {
        model_a_draft_only: roundN(pA, 4),
        oracle_b_draft_only: roundN(pB, 4),
        full_with_elo: roundN(pFull, 4),
        blue_elo: roundN(bElo, 1),
        red_elo: roundN(rElo, 1),
        elo_diff: roundN(bElo - rElo, 1),
      };
    }

    prepareSettlement(sess) {
      const d = sess.draft;
      const blueSet = new Set(d.blue_picks);
      sess.pending_settlement = {
        game_no: d.game_no,
        is_peak_game: d.is_peak_game,
        blue_team: d.blue_team,
        red_team: d.red_team,
        blue_picks: [...d.blue_picks],
        red_picks: [...d.red_picks],
        blue_bans: [...d.blue_bans],
        red_bans: [...d.red_bans],
        win_probs: this.evaluateWinProbs(sess, d),
        mirror_heroes: d.is_peak_game ? d.red_picks.filter((h) => blueSet.has(h)).sort() : [],
      };
    }

    explainTags(hero, side, action, phase, actingTeam, oppTeam, draft, sess, selfOpen, oppOpen, macro) {
      const tags = [];
      const kbIdx = sess.kbIdx;
      const minfo = kbIdx.meta[hero];
      if (minfo && (minfo.tier === "T0" || minfo.tier === "T1")) tags.push(`版本${minfo.tier}`);
      const vRoles = sess.heroViableRoles[hero] || [];
      if (vRoles.length > 1) tags.push("多路摇摆");
      const oppPrev = side === "blue" ? draft.red_prev_used : draft.blue_prev_used;
      if (action === "pick" && oppPrev.has(hero)) tags.push("敌用我可用");

      const tTeam = action === "pick" ? actingTeam : oppTeam;
      const tOpen = action === "pick" ? selfOpen : oppOpen;
      let bestProf = 0, bestPlayer = null;
      for (const pinfo of (sess.kb.player_kb || {})[tTeam] || []) {
        if (!tOpen.has(pinfo.role) || !vRoles.includes(pinfo.role)) continue;
        const prof = (kbIdx.playerProf[`${tTeam}\u0000${pinfo.role}`] || {})[hero] || 0;
        if (prof > bestProf) { bestProf = prof; bestPlayer = pinfo.player; }
      }
      if (bestProf >= 0.45 && bestPlayer) tags.push(`${action === "pick" ? "己方" : "拆"}${bestPlayer}绝活`);

      const selfPicks = side === "blue" ? draft.blue_picks : draft.red_picks;
      const oppPicks = side === "blue" ? draft.red_picks : draft.blue_picks;
      if (action === "pick" && selfPicks.length) {
        let bestS = 0, mate = null;
        for (const sh of selfPicks) {
          const k = pairKey(hero, sh);
          const sv = (kbIdx.synPmi[k] || 0) + 1.5 * (kbIdx.synWr[k] || 0);
          if (sv > bestS) { bestS = sv; mate = sh; }
        }
        if (bestS >= 0.35 && mate) tags.push(`体系配${mate}`);
      } else if (action === "ban" && oppPicks.length) {
        let bestS = 0, mate = null;
        for (const oh of oppPicks) {
          const k = pairKey(hero, oh);
          const sv = (kbIdx.synPmi[k] || 0) + 1.5 * (kbIdx.synWr[k] || 0);
          if (sv > bestS) { bestS = sv; mate = oh; }
        }
        if (bestS >= 0.35 && mate) tags.push(`拆敌${mate}体系`);
      }

      if (action === "pick" && oppPicks.length) {
        let bestC = 0, opp = null;
        for (const oh of oppPicks) {
          const cv = kbIdx.cntAdv[`${hero}\u0000${oh}`] || 0;
          if (cv > bestC) { bestC = cv; opp = oh; }
        }
        if (bestC >= 0.04 && opp) tags.push(`克制${opp}`);
      }

      if (action === "ban" && phase === "ban2" && macro) {
        const pinch = new Set(macro.pinch_roles || []);
        const hit = vRoles.find((r) => pinch.has(r) && oppOpen.has(r));
        if (hit) tags.push(`逼池·${hit}`);
      }

      if (action === "ban" && phase === "ban1") {
        if (((kbIdx.r1By[actingTeam] || {})[hero] || 0) >= 0.25) tags.push("战队常禁");
        else if (((kbIdx.r1Ag[oppTeam] || {})[hero] || 0) >= 0.25) tags.push("对手被针对位");
      } else if (action === "pick" && phase === "pick1") {
        const hab = side === "blue" ? ((kbIdx.b1Hab[actingTeam] || {})[hero] || 0) : ((kbIdx.r12Hab[actingTeam] || {})[hero] || 0);
        if (hab >= 0.25) tags.push("教练偏好先手");
      }
      return tags.slice(0, 3);
    }

    assignSlots(picks, team, sess) {
      const { roleToHero } = maxRoleMatching(picks, sess.heroViableRoles);
      const heroToRole = {};
      for (const [r, h] of Object.entries(roleToHero)) heroToRole[h] = r;
      const rosterByRole = {};
      for (const p of (sess.kb.player_kb || {})[team] || []) {
        if (STANDARD_ROLES.includes(p.role)) rosterByRole[p.role] = p.player;
      }
      return picks.map((h, idx) => {
        const assigned = heroToRole[h] || sess.heroPrimaryRole[h] || "未知";
        return {
          slot_idx: idx, hero: h, icon: `./hero_icons/${h}.jpg`,
          assigned_role: assigned, primary_role: sess.heroPrimaryRole[h] || "未知",
          viable_roles: sess.heroViableRoles[h] || [], player: rosterByRole[assigned] || "",
        };
      });
    }

    serializeSession(sess) {
      const d = sess.draft;
      let curSide = null, curAction = null, curPhase = d.is_peak_game ? "peak_blind" : "done", curTeam = null;
      if (!d.isDone) {
        const t = d.currentTurn();
        curSide = t.side; curAction = t.action; curPhase = t.phase; curTeam = t.team;
      }

      let isHumanTurn = false;
      if (!d.isDone) {
        if (d.is_peak_game) isHumanTurn = sess.control_mode !== "ai_vs_ai";
        else if (sess.control_mode === "human_both") isHumanTurn = true;
        else if (sess.control_mode === "human_blue" && curSide === "blue") isHumanTurn = true;
        else if (sess.control_mode === "human_red" && curSide === "red") isHumanTurn = true;
      }

      const legalSet = new Set(d.isDone || d.is_peak_game ? [] : d.legalActions(this.heroPool, sess.heroViableRoles, curAction === "pick"));
      const ylPicked = !d.is_peak_game && d.yuanliuPicked();
      const taken = d.currentGameUsed();
      const actingPrev = curSide === "blue" ? d.blue_prev_used : curSide === "red" ? d.red_prev_used : new Set();
      const oppPrev = curSide === "blue" ? d.red_prev_used : curSide === "red" ? d.blue_prev_used : new Set();

      const heroesInfo = this.heroPool.map((h) => {
        const minfo = sess.kbIdx.meta[h] || {};
        const inGame = taken.has(h);
        const selfLocked = !d.is_peak_game && actingPrev.has(h);
        const oppLocked = !d.is_peak_game && oppPrev.has(h);
        let status = "available", selectable = true;
        if (d.is_peak_game) { selectable = !d.isDone; }
        else if (d.isDone) { status = inGame ? "used_in_game" : "available"; selectable = false; }
        else if (inGame) { status = "used_in_game"; selectable = false; }
        else if (ylPicked && isYuanliu(h)) { status = "yuanliu_locked"; selectable = false; }
        else if (curAction === "pick" && selfLocked) { status = "self_global_locked"; selectable = false; }
        else if (!legalSet.has(h)) { status = "role_conflict"; selectable = false; }
        else if (oppLocked && !selfLocked) { status = "opp_used_reusable"; selectable = true; }
        return {
          name: h, icon: `./hero_icons/${h}.jpg`,
          primary_role: sess.heroPrimaryRole[h] || "未知",
          viable_roles: sess.heroViableRoles[h] || [],
          is_flex: (sess.heroViableRoles[h] || []).length > 1,
          bp_rate: roundN(Number(minfo.bp_rate || 0), 3),
          smoothed_wr: roundN(Number(minfo.smoothed_wr ?? 0.5), 3),
          tier: minfo.tier || "Niche",
          status, selectable,
        };
      });
      heroesInfo.sort((a, b) => (b.bp_rate !== a.bp_rate ? b.bp_rate - a.bp_rate : a.name.localeCompare(b.name)));

      const lb = d.buildLedger(sess.kb, this.heroPool, sess.heroViableRoles, sess.heroMetaW, "blue");
      const lr = d.buildLedger(sess.kb, this.heroPool, sess.heroViableRoles, sess.heroMetaW, "red");
      const winProbs = this.evaluateWinProbs(sess, d);

      const rosters = {};
      for (const team of [d.blue_team, d.red_team]) {
        rosters[team] = ((sess.kb.player_kb || {})[team] || []).map((p) => ({
          role: p.role, player: p.player, career_games: p.career_10ban_games || 0,
          signature_heroes: (p.top_heroes || []).slice(0, 4).map((x) => x.hero),
        }));
      }

      const timeline = CANONICAL_20_ORDER.map(([sSide, sAct], idx0) => {
        const idx = idx0 + 1;
        const pTag = idx <= 4 ? "ban1" : idx <= 10 ? "pick1" : idx <= 16 ? "ban2" : "pick2";
        const done = d.history[idx0];
        return {
          step_idx: idx, side: sSide, action: sAct, phase: pTag,
          hero: done ? (done.hero === EMPTY_BAN_TOKEN ? "空Ban" : done.hero) : null,
          is_current: !d.is_peak_game && !d.isDone && d.step_idx === idx,
        };
      });

      const isSeriesDone = sess.score_a >= sess.wins_needed || sess.score_b >= sess.wins_needed;
      const seriesWinner = sess.score_a >= sess.wins_needed ? sess.team_a : sess.score_b >= sess.wins_needed ? sess.team_b : null;
      const blueScoreNow = d.blue_team === sess.team_a ? sess.score_a : sess.score_b;
      const redScoreNow = d.blue_team === sess.team_a ? sess.score_b : sess.score_a;

      return {
        session_id: sess.session_id, mode: sess.mode, series_id: sess.series_id,
        tournament_id: sess.tournament_id, tournament_name: sess.tournament_name,
        stage: sess.stage, series_date: sess.series_date,
        zero_leakage: {
          weights_trained_before: "2026-01-01",
          causal_cutoff_date: sess.cutoff_date,
          max_source_game_date: sess.kb.max_source_game_date,
          prior_games_total: sess.kb.prior_games_total || 0,
          prior_recent_window_games: sess.kb.prior_recent_window_games || 0,
          real_match_hidden: sess.mode === "historical",
        },
        series: {
          bo: sess.bo, wins_needed: sess.wins_needed, team_a: sess.team_a, team_b: sess.team_b,
          score_a: sess.score_a, score_b: sess.score_b, game_no: sess.game_no,
          is_series_done: isSeriesDone, series_winner: seriesWinner, completed_games: sess.completed_games,
        },
        controls: {
          control_mode: sess.control_mode, blue_agent: sess.blue_agent, red_agent: sess.red_agent,
          advisor_agent: sess.advisor_agent, is_human_turn: isHumanTurn, can_undo: sess.undo_stack.length > 0,
        },
        game: {
          game_no: d.game_no, is_peak_game: d.is_peak_game, is_done: d.isDone, step_idx: d.step_idx,
          current_side: curSide, current_action: curAction, current_phase: curPhase,
          current_phase_label: PHASE_LABELS[curPhase] || "BP 已完成", acting_team: curTeam,
          blue_team: d.blue_team, red_team: d.red_team,
          blue_logo: this.resolveTeamLogo(d.blue_team), red_logo: this.resolveTeamLogo(d.red_team),
          blue_score: blueScoreNow, red_score: redScoreNow,
          blue_bans: d.blue_bans.map((h) => (h === EMPTY_BAN_TOKEN ? "空Ban" : h)),
          red_bans: d.red_bans.map((h) => (h === EMPTY_BAN_TOKEN ? "空Ban" : h)),
          blue_picks: this.assignSlots(d.blue_picks, d.blue_team, sess),
          red_picks: this.assignSlots(d.red_picks, d.red_team, sess),
          blue_prev_used: d.is_peak_game ? [] : Array.from(sess.used_by_team[d.blue_team] || []).sort(),
          red_prev_used: d.is_peak_game ? [] : Array.from(sess.used_by_team[d.red_team] || []).sort(),
          blue_open_roles: lb.self_open_roles, red_open_roles: lr.self_open_roles,
          timeline, rosters,
        },
        win_probs: winProbs,
        ledger: {
          blue_role_health: lb.self_role_health, red_role_health: lr.self_role_health,
          blue_pool_potential: roundN(lb.pool_potential, 3),
          blue_intact_archetypes: lb.self_intact_archetypes, red_intact_archetypes: lr.self_intact_archetypes,
          blue_opp_locked_only: lb.opp_locked_only_heroes.slice(0, 12),
          red_opp_locked_only: lr.opp_locked_only_heroes.slice(0, 12),
          macro_blue: sess.macro_blue, macro_red: sess.macro_red,
          gamma_blue: computeHorizonGamma(d.game_no, blueScoreNow, redScoreNow, (sess.macro_blue || {}).budget_mode || "Balanced", 0.08),
          gamma_red: computeHorizonGamma(d.game_no, redScoreNow, blueScoreNow, (sess.macro_red || {}).budget_mode || "Balanced", 0.08),
        },
        pending_settlement: sess.pending_settlement,
        heroes: heroesInfo,
        can_reveal_real: sess.mode === "historical",
      };
    }

    // ---------- API Router ----------
    async handleGet(url) {
      await this.ensureInit();
      const [path, qsStr] = url.split("?");
      const qs = new URLSearchParams(qsStr || "");
      if (path === "/api/bootstrap") return this.boot;

      const parts = path.split("/").filter(Boolean);
      if (parts[0] === "api" && parts[1] === "session") {
        const sess = this.sessions[parts[2]];
        if (!sess) throw new Error("Session not found");
        if (parts.length === 3) return this.serializeSession(sess);
        if (parts[3] === "recommend") {
          return this.getRecommendations(sess, qs.get("agent") || null, Number(qs.get("top_k") || 6));
        }
        if (parts[3] === "reveal") {
          return await this.revealRealGame(sess, qs.get("game_no") ? Number(qs.get("game_no")) : null);
        }
      }
      throw new Error(`Unknown static GET route: ${url}`);
    }

    async handlePost(url, body = {}) {
      await this.ensureInit();
      if (url === "/api/session/create") return await this.createSession(body);
      const parts = url.split("/").filter(Boolean);
      if (parts[0] === "api" && parts[1] === "session" && parts.length === 4) {
        const sess = this.sessions[parts[2]];
        if (!sess) throw new Error("Session not found");
        const act = parts[3];
        if (act === "action") return this.applyAction(sess, String(body.hero || ""));
        if (act === "ai_step") return this.applyAIStep(sess, body.agent || null);
        if (act === "peak_submit") return this.submitPeak(sess, body.blue_lineup || null, body.red_lineup || null);
        if (act === "undo") return this.undoStep(sess);
        if (act === "controls") {
          if (body.control_mode) sess.control_mode = body.control_mode;
          if (body.blue_agent) sess.blue_agent = body.blue_agent;
          if (body.red_agent) sess.red_agent = body.red_agent;
          if (body.advisor_agent) sess.advisor_agent = body.advisor_agent;
          return this.serializeSession(sess);
        }
        if (act === "settle") return this.settleGame(sess, body.winner_side || "simulate", body.next_blue_team || null);
      }
      throw new Error(`Unknown static POST route: ${url}`);
    }

    applyAction(sess, hero) {
      const d = sess.draft;
      if (!d || d.isDone) throw new Error("本局 BP 已结束");
      const { action } = d.currentTurn();
      if (hero === EMPTY_BAN_TOKEN) {
        if (action !== "ban") throw new Error("仅禁用阶段允许空 Ban");
      } else {
        if (isYuanliu(hero) && d.yuanliuPicked()) throw new Error("本局已选出元流之子，不能再出现第二个元流之子");
        const legal = new Set(d.legalActions(this.heroPool, sess.heroViableRoles, action === "pick"));
        if (!legal.has(hero)) throw new Error(`英雄 [${hero}] 在当前 BP 规则或分路约束下不合法`);
      }
      sess.undo_stack.push(d.clone());
      d.applyAction(hero);
      if (d.isDone) this.prepareSettlement(sess);
      return this.serializeSession(sess);
    }

    applyAIStep(sess, agentId) {
      const d = sess.draft;
      if (!d || d.isDone) return this.serializeSession(sess);
      if (d.is_peak_game) return this.submitPeak(sess, null, null);
      const { side } = d.currentTurn();
      const chosenId = agentId || (side === "blue" ? sess.blue_agent : sess.red_agent);
      const macro = side === "blue" ? sess.macro_blue : sess.macro_red;
      const ranked = this.rankAgent(chosenId, d, sess.kb, sess.kbIdx, sess.heroViableRoles, sess.heroMetaW, macro);
      const hero = ranked[0][0];
      sess.undo_stack.push(d.clone());
      d.applyAction(hero);
      if (d.isDone) this.prepareSettlement(sess);
      const out = this.serializeSession(sess);
      out.last_ai_move = { side, hero, agent: chosenId };
      return out;
    }

    submitPeak(sess, blueLineup, redLineup) {
      const d = sess.draft;
      if (!d || !d.is_peak_game) throw new Error("当前不是第7局巅峰对决");
      if (d.isDone) return this.serializeSession(sess);
      let b5, r5;
      if (!blueLineup) b5 = this.selectPeakLineup(sess.blue_agent, d, sess.kb, sess.kbIdx, sess.heroViableRoles, "blue");
      else {
        if (blueLineup.length !== 5 || new Set(blueLineup).size !== 5) throw new Error("蓝方巅峰阵容必须选择 5 名互不相同的英雄");
        if (blueLineup.filter(isYuanliu).length > 1) throw new Error("蓝方巅峰阵容中不能出现两个元流之子");
        b5 = [...blueLineup];
      }
      if (!redLineup) r5 = this.selectPeakLineup(sess.red_agent, d, sess.kb, sess.kbIdx, sess.heroViableRoles, "red");
      else {
        if (redLineup.length !== 5 || new Set(redLineup).size !== 5) throw new Error("红方巅峰阵容必须选择 5 名互不相同的英雄");
        if (redLineup.filter(isYuanliu).length > 1) throw new Error("红方巅峰阵容中不能出现两个元流之子");
        r5 = [...redLineup];
      }
      sess.undo_stack.push(d.clone());
      d.blue_picks = b5;
      d.red_picks = r5;
      this.prepareSettlement(sess);
      return this.serializeSession(sess);
    }

    undoStep(sess) {
      if (!sess.undo_stack.length) throw new Error("当前没有可撤回的步骤");
      sess.draft = sess.undo_stack.pop();
      sess.pending_settlement = null;
      return this.serializeSession(sess);
    }

    settleGame(sess, winnerSide, nextBlueTeam) {
      const d = sess.draft;
      if (!d || !d.isDone) throw new Error("请先完成本局 BP 再进行赛果结算");
      const evals = this.evaluateWinProbs(sess, d);
      const pBlue = evals.oracle_b_draft_only;
      let winSide = winnerSide;
      if (winSide === "simulate") winSide = Math.random() < pBlue ? "blue" : "red";
      const winnerTeam = winSide === "blue" ? d.blue_team : d.red_team;
      const loserTeam = winSide === "blue" ? d.red_team : d.blue_team;
      if (winnerTeam === sess.team_a) sess.score_a += 1;
      else sess.score_b += 1;

      if (!d.is_peak_game) {
        if (!sess.used_by_team[d.blue_team]) sess.used_by_team[d.blue_team] = new Set();
        if (!sess.used_by_team[d.red_team]) sess.used_by_team[d.red_team] = new Set();
        d.blue_picks.forEach((h) => sess.used_by_team[d.blue_team].add(h));
        d.red_picks.forEach((h) => sess.used_by_team[d.red_team].add(h));
      }
      sess.completed_games.push({
        game_no: d.game_no, is_peak_game: d.is_peak_game,
        blue_team: d.blue_team, red_team: d.red_team,
        blue_bans: [...d.blue_bans], red_bans: [...d.red_bans],
        blue_picks: [...d.blue_picks], red_picks: [...d.red_picks],
        winner_side: winSide, winner_team: winnerTeam,
        oracle_b_blue_prob: pBlue, model_a_blue_prob: evals.model_a_draft_only,
      });
      sess.pending_settlement = null;

      const done = sess.score_a >= sess.wins_needed || sess.score_b >= sess.wins_needed;
      if (!done) {
        sess.game_no += 1;
        const isNextPeak = sess.bo === 7 && sess.game_no === 7;
        const nb = nextBlueTeam && (nextBlueTeam === sess.team_a || nextBlueTeam === sess.team_b) ? nextBlueTeam : loserTeam;
        const nr = nb === sess.team_a ? sess.team_b : sess.team_a;
        this._initGameDraft(sess, nb, nr, isNextPeak);
      }
      return this.serializeSession(sess);
    }

    getRecommendations(sess, agentId, topK = 6) {
      const d = sess.draft;
      if (!d || d.isDone) return { done: true, recommendations: [] };
      const chosenId = agentId || sess.advisor_agent;
      if (d.is_peak_game) {
        const b5 = this.selectPeakLineup(chosenId, d, sess.kb, sess.kbIdx, sess.heroViableRoles, "blue");
        const r5 = this.selectPeakLineup(chosenId, d, sess.kb, sess.kbIdx, sess.heroViableRoles, "red");
        return {
          done: false, is_peak_game: true, agent_id: chosenId,
          recommended_blue_peak: STANDARD_ROLES.map((r, i) => ({ role: r, hero: b5[i] })),
          recommended_red_peak: STANDARD_ROLES.map((r, i) => ({ role: r, hero: r5[i] })),
        };
      }
      const { side, action, phase, team } = d.currentTurn();
      const oppTeam = side === "blue" ? d.red_team : d.blue_team;
      const macro = side === "blue" ? sess.macro_blue : sess.macro_red;
      const ranked = this.rankAgent(chosenId, d, sess.kb, sess.kbIdx, sess.heroViableRoles, sess.heroMetaW, macro);
      const top = ranked.slice(0, topK);
      const temp = chosenId === "B4_MyopicMCTS" || chosenId === "LedgerDraft_Lite" ? 0.08 : chosenId === "B1_MetaFreq" ? 0.18 : 1.0;
      const mx = top.length ? Math.max(...top.map((x) => x[1])) : 0;
      const exps = top.map((x) => Math.exp(Math.max(-30, Math.min(30, (x[1] - mx) / temp))));
      const z = exps.reduce((a, b) => a + b, 0) || 1.0;

      const selfPicks = side === "blue" ? d.blue_picks : d.red_picks;
      const oppPicks = side === "blue" ? d.red_picks : d.blue_picks;
      const selfOpen = openRolesForLineup(selfPicks, sess.heroViableRoles);
      const oppOpen = openRolesForLineup(oppPicks, sess.heroViableRoles);

      const recs = top.map(([h, sc], idx) => {
        const minfo = sess.kbIdx.meta[h] || {};
        return {
          rank: idx + 1, hero: h, score: roundN(sc, 4), prob: roundN(exps[idx] / z, 4),
          primary_role: sess.heroPrimaryRole[h] || "未知",
          viable_roles: sess.heroViableRoles[h] || [],
          bp_rate: roundN(Number(minfo.bp_rate || 0), 3),
          tier: minfo.tier || "Niche",
          tags: this.explainTags(h, side, action, phase, team, oppTeam, d, sess, selfOpen, oppOpen, macro),
        };
      });

      // V3/V4 Qwen3.8 ref ONLY if historical step 1 (before divergence) or exact match
      let qwenRef = null;
      if (sess.mode === "historical" && sess.qwen_refs && d.step_idx === 1) {
        qwenRef = sess.qwen_refs[`${d.game_no}_${d.step_idx}`] || null;
      }
      return {
        done: false, is_peak_game: false, agent_id: chosenId, side, action, phase,
        step_idx: d.step_idx, acting_team: team, recommendations: recs, v3_qwen_lora_ref: qwenRef,
      };
    }

    async revealRealGame(sess, gameNo) {
      if (sess.mode !== "historical") throw new Error("虚拟模拟对战没有历史真实赛果");
      const sid = sess.series_id;
      if (!this.revealCache[sid]) {
        // Strictly lazy-fetched ONLY upon explicit user reveal click!
        this.revealCache[sid] = await fetch(`./static_data/reveal/${encodeURIComponent(sid)}.json`).then((r) => r.json());
      }
      const realS = this.revealCache[sid];
      const gno = gameNo || (sess.draft ? sess.draft.game_no : 1);
      const realG = (realS.games || []).find((g) => g.game_no === gno);
      if (!realG) throw new Error(`真实比赛中未进行到第 ${gno} 局`);

      let simG = null;
      if (sess.draft && sess.draft.game_no === gno) {
        simG = {
          blue_team: sess.draft.blue_team, red_team: sess.draft.red_team,
          blue_picks: [...sess.draft.blue_picks], red_picks: [...sess.draft.red_picks],
          history: [...sess.draft.history],
        };
      } else {
        simG = sess.completed_games.find((c) => c.game_no === gno) || null;
      }

      const realBluePicks = (realG.blue_lineup || []).map((e) => e.hero);
      const realRedPicks = (realG.red_lineup || []).map((e) => e.hero);
      const realBlueBans = (realG.bp_steps || []).filter((st) => st.side === "blue" && st.action === "ban" && !st.is_empty_ban).map((st) => st.hero);
      const realRedBans = (realG.bp_steps || []).filter((st) => st.side === "red" && st.action === "ban" && !st.is_empty_ban).map((st) => st.hero);

      let overlap = null;
      if (simG) {
        const sameSides = simG.blue_team === realG.blue_team;
        const sb = new Set(simG.blue_picks);
        const sr = new Set(simG.red_picks);
        const rb = new Set(sameSides ? realBluePicks : realRedPicks);
        const rr = new Set(sameSides ? realRedPicks : realBluePicks);
        const bHit = Array.from(sb).filter((h) => rb.has(h)).sort();
        const rHit = Array.from(sr).filter((h) => rr.has(h)).sort();
        let exactSteps = 0;
        if (simG.history && sameSides) {
          const n = Math.min(simG.history.length, (realG.bp_steps || []).length);
          for (let i = 0; i < n; i++) {
            if (simG.history[i].hero === realG.bp_steps[i].hero) exactSteps += 1;
          }
        }
        overlap = {
          same_sides: sameSides, blue_pick_overlap: bHit, red_pick_overlap: rHit,
          total_pick_overlap: bHit.length + rHit.length, exact_step_matches: exactSteps,
        };
      }

      return {
        series_id: sid,
        series_final_score: `${realS.team_a} ${realS.a_wins} : ${realS.b_wins} ${realS.team_b}`,
        series_winner: realS.winner,
        game_no: gno,
        blue_team: realG.blue_team, red_team: realG.red_team,
        winner_side: realG.winner_side, winner_team: realG.winner_team,
        duration_sec: realG.duration_sec, blue_kills: realG.blue_kills, red_kills: realG.red_kills,
        blue_bans: realBlueBans, red_bans: realRedBans,
        blue_lineup: realG.blue_lineup || [], red_lineup: realG.red_lineup || [],
        bp_steps: (realG.bp_steps || []).map((st) => ({
          step_idx: st.step_idx, phase: st.phase, side: st.side, action: st.action,
          hero: st.is_empty_ban ? "空Ban" : st.hero, role: st.role, player: st.player,
        })),
        comparison: overlap,
      };
    }
  }

  window.KPL_STATIC_ENGINE = new StaticKPLBPEngine();
})();
