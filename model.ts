// token-radar-01 valuation model — radar-2
// Deterministic: snapshot figures only, standard library only, no network,
// no Date.now(), no randomness. Two runs on the same snapshot bytes produce
// identical output.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: "pre-token";
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarData {
  asOf: string;
  floorUsd: number;
  model: {
    name: string;
    version: string;
    formula: string;
    globalMultiple: number;
    growthClamp: [number, number];
  };
  multiples: { category: string; multiple: number; n: number }[];
  watchlist: string[];
  rows: BoardRow[];
  livePeers: {
    slug: string;
    name: string;
    category: string | null;
    tvl_usd: number;
    mcap_usd: number;
    ratio: number;
  }[];
}

const VERSION_MARKER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_IMPLIED = 100000000000000;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function fail(msg: string): never {
  throw new Error(`invalid snapshot: ${msg}`);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) fail("median of empty peer set");
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Whole days from a YYYY-MM-DD date to the snapshot as_of date (UTC). */
function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) fail(`bad date ${from} / ${to}`);
  return Math.round((b - a) / DAY_MS);
}

function fmtMoney(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

function fmtTvl(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  return fmtMoney(n);
}

export function parseSnapshot(json: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    fail("not valid JSON");
  }
  if (!isRecord(raw)) fail("top level must be an object");
  if (typeof raw.as_of !== "string" || !DATE_RE.test(raw.as_of)) {
    fail("as_of must be a YYYY-MM-DD string");
  }
  if (typeof raw.source !== "string" || raw.source.length === 0) {
    fail("source must be a non-empty string");
  }
  if (!isFiniteNumber(raw.floor_usd) || raw.floor_usd < 0) {
    fail("floor_usd must be a finite non-negative number");
  }
  if (!Array.isArray(raw.protocols)) fail("protocols must be an array");
  if (!Array.isArray(raw.watchlist)) fail("watchlist must be an array");

  const seen = new Set<string>();
  const protocols: SnapshotProtocol[] = raw.protocols.map((p, i) => {
    if (!isRecord(p)) fail(`protocols[${i}] must be an object`);
    if (typeof p.slug !== "string" || p.slug.length === 0) {
      fail(`protocols[${i}].slug must be a non-empty string`);
    }
    if (seen.has(p.slug)) fail(`duplicate slug ${p.slug}`);
    seen.add(p.slug);
    if (typeof p.name !== "string" || p.name.length === 0) {
      fail(`protocols[${i}].name must be a non-empty string`);
    }
    if (!(p.category === null || typeof p.category === "string")) {
      fail(`protocols[${i}].category must be a string or null`);
    }
    if (
      !Array.isArray(p.chains) ||
      p.chains.some((c) => typeof c !== "string" || c.length === 0)
    ) {
      fail(`protocols[${i}].chains must be an array of non-empty strings`);
    }
    if (!isFiniteNumber(p.tvl_usd) || p.tvl_usd < 0) {
      fail(`protocols[${i}].tvl_usd must be a finite non-negative number`);
    }
    if (!(p.change_7d === null || isFiniteNumber(p.change_7d))) {
      fail(`protocols[${i}].change_7d must be a number or null`);
    }
    if (!(p.mcap_usd === null || isFiniteNumber(p.mcap_usd))) {
      fail(`protocols[${i}].mcap_usd must be a number or null`);
    }
    if (
      !(p.listed_at === null || (typeof p.listed_at === "string" && DATE_RE.test(p.listed_at)))
    ) {
      fail(`protocols[${i}].listed_at must be a YYYY-MM-DD string or null`);
    }
    if (!(p.gecko_id === null || typeof p.gecko_id === "string")) {
      fail(`protocols[${i}].gecko_id must be a string or null`);
    }
    if (!(p.symbol === null || typeof p.symbol === "string")) {
      fail(`protocols[${i}].symbol must be a string or null`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: [...p.chains],
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
    };
  });

  const watchlist: string[] = raw.watchlist.map((w, i) => {
    if (typeof w !== "string" || w.length === 0) {
      fail(`watchlist[${i}] must be a non-empty string`);
    }
    return w;
  });

  return {
    as_of: raw.as_of,
    source: raw.source,
    floor_usd: raw.floor_usd,
    protocols,
    watchlist,
  };
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  // Watchlist-style exclusions: wrapped/bridged/staked products already
  // trade (or wrap something that does), so they cannot rank as
  // protocols whose token is still to come. Watchlist rows bypass this
  // function entirely in buildRadar, so they stay included regardless.
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name.trim())) return false;
  return !VERSION_MARKER.test(p.name);
}

