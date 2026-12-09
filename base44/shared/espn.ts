// HoopMetrics: ESPN data import. Plain JavaScript (Base44 runs it as TypeScript; Node tests run it as-is).
// Pulls Division I men's college basketball games and box scores from ESPN's public site API.

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball';
const BATCH = 6; // Base44 functions allow about 6 open connections at once

async function getJSON(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'HoopMetrics/1.0' }, signal: AbortSignal.timeout(12000) });
      if (r.ok) return await r.json();
      last = new Error(`ESPN returned HTTP ${r.status}`);
      if (r.status === 404) break;
    } catch (e) {
      last = e;
    }
    await new Promise((res) => setTimeout(res, 600 * 2 ** i));
  }
  throw last;
}

/** Run fn over items, BATCH at a time. Returns Promise.allSettled-style results in order. */
export async function inBatches(items, fn, size = BATCH) {
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.allSettled(items.slice(i, i + size).map(fn))));
  }
  return out;
}

/** All Division I teams: [{ espnId, name, shortName, location, abbreviation, logo, color }] */
export async function fetchD1Teams() {
  const d = await getJSON(`${BASE}/teams?groups=50&limit=500`);
  return d.sports[0].leagues[0].teams.map(({ team }) => ({
    espnId: String(team.id),
    name: team.displayName,
    shortName: team.shortDisplayName || team.location,
    location: team.location,
    abbreviation: team.abbreviation,
    logo: team.logos?.[0]?.href || '',
    color: team.color ? `#${team.color}` : '',
  }));
}

/** 'YYYY-MM-DD' -> 'YYYYMMDD' */
export const compact = (isoDay) => isoDay.replace(/-/g, '');

/** Scoreboard for one date (all statuses). */
export async function fetchScoreboard(yyyymmdd) {
  const d = await getJSON(`${BASE}/scoreboard?dates=${yyyymmdd}&groups=50&limit=500`);
  return (d.events || []).map((ev) => {
    const c = ev.competitions[0];
    const home = c.competitors.find((t) => t.homeAway === 'home');
    const away = c.competitors.find((t) => t.homeAway === 'away');
    return {
      espnId: String(ev.id),
      date: ev.date,
      neutral: !!c.neutralSite,
      status: c.status.type.name, // STATUS_FINAL, STATUS_SCHEDULED, STATUS_IN_PROGRESS, STATUS_POSTPONED...
      completed: !!c.status.type.completed,
      periods: c.status.period || 2,
      homeId: String(home.team.id),
      awayId: String(away.team.id),
      homeName: home.team.displayName,
      awayName: away.team.displayName,
      homeScore: Number(home.score || 0),
      awayScore: Number(away.score || 0),
    };
  });
}

const statNum = (stats, name) => {
  const s = stats.find((x) => x.name === name);
  if (!s) return null;
  const v = String(s.displayValue);
  return v.includes('-') ? v.split('-').map(Number) : Number(v);
};

/** Box score for one finished game: { [teamId]: { fgm, fga, tpm, tpa, ftm, fta, orb, drb, to } } */
export async function fetchBox(eventId) {
  const d = await getJSON(`${BASE}/summary?event=${eventId}`);
  const out = {};
  for (const t of d.boxscore?.teams || []) {
    const st = t.statistics || [];
    const fg = statNum(st, 'fieldGoalsMade-fieldGoalsAttempted') || [null, null];
    const tp = statNum(st, 'threePointFieldGoalsMade-threePointFieldGoalsAttempted') || [null, null];
    const ft = statNum(st, 'freeThrowsMade-freeThrowsAttempted') || [null, null];
    out[String(t.team.id)] = {
      fgm: fg[0], fga: fg[1], tpm: tp[0], tpa: tp[1], ftm: ft[0], fta: ft[1],
      orb: statNum(st, 'offensiveRebounds'),
      drb: statNum(st, 'defensiveRebounds'),
      to: statNum(st, 'totalTurnovers') ?? statNum(st, 'turnovers'),
    };
  }
  return out;
}

/**
 * Completed D1-vs-D1 games for one date, with box scores.
 * skipIds: ESPN ids already stored with a full box score (not fetched again).
 * Returns { games, skipped }.
 */
export async function importDate(yyyymmdd, d1Ids, skipIds = new Set()) {
  const events = await fetchScoreboard(yyyymmdd);
  const skipped = [];
  const todo = [];
  for (const e of events) {
    if (!e.completed) continue;
    if (!d1Ids.has(e.homeId) || !d1Ids.has(e.awayId)) {
      skipped.push({ id: e.espnId, reason: 'non-D1 opponent' });
      continue;
    }
    if (skipIds.has(e.espnId)) continue;
    todo.push(e);
  }
  const boxes = await inBatches(todo, (e) => fetchBox(e.espnId));
  const games = [];
  todo.forEach((e, i) => {
    if (boxes[i].status !== 'fulfilled') {
      skipped.push({ id: e.espnId, reason: 'box score fetch failed' });
      return;
    }
    const box = boxes[i].value;
    const h = box[e.homeId], a = box[e.awayId];
    const ok = (b) => b && [b.fga, b.fta, b.orb, b.to].every((v) => Number.isFinite(v));
    if (!ok(h) || !ok(a)) {
      skipped.push({ id: e.espnId, reason: 'incomplete box score' });
      return;
    }
    games.push({ ...e, minutes: 40 + 5 * Math.max(0, e.periods - 2), homeBox: h, awayBox: a });
  });
  return { games, skipped };
}
