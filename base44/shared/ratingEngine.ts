// HoopMetrics rating engine — pure functions, no dependencies.
// Runs unchanged in Node 18+ and in Deno (Base44 backend functions).
//
// Input: an array of completed Division I vs Division I games:
//   { espnId, date (ISO), neutral, homeId, awayId, homeScore, awayScore, minutes,
//     homeBox: { fga, orb, to, fta, ... }, awayBox: { ... } }
//
// Output of computeRatings(): { meta, teams: [TeamRating], gameLog }
//   TeamRating: { teamId, games, wins, losses, adjO, adjD, adjEM, adjT, rawO, rawD, rawT,
//                 sos, sosO, sosD, recentEM, form, luck, expectedWinPct, rank, rankO, rankD, rankT, rankSOS }

export const DEFAULTS = {
  ftaFactor: 0.475,          // possessions = FGA - ORB + TO + 0.475*FTA
  pythagExp: 11.5,           // exponent for per-game expected win% (luck)
  maxIter: 500,
  tolerance: 1e-6,
  recencyHalfLifeDays: null, // e.g. 60 to weight recent games more; null = equal weights
  recentGames: 5,            // window for Recent Form
  priorGames: 0,             // pseudo-games of the prior rating to blend in (early-season stability)
  priorRatings: null,        // { [teamId]: { adjO, adjD, adjT } } e.g. last season's final ratings, regressed
  fixedHca: 1.014,           // home-court efficiency factor (≈3 pts). null = estimate from residuals (biased upward early season; backtest prefers fixed)
  hcaBounds: [1.0, 1.03],    // keep the estimate realistic (1.014 ≈ 3 points)
  defaultHca: 1.014,
  shrinkGames: 2,            // pseudo-games at league average blended into every team (stops early-season overreaction)
  blowoutCap: 30,            // cap a single game's efficiency margin (points per 100 possessions) at ±30 around expectation; null = off
};

// Limit how far one game can move a rating: keep a game's efficiency within ±cap of the team's current rating.
const capEff = (x, center, cap) => (cap == null ? x : Math.min(center + cap, Math.max(center - cap, x)));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const wmean = (xs, ws) => {
  let s = 0, w = 0;
  for (let i = 0; i < xs.length; i++) { s += xs[i] * ws[i]; w += ws[i]; }
  return w ? s / w : NaN;
};

export function possessions(box, ftaFactor = DEFAULTS.ftaFactor) {
  return box.fga - box.orb + box.to + ftaFactor * box.fta;
}

/** Normal CDF (Abramowitz–Stegun 7.1.26). */
export function normCdf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Turn games into per-team "game rows" (one per team per game). */
export function buildRows(games, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const rows = [];
  for (const g of games) {
    const pH = possessions(g.homeBox, o.ftaFactor);
    const pA = possessions(g.awayBox, o.ftaFactor);
    const poss = (pH + pA) / 2;
    if (!(poss > 30)) continue; // guard against bad box scores
    const tempo = (poss * 40) / (g.minutes || 40);
    const oeH = (100 * g.homeScore) / poss;
    const oeA = (100 * g.awayScore) / poss;
    const base = { gameId: g.espnId, date: g.date, neutral: !!g.neutral, poss, tempo };
    rows.push({ ...base, team: g.homeId, opp: g.awayId, loc: g.neutral ? 0 : 1, pf: g.homeScore, pa: g.awayScore, oe: oeH, de: oeA });
    rows.push({ ...base, team: g.awayId, opp: g.homeId, loc: g.neutral ? 0 : -1, pf: g.awayScore, pa: g.homeScore, oe: oeA, de: oeH });
  }
  return rows;
}

/** Home-court efficiency factor h: home offense ×h, away offense ÷h (estimated from non-neutral games). */
export function estimateHca(rows) {
  const home = rows.filter((r) => r.loc === 1).map((r) => r.oe);
  const away = rows.filter((r) => r.loc === -1).map((r) => r.oe);
  if (home.length < 50) return 1.014;
  return Math.sqrt(mean(home) / mean(away));
}

