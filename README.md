# Launch Radar v3

Token launch radar for make.fun `token-radar-01`. Original implementation.

- `main.ts` reads the sealed snapshot, writes `board.json` + `data.js`, copies
  `dashboard/` and `screenshots/`, writes `dossier.json` via the vendored library.
- `lib/model.ts` accounts for all 758 protocols in named lanes (193 ranked
  pre-token incl. 40/40 watchlist, 237 token recorded, 328 never ranked:
  bridges incl. cross-chain, staked/wrapped/bridged-BTC forms, versioned
  redeploys, CEXs), fits implied value on clean traded peers (OLS log-mcap on
  log TVL + log chains capped at 5, plus a shrunk economic-group residual
  offset, blended with the 15-nearest-peer median, bounded growth term),
  blind-tests it two ways plus walk-forward against a TVL×multiple baseline,
  derives token odds from a regularised logistic fit on the peer record
  (size, age, growth, group rate; blind Brier-scored), and gives every row a
  10-step farm plan with cost, minutes and transaction count per step plus a
  net-EV waterfall.
- Dashboard: one integrity/validation strip, sortable/filterable board,
  detail view with recomputation, blind-miss band, nearest traded peers and
  the costed waterfall. No network, no framework.

Run locally: `MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>`
Deterministic: two runs write identical bytes.

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/septirifai7-hub/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/septirifai7-hub/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
