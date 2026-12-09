import { getCurrentRun, getGraded, getLatestBacktest } from '@/lib/data';
import { f2, pct } from '@/lib/model';
import { Async, Empty, LineChart, PageHead, Stat, useAsync } from '@/components/ui';

function summarize(preds) {
  const n = preds.length;
  if (!n) return null;
  const mean = (f) => preds.reduce((s, p) => s + f(p), 0) / n;
  const buckets = Array.from({ length: 5 }, (_, i) => ({ lo: 50 + i * 10, n: 0, p: 0, w: 0 }));
  for (const p of preds) {
    const homeWon = p.actualHome > p.actualAway;
    const fav = Math.max(p.winProbHome, 1 - p.winProbHome);
    const favWon = p.winProbHome >= 0.5 ? homeWon : !homeWon;
    const b = buckets[Math.min(4, Math.floor((fav * 100 - 50) / 10))];
    b.n++; b.p += fav; b.w += favWon ? 1 : 0;
  }
  // Weekly accuracy trend
  const weeks = new Map();
  for (const p of preds) {
    const d = new Date(p.gameDay + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); // Monday
    const k = d.toISOString().slice(0, 10);
    const w = weeks.get(k) || { n: 0, c: 0 };
    w.n++; w.c += p.correctWinner ? 1 : 0;
    weeks.set(k, w);
  }
  return {
    n,
    accuracy: mean((p) => (p.correctWinner ? 1 : 0)),
    marginMAE: mean((p) => Math.abs(p.marginError)),
    totalMAE: mean((p) => Math.abs(p.totalError)),
    brier: mean((p) => p.brier),
    bias: mean((p) => p.marginError),
    calibration: buckets.filter((b) => b.n).map((b) => ({ range: `${b.lo}-${b.lo + 10}%`, games: b.n, avgPredicted: b.p / b.n, actualWinRate: b.w / b.n })),
    weekly: [...weeks.entries()].sort().map(([k, w]) => ({ x: k.slice(5), y: w.c / w.n, n: w.n })),
  };
}

function Calibration({ rows }) {
  return (
    <table className="tbl">
      <thead><tr><th>Favourite's win chance</th><th className="text-right">Games</th><th className="text-right">Predicted</th><th className="text-right">Actually won</th><th className="w-1/3"></th></tr></thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.range}>
            <td>{c.range}</td>
            <td className="text-right">{c.games}</td>
            <td className="text-right">{pct(c.avgPredicted)}</td>
            <td className="text-right font-semibold">{pct(c.actualWinRate)}</td>
            <td>
              <div className="relative h-2 rounded-full bg-panel2">
                <div className="absolute inset-y-0 left-0 rounded-full bg-brand" style={{ width: `${c.actualWinRate * 100}%` }} />
                <div className="absolute -top-1 -bottom-1 w-0.5 bg-ink" style={{ left: `${c.avgPredicted * 100}%` }} title="Predicted" />
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

async function load() {
  const run = await getCurrentRun();
  const [graded, bt] = await Promise.all([run ? getGraded(run.season) : [], getLatestBacktest()]);
  return { live: summarize(graded), top: summarize(graded.filter((p) => p.topPickRank)), bt };
}

export default function Accuracy() {
  const state = useAsync(load, []);
  return (
    <div>
      <PageHead title="Prediction Accuracy" sub="Every prediction is saved before tip-off and graded after the final buzzer. Nothing is edited afterwards." />
      <Async state={state}>
        {({ live, top, bt }) => (
          <div className="space-y-8">
            {top && (
              <section className="space-y-3">
                <h2 className="h2">Pro Top Picks record</h2>
                <p className="text-muted text-sm max-w-3xl">Each day's Top Picks are hidden from free visitors until the games finish, then published here, wins and losses alike.</p>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <Stat label="Top Picks record" value={`${Math.round(top.accuracy * top.n)}-${top.n - Math.round(top.accuracy * top.n)}`} sub={`${pct(top.accuracy, 1)} winners`} tone={top.accuracy >= 0.6 ? 'good' : ''} />
                  <Stat label="Margin error (avg)" value={top.marginMAE.toFixed(1)} sub="points" />
                  <Stat label="Total error (avg)" value={top.totalMAE.toFixed(1)} sub="points" />
                  <Stat label="Games" value={top.n} />
                </div>
              </section>
            )}
            <section className="space-y-3">
              <h2 className="h2">Live record this season</h2>
              {!live ? (
                <Empty title="No graded games yet" text="Results appear here once predicted games have finished." />
              ) : (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <Stat label="Winners picked" value={pct(live.accuracy, 1)} sub={`${live.n.toLocaleString()} games`} />
                    <Stat label="Margin error (avg)" value={live.marginMAE.toFixed(1)} sub={`points · bias ${live.bias > 0 ? '+' : ''}${live.bias.toFixed(1)}`} />
                    <Stat label="Total error (avg)" value={live.totalMAE.toFixed(1)} sub="points" />
                    <Stat label="Brier score" value={f2(live.brier)} sub="lower is better · 0.25 = coin flip" />
                  </div>
                  <div className="grid lg:grid-cols-2 gap-3 items-start">
                    <div className="card overflow-x-auto p-2"><Calibration rows={live.calibration} /></div>
                    {live.weekly.length > 1 && (
                      <div className="card p-4">
                        <div className="label mb-2">Winners picked, by week</div>
                        <LineChart points={live.weekly} format={(v) => pct(v)} />
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>

            <section className="space-y-3">
              <h2 className="h2">Walk-forward backtest</h2>
              {!bt?.metrics?.n ? (
                <Empty title="No backtest yet" text="An admin can run one from the Admin page." />
              ) : (
                <>
                  <p className="text-muted text-sm max-w-3xl">
                    Replays the season week by week. Each week, ratings are rebuilt from only the games already played, then used to predict that week's games, so the model never sees a result before predicting it.
                    {' '}Run {new Date(bt.created_date).toLocaleDateString()} on {bt.metrics.n.toLocaleString()} games (both teams with 3+ games played).
                  </p>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <Stat label="Winners picked" value={pct(bt.metrics.straightUpAccuracy, 1)} sub={`Raw efficiency ${pct(bt.metrics.baselineRawAccuracy, 1)} · home team ${pct(bt.metrics.baselineHomeAccuracy, 1)}`} />
                    <Stat label="Margin error (avg)" value={bt.metrics.marginMAE.toFixed(1)} sub={`Raw efficiency ${bt.metrics.baselineRawMarginMAE?.toFixed(1)}`} />
                    <Stat label="Total error (avg)" value={bt.metrics.totalMAE.toFixed(1)} sub="points" />
                    <Stat label="Brier / log loss" value={f2(bt.metrics.brier)} sub={`log loss ${bt.metrics.logLoss?.toFixed(3)} · best sigma ${bt.bestSigma ?? '–'}`} />
                  </div>
                  {bt.metrics.calibration?.length > 0 && (
                    <div className="card overflow-x-auto p-2">
                      <Calibration rows={bt.metrics.calibration.filter((c) => c.games && parseInt(c.range) >= 50)} />
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </Async>
    </div>
  );
}
