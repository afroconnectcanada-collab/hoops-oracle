// Writes base44/entities/*.jsonc. Run: node scripts/makeEntities.mjs (only needed if you change the field lists here).
import fs from 'node:fs';
const S = (description) => ({ type: 'string', ...(description ? { description } : {}) });
const N = (description) => ({ type: 'number', ...(description ? { description } : {}) });
const B = (description, def) => ({ type: 'boolean', ...(description ? { description } : {}), ...(def !== undefined ? { default: def } : {}) });
const adminWrite = { create: { user_condition: { role: 'admin' } }, update: { user_condition: { role: 'admin' } }, delete: { user_condition: { role: 'admin' } } };
const publicRead = { read: {}, ...adminWrite };
const adminOnly = { read: { user_condition: { role: 'admin' } }, ...adminWrite };
const box = (side) => Object.fromEntries(['Fgm', 'Fga', 'Tpm', 'Tpa', 'Ftm', 'Fta', 'Orb', 'Drb', 'To'].map((k) => [side + k, N()]));

const entities = {
  Team: {
    description: 'A Division I men\'s college basketball team (from ESPN)',
    properties: {
      espnId: S('ESPN team id'), name: S('Full name, e.g. Duke Blue Devils'), shortName: S(), location: S(), abbreviation: S(),
      displayName: S('Name shown in the app; edit it in Admin to match TeamRankings or your own naming'),
      conference: S('Optional; edit in Admin'), logo: S('Logo image URL'), color: S('Team colour, e.g. #00539B'), active: B('Show in the app', true),
    },
    required: ['espnId', 'name'], rls: publicRead,
  },
  Game: {
    description: 'A completed D1 vs D1 game with box-score totals',
    properties: {
      espnId: S(), season: S('e.g. 2026-27'), gameDay: S('YYYY-MM-DD, US Eastern'), date: S('Tip-off time, ISO'), neutral: B(), status: S('final'),
      homeTeamId: S(), awayTeamId: S(), homeName: S(), awayName: S(), homeScore: N(), awayScore: N(),
      minutes: N('40, plus 5 per overtime'), possessions: N(), ...box('home'), ...box('away'),
    },
    required: ['espnId', 'season', 'gameDay', 'homeTeamId', 'awayTeamId'], rls: publicRead,
  },
  TeamRating: {
    description: 'Current adjusted ratings, one row per team per season',
    properties: {
      teamId: S('ESPN team id'), season: S(), asOf: S(), ratingRunId: S(), games: N(), wins: N(), losses: N(),
      adjEM: N('Adjusted efficiency margin'), adjO: N('Adjusted offense, pts per 100 possessions'), adjD: N('Adjusted defense, lower is better'), adjT: N('Adjusted tempo, possessions per 40 min'),
      rawO: N(), rawD: N(), rawT: N(), sos: N('Mean opponent AdjEM'), sosO: N(), sosD: N(),
      recentEM: N('Adjusted margin over the last 5 games'), form: N('recentEM minus season average'), luck: N('Win % minus expected win %'), expectedWinPct: N(),
      rank: N(), rankO: N(), rankD: N(), rankT: N(), rankSOS: N(), rankForm: N(), rankLuck: N(),
    },
    required: ['teamId', 'season'], rls: adminOnly, // Pro data: served to pass holders by the proData function
  },
  RatingHistory: {
    description: 'Daily rating snapshot per team, for trend charts',
    properties: { teamId: S(), season: S(), day: S('YYYY-MM-DD'), rank: N(), adjEM: N(), adjO: N(), adjD: N(), adjT: N() },
    required: ['teamId', 'season', 'day'], rls: adminOnly, // Pro data
  },
  RatingRun: {
    description: 'One ratings rebuild',
    properties: {
      season: S(), asOf: S('Date of the latest game included'), day: S(), modelVersion: S(), isCurrent: B(),
      games: N(), teamCount: N(), avgO: N('League average efficiency'), avgT: N('League average tempo'), hca: N('Home-court factor'),
      iterations: N(), converged: B(), sigma: N('Margin standard deviation used for win probability'),
    },
    required: ['season'], rls: publicRead,
  },
  Prediction: {
    description: 'A pre-game prediction, frozen at tip-off and graded after the game',
    properties: {
      espnId: S(), season: S(), gameDay: S(), date: S(), neutral: B(), homeTeamId: S(), awayTeamId: S(), homeName: S(), awayName: S(),
      predHome: N(), predAway: N(), predMargin: N('Home minus away'), predTotal: N(), predTempo: N(), winProbHome: N('0 to 1'),
      ratingRunId: S(), modelVersion: S(), topPickRank: N('1-3 when this is one of the day\'s Pro Top Picks'),
      graded: B(undefined, false), actualHome: N(), actualAway: N(), correctWinner: B(),
      marginError: N('Predicted minus actual margin'), totalError: N(), brier: N(),
    },
    required: ['espnId', 'gameDay', 'homeTeamId', 'awayTeamId'], rls: adminOnly, // Pro data
  },
  PublicRanking: {
    description: 'Free view: the top teams of the current ratings (count set in BillingSettings.freeTopN)',
    properties: { teamId: S(), season: S(), asOf: S(), rank: N(), wins: N(), losses: N(), games: N(), adjEM: N(), adjO: N(), adjD: N(), adjT: N() },
    required: ['teamId', 'season'], rls: publicRead,
  },
  PublicPick: {
    description: 'Free view of a prediction: the pick and win chance; projected scores only after the game is graded',
    properties: {
      espnId: S(), season: S(), gameDay: S(), date: S(), neutral: B(), homeTeamId: S(), awayTeamId: S(), homeName: S(), awayName: S(),
      pickTeamId: S('Predicted winner'), pickWinProb: N('Predicted winner\'s win chance, 0.5 to 1'), graded: B(undefined, false),
      topPickRank: N('Pro Top Pick number'), locked: B('Pro Top Pick not yet played: teams and pick hidden'),
      predHome: N(), predAway: N(), predMargin: N(), predTotal: N(), winProbHome: N(),
      actualHome: N(), actualAway: N(), correctWinner: B(), marginError: N(), totalError: N(), brier: N(),
    },
    required: ['espnId', 'gameDay'], rls: publicRead,
  },
  Pass: {
    description: 'HoopMetrics Pro pass (one-time payment). Written only by the billing function.',
    properties: {
      userId: S(), email: S(), plan: { type: 'string', enum: ['week', 'month', 'season', 'comp'] },
      status: { type: 'string', enum: ['pending', 'active', 'refunded', 'revoked'], enumColors: ['gray', 'green', 'red', 'red'] },
      source: S('checkout or admin'), checkoutId: S(), paymentId: S(), amount: N('Minor units, e.g. cents'), currency: S(),
      startsAt: S(), expiresAt: S(), paidAt: S(), note: S(),
    },
    required: ['userId', 'plan', 'status'], rls: adminOnly,
  },
  BillingSettings: {
    description: 'Prices and monetization settings (Admin page). Blank values use the defaults.',
    properties: {
      salesOpen: B('Sell passes', true), currency: S('3-letter code, default usd'),
      weekPrice: N('7-day pass in cents, default 499'), monthPrice: N('30-day pass in cents, default 999'), seasonPrice: N('Season pass in cents, default 2999'),
      seasonPassEnd: S('MM-DD the season pass ends, default 04-30'), freeTopN: N('Teams shown free on Rankings, default 25'),
      topPicks: N('Pro Top Picks per day, default 3 (0 = off)'), topPickMaxProb: N('Only games whose favourite is at or below this win chance qualify, default 0.85'),
      adsenseClient: S('Google AdSense publisher id, e.g. ca-pub-1234567890123456 (blank = no ads)'), adsenseSlot: S('AdSense ad unit slot id'),
      sponsorText: S('Optional sponsor banner text'), sponsorUrl: S('Sponsor link'),
    },
    rls: publicRead,
  },
  BacktestRun: {
    description: 'Walk-forward accuracy test (ratings use only games played before each week)',
    properties: {
      season: S(), modelVersion: S(), startDate: S(), stepDays: N(), games: N(), accuracy: N(), marginMAE: N(), totalMAE: N(), brier: N(), bestSigma: N(),
      metricsJson: S('Full metrics including calibration table and baselines'),
    },
    required: ['season'], rls: publicRead,
  },
  ModelSettings: {
    description: 'Model settings (Admin page). Blank values use the tested defaults.',
    properties: {
      sigma: N('Default 12'), homeCourtFactor: N('Default 1.014 (about 3 points)'), shrinkGames: N('Default 2'), blowoutCap: N('Default 30'),
      recentGames: N('Default 5'), recencyHalfLifeDays: N('Blank = all games weighted equally'), predictDays: N('Default 3'),
    },
    rls: publicRead,
  },
  JobLog: {
    description: 'Log of data jobs',
    properties: { action: S(), ok: B(), details: S() },
    required: ['action'], rls: adminOnly,
  },
};

fs.mkdirSync('base44/entities', { recursive: true });
for (const [name, e] of Object.entries(entities)) {
  const doc = { name, type: 'object', description: e.description, properties: e.properties, ...(e.required ? { required: e.required } : {}), rls: e.rls };
  fs.writeFileSync(`base44/entities/${name}.jsonc`, JSON.stringify(doc, null, 2) + '\n');
}
console.log('Wrote', Object.keys(entities).length, 'entities');