export function computeRatings(games, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const rows = buildRows(games, o);
  if (!rows.length) return { meta: { games: 0 }, teams: [], gameLog: [] };

  let hca = o.fixedHca ?? o.defaultHca;
  const locF = (loc) => (loc === 1 ? hca : loc === -1 ? 1 / hca : 1);
  const avgO = mean(rows.map((r) => r.oe));
  const avgT = mean(rows.map((r) => r.tempo));

  const lastDate = Math.max(...rows.map((r) => Date.parse(r.date)));
  const weight = (r) => (o.recencyHalfLifeDays ? Math.pow(0.5, (lastDate - Date.parse(r.date)) / 86400000 / o.recencyHalfLifeDays) : 1);

  const byTeam = new Map();
  for (const r of rows) {
    r.w = weight(r);
    if (!byTeam.has(r.team)) byTeam.set(r.team, []);
    byTeam.get(r.team).push(r);
  }
  const ids = [...byTeam.keys()];

  // Start from raw (location-neutralised) averages.
  const R = new Map();
  for (const id of ids) {
    const rs = byTeam.get(id);
    R.set(id, {
      adjO: mean(rs.map((r) => r.oe / locF(r.loc))),
      adjD: mean(rs.map((r) => r.de * locF(r.loc))),
      adjT: mean(rs.map((r) => r.tempo)),
    });
  }

  const prior = o.priorRatings || {};
  let iter = 0, delta = Infinity;
  while (iter < o.maxIter && delta > o.tolerance) {
    delta = 0;
    const next = new Map();
    for (const id of ids) {
      const rs = byTeam.get(id);
      const ws = rs.map((r) => r.w);
      // Opponent-adjusted game efficiencies (multiplicative, KenPom-style).
      const me = R.get(id);
      const oAdj = rs.map((r) => capEff((r.oe / locF(r.loc)) * (avgO / R.get(r.opp).adjD), me.adjO, o.blowoutCap));
      const dAdj = rs.map((r) => capEff((r.de * locF(r.loc)) * (avgO / R.get(r.opp).adjO), me.adjD, o.blowoutCap));
      const tAdj = rs.map((r) => r.tempo * (avgT / R.get(r.opp).adjT));
      let adjO = wmean(oAdj, ws), adjD = wmean(dAdj, ws), adjT = wmean(tAdj, ws);
      if (o.shrinkGames > 0) {
        const wSum = ws.reduce((s, x) => s + x, 0), k = o.shrinkGames;
        adjO = (adjO * wSum + avgO * k) / (wSum + k);
        adjD = (adjD * wSum + avgO * k) / (wSum + k);
        adjT = (adjT * wSum + avgT * k) / (wSum + k);
      }
      const p = prior[id];
      if (p && o.priorGames > 0) {
        const wSum = ws.reduce((s, x) => s + x, 0);
        const k = o.priorGames;
        adjO = (adjO * wSum + p.adjO * k) / (wSum + k);
        adjD = (adjD * wSum + p.adjD * k) / (wSum + k);
        adjT = (adjT * wSum + p.adjT * k) / (wSum + k);
      }
      next.set(id, { adjO, adjD, adjT });
    }
    // Re-centre so the league average stays at avgO / avgT (keeps the scale stable).
    const mO = mean([...next.values()].map((v) => v.adjO));
    const mD = mean([...next.values()].map((v) => v.adjD));
    const mT = mean([...next.values()].map((v) => v.adjT));
    for (const [id, v] of next) {
      v.adjO *= avgO / mO; v.adjD *= avgO / mD; v.adjT *= avgT / mT;
      const prev = R.get(id);
      delta = Math.max(delta, Math.abs(v.adjO - prev.adjO), Math.abs(v.adjD - prev.adjD), Math.abs(v.adjT - prev.adjT));
    }
    for (const [id, v] of next) R.set(id, v);
    // Re-estimate home-court advantage from opponent-adjusted residuals (not raw averages).
    if (o.fixedHca == null) {
      const ratio = (loc) => {
        const xs = rows.filter((r) => r.loc === loc).map((r) => r.oe / ((R.get(r.team).adjO * R.get(r.opp).adjD) / avgO));
        return xs.length ? mean(xs) : 1;
      };
      if (rows.filter((r) => r.loc === 1).length >= 50) {
        const est = Math.sqrt(ratio(1) / ratio(-1));
        const newHca = Math.min(o.hcaBounds[1], Math.max(o.hcaBounds[0], est));
        delta = Math.max(delta, Math.abs(newHca - hca) * 100);
        hca = newHca;
      }
    }
    iter++;
  }

  const teams = ids.map((id) => {
    const rs = byTeam.get(id).slice().sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    const r = R.get(id);
    const adjEM = r.adjO - r.adjD;
    const wins = rs.filter((x) => x.pf > x.pa).length;
    const oppEM = rs.map((x) => R.get(x.opp).adjO - R.get(x.opp).adjD);
    const gameEM = rs.map((x) => (x.oe / locF(x.loc)) * (avgO / R.get(x.opp).adjD) - (x.de * locF(x.loc)) * (avgO / R.get(x.opp).adjO));
    const last = gameEM.slice(-o.recentGames);
    const recentEM = mean(last);
    const expW = mean(rs.map((x) => Math.pow(x.oe, o.pythagExp) / (Math.pow(x.oe, o.pythagExp) + Math.pow(x.de, o.pythagExp))));
    return {
      teamId: id,
      games: rs.length, wins, losses: rs.length - wins,
      adjO: r.adjO, adjD: r.adjD, adjEM, adjT: r.adjT,
      rawO: mean(rs.map((x) => x.oe)), rawD: mean(rs.map((x) => x.de)), rawT: mean(rs.map((x) => x.tempo)),
      sos: mean(oppEM),
      sosO: mean(rs.map((x) => R.get(x.opp).adjO)),
      sosD: mean(rs.map((x) => R.get(x.opp).adjD)),
      recentEM,
      form: recentEM - mean(gameEM), // + = playing better in the last N games than in the season as a whole
      expectedWinPct: expW,
      luck: wins / rs.length - expW, // + = won more than game-by-game efficiency suggests
    };
  });

  const rankBy = (key, desc = true) => {
    const s = teams.slice().sort((a, b) => (desc ? b[key] - a[key] : a[key] - b[key]));
    return new Map(s.map((t, i) => [t.teamId, i + 1]));
  };
  const rk = rankBy('adjEM'), rO = rankBy('adjO'), rD = rankBy('adjD', false), rT = rankBy('adjT'), rS = rankBy('sos'), rF = rankBy('recentEM'), rL = rankBy('luck');
  for (const t of teams) {
    t.rank = rk.get(t.teamId); t.rankO = rO.get(t.teamId); t.rankD = rD.get(t.teamId);
    t.rankT = rT.get(t.teamId); t.rankSOS = rS.get(t.teamId); t.rankForm = rF.get(t.teamId); t.rankLuck = rL.get(t.teamId);
  }
  teams.sort((a, b) => a.rank - b.rank);

  return {
    meta: { games: rows.length / 2, teams: teams.length, avgO, avgT, hca, iterations: iter, converged: delta <= o.tolerance, asOf: new Date(lastDate).toISOString() },
    teams,
    gameLog: rows,
  };
}

