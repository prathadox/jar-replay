import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createPublicClient, createWalletClient, formatUnits, http, parseAbi, parseUnits } from "viem";
import { sepolia } from "viem/chains";
import { accountFromDemoKey, checkDemoGasBudget, manifestPath, readManifest, saveManifest, sendAndRecord } from "./demo-state.mjs";

const root = resolve(import.meta.dirname, "../..");
const routerAbi = parseAbi([
  "function addLiquidity(address tokenA,address tokenB,uint256 amountADesired,uint256 amountBDesired,uint256 amountAMin,uint256 amountBMin,address to,uint256 deadline) returns (uint256 amountA,uint256 amountB,uint256 liquidity)",
  "function getAmountsOut(uint256 amountIn,address[] path) view returns (uint256[] amounts)",
]);
const factoryAbi = parseAbi(["function getPair(address tokenA,address tokenB) view returns (address pair)"]);
const tokenAbi = parseAbi([
  "function mint(address to,uint256 amount)",
  "function approve(address spender,uint256 amount) returns (bool)",
  "function transfer(address to,uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
]);
const jarAbi = parseAbi(["function releaser() view returns (address)"]);
const retryFailed = process.argv.includes("--retry-failed");

async function main() {
  const manifest = await readManifest();
  if (!manifest?.deploymentStatus || manifest.deploymentStatus !== "complete") {
    throw new Error(`Complete the contract deployment first; expected its manifest at ${manifestPath}.`);
  }
  if (manifest.seededAt) throw new Error("The seeded demo is already recorded; refusing a second seed.");
  const account = await accountFromDemoKey();
  if (account.address.toLowerCase() !== manifest.owner.toLowerCase()) throw new Error("Deployer key does not match the deployment owner.");
  const rpc = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpc, { retryCount: 0 }) });
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(rpc, { retryCount: 0 }) });
  if (await publicClient.getChainId() !== sepolia.id) throw new Error("Configured RPC is not Sepolia.");
  await checkDemoGasBudget(publicClient, account.address, manifest);
  const [jarReleaser, routerCode, factoryCode] = await Promise.all([
    publicClient.readContract({ address: manifest.jar, abi: jarAbi, functionName: "releaser" }),
    publicClient.getCode({ address: manifest.router }),
    publicClient.getCode({ address: manifest.factory }),
  ]);
  if (jarReleaser.toLowerCase() !== manifest.releaser.toLowerCase()) throw new Error("Jar is not linked to the recorded releaser.");
  if (!routerCode || routerCode === "0x" || !factoryCode || factoryCode === "0x") throw new Error("Configured V2 Router02 or factory has no code.");

  const payoutLiquidity = parseUnits("100000", 6);
  const releaseReserve = BigInt(manifest.thresholdBaseUnits);
  const assetLiquidity = parseUnits("10000", 18);
  const jarSeed = parseUnits("1000", 18);
  const payoutNeed = payoutLiquidity + releaseReserve;
  const assetNeed = assetLiquidity + jarSeed;

  async function tokenBalance(address) {
    return publicClient.readContract({ address, abi: tokenAbi, functionName: "balanceOf", args: [account.address] });
  }
  async function ensureMint(address, required, step, label) {
    const current = await tokenBalance(address);
    const deficit = required > current ? required - current : 0n;
    if (deficit === 0n) return;
    await sendAndRecord({
      publicClient, wallet, manifest, step, label, retryFailed,
      submit: (client) => client.writeContract({ address, abi: tokenAbi, functionName: "mint", args: [account.address, deficit] }),
    });
  }
  async function writeStep(address, abi, functionName, args, step, label) {
    return sendAndRecord({
      publicClient, wallet, manifest, step, label, retryFailed,
      submit: (client) => client.writeContract({ address, abi, functionName, args }),
    });
  }

  await ensureMint(manifest.payoutToken, payoutNeed, "mint-payout", "Mint JUSD demo liquidity");
  await ensureMint(manifest.assetToken, assetNeed, "mint-asset", "Mint JRA demo liquidity and jar seed");
  await writeStep(manifest.payoutToken, tokenAbi, "approve", [manifest.router, payoutLiquidity], "approve-payout-router", "Approve JUSD to V2 Router02");
  await writeStep(manifest.assetToken, tokenAbi, "approve", [manifest.router, assetLiquidity], "approve-asset-router", "Approve JRA to V2 Router02");

  const zeroAddress = "0x0000000000000000000000000000000000000000";
  const addLiquidityStep = manifest.steps?.["add-v2-liquidity"];
  const pairBefore = await publicClient.readContract({
    address: manifest.factory, abi: factoryAbi, functionName: "getPair", args: [manifest.payoutToken, manifest.assetToken],
  });
  if (pairBefore !== zeroAddress && !addLiquidityStep) {
    throw new Error(`Pair ${pairBefore} already exists without a recorded add-liquidity transaction. No second liquidity deposit was made; inspect the chain before resuming.`);
  }
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 900);
  await writeStep(manifest.router, routerAbi, "addLiquidity", [
    manifest.payoutToken, manifest.assetToken, payoutLiquidity, assetLiquidity, 0n, 0n, account.address, deadline,
  ], "add-v2-liquidity", "Create and seed JUSD/JRA V2 pair");

  const jarBalanceBefore = await publicClient.readContract({
    address: manifest.assetToken, abi: tokenAbi, functionName: "balanceOf", args: [manifest.jar],
  });
  if (jarBalanceBefore === 0n) {
    await writeStep(manifest.assetToken, tokenAbi, "transfer", [manifest.jar, jarSeed], "seed-token-jar", "Seed TokenJar with JRA");
  } else if (jarBalanceBefore !== jarSeed) {
    throw new Error(`Jar already holds ${formatUnits(jarBalanceBefore, 18)} JRA; refusing to add another seed.`);
  }

  const [pair, amountOut, jarBalance] = await Promise.all([
    publicClient.readContract({ address: manifest.factory, abi: factoryAbi, functionName: "getPair", args: [manifest.payoutToken, manifest.assetToken] }),
    publicClient.readContract({ address: manifest.router, abi: routerAbi, functionName: "getAmountsOut", args: [jarSeed, [manifest.assetToken, manifest.payoutToken]] }).then((amounts) => amounts.at(-1)),
    publicClient.readContract({ address: manifest.assetToken, abi: tokenAbi, functionName: "balanceOf", args: [manifest.jar] }),
  ]);
  if (pair === zeroAddress) throw new Error("V2 factory did not register the demo pair.");
  if (jarBalance !== jarSeed) throw new Error("TokenJar inventory does not match the seed amount.");
  const threshold = BigInt(manifest.thresholdBaseUnits);
  if (amountOut <= threshold) throw new Error("The V2 route quote does not clear the configured threshold.");

  Object.assign(manifest, {
    pair,
    liquidity: { payoutToken: "100000", assetToken: "10000" },
    jarSeed: "1000",
    routeQuote: formatUnits(amountOut, 6),
    seededAt: new Date().toISOString(),
  });
  await saveManifest(manifest);
  console.log(`V2 pair: ${pair}`);
  console.log(`Jar balance: ${formatUnits(jarBalance, 18)} JRA`);
  console.log(`Router quote: ${formatUnits(amountOut, 6)} JUSD; threshold: ${manifest.threshold} JUSD`);
  console.log(`Updated local deployment manifest: ${manifestPath}`);
}

main().catch((error) => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
