// HoopMetrics: the data jobs behind the hoopmetricsJobs backend function.
// Plain JavaScript. Every job takes `db` (base44.asServiceRole.entities) and a request body.
//
//   import   { startDate?, endDate? }  ESPN -> Team + Game          (default: yesterday and today, US Eastern)
//   rate     {}                        season games -> TeamRating, RatingRun, RatingHistory
//   predict  { days? }                 upcoming D1 games -> Prediction (frozen once a game tips off)
//   grade    {}                        final scores -> graded Prediction
//   backtest { startDate?, stepDays? } walk-forward accuracy test -> BacktestRun
//   daily    {}                        import -> rate -> grade -> predict   (the 6 AM scheduled run)
//   refresh  {}                        import today -> grade -> predict      (the game-day scheduled run)
//   publish  {}                        rebuild the free public tables (PublicRanking, PublicPick) from current data
//   status   {}                        counts for the Admin page
//
// Free vs Pro: TeamRating, RatingHistory and Prediction are admin-only tables (Pro users get them
// through the proData function). The free site reads PublicRanking (top N teams) and PublicPick
// (each game's pick and win chance; full numbers only once the game is graded).

import { computeRatings, predict, backtest, calibrateSigma, possessions } from './ratingEngine.ts';
import { fetchD1Teams, fetchScoreboard, importDate, compact } from './espn.ts';
import { getBillingSettings } from './billing.ts';

export const MODEL_VERSION = 'hm-1.0';
const PAGE = 2000;
const BULK = 400;

// ---------- dates ----------
export const etDate = (offsetDays = 0, now = Date.now()) =>
  new Date(now + offsetDays * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); // YYYY-MM-DD
export const seasonOf = (isoDay) => {
  const [y, m] = isoDay.split('-').map(Number);
  const start = m >= 7 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};
const isoDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const addDays = (day, n) => {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ---------- entity helpers ----------
export async function readAll(entity, query = {}, sort = '-created_date') {
  const out = [];
  for (let skip = 0; ; skip += PAGE) {
    const page = await entity.filter(query, sort, PAGE, skip);
    out.push(...page);
    if (page.length < PAGE) break;
  }
  return out;
}
async function createMany(entity, rows) {
  for (let i = 0; i < rows.length; i += BULK) await entity.bulkCreate(rows.slice(i, i + BULK));
}
async function updateMany(entity, rows) {
  // rows: [{ id, ...changes }]
  for (let i = 0; i < rows.length; i += BULK) {
    const chunk = rows.slice(i, i + BULK);
    if (typeof entity.bulkUpdate === 'function') await entity.bulkUpdate(chunk);
    else for (let j = 0; j < chunk.length; j += 6) await Promise.all(chunk.slice(j, j + 6).map(({ id, ...d }) => entity.update(id, d)));
  }
}

async function deleteRows(entity, rows) {
  for (let i = 0; i < rows.length; i += 6) await Promise.all(rows.slice(i, i + 6).map((r) => entity.delete(r.id)));
}

// ---------- free public tables ----------
const PUBLIC_RANK_FIELDS = ['rank', 'wins', 'losses', 'games', 'adjEM', 'adjO', 'adjD', 'adjT'];

/** Keep PublicRanking equal to the top N rows of the current ratings. */
export async function publishRankings(db, season, ratingRows, asOf) {
  const { freeTopN } = await getBillingSettings(db);
  const top = ratingRows.filter((r) => r.rank <= freeTopN).map((r) => ({
    teamId: r.teamId, season, asOf, ...Object.fromEntries(PUBLIC_RANK_FIELDS.map((k) => [k, r[k]])),
  }));
  const existing = await readAll(db.PublicRanking, { season }, 'rank');
  const byTeam = new Map(existing.map((r) => [r.teamId, r]));
  const keep = new Set(top.map((r) => r.teamId));
  await createMany(db.PublicRanking, top.filter((r) => !byTeam.has(r.teamId)));
  await updateMany(db.PublicRanking, top.filter((r) => byTeam.has(r.teamId)).map((r) => ({ id: byTeam.get(r.teamId).id, ...r })));
  await deleteRows(db.PublicRanking, existing.filter((r) => !keep.has(r.teamId)));
  return top.length;
}

/** The free version of a prediction: the pick and win chance; projected numbers only after grading. */
export function toPublicPick(p) {
  const homeFav = p.predMargin >= 0;
  if (p.topPickRank && !p.graded) {
    // A Pro Top Pick: free visitors see only that it exists and when it tips off.
    return {
      espnId: p.espnId, season: p.season, gameDay: p.gameDay, date: p.date, topPickRank: p.topPickRank, locked: true, graded: false,
      neutral: null, homeTeamId: null, awayTeamId: null, homeName: null, awayName: null, pickTeamId: null, pickWinProb: null,
    };
  }
  const row = {
    espnId: p.espnId, season: p.season, gameDay: p.gameDay, date: p.date, neutral: p.neutral,
    homeTeamId: p.homeTeamId, awayTeamId: p.awayTeamId, homeName: p.homeName, awayName: p.awayName,
    pickTeamId: homeFav ? p.homeTeamId : p.awayTeamId,
    pickWinProb: Math.round((homeFav ? p.winProbHome : 1 - p.winProbHome) * 100) / 100,
    graded: !!p.graded,
    topPickRank: p.topPickRank || null,
    locked: false,
  };
  if (p.graded) {
    Object.assign(row, {
      predHome: p.predHome, predAway: p.predAway, predMargin: p.predMargin, predTotal: p.predTotal, winProbHome: p.winProbHome,
      actualHome: p.actualHome, actualAway: p.actualAway, correctWinner: p.correctWinner,
      marginError: p.marginError, totalError: p.totalError, brier: p.brier,
    });
  }
  return row;
}

/** Upsert PublicPick rows for these predictions (matched by espnId). */
export async function publishPicks(db, predictions) {
  if (!predictions.length) return 0;
  const ids = predictions.map((p) => p.espnId);
  const existing = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    for (const r of await db.PublicPick.filter({ espnId: { $in: ids.slice(i, i + 200) } }, 'date', 1000)) existing.set(r.espnId, r);
  }
  const rows = predictions.map(toPublicPick);
  await createMany(db.PublicPick, rows.filter((r) => !existing.has(r.espnId)));
  await updateMany(db.PublicPick, rows.filter((r) => existing.has(r.espnId)).map((r) => ({ id: existing.get(r.espnId).id, ...r })));
  return rows.length;
}

