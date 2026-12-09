// In-memory stand-in for base44.asServiceRole.entities (the subset HoopMetrics uses).
let nextId = 1;
const match = (row, q) => Object.entries(q || {}).every(([k, v]) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    if ('$in' in v) return v.$in.includes(row[k]);
    if ('$gte' in v) return row[k] >= v.$gte;
    return false;
  }
  return row[k] === v;
});
const sorter = (sort) => {
  if (!sort) return () => 0;
  const desc = sort.startsWith('-');
  const key = sort.replace(/^-/, '');
  return (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) * (desc ? -1 : 1);
};
export function makeEntity() {
  const rows = [];
  const e = {
    rows,
    async filter(q, sort, limit = 5000, skip = 0) { return rows.filter((r) => match(r, q)).sort(sorter(sort)).slice(skip, skip + limit).map((r) => ({ ...r })); },
    async list(sort, limit, skip) { return e.filter({}, sort, limit, skip); },
    async create(d) { const r = { ...d, id: String(nextId++), created_date: new Date(Date.now() + nextId).toISOString() }; rows.push(r); return { ...r }; },
    async bulkCreate(arr) { if (arr.length > 500) throw new Error('bulkCreate over 500'); return Promise.all(arr.map((d) => e.create(d))); },
    async update(id, d) { const r = rows.find((x) => x.id === id); if (!r) throw Object.assign(new Error('not found'), { status: 404 }); Object.assign(r, d); return { ...r }; },
    async bulkUpdate(arr) { if (arr.length > 500) throw new Error('bulkUpdate over 500'); return Promise.all(arr.map(({ id, ...d }) => e.update(id, d))); },
    async get(id) { const r = rows.find((x) => x.id === id); if (!r) throw Object.assign(new Error('not found'), { status: 404 }); return { ...r }; },
    async delete(id) { const i = rows.findIndex((x) => x.id === id); if (i >= 0) rows.splice(i, 1); return { success: true }; },
    async count(q) { return rows.filter((r) => match(r, q)).length; },
  };
  return e;
}
export function makeDb() {
  const names = ['Team', 'Game', 'TeamRating', 'RatingHistory', 'RatingRun', 'Prediction', 'BacktestRun', 'ModelSettings', 'JobLog',
    'PublicRanking', 'PublicPick', 'Pass', 'BillingSettings', 'User'];
  return Object.fromEntries(names.map((n) => [n, makeEntity()]));
}

/** Stand-in for base44.asServiceRole.payments. Mark a checkout paid with payments.pay(checkoutId). */
export function makePayments() {
  const checkouts = new Map();
  let n = 1;
  return {
    checkouts,
    async createCheckout(params) {
      const id = `cs_test_${n++}`;
      checkouts.set(id, { params, status: 'pending' });
      return { checkout_id: id, currency: params.currency, amount_total: params.items[0].amount, redirect_url: `https://pay.example/${id}`, embedded: null };
    },
    async listPurchases({ checkout_id }) {
      const c = checkouts.get(checkout_id);
      if (!c) return { items: [], next_cursor: null };
      return { items: [{ checkout_id, status: c.status, amount_total: c.params.items[0].amount, currency: c.params.currency, metadata: c.params.metadata, payment_id: `pi_${checkout_id}` }], next_cursor: null };
    },
    pay(id) { checkouts.get(id).status = 'paid'; },
  };
}