/**
 * Predict a matchup from a ratings result.
 * loc: 'home' (A at home), 'away' (A away), 'neutral'.
 * sigma: standard deviation of the final margin (calibrate with backtest; default 12, from the 2026-27 walk-forward backtest).
 */
export function predict(ratings, teamA, teamB, loc = 'neutral', sigma = 12) {
  const map = ratings._map || (ratings._map = new Map(ratings.teams.map((t) => [t.teamId, t])));
  const A = map.get(String(teamA)), B = map.get(String(teamB));
  if (!A || !B) return null;
  const { avgO, avgT, hca } = ratings.meta;
  const fA = loc === 'home' ? hca : loc === 'away' ? 1 / hca : 1;
  const tempo = (A.adjT * B.adjT) / avgT;
  const oeA = ((A.adjO * B.adjD) / avgO) * fA;
  const oeB = ((B.adjO * A.adjD) / avgO) / fA;
  const ptsA = (oeA * tempo) / 100, ptsB = (oeB * tempo) / 100;
  const margin = ptsA - ptsB;
  return {
    teamA: A.teamId, teamB: B.teamId, loc,
    tempo, ptsA, ptsB, margin, total: ptsA + ptsB,
    winProbA: normCdf(margin / sigma),
    winProbB: 1 - normCdf(margin / sigma),
  };
}

