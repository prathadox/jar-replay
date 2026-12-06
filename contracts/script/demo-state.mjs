import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { formatEther, isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const root = resolve(import.meta.dirname, "../..");
const defaultManifest = resolve(root, ".purchases/sepolia-contract-demo.json");
const defaultKey = resolve(root, ".purchases/sepolia-deployer.key");
const defaultTreasuryKey = resolve(root, ".purchases/sepolia-treasury.key");
// A live Sepolia deployment used 17.14M gas. Budget each phase independently
// so confirmed transactions do not consume the next phase's estimate.
const phaseGasBudget = { deploy: 22_000_000n, seed: 20_000_000n, release: 2_000_000n };

export const manifestPath = resolve(process.env.JAR_REPLAY_DEMO_MANIFEST || defaultManifest);
export const keyPath = resolve(process.env.JAR_REPLAY_DEMO_KEY || defaultKey);
const treasuryKeyPath = resolve(process.env.JAR_REPLAY_DEMO_TREASURY_KEY || defaultTreasuryKey);

export async function accountFromDemoKey() {
  const key = (await readFile(keyPath, "utf8")).trim();
  if (!/^0x[0-9a-f]{64}$/i.test(key)) throw new Error("The dedicated demo key file is invalid.");
  return privateKeyToAccount(key);
}

export async function treasuryAddressFromDemoKey() {
  const configured = process.env.SEPOLIA_DEMO_TREASURY;
  if (configured) {
    if (!isAddress(configured)) throw new Error("SEPOLIA_DEMO_TREASURY must be a valid EVM address.");
    return configured;
  }
  const key = (await readFile(treasuryKeyPath, "utf8")).trim();
  if (!/^0x[0-9a-f]{64}$/i.test(key)) throw new Error("The dedicated demo treasury key file is invalid.");
  return privateKeyToAccount(key).address;
}

export async function readManifest() {
  try { return JSON.parse(await readFile(manifestPath, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function saveManifest(manifest) {
  await mkdir(dirname(manifestPath), { recursive: true });
  const temp = `${manifestPath}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  await rename(temp, manifestPath);
}

export async function sendAndRecord({ publicClient, wallet, manifest, step, label, submit, retryFailed = false }) {
  manifest.steps ??= {};
  let record = manifest.steps[step];
  if (record?.status === "confirmed") {
    return publicClient.getTransactionReceipt({ hash: record.hash });
  }
  if (record?.status === "reverted") {
    if (!retryFailed) throw new Error(`${label} previously reverted (${record.hash}); inspect it, then retry with --retry-failed.`);
    delete manifest.steps[step];
    record = null;
    await saveManifest(manifest);
  }
  if (!record) {
    const hash = await submit(wallet);
    manifest.steps[step] = { label, status: "pending", hash };
    await saveManifest(manifest);
    record = manifest.steps[step];
  }

  const receipt = await publicClient.waitForTransactionReceipt({ hash: record.hash });
  if (receipt.status !== "success") {
    record.status = "reverted";
    record.blockNumber = receipt.blockNumber.toString();
    record.gasUsed = receipt.gasUsed.toString();
    await saveManifest(manifest);
    throw new Error(`${label} reverted (${record.hash}); inspect it, then retry with --retry-failed.`);
  }
  Object.assign(record, {
    status: "confirmed",
    blockNumber: receipt.blockNumber.toString(),
    gasUsed: receipt.gasUsed.toString(),
    effectiveGasPrice: receipt.effectiveGasPrice?.toString() ?? null,
  });
  manifest.transactions ??= [];
  const transaction = { step, label, hash: record.hash, blockNumber: record.blockNumber, gasUsed: record.gasUsed };
  const index = manifest.transactions.findIndex((entry) => entry.step === step);
  if (index < 0) manifest.transactions.push(transaction);
  else manifest.transactions[index] = transaction;
  await saveManifest(manifest);
  console.log(`${label}: ${record.hash}`);
  return receipt;
}

export async function checkDemoGasBudget(publicClient, sender, phase) {
  const gas = phaseGasBudget[phase];
  if (!gas) throw new Error(`Unknown deployment phase: ${phase}.`);
  const [balance, observedGasPrice] = await Promise.all([
    publicClient.getBalance({ address: sender }),
    publicClient.getGasPrice(),
  ]);
  const bufferedGasPrice = (observedGasPrice * 120n + 99n) / 100n;
  const required = gas * bufferedGasPrice;
  if (balance < required) {
    throw new Error(`The ${phase} phase is budgeted at ${formatEther(required)} Sepolia ETH (${gas} gas at a 20% buffer over ${observedGasPrice} wei/gas); current balance is ${formatEther(balance)}.`);
  }
  console.log(`Gas budget for ${phase}: ${gas} gas at ${observedGasPrice} wei/gas + 20%; balance ${formatEther(balance)} Sepolia ETH.`);
}
