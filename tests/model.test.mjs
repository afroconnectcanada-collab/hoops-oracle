// The frontend matchup formula (src/lib/model.js) must match the backend engine exactly,
// and the engine must pass basic sanity checks on real games.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeRatings, predict } from '../base44/shared/ratingEngine.ts';
import { predictMatchup, spread, moneyline } from '../src/lib/model.js';

const games = JSON.parse(fs.readFileSync(new URL('./fixtures/games-2026-11-02_12-08.json', import.meta.url)));
const R = computeRatings(games);

test('engine sanity', () => {
  assert.ok(R.meta.converged);
  const avg = R.teams.reduce((s, t) => s + t.adjO, 0) / R.teams.length;
  assert.ok(Math.abs(avg - R.meta.avgO) < 0.01, 'AdjO averages to league average');
  for (const t of R.teams) assert.ok(Math.abs(t.adjEM - (t.adjO - t.adjD)) < 1e-9);
  assert.deepEqual(R.teams.map((t) => t.rank), R.teams.map((_, i) => i + 1));
  const a = R.teams[0].teamId, b = R.teams[40].teamId;
  const n1 = predict(R, a, b, 'neutral'), n2 = predict(R, b, a, 'neutral');
  assert.ok(Math.abs(n1.margin + n2.margin) < 1e-9, 'neutral site is symmetric');
  assert.ok(predict(R, a, b, 'home').margin > n1.margin && n1.margin > predict(R, a, b, 'away').margin, 'home court helps');
});

test('frontend formula matches engine', () => {
  for (const [i, j] of [[0, 1], [3, 200], [150, 20], [364, 0]]) {
    const A = R.teams[i], B = R.teams[j];
    for (const loc of ['home', 'away', 'neutral']) {
      const e = predict(R, A.teamId, B.teamId, loc, 12);
      const f = predictMatchup(A, B, R.meta, loc, 12);
      for (const k of ['ptsA', 'ptsB', 'margin', 'total', 'tempo', 'winProbA']) assert.ok(Math.abs(e[k] - f[k]) < 1e-9, `${k} ${loc}`);
    }
  }
});

test('display helpers', () => {
  assert.equal(spread(6.54), '-6.5');
  assert.equal(spread(-3), '+3.0');
  assert.equal(moneyline(0.75), '-300');
  assert.equal(moneyline(0.25), '+300');
});
