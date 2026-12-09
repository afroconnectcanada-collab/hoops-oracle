import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeftRight } from 'lucide-react';
import { getRatings, teamName } from '@/lib/data';
import { f1, moneyline, pct, predictMatchup, signed, spread } from '@/lib/model';
import { Async, Empty, PageHead, ProbBar, TeamLink, Spinner, useAsync } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { Paywall } from '@/components/monetize';

function TeamPicker({ rows, value, onChange, label }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <select className="input mt-1" value={value || ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a team</option>
        {rows
          .slice()
          .sort((a, b) => teamName(a.team).localeCompare(teamName(b.team)))
          .map((r) => (
            <option key={r.teamId} value={r.teamId}>{teamName(r.team, r.teamId)} (#{r.rank})</option>
          ))}
      </select>
    </label>
  );
}

export default function Matchup() {
  const { isPro, loading } = useAuth();
  if (loading) return <div className="py-16 flex justify-center"><Spinner size={26} /></div>;
  if (!isPro)
    return (
      <div>
        <PageHead title="Matchup Predictor" sub="Any two Division I teams, at either court or a neutral site." />
        <Paywall title="The matchup predictor is a Pro feature" text="Pick any two teams and a venue to get a projected score, spread, total, tempo and win probability." />
      </div>
    );
  return <MatchupPro />;
}

function MatchupPro() {
  const state = useAsync(() => getRatings(true), []);
  const [params, setParams] = useSearchParams();
  const [a, b, loc] = [params.get('a') || '', params.get('b') || '', params.get('loc') || 'neutral'];
  const set = (patch) => setParams({ a, b, loc, ...patch });

  return (
    <div>
      <PageHead title="Matchup Predictor" sub="Any two Division I teams, at either court or a neutral site." />
      <Async state={state} empty={state.data && !state.data.rows.length && <Empty title="No ratings yet" />}>
        {({ rows, run }) => <Result rows={rows} run={run} a={a} b={b} loc={loc} set={set} />}
      </Async>
    </div>
  );
}

function Result({ rows, run, a, b, loc, set }) {
  const byId = useMemo(() => new Map(rows.map((r) => [r.teamId, r])), [rows]);
  const A = byId.get(a), B = byId.get(b);
  const p = A && B && a !== b ? predictMatchup(A, B, run, loc, run.sigma || 12) : null;
  return (
    <div className="space-y-4">
      <div className="card p-4 grid md:grid-cols-[1fr_auto_1fr_200px] gap-3 items-end">
        <TeamPicker rows={rows} value={a} onChange={(v) => set({ a: v })} label="Team A" />
        <button className="btn-outline w-9 px-0 mb-0.5" onClick={() => set({ a: b, b: a, loc: loc === 'home' ? 'away' : loc === 'away' ? 'home' : loc })} aria-label="Swap teams"><ArrowLeftRight size={16} /></button>
        <TeamPicker rows={rows} value={b} onChange={(v) => set({ b: v })} label="Team B" />
        <label className="block">
          <span className="label">Where</span>
          <select className="input mt-1" value={loc} onChange={(e) => set({ loc: e.target.value })}>
            <option value="neutral">Neutral site</option>
            <option value="home">Team A at home</option>
            <option value="away">Team B at home</option>
          </select>
        </label>
      </div>
      {!p ? (
        <Empty title="Pick two different teams" text="The prediction uses each team's adjusted offense, defense and tempo, plus home-court advantage." />
      ) : (
        <div className="card p-5 space-y-5">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4">
            <div className="text-center">
              <TeamLink team={A.team} id={a} className="font-semibold text-lg justify-center" />
              <div className="font-display font-extrabold text-6xl num mt-2">{Math.round(p.ptsA)}</div>
            </div>
            <div className="text-muted font-display text-2xl">{loc === 'neutral' ? 'vs' : loc === 'home' ? 'vs' : '@'}</div>
            <div className="text-center">
              <TeamLink team={B.team} id={b} className="font-semibold text-lg justify-center" />
              <div className="font-display font-extrabold text-6xl num mt-2">{Math.round(p.ptsB)}</div>
            </div>
          </div>
          <ProbBar p={p.winProbA} a={A.team?.abbreviation || 'A'} b={B.team?.abbreviation || 'B'} />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div><div className="label">Line</div><div className="font-semibold num">{(p.margin >= 0 ? A : B).team?.abbreviation} {spread(Math.abs(p.margin))}</div></div>
            <div><div className="label">Total</div><div className="font-semibold num">{f1(p.total)}</div></div>
            <div><div className="label">Tempo</div><div className="font-semibold num">{f1(p.tempo)}</div></div>
            <div><div className="label">Fair moneyline</div><div className="font-semibold num">{moneyline(p.winProbA)} / {moneyline(p.winProbB)}</div></div>
          </div>
          <table className="tbl">
            <thead><tr><th></th><th className="text-right">{A.team?.abbreviation}</th><th className="text-right">{B.team?.abbreviation}</th></tr></thead>
            <tbody>
              {[['Rank', 'rank', (v) => `#${v}`], ['AdjEM', 'adjEM', signed], ['AdjO', 'adjO', f1], ['AdjD', 'adjD', f1], ['AdjT', 'adjT', f1], ['SOS', 'sos', signed], ['Form', 'form', signed], ['Record', null, null]].map(([label, k, fmt]) => (
                <tr key={label}>
                  <td className="text-muted">{label}</td>
                  <td className="text-right">{k ? fmt(A[k]) : `${A.wins}-${A.losses}`}</td>
                  <td className="text-right">{k ? fmt(B[k]) : `${B.wins}-${B.losses}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted">Win probability assumes the final margin varies by about {run.sigma || 12} points around the projection. {pct(p.winProbA)} means {A.team?.abbreviation} would win roughly {Math.round(p.winProbA * 100)} of 100 such games.</p>
        </div>
      )}
    </div>
  );
}
