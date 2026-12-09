// End-to-end test of the backend jobs against an in-memory database.
// Uses live ESPN data for import/predict (needs internet) and a saved season fixture for rate/backtest.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeDb } from './mockDb.mjs';
import { runJob, seasonOf, etDate } from '../base44/shared/jobs.ts';
import { computeRatings } from '../base44/shared/ratingEngine.ts';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/games-2026-11-02_12-08.json', import.meta.url)));
const toGameRow = (g) => {
  const day = new Date(g.date).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  return {
    espnId: g.espnId, season: seasonOf(day), gameDay: day, date: g.date, neutral: g.neutral, status: 'final',
    homeTeamId: g.homeId, awayTeamId: g.awayId, homeName: g.homeName, awayName: g.awayName, homeScore: g.homeScore, awayScore: g.awayScore, minutes: g.minutes,
    homeFga: g.homeBox.fga, homeOrb: g.homeBox.orb, homeTo: g.homeBox.to, homeFta: g.homeBox.fta,
    awayFga: g.awayBox.fga, awayOrb: g.awayBox.orb, awayTo: g.awayBox.to, awayFta: g.awayBox.fta,
  };
};

test('import from ESPN creates teams and games, and re-import makes no duplicates', async () => {
  const db = makeDb();
  const r1 = await runJob(db, { action: 'import', startDate: '2026-12-02', endDate: '2026-12-03' });
  assert.ok(db.Team.rows.length >= 360, `teams: ${db.Team.rows.length}`);
  assert.ok(r1.created > 20, `games created: ${r1.created}`);
  const n = db.Game.rows.length;
  const g = db.Game.rows[0];
  for (const k of ['homeFga', 'homeOrb', 'homeTo', 'homeFta', 'awayFga', 'possessions']) assert.ok(Number.isFinite(g[k]), k);
  const r2 = await runJob(db, { action: 'import', startDate: '2026-12-02', endDate: '2026-12-03' });
  assert.equal(db.Game.rows.length, n, 'no duplicates');
  assert.equal(r2.created, 0);
  assert.equal(db.Team.rows.length, new Set(db.Team.rows.map((t) => t.espnId)).size, 'no duplicate teams');
  await assert.rejects(runJob(db, { action: 'import', startDate: '2026-11-01', endDate: '2026-11-30' }), /at most 8 days/);
});

test('rate matches the engine, keeps one row per team, and one current run', async () => {
  const db = makeDb();
  for (const g of fixture) await db.Game.create(toGameRow(g));
  // pretend "today" is in the fixture's season
  assert.equal(seasonOf(etDate(0)), '2026-27');
  const r = await runJob(db, { action: 'rate' });
  assert.equal(r.games, fixture.length);
  const direct = computeRatings(fixture);
  const top = db.TeamRating.rows.find((t) => t.rank === 1);
  assert.equal(top.teamId, direct.teams[0].teamId);
  assert.ok(Math.abs(top.adjEM - direct.teams[0].adjEM) < 0.01);
  await runJob(db, { action: 'rate' });
  assert.equal(db.TeamRating.rows.length, direct.teams.length, 'updated in place');
  assert.equal(db.RatingRun.rows.filter((x) => x.isCurrent).length, 1, 'one current run');
  assert.equal(db.RatingHistory.rows.length, direct.teams.length, 'same-day history replaced, not duplicated');
});

test('predict, grade and backtest', async () => {
  const db = makeDb();
  for (const g of fixture) await db.Game.create(toGameRow(g));
  await runJob(db, { action: 'rate' });
  const p = await runJob(db, { action: 'predict', days: 2 });
  assert.ok(typeof p.created === 'number');
  for (const row of db.Prediction.rows) {
    assert.ok(row.winProbHome >= 0.001 && row.winProbHome <= 0.999);
    assert.ok(Math.abs(row.predHome - row.predAway - row.predMargin) < 0.11);
  }
  // Grade: a prediction for a game in the fixture
  const g = fixture[fixture.length - 1];
  await db.Prediction.create({ espnId: g.espnId, gameDay: '2026-12-08', date: g.date, homeTeamId: g.homeId, awayTeamId: g.awayId, predMargin: 5, predTotal: 140, winProbHome: 0.66, graded: false });
  const gr = await runJob(db, { action: 'grade' });
  assert.ok(gr.graded >= 1);
  const graded = db.Prediction.rows.find((x) => x.espnId === g.espnId);
  assert.equal(graded.graded, true);
  assert.equal(graded.actualHome, g.homeScore);
  const bt = await runJob(db, { action: 'backtest', startDate: '2026-11-23T00:00:00Z' });
  assert.ok(bt.games > 500, `backtest games ${bt.games}`);
  assert.ok(bt.accuracy > 0.68, `accuracy ${bt.accuracy}`);
  assert.ok(bt.marginMAE < 11, `MAE ${bt.marginMAE}`);
  const st = await runJob(db, { action: 'status' });
  assert.equal(st.games, fixture.length);
  await assert.rejects(runJob(db, { action: 'nope' }), /Unknown action/);
});

test('backend function: admin check and response shape', async () => {
  const src = fs.readFileSync(new URL('../base44/functions/hoopmetricsJobs/entry.ts', import.meta.url), 'utf8')
    .replace(/import \{ createClientFromRequest \} from 'npm:@base44\/sdk@[\d.]+';/, 'const createClientFromRequest = (r) => globalThis.__client(r);')
    .replace("'../../shared/jobs.ts'", JSON.stringify(new URL('../base44/shared/jobs.ts', import.meta.url).href));
  const tmp = new URL('./.entry.tmp.mjs', import.meta.url);
  fs.writeFileSync(tmp, src);
  const handler = (await import(tmp.href + '?' + Date.now())).default;
  fs.unlinkSync(tmp);
  const db = makeDb();
  const call = (user, body) => {
    globalThis.__client = () => ({ auth: { me: async () => { if (!user) throw Object.assign(new Error('no'), { status: 401 }); return user; } }, asServiceRole: { entities: db } });
    return handler(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }));
  };
  assert.equal((await call(null, { action: 'status' })).status, 401);
  assert.equal((await call({ role: 'user' }, { action: 'status' })).status, 403);
  const ok = await call({ role: 'admin' }, { action: 'status' });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).ok, true);
  assert.equal((await call({ role: 'admin' }, { action: 'bad' })).status, 400);
});
