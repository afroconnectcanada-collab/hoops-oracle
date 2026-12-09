import { useMemo, useState } from 'react';
import { Play, RefreshCw, Save, Search, Check, AlertTriangle } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { clearCache, getTeams, todayET } from '@/lib/data';
import { Async, PageHead, Spinner, useAsync } from '@/components/ui';

const job = async (action, extra = {}) => {
  const res = await base44.functions.invoke('hoopmetricsJobs', { action, ...extra });
  if (res.data?.ok === false) throw new Error(res.data.error || 'Job failed');
  return res.data?.result;
};
const addDays = (day, n) => {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const seasonStartGuess = () => {
  const [y, m] = todayET().split('-').map(Number);
  return `${m >= 7 ? y : y - 1}-11-01`;
};
const errText = (e) => e?.response?.data?.error || e?.message || String(e);

export default function Admin() {
  const status = useAsync(() => job('status'), []);
  const [busy, setBusy] = useState(null);
  const [lines, setLines] = useState([]);
  const say = (text, tone = '') => setLines((l) => [...l, { text, tone, t: new Date().toLocaleTimeString() }]);

  const run = async (label, fn) => {
    setBusy(label);
    try {
      await fn();
      clearCache();
      status.reload();
    } catch (e) {
      say(`${label} failed: ${errText(e)}`, 'bad');
    } finally {
      setBusy(null);
    }
  };
  const one = (label, action, extra) =>
    run(label, async () => {
      say(`${label}…`);
      const r = await job(action, extra);
      say(`${label} done: ${JSON.stringify(r)}`, 'good');
    });

  const [from, setFrom] = useState(seasonStartGuess());
  const [to, setTo] = useState(todayET());
  const importRange = () =>
    run('Season setup', async () => {
      const chunks = [];
      for (let d = from; d <= to; d = addDays(d, 3)) chunks.push([d, addDays(d, 2) < to ? addDays(d, 2) : to]);
      say(`Importing ${from} to ${to} in ${chunks.length} steps. Keep this page open.`);
      let total = 0;
      for (let i = 0; i < chunks.length; i++) {
        const [s, e] = chunks[i];
        let r;
        for (let attempt = 1; ; attempt++) {
          try {
            r = await job('import', { startDate: s, endDate: e });
            break;
          } catch (err) {
            if (attempt >= 3) throw err;
            say(`${s}…${e} failed (${errText(err)}), retrying`, 'bad');
          }
        }
        total += r.created;
        say(`Step ${i + 1}/${chunks.length}: ${s} to ${e}, ${r.created} new games (${total} so far)`);
      }
      say('Rebuilding ratings…');
      say(`Ratings: ${JSON.stringify(await job('rate'))}`, 'good');
      say(`Predictions: ${JSON.stringify(await job('predict'))}`, 'good');
      say(`Grading: ${JSON.stringify(await job('grade'))}`, 'good');
      say('Running the backtest (can take a minute)…');
      say(`Backtest: ${JSON.stringify(await job('backtest'))}`, 'good');
      say('Season setup complete.', 'good');
    });

  return (
    <div className="space-y-6">
      <PageHead title="Admin" sub="Data jobs, team names and model settings. Scheduled runs happen automatically (Base44 → Workflows)." />

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="card p-5 space-y-3">
          <div className="h2">Status</div>
          <Async state={status}>
            {(s) => (
              <dl className="grid grid-cols-2 gap-y-1 text-sm">
                <dt className="text-muted">Season</dt><dd>{s.season}</dd>
                <dt className="text-muted">Teams</dt><dd>{s.teams}</dd>
                <dt className="text-muted">Games imported</dt><dd>{s.games.toLocaleString()}</dd>
                <dt className="text-muted">Game dates</dt><dd>{s.firstGameDay ? `${s.firstGameDay} to ${s.lastGameDay}` : 'none yet'}</dd>
                <dt className="text-muted">Current ratings</dt><dd>{s.currentRun ? `through ${s.currentRun.day || s.currentRun.asOf.slice(0, 10)} (${s.currentRun.games} games)` : 'none yet'}</dd>
              </dl>
            )}
          </Async>
        </div>

        <div className="card p-5 space-y-3">
          <div className="h2">Set up or catch up the season</div>
          <p className="text-sm text-muted">Imports every game in the date range (3 days per step), then rebuilds ratings, predicts, grades and runs the backtest. A full season to date takes several minutes.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label><span className="label">From</span><input type="date" className="input mt-1" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label><span className="label">To</span><input type="date" className="input mt-1" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <button className="btn-primary" disabled={!!busy || !from || !to || from > to} onClick={importRange}>
              {busy === 'Season setup' ? <Spinner size={16} className="!text-white" /> : <Play size={16} />} Run
            </button>
          </div>
        </div>
      </div>

      <div className="card p-5 space-y-3">
        <div className="h2">Run a job now</div>
        <div className="flex flex-wrap gap-2">
          {[
            ['Daily update', 'daily'],
            ['Game-day refresh', 'refresh'],
            ['Rebuild ratings', 'rate'],
            ['Predict next days', 'predict'],
            ['Grade finished games', 'grade'],
            ['Run backtest', 'backtest'],
          ].map(([label, action]) => (
            <button key={action} className="btn-outline" disabled={!!busy} onClick={() => one(label, action)}>
              {busy === label ? <Spinner size={16} /> : <RefreshCw size={16} />} {label}
            </button>
          ))}
        </div>
        {lines.length > 0 && (
          <div className="bg-panel2 rounded-lg p-3 max-h-72 overflow-y-auto text-xs font-mono space-y-1">
            {lines.map((l, i) => (
              <div key={i} className={l.tone === 'bad' ? 'text-bad' : l.tone === 'good' ? 'text-good' : ''}>
                <span className="text-muted">{l.t}</span> {l.text}
              </div>
            ))}
          </div>
        )}
      </div>

      <Settings />
      <TeamNames />

      <div className="card p-5 space-y-2">
        <div className="h2">Recent job log</div>
        <Async state={status}>
          {(s) =>
            s.logs?.length ? (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>When</th><th>Job</th><th>Result</th></tr></thead>
                  <tbody>
                    {s.logs.map((l) => (
                      <tr key={l.id}>
                        <td>{new Date(l.created_date).toLocaleString()}</td>
                        <td>{l.ok ? <Check size={14} className="inline text-good" /> : <AlertTriangle size={14} className="inline text-bad" />} {l.action}</td>
                        <td className="text-xs text-muted max-w-xl truncate" title={l.details}>{l.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-muted">No jobs have run yet.</p>
            )
          }
        </Async>
      </div>
    </div>
  );
}

const SETTINGS = [
  ['sigma', 'Win-probability spread (sigma)', 12, 'Std. deviation of the final margin in points. The backtest suggests the best value.'],
  ['homeCourtFactor', 'Home-court factor', 1.014, '1.014 ≈ 3 points. Applied to efficiency.'],
  ['shrinkGames', 'Early-season smoothing (games)', 2, 'League-average games blended into every team.'],
  ['blowoutCap', 'Blowout cap (pts per 100 poss.)', 30, 'Limits how far one game can move a rating.'],
  ['recentGames', 'Recent form window (games)', 5, ''],
  ['recencyHalfLifeDays', 'Recency half-life (days)', '', 'Blank = all games count equally. E.g. 60 weights recent games more.'],
  ['predictDays', 'Days ahead to predict', 3, '1 to 7'],
];

function Settings() {
  const state = useAsync(async () => (await base44.entities.ModelSettings.list('-created_date', 1))[0] || null, []);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState('');
  const current = form || state.data || {};
  const save = async () => {
    const data = Object.fromEntries(SETTINGS.map(([k]) => [k, current[k] === '' || current[k] == null ? null : Number(current[k])]));
    if (state.data?.id) await base44.entities.ModelSettings.update(state.data.id, data);
    else await base44.entities.ModelSettings.create(data);
    setMsg('Saved. Rebuild ratings and run the backtest to apply.');
    state.reload();
    setForm(null);
  };
  return (
    <div className="card p-5 space-y-3">
      <div className="h2">Model settings</div>
      <p className="text-sm text-muted">Leave a field blank to use the tested default. Changes apply from the next ratings rebuild; check the effect with a backtest.</p>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {SETTINGS.map(([k, label, def, help]) => (
          <label key={k} className="block">
            <span className="label">{label}</span>
            <input type="number" step="any" className="input mt-1" placeholder={def === '' ? 'off' : String(def)} value={current[k] ?? ''} onChange={(e) => setForm({ ...current, [k]: e.target.value })} />
            {help && <span className="text-xs text-muted">{help}</span>}
          </label>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button className="btn-primary" onClick={() => save().catch((e) => setMsg(errText(e)))}><Save size={16} /> Save settings</button>
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>
    </div>
  );
}

function TeamNames() {
  const state = useAsync(getTeams, []);
  const [q, setQ] = useState('');
  const [edits, setEdits] = useState({});
  const [saved, setSaved] = useState({});
  const rows = useMemo(() => {
    const all = [...(state.data?.values() || [])].sort((a, b) => a.name.localeCompare(b.name));
    const s = q.trim().toLowerCase();
    return (s ? all.filter((t) => [t.name, t.displayName, t.abbreviation, t.conference].some((v) => v?.toLowerCase().includes(s))) : all).slice(0, 60);
  }, [state.data, q]);
  const save = async (t) => {
    const e = edits[t.id] || {};
    await base44.entities.Team.update(t.id, e);
    Object.assign(t, e);
    clearCache();
    setSaved((s) => ({ ...s, [t.id]: true }));
    setEdits((x) => ({ ...x, [t.id]: undefined }));
  };
  return (
    <div className="card p-5 space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <div className="h2">Team names</div>
          <p className="text-sm text-muted">Change the name shown across the app (for example to match TeamRankings), add a conference, or hide a team.</p>
        </div>
        <label className="relative ml-auto">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input className="input pl-9 w-60" placeholder="Search teams" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>
      <Async state={state}>
        {() => (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>ESPN name</th><th>Display name</th><th>Conference</th><th>Show</th><th></th></tr></thead>
              <tbody>
                {rows.map((t) => {
                  const e = edits[t.id] || {};
                  const v = (k) => (k in e ? e[k] : t[k] ?? '');
                  const set = (k, val) => setEdits((x) => ({ ...x, [t.id]: { ...x[t.id], [k]: val } }));
                  return (
                    <tr key={t.id}>
                      <td>{t.name}</td>
                      <td><input className="input h-8 w-48" value={v('displayName')} onChange={(ev) => set('displayName', ev.target.value)} /></td>
                      <td><input className="input h-8 w-32" value={v('conference')} onChange={(ev) => set('conference', ev.target.value)} /></td>
                      <td><input type="checkbox" checked={v('active') !== false} onChange={(ev) => set('active', ev.target.checked)} /></td>
                      <td>
                        {edits[t.id] ? (
                          <button className="btn-outline h-8" onClick={() => save(t).catch((err) => alert(errText(err)))}>Save</button>
                        ) : saved[t.id] ? (
                          <Check size={16} className="text-good" />
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 60 && <p className="text-xs text-muted mt-2">Showing the first 60. Search to find others.</p>}
          </div>
        )}
      </Async>
    </div>
  );
}
