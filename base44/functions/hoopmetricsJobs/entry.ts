/**
 * hoopmetricsJobs: imports games from ESPN, rebuilds ratings, makes and grades predictions.
 * Admins only. The Admin page and the scheduled workflows call it (workflows run as the app's admin).
 *
 * Body: { action: 'daily' | 'refresh' | 'import' | 'rate' | 'predict' | 'grade' | 'backtest' | 'status', ...options }
 * See base44/shared/jobs.ts for each action's options.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { runJob } from '../../shared/jobs.ts';

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e?.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Please sign in' }, { status: 401 });
    if (user.role !== 'admin') return Response.json({ error: 'Admins only' }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    const result = await runJob(base44.asServiceRole.entities, body || {});
    return Response.json({ ok: true, action: body?.action || 'daily', result });
  } catch (error) {
    const status = error?.status === 400 ? 400 : 500;
    return Response.json({ ok: false, error: String(error?.message || error) }, { status });
  }
}
