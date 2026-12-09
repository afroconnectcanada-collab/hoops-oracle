import { PageHead } from '@/components/ui';
import { getCurrentRun } from '@/lib/data';
import { useAsync } from '@/components/ui';

const Section = ({ title, children }) => (
  <section className="card p-5 space-y-2">
    <h2 className="h2">{title}</h2>
    <div className="text-sm leading-relaxed space-y-2 text-ink/90">{children}</div>
  </section>
);
const F = ({ children }) => <code className="block bg-panel2 rounded-lg px-3 py-2 text-xs overflow-x-auto">{children}</code>;

export default function Methodology() {
  const { data: run } = useAsync(getCurrentRun, []);
  const hca = run?.hca ?? 1.014;
  return (
    <div className="max-w-3xl">
      <PageHead title="Methodology" sub="How HoopMetrics turns box scores into ratings and predictions." />
      <div className="space-y-4">
        <Section title="Data">
          <p>Every completed Division I vs Division I men's game, with team box-score totals, imported from ESPN each morning (and every 2 hours on game days). Games against non-Division I opponents are left out.</p>
        </Section>
        <Section title="Possessions and tempo">
          <F>Possessions = FGA − ORB + TO + 0.475 × FTA   (average of both teams)</F>
          <F>Tempo = Possessions × 40 ÷ minutes played</F>
          <p>Efficiency is points per 100 possessions, so fast and slow teams can be compared fairly.</p>
        </Section>
        <Section title="Adjusted offense, defense and tempo (AdjO, AdjD, AdjT)">
          <p>Each game's efficiency is adjusted for the opponent's quality and for where the game was played, then averaged. Because opponents' ratings depend on their own opponents, the calculation repeats until every rating settles (usually a few dozen passes).</p>
          <F>Adjusted offense in a game = points per 100 ÷ venue factor × (league average ÷ opponent's AdjD)</F>
          <F>Adjusted defense in a game = points allowed per 100 × venue factor × (league average ÷ opponent's AdjO)</F>
          <p>The venue factor is {hca.toFixed(3)} for the home team (about 3 points), its inverse for the away team, and 1 at neutral sites. Two adjustments keep early-season ratings sensible: every team starts with two games' worth of league-average play blended in, and a single blowout can't move a team more than 30 points per 100 possessions away from its rating.</p>
          <F>AdjEM = AdjO − AdjD</F>
        </Section>
        <Section title="Strength of schedule, form and luck">
          <p><b>SOS</b> is the average AdjEM of the opponents a team has played.</p>
          <p><b>Recent form</b> is a team's opponent-adjusted margin over its last 5 games minus its season average. Positive means it is playing better lately.</p>
          <p><b>Luck</b> is actual win percentage minus the win percentage expected from each game's offensive and defensive efficiency (Pythagorean expectation, exponent 11.5). Lucky teams have won more close games than their play suggests, and tend to regress.</p>
        </Section>
        <Section title="Predictions">
          <F>Tempo = AdjT(A) × AdjT(B) ÷ league tempo</F>
          <F>Points A = AdjO(A) × AdjD(B) ÷ league efficiency × venue factor × Tempo ÷ 100</F>
          <F>Win probability = Normal CDF(projected margin ÷ {run?.sigma ?? 12})</F>
          <p>Predictions for each game are frozen at tip-off and graded after the game. The Accuracy page shows the live record and a walk-forward backtest that never uses a game's result before predicting it.</p>
        </Section>
        <Section title="Limits">
          <p>Ratings are noisier in November, before teams have played many games. The model does not know about injuries, suspensions or lineup changes, and does not use betting lines. Use it for analysis and entertainment, not as betting advice.</p>
        </Section>
      </div>
    </div>
  );
}
