import { createPublicClient, createWalletClient, decodeEventLog, http, parseAbi } from "viem";
import { sepolia } from "viem/chains";
import { accountFromDemoKey, checkDemoGasBudget, manifestPath, readManifest, saveManifest, sendAndRecord } from "./demo-state.mjs";

const tokenAbi = parseAbi([
  "function approve(address spender,uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
  "event Transfer(address indexed from,address indexed to,uint256 value)",
]);
const releaserAbi = parseAbi([
  "function nonce() view returns (uint256)",
  "function releaseCost() view returns (uint256 total,uint256 fee)",
  "function release(uint256 nonce,address[] assets,address recipient,uint256 maxFee)",
  "event Released(uint256 indexed nonce,address indexed recipient,address indexed resource,address resourceRecipient,uint256 threshold,uint256 fee,address feeRecipient,address[] assets)",
]);
const retryFailed = process.argv.includes("--retry-failed");

function decodeRelease(receipt, manifest) {
  const releases = receipt.logs.flatMap((log) => {
    if (log.address.toLowerCase() !== manifest.releaser.toLowerCase()) return [];
    try {
      return [{
        args: decodeEventLog({ abi: releaserAbi, eventName: "Released", topics: log.topics, data: log.data }).args,
        logIndex: log.logIndex,
      }];
    } catch { return []; }
  });
  const payments = receipt.logs.flatMap((log) => {
    if (log.address.toLowerCase() !== manifest.payoutToken.toLowerCase()) return [];
    try {
      return [{
        args: decodeEventLog({ abi: tokenAbi, eventName: "Transfer", topics: log.topics, data: log.data }).args,
        logIndex: log.logIndex,
      }];
    } catch { return []; }
  });
  if (releases.length !== 1) throw new Error("Receipt must contain exactly one release event from this Releaser.");
  const release = releases[0];
  const args = release.args;
  const transfers = payments.filter(({ args: transfer, logIndex }) =>
    logIndex < release.logIndex
    && transfer.from.toLowerCase() === manifest.owner.toLowerCase()
    && transfer.to.toLowerCase() === manifest.treasury.toLowerCase()
    && transfer.value === args.threshold);
  const mandateMatches = args.recipient.toLowerCase() === manifest.owner.toLowerCase()
    && args.resource.toLowerCase() === manifest.payoutToken.toLowerCase()
    && args.resourceRecipient.toLowerCase() === manifest.treasury.toLowerCase()
    && args.threshold === BigInt(manifest.thresholdBaseUnits)
    && args.fee === 0n
    && args.assets.length === 1
    && args.assets[0].toLowerCase() === manifest.assetToken.toLowerCase();
  if (!mandateMatches || transfers.length !== 1) {
    throw new Error(`Receipt ${receipt.transactionHash} did not prove the expected release and separate treasury payment.`);
  }
  return { args, assetCount: args.assets.length, payment: transfers[0].args };
}

async function recordSuccessfulRelease({ publicClient, manifest, receipt }) {
  const observed = decodeRelease(receipt, manifest);
  const treasuryAfter = await publicClient.readContract({
    address: manifest.payoutToken,
    abi: tokenAbi,
    functionName: "balanceOf",
    args: [manifest.treasury],
  });
  const treasuryBefore = BigInt(manifest.release.treasuryBalanceBefore);
  const treasuryDelta = treasuryAfter - treasuryBefore;
  if (treasuryDelta !== BigInt(manifest.thresholdBaseUnits)) {
    throw new Error(`Treasury JUSD increased by ${treasuryDelta}, expected ${manifest.thresholdBaseUnits}.`);
  }
  Object.assign(manifest.release, {
    status: "verified",
    hash: receipt.transactionHash,
    blockNumber: receipt.blockNumber.toString(),
    treasuryBalanceAfter: treasuryAfter.toString(),
    treasuryDelta: treasuryDelta.toString(),
    payoutBaseUnits: observed.payment.value.toString(),
    assetCount: observed.assetCount,
    verified: true,
    explorer: `https://eth-sepolia.blockscout.com/tx/${receipt.transactionHash}`,
  });
  await saveManifest(manifest);
  console.log(`Verified release: ${receipt.transactionHash}`);
  console.log(`Separate treasury balance increased by ${treasuryDelta.toString()} JUSD base units at block ${receipt.blockNumber}.`);
  console.log(manifest.release.explorer);
}

