import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { getCurrentRun, getTeamDetail, getTeamGames, getTeams, teamName } from '@/lib/data';
import { useAuth } from '@/hooks/useAuth';
import { AdSlot, Paywall } from '@/components/monetize';
import { f1, pct, signed, spread } from '@/lib/model';
import { Async, Empty, LineChart, Stat, TeamLink, TeamLogo, useAsync } from '@/components/ui';

async function load(teamId, isPro) {
  const [run, teams] = await Promise.all([getCurrentRun(), getTeams()]);
  const team = teams.get(teamId);
  if (!run) return { team, rating: null, teams, isPro };
  const [games, detail] = await Promise.all([getTeamGames(teamId, run.season), getTeamDetail(teamId, isPro)]);
  return { team, rating: detail.rating, run, games, history: detail.history, preds: detail.predictions, teams, total: run.teamCount, isPro };
}

export default function Team() {
  const { teamId } = useParams();
  const { isPro, loading } = useAuth();
  const state = useAsync(() => (loading ? new Promise(() => {}) : load(teamId, isPro)), [teamId, isPro, loading]);
  return (
    <div>
      <Link to="/" className="btn-ghost -ml-3 mb-2"><ArrowLeft size={16} /> Rankings</Link>
      <Async state={state} empty={state.data && !state.data.team && <Empty title="Team not found" />}>
        {({ team, rating, games, history, preds, teams, total, isPro: pro }) => {
          const upcoming = (preds || []).filter((p) => !p.graded && Date.parse(p.date) > Date.now() - 3 * 3600e3);
          return (
            <div className="space-y-6">
              <div className="flex items-center gap-4">
                <TeamLogo team={team} size={56} />
                <div>
                  <h1 className="h1">{teamName(team)}</h1>
                  <p className="text-muted mt-1">
                    {team.name}
                    {team.conference ? ` · ${team.conference}` : ''}
                    {rating ? ` · ${rating.wins}-${rating.losses}` : games?.length ? ` · ${games.filter((g) => (g.homeTeamId === team.espnId ? g.homeScore > g.awayScore : g.awayScore > g.homeScore)).length}-${games.filter((g) => (g.homeTeamId === team.espnId ? g.homeScore < g.awayScore : g.awayScore < g.homeScore)).length} vs D1` : ''}
                  </p>
                </div>
                {rating && (
                  <div className="ml-auto text-right">
                    <div className="label">National rank</div>
                    <div className="font-display font-extrabold text-5xl text-brand leading-none">#{rating.rank}</div>
                    <div className="text-xs text-muted">of {total}</div>
                  </div>
                )}
              </div>

              {!pro && rating && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <Stat label="AdjEM" value={signed(rating.adjEM)} sub={`Rank ${rating.rank}`} />
                  <Stat label="AdjO" value={f1(rating.adjO)} />
                  <Stat label="AdjD" value={f1(rating.adjD)} />
                  <Stat label="Tempo" value={f1(rating.adjT)} />
                </div>
              )}
              {!pro && (
                <Paywall
                  compact
                  title={rating ? 'See the full scouting report' : `${teamName(team)}'s ratings are a Pro feature`}
                  text={`${rating ? '' : 'Free access covers the top 25 teams. '}Pro adds strength of schedule, recent form, luck, every national rank, rating trends and projections for upcoming games.`}
                />
              )}
              {!pro ? null : rating ? (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <Stat label="AdjEM" value={signed(rating.adjEM)} sub={`Rank ${rating.rank}`} />
                  <Stat label="AdjO" value={f1(rating.adjO)} sub={`Rank ${rating.rankO} · raw ${f1(rating.rawO)}`} />
                  <Stat label="AdjD" value={f1(rating.adjD)} sub={`Rank ${rating.rankD} · raw ${f1(rating.rawD)}`} />
                  <Stat label="Tempo" value={f1(rating.adjT)} sub={`Rank ${rating.rankT} · raw ${f1(rating.rawT)}`} />
                  <Stat label="Strength of schedule" value={signed(rating.sos)} sub={`Rank ${rating.rankSOS}`} />
                  <Stat label="Recent form" value={signed(rating.form)} sub={`Last 5 games vs season · rank ${rating.rankForm}`} tone={rating.form > 2 ? 'good' : rating.form < -2 ? 'bad' : ''} />
                  <Stat label="Luck" value={signed(rating.luck, 3)} sub={`Expected win ${pct(rating.expectedWinPct)}`} />
                  <Stat label="Games rated" value={rating.games} />
                </div>
              ) : (
                <Empty title="Not rated yet" text="This team has no Division I games in the ratings yet." />
              )}

              {history?.length > 1 && (
                <div className="grid md:grid-cols-2 gap-3">
                  <div className="card p-4">
                    <div className="label mb-2">National rank by day</div>
                    <LineChart invert points={history.map((h) => ({ x: h.day.slice(5), y: h.rank }))} format={(v) => `#${Math.round(v)}`} />
                  </div>
                  <div className="card p-4">
                    <div className="label mb-2">AdjEM by day</div>
                    <LineChart points={history.map((h) => ({ x: h.day.slice(5), y: h.adjEM }))} format={(v) => signed(v)} />
                  </div>
                </div>
              )}

              {upcoming.length > 0 && (
                <div className="card overflow-x-auto">
                  <div className="h2 px-4 pt-4">Upcoming predictions</div>
                  <table className="tbl mt-2">
                    <thead><tr><th>Date</th><th>Opponent</th><th className="text-right">Projected</th><th className="text-right">Line</th><th className="text-right">Win %</th></tr></thead>
                    <tbody>
                      {upcoming.map((p) => {
                        const home = p.homeTeamId === team.espnId;
                        const oppId = home ? p.awayTeamId : p.homeTeamId;
                        const mine = home ? p.predHome : p.predAway, theirs = home ? p.predAway : p.predHome;
                        const prob = home ? p.winProbHome : 1 - p.winProbHome;
                        return (
                          <tr key={p.id}>
                            <td>{new Date(p.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</td>
                            <td><span className="text-muted mr-1">{p.neutral ? 'vs' : home ? 'vs' : '@'}</span><TeamLink team={teams.get(oppId)} id={oppId} fallback={home ? p.awayName : p.homeName} /></td>
                            <td className="text-right">{Math.round(mine)}-{Math.round(theirs)}</td>
                            <td className="text-right">{spread(mine - theirs)}</td>
                            <td className="text-right font-semibold">{pct(prob)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <AdSlot />
              <div className="card overflow-x-auto">
                <div className="h2 px-4 pt-4">Game log</div>
                {games?.length ? (
                  <table className="tbl mt-2">
                    <thead><tr><th>Date</th><th>Opponent</th><th>Result</th><th className="text-right">Poss</th><th className="text-right">Off eff</th><th className="text-right">Def eff</th></tr></thead>
                    <tbody>
                      {games.map((g) => {
                        const home = g.homeTeamId === team.espnId;
                        const pf = home ? g.homeScore : g.awayScore, pa = home ? g.awayScore : g.homeScore;
                        const oppId = home ? g.awayTeamId : g.homeTeamId;
                        return (
                          <tr key={g.id}>
                            <td>{new Date(g.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</td>
                            <td><span className="text-muted mr-1">{g.neutral ? 'vs' : home ? 'vs' : '@'}</span><TeamLink team={teams.get(oppId)} id={oppId} fallback={home ? g.awayName : g.homeName} /></td>
                            <td className={pf > pa ? 'text-good font-semibold' : 'text-bad font-semibold'}>{pf > pa ? 'W' : 'L'} {pf}-{pa}{g.minutes > 40 ? ` (${(g.minutes - 40) / 5}OT)` : ''}</td>
                            <td className="text-right">{f1(g.possessions)}</td>
                            <td className="text-right">{g.possessions ? f1((100 * pf) / g.possessions) : '–'}</td>
                            <td className="text-right">{g.possessions ? f1((100 * pa) / g.possessions) : '–'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <p className="p-4 text-muted">No Division I games imported yet.</p>
                )}
              </div>
            </div>
          );
        }}
      </Async>
    </div>
  );
}
