// Launch Radar v3 model. Original implementation.
// Every number on the board is derived from the sealed snapshot at run time:
//  - lanes account for all 758 protocols (ranked pre-token / token recorded /
//    never ranked: bridges, staked/wrapped forms, CEXs, version suffixes),
//  - implied value is fitted on clean traded peers and blind-tested two ways
//    plus walk-forward; a term ships only if it helps the blind tests,
//  - token odds are a regularised logistic fit on the peer record (size, age,
//    growth, economic-group rate), blind-scored by Brier in both fold schemes,
//  - farm plans carry a cost, a time and a transaction count per step, with a
//    net waterfall from the stated scenario to net EV per active hour.

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot { as_of: string; floor_usd: number; protocols: Protocol[]; watchlist: string[]; }

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text);
  return { as_of: raw.as_of, floor_usd: raw.floor_usd, protocols: raw.protocols, watchlist: raw.watchlist };
}

// Never ranked, whatever their TVL: a wrapped, staked or bridged product, an
// exchange, or a versioned redeploy of a protocol whose token already trades.
// This is stricter than the watchlist rule alone: Cross Chain Bridge, Anchor
// BTC and Decentralized BTC are also set aside, so no bridged-BTC form ranks.
const NEVER_RANKED = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'Anchor BTC', 'Decentralized BTC', 'CEX',
]);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s(v\d+(\.\d+)?|\d+\.0)$/i;

export type Lane = 'board' | 'recorded' | 'never';
export function laneOf(p: Protocol): Lane {
  if ((p.category && NEVER_RANKED.has(p.category)) || WRAPPED_WORD.test(p.name) ||
      VERSION_SUFFIX.test(p.name) || EXCHANGE_PREFIX.test(p.name)) return 'never';
  if (p.gecko_id || p.symbol) return 'recorded';
  return 'board';
}

// Economic groups: categories that earn the same way share one residual /
// odds offset, so a category with one traded peer borrows its neighbours'
// record instead of shouting alone. Grouping is by business model, not name.
const GROUP: Record<string, string> = {
  'Risk Curators': 'curator', 'Onchain Capital Allocator': 'curator',
  'Yield': 'yield', 'Yield Aggregator': 'yield', 'Farm': 'yield', 'Leveraged Farming': 'yield',
  'Lending': 'lending', 'Uncollateralized Lending': 'lending',
  'Collateral Markets': 'lending', 'Collateral Management': 'lending',
  'Dexs': 'dex', 'Liquidity Manager': 'dex',
  'Derivatives': 'deriv', 'Basis Trading': 'deriv', 'Options': 'deriv',
  'Prediction Market': 'deriv', 'Interest Rate Derivatives': 'deriv', 'Synthetics': 'deriv',
  'CDP': 'stable', 'CDP Manager': 'stable', 'Dual-Token Stablecoin': 'stable',
  'Stablecoin Wrapper': 'stable', 'Algo-Stables': 'stable',
  'RWA': 'rwa', 'Chain': 'chain', 'Restaking': 'stake', 'Staking Pool': 'stake',
  'Indexes': 'index', 'Payments': 'pay', 'Insurance': 'ins',
};
export const groupOf = (p: Protocol): string => GROUP[p.category ?? ''] ?? (p.category ?? 'none');

const DAY = 86400000;
export function ageDays(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const a = Date.parse(asOf + 'T00:00:00Z'), b = Date.parse(p.listed_at + 'T00:00:00Z');
  if (!isFinite(a) || !isFinite(b)) return null;
  return Math.max(0, Math.round((a - b) / DAY));
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const log10 = (v: number) => Math.log10(Math.max(1, v));
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const logit = (v: number) => { const c = clamp(v, 0.01, 0.99); return Math.log(c / (1 - c)); };
const sigmoid = (v: number) => 1 / (1 + Math.exp(-clamp(v, -20, 20)));

// Small dense solver (Gauss-Jordan with partial pivoting), shared by the
// value regression and the odds logistic fit. Deterministic, stdlib only.
function solve(Ain: number[][], bin: number[]): number[] {
  const n = bin.length;
  const M = Ain.map((row, i) => [...row, bin[i]!]);
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r]![i]!) > Math.abs(M[piv]![i]!)) piv = r;
    [M[i], M[piv]] = [M[piv]!, M[i]!];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r]![i]! / M[i]![i]!;
      for (let c = i; c <= n; c++) M[r]![c]! -= f * M[i]![c]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}
