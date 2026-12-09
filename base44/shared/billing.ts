// HoopMetrics: paid passes (Pro access). Plain JavaScript.
//
// Passes are one-time payments, not auto-renewing subscriptions: a 7-day pass, a 30-day pass and a
// season pass. One-time payments can always be verified with listPurchases(checkout_id), so access
// never depends on renewal webhooks arriving. Passes stack: buying while one is active extends it.
//
// Prices come from the BillingSettings entity (admins only can change it), never from the browser.

export const PLANS = {
  week: { label: '7-Day Pass', days: 7, priceKey: 'weekPrice', defaultPrice: 499 },
  month: { label: '30-Day Pass', days: 30, priceKey: 'monthPrice', defaultPrice: 999 },
  season: { label: 'Season Pass', days: null, priceKey: 'seasonPrice', defaultPrice: 2999 },
};

const DAY = 86400000;

export async function getBillingSettings(db) {
  const [s = {}] = await db.BillingSettings.list('-created_date', 1);
  const cents = (v, d) => (Number.isInteger(Number(v)) && Number(v) >= 50 ? Number(v) : d);
  return {
    id: s.id || null,
    salesOpen: s.salesOpen !== false,
    currency: (s.currency || 'usd').toLowerCase(),
    weekPrice: cents(s.weekPrice, PLANS.week.defaultPrice),
    monthPrice: cents(s.monthPrice, PLANS.month.defaultPrice),
    seasonPrice: cents(s.seasonPrice, PLANS.season.defaultPrice),
    seasonPassEnd: /^\d{2}-\d{2}$/.test(s.seasonPassEnd || '') ? s.seasonPassEnd : '04-30', // MM-DD
    freeTopN: Number(s.freeTopN) > 0 ? Number(s.freeTopN) : 25,
    topPicks: s.topPicks === 0 || s.topPicks === '0' ? 0 : Number(s.topPicks) > 0 ? Math.min(10, Number(s.topPicks)) : 3,
    topPickMaxProb: Number(s.topPickMaxProb) >= 0.5 && Number(s.topPickMaxProb) <= 1 ? Number(s.topPickMaxProb) : 0.85,
  };
}

/** Public price list for the Pricing page. */
export function priceList(settings) {
  return Object.entries(PLANS).map(([id, p]) => ({ id, label: p.label, days: p.days, amount: settings[p.priceKey], currency: settings.currency }));
}

/** End of the season pass bought at `from` (ms): the next MM-DD at 23:59:59 UTC. */
export function seasonEnd(from, mmdd = '04-30') {
  const d = new Date(from);
  let end = Date.parse(`${d.getUTCFullYear()}-${mmdd}T23:59:59Z`);
  // Bought after the season ended (May to October): the pass covers the coming season.
  if (end < from) end = Date.parse(`${d.getUTCFullYear() + 1}-${mmdd}T23:59:59Z`);
  return end;
}

/** Expiry for a pass starting at `start` (ms). */
export function passExpiry(plan, start, settings) {
  const p = PLANS[plan];
  if (!p) throw new Error('Unknown plan');
  return p.days ? start + p.days * DAY : seasonEnd(start, settings.seasonPassEnd);
}

/** Active passes for a user, newest expiry first. */
export async function activePasses(db, userId, now = Date.now()) {
  const rows = await db.Pass.filter({ userId, status: 'active' }, '-expiresAt', 50);
  return rows.filter((p) => Date.parse(p.expiresAt) > now);
}

/** { pro, admin, plan, expiresAt } for a signed-in user (or null user). Admins always have Pro. */
export async function getAccess(db, user, now = Date.now()) {
  if (!user) return { pro: false, admin: false, plan: null, expiresAt: null };
  if (user.role === 'admin') return { pro: true, admin: true, plan: 'admin', expiresAt: null };
  const [best] = await activePasses(db, user.id, now);
  return best ? { pro: true, admin: false, plan: best.plan, expiresAt: best.expiresAt } : { pro: false, admin: false, plan: null, expiresAt: null };
}

/** When a new pass should start: now, or when the user's current access runs out (passes stack). */
async function stackStart(db, userId, now) {
  const [best] = await activePasses(db, userId, now);
  return best ? Math.max(now, Date.parse(best.expiresAt)) : now;
}

/** Create a checkout for `plan`. Returns { url }. */
export async function startCheckout(sr, user, plan, origin) {
  const db = sr.entities;
  const s = await getBillingSettings(db);
  if (!s.salesOpen) throw Object.assign(new Error('Passes are not on sale right now.'), { status: 400 });
  const p = PLANS[plan];
  if (!p) throw Object.assign(new Error('Unknown plan'), { status: 400 });
  const amount = s[p.priceKey];
  const pass = await db.Pass.create({ userId: user.id, email: user.email, plan, status: 'pending', amount, currency: s.currency, source: 'checkout' });
  const checkout = await sr.payments.createCheckout({
    items: [{ name: `HoopMetrics Pro: ${p.label}`, amount, quantity: 1 }],
    currency: s.currency,
    success_path: '/account?paid=1',
    cancel_path: '/pricing',
    buyer: user.email ? { email: user.email } : undefined,
    metadata: { pass_id: pass.id, user_id: user.id, plan },
    idempotency_key: `pass-${pass.id}`,
  });
  await db.Pass.update(pass.id, { checkoutId: checkout.checkout_id });
  if (!checkout.redirect_url) throw new Error('The payment provider did not return a checkout page. HoopMetrics needs Stripe or Base44 Payments (PayPal is not supported).');
  return { url: checkout.redirect_url, checkoutId: checkout.checkout_id };
}

