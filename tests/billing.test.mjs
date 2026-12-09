// Pro passes: checkout, confirmation, stacking, refunds, admin grants, and the paywall on proData.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeDb, makePayments } from './mockDb.mjs';
import { getAccess, seasonEnd, passExpiry, getBillingSettings } from '../base44/shared/billing.ts';
import { runJob, toPublicPick, assignTopPicks } from '../base44/shared/jobs.ts';

async function loadHandler(name) {
  const src = fs.readFileSync(new URL(`../base44/functions/${name}/entry.ts`, import.meta.url), 'utf8')
    .replace(/import \{ createClientFromRequest \} from 'npm:@base44\/sdk@[\d.]+';/, 'const createClientFromRequest = (r) => globalThis.__client(r);')
    .replace(/'\.\.\/\.\.\/shared\/(\w+)\.ts'/g, (_, f) => JSON.stringify(new URL(`../base44/shared/${f}.ts`, import.meta.url).href));
  const tmp = new URL(`./.${name}.tmp.mjs`, import.meta.url);
  fs.writeFileSync(tmp, src);
  const h = (await import(tmp.href + '?' + Date.now())).default;
  fs.unlinkSync(tmp);
  return h;
}

function setup() {
  const db = makeDb();
  const payments = makePayments();
  const call = (handler) => async (user, body) => {
    globalThis.__client = () => ({
      auth: { me: async () => { if (!user) throw Object.assign(new Error('no'), { status: 401 }); return user; } },
      asServiceRole: { entities: db, payments },
    });
    const res = await handler(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  return { db, payments, call };
}

const alice = { id: 'u1', email: 'alice@example.com', role: 'user' };
const bob = { id: 'u2', email: 'bob@example.com', role: 'user' };
const admin = { id: 'u9', email: 'admin@example.com', role: 'admin' };

test('season pass end date', () => {
  assert.equal(new Date(seasonEnd(Date.parse('2026-12-09T12:00:00Z'))).toISOString().slice(0, 10), '2027-04-30');
  assert.equal(new Date(seasonEnd(Date.parse('2027-03-20T12:00:00Z'))).toISOString().slice(0, 10), '2027-04-30');
  assert.equal(new Date(seasonEnd(Date.parse('2027-06-01T12:00:00Z'))).toISOString().slice(0, 10), '2028-04-30');
  const s = { seasonPassEnd: '04-30' };
  assert.equal(passExpiry('week', 0, s), 7 * 86400000);
});

test('checkout -> pay -> confirm gives Pro; passes stack; prices come from settings', async () => {
  const { db, payments, call } = setup();
  const billing = call(await loadHandler('billing'));
  await db.BillingSettings.create({ monthPrice: 1299, currency: 'cad' });

  const plans = await billing(null, { action: 'plans' });
  assert.equal(plans.status, 200);
  assert.equal(plans.body.plans.find((p) => p.id === 'month').amount, 1299);

  assert.equal((await billing(null, { action: 'checkout', plan: 'month' })).status, 401);
  assert.equal((await billing(alice, { action: 'checkout', plan: 'gold' })).status, 400);

  const co = await billing(alice, { action: 'checkout', plan: 'month', amount: 1 }); // amount from the browser is ignored
  assert.equal(co.status, 200);
  const [checkoutId, c] = [...payments.checkouts.entries()][0];
  assert.equal(c.params.items[0].amount, 1299);
  assert.equal(c.params.currency, 'cad');
  assert.ok(co.body.url.includes(checkoutId));

  // Not paid yet: no access
  let r = await billing(alice, { action: 'confirm' });
  assert.equal(r.body.activated, 0);
  assert.equal(r.body.access.pro, false);

  payments.pay(checkoutId);
  // Bob can't claim Alice's payment
  assert.equal((await billing(bob, { action: 'confirm' })).body.access.pro, false);
  r = await billing(alice, { action: 'confirm' });
  assert.equal(r.body.activated, 1);
  assert.equal(r.body.access.pro, true);
  assert.equal(r.body.access.plan, 'month');
  // Confirming again does nothing more
  assert.equal((await billing(alice, { action: 'confirm' })).body.activated, 0);

  const firstExpiry = Date.parse(r.body.access.expiresAt);
  await billing(alice, { action: 'checkout', plan: 'week' });
  payments.pay([...payments.checkouts.keys()][1]);
  const me = await billing(alice, { action: 'me' }); // 'me' also activates recent paid passes
  assert.equal(me.body.access.pro, true);
  const week = me.body.passes.find((p) => p.plan === 'week');
  assert.equal(Date.parse(week.startsAt), firstExpiry, 'new pass starts when the current one ends');
});

test('refund event ends the pass; admin grant and revoke; admin-only actions', async () => {
  const { db, payments, call } = setup();
  const billing = call(await loadHandler('billing'));
  await billing(alice, { action: 'checkout', plan: 'season' });
  const id = [...payments.checkouts.keys()][0];
  payments.pay(id);
  await billing(alice, { action: 'confirm' });
  assert.equal((await getAccess(db, alice)).pro, true);

  assert.equal((await billing(alice, { action: 'event', event_type: 'payment_refunded', payment_id: `pi_${id}` })).status, 403);
  const ev = await billing(admin, { action: 'event', event_type: 'payment_refunded', payment_id: `pi_${id}` });
  assert.equal(ev.body.refunded, 1);
  assert.equal((await getAccess(db, alice)).pro, false);

  await db.User.create({ id: 'u2', email: 'bob@example.com' });
  db.User.rows[0].id = 'u2';
  assert.equal((await billing(admin, { action: 'grant', email: 'bob@example.com', days: 10 })).status, 200);
  assert.equal((await getAccess(db, bob)).pro, true);
  assert.equal((await billing(admin, { action: 'grant', email: 'nobody@example.com', days: 10 })).status, 404);
  assert.equal((await billing(admin, { action: 'revoke', email: 'bob@example.com' })).body.revoked, 1);
  assert.equal((await getAccess(db, bob)).pro, false);
  const sales = await billing(admin, { action: 'sales' });
  assert.equal(sales.body.passesSold, 0, 'refunded pass is not counted as a sale');
  assert.equal((await billing(bob, { action: 'sales' })).status, 403);
});

test('payment_succeeded event activates a pass even if the buyer never came back', async () => {
  const { db, payments, call } = setup();
  const billing = call(await loadHandler('billing'));
  await billing(alice, { action: 'checkout', plan: 'week' });
  const id = [...payments.checkouts.keys()][0];
  payments.pay(id);
  const ev = await billing(admin, { action: 'event', event_type: 'payment_succeeded', checkout_id: id });
  assert.equal(ev.body.activated, true);
  assert.equal((await getAccess(db, alice)).pro, true);
});

test('expired pass gives no access; admins always have Pro', async () => {
  const { db } = setup();
  await db.Pass.create({ userId: 'u1', plan: 'week', status: 'active', expiresAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await getAccess(db, alice)).pro, false);
  assert.equal((await getAccess(db, admin)).pro, true);
  assert.equal((await getAccess(db, null)).pro, false);
});

test('proData paywall', async () => {
  const { db, call } = setup();
  const pro = call(await loadHandler('proData'));
  await db.RatingRun.create({ season: '2026-27', isCurrent: true });
  await db.TeamRating.create({ season: '2026-27', teamId: '1', rank: 1, adjEM: 30 });
  await db.Prediction.create({ espnId: 'g1', gameDay: '2026-12-10', date: '2026-12-10T23:00:00Z', homeTeamId: '1', awayTeamId: '2', season: '2026-27' });
  assert.equal((await pro(null, { action: 'ratings' })).status, 401);
  assert.equal((await pro(alice, { action: 'ratings' })).status, 402);
  await db.Pass.create({ userId: 'u1', plan: 'week', status: 'active', expiresAt: new Date(Date.now() + 86400000).toISOString() });
  const r = await pro(alice, { action: 'ratings' });
  assert.equal(r.status, 200);
  assert.equal(r.body.rows.length, 1);
  assert.equal((await pro(alice, { action: 'day', day: '2026-12-10' })).body.predictions.length, 1);
  assert.equal((await pro(alice, { action: 'team', teamId: '1' })).body.predictions.length, 1);
  assert.equal((await pro(alice, { action: 'day', day: 'bad' })).status, 400);
});

test('public tables: top N rankings and picks without numbers until graded', async () => {
  const pre = toPublicPick({ espnId: 'g', predMargin: -4, winProbHome: 0.37, homeTeamId: 'h', awayTeamId: 'a', predHome: 70, predAway: 74, graded: false });
  assert.equal(pre.pickTeamId, 'a');
  assert.equal(pre.pickWinProb, 0.63);
  assert.equal(pre.predHome, undefined, 'no projected score before the game');
  const post = toPublicPick({ ...pre, predMargin: -4, winProbHome: 0.37, predHome: 70, predAway: 74, graded: true, actualHome: 80, actualAway: 60, correctWinner: false });
  assert.equal(post.predHome, 70);

  const { db } = setup();
  const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/games-2026-11-02_12-08.json', import.meta.url)));
  for (const g of fixture) {
    const day = new Date(g.date).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    await db.Game.create({ espnId: g.espnId, season: '2026-27', gameDay: day, date: g.date, neutral: g.neutral, status: 'final', homeTeamId: g.homeId, awayTeamId: g.awayId, homeScore: g.homeScore, awayScore: g.awayScore, minutes: g.minutes,
      homeFga: g.homeBox.fga, homeOrb: g.homeBox.orb, homeTo: g.homeBox.to, homeFta: g.homeBox.fta, awayFga: g.awayBox.fga, awayOrb: g.awayBox.orb, awayTo: g.awayBox.to, awayFta: g.awayBox.fta });
  }
  await db.BillingSettings.create({ freeTopN: 10 });
  assert.equal((await getBillingSettings(db)).freeTopN, 10);
  await runJob(db, { action: 'rate' });
  assert.equal(db.PublicRanking.rows.length, 10);
  assert.deepEqual(db.PublicRanking.rows.map((r) => r.rank).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(db.PublicRanking.rows[0].sos, undefined, 'Pro-only fields stay out of the public table');
  db.BillingSettings.rows[0].freeTopN = 5;
  await runJob(db, { action: 'rate' });
  assert.equal(db.PublicRanking.rows.length, 5, 'shrinks when the setting changes');
  // Grading copies results into PublicPick
  const g = fixture[fixture.length - 1];
  await db.Prediction.create({ espnId: g.espnId, season: '2026-27', gameDay: '2026-12-08', date: g.date, homeTeamId: g.homeId, awayTeamId: g.awayId, predHome: 75, predAway: 70, predMargin: 5, predTotal: 145, winProbHome: 0.66, graded: false });
  await runJob(db, { action: 'grade' });
  const pick = db.PublicPick.rows.find((p) => p.espnId === g.espnId);
  assert.equal(pick.graded, true);
  assert.equal(pick.actualHome, g.homeScore);
  const pub = await runJob(db, { action: 'publish' });
  assert.equal(pub.rankings, 5);
});

test('Top 3 Picks: most confident competitive games, hidden from free users until graded', () => {
  const g = (espnId, winProbHome) => ({ espnId, winProbHome, predMargin: winProbHome >= 0.5 ? 3 : -3, homeTeamId: 'h' + espnId, awayTeamId: 'a' + espnId, homeName: 'H', awayName: 'A' });
  const open = [g('1', 0.99), g('2', 0.84), g('3', 0.2), g('4', 0.55), g('5', 0.7), g('6', 0.81)];
  assignTopPicks([], open, { topPicks: 3, topPickMaxProb: 0.85 });
  const ranks = Object.fromEntries(open.map((r) => [r.espnId, r.topPickRank]));
  assert.deepEqual(ranks, { 1: null, 2: 1, 3: 3, 4: null, 5: null, 6: 2 }, '99% mismatch excluded; 84%, 81%, then 80% (away)');

  // Game 2 tipped off as Top Pick #1: it keeps #1, the other slots are refilled from upcoming games.
  const started = { espnId: '2', topPickRank: 1 };
  const later = [g('3', 0.2), g('4', 0.55), g('5', 0.7)];
  assignTopPicks([started, ...later], later, { topPicks: 3, topPickMaxProb: 0.85 });
  assert.deepEqual(later.map((r) => r.topPickRank), [2, null, 3]);

  const pub = toPublicPick({ ...g('9', 0.8), topPickRank: 1, graded: false, gameDay: '2026-12-10', date: 'x' });
  assert.equal(pub.locked, true);
  assert.equal(pub.homeTeamId, null);
  assert.equal(pub.pickTeamId, null);
  assert.equal(pub.pickWinProb, null);
  const revealed = toPublicPick({ ...g('9', 0.8), topPickRank: 1, graded: true, actualHome: 70, actualAway: 60, correctWinner: true });
  assert.equal(revealed.locked, false);
  assert.equal(revealed.topPickRank, 1);
  assert.equal(revealed.pickTeamId, 'h9');
  assignTopPicks([], open, { topPicks: 0 });
  assert.ok(open.every((r) => r.topPickRank === null), 'topPicks 0 turns the feature off');
});