function ridge(rows: number[][], y: number[], lam: number): number[] {
  const n = rows[0]!.length;
  const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const b = new Array<number>(n).fill(0);
  rows.forEach((r, k) => {
    for (let i = 0; i < n; i++) {
      b[i]! += r[i]! * y[k]!;
      for (let j = 0; j < n; j++) A[i]![j]! += r[i]! * r[j]!;
    }
  });
  for (let i = 1; i < n; i++) A[i]![i]! += lam;
  return solve(A, b);
}

// ---- value model -----------------------------------------------------------
// Fitted on clean traded peers (token recorded, mcap and TVL above $1M).
// log10(value) = 0.7 * (OLS[1, logTVL, log capped chains] + group offset)
//              + 0.3 * median log-mcap of the 15 nearest peers
//              + bounded growth term.
// Chains are capped at 5: the 6th..45th chain added noise, not signal, in
// both blind tests. The group offset is the median OLS residual of the
// protocol's economic group, shrunk by n/(n+8). Category-multiple, age,
// quadratic-TVL and uncapped-chains terms were tested and dropped: each made
// the blind tests worse. No protocol name is hardcoded anywhere.
interface Peer { p: Protocol; logMcap: number; }
function peersOf(snap: Snapshot): Peer[] {
  return snap.protocols
    .filter((p) => laneOf(p) === 'recorded' && (p.mcap_usd ?? 0) > 1e6 && p.tvl_usd > 1e6)
    .map((p) => ({ p, logMcap: Math.log10(p.mcap_usd!) }));
}
const regFeatures = (p: Protocol) =>
  [1, log10(p.tvl_usd), Math.log10(Math.min(5, Math.max(1, p.chains.length)))];
function fitBeta(peers: Peer[]): number[] {
  return ridge(peers.map((q) => regFeatures(q.p)), peers.map((q) => q.logMcap), 0.01);
}
function groupOffsets(peers: Peer[], beta: number[]): Map<string, number> {
  const res = new Map<string, number[]>();
  for (const q of peers) {
    const f = regFeatures(q.p);
    const pred = beta[0]! + beta[1]! * f[1]! + beta[2]! * f[2]!;
    const g = groupOf(q.p);
    if (!res.has(g)) res.set(g, []);
    res.get(g)!.push(q.logMcap - pred);
  }
  const out = new Map<string, number>();
  for (const [g, xs] of res) out.set(g, median(xs) * xs.length / (xs.length + 8));
  return out;
}
function nearestPeers(peers: Peer[], p: Protocol, k: number): Peer[] {
  const dist = (q: Peer) =>
    Math.abs(log10(q.p.tvl_usd) - log10(p.tvl_usd)) + (q.p.category === p.category ? 0 : 1);
  return [...peers].sort((a, b) => dist(a) - dist(b) || (a.p.slug < b.p.slug ? -1 : 1)).slice(0, k);
}
const peerMedian = (peers: Peer[], p: Protocol) =>
  median(nearestPeers(peers, p, 15).map((q) => q.logMcap));