export async function jobPublish(db) {
  const [run] = await db.RatingRun.filter({ isCurrent: true }, '-created_date', 1);
  if (!run) return { message: 'No ratings yet.' };
  const ratings = await readAll(db.TeamRating, { season: run.season }, 'rank');
  const rankings = await publishRankings(db, run.season, ratings, run.asOf);
  const preds = await readAll(db.Prediction, { season: run.season }, 'date');
  const picks = await publishPicks(db, preds);
  const result = { rankings, picks };
  await log(db, 'publish', true, result);
  return result;
}

export async function getSettings(db) {
  const [s = {}] = await db.ModelSettings.list('-created_date', 1);
  const num = (v, d) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
  return {
    sigma: num(s.sigma, 12),
    hca: num(s.homeCourtFactor, 1.014),
    shrinkGames: num(s.shrinkGames, 2),
    blowoutCap: num(s.blowoutCap, 30),
    recentGames: num(s.recentGames, 5),
    recencyHalfLifeDays: s.recencyHalfLifeDays ? Number(s.recencyHalfLifeDays) : null,
    predictDays: num(s.predictDays, 3),
  };
}
const ratingOpts = (s) => ({
  fixedHca: s.hca,
  shrinkGames: s.shrinkGames,
  blowoutCap: s.blowoutCap,
  recentGames: s.recentGames,
  recencyHalfLifeDays: s.recencyHalfLifeDays,
});

const toEngineGame = (g) => ({
  espnId: g.espnId, date: g.date, neutral: g.neutral, homeId: g.homeTeamId, awayId: g.awayTeamId,
  homeScore: g.homeScore, awayScore: g.awayScore, minutes: g.minutes,
  homeBox: { fga: g.homeFga, orb: g.homeOrb, to: g.homeTo, fta: g.homeFta },
  awayBox: { fga: g.awayFga, orb: g.awayOrb, to: g.awayTo, fta: g.awayFta },
});

