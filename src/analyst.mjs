import { randomUUID } from "node:crypto";
import { erc20Abi, formatUnits } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { jarAddress, network, quoteExactInput, readJarTerms, tokenInfo } from "./contracts.mjs";
import { InputError } from "./replay.mjs";
import { evidenceRequest, reportMessage, verifyReport } from "./research.mjs";

const mainnetUsdc = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const previewSigner = privateKeyToAccount(generatePrivateKey());

export async function quoteAsset(input) {
  if (!input || typeof input !== "object") throw new InputError("Use a valid jar analysis to request a quote.");
  const { chain } = network(input.chainId);
  const request = evidenceRequest({
    jar: jarAddress(input.jar).toLowerCase(),
    asset: jarAddress(input.asset).toLowerCase(),
    resource: jarAddress(input.resource).toLowerCase(),
    balance: input.balance,
    block: input.block,
    chainId: chain.id,
  });
  if (request.asset === request.resource || typeof request.balance !== "string" ||
      !/^\d{1,78}(?:\.\d{1,255})?$/.test(request.balance) || typeof request.block !== "string" ||
      !/^\d{1,14}$/.test(request.block)) throw new InputError("Use a valid jar analysis to request a quote.");
  const context = network(chain.id, { archive: true, batch: false });
  const { client } = context;
  const block = BigInt(request.block);
  const [terms, asset, balance] = await Promise.all([
    readJarTerms(client, request.jar, block),
    tokenInfo(client, block, request.asset),
    client.readContract({ address: request.asset, abi: erc20Abi, functionName: "balanceOf", args: [request.jar], blockNumber: block }),
  ]);
  if (request.resource !== terms.token.address.toLowerCase() || !balance || formatUnits(balance, asset.decimals) !== request.balance) {
    throw new InputError("The quote request does not match the jar at this block.");
  }
  const direct = quoteExactInput(context, block, request.asset, request.resource, balance);
  const canBridge = chain.id === 1 && ![request.asset, request.resource].includes(mainnetUsdc);
  const viaUsdc = canBridge ? quoteExactInput(context, block, request.asset, mainnetUsdc, balance)
    .then((intermediate) => quoteExactInput(context, block, mainnetUsdc, request.resource, intermediate)) : 0n;
  const [directOut, bridgeOut] = await Promise.all([direct, viaUsdc]);
  const bridged = bridgeOut > directOut;
  const out = bridged ? bridgeOut : directOut;
  if (!out) throw new InputError("The analyst could not quote a route for this asset at this block.");
  return {
    request,
    netValue: formatUnits(out, terms.token.decimals),
    source: bridged ? "Uniswap · via USDC" : "Uniswap · direct route",
  };
}

export async function signedQuote(quote, id, signer) {
  const report = { id, key: quote.request.key, netValue: quote.netValue, source: quote.source };
  return { ...report, signature: await signer.signMessage({ message: reportMessage(report) }) };
}

export async function previewQuote(input) {
  const quote = await quoteAsset(input);
  const report = await signedQuote(quote, randomUUID(), previewSigner);
  if (!await verifyReport(report, previewSigner.address)) {
    throw new Error("The preview signature could not be verified.");
  }
  return { ...report, signer: previewSigner.address, verification: "Local analyst signature" };
}
