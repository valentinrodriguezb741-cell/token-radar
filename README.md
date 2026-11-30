[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/valentinrodriguezb741-cell/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/valentinrodriguezb741-cell/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Built for the [make.fun token-radar-01 bounty](https://make.fun/bounty/token-radar-01): build the best token launch radar.

# Token Radar — make.fun token-radar-01

A token launch radar: it reads a sealed DefiLlama snapshot, ranks every
protocol that records no token (and is not a wrapped, staked or bridged
product of a token that trades) by an implied launch value, and hands in a
static dashboard with a board, a detail view per protocol and farm plans.

## Model (`lib/model.ts`, version `radar-2-peer`)

```
implied = TVL × peer multiple × growth multiplier × maturity multiplier × chain multiplier
```

- **Peer multiple**: median mcap/TVL of the live-token protocols in the
  same category, winsorised at 3.0, blended toward the global median with
  credibility weight n/(n+6), capped at twice the global median when a
  category has fewer than 3 live peers, and clamped to 0.08–0.60.
  Computed from the snapshot at run time; no protocol name is special-cased.
- **Growth**: 7-day TVL change clamped to −50%…+150%, as `1 + change × 0.6`.
- **Maturity**: 0.75 for a new listing rising to 1.20 at four years with no
  token (365 days when no listing date is reported).
- **Reach**: +2% per extra chain, capped at +10%.

The board ranks all 198 rankable pre-token protocols in the snapshot
(the 40 on the watchlist plus 158 below the $50M floor). The 30 largest
live-token protocols are shown separately, never mixed into the ranking.
Each row carries a 7-step farm plan with a cost and a time per step.

## Run

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Node 22.18+ (standard library only, no install). The run is deterministic:
the same snapshot bytes always write the same output bytes. Output goes to
`out/`: `board.json`, `data.js`, `dashboard/`, `screenshots/`, `dossier.json`.

## Screenshots

Rendered at 1440×900 in headless Chromium from `out/dashboard/`:

1. `1-board.png` — the board
2. `2-detail.png` — a protocol detail view (`#detail=<slug>`)
3. `3-filtered.png` — a filtered view (`#cat=Risk Curators`)

Implied values are this entry's own claim. "Records no token" is
DefiLlama's record, not proof a protocol has none. Nothing here is
financial advice.