async function log(db, action, ok, details) {
  try {
    await db.JobLog.create({ action, ok, details: JSON.stringify(details).slice(0, 4000) });
  } catch {
    /* logging must never break a job */
  }
}

// ---------- jobs ----------
export async function syncTeams(db) {
  const teams = await fetchD1Teams();
  const existing = new Map((await readAll(db.Team, {}, 'name')).map((t) => [t.espnId, t]));
  const fresh = teams
    .filter((t) => !existing.has(t.espnId))
    .map((t) => ({ ...t, displayName: t.shortName, active: true }));
  const logoFixes = teams
    .filter((t) => existing.has(t.espnId) && !existing.get(t.espnId).logo && t.logo)
    .map((t) => ({ id: existing.get(t.espnId).id, logo: t.logo, color: t.color }));
  await createMany(db.Team, fresh);
  await updateMany(db.Team, logoFixes);
  return { d1: new Set(teams.map((t) => t.espnId)), newTeams: fresh.length, total: teams.length };
}

export async function jobImport(db, body = {}) {
  const start = isoDay(body.startDate) ? body.startDate : etDate(-1);
  const end = isoDay(body.endDate) ? body.endDate : etDate(0);
  if (start > end) throw new Error('startDate is after endDate');
  if (addDays(start, 7) < end) throw new Error('Import at most 8 days per call (the Admin page splits longer ranges)');
  const { d1, newTeams } = await syncTeams(db);

  let created = 0, updated = 0;
  const skipped = [];
  for (let day = start; day <= end; day = addDays(day, 1)) {
    const existing = new Map((await db.Game.filter({ gameDay: day }, 'date', 1000)).map((g) => [g.espnId, g]));
    // Games already stored with a final score are not fetched again.
    const done = new Set([...existing.values()].filter((g) => g.status === 'final').map((g) => g.espnId));
    const { games, skipped: sk } = await importDate(compact(day), d1, done);
    skipped.push(...sk);
    const rows = games.map((g) => ({
      espnId: g.espnId, season: seasonOf(day), gameDay: day, date: g.date, neutral: g.neutral, status: 'final',
      homeTeamId: g.homeId, awayTeamId: g.awayId, homeName: g.homeName, awayName: g.awayName,
      homeScore: g.homeScore, awayScore: g.awayScore, minutes: g.minutes,
      homeFgm: g.homeBox.fgm, homeFga: g.homeBox.fga, homeTpm: g.homeBox.tpm, homeTpa: g.homeBox.tpa,
      homeFtm: g.homeBox.ftm, homeFta: g.homeBox.fta, homeOrb: g.homeBox.orb, homeDrb: g.homeBox.drb, homeTo: g.homeBox.to,
      awayFgm: g.awayBox.fgm, awayFga: g.awayBox.fga, awayTpm: g.awayBox.tpm, awayTpa: g.awayBox.tpa,
      awayFtm: g.awayBox.ftm, awayFta: g.awayBox.fta, awayOrb: g.awayBox.orb, awayDrb: g.awayBox.drb, awayTo: g.awayBox.to,
      possessions: Math.round(((possessions(g.homeBox) + possessions(g.awayBox)) / 2) * 10) / 10,
    }));
    const toCreate = rows.filter((r) => !existing.has(r.espnId));
    const toUpdate = rows.filter((r) => existing.has(r.espnId)).map((r) => ({ id: existing.get(r.espnId).id, ...r }));
    await createMany(db.Game, toCreate);
    await updateMany(db.Game, toUpdate);
    created += toCreate.length;
    updated += toUpdate.length;
  }
  const reasons = skipped.reduce((m, s) => ((m[s.reason] = (m[s.reason] || 0) + 1), m), {});
  const result = { start, end, created, updated, newTeams, skipped: reasons };
  await log(db, 'import', true, result);
  return result;
}