/** Clean peer ratios (mcap/tvl) for live-token protocols, grouped by category. */
function peerRatios(snapshot: Snapshot): Map<string, number[]> {
  const byCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0) continue;
    if (p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!(ratio > 0 && ratio <= 10)) continue;
    const key = p.category ?? "Uncategorized";
    const list = byCategory.get(key);
    if (list) list.push(ratio);
    else byCategory.set(key, [ratio]);
  }
  return byCategory;
}

function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 100_000_000) return 150;
  if (tvl >= 50_000_000) return 100;
  return 50;
}

function holdDaysFor(ageDays: number): number {
  if (ageDays >= 730) return 30;
  if (ageDays >= 365) return 45;
  return 60;
}

function tvlBand(tvl: number): string {
  if (tvl >= 1_000_000_000) return "$1B+ TVL";
  if (tvl >= 100_000_000) return "$100M+ TVL";
  if (tvl >= 50_000_000) return "$50M+ TVL";
  return "sub-$50M TVL";
}

function coreAction(p: SnapshotProtocol, chain: string, capital: number): string {
  const cat = p.category ?? "protocol";
  switch (p.category) {
    case "Dexs":
      return (
        `Swap ${fmtMoney(capital / 2)} into ${p.name} on ${chain} and add ` +
        `${fmtMoney(capital / 2)} as liquidity in its main ${cat} pool, then leave the position open for the full hold window.`
      );
    case "Lending":
      return (
        `Supply ${fmtMoney(capital)} of stablecoins to ${p.name} on ${chain} as collateral, ` +
        `then borrow ${fmtMoney(capital / 2)} against it in the ${cat} market and repay it within a week.`
      );
    case "Bridge":
    case "Canonical Bridge":
    case "Cross Chain Bridge":
      return (
        `Bridge ${fmtMoney(capital / 2)} into ${chain} through ${p.name} and bridge ` +
        `${fmtMoney(capital / 2)} back out the other way, so ${p.name} records volume in both directions.`
      );
    case "Yield":
    case "Yield Aggregator":
      return (
        `Deposit ${fmtMoney(capital)} into a ${p.name} vault on ${chain} and let the ` +
        `${cat} strategy compound; top it up once so the vault sees two separate deposits.`
      );
    case "RWA":
      return (
        `Mint or deposit ${fmtMoney(capital)} of tokenized assets through ${p.name} on ` +
        `${chain} and hold the position in the ${cat} vault for the full hold window.`
      );
    default:
      return (
        `Use ${p.name}'s core ${cat} function on ${chain} with ${fmtMoney(capital)} ` +
        `at least once a week, so ${p.name} records regular on-chain activity from your wallet.`
      );
  }
}