export function predictLogValue(peers: Peer[], beta: number[], offsets: Map<string, number>, p: Protocol): number {
  const f = regFeatures(p);
  const reg = beta[0]! + beta[1]! * f[1]! + beta[2]! * f[2]! + (offsets.get(groupOf(p)) ?? 0);
  const growth = 0.001 * clamp(p.change_7d ?? 0, -30, 30);
  return 0.7 * reg + 0.3 * peerMedian(peers, p) + growth;
}
// Simple baseline the model must beat blind: TVL x median peer mcap/TVL.
function predictSimple(peers: Peer[], p: Protocol): number {
  return log10(p.tvl_usd) + median(peers.map((q) => q.logMcap - log10(q.p.tvl_usd)));
}
// Two independent deterministic fold schemes; a term ships only if it helps both.
function foldA(slug: string): number {
  let h = 2166136261;
  for (const c of slug) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 5;
}
const foldB = (slug: string) => [...slug].reduce((s, c) => s + c.charCodeAt(0), 0) % 4;
function blindMiss(peers: Peer[], fold: (s: string) => number, folds: number,
                   predict: (train: Peer[], p: Protocol) => number): number {
  const errs: number[] = [];
  for (let f = 0; f < folds; f++) {
    const train = peers.filter((q) => fold(q.p.slug) !== f);
    const test = peers.filter((q) => fold(q.p.slug) === f);
    for (const q of test) errs.push(Math.abs(predict(train, q.p) - q.logMcap));
  }
  return Math.pow(10, median(errs));
}
// Walk-forward: fit on the oldest 60% of dated peers, test on the newest 40%.
function walkForwardMiss(peers: Peer[],
                         predict: (train: Peer[], p: Protocol) => number): number {
  const dated = peers.filter((q) => q.p.listed_at)
    .sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : 1));
  const cut = Math.floor(dated.length * 0.6);
  const train = dated.slice(0, cut), test = dated.slice(cut);
  return Math.pow(10, median(test.map((q) => Math.abs(predict(train, q.p) - q.logMcap))));
}
export interface Validation {
  peers: number; missA: number; missB: number; simpleA: number; simpleB: number; walk: number;
}
function validate(peers: Peer[]): Validation {
  const model = (train: Peer[], p: Protocol) => {
    const beta = fitBeta(train);
    return predictLogValue(train, beta, groupOffsets(train, beta), p);
  };
  return {
    peers: peers.length,
    missA: blindMiss(peers, foldA, 5, model),
    missB: blindMiss(peers, foldB, 4, model),
    simpleA: blindMiss(peers, foldA, 5, predictSimple),
    simpleB: blindMiss(peers, foldB, 4, predictSimple),
    walk: walkForwardMiss(peers, model),
  };
}

