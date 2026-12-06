import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import {
  concat, createPublicClient, createWalletClient, encodeAbiParameters, encodeFunctionData, erc20Abi,
  formatEther, formatUnits, getCreate2Address, http, keccak256, parseAbi,
  parseEther, stringToHex, toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { normalize, packetToBytes } from "viem/ens";
import { sepolia } from "viem/chains";

const registrar = "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3";
const paymentToken = "0x240b0316df57887dbbe58b586508b19e633a14aa";
const factory = "0xda70306c98e97ece36f997a21368e53298572991";
const resolverImplementation = "0x115eb53f0c60696633855f90b138178fb40b2b2c";
const keyFile = ".purchases/sepolia-deployer.key";
const stateFile = ".purchases/ens-roster-registration.json";
const receiptFile = ".purchases/ens-roster-published.json";
const zeroAddress = "0x0000000000000000000000000000000000000000";
const zeroBytes32 = `0x${"0".repeat(64)}`;
const annual = 31_536_000n;
const args = new Set(process.argv.slice(2));
const start = args.has("--start");
const finish = args.has("--register");
const confirmed = args.has("--confirm-testnet-write");
const isDryRun = !start && !finish;
const accountIdPattern = /^0\.0\.\d{1,18}$/;
const analystOrigin = process.env.ANALYST_PUBLIC_ORIGIN || "";

if (Number(start) + Number(finish) > 1) throw new Error("Choose one operation: --start or --register.");
if (!isDryRun && !confirmed) throw new Error("ENSv2 Sepolia writes need --confirm-testnet-write.");

const name = normalize(process.env.ENS_ROSTER_NAME || "jar-replay-agent.eth");
if (!name.endsWith(".eth") || name.split(".").length !== 2) {
  throw new Error("Use one .eth name for both the provider roster and analyst records.");
}
const label = name.slice(0, -4);
const originIsValid = (() => {
  try {
    const url = new URL(analystOrigin);
    return url.protocol === "https:" && url.origin === analystOrigin && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
})();

let signerAddress = "";
try { signerAddress = privateKeyToAccount(process.env.ANALYST_SIGNING_KEY).address; } catch {}
const payee = process.env.ANALYST_HEDERA_PAYEE || "";
const records = [
  ["jar-replay.providers", name],
  ["agent-endpoint[jar-replay]", analystOrigin],
  ["jar-replay.signer", signerAddress],
  ["jar-replay.hederaPayee", payee],
];
const recordsReady = originIsValid && Boolean(signerAddress) && accountIdPattern.test(payee);

const client = createPublicClient({
  chain: sepolia,
  transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com", { timeout: 8000, retryCount: 0 }),
});
const registrarAbi = parseAbi([
  "function isAvailable(string label) view returns (bool)",
  "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
  "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)",
  "function commit(bytes32 commitment)",
  "function commitmentAt(bytes32 commitment) view returns (uint64 commitTime)",
  "function MIN_COMMITMENT_AGE() view returns (uint64)",
  "function MAX_COMMITMENT_AGE() view returns (uint64)",
  "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256 tokenId)",
]);
const factoryAbi = parseAbi([
  "function proxyLogic() view returns (address)",
  "function deployProxy(address implementation, uint256 salt, bytes data) returns (address proxy)",
  "function verifyContract(address proxy) view returns (address implementation)",
  "event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)",
]);
const resolverInitAbi = parseAbi(["function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)"]);
const resolverWriteAbi = parseAbi(["function setText(bytes name, string key, string value)"]);
const mintAbi = parseAbi(["function mint(address to, uint256 amount)"]);

async function saveState(value) {
  await mkdir(".purchases", { recursive: true, mode: 0o700 });
  await chmod(".purchases", 0o700);
  await writeFile(stateFile, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await chmod(stateFile, 0o600);
}

function resolverSalt(owner, version) {
  return BigInt(keccak256(encodeAbiParameters(
    [{ type: "bytes32" }, { type: "address" }, { type: "uint256" }],
    [keccak256(stringToHex("OwnedResolver")), owner, version],
  )));
}

async function resolverAddress(owner, salt) {
  const proxyLogic = await client.readContract({ address: factory, abi: factoryAbi, functionName: "proxyLogic" });
  const outerSalt = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [owner, salt]));
  const initCode = concat([
    "0x3d604d80600a3d3981f3363d3d373d3d3d363d73", proxyLogic,
    "0x5af43d82803e903d91602b57fd5bf3", outerSalt,
  ]);
  return getCreate2Address({ from: factory, salt: outerSalt, bytecodeHash: keccak256(initCode) });
}

async function currentPrice() {
  const [base, premium] = await client.readContract({
    address: registrar, abi: registrarAbi, functionName: "getRegisterPrice", args: [label, annual, paymentToken],
  });
  return base + premium;
}

async function readOwnerKey() {
  const value = (await readFile(keyFile, "utf8")).trim();
  if (!/^0x[\da-f]{64}$/i.test(value)) throw new Error("The dedicated Sepolia owner key file is not in the expected format.");
  return privateKeyToAccount(value);
}

function requireReady(account) {
  if (!account) throw new Error(`Set ${keyFile} before a write operation.`);
  if (!recordsReady) throw new Error("Set ANALYST_PUBLIC_ORIGIN, ANALYST_SIGNING_KEY, and a numeric ANALYST_HEDERA_PAYEE before ENS publication.");
}

const available = await client.readContract({ address: registrar, abi: registrarAbi, functionName: "isAvailable", args: [label] });
const tokenDecimals = await client.readContract({ address: paymentToken, abi: erc20Abi, functionName: "decimals" });
const price = available ? await currentPrice() : 0n;
let ownerAccount = null;
let balance = 0n;
let wallet = null;
try {
  ownerAccount = await readOwnerKey();
  balance = await client.getBalance({ address: ownerAccount.address });
  wallet = createWalletClient({
    account: ownerAccount,
    chain: sepolia,
    transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com", { timeout: 8000, retryCount: 0 }),
  });
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

if (isDryRun) {
  console.log(`ENSv2 plan for ${name}:`);
  console.log(`registrar availability: ${available ? "available" : "unavailable"}`);
  console.log(`1-year fee: ${formatUnits(price, tokenDecimals)} MockUSDC; mock token mint is permissionless on Sepolia`);
  console.log(`owner account: ${ownerAccount?.address || "missing local dedicated deployer key"}`);
  console.log(`owner Sepolia balance: ${formatEther(balance)} ETH`);
  console.log(`analyst records ready: ${recordsReady ? "yes" : "no; numeric Hedera payee account ID is required"}`);
  if (recordsReady) {
    for (const [key, value] of records) console.log(`record ${key}: ${value}`);
  } else {
    console.log(`analyst origin valid: ${originIsValid ? "yes" : "no"}`);
    console.log(`analyst signer configured: ${signerAddress ? "yes" : "no"}`);
    console.log(`numeric payee ID configured: ${accountIdPattern.test(payee) ? "yes" : "no"}`);
  }
  console.log("Write path after funding: mint MockUSDC if needed, approve the registrar, deploy owner resolver, commit; wait at least 60 seconds; register and verify records.");
  console.log("Read-only preflight only; no Sepolia transaction was sent.");
  process.exit(available && recordsReady && balance > parseEther("0.005") ? 0 : 1);
}

requireReady(ownerAccount);
if (balance < parseEther("0.005")) throw new Error("The ENS owner needs at least 0.005 Sepolia ETH before publication writes.");
if (start && !available) throw new Error("The .eth name is not available; choose another name and rerun the dry-run.");

if (start) {
  let state;
  try { state = JSON.parse(await readFile(stateFile, "utf8")); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    state = null;
  }
  if (state && (state.name !== name || state.owner.toLowerCase() !== ownerAccount.address.toLowerCase())) {
    throw new Error("A different ENS registration is already in progress in the local ledger.");
  }
  if (!state) {
    const secret = toHex(randomBytes(32));
    const version = BigInt(`0x${randomBytes(8).toString("hex")}`);
    const salt = resolverSalt(ownerAccount.address, version);
    const resolver = await resolverAddress(ownerAccount.address, salt);
    const dnsName = toHex(packetToBytes(name));
    const calls = records.map(([key, value]) => encodeFunctionData({
      abi: resolverWriteAbi, functionName: "setText", args: [dnsName, key, value],
    }));
    const initData = encodeFunctionData({
      abi: resolverInitAbi,
      functionName: "initialize",
      args: [[{ account: ownerAccount.address, roleBitmap: 1n << 4n }], calls],
    });
    const commitment = await client.readContract({
      address: registrar, abi: registrarAbi, functionName: "makeCommitment",
      args: [label, ownerAccount.address, secret, zeroAddress, resolver, annual, zeroBytes32],
    });
    state = { name, owner: ownerAccount.address, secret, version: version.toString(), salt: salt.toString(),
      resolver, initData, commitment, phases: {} };
    await saveState(state);
  }

  const total = await currentPrice();
  const tokenBalance = await client.readContract({ address: paymentToken, abi: erc20Abi, functionName: "balanceOf", args: [ownerAccount.address] });
  if (tokenBalance < total) {
    const mintHash = await wallet.sendTransaction({
      to: paymentToken, data: encodeFunctionData({
        abi: mintAbi, functionName: "mint", args: [ownerAccount.address, total - tokenBalance],
      }),
    });
    await client.waitForTransactionReceipt({ hash: mintHash });
    state.phases.mockUsdcMint = mintHash;
    await saveState(state);
  }

  const allowance = await client.readContract({ address: paymentToken, abi: erc20Abi, functionName: "allowance", args: [ownerAccount.address, registrar] });
  if (allowance < total) {
    const approvalHash = await wallet.writeContract({
      address: paymentToken, abi: erc20Abi,
      functionName: "approve", args: [registrar, total],
    });
    await client.waitForTransactionReceipt({ hash: approvalHash });
    state.phases.approval = approvalHash;
    await saveState(state);
  }

  const code = await client.getCode({ address: state.resolver });
  if (!code || code === "0x") {
    const deployHash = await wallet.writeContract({
      address: factory, abi: factoryAbi,
      functionName: "deployProxy", args: [resolverImplementation, BigInt(state.salt), state.initData],
    });
    const receipt = await client.waitForTransactionReceipt({ hash: deployHash });
    state.phases.resolverProxy = deployHash;
    await saveState(state);
    const deployedImplementation = await client.readContract({
      address: factory, abi: factoryAbi, functionName: "verifyContract", args: [state.resolver],
    });
    if (deployedImplementation.toLowerCase() !== resolverImplementation.toLowerCase()) {
      throw new Error(`Resolver deployment at ${receipt.transactionHash} failed factory verification.`);
    }
  }

  const committedAt = await client.readContract({ address: registrar, abi: registrarAbi, functionName: "commitmentAt", args: [state.commitment] });
  if (committedAt === 0n) {
    const commitHash = await wallet.writeContract({
      address: registrar, abi: registrarAbi,
      functionName: "commit", args: [state.commitment],
    });
    await client.waitForTransactionReceipt({ hash: commitHash });
    state.phases.commit = commitHash;
    await saveState(state);
  }
  console.log(`ENS commit confirmed for ${name}. Resolver: ${state.resolver}. Wait for the registrar's minimum commitment age before --register.`);
  console.log("Registration secret is stored only in the ignored local state file; it was not printed.");
  process.exit(0);
}

let state;
try { state = JSON.parse(await readFile(stateFile, "utf8")); }
catch { throw new Error("No local commit state found. Run --start after checking funding."); }
if (state.name !== name || state.owner.toLowerCase() !== ownerAccount.address.toLowerCase()) {
  throw new Error("The saved registration belongs to a different name or owner.");
}
const commitmentAt = await client.readContract({ address: registrar, abi: registrarAbi, functionName: "commitmentAt", args: [state.commitment] });
const minAge = await client.readContract({ address: registrar, abi: registrarAbi, functionName: "MIN_COMMITMENT_AGE" });
const maxAge = await client.readContract({ address: registrar, abi: registrarAbi, functionName: "MAX_COMMITMENT_AGE" });
const latestBlock = await client.getBlock({ blockTag: "latest" });
const age = latestBlock.timestamp - commitmentAt;
if (commitmentAt === 0n || age < minAge || age > maxAge) throw new Error("The commitment is not in the registrar's valid reveal window yet.");
if (!available) throw new Error("The .eth name is no longer available; inspect the chain before continuing.");
const total = await currentPrice();
const allowance = await client.readContract({ address: paymentToken, abi: erc20Abi, functionName: "allowance", args: [ownerAccount.address, registrar] });
if (allowance < total) throw new Error("The registrar allowance is below the current price; rerun the start phase after reviewing the price.");

const registerHash = await wallet.writeContract({
  address: registrar, abi: registrarAbi,
  functionName: "register",
  args: [label, ownerAccount.address, state.secret, zeroAddress, state.resolver, annual, paymentToken, zeroBytes32],
});
await client.waitForTransactionReceipt({ hash: registerHash });
for (const [key, value] of records) {
  let actual = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    try { actual = await client.getEnsText({ name, key }); } catch {}
    if (actual === value) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (actual !== value) throw new Error(`ENS text verification failed for ${key}; inspect the registration and resolver before retrying.`);
}
await writeFile(receiptFile, `${JSON.stringify({ name, owner: ownerAccount.address, resolver: state.resolver, registerHash, records: records.map(([key]) => key) }, null, 2)}\n`, { mode: 0o600 });
await chmod(receiptFile, 0o600);
await unlink(stateFile);
console.log(`ENSv2 ${name} is registered and all four text records resolve through Sepolia.`);
console.log(`Registration transaction: ${registerHash}`);
