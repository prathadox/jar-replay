import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { privateKeyToAccount } from "viem/accounts";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from "@x402/core/http";
import { extractTransactionFromPayload, inspectHederaTransaction } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { quoteAsset, signedQuote } from "./src/analyst.mjs";
import { hederaAccount, mirrorTransactionId } from "./src/hedera-settlement.mjs";
import { acceptsPayment, offerMessage } from "./src/research.mjs";
import { InputError } from "./src/replay.mjs";

const testnet = "hedera:testnet";
const testnetFacilitator = "https://api.testnet.blocky402.com";

function send(response, status, body, headers = {}) {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
  response.end(JSON.stringify(body));
}

export function createAnalyst({ signer, origin, payee, price, settlement, ledger }) {
  const paid = Boolean(payee);
  if (paid && (!hederaAccount.test(payee) || !Number.isSafeInteger(price) || price < 1 || price > 100_000_000 || !settlement)) {
    throw new Error("Set a valid Hedera testnet payee and price between 1 and 100,000,000 tinybars.");
  }
  const advertised = new URL(origin);
  if (advertised.protocol !== "https:" || advertised.origin !== origin) throw new Error("Set ANALYST_PUBLIC_ORIGIN to an HTTPS origin.");
  const offers = new Map();
  let preparing = 0;

  return async (request, response) => {
    const url = new URL(request.url, origin);
    if (request.method !== "GET" || url.origin !== origin) return send(response, 404, { error: "Unknown analyst route." });
    try {
      if (url.pathname === "/health") {
        return send(response, 200, { service: "Jar Replay analyst", signer: signer.address, paid, network: testnet });
      }
      if (!paid && url.pathname === "/offer") {
        return send(response, 503, { error: "The Hedera testnet payee has not been configured." });
      }
      if (url.pathname === "/offer" || (!paid && url.pathname === "/preview")) {
        const now = Date.now();
        for (const [id, entry] of offers) {
          if (!entry.inFlight && entry.offer.expiry <= now) offers.delete(id);
        }
        if (offers.size + preparing >= 128 || preparing >= 4) return send(response, 503, { error: "Analyst busy. Retry shortly." });
        preparing++;
        try {
          const args = Object.fromEntries(url.searchParams);
          if (!/^[a-f0-9]{64}$/.test(args.key || "")) throw new InputError("A valid evidence request key is required.");
          const quote = await quoteAsset(args);
          if (quote.request.key !== args.key) throw new InputError("The evidence request key does not match.");
          if (url.pathname === "/preview") {
            const report = await signedQuote(quote, randomUUID(), signer);
            return send(response, 200, { ...report, signer: signer.address });
          }
          const offer = { id: randomUUID(), key: quote.request.key, price, payee, expiry: Date.now() + 600_000 };
          const signature = await signer.signMessage({ message: offerMessage(offer) });
          const report = await signedQuote(quote, offer.id, signer);
          offers.set(offer.id, { offer, report });
          return send(response, 200, { ...offer, signature });
        } finally {
          preparing--;
        }
      }

      const id = /^\/report\/([a-f0-9-]{36})$/.exec(url.pathname)?.[1];
      const entry = offers.get(id);
      if (!entry || entry.offer.expiry <= Date.now() || url.search) return send(response, 404, { error: "Offer expired or not found." });
      const resource = { url: url.href, description: "Signed onchain fee-jar quote", mimeType: "application/json" };
      const [terms] = await settlement.buildPaymentRequirements({
        scheme: "exact", network: testnet, payTo: payee, price: { asset: "0.0.0", amount: String(price) },
        maxTimeoutSeconds: 90, extra: { assetTransferMethod: "cryptoTransfer" },
      });
      if (!acceptsPayment(terms, entry.offer) || terms.extra.feePayer === payee) {
        throw new Error("Facilitator does not advertise a compatible Hedera testnet payment route.");
      }
      const header = request.headers["payment-signature"];
      if (!header) {
        const challenge = await settlement.createPaymentRequiredResponse([terms], resource);
        return send(response, 402, { error: "Hedera testnet payment required." }, {
          "payment-required": encodePaymentRequiredHeader(challenge),
        });
      }

      let payload, transaction, proof;
      try {
        payload = decodePaymentSignatureHeader(header);
        if (payload.x402Version !== 2 || payload.resource?.url !== resource.url ||
            !acceptsPayment(payload.accepted, entry.offer) || payload.accepted.extra.feePayer !== terms.extra.feePayer ||
            payload.accepted.maxTimeoutSeconds !== terms.maxTimeoutSeconds) throw new Error("Invalid payment scope");
        const bytes = extractTransactionFromPayload(payload.payload);
        const transfer = inspectHederaTransaction(bytes);
        transaction = mirrorTransactionId(transfer.transactionId);
        proof = createHash("sha256").update(Buffer.from(bytes, "base64")).digest("hex");
      } catch {
        return send(response, 400, { error: "Payment must match this report and its Hedera testnet terms." });
      }

      if (entry.paid?.proof === proof) {
        return send(response, 200, entry.report, { "payment-response": entry.paid.header });
      }
      if (entry.inFlight || entry.paid || entry.committed) return send(response, 409, { error: "This offer is already in settlement." });
      entry.inFlight = true;
      try {
        const verified = await settlement.verifyPayment(payload, terms);
        if (!verified.isValid) return send(response, 402, { error: "Hedera payment verification failed." });
        if (entry.offer.expiry <= Date.now()) return send(response, 409, { error: "This offer expired before settlement." });
        await mkdir(ledger, { recursive: true, mode: 0o700 });
        try {
          await writeFile(join(ledger, `${transaction}.json`), JSON.stringify({ offer: id }), { flag: "wx", mode: 0o600 });
        } catch (error) {
          if (error.code === "EEXIST") return send(response, 409, { error: "This Hedera transaction already reached settlement." });
          throw error;
        }
        entry.committed = true;
        const result = await settlement.settlePayment(payload, terms);
        if (!result.success || result.network !== testnet || mirrorTransactionId(result.transaction) !== transaction) {
          return send(response, 502, { error: "Hedera testnet settlement could not be confirmed." });
        }
        const receipt = encodePaymentResponseHeader(result);
        entry.paid = { proof, header: receipt };
        return send(response, 200, entry.report, { "payment-response": receipt });
      } finally {
        entry.inFlight = false;
      }
    } catch (error) {
      if (error instanceof InputError) return send(response, 400, { error: error.message });
      console.warn("Jar Replay analyst:", error.name);
      return send(response, 502, { error: "The analyst could not price or settle this request." });
    }
  };
}

