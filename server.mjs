import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { publicCase } from "./src/case.mjs";
import { InputError } from "./src/replay.mjs";
import { assessEvidence } from "./src/bedrock.mjs";
import { findOffer, purchaseEvidence, researchReady } from "./src/research.mjs";
import { liveAnalysis, liveReceipt } from "./src/live.mjs";
import { jarAddress, network, readJarTerms, releaserAbi } from "./src/contracts.mjs";
import { formatUnits } from "viem";
import { assetActivity } from "./src/asset-activity.mjs";
import { previewQuote } from "./src/analyst.mjs";
import { assetIcon } from "./src/asset-icon.mjs";
import { compareHistoricalPrices } from "./src/price-replay.mjs";

const port = Number(process.env.PORT || 4178);
const publicOrigin = process.env.JAR_REPLAY_PUBLIC_ORIGIN;
if (publicOrigin) {
  const url = new URL(publicOrigin);
  if (url.protocol !== "https:" || url.origin !== publicOrigin) {
    throw new Error("Set JAR_REPLAY_PUBLIC_ORIGIN to an HTTPS origin.");
  }
}
const origins = new Map([
  [`localhost:${port}`, `http://localhost:${port}`],
  [`127.0.0.1:${port}`, `http://127.0.0.1:${port}`],
]);
if (publicOrigin) origins.set(new URL(publicOrigin).host, publicOrigin);
const offers = new Map();
const files = new Map([
  ["/", ["index.html", "text/html"]],
  ["/dashboard", ["dashboard/index.html", "text/html"]],
  ["/dashboard/", ["dashboard/index.html", "text/html"]],
  ["/landing.css", ["landing.css", "text/css"]],
  ["/landing.js", ["landing.js", "application/javascript"]],
  ["/trelp-rider.png", ["trelp-rider.png", "image/png"]],
  ["/build/wallet.js", ["build/wallet.js", "application/javascript"]],
  ["/build/wallet.css", ["build/wallet.css", "text/css"]],
  ["/app.js", ["app.js", "application/javascript"]],
  ["/style.css", ["style.css", "text/css"]],
  ["/logo.png", ["logo.png", "image/png"]],
  ["/fonts/hanken.woff2", ["../node_modules/@fontsource-variable/hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2", "font/woff2"]],
]);

async function readJson(request) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new InputError("Send a JSON request.");
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 4096) throw new InputError("Request body is too large.");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks)); }
  catch { throw new InputError("Check the request data and retry."); }
}

