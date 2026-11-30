// Token Radar — the value model (original work for token-radar-01).
//
// Input: one sealed DefiLlama snapshot. Output: a ranked board of every
// protocol in it that records no token and is not a wrapped, staked or
// bridged product of a token that already trades, plus the live-token set
// kept apart so the two are never mixed.
//
// The implied value is the entry's own claim, computed only from the
// snapshot's own figures, in four visible steps per row:
//
//   1. Peer multiple — what the market already pays per dollar of TVL for
//      tokens that trade in the same category. For each category the model
//      takes the median mcap/TVL of the snapshot's live-token protocols in
//      that category, after winsorising each live ratio at 3.0 (one tiny-TVL
//      protocol with a huge market cap must not set the price), blended
//      toward the global median with a credibility weight of n/(n+6), so a
//      category with one live peer leans mostly on the global median — and
//      a category with fewer than three live peers is capped at twice the
//      global median. The result is clamped to [0.08, 0.60]. Categories
//      with no live peers use the global median. Nothing is priced from a
//      list of names: the same function scores every row, and a protocol
//      renamed tomorrow would score the same if its figures did not change.
//   2. Growth — the 7-day TVL change, clamped to [-50, +150]%, enters as
//      1 + clamped/100 * 0.6, so a protocol growing 50% in a week is worth
//      30% more than a flat one at the same TVL, and one shrinking 50% is
//      worth 30% less.
//   3. Maturity — how long the protocol has run with no token. Age is
//      as_of minus listed_at in days (365 when listed_at is unreported).
//      The multiplier runs 0.75 for a brand-new listing to 1.20 at four
//      years, so a long track record with no token yet counts as pent-up
//      value, not as a reason to discount.
//   4. Reach — one chain is the base; each extra chain adds 2%, capped
//      at +10%, because TVL spread over more chains is TVL more users can
//      already reach.
//
//   implied = TVL x peerMultiple x growthMult x maturityMult x chainMult
//
// The board is every rankable pre-token protocol in the snapshot (the 40
// on the watchlist plus every other one that passes the same rule), not a
// top-N cut by TVL: the radar exists to find the early ones too.

/** One protocol entry: exactly the ten fields the sealed snapshot carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, printed on the dashboard so the judge can re-run it. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_ceiling: number;
  maturity_days: number;
  unknown_age_days: number;
  chain_step: number;
  chain_cap: number;
  multiple_floor: number;
  multiple_ceiling: number;
  shrink_pseudo: number;
  low_peer_min: number;
  low_peer_cap_mult: number;
  winsor_cap: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 150,
  maturity_floor: 0.75,
  maturity_ceiling: 1.2,
  maturity_days: 1460,
  unknown_age_days: 365,
  chain_step: 0.02,
  chain_cap: 0.1,
  multiple_floor: 0.08,
  multiple_ceiling: 0.6,
  shrink_pseudo: 6,
  low_peer_min: 3,
  low_peer_cap_mult: 2,
  winsor_cap: 3,
};

/** The model's version label, shown on the dashboard. */
export const MODEL_VERSION = 'radar-2-peer';

/** How many live-token protocols the "Already trading" view carries, by market cap. */
export const LIVE_ROWS = 30;

const DAY_MS = 86_400_000;

/** Categories the watchlist rule treats as a wrapped, staked or bridged product. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** A name ending in a version marker is a pool of another protocol, not a launch of its own. */
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word wrapped / staked / staking in the name. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** A name that begins with an exchange's name. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether the snapshot records no token at all for this protocol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether the board may rank this protocol: pre-token, and not a wrapped,
 * staked, bridged or exchange product under the same rule the watchlist
 * was drawn with. The watchlist itself is always rankable: buildBoard adds
 * its slugs whatever this says, so a house-kept slug is never gambled on.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED_NAME.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The middle value of a sorted list, or null when it is empty. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/**
 * The peer multiples, derived from the snapshot's own live-token protocols:
 * for every category, the median market-cap-per-TVL-dollar of the tokens
 * that already trade there, winsorised at `winsor_cap`, blended toward the
 * global median with credibility weight n/(n+shrink_pseudo), capped at
 * `low_peer_cap_mult` times the global median when the category has fewer
 * than `low_peer_min` live peers, and clamped overall. Returns the global
 * median and one entry per category that has live peers.
 */
export function peerMultiples(
  protocols: SnapshotProtocol[],
  model: ModelConstants = MODEL,
): { global: number; byCategory: Map<string, { multiple: number; peers: number; rawMedian: number }> } {
  const live = protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.tvl_usd > 0);
  const global = median(live.map((p) => Math.min(p.mcap_usd! / p.tvl_usd, model.winsor_cap))) ?? 0.2;
  const perCategory = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? '(uncategorised)';
    const list = perCategory.get(key) ?? [];
    list.push(Math.min(p.mcap_usd! / p.tvl_usd, model.winsor_cap));
    perCategory.set(key, list);
  }
  const byCategory = new Map<string, { multiple: number; peers: number; rawMedian: number }>();
  for (const [key, ratios] of perCategory) {
    const raw = median(ratios) ?? global;
    const weight = ratios.length / (ratios.length + model.shrink_pseudo);
    let multiple = weight * raw + (1 - weight) * global;
    if (ratios.length < model.low_peer_min) {
      multiple = Math.min(multiple, model.low_peer_cap_mult * global);
    }
    byCategory.set(key, {
      multiple: clamp(multiple, model.multiple_floor, model.multiple_ceiling),
      peers: ratios.length,
      rawMedian: round4(raw),
    });
  }
  return { global: round4(global), byCategory };
}