function farmSteps(p: SnapshotProtocol, ageDaysEffective: number): string[] {
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(ageDaysEffective);
  const chain = p.chains[0] ?? "its primary chain";
  const cat = p.category ?? "protocol";
  const band = tvlBand(p.tvl_usd);
  const half = Math.round(capital / 2);
  const small = Math.max(10, Math.round(capital / 5));
  const ageLabel =
    p.listed_at === null
      ? "no listing date is recorded"
      : `${ageDaysEffective} days since listing`;
  // A second route must be a genuinely different activity, not the same
  // chain repeated: use a second chain when the protocol runs on one, and
  // a second wallet plus a second asset when it runs on only one chain.
  const secondRoute =
    p.chains.length > 1
      ? `Use ${p.name} on ${p.chains[1]} as well with ${fmtMoney(half)} so your activity spans two ${cat} routes on ${p.chains[1]}; allow 30 minutes for the second-chain setup and keep that position open for at least ${hold} days too.`
      : `Open a second wallet for ${p.name} on ${chain} and run the same ${cat} action with ${fmtMoney(half)} in a different stablecoin, so ${p.name} sees two independent ${chain} users; allow 30 minutes for the second-wallet setup and keep that position open for at least ${hold} days too.`;

  return [
    `Set up a fresh wallet for ${p.name} on ${chain} and fund it with ${fmtMoney(capital)} in stablecoins plus $5 for ${chain} gas; allow 30 minutes to verify the wallet, the ${chain} network and the ${p.name} app before you deposit anything.`,
    `${coreAction(p, chain, capital)} Spend about 20 minutes on the first session and confirm the ${p.name} position shows on ${chain} the same day.`,
    `Repeat the core ${cat} action on ${p.name} on ${chain} twice a week for ${hold} days, moving about ${fmtMoney(small)} per session (${fmtMoney(small * 2)} a week); each repeat session takes about 20 minutes including the ${chain} confirmation wait.`,
    `Hold your ${p.name} position on ${chain} for the full ${hold}-day window (${band}, ${ageLabel}) and check its TVL and ${cat} rewards for 10 minutes every 3 days; do not withdraw early, or the ${hold}-day streak that a future ${p.name} snapshot would reward resets.`,
    secondRoute,
    `Screenshot every ${p.name} deposit, fee and ${cat} receipt on ${chain}, log the ${fmtMoney(capital)} cost and each date in a tracker (10 minutes per week), and plan your exit after day ${hold} so you can claim any ${p.name} token-launch reward within 7 days of it appearing.`,
  ];
}

function buildRow(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  multipleFor: (category: string | null) => { multiple: number; n: number },
): BoardRow {
  const { multiple } = multipleFor(p.category);
  const ageDays =
    p.listed_at === null ? null : daysBetween(p.listed_at, snapshot.as_of);
  const effectiveAge = ageDays ?? 365;
  const growthPct = clamp(p.change_7d ?? 0, -60, 120);
  const growthMultiplier = 1 + (growthPct / 100) * 0.5;
  const maturityMultiplier = 0.6 + (Math.min(effectiveAge, 1095) / 1095) * 0.4;
  const implied = Math.max(
    1,
    Math.round(p.tvl_usd * multiple * growthMultiplier * maturityMultiplier),
  );
  return {
    rank: 0,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: [...p.chains],
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: "pre-token",
    age_days: ageDays,
    implied_value_usd: implied,
    model: {
      base_multiple: multiple,
      growth_pct: growthPct,
      growth_multiplier: growthMultiplier,
      maturity_multiplier: maturityMultiplier,
      age_days: ageDays,
    },
    farm_steps: farmSteps(p, effectiveAge),
  };
}

