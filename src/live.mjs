import { formatUnits, parseUnits } from "viem";
import { jarAddress, network, quoteJar, readJarTerms } from "./contracts.mjs";
import { InputError } from "./replay.mjs";
import { verifyContractReceipt } from "./receipt.mjs";
import { historical as archived, sample } from "./case.mjs";

function usingExample(input) {
  return input?.mode === "sample";
}

export function parseTokenAmount(value, decimals, label) {
  const text = String(value ?? "");
  if (!/^\d{1,18}(?:\.\d{1,36})?$/.test(text) || (text.split(".")[1]?.length ?? 0) > decimals) {
    throw new InputError(`Enter ${label} in the jar's payout token with at most ${decimals} decimal places.`);
  }
  return parseUnits(text, decimals);
}

function readInputs(input) {
  const context = network(input?.chainId, { archive: usingExample(input) || input?.archive === true });
  const jar = jarAddress(input?.jar);
  const deadline = typeof input?.deadline === "string" ? Date.parse(input.deadline) : NaN;
  if (!Number.isFinite(deadline)) throw new InputError("Choose a payout deadline.");
  return { context, jar, deadline };
}

export function recommendLive(threshold, gross, reserve, feeBps, floor, beforeDeadline) {
  const available = gross > reserve ? gross - reserve : 0n;
  const ceiling = available * 10_000n / (10_000n + feeBps);
  if (!beforeDeadline || ceiling <= 0n || ceiling < floor) return { action: "hold", amount: null, ceiling };
  if (threshold > 0n && threshold >= floor && threshold <= ceiling) return { action: "keep", amount: threshold, ceiling };
  return { action: "review", amount: ceiling, ceiling };
}

export async function liveAnalysis(input) {
  const { context, jar, deadline } = readInputs(input);
  const historical = usingExample(input);
  if (historical && (context.chain.id !== 1 || jar.toLowerCase() !== sample.jar)) {
    throw new InputError("This archived snapshot is for the example jar. Use live mode for other jars.");
  }
  const list = typeof input.assets === "string" ? input.assets.trim() : "";
  const assets = list ? list.split(/[\s,]+/).map(jarAddress) : historical ? sample.assets : [];
  if (assets.length > 12) throw new InputError("Specify up to 12 token addresses.");
  const saved = historical && !list;
  const block = saved ? { number: sample.block, timestamp: Date.parse(archived.at) / 1000 }
    : await context.client.getBlock(historical ? { blockNumber: sample.block } : {});
  const terms = saved ? { ...archived, jar } : await readJarTerms(context.client, jar, block.number);
  const floor = parseTokenAmount(input.floor, terms.token.decimals, "the minimum payout");
  const reserve = parseTokenAmount(input.reserve, terms.token.decimals, "a cost reserve");
  if (!floor) throw new InputError("Enter a positive minimum payout.");
  const quote = saved ? {
    gross: archived.rows.reduce((total, row) => total + parseUnits(row.output ?? "0", archived.token.decimals), 0n),
    rows: archived.rows, inventorySource: "Recorded Ethereum balances and V4 quote", omitted: 0,
  } : await quoteJar(context, terms, assets, block.number);
  const format = (value) => formatUnits(value, terms.token.decimals);
  const at = Number(block.timestamp) * 1_000;
  const verdict = recommendLive(terms.threshold, quote.gross, reserve, terms.feeBps, floor,
    (historical || Date.now() <= deadline) && at <= deadline);
  return {
    at: new Date(at).toISOString(), block: block.number.toString(), jar: terms.jar, token: terms.token,
    treasury: terms.treasury, chain: context.chain.name, releaser: terms.releaser,
    current: format(terms.threshold), gross: format(quote.gross), ceiling: format(verdict.ceiling),
    recommended: verdict.amount === null ? null : format(verdict.amount), action: verdict.action,
    rows: quote.rows, inventorySource: quote.inventorySource, omitted: quote.omitted,
    historical, chainId: context.chain.id,
  };
}

export async function liveReceipt(input) {
  // Ethereum's free near-head RPC may reject contract reads at older receipt blocks.
  const { context, jar, deadline } = readInputs({ ...input, archive: Number(input?.chainId) === 1 });
  const known = context.chain.id === 1 && jar.toLowerCase() === sample.jar &&
    typeof input.transaction === "string" && input.transaction.toLowerCase() === sample.tx;
  const start = usingExample(input) ? Date.parse(archived.at)
    : typeof input.after === "string" ? Date.parse(input.after) : null;
  if (start !== null && (!Number.isFinite(start) || start > deadline)) throw new InputError("Run an analysis with a deadline after the snapshot.");
  return verifyContractReceipt(known ? network(1) : context, jar, deadline, input.floor, input.transaction,
    parseTokenAmount, start, known ? { ...archived, block: sample.block + 1n, releaseAt: sample.releaseAt } : undefined);
}