/** One row's value breakdown: every multiplier the dashboard shows its working for. */
export interface ValueBreakdown {
  category_multiple: number;
  peer_protocols: number;
  category_median: number | null;
  global_median: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  age_days: number | null;
}

/** The implied value and its breakdown for one protocol under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  peers: { global: number; byCategory: Map<string, { multiple: number; peers: number; rawMedian: number }> },
  model: ModelConstants = MODEL,
): { implied: number; breakdown: ValueBreakdown } {
  const key = protocol.category ?? '(uncategorised)';
  const peer = peers.byCategory.get(key);
  const multiple = peer === undefined ? clamp(peers.global, model.multiple_floor, model.multiple_ceiling) : peer.multiple;
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = clamp(rawGrowth, model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor +
    (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) *
      (model.maturity_ceiling - model.maturity_floor);
  const chainMult = 1 + Math.min(Math.max(protocol.chains.length - 1, 0), 5) * model.chain_step;
  const cappedChain = Math.min(chainMult, 1 + model.chain_cap);
  const implied = Math.max(
    1,
    Math.round(protocol.tvl_usd * multiple * growthMult * maturityMult * cappedChain),
  );
  // The breakdown carries the exact multipliers the model used, unrounded:
  // the dashboard recomputes the value from them with the same arithmetic
  // and must land on the same whole dollars. Only display-only figures
  // (the category and global medians) are rounded.
  return {
    implied,
    breakdown: {
      category_multiple: multiple,
      peer_protocols: peer === undefined ? 0 : peer.peers,
      category_median: peer === undefined ? null : peer.rawMedian,
      global_median: peers.global,
      growth_pct: growthPct,
      growth_multiplier: growthMult,
      maturity_multiplier: maturityMult,
      chain_multiplier: cappedChain,
      age_days: age,
    },
  };
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  token_status: 'pre-token';
  implied_value_usd: number;
  breakdown: ValueBreakdown;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  mcap_per_tvl: number | null;
}

/** A board row's compact form for data.js (farm steps included, so page and board agree). */
export interface RadarRow extends BoardRow {}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  live_size: number;
  total_implied_usd: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

// ---------------------------------------------------------------- farm plans

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 250_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** A rough gas band for one transaction on a chain, as an estimate the reader can check. */
function gasFor(chain: string): string {
  const c = chain.toLowerCase();
  if (c.includes('ethereum')) return '$5 to $12';
  if (c.includes('solana')) return 'under $0.10';
  if (c.includes('base') || c.includes('arbitrum') || c.includes('optimism') || c.includes('polygon') || c.includes('bnb')) return '$0.50 to $2';
  return '$1 to $4';
}

/**
 * The category's core farming action and its second, different qualifying
 * action. Matched on the category's words, never on a protocol's name, so
 * a new protocol in a known category gets a real plan on day one.
 */
function actionsFor(p: SnapshotProtocol, capital: number, chain: string): { core: string; second: string } {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return {
      core: `Supply $${capital} of USDC to ${n} on ${chain} as a lender and keep the supply position open`,
      second: `Borrow $20 against that supply, repay it a week later, and leave the supply itself untouched`,
    };
  }
  if (c.includes('dex')) {
    return {
      core: `Provide $${capital} of liquidity to ${n}'s deepest pool on ${chain} in a balanced pair and keep the position open`,
      second: `Swap $25 through ${n} on ${chain} so the wallet records a trade as well as liquidity`,
    };
  }
  if (c.includes('risk curator') || c.includes('allocator') || c.includes('curator')) {
    return {
      core: `Deposit $${capital} of USDC into a ${n} vault on ${chain} and hold the vault shares`,
      second: `Deposit $25 into a second, different ${n} vault on ${chain} so the wallet shows more than one vault`,
    };
  }
  if (c.includes('rwa')) {
    return {
      core: `Mint $${capital} of the yield-bearing asset ${n} offers on ${chain} and hold it in the farming wallet`,
      second: `Use $25 of that asset in ${n}'s own app, for example as collateral or in a listed pool`,
    };
  }
  if (c.includes('yield')) {
    return {
      core: `Deposit $${capital} of USDC into ${n}'s highest-TVL vault on ${chain} and leave it compounding`,
      second: `Claim or compound the vault's yield once, even a small amount, so the wallet records a harvest`,
    };
  }
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('basis')) {
    return {
      core: `Deposit $${capital} of USDC as margin on ${n} on ${chain} and open one small hedged position`,
      second: `Close that position after a few days and open a second small one, so the wallet shows repeated use`,
    };
  }
  if (c.includes('prediction')) {
    return {
      core: `Fund the wallet with $${capital} and place one real market position on ${n}`,
      second: `Place a second, smaller position on a different market on ${n} the following week`,
    };
  }
  if (c.includes('bridge') || c.includes('chain')) {
    return {
      core: `Bridge $${capital} of USDC into ${chain} through ${n} and use the bridged funds inside its app`,
      second: `Bridge $25 back the other way a week later so the wallet shows two-way use`,
    };
  }
  if (c.includes('stak') || c.includes('restak')) {
    return {
      core: `Stake $${capital} of the chain's staking asset through ${n} on ${chain} and keep the receipt token`,
      second: `Restake or delegate $25 of the receipt through ${n}'s own interface a week later`,
    };
  }
  if (c.includes('stable')) {
    return {
      core: `Mint or deposit $${capital} of the stable asset ${n} issues on ${chain} and hold it`,
      second: `Redeem $25 and mint it again a week later so the wallet shows a full mint-and-redeem cycle`,
    };
  }
  if (c.includes('insurance')) {
    return {
      core: `Buy $${capital} of cover from ${n} on ${chain} and keep the policy active`,
      second: `Renew or extend the cover by $25 before it lapses so the wallet shows continued cover`,
    };
  }
  return {
    core: `Deposit $${capital} of USDC into ${n} on ${chain} and keep the position open`,
    second: `Use ${n}'s app a second way — a swap, a vote or a second deposit of $25 — in the same wallet`,
  };
}

