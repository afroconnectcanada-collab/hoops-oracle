import { useMemo, useState } from 'react';
import { Search, ArrowDown, ArrowUp, Download, Lock } from 'lucide-react';
import { getRatings, teamName } from '@/lib/data';
import { useAuth } from '@/hooks/useAuth';
import { AdSlot, UpgradeBanner } from '@/components/monetize';
import { f1, signed } from '@/lib/model';
import { Async, Empty, PageHead, TeamLink, useAsync } from '@/components/ui';

// key, label, higherIsBetter, rank key, formatter, tooltip
const PRO_ONLY = new Set(['sos', 'form', 'luck']);

function downloadCsv(rows) {
  const cols = ['rank', 'team', 'wins', 'losses', 'adjEM', 'adjO', 'adjD', 'adjT', 'sos', 'form', 'luck', 'rankO', 'rankD', 'rankT', 'rankSOS'];
  const esc = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
  const lines = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(c === 'team' ? teamName(r.team, r.teamId) : r[c] ?? '')).join(','))];
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `hoopmetrics-ratings-${new Date().toISOString().slice(0, 10)}.csv` });
  a.click();
  URL.revokeObjectURL(url);
}

const COLS = [
  ['adjEM', 'AdjEM', true, 'rank', signed, 'Adjusted efficiency margin: points per 100 possessions better than an average D1 team'],
  ['adjO', 'AdjO', true, 'rankO', f1, 'Adjusted offense: points scored per 100 possessions vs an average defense'],
  ['adjD', 'AdjD', false, 'rankD', f1, 'Adjusted defense: points allowed per 100 possessions vs an average offense (lower is better)'],
  ['adjT', 'AdjT', true, 'rankT', f1, 'Adjusted tempo: possessions per 40 minutes vs an average opponent'],
  ['sos', 'SOS', true, 'rankSOS', signed, 'Strength of schedule: average AdjEM of opponents played'],
  ['form', 'Form', true, 'rankForm', signed, 'Last 5 games vs season average (adjusted margin)'],
  ['luck', 'Luck', true, 'rankLuck', (v) => signed(v, 3), 'Actual win % minus the win % expected from game-by-game efficiency'],
];

export default function Rankings() {
  const { isPro, loading } = useAuth();
  const state = useAsync(() => (loading ? new Promise(() => {}) : getRatings(isPro)), [isPro, loading]);
  const limited = !!state.data?.limited;
  const cols = limited ? COLS.filter(([k]) => !PRO_ONLY.has(k)) : COLS;
  const [q, setQ] = useState('');
  const [sort, setSort] = useState({ key: 'adjEM', dir: 'desc' });

  const sorted = useMemo(() => {
    const rows = state.data?.rows || [];
    const s = q.trim().toLowerCase();
    const filtered = s
      ? rows.filter((r) => [r.team?.name, r.team?.displayName, r.team?.abbreviation, r.team?.conference].some((v) => v?.toLowerCase().includes(s)))
      : rows;
    const k = sort.key, m = sort.dir === 'desc' ? -1 : 1;
    return filtered.slice().sort((a, b) => (k === 'team' ? teamName(a.team).localeCompare(teamName(b.team)) * m : (a[k] - b[k]) * m));
  }, [state.data, q, sort]);

  const click = (key, higherBetter = true) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: higherBetter ? 'desc' : 'asc' }));
  const Arrow = ({ k }) => (sort.key === k ? sort.dir === 'desc' ? <ArrowDown size={12} /> : <ArrowUp size={12} /> : null);
  const run = state.data?.run;

  return (
    <div>
      <PageHead
        title="National Rankings"
        sub={run ? `Ratings through ${new Date((run.day || run.asOf.slice(0, 10)) + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })} · ${run.games.toLocaleString()} D1 games · ${run.teamCount} teams` : 'Tempo-free, opponent-adjusted efficiency ratings'}
        right={
          <>
            <label className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input className="input pl-9 w-60" placeholder="Search teams" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            {isPro && state.data?.rows?.length > 0 && (
              <button className="btn-outline" onClick={() => downloadCsv(state.data.rows)}><Download size={16} /> CSV</button>
            )}
          </>
        }
      />
      <Async
        state={state}
        empty={state.data && !state.data.rows.length && <Empty title="No ratings yet" text="An admin needs to import this season's games and run the ratings (Admin page → Set up season)." />}
      >
        {() => (
          <div className="card overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="cursor-pointer" onClick={() => click('rank', false)}>
                    <span className="inline-flex items-center gap-1">Rk <Arrow k="rank" /></span>
                  </th>
                  <th className="cursor-pointer" onClick={() => click('team', false)}>
                    <span className="inline-flex items-center gap-1">Team <Arrow k="team" /></span>
                  </th>
                  <th>W-L</th>
                  {cols.map(([k, label, hb, , , tip]) => (
                    <th key={k} className="cursor-pointer text-right" title={tip} onClick={() => click(k, hb)}>
                      <span className="inline-flex items-center gap-1">{label} <Arrow k={k} /></span>
                    </th>
                  ))}
                  {limited && (
                    <th className="text-right">
                      <span className="inline-flex items-center gap-1"><Lock size={11} /> SOS · Form · Luck</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.teamId}>
                    <td className="font-semibold">{r.rank}</td>
                    <td className="max-w-[220px]">
                      <TeamLink team={r.team} id={r.teamId} fallback={r.teamId} className="font-medium" />
                      {r.team?.conference && <span className="ml-2 chip">{r.team.conference}</span>}
                    </td>
                    <td className="text-muted">{r.wins}-{r.losses}</td>
                    {cols.map(([k, , , rk, fmt]) => (
                      <td key={k} className={`text-right ${k === 'adjEM' ? 'font-semibold' : ''}`}>
                        {fmt(r[k])}
                        {r[rk] != null && <span className="ml-1 text-[11px] text-muted">{r[rk]}</span>}
                      </td>
                    ))}
                    {limited && <td className="text-right text-muted blur-[3px] select-none" aria-hidden>+0.0 · +0.0 · +0.00</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {!sorted.length && <div className="p-6 text-center text-muted">No teams match “{q}”{limited ? ' in the free top ' + state.data.rows.length : ''}.</div>}
          </div>
        )}
      </Async>
      {limited && state.data?.rows?.length > 0 && (
        <div className="mt-4">
          <UpgradeBanner>
            You're seeing the top {state.data.rows.length}. <b>Pro</b> unlocks all {state.data.run?.teamCount || 365} teams, strength of schedule, form, luck, every national rank and a CSV download.
          </UpgradeBanner>
        </div>
      )}
      <AdSlot />
      <p className="text-xs text-muted mt-3">Small numbers are national ranks. AdjD: lower is better. Click a column to sort.</p>
    </div>
  );
}
