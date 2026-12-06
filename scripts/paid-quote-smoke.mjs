import { formatUnits, verifyMessage } from "viem";
import { sample, historical } from "../src/case.mjs";
import { evidenceRequest, findOffer, offerMessage, purchaseEvidence, researchReady } from "../src/research.mjs";
import { hederaAccount } from "../src/hedera-settlement.mjs";

const flags = new Set(process.argv.slice(2));
const pay = flags.has("--pay");
const direct = flags.has("--direct");
const confirmed = flags.has("--confirm-testnet-payment");
if (pay && !confirmed) throw new Error("Actual Hedera payment needs --confirm-testnet-payment.");

const capText = process.env.PAID_SMOKE_CAP_TINYBARS || process.env.ANALYST_PRICE_TINYBARS || "100000";
if (!/^\d{1,9}$/.test(capText) || Number(capText) < 1) throw new Error("Set PAID_SMOKE_CAP_TINYBARS to a positive integer.");
const cap = Number(capText);
const usdt = historical.rows.find((row) => row.symbol === "USDT");
const request = evidenceRequest({
  jar: sample.jar,
  asset: usdt.address,
  resource: historical.token.address,
  balance: usdt.amount,
  block: sample.block.toString(),
  chainId: sample.chainId,
});
const readiness = researchReady();
console.log(`Deterministic paid-quote request: historical USDT balance at Ethereum block ${sample.block.toString()}.`);
if (direct) {
  console.log(`Direct mode: ENS lookup skipped; Hedera payer ${readiness.hedera ? "configured" : "missing"}.`);
} else {
  console.log(`Buyer configuration: ENS ${readiness.ens ? "configured" : "missing"}; Hedera payer ${readiness.hedera ? "configured" : "missing"}.`);
}
console.log(`Research cap: ${cap} tinybars (${formatUnits(BigInt(cap), 8)} HBAR).`);

async function directOffer() {
  const origins = (process.env.ANALYST_ORIGINS || "").split(",").map((value) => value.trim()).filter(Boolean);
  if (origins.length !== 1 || !/^0x[\da-f]{40}$/i.test(process.env.ANALYST_SIGNER_ADDRESS || "") ||
      !hederaAccount.test(process.env.ANALYST_HEDERA_PAYEE || "")) {
    throw new Error("Direct smoke needs one allowlisted analyst origin, its known signer address, and the public Hedera payee ID in .env.");
  }
  let origin;
  try { origin = new URL(origins[0]); } catch { throw new Error("The direct analyst origin is invalid."); }
  if (origin.protocol !== "https:" || origin.origin !== origins[0] || origin.username || origin.password || origin.search || origin.hash) {
    throw new Error("The direct analyst origin must be one exact allowlisted HTTPS origin.");
  }
  const url = new URL("offer", `${origin.href.replace(/\/$/, "")}/`);
  url.search = new URLSearchParams(request);
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(25_000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Direct analyst offer request returned HTTP ${response.status}.`);
  }
  const data = await response.json();
  const signer = process.env.ANALYST_SIGNER_ADDRESS;
  const payee = process.env.ANALYST_HEDERA_PAYEE;
  if (!data || !/^[a-z\d_-]{1,80}$/i.test(data.id || "") || data.key !== request.key ||
      !Number.isSafeInteger(data.price) || data.price < 1 || data.price > cap || data.payee !== payee ||
      !Number.isSafeInteger(data.expiry) || data.expiry < Date.now() || data.expiry > Date.now() + 15 * 60_000 ||
      typeof data.signature !== "string" || !/^0x[\da-f]{130}$/i.test(data.signature) ||
      !await verifyMessage({ address: signer, message: offerMessage(data), signature: data.signature })) {
    throw new Error("The direct offer failed local signer, request, payee, expiry, or cap validation.");
  }
  return {
    id: data.id, key: request.key, price: data.price, expiry: data.expiry, payee, signer,
    name: "direct-smoke", signature: data.signature, endpoint: origin.href, direct: true,
  };
}

const offer = direct ? await directOffer() : await findOffer(request, cap);
if (!offer) {
  console.log("No valid signed paid offer was found within the cap; no payment was sent.");
  process.exit(direct || readiness.ens ? 1 : 0);
}
if (offer.direct) {
  console.log(`Direct signed offer verified against configured analyst address ${offer.signer}; payee and cap match. This is not an ENS lookup.`);
} else {
  console.log(`Verified ENS offer: provider ${offer.name}; signer ${offer.signer}.`);
}
console.log(`Offer price: ${offer.price} tinybars (${formatUnits(BigInt(offer.price), 8)} HBAR).`);
if (!pay) {
  console.log("Dry run complete. The offer signature was checked; no Hedera payment was sent.");
  process.exit(0);
}

if (!readiness.hedera || !hederaAccount.test(process.env.HEDERA_ACCOUNT_ID || "") || !process.env.HEDERA_PRIVATE_KEY) {
  throw new Error("Configure a funded numeric Hedera testnet buyer account and key before using --pay.");
}
if (offer.direct) process.env.JAR_REPLAY_LEDGER ||= ".purchases/direct-smoke";
const report = await purchaseEvidence(offer, () => console.log("Submitting the approved x402 testnet payment."));
console.log(`${report.verification}: ${report.netValue} via ${report.source}.`);
console.log(`Settlement receipt: ${report.explorer}`);
