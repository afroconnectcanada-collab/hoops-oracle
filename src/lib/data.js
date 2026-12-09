// Data loading. Free data comes straight from public entities; Pro data from the proData backend function.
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

async function pro(action, extra = {}) {
  const res = await base44.functions.invoke('proData', { action, ...extra });
  if (res.data?.ok === false) throw new Error(res.data.error);
  return res.data;
}

/** Current RatingRun (meta for predictions) or null. */
export const getCurrentRun = () =>
  cached('run', async () => {
    const [run] = await E().RatingRun.filter({ isCurrent: true }, '-created_date', 1);
    return run || null;
  });

/** Map espnId -> Team. */
export const getTeams = () => cached('teams', async () => new Map((await readAll(E().Team, {}, 'name')).map((t) => [t.espnId, t])));

/** Monetization settings (prices shown come from the billing function; this is for ads and the sponsor banner). */
export const getBillingSettings = () =>
  cached('billing', async () => (await E().BillingSettings.list('-created_date', 1))[0] || {}, 30 * 60 * 1000);

export const getPlans = () =>
  cached('plans', async () => {
    const res = await base44.functions.invoke('billing', { action: 'plans' });
    return res.data;
  }, 10 * 60 * 1000);

/**
 * Current ratings, ranked, each with its team attached.
 * Pro: every team with every metric. Free: the top N from PublicRanking (limited: true).
 */
export const getRatings = (isPro) =>
  cached(`ratings:${isPro ? 'pro' : 'free'}`, async () => {
    const [teams, run] = await Promise.all([getTeams(), getCurrentRun()]);
    if (!run) return { run: null, rows: [], limited: !isPro };
    const rows = isPro ? (await pro('ratings')).rows : await readAll(E().PublicRanking, { season: run.season }, 'rank');
    return {
      run,
      limited: !isPro,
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

/** Pro: { rating, history, predictions }. Free: { rating: PublicRanking row or null }. */
export const getTeamDetail = (teamId, isPro) =>
  cached(`team:${teamId}:${isPro ? 'pro' : 'free'}`, async () => {
    if (isPro) return pro('team', { teamId });
    const run = await getCurrentRun();
    const [rating] = run ? await E().PublicRanking.filter({ season: run.season, teamId }, 'rank', 1) : [];
    return { rating: rating || null, history: [], predictions: [] };
  });

/**
 * Predictions for a day. Pro: full Prediction rows. Free: PublicPick rows (pick and win chance;
 * projected numbers only after grading).
 */
export const getDay = (day, isPro) =>
  cached(`day:${day}:${isPro ? 'pro' : 'free'}`, async () => (isPro ? (await pro('day', { day })).predictions : E().PublicPick.filter({ gameDay: day }, 'date', 500)), 60 * 1000);

/** Graded games for the public accuracy record. */
export const getGraded = (season) => cached(`graded:${season}`, () => readAll(E().PublicPick, { season, graded: true }, '-date'));

export const getLatestBacktest = () =>
  cached('bt', async () => {
    const [bt] = await E().BacktestRun.list('-created_date', 1);
    return bt ? { ...bt, metrics: JSON.parse(bt.metricsJson || '{}') } : null;
  });

/** Today's date in US Eastern time, YYYY-MM-DD. */
export const todayET = (offset = 0) => new Date(Date.now() + offset * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

export const teamName = (team, fallback = '') => team?.displayName || team?.shortName || team?.name || fallback;

export const money = (cents, currency = 'usd') =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.toUpperCase(), minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