async function main() {
  const manifest = await readManifest();
  if (!manifest?.seededAt) throw new Error(`Seed the fixture first; expected the seeded manifest at ${manifestPath}.`);
  if (manifest.release?.status === "verified") throw new Error("A verified release is already recorded; refusing a second release.");
  const account = await accountFromDemoKey();
  if (account.address.toLowerCase() !== manifest.owner.toLowerCase()) throw new Error("Deployer key does not match the deployment owner.");
  if (manifest.owner.toLowerCase() === manifest.treasury.toLowerCase()) throw new Error("Release payer and treasury must be separate EOAs.");
  const rpc = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpc, { retryCount: 0 }) });
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(rpc, { retryCount: 0 }) });
  if (await publicClient.getChainId() !== sepolia.id) throw new Error("Configured RPC is not Sepolia.");
  await checkDemoGasBudget(publicClient, account.address, "release");

  if (manifest.release?.status === "confirmed" && manifest.release.hash) {
    const receipt = await publicClient.getTransactionReceipt({ hash: manifest.release.hash });
    await recordSuccessfulRelease({ publicClient, manifest, receipt });
    return;
  }

  const [nonce, [totalCost, feeCost]] = await Promise.all([
    publicClient.readContract({ address: manifest.releaser, abi: releaserAbi, functionName: "nonce" }),
    publicClient.readContract({ address: manifest.releaser, abi: releaserAbi, functionName: "releaseCost" }),
  ]);
  const approvalHash = await sendAndRecord({
    publicClient, wallet, manifest, step: "approve-release-resource", label: "Approve JUSD to ExchangeReleaser", retryFailed,
    submit: (client) => client.writeContract({
      address: manifest.payoutToken, abi: tokenAbi, functionName: "approve", args: [manifest.releaser, totalCost],
    }),
  }).then((receipt) => receipt.transactionHash);

  if (manifest.steps?.["release-call"]?.status === "pending"
    || manifest.steps?.["release-call"]?.status === "confirmed") {
    const receipt = await sendAndRecord({
      publicClient, wallet, manifest, step: "release-call", label: "Release JRA from TokenJar", retryFailed,
      submit: (client) => client.writeContract({
        address: manifest.releaser, abi: releaserAbi, functionName: "release",
        args: [BigInt(manifest.release.expectedNonce), [manifest.assetToken], account.address, feeCost],
      }),
    });
    manifest.release.status = "confirmed";
    manifest.release.hash = receipt.transactionHash;
    await saveManifest(manifest);
    await recordSuccessfulRelease({ publicClient, manifest, receipt });
    return;
  }
  const releaseStep = manifest.steps?.["release-call"];
  const retryingRevert = releaseStep?.status === "reverted" && retryFailed;
  if (manifest.release?.status === "uncertain" && !retryingRevert) {
    throw new Error("Release state is uncertain; inspect the Releaser nonce and treasury token balance before any retry.");
  }

  if (!manifest.release) {
    const [treasuryBalanceBefore, pendingCount] = await Promise.all([
      publicClient.readContract({ address: manifest.payoutToken, abi: tokenAbi, functionName: "balanceOf", args: [manifest.treasury] }),
      publicClient.getTransactionCount({ address: account.address, blockTag: "pending" }),
    ]);
    manifest.release = {
      status: "prepared",
      expectedNonce: nonce.toString(),
      thresholdBaseUnits: manifest.thresholdBaseUnits,
      treasury: manifest.treasury,
      treasuryBalanceBefore: treasuryBalanceBefore.toString(),
      payerNonceBefore: pendingCount,
      approvalHash,
      preparedAt: new Date().toISOString(),
    };
    await saveManifest(manifest);
  } else {
    const nonceNow = await publicClient.readContract({ address: manifest.releaser, abi: releaserAbi, functionName: "nonce" });
    const treasuryNow = await publicClient.readContract({ address: manifest.payoutToken, abi: tokenAbi, functionName: "balanceOf", args: [manifest.treasury] });
    const pendingCount = await publicClient.getTransactionCount({ address: account.address, blockTag: "pending" });
    const expectedPending = Number(manifest.release.payerNonceBefore);
    const failedReleaseCanRetry = releaseStep?.status === "reverted" && retryFailed;
    const chainStateStillAtPreparedRelease = nonceNow === BigInt(manifest.release.expectedNonce)
      && treasuryNow === BigInt(manifest.release.treasuryBalanceBefore);
    if (releaseStep?.status === "reverted" && !retryFailed && chainStateStillAtPreparedRelease) {
      throw new Error("The previous release transaction reverted without changing the Releaser or treasury. Inspect it, then rerun with --retry-failed.");
    }
    if (nonceNow !== BigInt(manifest.release.expectedNonce)
      || treasuryNow !== BigInt(manifest.release.treasuryBalanceBefore)
      || (pendingCount > expectedPending && !failedReleaseCanRetry)) {
      manifest.release.status = "uncertain";
      await saveManifest(manifest);
      throw new Error("Release submission may have reached the chain without its hash being persisted. No second release was sent; inspect the Releaser nonce and treasury transfers.");
    }
    if (failedReleaseCanRetry) {
      manifest.release.payerNonceBefore = pendingCount;
      manifest.release.status = "prepared";
      await saveManifest(manifest);
    }
  }

  const receipt = await sendAndRecord({
    publicClient, wallet, manifest, step: "release-call", label: "Release JRA from TokenJar", retryFailed,
    submit: (client) => client.writeContract({
      address: manifest.releaser, abi: releaserAbi, functionName: "release",
      args: [BigInt(manifest.release.expectedNonce), [manifest.assetToken], account.address, feeCost],
    }),
  });
  manifest.release.status = "confirmed";
  manifest.release.hash = receipt.transactionHash;
  await saveManifest(manifest);
  await recordSuccessfulRelease({ publicClient, manifest, receipt });
}

main().catch((error) => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
