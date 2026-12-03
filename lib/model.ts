// Launch Radar v2 model. Original implementation.
// Every number on the board is derived from the sealed snapshot at run time:
//  - lanes account for all protocols (ranked pre-token / token recorded / never ranked),
//  - implied value is fitted on clean traded peers and blind-tested two ways,
//  - token odds come from the peer record (share of clean peers recording a token),
//  - farm plans carry a cost, a time and a transaction count per step.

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

// Categories that are a wrapped / staked / bridged product or an exchange:
// never ranked, whatever their TVL, because their token already trades elsewhere.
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

// ---- value model -----------------------------------------------------------
// Fitted on clean traded peers (token recorded, mcap and TVL above $1M).
// log10(value) = 0.7 * OLS[1, logTVL, logChains] + 0.3 * median log-mcap of
// the 15 nearest peers (distance in logTVL, +1 when the category differs),
// plus a small bounded growth term. Category-multiple, age and quadratic
// terms were tested and dropped: each made both blind tests worse.
interface Peer { p: Protocol; logMcap: number; }
function peersOf(snap: Snapshot): Peer[] {
  return snap.protocols
    .filter((p) => laneOf(p) === 'recorded' && (p.mcap_usd ?? 0) > 1e6 && p.tvl_usd > 1e6)
    .map((p) => ({ p, logMcap: Math.log10(p.mcap_usd!) }));
}
function ols(rows: number[][], y: number[]): number[] {
  const n = rows[0]!.length;
  const A = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) =>
      j < n
        ? rows.reduce((s, r) => s + r[i]! * r[j]!, 0) + (i === j && i > 0 ? 0.01 : 0)
        : rows.reduce((s, r, k) => s + r[i]! * y[k]!, 0)));
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r]![i]!) > Math.abs(A[piv]![i]!)) piv = r;
    [A[i], A[piv]] = [A[piv]!, A[i]!];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = A[r]![i]! / A[i]![i]!;
      for (let c = i; c <= n; c++) A[r]![c]! -= f * A[i]![c]!;
    }
  }
  return A.map((row, i) => row[n]! / row[i]!);
}
const regFeatures = (p: Protocol) => [1, log10(p.tvl_usd), Math.log10(Math.max(1, p.chains.length))];
function fitBeta(peers: Peer[]): number[] {
  return ols(peers.map((q) => regFeatures(q.p)), peers.map((q) => q.logMcap));
}
function peerMedian(peers: Peer[], p: Protocol): number {
  const near = [...peers]
    .sort((a, b) => {
      const d = (q: Peer) =>
        Math.abs(log10(q.p.tvl_usd) - log10(p.tvl_usd)) + (q.p.category === p.category ? 0 : 1);
      return d(a) - d(b) || (a.p.slug < b.p.slug ? -1 : 1);
    })
    .slice(0, 15);
  return median(near.map((q) => q.logMcap));
}
export function predictLogValue(peers: Peer[], beta: number[], p: Protocol): number {
  const reg = beta[0]! + beta[1]! * log10(p.tvl_usd) + beta[2]! * Math.log10(Math.max(1, p.chains.length));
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
export interface Validation { peers: number; missA: number; missB: number; simpleA: number; simpleB: number; }
function validate(peers: Peer[]): Validation {
  const model = (train: Peer[], p: Protocol) => predictLogValue(train, fitBeta(train), p);
  return {
    peers: peers.length,
    missA: blindMiss(peers, foldA, 5, model),
    missB: blindMiss(peers, foldB, 4, model),
    simpleA: blindMiss(peers, foldA, 5, predictSimple),
    simpleB: blindMiss(peers, foldB, 4, predictSimple),
  };
}

// ---- token odds from the peer record ---------------------------------------
// Among clean protocols (never-ranked lane removed), what share record a
// token? Category rate shrunk toward the global rate (shrinkage 12). A
// size/growth/age/chains logistic blend was blind-tested and dropped: it
// worsened the Brier score in both fold schemes. This is a peer-record rate,
// not a promise that a token will launch.
function oddsModel(snap: Snapshot) {
  const clean = snap.protocols.filter((p) => laneOf(p) !== 'never');
  const y = (p: Protocol) => (p.gecko_id || p.symbol ? 1 : 0);
  const base = clean.reduce((s, p) => s + y(p), 0) / clean.length;
  const byCat = new Map<string, { n: number; k: number }>();
  for (const p of clean) {
    const c = byCat.get(p.category ?? '—') ?? { n: 0, k: 0 };
    c.n++; c.k += y(p); byCat.set(p.category ?? '—', c);
  }
  const rate = (train: Protocol[], p: Protocol) => {
    const b = train.reduce((s, q) => s + y(q), 0) / train.length;
    const v = train.filter((q) => q.category === p.category);
    return (v.reduce((s, q) => s + y(q), 0) + b * 12) / (v.length + 12);
  };
  // Blind Brier score of the odds model, both fold schemes.
  const brier = (fold: (s: string) => number, folds: number) => {
    let sum = 0;
    for (let f = 0; f < folds; f++) {
      const train = clean.filter((q) => fold(q.slug) !== f);
      for (const q of clean.filter((x) => fold(x.slug) === f)) {
        const d = clamp(rate(train, q), 0.02, 0.95) - y(q);
        sum += d * d;
      }
    }
    return sum / clean.length;
  };
  const validation = { brierA: brier(foldA, 5), brierB: brier(foldB, 4), baseRate: base, clean: clean.length };
  const oddsOf = (p: Protocol) => {
    const c = byCat.get(p.category ?? '—');
    const catRate = c ? (c.k + base * 12) / (c.n + 12) : base;
    return { odds: clamp(catRate, 0.02, 0.95), catRate, catN: c?.n ?? 0, catK: c?.k ?? 0 };
  };
  return { oddsOf, validation };
}

// ---- farm plans: concrete, costed, timed -----------------------------------
// Deposit tiers by TVL; gas budget by chain family (stated assumption, the
// snapshot carries no fee data). Scenario EV assumes one qualifying wallet
// captures 0.0005% of implied value if a token launches, times peer odds,
// minus farm cost, per active hour. A comparison scenario, never a promise.
const CHEAP_CHAINS = new Set(['Solana', 'Base', 'Arbitrum', 'Polygon', 'BSC', 'Binance', 'Avalanche', 'Sui', 'Aptos', 'Monad', 'Plasma', 'Ink', 'Berachain', 'Flare', 'Stellar', 'Algorand', 'Tron', 'Ripple', 'Mezo', 'Noble', 'Pharos', 'Katana', 'Unichain', 'Optimism', 'Linea', 'Scroll', 'Mantle', 'Hyperliquid L1']);
function gasUsd(chain: string): number { return chain === 'Ethereum' ? 3 : CHEAP_CHAINS.has(chain) ? 0.25 : 1; }
const money = (v: number) => v >= 100 ? '$' + Math.round(v).toLocaleString('en-US') : '$' + v.toFixed(2);

export interface FarmPlan { steps: string[]; costUsd: number; minutes: number; txs: number; deposit: number; evPerHour: number; verdict: string; }
function farmPlan(p: Protocol, implied: number, odds: number): FarmPlan {
  const chain = p.chains[0] ?? 'its home chain';
  const gas = gasUsd(chain);
  const deposit = p.tvl_usd >= 2e8 ? 1000 : p.tvl_usd >= 5e7 ? 500 : 250;
  const cat = p.category ?? 'DeFi';
  const action: Record<string, string> = {
    'Dexs': 'swap a small pair both ways and add liquidity to a mid-size pool',
    'Lending': 'supply a stablecoin, borrow 30% against it, then repay in full',
    'Yield': 'deposit into the flagship vault and let one epoch settle',
    'Yield Aggregator': 'deposit into the flagship vault and let one epoch settle',
    'Risk Curators': 'deposit into a curated vault on two different markets',
    'Onchain Capital Allocator': 'deposit into the flagship vault and hold through one rebalance',
    'RWA': 'complete KYC if asked, then buy the smallest RWA tranche offered',
    'Derivatives': 'open a small hedged position and close it after one funding epoch',
    'Basis Trading': 'enter the basis vault with a hedged stablecoin deposit',
    'CDP': 'mint the stablecoin against collateral, then burn half back',
    'Chain': 'bridge a small amount in and use two native apps end to end',
    'Restaking': 'restake a small amount and delegate to one operator',
    'Staking Pool': 'stake a small amount and claim rewards once',
    'Liquidity Manager': 'deposit into a managed range position for one week',
  };
  const act = action[cat] ?? 'use the core product end to end with a small position';
  const steps = [
    `Open ${p.name} on ${chain} from its official link only; verify the contract address before signing anything. Cost $0, 3 min, 0 tx.`,
    `Bridge or buy ${money(deposit)} of the deposit asset on ${chain}; keep ${money(gas * 4)} aside for gas. Cost about ${money(gas)} in fees, 10 min, 1 tx.`,
    `First position: ${act} with ${money(deposit)}. Cost about ${money(gas)} gas, 8 min, 2 tx (approve + deposit).`,
    `Second surface: repeat a smaller ${money(deposit / 4)} position on ${p.chains[1] ?? chain} so activity is not single-chain. Cost about ${money(gasUsd(p.chains[1] ?? chain))} gas, 6 min, 2 tx.`,
    `Weekly loop for 4 weeks: one genuine transaction per week (top up, claim, rebalance), never wash volume. Cost about ${money(gas)} gas each, 4 min each, 4 tx total.`,
    `Hold through one full epoch or rebalance cycle without withdrawing; snapshots usually reward duration, not spikes. Cost $0, 0 min active, 0 tx.`,
    `Check the protocol's own points or eligibility page monthly and screenshot your balance and activity. Cost $0, 2 min, 0 tx.`,
    `Exit plan: withdraw in two tranches a week apart once a token or points conversion is announced. Cost about ${money(gas * 2)} gas, 8 min, 2 tx.`,
  ];
  const costUsd = gas * 9 + gasUsd(p.chains[1] ?? chain);
  const minutes = 3 + 10 + 8 + 6 + 16 + 0 + 2 + 8;
  const txs = 11;
  const scenarioEv = implied * odds * 0.000005;
  const evPerHour = (scenarioEv - costUsd) / (minutes / 60);
  const verdict = evPerHour >= 25 ? 'Farm' : evPerHour >= 5 ? 'Farm small' : evPerHour >= 0 ? 'Watch' : 'Skip for now';
  return { steps, costUsd, minutes, txs, deposit, evPerHour, verdict };
}

// ---- board assembly ---------------------------------------------------------
export interface Row {
  slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[];
  category: string; chains: string[]; tvl_usd: number; change_7d: number | null;
  age_days: number | null; watchlist: boolean; odds: number; cat_rate: number; cat_n: number; cat_k: number;
  expected_usd: number; verdict: string; ev_per_hour: number; farm_cost_usd: number;
  farm_minutes: number; farm_txs: number; deposit_usd: number; peer_median_usd: number; reg_usd: number;
}
export function buildRadar(snap: Snapshot) {
  const watch = new Set(snap.watchlist);
  const peers = peersOf(snap);
  const beta = fitBeta(peers);
  const { oddsOf, validation: oddsValidation } = oddsModel(snap);
  const lanes = { board: 0, recorded: 0, never: 0, watchlist: snap.watchlist.length, total: snap.protocols.length };
  const scored: Row[] = [];
  for (const p of snap.protocols) {
    const lane = laneOf(p);
    lanes[lane]++;
    if (lane !== 'board') continue;
    const logValue = predictLogValue(peers, beta, p);
    const implied = Math.max(1000, Math.round(Math.pow(10, logValue)));
    const { odds, catRate, catN, catK } = oddsOf(p);
    const farm = farmPlan(p, implied, odds);
    const reg = beta[0]! + beta[1]! * log10(p.tvl_usd) + beta[2]! * Math.log10(Math.max(1, p.chains.length));
    scored.push({
      slug: p.slug, name: p.name, rank: 0, implied_value_usd: implied, farm_steps: farm.steps,
      category: p.category ?? '—', chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d,
      age_days: ageDays(p, snap.as_of), watchlist: watch.has(p.slug),
      odds, cat_rate: catRate, cat_n: catN, cat_k: catK,
      expected_usd: Math.round(implied * odds), verdict: farm.verdict,
      ev_per_hour: farm.evPerHour, farm_cost_usd: farm.costUsd, farm_minutes: farm.minutes,
      farm_txs: farm.txs, deposit_usd: farm.deposit,
      peer_median_usd: Math.round(Math.pow(10, peerMedian(peers, p))),
      reg_usd: Math.round(Math.pow(10, reg)),
    });
  }
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  scored.forEach((r, i) => { r.rank = i + 1; });
  const validation = validate(peers);
  const meta = {
    as_of: snap.as_of, floor_usd: snap.floor_usd, lanes, validation,
    beta: beta.map((b) => Math.round(b * 1000) / 1000), odds_validation: oddsValidation,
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