export async function jobRate(db) {
  const s = await getSettings(db);
  const season = seasonOf(etDate(0));
  const games = (await readAll(db.Game, { season, status: 'final' }, 'date')).map(toEngineGame);
  if (!games.length) return { message: `No games imported yet for ${season}. Run an import first.` };

  const R = computeRatings(games, ratingOpts(s));
  const asOf = R.meta.asOf;
  const day = etDate(0, Date.parse(asOf));
  const round = (x, d = 2) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

  const run = await db.RatingRun.create({
    season, asOf, day, modelVersion: MODEL_VERSION, isCurrent: true,
    games: R.meta.games, teamCount: R.meta.teams, avgO: R.meta.avgO, avgT: R.meta.avgT, hca: R.meta.hca,
    iterations: R.meta.iterations, converged: R.meta.converged, sigma: s.sigma,
  });
  const older = await db.RatingRun.filter({ isCurrent: true }, '-created_date', 50);
  await updateMany(db.RatingRun, older.filter((o) => o.id !== run.id).map((o) => ({ id: o.id, isCurrent: false })));

  // Current ratings: one TeamRating row per team per season (updated in place).
  const rows = R.teams.map((t) => ({
    teamId: t.teamId, season, asOf, ratingRunId: run.id,
    games: t.games, wins: t.wins, losses: t.losses,
    adjEM: round(t.adjEM), adjO: round(t.adjO), adjD: round(t.adjD), adjT: round(t.adjT),
    rawO: round(t.rawO), rawD: round(t.rawD), rawT: round(t.rawT),
    sos: round(t.sos), sosO: round(t.sosO), sosD: round(t.sosD),
    recentEM: round(t.recentEM), form: round(t.form), luck: round(t.luck, 4), expectedWinPct: round(t.expectedWinPct, 4),
    rank: t.rank, rankO: t.rankO, rankD: t.rankD, rankT: t.rankT, rankSOS: t.rankSOS, rankForm: t.rankForm, rankLuck: t.rankLuck,
  }));
  const current = new Map((await readAll(db.TeamRating, { season }, 'rank')).map((r) => [r.teamId, r]));
  await createMany(db.TeamRating, rows.filter((r) => !current.has(r.teamId)));
  await updateMany(db.TeamRating, rows.filter((r) => current.has(r.teamId)).map((r) => ({ id: current.get(r.teamId).id, ...r })));

  await publishRankings(db, season, rows, asOf);

  // Daily history for the team trend charts (one row per team per day; a re-run replaces that day).
  const todays = await readAll(db.RatingHistory, { season, day }, 'rank');
  const hist = new Map(todays.map((h) => [h.teamId, h]));
  const hRows = rows.map((r) => ({ teamId: r.teamId, season, day, rank: r.rank, adjEM: r.adjEM, adjO: r.adjO, adjD: r.adjD, adjT: r.adjT }));
  await createMany(db.RatingHistory, hRows.filter((h) => !hist.has(h.teamId)));
  await updateMany(db.RatingHistory, hRows.filter((h) => hist.has(h.teamId)).map((h) => ({ id: hist.get(h.teamId).id, ...h })));

  const result = { runId: run.id, season, asOf, games: R.meta.games, teams: R.meta.teams, converged: R.meta.converged, iterations: R.meta.iterations };
  await log(db, 'rate', true, result);
  return result;
}

async function loadCurrent(db) {
  const [run] = await db.RatingRun.filter({ isCurrent: true }, '-created_date', 1);
  if (!run) return null;
  const teams = await readAll(db.TeamRating, { season: run.season }, 'rank');
  return { run, ratings: { meta: { avgO: run.avgO, avgT: run.avgT, hca: run.hca }, teams } };
}

