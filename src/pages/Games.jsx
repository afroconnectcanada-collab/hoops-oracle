import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Check, X } from 'lucide-react';
import { getPredictionsForDay, getTeams, todayET } from '@/lib/data';
import { moneyline, pct, spread } from '@/lib/model';
import { Async, Empty, PageHead, ProbBar, TeamLink, useAsync } from '@/components/ui';

const shift = (day, n) => {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ESPN lists games with no announced time at midnight Eastern.
const tipTime = (iso) => {
  const et = new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false });
  return et === '00:00' || et === '24:00' ? 'Time TBD' : new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};

export default function Games() {
  const [params, setParams] = useSearchParams();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') ? params.get('date') : todayET();
  const setDay = (d) => setParams({ date: d });
  const state = useAsync(async () => ({ preds: await getPredictionsForDay(day), teams: await getTeams() }), [day]);
  const label = new Date(day + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <div>
      <PageHead
        title="Games & Predictions"
        sub={label}
        right={
          <>
            <button className="btn-outline w-9 px-0" onClick={() => setDay(shift(day, -1))} aria-label="Previous day"><ChevronLeft size={16} /></button>
            <input type="date" className="input w-40" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
            <button className="btn-outline w-9 px-0" onClick={() => setDay(shift(day, 1))} aria-label="Next day"><ChevronRight size={16} /></button>
            {day !== todayET() && <button className="btn-ghost" onClick={() => setDay(todayET())}>Today</button>}
          </>
        }
      />
      <Async
        state={state}
        empty={state.data && !state.data.preds.length && <Empty title="No predictions for this day" text="Predictions are made for Division I vs Division I games up to 3 days ahead, and kept after the game for grading." />}
      >
        {({ preds, teams }) => {
          const graded = preds.filter((p) => p.graded);
          const right = graded.filter((p) => p.correctWinner).length;
          return (
            <>
              {graded.length > 0 && (
                <p className="mb-3 text-sm">
                  <span className="font-semibold">{right}-{graded.length - right}</span> <span className="text-muted">picking winners on this day ({pct(right / graded.length)})</span>
                </p>
              )}
              <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
                {preds.map((p) => {
                  const fav = p.predMargin >= 0 ? 'home' : 'away';
                  const favProb = fav === 'home' ? p.winProbHome : 1 - p.winProbHome;
                  return (
                    <div key={p.id} className="card p-4 flex flex-col gap-3">
                      <div className="flex items-center justify-between text-xs text-muted">
                        <span>{tipTime(p.date)}{p.neutral ? ' · Neutral site' : ''}</span>
                        {p.graded ? (
                          <span className={`chip ${p.correctWinner ? '!text-good' : '!text-bad'}`}>{p.correctWinner ? <Check size={12} /> : <X size={12} />} Final</span>
                        ) : Date.parse(p.date) < Date.now() ? (
                          <span className="chip">In progress / awaiting result</span>
                        ) : null}
                      </div>
                      {[['away', p.awayTeamId, p.awayName, p.predAway, p.actualAway], ['home', p.homeTeamId, p.homeName, p.predHome, p.actualHome]].map(([side, id, name, pred, act]) => (
                        <div key={side} className="flex items-center gap-2">
                          <TeamLink team={teams.get(id)} id={id} fallback={name} className={`font-medium min-w-0 ${fav === side ? '' : 'text-muted'}`} />
                          <span className="ml-auto num font-semibold">{Math.round(pred)}</span>
                          {p.graded && <span className="num w-8 text-right text-muted">{act}</span>}
                        </div>
                      ))}
                      <ProbBar p={p.winProbHome} a={teams.get(p.homeTeamId)?.abbreviation || 'Home'} b={teams.get(p.awayTeamId)?.abbreviation || 'Away'} />
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted num">
                        <span>Line: {(fav === 'home' ? teams.get(p.homeTeamId) : teams.get(p.awayTeamId))?.abbreviation || 'Fav'} {spread(Math.abs(p.predMargin))}</span>
                        <span>Total: {p.predTotal.toFixed(1)}</span>
                        <span>Fair ML: {moneyline(favProb)}</span>
                        <span>Tempo: {p.predTempo?.toFixed(1)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              {graded.length > 0 && <p className="text-xs text-muted mt-3">Right column shows the final score. Predictions are frozen at tip-off.</p>}
            </>
          );
        }}
      </Async>
    </div>
  );
}
