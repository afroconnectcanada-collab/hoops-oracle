import { useMemo, useState } from 'react';
import { Search, ArrowDown, ArrowUp } from 'lucide-react';
import { getRatings, teamName } from '@/lib/data';
import { f1, signed } from '@/lib/model';
import { Async, Empty, PageHead, TeamLink, useAsync } from '@/components/ui';

// key, label, higherIsBetter, rank key, formatter, tooltip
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
  const state = useAsync(getRatings, []);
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
          <label className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input className="input pl-9 w-60" placeholder="Search teams" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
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
                  {COLS.map(([k, label, hb, , , tip]) => (
                    <th key={k} className="cursor-pointer text-right" title={tip} onClick={() => click(k, hb)}>
                      <span className="inline-flex items-center gap-1">{label} <Arrow k={k} /></span>
                    </th>
                  ))}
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
                    {COLS.map(([k, , , rk, fmt]) => (
                      <td key={k} className={`text-right ${k === 'adjEM' ? 'font-semibold' : ''}`}>
                        {fmt(r[k])}
                        <span className="ml-1 text-[11px] text-muted">{r[rk]}</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {!sorted.length && <div className="p-6 text-center text-muted">No teams match “{q}”.</div>}
          </div>
        )}
      </Async>
      <p className="text-xs text-muted mt-3">Small numbers are national ranks. AdjD: lower is better. Click a column to sort.</p>
    </div>
  );
}