export async function jobPredict(db, body = {}) {
  const s = await getSettings(db);
  const cur = await loadCurrent(db);
  if (!cur) return { message: 'No ratings yet. Run "rate" first.' };
  const rated = new Set(cur.ratings.teams.map((t) => t.teamId));
  const days = Math.min(7, Math.max(1, Number(body.days) || s.predictDays));
  const sigma = cur.run.sigma || s.sigma;
  const billing = await getBillingSettings(db);
  let created = 0, updated = 0, frozen = 0, unrated = 0;
  for (let i = 0; i < days; i++) {
    const day = etDate(i);
    const events = await fetchScoreboard(compact(day));
    const existing = new Map((await db.Prediction.filter({ gameDay: day }, 'date', 1000)).map((p) => [p.espnId, p]));
    const toCreate = [], toUpdate = [];
    for (const e of events) {
      const ex = existing.get(e.espnId);
      const started = e.status !== 'STATUS_SCHEDULED' || Date.parse(e.date) <= Date.now();
      if (started) {
        if (ex) frozen++;
        continue; // a prediction never changes after tip-off
      }
      if (!rated.has(e.homeId) || !rated.has(e.awayId)) {
        unrated++;
        continue; // non-D1 opponent, or a team with no games yet
      }
      const p = predict(cur.ratings, e.homeId, e.awayId, e.neutral ? 'neutral' : 'home', sigma);
      if (!p) continue;
      const r1 = (x) => Math.round(x * 10) / 10;
      const row = {
        espnId: e.espnId, gameDay: day, date: e.date, season: seasonOf(day), neutral: e.neutral,
        homeTeamId: e.homeId, awayTeamId: e.awayId, homeName: e.homeName, awayName: e.awayName,
        predHome: r1(p.ptsA), predAway: r1(p.ptsB), predMargin: r1(p.margin), predTotal: r1(p.total), predTempo: r1(p.tempo),
        winProbHome: Math.min(0.999, Math.max(0.001, Math.round(p.winProbA * 1000) / 1000)), ratingRunId: cur.run.id, modelVersion: MODEL_VERSION, graded: false,
      };
      if (ex) toUpdate.push({ id: ex.id, ...row });
      else toCreate.push(row);
    }
    assignTopPicks([...existing.values()], [...toCreate, ...toUpdate], billing);
    await createMany(db.Prediction, toCreate);
    await updateMany(db.Prediction, toUpdate);
    await publishPicks(db, [...toCreate, ...toUpdate]);
    created += toCreate.length;
    updated += toUpdate.length;
  }
  const result = { days, created, updated, frozen, skippedUnrated: unrated };
  await log(db, 'predict', true, result);
  return result;
}

/**
 * Top Picks of the day (Pro): the model's most confident picks among competitive games
 * (favourite's win chance at or below topPickMaxProb, so obvious mismatches don't qualify).
 * Ranks of games that have already tipped off never change; open slots are filled from upcoming games.
 * Sets topPickRank (1..N or null) on each open row in place.
 */
export function assignTopPicks(dayExisting, openRows, { topPicks = 3, topPickMaxProb = 0.85 } = {}) {
  const openIds = new Set(openRows.map((r) => r.espnId));
  const used = new Set(dayExisting.filter((p) => !openIds.has(p.espnId) && p.topPickRank).map((p) => p.topPickRank));
  const slots = [];
  for (let k = 1; k <= topPicks; k++) if (!used.has(k)) slots.push(k);
  const conf = (r) => Math.max(r.winProbHome, 1 - r.winProbHome);
  const ranked = openRows.filter((r) => conf(r) <= topPickMaxProb).sort((a, b) => conf(b) - conf(a) || a.espnId.localeCompare(b.espnId));
  for (const r of openRows) r.topPickRank = null;
  ranked.slice(0, slots.length).forEach((r, i) => (r.topPickRank = slots[i]));
}

export async function jobGrade(db) {
  const open = await readAll(db.Prediction, { graded: false }, 'date');
  const due = open.filter((p) => Date.parse(p.date) < Date.now());
  const updates = [];
  for (let i = 0; i < due.length; i += 200) {
    const ids = due.slice(i, i + 200).map((p) => p.espnId);
    const games = new Map((await db.Game.filter({ espnId: { $in: ids }, status: 'final' }, 'date', 1000)).map((g) => [g.espnId, g]));
    for (const p of due.slice(i, i + 200)) {
      const g = games.get(p.espnId);
      if (!g) continue;
      const act = g.homeScore - g.awayScore;
      updates.push({
        id: p.id, graded: true, actualHome: g.homeScore, actualAway: g.awayScore,
        correctWinner: (p.predMargin > 0) === (act > 0),
        marginError: Math.round((p.predMargin - act) * 10) / 10,
        totalError: Math.round((p.predTotal - (g.homeScore + g.awayScore)) * 10) / 10,
        brier: Math.round((p.winProbHome - (act > 0 ? 1 : 0)) ** 2 * 10000) / 10000,
      });
    }
  }
  await updateMany(db.Prediction, updates);
  const byId = new Map(due.map((p) => [p.id, p]));
  await publishPicks(db, updates.map((u) => ({ ...byId.get(u.id), ...u })));
  const result = { graded: updates.length, stillWaiting: due.length - updates.length };
  await log(db, 'grade', true, result);
  return result;
}