/**
 * Check the user's pending passes with the payment provider and activate the paid ones.
 * Safe to call any number of times. Returns the number activated.
 */
export async function confirmPending(sr, user, now = Date.now(), maxAgeDays = 14) {
  const db = sr.entities;
  const pending = (await db.Pass.filter({ userId: user.id, status: 'pending' }, '-created_date', 10))
    .filter((p) => p.checkoutId && now - Date.parse(p.created_date || new Date(now).toISOString()) < maxAgeDays * DAY);
  let activated = 0;
  for (const pass of pending) {
    if (await activateIfPaid(sr, pass, now)) activated++;
  }
  return activated;
}

/** Activate one pending pass if the provider says its checkout is paid and it belongs to the pass's user. */
export async function activateIfPaid(sr, pass, now = Date.now()) {
  const db = sr.entities;
  const { items } = await sr.payments.listPurchases({ checkout_id: pass.checkoutId, limit: 5 });
  const purchase = (items || []).find((x) => x.checkout_id === pass.checkoutId);
  if (!purchase || purchase.status !== 'paid') return false;
  // The purchase must be the one created for this pass (metadata is service-role only, so it can't be faked by a buyer).
  if (purchase.metadata?.pass_id && purchase.metadata.pass_id !== pass.id) return false;
  // Re-read so two parallel confirmations don't both activate (and double-stack) it.
  const fresh = await db.Pass.get(pass.id);
  if (fresh.status !== 'pending') return false;
  const s = await getBillingSettings(db);
  const start = await stackStart(db, pass.userId, now);
  await db.Pass.update(pass.id, {
    status: 'active',
    startsAt: new Date(start).toISOString(),
    expiresAt: new Date(passExpiry(pass.plan, start, s)).toISOString(),
    paymentId: purchase.payment_id || null,
    amount: purchase.amount_total ?? pass.amount,
    currency: purchase.currency || pass.currency,
    paidAt: new Date(now).toISOString(),
  });
  return true;
}

/** Admin: give someone free Pro for `days` days (or a season pass when days is empty). */
export async function grantPass(db, email, days, note = '') {
  const users = await db.User.filter({ email: String(email || '').trim().toLowerCase() }, '-created_date', 1).catch(() => []);
  const user = users[0] || (await db.User.filter({ email: String(email || '').trim() }, '-created_date', 1).catch(() => []))[0];
  if (!user) throw Object.assign(new Error('No user with that email has signed up yet. Ask them to sign in to the app once first.'), { status: 404 });
  const s = await getBillingSettings(db);
  const now = Date.now();
  const start = await stackStart(db, user.id, now);
  const end = Number(days) > 0 ? start + Number(days) * DAY : seasonEnd(start, s.seasonPassEnd);
  return db.Pass.create({
    userId: user.id, email: user.email, plan: 'comp', status: 'active', source: 'admin', amount: 0, currency: s.currency, note,
    startsAt: new Date(start).toISOString(), expiresAt: new Date(end).toISOString(),
  });
}

/** Admin: end every active pass for an email now. */
export async function revokePasses(db, email) {
  const rows = (await db.Pass.filter({ email: String(email || '').trim() }, '-created_date', 100)).filter((p) => p.status === 'active');
  for (const p of rows) await db.Pass.update(p.id, { status: 'revoked', expiresAt: new Date().toISOString() });
  return rows.length;
}

/**
 * Payment event from the optional "Payment Events" workflow (see base44-optional/).
 * payment_succeeded activates the matching pass (a backup for the Account page check);
 * payment_refunded ends it.
 */
export async function handlePaymentEvent(sr, ev) {
  const db = sr.entities;
  const type = ev?.event_type;
  if (type === 'payment_succeeded' && ev.checkout_id) {
    const [pass] = await db.Pass.filter({ checkoutId: ev.checkout_id }, '-created_date', 1);
    if (!pass) return { matched: false };
    return { matched: true, activated: pass.status === 'pending' ? await activateIfPaid(sr, pass) : false };
  }
  if (type === 'payment_refunded') {
    let rows = [];
    if (ev.payment_id) rows = await db.Pass.filter({ paymentId: ev.payment_id }, '-created_date', 5);
    if (!rows.length && ev.checkout_id) rows = await db.Pass.filter({ checkoutId: ev.checkout_id }, '-created_date', 5);
    for (const p of rows) if (p.status !== 'refunded') await db.Pass.update(p.id, { status: 'refunded', expiresAt: new Date().toISOString() });
    return { matched: rows.length > 0, refunded: rows.length };
  }
  return { ignored: type || 'unknown' };
}

/** Admin: sales summary. */
export async function salesSummary(db) {
  const rows = await db.Pass.filter({}, '-created_date', 2000);
  const now = Date.now();
  const paid = rows.filter((p) => p.source === 'checkout' && ['active', 'expired', 'revoked'].includes(p.status) && p.paidAt);
  const by = (f) => paid.reduce((m, p) => ((m[f(p)] = (m[f(p)] || 0) + (p.amount || 0)), m), {});
  return {
    activePro: new Set(rows.filter((p) => p.status === 'active' && Date.parse(p.expiresAt) > now).map((p) => p.userId)).size,
    passesSold: paid.length,
    revenue: paid.reduce((s, p) => s + (p.amount || 0), 0),
    revenueByPlan: by((p) => p.plan),
    revenueByMonth: by((p) => p.paidAt.slice(0, 7)),
    refunded: rows.filter((p) => p.status === 'refunded').length,
    recent: rows.slice(0, 25).map(({ id, email, plan, status, amount, currency, paidAt, expiresAt, created_date, source }) => ({ id, email, plan, status, amount, currency, paidAt, expiresAt, created_date, source })),
  };
}
