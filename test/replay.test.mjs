import assert from "node:assert/strict";
import test from "node:test";
import { parseTokenAmount, recommendLive } from "../src/live.mjs";
import { acceptsPayment } from "../src/research.mjs";
import { network } from "../src/contracts.mjs";
import { evidencePrompt } from "../src/bedrock.mjs";

test("enforces deadline, minimum, and fee using integer token units", () => {
  assert.deepEqual(recommendLive(100n, 121n, 10n, 100n, 90n, true), { action: "keep", amount: 100n, ceiling: 109n });
  assert.equal(recommendLive(100n, 121n, 10n, 100n, 110n, true).action, "hold");
  assert.equal(recommendLive(100n, 121n, 10n, 100n, 90n, false).action, "hold");
  assert.equal(recommendLive(200n, 121n, 10n, 100n, 90n, true).amount, 109n);
});

test("honors payout token precision rather than applying a stablecoin default", () => {
  assert.equal(parseTokenAmount("1.25", 18, "the minimum payout"), 1250000000000000000n);
  assert.equal(parseTokenAmount("1.25", 6, "the minimum payout"), 1250000n);
  assert.throws(() => parseTokenAmount("1.0000001", 6, "the minimum payout"), /at most 6/);
  assert.equal(network(11155111).chain.testnet, true);
});

test("requires the exact testnet network, asset, amount and approved payee", () => {
  const offer = { price: 120, payee: "0.0.123" };
  const option = { scheme: "exact", network: "hedera:testnet", asset: "0.0.0", amount: "120", payTo: "0.0.123", extra: { feePayer: "0.0.456" } };
  assert.equal(acceptsPayment(option, offer), true);
  assert.equal(acceptsPayment({ ...option, amount: "121" }, offer), false);
  assert.equal(acceptsPayment({ ...option, payTo: "0.0.999" }, offer), false);
  assert.equal(acceptsPayment({ ...option, network: "hedera:mainnet" }, offer), false);
});

test("the Bedrock prompt exposes only the read-only evidence tool", () => {
  const { input } = evidencePrompt({ block: "1", candidates: [] });
  assert.ok(input.inferenceConfig.maxTokens <= 200);
  assert.deepEqual(input.toolConfig.tools.map(({ toolSpec }) => toolSpec.name), ["inspect_unpriced_asset"]);
});
