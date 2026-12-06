import { formatUnits, parseUnits } from "viem";
import { InputError } from "./replay.mjs";
import { historical, sample } from "./case.mjs";

// These checkpoints were read at fixed Ethereum blocks from an archive RPC.
// The same direct USDC -> USDG V4 route was quoted at each block. They are
// sparse observations, not a continuous reconstruction of every block.
const checkpoints = [
  {
    block: "26370114", at: "2026-11-08T12:20:23.000Z", baseFeeGwei: "0.041517531",
    balances: { USDG: "17.537348", USDC: "5762.086602", USDT: "2734.416630", LINK: "6.475999492134346213", ETH: "0.007601942356472348" },
    usdcQuote: "5761.782287", quoteGas: "61926",
  },
  {
    block: "26375514", at: "2026-11-09T06:23:47.000Z", baseFeeGwei: "0.049422059",
    balances: { USDG: "17.537348", USDC: "5779.512271", USDT: "2840.806292", LINK: "6.475999492134346213", ETH: "0.007668757067020889" },
    usdcQuote: "5779.215729", quoteGas: "60831",
  },
  {
    block: "26377314", at: historical.at, baseFeeGwei: "0.125351377",
    balances: { USDG: "17.612648", USDC: "5779.534303", USDT: "2943.300174", LINK: "6.475999492134346213", ETH: "0.007668757067020889" },
    usdcQuote: "5779.232261", quoteGas: "60813",
  },
];

const paidAt = "2026-11-09T12:24:11.000Z";
const payout = Object.freeze({
  tx: sample.tx,
  block: "26377315",
  at: paidAt,
  amount: "10000",
  gasUsed: "5500024",
  effectiveGasPriceWei: "128774117",
  feeEth: "0.000708260734",
});

function isoDeadline(value) {
  if (typeof value !== "string") throw new InputError("Choose a historical deadline.");
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) throw new InputError("Choose a valid historical deadline.");
  return milliseconds;
}

function amount(value, label) {
  const text = String(value ?? "");
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(text)) {
    throw new InputError(`Enter ${label} in USDG with at most 6 decimal places.`);
  }
  const units = parseUnits(text, historical.token.decimals);
  if (units <= 0n) throw new InputError(`Enter a positive ${label}.`);
  return units;
}

function checkpointView(checkpoint) {
  return {
    block: checkpoint.block,
    at: checkpoint.at,
    balances: checkpoint.balances,
    pricedRoute: {
      asset: "USDC",
      amountIn: checkpoint.balances.USDC,
      amountOut: checkpoint.usdcQuote,
      route: "USDC → USDG · Uniswap v4 single pool",
      pool: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48 / 0xe343167631d89b6ffc58b88d6b7fb0228795491d",
      quoter: "0x99bd42B2B22e531f283b7F8a86dFf631EB16A9D1",
      quoteGas: checkpoint.quoteGas,
      baseFeeGwei: checkpoint.baseFeeGwei,
      estimatedBaseFeeEth: formatUnits(
        BigInt(checkpoint.quoteGas) * parseUnits(checkpoint.baseFeeGwei, 9), 18,
      ),
    },
    pricedInventoryValue: formatUnits(
      parseUnits(checkpoint.balances.USDG, historical.token.decimals) +
        parseUnits(checkpoint.usdcQuote, historical.token.decimals),
      historical.token.decimals,
    ),
    unpriced: ["USDT", "LINK", "ETH"],
  };
}

