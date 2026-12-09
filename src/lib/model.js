// Matchup prediction, the same formula as base44/shared/ratingEngine.ts (tests/model.test.mjs checks they agree).
// Kept separate because frontend code must not import from base44/.

export function normCdf(x) {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/**
 * A, B: TeamRating rows ({ adjO, adjD, adjT }). meta: { avgO, avgT, hca } from the current RatingRun.
 * loc: 'home' (A at home), 'away' (A on the road) or 'neutral'.
 */
export function predictMatchup(A, B, meta, loc = 'neutral', sigma = 12) {
  if (!A || !B || !meta) return null;
  const { avgO, avgT, hca } = meta;
  const f = loc === 'home' ? hca : loc === 'away' ? 1 / hca : 1;
  const tempo = (A.adjT * B.adjT) / avgT;
  const ptsA = (((A.adjO * B.adjD) / avgO) * f * tempo) / 100;
  const ptsB = (((B.adjO * A.adjD) / avgO / f) * tempo) / 100;
  const margin = ptsA - ptsB;
  const winProbA = normCdf(margin / sigma);
  return { tempo, ptsA, ptsB, margin, total: ptsA + ptsB, winProbA, winProbB: 1 - winProbA };
}

/** Point spread written the sportsbook way from the favourite's side, e.g. -6.5. */
export const spread = (margin) => (margin === 0 ? 'PK' : `${margin > 0 ? '-' : '+'}${Math.abs(margin).toFixed(1)}`);

/** Fair moneyline from a win probability, e.g. 0.75 -> -300, 0.25 -> +300. */
export function moneyline(p) {
  if (!(p > 0 && p < 1)) return '';
  return p >= 0.5 ? `-${Math.round((100 * p) / (1 - p))}` : `+${Math.round((100 * (1 - p)) / p)}`;
}

export const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '–');
export const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '–');
export const signed = (x, d = 1) => (Number.isFinite(x) ? `${x > 0 ? '+' : ''}${x.toFixed(d)}` : '–');
export const pct = (x, d = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : '–');
