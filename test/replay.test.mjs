import assert from "node:assert/strict";
import test from "node:test";
import { parseTokenAmount, recommendLive } from "../src/live.mjs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { acceptsPayment, evidenceRequest, verifyReport } from "../src/research.mjs";
import { signedQuote } from "../src/analyst.mjs";
import { mirrorTransactionId, verifyHederaTransfer } from "../src/hedera-settlement.mjs";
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
  assert.ok(input.inferenceConfig.maxTokens <= (input.modelId === "deepseek.v3.2" ? 512 : 200));
  assert.deepEqual(input.toolConfig.toolChoice, input.modelId === "deepseek.v3.2"
    ? { auto: {} } : { tool: { name: "inspect_unpriced_asset" } });
  assert.deepEqual(input.toolConfig.tools.map(({ toolSpec }) => toolSpec.name), ["inspect_unpriced_asset"]);
});

test("analyst signatures bind the exact quote and its evidence request", async () => {
  const signer = privateKeyToAccount(generatePrivateKey());
  const request = evidenceRequest({
    jar: "0x00000000000000000000000000000000000000Aa",
    asset: "0x0000000000000000000000000000000000000001",
    resource: "0x0000000000000000000000000000000000000002",
    balance: "2.123456789012345678", block: "123", chainId: 1,
  });
  assert.equal(evidenceRequest({ ...request, jar: request.jar.toUpperCase() }).key, request.key);
  assert.notEqual(evidenceRequest({ ...request, block: "124" }).key, request.key);
  const report = await signedQuote({ request, netValue: "1.999999999999999999", source: "Uniswap" }, "quote-1", signer);
  assert.equal(await verifyReport(report, signer.address), true);
  assert.equal(await verifyReport({ ...report, netValue: "2" }, signer.address), false);
  assert.equal(await verifyReport({ ...report, key: "a".repeat(64) }, signer.address), false);
  assert.equal(mirrorTransactionId("0.0.7162784@1796503977.476430417"), "0.0.7162784-1796503977-476430417");
  assert.throws(() => mirrorTransactionId("../other-network"), /transaction ID/);
});

test("retries transient Mirror transport and indexing failures before confirming settlement", async () => {
  const transaction = "0.0.7162784@1796563346.505454063";
  const id = mirrorTransactionId(transaction);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) throw new TypeError("temporary Mirror network failure");
    if (calls === 2) return new Response(null, { status: 503 });
    return Response.json({ transactions: [{
      transaction_id: id, result: "SUCCESS", name: "CRYPTOTRANSFER",
      transfers: [
        { account: "0.0.11762902", amount: -100000, is_approval: false },
        { account: "0.0.11762904", amount: 100000, is_approval: false },
      ],
    }] });
  };
  try {
    assert.equal(await verifyHederaTransfer(transaction, {
      payer: "0.0.11762902", payee: "0.0.11762904", price: 100000,
    }, 3), id);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(calls, 3);
});
