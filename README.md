# HoopMetrics

College basketball analytics for Division I men's basketball. It's a Base44 app with a React frontend, the Base44 database and Base44 backend functions.

- **National rankings:** adjusted offense, defense and margin (AdjO, AdjD, AdjEM), adjusted tempo, strength of schedule, recent form and luck, all sortable with national ranks.
- **Team pages:** rating cards, rank and AdjEM trend charts, a game log with possessions and efficiency, and upcoming predictions.
- **Games:** daily predictions (score, line, total, win probability, fair moneyline), frozen at tip-off and graded after the game.
- **Matchup predictor:** any two teams, at home, away or on a neutral court.
- **Accuracy:** a live graded record and a walk-forward backtest with baselines and a calibration table.
- **Admin:** season setup, manual jobs, team display names (for example, to match TeamRankings), conferences, and model settings.
- **Automatic updates:** a full update every morning at 6 AM ET, plus a refresh every 2 hours from noon to midnight ET.

Data comes from ESPN's public scoreboard and box scores, so no API keys are needed.

---

## 1. Put it into Base44 through GitHub

Base44's GitHub feature is a **two-way sync**:
- Changes you make in the Base44 editor are committed to GitHub.
- Commits pushed to GitHub show up in Base44.

The sync is set up from inside Base44, so the app is created there first.

1. In Base44, create a new app called **HoopMetrics**. Backend functions and GitHub need the Builder plan or higher.
2. In the app, open the **GitHub** option in its settings or code panel and connect it. Base44 creates a repository, for example `your-org/hoopmetrics`, with its starter code.
3. Copy this project into that repository and push to `main`:
   ```bash
   git clone https://github.com/YOUR-ORG/hoopmetrics.git base44-repo
   rsync -a --exclude .git --exclude node_modules --exclude dist hoopmetrics-app/ base44-repo/
   cd base44-repo
   git add -A
   git commit -m "HoopMetrics app"
   git push
   ```
   Keep any login pages and components Base44 created (for example `src/pages/Login.jsx` and `src/components/ProtectedRoute.jsx`). This app doesn't replace them.
4. Base44 picks up the push. It then has:
   - 9 entities, in `base44/entities/`
   - the `hoopmetricsJobs` backend function, in `base44/functions/`
   - 2 scheduled workflows, in `base44/workflows/`
   - all the pages

**Alternative: use the Base44 CLI instead of the sync**
```bash
npm install
npx base44 login
npx base44 link      # choose the HoopMetrics app
npx base44 deploy    # uploads entities, functions, workflows and the site
```

## 2. First run
1. In Base44 → **Users**, make sure your account's role is `admin`.
2. Open the app at **/admin** → **Set up or catch up the season**. Choose the season's first day (for example `2026-11-01`) and today, then press **Run**.
   - It imports every game 3 days at a time, then rebuilds ratings, makes predictions, grades and runs the backtest.
   - A full season to date takes several minutes. Keep the page open.
3. In Base44 → **Workflows**, check that **Daily Update** and **Game Day Refresh** are active. From then on, the app updates itself.

## 3. Updating the app later
- **In Base44:** ask Base44's AI or use the editor. Changes are saved to GitHub automatically.
- **In GitHub, or with Claude:** edit the code and push to `main`. Base44 updates. Pull first, so you don't overwrite changes made in Base44.
- **Changing the data model:** edit the field lists in `scripts/makeEntities.mjs`, then run `npm run entities` to rewrite `base44/entities/*.jsonc`. You can also edit the `.jsonc` files directly.
- **Changing the rating math:** the engine is in `base44/shared/ratingEngine.ts`. The matchup page uses a copy of the prediction formula in `src/lib/model.js`, because frontend code can't import from `base44/`. `npm test` checks that the two match.
- **Tuning without code:** use Admin → Model settings, then rebuild ratings and run a backtest.

## Project layout
```
base44/
  config.jsonc                       app config (name, build commands)
  entities/*.jsonc                   Team, Game, TeamRating, RatingHistory, RatingRun, Prediction, BacktestRun, ModelSettings, JobLog
  functions/hoopmetricsJobs/entry.ts backend function (admins and workflows only): import, rate, predict, grade, backtest, daily, refresh, status
  shared/ratingEngine.ts             rating and prediction math (pure functions)
  shared/espn.ts                     ESPN import
  shared/jobs.ts                     the jobs the function runs
  workflows/*.jsonc                  Daily Update (6 AM ET), Game Day Refresh (every 2 h, noon-midnight ET)
src/
  pages/        Rankings, Team, Games, Matchup, Accuracy, Methodology, Admin, NotFound
  components/   Layout (header and nav), ui (cards, tables, charts)
  lib/data.js   database queries     lib/model.js  matchup formula and number formats
tests/          node --test: engine, frontend/backend formula match, full job run against a stand-in database
```

## Develop locally
```bash
npm install
npm test        # 7 tests; the import test needs internet access to ESPN
npm run dev     # needs VITE_BASE44_APP_ID in .env.local
npm run build
```

## How the model works
- Possessions = FGA − ORB + TO + 0.475 × FTA. Efficiency is points per 100 possessions.
- **Opponent adjustment:** each game is adjusted for the opponent and the venue, and this repeats until the ratings settle.
  - Home-court factor 1.014, about 3 points.
  - 2 league-average "pseudo-games" smooth early-season ratings.
  - A blowout cap of 30 points per 100 possessions per game.
- **Prediction:** tempo = AdjT(A) × AdjT(B) ÷ league tempo. Points = AdjO × opponent AdjD ÷ league average × venue factor × tempo ÷ 100. Win probability = Normal CDF(margin ÷ 12).
- **Backtest on 2026-27 games through Dec 8:** each week was re-rated using only earlier games, 711 games in total.

| Measure | HoopMetrics | Baselines |
|---|---|---|
| Winners picked | 72.0% | 70.6% raw efficiency, 68.9% home team |
| Average margin error | 9.8 points | 11.7 points raw efficiency |
| Average total error | 14.2 points | |
| Brier score | 0.183 | |

## Known limits
- **Early season:** ratings are noisier in November.
- **Not modelled:** injuries, suspensions and lineup changes.
- **ESPN API:** this is ESPN's public site API, not a paid feed with a service agreement. If ESPN changes it, the import in `base44/shared/espn.ts` needs updating.
- **Non-D1 games:** games against non-Division I opponents are left out of the ratings.
- **Not betting advice:** the app is for analysis and entertainment.