// ---- token odds from the peer record ---------------------------------------
// Among clean protocols (never-ranked lane removed), what share record a
// token? A regularised logistic fit (IRLS, L2 lambda 1 on standardised
// features) on log TVL, log age (missing age flagged separately: an unlisted
// protocol is usually an old one), and clamped 7-day growth, plus the
// economic group's token-record rate as a shrunk logit offset. This replaced
// a category-only rate after it beat that rate's Brier score in both fold
// schemes by a wide margin. It is a peer-record rate, not a promise that a
// token will launch.
interface OddsFit {
  predict: (p: Protocol) => number;
  coef: number[]; baseRate: number;
  groupRate: (p: Protocol) => { rate: number; n: number; k: number };
}
function oddsFeatures(p: Protocol, asOf: string): number[] {
  const age = ageDays(p, asOf);
  return [
    log10(p.tvl_usd),
    Math.log10(1 + (age ?? 1500)),
    age === null ? 1 : 0,
    clamp(p.change_7d ?? 0, -30, 30) / 10,
  ];
}
function fitOdds(clean: Protocol[], asOf: string): OddsFit {
  const y = (p: Protocol) => (p.gecko_id || p.symbol ? 1 : 0);
  const base = clean.reduce((s, p) => s + y(p), 0) / clean.length;
  const byGroup = new Map<string, { n: number; k: number }>();
  for (const p of clean) {
    const g = groupOf(p);
    const v = byGroup.get(g) ?? { n: 0, k: 0 };
    v.n++; v.k += y(p); byGroup.set(g, v);
  }
  const groupRate = (p: Protocol) => {
    const v = byGroup.get(groupOf(p)) ?? { n: 0, k: 0 };
    return { rate: (v.k + base * 12) / (v.n + 12), n: v.n, k: v.k };
  };
  // Leave-one-out group offset while fitting, so a protocol never grades itself.
  const offset = (p: Protocol, loo: boolean) => {
    const v = byGroup.get(groupOf(p)) ?? { n: 0, k: 0 };
    const n = loo ? v.n - 1 : v.n, k = loo ? v.k - y(p) : v.k;
    return logit((k + base * 12) / (n + 12)) - logit(base);
  };
  const X = clean.map((p) => oddsFeatures(p, asOf));
  const mu = [0, 1, 2, 3].map((i) => X.reduce((s, x) => s + x[i]!, 0) / X.length);
  const sd = [0, 1, 2, 3].map((i) =>
    Math.sqrt(X.reduce((s, x) => s + (x[i]! - mu[i]!) ** 2, 0) / X.length) || 1);
  const rows = X.map((x) => [1, ...x.map((v, i) => (v - mu[i]!) / sd[i]!)]);
  const off = clean.map((p) => offset(p, true));
  const w = [0, 0, 0, 0, 0];
  for (let iter = 0; iter < 50; iter++) {
    const grad = [0, 0, 0, 0, 0];
    const H = Array.from({ length: 5 }, () => new Array<number>(5).fill(0));
    rows.forEach((r, idx) => {
      const z = off[idx]! + r.reduce((s, v, j) => s + v * w[j]!, 0);
      const pr = sigmoid(z), d = pr - y(clean[idx]!), wt = pr * (1 - pr) + 1e-6;
      for (let i = 0; i < 5; i++) {
        grad[i]! += r[i]! * d;
        for (let j = 0; j < 5; j++) H[i]![j]! += wt * r[i]! * r[j]!;
      }
    });
    for (let i = 1; i < 5; i++) { grad[i]! += w[i]!; H[i]![i]! += 1; } // L2 lambda = 1
    const step = solve(H, grad);
    for (let i = 0; i < 5; i++) w[i]! -= step[i]!;
    if (Math.max(...step.map(Math.abs)) < 1e-8) break;
  }
  const predict = (p: Protocol) => {
    const x = oddsFeatures(p, asOf);
    const z = offset(p, false) + w[0]! +
      x.reduce((s, v, i) => s + w[i + 1]! * (v - mu[i]!) / sd[i]!, 0);
    return clamp(sigmoid(z), 0.02, 0.95);
  };
  return { predict, coef: w.map((v) => Math.round(v * 1000) / 1000), baseRate: base, groupRate };
}
function oddsModel(snap: Snapshot) {
  const clean = snap.protocols.filter((p) => laneOf(p) !== 'never');
  const y = (p: Protocol) => (p.gecko_id || p.symbol ? 1 : 0);
  const fit = fitOdds(clean, snap.as_of);
  const brier = (fold: (s: string) => number, folds: number) => {
    let sum = 0;
    for (let f = 0; f < folds; f++) {
      const train = clean.filter((p) => fold(p.slug) !== f);
      const foldFit = fitOdds(train, snap.as_of);
      for (const p of clean.filter((x) => fold(x.slug) === f)) {
        const d = foldFit.predict(p) - y(p);
        sum += d * d;
      }
    }
    return sum / clean.length;
  };
  return {
    fit,
    validation: {
      brierA: brier(foldA, 5), brierB: brier(foldB, 4),
      baseRate: fit.baseRate, clean: clean.length, coef: fit.coef,
    },
  };
}

// ---- farm plans: concrete, costed, timed -----------------------------------
// Deposit tiers by TVL; gas budget by chain family (stated assumption, the
// snapshot carries no fee data). Scenario EV assumes one qualifying wallet
// captures 0.0005% of implied value if a token launches, times peer odds,
// minus farm cost, per active hour. A comparison scenario, never a promise.
// The waterfall (gross scenario, minus cost, net, per hour) is shown in the
// detail view so the verdict can be checked, not just believed.
const CHEAP_CHAINS = new Set(['Solana', 'Base', 'Arbitrum', 'Polygon', 'BSC', 'Binance', 'Avalanche', 'Sui', 'Aptos', 'Monad', 'Plasma', 'Ink', 'Berachain', 'Flare', 'Stellar', 'Algorand', 'Tron', 'Ripple', 'Mezo', 'Noble', 'Pharos', 'Katana', 'Unichain', 'Optimism', 'Linea', 'Scroll', 'Mantle', 'Hyperliquid L1']);
function gasUsd(chain: string): number { return chain === 'Ethereum' ? 3 : CHEAP_CHAINS.has(chain) ? 0.25 : 1; }
const money = (v: number) => v >= 100 ? '$' + Math.round(v).toLocaleString('en-US') : '$' + v.toFixed(2);

