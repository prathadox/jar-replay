import { createPublicClient, erc20Abi, fallback, formatUnits, getAddress, http, isAddress, parseAbi, zeroAddress } from "viem";
import { arbitrum, base, mainnet, optimism, sepolia } from "viem/chains";
import { InputError } from "./replay.mjs";

export const jarAbi = parseAbi(["function releaser() view returns (address)"]);
export const releaserAbi = parseAbi([
  "function TOKEN_JAR() view returns (address)",
  "function FEE_CONTROLLER() view returns (address)",
  "function owner() view returns (address)",
  "function configSetter() view returns (address)",
  "function resource() view returns (address)",
  "function resourceRecipient() view returns (address)",
  "function threshold() view returns (uint256)",
  "function maxReleaseLength() view returns (uint256)",
  "event Released(uint256 indexed nonce, address indexed recipient, address indexed resource, address resourceRecipient, uint256 threshold, uint256 fee, address feeRecipient, address[] assets)",
]);
const feeAbi = parseAbi(["function feeBps() view returns (uint256)"]);
const quoterAbi = parseAbi([
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256,uint160,uint32,uint256)",
]);
const v2RouterAbi = parseAbi(["function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[])"]);
const v4Abi = parseAbi([
  "function quoteExactInputSingle(((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,bool zeroForOne,uint128 exactAmount,bytes hookData) params) returns (uint256 amountOut,uint256 gasEstimate)",
]);
// PoolManager Initialize 0x114c707c6d8de91faf911387766f977e8958b9b2b9dcb25c2bf21a692d6330dd.
const usdPool = {
  currency0: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  currency1: "0xe343167631d89b6ffc58b88d6b7fb0228795491d",
  fee: 8388608, tickSpacing: 1, hooks: "0x0000113dcf4add69999fad8f20f2b63f979bfcc0",
};
const quoter = "0x61fFE014bA17989E743c5F6cB21bF9697530B21e";
const chains = new Map([
  [1, [mainnet, process.env.ETHEREUM_RPC_URL || "https://ethereum-rpc.publicnode.com", "https://eth.blockscout.com", quoter, "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"]],
  [8453, [base, process.env.BASE_RPC_URL, "https://base.blockscout.com", "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a", "0x4200000000000000000000000000000000000006"]],
  [42161, [arbitrum, process.env.ARBITRUM_RPC_URL, "https://arbitrum.blockscout.com", quoter, "0x82af49447d8a07e3bd95bd0d56f35241523fbab1"]],
  [10, [optimism, process.env.OPTIMISM_RPC_URL, "https://optimism.blockscout.com", quoter, "0x4200000000000000000000000000000000000006"]],
  [11155111, [sepolia, process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com", "https://eth-sepolia.blockscout.com", null, "0xfff9976782d46cc05630d1f6ebab18b2324d6b14"]],
]);

export function network(chainId, { archive = false, batch = true } = {}) {
  const info = chains.get(Number(chainId));
  if (!info) throw new InputError("Choose a network from the list.");
  const [chain, url, explorer, quoterAddress, wrappedNative] = info;
  const transport = (endpoint) => http(endpoint, { timeout: 6000, retryCount: 0, batch: batch ? { batchSize: 8 } : false });
  const archiveEndpoints = process.env.ETHEREUM_ARCHIVE_RPC_URL
    ? [process.env.ETHEREUM_ARCHIVE_RPC_URL]
    : ["https://ethereum.reth.rs/rpc", "https://rpc.mevblocker.io/fullprivacy", "https://eth.drpc.org"];
  const client = createPublicClient({
    chain,
    transport: archive && chain.id === 1
      ? fallback(archiveEndpoints.map(transport), { retryCount: 0 })
      : transport(url),
  });
  return { chain, explorer, quoterAddress, wrappedNative, client };
}

export function jarAddress(value) {
  if (typeof value !== "string" || !isAddress(value, { strict: false }) || value.toLowerCase() === zeroAddress) {
    throw new InputError("Enter a valid jar contract address.");
  }
  return getAddress(value.toLowerCase());
}

export async function tokenInfo(client, blockNumber, address) {
  const call = (functionName) => client.readContract({ address, abi: erc20Abi, blockNumber, functionName });
  const [decimals, symbol] = await Promise.all([call("decimals"), call("symbol").catch(() => address.slice(0, 8))]);
  return { address, decimals, symbol: symbol.slice(0, 20) };
}

/** @typedef {{ jar: string, releaser: string, treasury: string, token: { address: string, decimals: number, symbol: string }, threshold: bigint, maxAssets: number, feeBps: bigint }} JarTerms */

/** Read standard ExchangeReleaser terms at a pinned block. @returns {Promise<JarTerms>} */
export async function readJarTerms(client, jar, blockNumber) {
  const releaser = await client.readContract({ address: jar, abi: jarAbi, functionName: "releaser", blockNumber });
  const get = (functionName) => client.readContract({ address: releaser, abi: releaserAbi, functionName, blockNumber });
  const [boundJar, resource, treasury, threshold, limit, controller] = await Promise.all([
    get("TOKEN_JAR"), get("resource"), get("resourceRecipient"), get("threshold"), get("maxReleaseLength"), get("FEE_CONTROLLER"),
  ]);
  if (boundJar.toLowerCase() !== jar.toLowerCase() || resource === zeroAddress) {
    throw new InputError("This jar needs a compatible ExchangeReleaser with an ERC-20 payout token.");
  }
  const [token, feeBps] = await Promise.all([
    tokenInfo(client, blockNumber, resource),
    client.readContract({ address: controller, abi: feeAbi, functionName: "feeBps", blockNumber }),
  ]);
  return { jar, releaser, treasury, token, threshold, maxAssets: Number(limit > 12n ? 12n : limit), feeBps };
}

async function discoverAssets(explorer, jar) {
  try {
    const response = await fetch(`${explorer}/api/v2/addresses/${jar}/token-balances`, { signal: AbortSignal.timeout(4500) });
    if (!response.ok) return [];
    const data = await response.json();
    return Array.isArray(data) ? data.filter((entry) => entry.token?.type === "ERC-20")
      .map((entry) => entry.token.address_hash).filter((address) => typeof address === "string" && isAddress(address)) : [];
  } catch { return []; }
}

export async function quoteExactInput(context, blockNumber, tokenIn, tokenOut, amountIn) {
  if (amountIn === 0n) return 0n;
  if (tokenIn.toLowerCase() === tokenOut.toLowerCase()) return amountIn;
  if (context.chain.id === sepolia.id) {
    try {
      const amounts = await context.client.readContract({
        address: "0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3", abi: v2RouterAbi, blockNumber,
        functionName: "getAmountsOut", args: [amountIn, [tokenIn, tokenOut]],
      });
      return amounts.at(-1) ?? 0n;
    } catch { return 0n; }
  }
  const requests = [100, 500, 3000, 10000].map((fee) => context.client.simulateContract({
    address: context.quoterAddress, abi: quoterAbi, blockNumber, functionName: "quoteExactInputSingle",
    args: [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n }],
  }));
  const pair = [tokenIn.toLowerCase(), tokenOut.toLowerCase()];
  if (context.chain.id === 1 && pair.includes(usdPool.currency0) && pair.includes(usdPool.currency1) && amountIn < 2n ** 128n) {
    requests.push(context.client.simulateContract({
      address: "0x99bd42B2B22e531f283b7F8a86dFf631EB16A9D1", abi: v4Abi, blockNumber,
      functionName: "quoteExactInputSingle",
      args: [{ poolKey: usdPool, zeroForOne: pair[0] === usdPool.currency0, exactAmount: amountIn, hookData: "0x" }],
    }));
  }
  const quotes = await Promise.allSettled(requests);
  const outputs = quotes.flatMap((entry) => entry.status === "fulfilled" ? [entry.value.result[0]] : []);
  return outputs.reduce((best, out) => out > best ? out : best, 0n);
}

export async function quoteJar(context, terms, inputs, blockNumber) {
  const discovered = inputs.length ? inputs : await discoverAssets(context.explorer, terms.jar);
  const all = [...new Set([terms.token.address, ...discovered].map((token) => token.toLowerCase()))];
  const inventory = await Promise.all(all.slice(0, 12).map(async (address) => {
    try {
      const [balance, meta] = await Promise.all([
        context.client.readContract({ address, abi: erc20Abi, functionName: "balanceOf", args: [terms.jar], blockNumber }),
        tokenInfo(context.client, blockNumber, address),
      ]);
      return { address, amount: formatUnits(balance, meta.decimals), symbol: meta.symbol, balance, output: 0n };
    } catch { return { address, amount: null, symbol: address.slice(0, 8), balance: null, output: 0n }; }
  }));
  const nativeBalance = await context.client.getBalance({ address: terms.jar, blockNumber });
  if (nativeBalance > 0n) inventory.push({
    address: zeroAddress, amount: formatUnits(nativeBalance, context.chain.nativeCurrency.decimals),
    symbol: context.chain.nativeCurrency.symbol, balance: nativeBalance, output: 0n,
  });
  // Combine native and wrapped balances before quoting against the same liquidity.
  const paths = Map.groupBy(inventory.filter((row) => row.balance > 0n), (row) =>
    (row.address === zeroAddress ? context.wrappedNative : row.address).toLowerCase());
  const legs = await Promise.all([...paths].map(async ([token, rows]) => {
    const selected = rows.sort((a, b) => a.balance > b.balance ? -1 : 1).slice(0, terms.maxAssets);
    const total = selected.reduce((value, row) => value + row.balance, 0n);
    const output = await quoteExactInput(context, blockNumber, token, terms.token.address, total);
    for (const row of selected) row.output = output * row.balance / total;
    return { selected, output };
  }));
  const included = new Set();
  for (const leg of legs.sort((a, b) => a.output > b.output ? -1 : a.output < b.output ? 1 : 0)) {
    if (leg.output > 0n && included.size + leg.selected.length <= terms.maxAssets) {
      for (const row of leg.selected) included.add(row);
    }
  }
  const gross = [...included].reduce((value, row) => value + row.output, 0n);
  const rows = inventory.filter((row) => row.balance !== 0n).map((row) => ({
    address: row.address, symbol: row.symbol, amount: row.amount,
    included: included.has(row), output: included.has(row) ? formatUnits(row.output, terms.token.decimals) : null,
  }));
  return { gross, rows, omitted: Math.max(0, all.length - 12), inventorySource: inputs.length ? "Provided tokens" : "Indexed tokens and native balance" };
}