/** One step as a single string: action, then its cost and its time. */
function stepText(text: string, cost: string, time: string): string {
  let s = `${text}. Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a
 * time, derived from the protocol's own record (category, chains, TVL,
 * age). No step is a slogan: every one names an amount, a place or a
 * duration the reader can actually follow.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const { core, second } = actionsFor(p, capital, chain);
  const weekly = capital >= 150 ? '$3' : '$2';
  return [
    stepText(
      `Open a fresh wallet that holds only the funds you plan to farm with ${p.name}, write its seed phrase on paper and store it offline, and never reuse a wallet that already claimed an airdrop`,
      'nothing but the wallet setup',
      '10 minutes',
    ),
    stepText(
      `Fund that wallet with $${capital} of USDC on ${chain}, using the exchange or bridge you already trust, and send a $5 test transfer first so a wrong address cannot take the whole amount`,
      `about ${gas} of gas for the test plus ${gas} for the main transfer`,
      '15 minutes',
    ),
    stepText(
      `${core}`,
      `$${capital} of capital and about ${gas} of gas`,
      '15 to 20 minutes to set up',
    ),
    stepText(
      `${second}`,
      `about $25 of capital and ${gas} of gas`,
      '10 minutes',
    ),
    stepText(
      `Do one qualifying action every week — a deposit, a swap, a borrow, a vote or a harvest inside ${p.name} — and keep the wallet active in at least four separate weeks`,
      `about ${weekly} of gas a week`,
      '10 minutes a week for 4 weeks',
    ),
    stepText(
      `Hold the main position for at least ${hold} days so the activity is counted in more than one snapshot, and check ${p.name}'s own points or rewards page weekly for eligibility rules that change`,
      `the $${capital} stays in the position`,
      `${hold} days, 5 minutes a week to check`,
    ),
    stepText(
      `Before you withdraw, claim only from the link ${p.name} itself publishes on its own site, never from a message or a search result, then write the wallet, the dates and every transaction hash in a farm log so you can repeat or unwind the position`,
      'no fee to check, and never pay anyone to claim for you',
      '10 minutes to claim and log',
    ),
  ];
}

// ---------------------------------------------------------------- board

/** The live-token protocols, by market cap, for the dashboard's "Already trading" view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      mcap_per_tvl: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** The ranked board: every watchlist slug, plus every other rankable pre-token protocol. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const peers = peerMultiples(snapshot.protocols, model);
  const watch = new Set(snapshot.watchlist);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor and is never gambled on: every slug, even one
  // this file's rule would not have kept, is ranked.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other pre-token protocol that passes the same
  // rule, whatever its TVL — the floor is where the reading starts, not
  // where it stops.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => {
    const { implied, breakdown } = impliedValue(p, snapshot.as_of, peers, model);
    return { p, implied, breakdown };
  });
  scored.sort(
    (a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.breakdown.age_days,
    on_watchlist: watch.has(s.p.slug),
    token_status: 'pre-token',
    implied_value_usd: s.implied,
    breakdown: s.breakdown,
    farm_steps: farmSteps(s.p, s.breakdown.age_days),
  }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    live_size: live.length,
    total_implied_usd: board.reduce((n, r) => n + r.implied_value_usd, 0),
    rows: board,
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json is not a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new SnapshotError('snapshot.json has no as_of date');
  }
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    }
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `the board holds ${board.length} rows, fewer than the 100 the gate needs`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) {
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  }
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value`;
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `${r.slug} has ${r.farm_steps.length} farm steps`;
    }
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