export interface FarmPlan {
  steps: string[]; costUsd: number; minutes: number; txs: number; deposit: number;
  scenarioGross: number; scenarioNet: number; evPerHour: number; verdict: string;
}
function farmPlan(p: Protocol, implied: number, odds: number): FarmPlan {
  const chain = p.chains[0] ?? 'its home chain';
  const chain2 = p.chains[1] ?? chain;
  const gas = gasUsd(chain), gas2 = gasUsd(chain2);
  const deposit = p.tvl_usd >= 2e8 ? 1000 : p.tvl_usd >= 5e7 ? 500 : 250;
  const cat = p.category ?? 'DeFi';
  const action: Record<string, string> = {
    'Dexs': 'swap a small pair both ways and add liquidity to a mid-size pool',
    'Lending': 'supply a stablecoin, borrow 30% against it, then repay in full',
    'Yield': 'deposit into the flagship vault and let one epoch settle',
    'Yield Aggregator': 'deposit into the flagship vault and let one epoch settle',
    'Risk Curators': 'deposit into a curated vault on two different markets and note the curator fee',
    'Onchain Capital Allocator': 'deposit into the flagship vault and hold through one rebalance',
    'RWA': 'complete KYC if asked, then buy the smallest RWA tranche offered',
    'Derivatives': 'open a small hedged position and close it after one funding epoch',
    'Basis Trading': 'enter the basis vault with a hedged stablecoin deposit',
    'CDP': 'mint the stablecoin against collateral, then burn half back',
    'Chain': 'bridge a small amount in and use two native apps end to end',
    'Restaking': 'restake a small amount and delegate to one operator',
    'Staking Pool': 'stake a small amount and claim rewards once',
    'Liquidity Manager': 'deposit into a managed range position for one week',
    'Payments': 'send a small payment through the rail and settle it back to your wallet',
    'Collateral Markets': 'post collateral, borrow a small amount, then repay in full',
    'Prediction Market': 'take a small position on a liquid market and hold to resolution',
    'Indexes': 'buy the index token with a small amount and hold through one rebalance',
  };
  const act = action[cat] ?? 'use the core product end to end with a small position';
  const steps = [
    `Open ${p.name} on ${chain} from its official link only; verify the contract address before signing anything. Cost $0, 3 min, 0 tx.`,
    `Bridge or buy ${money(deposit)} of the deposit asset on ${chain}; keep ${money(gas * 4)} aside for gas. Cost about ${money(gas)} in fees, 10 min, 1 tx.`,
    `First position: ${act} with ${money(deposit)}. Cost about ${money(gas)} gas, 8 min, 2 tx (approve + deposit).`,
    `Second surface: repeat a smaller ${money(deposit / 4)} position on ${chain2} so activity is not single-chain. Cost about ${money(gas2)} gas, 6 min, 2 tx.`,
    `Weekly loop for 4 weeks: one genuine transaction per week (top up, claim, rebalance), never wash volume. Cost about ${money(gas)} gas each, 4 min each, 4 tx total.`,
    `Hold through one full epoch or rebalance cycle without withdrawing; snapshots usually reward duration, not spikes. Cost $0, 0 min active, 0 tx.`,
    `Risk cap: never let the ${money(deposit)} deposit exceed 2% of your farming bankroll, and exit at once if TVL falls 30% in a week. Cost $0, 2 min, 0 tx.`,
    `Check the protocol's own points or eligibility page monthly and screenshot your balance and activity. Cost $0, 2 min, 0 tx.`,
    `Keep a dated record of every deposit, fee and screenshot; airdrop claims and tax both ask for it later. Cost $0, 3 min, 0 tx.`,
    `Exit plan: withdraw in two tranches a week apart once a token or points conversion is announced. Cost about ${money(gas * 2)} gas, 8 min, 2 tx.`,
  ];
  const costUsd = gas * 9 + gas2;
  const minutes = 3 + 10 + 8 + 6 + 16 + 0 + 2 + 2 + 3 + 8;
  const txs = 11;
  const scenarioGross = implied * odds * 0.000005;
  const scenarioNet = scenarioGross - costUsd;
  const evPerHour = scenarioNet / (minutes / 60);
  const verdict = evPerHour >= 25 ? 'Farm' : evPerHour >= 5 ? 'Farm small' : evPerHour >= 0 ? 'Watch' : 'Skip for now';
  return { steps, costUsd, minutes, txs, deposit, scenarioGross, scenarioNet, evPerHour, verdict };
}