export async function hederaResourceServer() {
  const facilitator = new HTTPFacilitatorClient({ url: testnetFacilitator, timeoutMs: 8000 });
  const resource = new x402ResourceServer(facilitator).register(testnet, new ExactHederaScheme());
  await resource.initialize();
  if (!resource.getSupportedKind(2, testnet, "exact")) throw new Error("Facilitator has no Hedera testnet support.");
  return resource;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const { ANALYST_SIGNING_KEY, ANALYST_PUBLIC_ORIGIN, ANALYST_HEDERA_PAYEE, ANALYST_PRICE_TINYBARS, ANALYST_PORT, ANALYST_LEDGER } = process.env;
  if (!/^0x[\da-f]{64}$/i.test(ANALYST_SIGNING_KEY || "")) throw new Error("Set the analyst's dedicated EVM signing key.");
  const signer = privateKeyToAccount(ANALYST_SIGNING_KEY);
  const handler = createAnalyst({
    signer, origin: ANALYST_PUBLIC_ORIGIN, payee: ANALYST_HEDERA_PAYEE,
    price: Number(ANALYST_PRICE_TINYBARS || "100000"),
    settlement: ANALYST_HEDERA_PAYEE ? await hederaResourceServer() : null,
    ledger: ANALYST_LEDGER || ".purchases/analyst",
  });
  createServer(handler).listen(Number(ANALYST_PORT || 4180), "127.0.0.1", () =>
    console.log(`Jar Replay analyst ready for ${ANALYST_PUBLIC_ORIGIN}. ENS signer: ${signer.address}`));
}
