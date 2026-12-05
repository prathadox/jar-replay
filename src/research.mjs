import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createPublicClient, http, verifyMessage } from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";

const originAllowlist = new Set((process.env.ANALYST_ORIGINS || "").split(",").map((origin) => origin.trim()).filter(Boolean));
const accountId = /^0\.0\.\d+$/;
const hexAddress = /^0x[\da-f]{40}$/i;
const transactionId = /^0\.0\.\d+[@-]\d+[.-]\d+$/;

function approvedOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || !originAllowlist.has(url.origin)) {
    throw new Error("Analyst HTTPS origin is outside the approved roster.");
  }
  return url;
}

function requestOptions(headers) {
  return { headers, redirect: "error", signal: AbortSignal.timeout(8000) };
}

export function researchReady() {
  return { ens: Boolean(process.env.ENS_ROSTER_NAME && originAllowlist.size), hedera: Boolean(process.env.HEDERA_ACCOUNT_ID && process.env.HEDERA_PRIVATE_KEY) };
}

export function evidenceRequest(request) {
  const key = createHash("sha256").update(JSON.stringify(request)).digest("hex");
  return { ...request, key };
}

export function offerMessage(offer) {
  return JSON.stringify(["jar-replay:offer:v1", offer.id, offer.key, offer.price, offer.payee, offer.expiry]);
}

export function reportMessage(report) {
  return JSON.stringify(["jar-replay:report:v1", report.id, report.key, report.netValue, report.source]);
}

export function acceptsPayment(option, offer) {
  return option?.scheme === "exact" && option.network === "hedera:testnet" &&
    option.asset === "0.0.0" && option.payTo === offer.payee &&
    option.amount === String(offer.price) && accountId.test(option.extra?.feePayer || "") &&
    [undefined, "cryptoTransfer"].includes(option.extra?.assetTransferMethod);
}

async function collectOffer(client, name, request, cap) {
  const record = (key) => client.getEnsText({ name, key });
  const [endpoint, signer, payee] = await Promise.all([
    record("agent-endpoint[jar-replay]"), record("jar-replay.signer"), record("jar-replay.hederaPayee"),
  ]);
  if (!hexAddress.test(signer || "") || !accountId.test(payee || "")) return null;
  const url = approvedOrigin(endpoint);
  const quoteUrl = new URL("offer", url.href.replace(/\/?$/, "/"));
  quoteUrl.search = new URLSearchParams(request);
  const response = await fetch(quoteUrl, requestOptions());
  if (!response.ok) return null;
  const offer = await response.json();
  if (!offer || !/^[a-z\d_-]{1,80}$/i.test(offer.id || "") || offer.key !== request.key ||
      !Number.isSafeInteger(offer.price) || offer.price < 1 || offer.price > cap || offer.payee !== payee ||
      !Number.isSafeInteger(offer.expiry) || offer.expiry < Date.now() || offer.expiry > Date.now() + 15 * 60_000 ||
      typeof offer.signature !== "string" || !/^0x[\da-f]{130}$/i.test(offer.signature)) return null;
  if (!await verifyMessage({ address: signer, message: offerMessage(offer), signature: offer.signature })) return null;
  return { id: offer.id, key: request.key, price: offer.price, expiry: offer.expiry, payee, signer, name, endpoint: url.href };
}

export async function findOffer(input, cap) {
  if (!researchReady().ens || !cap) return null;
  const client = createPublicClient({
    chain: sepolia,
    transport: http(process.env.SEPOLIA_RPC_URL || undefined, { timeout: 5000, retryCount: 0 }),
  });
  try {
    const csv = await client.getEnsText({ name: normalize(process.env.ENS_ROSTER_NAME), key: "jar-replay.providers" });
    if (!csv || csv.length > 600) return null;
    const names = [...new Set(csv.split(",").map((name) => normalize(name.trim())))].slice(0, 3);
    const request = evidenceRequest(input);
    const offers = await Promise.allSettled(names.map((name) => collectOffer(client, name, request, cap)));
    return offers.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : [])
      .sort((a, b) => a.price - b.price)[0] ?? null;
  } catch (error) {
    console.warn("ENS analyst discovery:", error.name);
    return null;
  }
}

async function lockPurchase(key) {
  const folder = process.env.JAR_REPLAY_LEDGER || ".purchases";
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const path = `${folder}/${key}.json`;
  try {
    await writeFile(path, JSON.stringify({ state: "started", at: new Date().toISOString() }), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code === "EEXIST") throw new Error("This evidence request already reached the payment stage. Verify its ledger before retrying.");
    throw error;
  }
  return path;
}

export async function purchaseEvidence(offer, onCommit) {
  if (!researchReady().hedera) throw new Error("Configure a Hedera testnet payer first.");
  if (offer.expiry <= Date.now()) throw new Error("The quote expired. Run the replay again.");
  const url = new URL(`report/${offer.id}`, approvedOrigin(offer.endpoint).href.replace(/\/?$/, "/"));
  const quote = await fetch(url, requestOptions());
  const header = quote.headers.get("PAYMENT-REQUIRED");
  if (quote.status !== 402 || !header) throw new Error("The provider did not return an x402 payment challenge.");
  const challenge = decodePaymentRequiredHeader(header);
  const requirement = challenge.x402Version === 2 && Array.isArray(challenge.accepts) &&
    challenge.accepts.find((item) => acceptsPayment(item, offer));
  if (!requirement) throw new Error("The x402 terms differ from the approved testnet quote.");
  const signer = createClientHederaSigner(
    process.env.HEDERA_ACCOUNT_ID, PrivateKey.fromString(process.env.HEDERA_PRIVATE_KEY), { network: "hedera:testnet" },
  );
  const scheme = new ExactHederaScheme(signer);
  const { payload } = await scheme.createPaymentPayload(2, requirement);
  const path = await lockPurchase(offer.key);
  onCommit();
  const payment = encodePaymentSignatureHeader({ x402Version: 2, accepted: requirement, payload });
  const result = await fetch(url, requestOptions({ "PAYMENT-SIGNATURE": payment }));
  const settledHeader = result.headers.get("PAYMENT-RESPONSE");
  if (!result.ok || !settledHeader) throw new Error("Payment status is uncertain. The local purchase record prevents a duplicate attempt.");
  const settlement = decodePaymentResponseHeader(settledHeader);
  if (!settlement.success || settlement.network !== "hedera:testnet" || !transactionId.test(settlement.transaction || "")) {
    throw new Error("A valid Hedera testnet settlement ID was missing.");
  }
  const order = { state: "reported-settlement", tx: settlement.transaction, price: offer.price, provider: offer.name };
  await writeFile(path, JSON.stringify(order));
  const report = await result.json();
  if (report?.id !== offer.id || report.key !== offer.key || !Number.isFinite(report.netValue) ||
      report.netValue < 0 || report.netValue > 1e15 || typeof report.source !== "string" ||
      report.source.length > 300 || typeof report.signature !== "string" || !await verifyMessage({
        address: offer.signer, message: reportMessage(report), signature: report.signature,
      })) throw new Error("Payment was reported settled, but the evidence could not be verified. Check the local ledger.");
  return {
    netValue: report.netValue, source: report.source, price: offer.price, provider: offer.name,
    explorer: `https://hashscan.io/testnet/transaction/${encodeURIComponent(settlement.transaction)}`,
  };
}