/** Compare two asking prices against the same pinned, sparse historical evidence. */
export function compareHistoricalPrices(input) {
  const deadline = isoDeadline(input?.deadline);
  const prices = [amount(input?.priceA, "first asking price"), amount(input?.priceB, "second asking price")];
  if (prices[0] === prices[1]) throw new InputError("Enter two different asking prices.");
  const cost = input?.buyerCost === undefined || input.buyerCost === ""
    ? 0n
    : parseBuyerCost(input.buyerCost);
  const visible = checkpoints.filter((item) => Date.parse(item.at) <= deadline);
  if (!visible.length) {
    throw new InputError(`The deadline must include the first pinned snapshot (${checkpoints[0].at}).`);
  }
  const fmt = (value) => formatUnits(value, historical.token.decimals);
  const payoutObserved = Date.parse(paidAt) <= deadline;
  const latest = visible.at(-1);
  const scenarios = prices.map((ask, index) => {
    const pricedValue = (item) => parseUnits(item.balances.USDG, historical.token.decimals) +
      parseUnits(item.usdcQuote, historical.token.decimals);
    const proof = visible.find((item) => pricedValue(item) > ask + cost);
    const best = visible.reduce((winner, item) =>
      pricedValue(item) > pricedValue(winner) ? item : winner,
    visible[0]);
    const bestNet = pricedValue(best) > cost ? pricedValue(best) - cost : 0n;
    const execution = proof ? {
      status: "conditional",
      at: proof.at,
      block: proof.block,
      cashByDeadline: fmt(ask),
      buyerSurplusAfterReserve: fmt(pricedValue(proof) - ask - cost),
      pricedInventory: fmt(pricedValue(proof)),
      residualAssets: ["USDT", "LINK", "ETH"].map((symbol) => ({ symbol, amount: proof.balances[symbol] })),
      assumption: "Conditional model only: assumes a buyer takes the tracked USDG and USDC inventory at this asking price at the first qualifying checkpoint. No buyer entry is observed. Other tokens are not modeled.",
    } : {
      status: "unknown",
      at: null,
      block: null,
      cashByDeadline: null,
      buyerSurplusAfterReserve: null,
      pricedInventory: null,
      residualAssets: null,
      assumption: "No sampled direct USDG plus USDC inventory clears this asking price after costs. Execution cash and residual assets are unknown because unpriced balances may change buyer value.",
    };
    return {
      label: index === 0 ? "First asking price" : "Second asking price",
      ask: fmt(ask),
      assumedBuyerCost: fmt(cost),
      bestObservedPricedInventory: fmt(pricedValue(best)),
      bestObservedNetInventory: fmt(bestNet),
      routeEvidence: proof ? "positive" : "incomplete",
      firstPositiveSnapshot: proof ? { block: proof.block, at: proof.at, netPricedInventory: fmt(pricedValue(proof) - cost) } : null,
      explanation: proof
        ? "The direct USDG balance plus the observed USDC route clear this price after the entered cost reserve."
        : "No sampled priced inventory clears this price after the entered cost reserve. USDT, LINK, and ETH are unpriced, so the buyer's total profitability is unknown.",
      modeledExecution: execution,
    };
  });
  return {
    historical: true,
    chain: "Ethereum",
    jar: sample.jar,
    token: historical.token,
    window: { from: checkpoints[0].at, to: paidAt, deadline: new Date(deadline).toISOString() },
    coverage: "Three pinned balance and quote checkpoints across about 24 hours, followed by the recorded release. Each checkpoint quotes its own USDC balance independently; no values are added across blocks. The intervals between checkpoints were not replayed.",
    scenarios,
    snapshots: visible.map(checkpointView),
    observedRelease: payoutObserved ? {
      ...payout,
      explorer: `https://eth.blockscout.com/tx/${payout.tx}`,
      transactionCost: `${payout.feeEth} ETH`,
      costBasis: "Recorded release transaction gas; not the buyer's acquisition cost and not included in the entered USDG cost reserve.",
    } : null,
    remainingAssets: payoutObserved
      ? {
        asOf: paidAt,
        block: payout.block,
        rows: Object.entries(checkpoints.at(-1).balances).map(([symbol, before]) => ({ symbol, before, after: "0" })),
        coverage: "The tracked payout token, USDC, USDT, LINK, and native ETH were zero in the next block. This does not cover tokens outside the tracked set.",
      }
      : {
        asOf: latest.at,
        block: latest.block,
        rows: Object.entries(latest.balances).map(([symbol, before]) => ({ symbol, before, after: before })),
        coverage: "Balances shown are the latest pinned checkpoint at or before the deadline. No interpolation is made between checkpoints; tokens outside the tracked set are not covered.",
      },
    evidence: {
      archive: "Ethereum historical state reads at pinned block numbers",
      quote: "Uniswap v4 Quoter quoteExactInputSingle, USDC → USDG, exact USDC balance input",
      costs: "Each quote records the quoter gas estimate and the block base fee. The scenario cost reserve is user-entered in USDG. Actual release transaction gas is reported as separate evidence.",
      sourceBlock: historical.at,
      releaseTransaction: {
        gasUsed: payout.gasUsed,
        effectiveGasPriceGwei: "0.128774117",
        feeEth: payout.feeEth,
        tx: payout.tx,
      },
    },
  };
}

function parseBuyerCost(value) {
  const text = String(value);
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(text)) {
    throw new InputError("Enter the buyer cost reserve in USDG with at most 6 decimal places.");
  }
  return parseUnits(text, historical.token.decimals);
}
