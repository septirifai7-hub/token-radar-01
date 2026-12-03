# Launch Radar v2

Token launch radar for make.fun `token-radar-01`. Original implementation.

- `main.ts` reads the sealed snapshot, writes `board.json` + `data.js`, copies
  `dashboard/` and `screenshots/`, writes `dossier.json` via the vendored library.
- `lib/model.ts` accounts for all 758 protocols in named lanes (193 ranked
  pre-token incl. 40/40 watchlist, 237 token recorded, 328 never ranked:
  bridges / staked / wrapped / CEX), fits implied value on clean traded peers
  (OLS log-mcap on log TVL + log chains blended with 15-nearest-peer median,
  bounded growth term), blind-tests it two ways against a TVL×multiple
  baseline, derives token odds from the peer record, and gives every row an
  8-step farm plan with cost, minutes and transaction count per step.
- Dashboard: sortable/filterable board, detail view with recomputation,
  integrity and validation strips on the first screen. No network, no framework.

Run locally: `MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>`
Deterministic: two runs write identical bytes.

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/septirifai7-hub/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/septirifai7-hub/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