/**
 * Walk-forward backtest: for each block of days, rate using ONLY earlier games, then predict the block.
 * Returns per-game predictions plus summary metrics. No look-ahead.
 */
export function backtest(games, { startDate, stepDays = 7, minGamesPerTeam = 3, sigma = 12, ratingOpts = {} } = {}) {
  const sorted = games.slice().sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const end = Date.parse(sorted[sorted.length - 1].date) + 1;
  const preds = [];
  for (let t = Date.parse(startDate); t < end; t += stepDays * 86400000) {
    const train = sorted.filter((g) => Date.parse(g.date) < t);
    const test = sorted.filter((g) => Date.parse(g.date) >= t && Date.parse(g.date) < t + stepDays * 86400000);
    if (!train.length || !test.length) continue;
    const R = computeRatings(train, ratingOpts);
    const gp = new Map(R.teams.map((x) => [x.teamId, x.games]));
    for (const g of test) {
      if ((gp.get(g.homeId) || 0) < minGamesPerTeam || (gp.get(g.awayId) || 0) < minGamesPerTeam) continue;
      const p = predict(R, g.homeId, g.awayId, g.neutral ? 'neutral' : 'home', sigma);
      if (!p) continue;
      preds.push({
        gameId: g.espnId, date: g.date, homeId: g.homeId, awayId: g.awayId, neutral: g.neutral,
        predHome: p.ptsA, predAway: p.ptsB, predMargin: p.margin, predTotal: p.total, winProbHome: p.winProbA,
        actualHome: g.homeScore, actualAway: g.awayScore,
      });
    }
  }
  return { predictions: preds, metrics: scorePredictions(preds) };
}

export function scorePredictions(preds) {
  if (!preds.length) return { n: 0 };
  let correct = 0, absM = 0, sqM = 0, absT = 0, brier = 0, logloss = 0;
  const buckets = Array.from({ length: 10 }, () => ({ n: 0, p: 0, w: 0 }));
  for (const p of preds) {
    const actM = p.actualHome - p.actualAway;
    const homeWon = actM > 0 ? 1 : 0;
    if ((p.predMargin > 0) === (actM > 0)) correct++;
    absM += Math.abs(p.predMargin - actM);
    sqM += (p.predMargin - actM) ** 2;
    absT += Math.abs(p.predTotal - (p.actualHome + p.actualAway));
    const q = Math.min(0.999, Math.max(0.001, p.winProbHome));
    brier += (q - homeWon) ** 2;
    logloss += -(homeWon * Math.log(q) + (1 - homeWon) * Math.log(1 - q));
    // calibration by favourite's win probability
    const fav = Math.max(q, 1 - q), favWon = q >= 0.5 ? homeWon : 1 - homeWon;
    const b = buckets[Math.min(9, Math.floor(fav * 10))];
    b.n++; b.p += fav; b.w += favWon;
  }
  const n = preds.length;
  return {
    n,
    straightUpAccuracy: correct / n,
    marginMAE: absM / n,
    marginRMSE: Math.sqrt(sqM / n),
    totalMAE: absT / n,
    brier: brier / n,
    logLoss: logloss / n,
    calibration: buckets.map((b, i) => ({ range: `${i * 10}-${i * 10 + 10}%`, games: b.n, avgPredicted: b.n ? b.p / b.n : null, actualWinRate: b.n ? b.w / b.n : null })).filter((b) => b.games),
  };
}

/** Best sigma (margin std-dev) by log loss, given predictions with predMargin and actual results. */
export function calibrateSigma(preds, grid = [7, 8, 9, 10, 10.5, 11, 11.5, 12, 13, 14, 15]) {
  let best = null;
  for (const s of grid) {
    let ll = 0;
    for (const p of preds) {
      const q = Math.min(0.999, Math.max(0.001, normCdf(p.predMargin / s)));
      const y = p.actualHome > p.actualAway ? 1 : 0;
      ll += -(y * Math.log(q) + (1 - y) * Math.log(1 - q));
    }
    ll /= preds.length;
    if (!best || ll < best.logLoss) best = { sigma: s, logLoss: ll };
  }
  return best;
}
