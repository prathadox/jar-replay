import assert from "node:assert/strict";
import test from "node:test";
import { compareHistoricalPrices } from "../src/price-replay.mjs";

const deadline = "2026-11-09T18:00:00Z";

test("compares both prices against the same pinned snapshots and records the actual payout", () => {
  const result = compareHistoricalPrices({
    priceA: "5500", priceB: "9500", buyerCost: "0.05", deadline,
  });
  assert.equal(result.snapshots.length, 3);
  assert.equal(result.snapshots[0].block, "26370114");
  assert.equal(result.snapshots[2].pricedInventoryValue, "5796.844909");
  assert.equal(result.snapshots[2].pricedRoute.estimatedBaseFeeEth, "0.000007622993289501");
  assert.equal(result.scenarios[0].routeEvidence, "positive");
  assert.equal(result.scenarios[0].firstPositiveSnapshot.block, "26370114");
  assert.equal(result.scenarios[0].modeledExecution.status, "conditional");
  assert.equal(result.scenarios[0].modeledExecution.cashByDeadline, "5500");
  assert.equal(result.scenarios[0].modeledExecution.residualAssets.find(({ symbol }) => symbol === "USDT").amount, "2734.416630");
  assert.match(result.scenarios[0].modeledExecution.assumption, /No buyer entry is observed/);
  assert.equal(result.scenarios[1].routeEvidence, "incomplete");
  assert.match(result.scenarios[1].explanation, /USDT, LINK, and ETH are unpriced/);
  assert.equal(result.scenarios[1].modeledExecution.status, "unknown");
  assert.equal(result.scenarios[1].modeledExecution.cashByDeadline, null);
  assert.equal(result.scenarios[1].modeledExecution.residualAssets, null);
  assert.equal(result.observedRelease.amount, "10000");
  assert.equal(result.observedRelease.gasUsed, "5500024");
  assert.equal(result.remainingAssets.rows.find(({ symbol }) => symbol === "USDC").after, "0");
  assert.match(result.coverage, /intervals between checkpoints were not replayed/);
});

test("a deadline before the recorded release does not claim a sale or zero residual balances", () => {
  const result = compareHistoricalPrices({
    priceA: "5500", priceB: "9500", buyerCost: "0", deadline: "2026-11-09T12:23:59Z",
  });
  assert.equal(result.snapshots.length, 3);
  assert.equal(result.observedRelease, null);
  assert.equal(result.scenarios[0].modeledExecution.cashByDeadline, "5500");
  assert.equal(result.remainingAssets.rows.find(({ symbol }) => symbol === "USDC").after, "5779.534303");
});

test("validates distinct positive prices, precise costs, and a covered deadline", () => {
  assert.throws(() => compareHistoricalPrices({ priceA: "9500", priceB: "9500", deadline }), /different asking prices/);
  assert.throws(() => compareHistoricalPrices({ priceA: "0", priceB: "10000", deadline }), /positive first asking price/);
  assert.throws(() => compareHistoricalPrices({ priceA: "9500", priceB: "10000", buyerCost: "1.0000001", deadline }), /at most 6 decimal places/);
  assert.throws(() => compareHistoricalPrices({ priceA: "9500", priceB: "10000", deadline: "2026-11-08T00:00:00Z" }), /first pinned snapshot/);
});
