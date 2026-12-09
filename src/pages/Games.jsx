import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Check, X, Lock, Star, Sparkles } from 'lucide-react';
import { getDay, getTeams, todayET } from '@/lib/data';
import { moneyline, pct, spread } from '@/lib/model';
import { useAuth } from '@/hooks/useAuth';
import { AdSlot, Locked, UpgradeBanner } from '@/components/monetize';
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

/** Normalise a Prediction (Pro) or PublicPick (free) row. */
function view(p) {
  const hasNumbers = Number.isFinite(p.predHome);
  const homeProb = Number.isFinite(p.winProbHome) ? p.winProbHome : p.pickTeamId === p.homeTeamId ? p.pickWinProb : 1 - p.pickWinProb;
  return { ...p, hasNumbers, homeProb, fav: homeProb >= 0.5 ? 'home' : 'away' };
}

function TopPickBadge({ rank }) {
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-brand/15 text-brand">
      <Star size={11} className="fill-current" /> Top Pick #{rank}
    </span>
  );
}

function LockedTopPick({ p }) {
  return (
    <Link to="/pricing" className="card p-4 flex flex-col gap-3 border-brand/40 bg-gradient-to-b from-brand/5 to-transparent hover:border-brand">
      <div className="flex items-center justify-between text-xs text-muted">
        <span>{tipTime(p.date)}</span>
        <TopPickBadge rank={p.topPickRank} />
      </div>
      <div className="flex-1 flex flex-col items-center justify-center text-center py-3">
        <Lock size={20} className="text-brand mb-2" />
        <div className="font-semibold">Pro Top Pick</div>
        <div className="text-xs text-muted mt-1">Teams, pick and projection unlock with Pro. Revealed here after the game.</div>
      </div>
      <span className="btn-primary w-full"><Sparkles size={14} /> Unlock Top Picks</span>
    </Link>
  );
}

function GameCard({ p, teams, isPro }) {
  if (p.locked) return <LockedTopPick p={p} />;
  const v = view(p);
  const favTeam = v.fav === 'home' ? teams.get(p.homeTeamId) : teams.get(p.awayTeamId);
  const favProb = Math.max(v.homeProb, 1 - v.homeProb);
  return (
    <div className={`card p-4 flex flex-col gap-3 ${p.topPickRank ? 'border-brand/50' : ''}`}>
      <div className="flex items-center justify-between gap-2 text-xs text-muted">
        <span>{tipTime(p.date)}{p.neutral ? ' · Neutral site' : ''}</span>
        <span className="flex items-center gap-1">
          {p.topPickRank && <TopPickBadge rank={p.topPickRank} />}
          {p.graded ? (
            <span className={`chip ${p.correctWinner ? '!text-good' : '!text-bad'}`}>{p.correctWinner ? <Check size={12} /> : <X size={12} />} Final</span>
          ) : Date.parse(p.date) < Date.now() ? (
            <span className="chip">Awaiting result</span>
          ) : null}
        </span>
      </div>
      {[['away', p.awayTeamId, p.awayName, p.predAway, p.actualAway], ['home', p.homeTeamId, p.homeName, p.predHome, p.actualHome]].map(([side, id, name, pred, act]) => (
        <div key={side} className="flex items-center gap-2">
          <TeamLink team={teams.get(id)} id={id} fallback={name} className={`font-medium min-w-0 ${v.fav === side ? '' : 'text-muted'}`} />
          {v.fav === side && !v.hasNumbers && <span className="chip !text-brand">Pick</span>}
          <span className="ml-auto num font-semibold">{v.hasNumbers ? Math.round(pred) : ''}</span>
          {p.graded && <span className="num w-8 text-right text-muted">{act}</span>}
        </div>
      ))}
      <ProbBar p={v.homeProb} a={teams.get(p.homeTeamId)?.abbreviation || 'Home'} b={teams.get(p.awayTeamId)?.abbreviation || 'Away'} />
      {v.hasNumbers ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted num">
          <span>Line: {favTeam?.abbreviation || 'Fav'} {spread(Math.abs(p.predMargin))}</span>
          <span>Total: {p.predTotal?.toFixed(1)}</span>
          {isPro && <span>Fair ML: {moneyline(favProb)}</span>}
          {isPro && p.predTempo && <span>Tempo: {p.predTempo.toFixed(1)}</span>}
        </div>
      ) : (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <span className="inline-flex items-center gap-1">Score <Locked /></span>
          <span className="inline-flex items-center gap-1">Line <Locked /></span>
          <span className="inline-flex items-center gap-1">Total <Locked /></span>
        </div>
      )}
    </div>
  );
}

export default function Games() {
  const [params, setParams] = useSearchParams();
  const { isPro, loading } = useAuth();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') ? params.get('date') : todayET();
  const setDay = (d) => setParams({ date: d });
  const state = useAsync(async () => (loading ? new Promise(() => {}) : { preds: await getDay(day, isPro), teams: await getTeams() }), [day, isPro, loading]);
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
          const top = preds.filter((p) => p.topPickRank).sort((a, b) => a.topPickRank - b.topPickRank);
          const rest = preds.filter((p) => !p.topPickRank);
          const graded = preds.filter((p) => p.graded);
          const right = graded.filter((p) => p.correctWinner).length;
          const anyLocked = top.some((p) => p.locked);
          return (
            <div className="space-y-6">
              {graded.length > 0 && (
                <p className="text-sm">
                  <span className="font-semibold">{right}-{graded.length - right}</span> <span className="text-muted">picking winners on this day ({pct(right / graded.length)})</span>
                </p>
              )}
              {top.length > 0 && (
                <section>
                  <div className="flex items-center gap-2 mb-2">
                    <h2 className="h2">Top Picks</h2>
                    <span className="text-xs text-muted">The model's most confident calls in competitive games</span>
                  </div>
                  <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
                    {top.map((p) => <GameCard key={p.id || p.espnId} p={p} teams={teams} isPro={isPro} />)}
                  </div>
                </section>
              )}
              {!isPro && (
                <UpgradeBanner>
                  {anyLocked ? 'Unlock today\'s Top Picks plus ' : 'Get '}projected scores, point spreads and totals for every game with <b>Pro</b>.
                </UpgradeBanner>
              )}
              <section>
                {top.length > 0 && rest.length > 0 && <h2 className="h2 mb-2">All games</h2>}
                <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {rest.map((p, i) => (
                    <GameCard key={p.id || p.espnId || i} p={p} teams={teams} isPro={isPro} />
                  ))}
                </div>
              </section>
              <AdSlot />
              {graded.length > 0 && <p className="text-xs text-muted">Right column shows the final score. Predictions are frozen at tip-off.</p>}
            </div>
          );
        }}
      </Async>
    </div>
  );
}
