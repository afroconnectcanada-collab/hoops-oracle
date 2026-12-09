/**
 * billing: HoopMetrics Pro passes.
 *
 * Body: { action, ... }
 *   plans                     anyone          -> { salesOpen, plans: [{ id, label, days, amount, currency }] }
 *   me                        signed in       -> { access, passes }   (also activates any pass paid in the last 2 days)
 *   checkout { plan }         signed in       -> { url }              plan: 'week' | 'month' | 'season'
 *   confirm                   signed in       -> { activated, access }  (Account page calls this after payment)
 *   grant { email, days? }    admin           free Pro (days empty = until the end of the season)
 *   revoke { email }          admin
 *   sales                     admin           sales summary
 *   event { event_type, checkout_id?, payment_id? }  admin (the optional Payment Events workflow)
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import {
  getBillingSettings, priceList, getAccess, startCheckout, confirmPending, grantPass, revokePasses, salesSummary, handlePaymentEvent,
} from '../../shared/billing.ts';

const fail = (status, error) => Response.json({ ok: false, error }, { status });

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const sr = base44.asServiceRole;
    const body = await req.json().catch(() => ({}));
    const action = body?.action;

    if (action === 'plans') {
      const s = await getBillingSettings(sr.entities);
      return Response.json({ ok: true, salesOpen: s.salesOpen, freeTopN: s.freeTopN, plans: priceList(s) });
    }

    const user = await base44.auth.me().catch((e) => (e?.status === 401 || e?.status === 403 ? null : Promise.reject(e)));
    if (!user) return fail(401, 'Please sign in');

    if (action === 'me') {
      await confirmPending(sr, user, Date.now(), 2).catch(() => 0);
      const passes = await sr.entities.Pass.filter({ userId: user.id }, '-created_date', 20);
      return Response.json({
        ok: true,
        access: await getAccess(sr.entities, user),
        passes: passes.filter((p) => p.status !== 'pending').map(({ id, plan, status, startsAt, expiresAt, amount, currency, paidAt }) => ({ id, plan, status, startsAt, expiresAt, amount, currency, paidAt })),
      });
    }
    if (action === 'checkout') {
      const r = await startCheckout(sr, user, body.plan);
      return Response.json({ ok: true, url: r.url });
    }
    if (action === 'confirm') {
      const activated = await confirmPending(sr, user);
      return Response.json({ ok: true, activated, access: await getAccess(sr.entities, user) });
    }

    if (user.role !== 'admin') return fail(403, 'Admins only');
    if (action === 'grant') {
      const p = await grantPass(sr.entities, body.email, body.days, body.note || '');
      return Response.json({ ok: true, expiresAt: p.expiresAt });
    }
    if (action === 'revoke') return Response.json({ ok: true, revoked: await revokePasses(sr.entities, body.email) });
    if (action === 'sales') return Response.json({ ok: true, ...(await salesSummary(sr.entities)) });
    if (action === 'event') return Response.json({ ok: true, ...(await handlePaymentEvent(sr, body)) });
    return fail(400, `Unknown action "${action}"`);
  } catch (error) {
    const status = [400, 404].includes(error?.status) ? error.status : 500;
    return fail(status, String(error?.message || error));
  }
}
