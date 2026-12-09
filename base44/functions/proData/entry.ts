/**
 * proData: the Pro-only data (full ratings, trends, pre-game projections).
 * Those tables are admin-only in the database; this function hands them to signed-in users with an active pass.
 *
 * Body: { action, ... }
 *   ratings                 -> { run, rows }            every team's current TeamRating
 *   team { teamId }         -> { rating, history, predictions }
 *   day { day }             -> { predictions }          Prediction rows for YYYY-MM-DD
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { getAccess } from '../../shared/billing.ts';
import { readAll } from '../../shared/jobs.ts';

const fail = (status, error) => Response.json({ ok: false, error }, { status });

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e?.status === 401 || e?.status === 403 ? null : Promise.reject(e)));
    if (!user) return fail(401, 'Please sign in');
    const db = base44.asServiceRole.entities;
    const access = await getAccess(db, user);
    if (!access.pro) return fail(402, 'HoopMetrics Pro required');

    const body = await req.json().catch(() => ({}));
    const [run] = await db.RatingRun.filter({ isCurrent: true }, '-created_date', 1);
    if (body.action === 'ratings') {
      const rows = run ? await readAll(db.TeamRating, { season: run.season }, 'rank') : [];
      return Response.json({ ok: true, run: run || null, rows });
    }
    if (body.action === 'team') {
      const teamId = String(body.teamId || '');
      if (!teamId || !run) return Response.json({ ok: true, rating: null, history: [], predictions: [] });
      const [[rating], history, home, away] = await Promise.all([
        db.TeamRating.filter({ season: run.season, teamId }, 'rank', 1),
        db.RatingHistory.filter({ season: run.season, teamId }, 'day', 400),
        db.Prediction.filter({ season: run.season, homeTeamId: teamId }, 'date', 100),
        db.Prediction.filter({ season: run.season, awayTeamId: teamId }, 'date', 100),
      ]);
      return Response.json({ ok: true, rating: rating || null, history, predictions: [...home, ...away].sort((a, b) => a.date.localeCompare(b.date)) });
    }
    if (body.action === 'day') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.day || ''))) return fail(400, 'day must be YYYY-MM-DD');
      return Response.json({ ok: true, predictions: await db.Prediction.filter({ gameDay: body.day }, 'date', 500) });
    }
    return fail(400, `Unknown action "${body.action}"`);
  } catch (error) {
    return fail(500, String(error?.message || error));
  }
}
