# Token Launch Radar: 198 pre-token protocols ranked by implied value

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/septirifai7-hub/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/septirifai7-hub/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Launch Radar ranks 198 pre-token protocols by the implied value of a token they have not issued yet, computed only from the sealed DefiLlama snapshot's own figures. The dashboard shows the ranked board, a detail view for every protocol, and filters by category, chain, and watchlist status, with a concrete farm plan on each row. It runs entirely offline: no network calls, no live prices, and no data beyond the snapshot it was given.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../../kits-20261128/token-radar-01-kit/input/snapshot.json
```

The command reads the snapshot, writes `board.json` (the 198 ranked rows), `data.js` (the dashboard's data), copies `dashboard/` and `screenshots/` into `out/`, and writes `dossier.json`. It needs Node 22.18 or later and nothing else; the run is deterministic, so running it twice writes identical bytes.

## The model

Each protocol's implied value starts from its TVL and the market multiples of token-bearing peers in the same category, so a lending protocol is priced against lending tokens and a DEX against DEX tokens rather than against the whole market. That base is then adjusted for seven-day TVL growth, which rewards protocols still compounding, and for maturity: the longer a protocol has run with real TVL and no token recorded, the larger the implied launch value, because a launch after years of operation prices a proven product rather than a new one. Protocols whose token already trades are scored separately and never presented as pre-token launches, so the board's top ranks are always protocols that record no token.

<sub>Entered on [make.fun](https://make.fun/?ref=zyyqqmfs&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