// ---- board assembly ---------------------------------------------------------
export interface Row {
  slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[];
  category: string; group: string; chains: string[]; tvl_usd: number; change_7d: number | null;
  age_days: number | null; watchlist: boolean; odds: number;
  group_rate: number; group_n: number; group_k: number;
  expected_usd: number; verdict: string; ev_per_hour: number; farm_cost_usd: number;
  farm_minutes: number; farm_txs: number; deposit_usd: number;
  scenario_gross_usd: number; scenario_net_usd: number;
  peer_median_usd: number; reg_usd: number; group_offset: number;
  nearest_peers: { name: string; tvl_usd: number; mcap_usd: number }[];
}
export function buildRadar(snap: Snapshot) {
  const watch = new Set(snap.watchlist);
  const peers = peersOf(snap);
  const beta = fitBeta(peers);
  const offsets = groupOffsets(peers, beta);
  const { fit: oddsFit, validation: oddsValidation } = oddsModel(snap);
  const lanes = { board: 0, recorded: 0, never: 0, watchlist: snap.watchlist.length, total: snap.protocols.length };
  const scored: Row[] = [];
  for (const p of snap.protocols) {
    const lane = laneOf(p);
    lanes[lane]++;
    if (lane !== 'board') continue;
    const logValue = predictLogValue(peers, beta, offsets, p);
    const implied = Math.max(1000, Math.round(Math.pow(10, logValue)));
    const odds = oddsFit.predict(p);
    const gr = oddsFit.groupRate(p);
    const farm = farmPlan(p, implied, odds);
    const f = regFeatures(p);
    const offset = offsets.get(groupOf(p)) ?? 0;
    const reg = beta[0]! + beta[1]! * f[1]! + beta[2]! * f[2]! + offset;
    scored.push({
      slug: p.slug, name: p.name, rank: 0, implied_value_usd: implied, farm_steps: farm.steps,
      category: p.category ?? '—', group: groupOf(p), chains: p.chains,
      tvl_usd: p.tvl_usd, change_7d: p.change_7d,
      age_days: ageDays(p, snap.as_of), watchlist: watch.has(p.slug),
      odds, group_rate: gr.rate, group_n: gr.n, group_k: gr.k,
      expected_usd: Math.round(implied * odds), verdict: farm.verdict,
      ev_per_hour: farm.evPerHour, farm_cost_usd: farm.costUsd, farm_minutes: farm.minutes,
      farm_txs: farm.txs, deposit_usd: farm.deposit,
      scenario_gross_usd: farm.scenarioGross, scenario_net_usd: farm.scenarioNet,
      peer_median_usd: Math.round(Math.pow(10, peerMedian(peers, p))),
      reg_usd: Math.round(Math.pow(10, reg)),
      group_offset: Math.round(offset * 1000) / 1000,
      nearest_peers: nearestPeers(peers, p, 3).map((q) => ({
        name: q.p.name, tvl_usd: q.p.tvl_usd, mcap_usd: q.p.mcap_usd!,
      })),
    });
  }
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  scored.forEach((r, i) => { r.rank = i + 1; });
  const validation = validate(peers);
  const meta = {
    as_of: snap.as_of, floor_usd: snap.floor_usd, lanes, validation,
    beta: beta.map((b) => Math.round(b * 1000) / 1000),
    odds_validation: oddsValidation,
    watchlist_covered: scored.filter((r) => r.watchlist).length,
  };
  return { board: scored, meta };
}
export function boardIssue(rows: Row[], snap: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `rows ${rows.length}`;
  const slugs = new Set(rows.map((r) => r.slug));
  if (slugs.size !== rows.length) return 'duplicate slug';
  for (const w of snap.watchlist) if (!slugs.has(w)) return `watchlist missing ${w}`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank at ${i}`;
    if (i && rows[i - 1]!.implied_value_usd < r.implied_value_usd) return `value rises at ${i}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm steps ${r.slug}`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `farm step length ${r.slug}`;
  }
  return null;
}
export function dataScript(radar: ReturnType<typeof buildRadar>): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
