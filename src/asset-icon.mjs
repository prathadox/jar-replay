import { getAddress, isAddress, zeroAddress } from "viem";
import { network } from "./contracts.mjs";
import { InputError } from "./replay.mjs";

const directories = new Map([[1, "ethereum"], [10, "optimism"], [8453, "base"], [42161, "arbitrum"]]);
const raster = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const trustWallet = "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains";
const byteLimit = 256 * 1024;
const cache = new Map();

function allowedCoinGeckoUrl(value) {
  try {
    const url = new URL(value);
    return ["https://assets.coingecko.com", "https://coin-images.coingecko.com"].includes(url.origin)
      && /^\/coins\/images\/\d+\//.test(url.pathname) ? url : null;
  } catch {
    return null;
  }
}

async function image(url) {
  if (!url) return null;
  try {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(2500) });
    const type = response.headers.get("content-type")?.split(";")[0];
    if (!response.ok || !raster.has(type) || Number(response.headers.get("content-length")) > byteLimit) {
      await response.body?.cancel();
      return null;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > byteLimit) return null;
      chunks.push(chunk);
    }
    return size ? { type, bytes: Buffer.concat(chunks) } : null;
  } catch {
    return null;
  }
}

async function indexedIcon(explorer, address) {
  try {
    const response = await fetch(`${explorer}/api/v2/tokens/${address}`, {
      redirect: "error", signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const token = await response.json();
    if (token.address_hash?.toLowerCase() !== address.toLowerCase()) return null;
    return allowedCoinGeckoUrl(token.icon_url);
  } catch {
    return null;
  }
}

async function lookup(context, address) {
  if (address === zeroAddress) return image(`${trustWallet}/ethereum/info/logo.png`);
  const directory = directories.get(context.chain.id);
  const curated = directory && await image(`${trustWallet}/${directory}/assets/${address}/logo.png`);
  return curated || image(await indexedIcon(context.explorer, address));
}

export async function assetIcon(chainId, value) {
  if (!value || !isAddress(value, { strict: false })) throw new InputError("Enter a valid token address.");
  const context = network(chainId);
  const address = getAddress(value.toLowerCase());
  const key = `${context.chain.id}:${address}`;
  const entry = cache.get(key);
  if (entry?.expiresAt > Date.now()) return entry.pending;
  if (cache.size >= 128) cache.delete(cache.keys().next().value);
  const pending = lookup(context, address);
  const cached = { pending, expiresAt: Date.now() + 10_000 };
  cache.set(key, cached);
  const icon = await pending;
  cached.expiresAt = Date.now() + (icon ? 86_400_000 : 300_000);
  return icon;
}
