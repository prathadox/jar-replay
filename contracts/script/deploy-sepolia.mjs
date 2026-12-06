import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createPublicClient, createWalletClient, http, parseAbi, parseUnits } from "viem";
import { sepolia } from "viem/chains";
import { accountFromDemoKey, checkDemoGasBudget, manifestPath, readManifest, saveManifest, sendAndRecord, treasuryAddressFromDemoKey } from "./demo-state.mjs";

const router = "0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3";
const routerAbi = parseAbi(["function factory() view returns (address)"]);

async function artifact(source, contract) {
  const file = resolve(import.meta.dirname, `../out/${source}.sol/${contract}.json`);
  return JSON.parse(await readFile(file, "utf8"));
}

async function main() {
  const account = await accountFromDemoKey();
  const treasury = await treasuryAddressFromDemoKey();
  if (treasury.toLowerCase() === account.address.toLowerCase()) throw new Error("Demo treasury must be a separate EOA from the release payer.");
  const rpc = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpc, { retryCount: 0 }) });
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(rpc, { retryCount: 0 }) });
  const chainId = await publicClient.getChainId();
  if (chainId !== sepolia.id) throw new Error(`Configured RPC returned chain ${chainId}, expected Sepolia (${sepolia.id}).`);
  const routerCode = await publicClient.getCode({ address: router });
  if (!routerCode || routerCode === "0x") throw new Error(`No contract code at the configured Sepolia V2 Router02 ${router}.`);
  const factory = await publicClient.readContract({ address: router, abi: routerAbi, functionName: "factory" });
  const factoryCode = await publicClient.getCode({ address: factory });
  if (!factoryCode || factoryCode === "0x") throw new Error(`Router factory ${factory} has no code.`);

  let manifest = await readManifest();
  if (manifest) {
    if (manifest.network !== "sepolia" || manifest.chainId !== sepolia.id) {
      throw new Error(`Existing manifest at ${manifestPath} is not a Sepolia demo manifest.`);
    }
    if (manifest.owner.toLowerCase() !== account.address.toLowerCase()) {
      throw new Error("Existing deployment belongs to a different demo key; choose another isolated manifest path.");
    }
    if (manifest.treasury.toLowerCase() !== treasury.toLowerCase()) {
      throw new Error("Existing deployment uses a different treasury; choose another isolated manifest path.");
    }
    if (manifest.deploymentStatus === "complete") throw new Error(`Deployment is already complete in ${manifestPath}.`);
  } else {
    manifest = {
      network: "sepolia", chainId: sepolia.id, owner: account.address, treasury,
      router, factory, threshold: "1000", thresholdBaseUnits: parseUnits("1000", 6).toString(), feeBps: "0",
      deploymentStatus: "in_progress", contracts: {}, steps: {}, transactions: [],
      startedAt: new Date().toISOString(),
    };
    await saveManifest(manifest);
  }
  await checkDemoGasBudget(publicClient, account.address, manifest);
  manifest.router = router;
  manifest.factory = factory;
  manifest.contracts ??= {};
  manifest.steps ??= {};
  await saveManifest(manifest);

  async function deploy(key, source, contract, args, label) {
    const existing = manifest.contracts[key];
    if (existing) {
      const code = await publicClient.getCode({ address: existing.address });
      if (code && code !== "0x") return existing;
      throw new Error(`${label} is recorded at ${existing.address}, but no bytecode is present. Inspect the pending transaction before continuing.`);
    }
    const compiled = await artifact(source, contract);
    const receipt = await sendAndRecord({
      publicClient, wallet, manifest, step: `deploy-${key}`, label: `Deploy ${label}`,
      retryFailed: process.argv.includes("--retry-failed"),
      submit: (client) => client.deployContract({ abi: compiled.abi, bytecode: compiled.bytecode.object, args }),
    });
    if (!receipt.contractAddress) throw new Error(`${label} receipt has no contract address.`);
    manifest.contracts[key] = { address: receipt.contractAddress, tx: receipt.transactionHash };
    await saveManifest(manifest);
    console.log(`${label}: ${receipt.contractAddress}`);
    return manifest.contracts[key];
  }

  const resource = await deploy("payoutToken", "DemoERC20", "DemoERC20", ["Jar Replay Demo USD", "JUSD", 6, account.address], "JUSD payout token");
  const asset = await deploy("assetToken", "DemoERC20", "DemoERC20", ["Jar Replay Demo Asset", "JRA", 18, account.address], "JRA route asset");
  const feeController = await deploy("feeController", "DemoFeeController", "DemoFeeController", [account.address], "FeeController");
  const jar = await deploy("jar", "DemoTokenJar", "DemoTokenJar", [account.address], "TokenJar");
  const releaser = await deploy("releaser", "DemoExchangeReleaser", "DemoExchangeReleaser", [
    resource.address, parseUnits("1000", 6), 12, jar.address, treasury, feeController.address, account.address,
  ], "ExchangeReleaser");

  const jarAbi = (await artifact("DemoTokenJar", "DemoTokenJar")).abi;
  const linkedReleaser = await publicClient.readContract({ address: jar.address, abi: jarAbi, functionName: "releaser" });
  if (linkedReleaser.toLowerCase() !== releaser.address.toLowerCase()) {
    await sendAndRecord({
      publicClient, wallet, manifest, step: "link-releaser", label: "Link TokenJar to ExchangeReleaser",
      retryFailed: process.argv.includes("--retry-failed"),
      submit: (client) => client.writeContract({ address: jar.address, abi: jarAbi, functionName: "setReleaser", args: [releaser.address] }),
    });
  }
  const verifiedLink = await publicClient.readContract({ address: jar.address, abi: jarAbi, functionName: "releaser" });
  if (verifiedLink.toLowerCase() !== releaser.address.toLowerCase()) throw new Error("Onchain jar/releaser link did not match the manifest.");

  Object.assign(manifest, {
    payoutToken: resource.address,
    assetToken: asset.address,
    feeController: feeController.address,
    jar: jar.address,
    releaser: releaser.address,
    deploymentStatus: "complete",
    deployedAt: new Date().toISOString(),
  });
  await saveManifest(manifest);
  console.log(`Wrote local deployment manifest: ${manifestPath}`);
  console.log(`Deployer/owner: ${account.address}`);
  console.log(`Separate treasury EOA: ${treasury}`);
  console.log(`V2 Router02: ${router}; factory: ${factory}`);
}

main().catch((error) => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