export async function jobBacktest(db, body = {}) {
  const s = await getSettings(db);
  const season = seasonOf(etDate(0));
  const games = (await readAll(db.Game, { season, status: 'final' }, 'date')).map(toEngineGame);
  if (games.length < 200) return { message: 'Not enough games yet for a backtest (need 200+).' };
  const startDate = body.startDate || new Date(Date.parse(games[0].date) + 21 * 86400000).toISOString();
  const bt = backtest(games, { startDate, stepDays: Number(body.stepDays) || 7, minGamesPerTeam: 3, sigma: s.sigma, ratingOpts: ratingOpts(s) });
  if (!bt.metrics.n) return { message: 'No games qualified for the backtest yet.' };
  const best = calibrateSigma(bt.predictions);
  // Baseline: same formula without opponent adjustment.
  const raw = backtest(games, { startDate, stepDays: Number(body.stepDays) || 7, minGamesPerTeam: 3, sigma: s.sigma, ratingOpts: { ...ratingOpts(s), maxIter: 0 } });
  const home = bt.predictions.filter((p) => !p.neutral);
  const metrics = {
    ...bt.metrics,
    baselineRawAccuracy: raw.metrics.straightUpAccuracy,
    baselineRawMarginMAE: raw.metrics.marginMAE,
    baselineHomeAccuracy: home.length ? home.filter((p) => p.actualHome > p.actualAway).length / home.length : null,
  };
  const run = await db.BacktestRun.create({
    season, modelVersion: MODEL_VERSION, startDate, stepDays: Number(body.stepDays) || 7, games: bt.metrics.n,
    accuracy: metrics.straightUpAccuracy, marginMAE: metrics.marginMAE, totalMAE: metrics.totalMAE, brier: metrics.brier,
    bestSigma: best?.sigma ?? null, metricsJson: JSON.stringify(metrics),
  });
  const result = { id: run.id, games: metrics.n, accuracy: metrics.straightUpAccuracy, marginMAE: metrics.marginMAE, bestSigma: best?.sigma };
  await log(db, 'backtest', true, result);
  return result;
}

export async function jobStatus(db) {
  const season = seasonOf(etDate(0));
  const [run] = await db.RatingRun.filter({ isCurrent: true }, '-created_date', 1);
  const [lastGame] = await db.Game.filter({ season }, '-date', 1);
  const [firstGame] = await db.Game.filter({ season }, 'date', 1);
  const logs = await db.JobLog.list('-created_date', 15);
  const count = async (e, q) => (typeof e.count === 'function' ? e.count(q) : (await readAll(e, q)).length);
  return {
    season,
    today: etDate(0),
    games: await count(db.Game, { season }),
    teams: await count(db.Team, {}),
    firstGameDay: firstGame?.gameDay || null,
    lastGameDay: lastGame?.gameDay || null,
    currentRun: run ? { asOf: run.asOf, day: run.day, games: run.games, teams: run.teamCount, created: run.created_date } : null,
    logs,
  };
}

export async function runJob(db, body = {}) {
  const action = body.action || 'daily';
  switch (action) {
    case 'import': return jobImport(db, body);
    case 'rate': return jobRate(db);
    case 'predict': return jobPredict(db, body);
    case 'grade': return jobGrade(db);
    case 'backtest': return jobBacktest(db, body);
    case 'status': return jobStatus(db);
    case 'publish': return jobPublish(db);
    case 'daily': {
      const out = {};
      out.import = await jobImport(db, {});
      out.rate = await jobRate(db);
      out.grade = await jobGrade(db);
      out.predict = await jobPredict(db, {});
      return out;
    }
    case 'refresh': {
      const out = {};
      out.import = await jobImport(db, { startDate: etDate(0), endDate: etDate(0) });
      out.grade = await jobGrade(db);
      out.predict = await jobPredict(db, { days: 1 });
      return out;
    }
    default: {
      const err = new Error(`Unknown action "${action}"`);
      err.status = 400;
      throw err;
    }
  }
}
