// Data loading from Base44 entities (public read). Small in-memory cache so pages switch instantly.
import { base44 } from '@/api/base44Client';

const cache = new Map();
const cached = (key, fn, ttlMs = 5 * 60 * 1000) => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.p;
  const p = fn().catch((e) => {
    cache.delete(key);
    throw e;
  });
  cache.set(key, { t: Date.now(), p });
  return p;
};
export const clearCache = () => cache.clear();

const E = () => base44.entities;

async function readAll(entity, query, sort, page = 1000) {
  const out = [];
  for (let skip = 0; ; skip += page) {
    const rows = await entity.filter(query, sort, page, skip);
    out.push(...rows);
    if (rows.length < page) break;
  }
  return out;
}

/** Current RatingRun (meta for predictions) or null. */
export const getCurrentRun = () =>
  cached('run', async () => {
    const [run] = await E().RatingRun.filter({ isCurrent: true }, '-created_date', 1);
    return run || null;
  });

/** Map espnId -> Team. */
export const getTeams = () =>
  cached('teams', async () => new Map((await readAll(E().Team, {}, 'name')).map((t) => [t.espnId, t])));

/** Current ratings for the current season, ranked, each with its team attached. */
export const getRatings = () =>
  cached('ratings', async () => {
    const run = await getCurrentRun();
    if (!run) return { run: null, rows: [] };
    const [teams, rows] = await Promise.all([getTeams(), readAll(E().TeamRating, { season: run.season }, 'rank')]);
    return {
      run,
      rows: rows
        .map((r) => ({ ...r, team: teams.get(r.teamId) }))
        .filter((r) => r.team?.active !== false)
        .sort((a, b) => a.rank - b.rank),
    };
  });

export const getTeamGames = (teamId, season) =>
  cached(`games:${teamId}:${season}`, async () => {
    const [home, away] = await Promise.all([
      E().Game.filter({ season, homeTeamId: teamId }, 'date', 100),
      E().Game.filter({ season, awayTeamId: teamId }, 'date', 100),
    ]);
    return [...home, ...away].sort((a, b) => a.date.localeCompare(b.date));
  });

export const getTeamHistory = (teamId, season) =>
  cached(`hist:${teamId}:${season}`, () => E().RatingHistory.filter({ teamId, season }, 'day', 400));

export const getTeamPredictions = (teamId, season) =>
  cached(`tp:${teamId}:${season}`, async () => {
    const [home, away] = await Promise.all([
      E().Prediction.filter({ season, homeTeamId: teamId }, 'date', 100),
      E().Prediction.filter({ season, awayTeamId: teamId }, 'date', 100),
    ]);
    return [...home, ...away].sort((a, b) => a.date.localeCompare(b.date));
  });

export const getPredictionsForDay = (day) =>
  cached(`pd:${day}`, () => E().Prediction.filter({ gameDay: day }, 'date', 500), 60 * 1000);

export const getGradedPredictions = (season) =>
  cached(`graded:${season}`, () => readAll(E().Prediction, { season, graded: true }, '-date'));

export const getLatestBacktest = () =>
  cached('bt', async () => {
    const [bt] = await E().BacktestRun.list('-created_date', 1);
    return bt ? { ...bt, metrics: JSON.parse(bt.metricsJson || '{}') } : null;
  });

/** Today's date in US Eastern time, YYYY-MM-DD. */
export const todayET = (offset = 0) => new Date(Date.now() + offset * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

export const teamName = (team, fallback = '') => team?.displayName || team?.shortName || team?.name || fallback;