function compareRows(a: BoardRow, b: BoardRow): number {
  if (b.implied_value_usd !== a.implied_value_usd) {
    return b.implied_value_usd - a.implied_value_usd;
  }
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const byCategory = peerRatios(snapshot);
  const globalRatios: number[] = [];
  for (const list of byCategory.values()) globalRatios.push(...list);
  const globalMultiple = median(globalRatios);

  const multipleFor = (category: string | null): { multiple: number; n: number } => {
    const key = category ?? "Uncategorized";
    const peers = byCategory.get(key);
    if (peers && peers.length >= 3) return { multiple: median(peers), n: peers.length };
    return { multiple: globalMultiple, n: globalRatios.length };
  };

  // Board: every watchlist slug, plus the highest-implied-value rankable
  // pre-token protocols not on the watchlist, until exactly 198 rows
  // (40 watchlist + 158 eligible non-watchlist). No padding with
  // excluded protocols and no lowered bar to reach 200.
  const watchlistSet = new Set(snapshot.watchlist);
  const chosen = new Map<string, BoardRow>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (!p) fail(`watchlist slug ${slug} is not in protocols`);
    chosen.set(slug, buildRow(p, snapshot, multipleFor));
  }
  const extras = snapshot.protocols
    .filter((p) => !watchlistSet.has(p.slug) && isRankable(p))
    .map((p) => buildRow(p, snapshot, multipleFor))
    .sort(compareRows);
  for (const row of extras) {
    if (chosen.size >= 198) break;
    chosen.set(row.slug, row);
  }
  if (chosen.size < 198) fail(`only ${chosen.size} board rows available, need 198`);

  const board = [...chosen.values()].sort(compareRows);
  board.forEach((row, i) => {
    row.rank = i + 1;
  });

  // Multiples actually used by the board, one entry per category, sorted.
  const usedCategories = new Set<string>();
  for (const row of board) usedCategories.add(row.category ?? "Uncategorized");
  const multiples = [...usedCategories]
    .sort()
    .map((category) => {
      const { multiple, n } = multipleFor(category === "Uncategorized" ? null : category);
      return { category, multiple, n };
    });

  const livePeers = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
      ratio: (p.mcap_usd as number) / p.tvl_usd,
    }))
    .sort((a, b) => {
      if (b.mcap_usd !== a.mcap_usd) return b.mcap_usd - a.mcap_usd;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    })
    .slice(0, 24);

  const radar: RadarData = {
    asOf: snapshot.as_of,
    floorUsd: snapshot.floor_usd,
    model: {
      name: "category-peer-multiple",
      version: "radar-2",
      formula:
        "implied_value_usd = max(1, round(tvl_usd * base_multiple * growth_multiplier * maturity_multiplier)); " +
        "base_multiple = median(mcap_usd/tvl_usd) of clean live-token peers in the protocol's category (ratios in (0, 10], mcap_usd > 0), " +
        "or the global cleaned median when the category has fewer than 3 clean peers; " +
        "growth_multiplier = 1 + clamp(change_7d, -60, 120)/100 * 0.5 (null change_7d = 0); " +
        "maturity_multiplier = 0.6 + min(age_days, 1095)/1095 * 0.4 (null listed_at = 365 days)",
      globalMultiple,
      growthClamp: [-60, 120],
    },
    multiples,
    watchlist: [...snapshot.watchlist],
    rows: board,
    livePeers,
  };
  return { board, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (!Array.isArray(board)) return "board is not an array";
  const n = board.length;
  if (n < 100 || n > 4000) return `board has ${n} rows, expected 100..4000`;

  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const row of board) {
    if (typeof row.slug !== "string" || !known.has(row.slug)) {
      return `row slug ${String(row.slug)} is not a snapshot protocol`;
    }
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (typeof row.name !== "string" || row.name.length === 0) {
      return `row ${row.slug} has an empty name`;
    }
  }

  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < n; i++) {
    if (ranks[i] !== i + 1) return `ranks are not exactly 1..${n} once each`;
  }

  for (const row of board) {
    if (
      !Number.isInteger(row.implied_value_usd) ||
      row.implied_value_usd <= 0 ||
      row.implied_value_usd > MAX_IMPLIED
    ) {
      return `row ${row.slug} has invalid implied_value_usd ${String(row.implied_value_usd)}`;
    }
  }

  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  let allEqual = true;
  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i].implied_value_usd > byRank[i - 1].implied_value_usd) {
      return `implied_value_usd rises from rank ${byRank[i - 1].rank} to rank ${byRank[i].rank}`;
    }
    if (byRank[i].implied_value_usd !== byRank[0].implied_value_usd) allEqual = false;
  }
  if (n >= 2 && allEqual) return "all implied values are equal";

  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }

  for (const row of board) {
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.slug} has ${Array.isArray(row.farm_steps) ? row.farm_steps.length : 0} farm_steps, expected 3..12`;
    }
    for (const step of row.farm_steps) {
      if (typeof step !== "string") return `row ${row.slug} has a non-string farm step`;
      const len = step.trim().length;
      if (len < 20 || len > 600) {
        return `row ${row.slug} has a farm step of ${len} chars, expected 20..600`;
      }
    }
  }

  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