function reply(response, status, body) {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

async function makeAnalysis(input) {
  const result = await liveAnalysis(input);
  if (publicOrigin) {
    return { ...result, agent: { source: "Replay rules", selected: null, note: "Use the analysis and onchain receipt to evaluate the payout." }, purchase: null };
  }
  const agent = await assessEvidence(input, result);
  const research = researchReady();
  const researchCap = input.researchCap ?? 0;
  if (!Number.isSafeInteger(researchCap) || researchCap < 0 || researchCap > 100_000_000) {
    throw new InputError("Set a research cap between 0 and 1 test HBAR.");
  }
  let purchase = null;
  if (agent.selected && research.ens && researchCap > 0) {
    const request = {
      jar: result.jar, asset: agent.selected.address, resource: result.token.address,
      balance: agent.selected.amount, block: result.block, chainId: result.chainId,
    };
    const offer = await findOffer(request, researchCap);
    if (offer) {
      for (const [key, pending] of offers) {
        if (pending.expiry <= Date.now()) offers.delete(key);
      }
      if (offers.size < 200) {
        const id = randomUUID();
        offers.set(id, offer);
        purchase = {
          id, quoteId: offer.id, key: offer.key, provider: offer.name, payee: offer.payee, price: offer.price,
          signer: offer.signer, expiry: offer.expiry, signature: offer.signature, canPay: research.hedera,
        };
      }
    }
  }
  return { ...result, agent, purchase };
}

const server = createServer(async (request, response) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://ethereum.reth.rs https://mainnet.base.org https://arb1.arbitrum.io https://mainnet.optimism.io https://11155111.rpc.thirdweb.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  const host = origins.get(request.headers.host);
  if (!host || (request.headers.origin && request.headers.origin !== host)) {
    return reply(response, 403, { error: "Use the configured Jar Replay address." });
  }
  const url = new URL(request.url, host);
  const path = url.pathname;
  try {
    const chunk = /^\/build\/([a-zA-Z0-9_.-]+-[A-Z0-9]{8}\.js)$/.exec(path);
    const file = files.get(path) ?? (chunk ? [`build/${chunk[1]}`, "application/javascript"] : null);
    if (request.method === "GET" && file) {
      const [name, type] = file;
      const data = await readFile(new URL(`./public/${name}`, import.meta.url));
      response.writeHead(200, { "content-type": `${type}; charset=utf-8` });
      return response.end(data);
    }
    if (request.method === "GET" && path === "/api/assets/icon") {
      const icon = await assetIcon(url.searchParams.get("chain"), url.searchParams.get("token"));
      if (!icon) {
        response.writeHead(404, { "cache-control": "public, max-age=300" });
        return response.end();
      }
      response.writeHead(200, { "content-type": icon.type, "cache-control": "public, max-age=86400" });
      return response.end(icon.bytes);
    }
    if (request.method === "GET" && path === "/api/sample") {
      return reply(response, 200, publicCase());
    }
    if (request.method === "POST" && path === "/api/price-replay") {
      return reply(response, 200, compareHistoricalPrices(await readJson(request)));
    }
    if (request.method === "POST" && path === "/api/jar") {
      const input = await readJson(request);
      const context = network(input.chainId);
      const jar = jarAddress(input.jar);
      const terms = await readJarTerms(context.client, jar, await context.client.getBlockNumber());
      const readRole = (functionName) => context.client.readContract({ address: terms.releaser, abi: releaserAbi, functionName }).catch(() => null);
      const [owner, configSetter] = await Promise.all([readRole("owner"), readRole("configSetter")]);
      return reply(response, 200, {
        jar, chain: context.chain.name, token: terms.token, releaser: terms.releaser,
        treasury: terms.treasury, threshold: formatUnits(terms.threshold, terms.token.decimals),
        owner, configSetter,
      });
    }
    if (request.method === "POST" && path === "/api/assets/activity") {
      return reply(response, 200, await assetActivity(await readJson(request)));
    }
    if (request.method === "POST" && path === "/api/live") {
      return reply(response, 200, await makeAnalysis(await readJson(request)));
    }
    if (request.method === "POST" && path === "/api/receipt") {
      return reply(response, 200, await liveReceipt(await readJson(request)));
    }
    if (request.method === "POST" && path === "/api/analyst/preview") {
      if (publicOrigin) return reply(response, 403, { error: "Run Jar Replay locally to request an analyst preview." });
      return reply(response, 200, await previewQuote(await readJson(request)));
    }
    if (request.method === "POST" && path === "/api/research") {
      if (publicOrigin) return reply(response, 403, { error: "Run Jar Replay locally to purchase research." });
      const input = await readJson(request);
      const pending = offers.get(input?.id);
      if (!pending || input.confirm !== true) throw new InputError("A current, explicitly approved research offer is required.");
      if (pending.inFlight) throw new InputError("This research purchase is already in progress.");
      pending.inFlight = true;
      let report;
      try { report = await purchaseEvidence(pending, () => offers.delete(input.id)); }
      catch (error) {
        console.warn("Research purchase:", error.name);
        const safeMessage = /^(Configure|The quote|The provider|The x402|This evidence|Payment status|A valid Hedera|Payment was)/.test(error.message);
        throw new InputError(safeMessage ? error.message : "Research could not complete. Check the local purchase ledger before trying again.");
      } finally { pending.inFlight = false; }
      return reply(response, 200, { report });
    }
    return reply(response, 404, { error: "This page was not found." });
  } catch (error) {
    if (error instanceof InputError) return reply(response, 400, { error: error.message });
    if (error.name === "TransactionReceiptNotFoundError") return reply(response, 404, { error: "Ethereum has no receipt for that hash yet." });
    console.warn("Jar Replay request:", error.name);
    return reply(response, 502, { error: "The configured data service did not respond. Try again." });
  }
});
const bindAddress = publicOrigin ? process.env.JAR_REPLAY_BIND_ADDRESS || "127.0.0.1" : "127.0.0.1";
server.listen(port, bindAddress, () => console.log(`Jar Replay is ready at ${publicOrigin || `http://localhost:${port}`}`));
