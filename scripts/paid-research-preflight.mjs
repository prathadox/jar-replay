import { createPublicClient, http } from "viem";
import { normalize } from "viem/ens";
import { sepolia } from "viem/chains";
import { PrivateKey } from "@x402/hedera";
import { hederaAccount } from "../src/hedera-settlement.mjs";

const required = [
  "ENS_ROSTER_NAME", "ANALYST_ORIGINS", "HEDERA_ACCOUNT_ID", "HEDERA_PRIVATE_KEY",
  "ANALYST_SIGNER_ADDRESS", "ANALYST_HEDERA_PAYEE",
];
const hexAddress = /^0x[\da-f]{40}$/i;
const checks = [];

function record(label, ok, detail = "") {
  checks.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
}

function httpsOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

const missing = required.filter((key) => !process.env[key]);
record("required environment variables", missing.length === 0,
  missing.length ? `missing ${missing.join(", ")}` : "all configured; values withheld");

const origins = (process.env.ANALYST_ORIGINS || "").split(",").map((value) => value.trim()).filter(Boolean);
const uniqueOrigins = new Set(origins);
const originsValid = origins.length > 0 && uniqueOrigins.size === origins.length && origins.every(httpsOrigin);
record("buyer HTTPS origin allowlist", originsValid,
  originsValid ? `${origins.length} origin(s); values withheld` : "must be unique HTTPS origins");

const analystSignerAddress = (process.env.ANALYST_SIGNER_ADDRESS || "").toLowerCase();
record("analyst signer address format", hexAddress.test(analystSignerAddress), "public address only");
record("buyer Hedera private key format", (() => {
  try { PrivateKey.fromString(process.env.HEDERA_PRIVATE_KEY || ""); return true; } catch { return false; }
})(), "value withheld");
record("buyer Hedera account ID format", hederaAccount.test(process.env.HEDERA_ACCOUNT_ID || ""), "value withheld");
record("analyst Hedera payee ID format", hederaAccount.test(process.env.ANALYST_HEDERA_PAYEE || ""), "value withheld");

let normalizedRoster = "";
try {
  normalizedRoster = normalize(process.env.ENS_ROSTER_NAME || "");
} catch {}
record("Sepolia ENS roster name", Boolean(normalizedRoster), normalizedRoster ? "valid name; value withheld" : "set a valid ENS name");

const provider = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
if (normalizedRoster && originsValid) {
  const client = createPublicClient({ chain: sepolia, transport: http(provider, { timeout: 7000, retryCount: 0 }) });
  try {
    const csv = await client.getEnsText({ name: normalizedRoster, key: "jar-replay.providers" });
    const names = [...new Set((csv || "").split(",").map((name) => name.trim()).filter(Boolean).map((name) => normalize(name)))].slice(0, 3);
    record("ENS provider roster record", Boolean(csv) && csv.length <= 600 && names.length > 0,
      `${names.length} provider name(s) found; names withheld`);
    let validProviders = 0;
    for (const name of names) {
      try {
        const [endpoint, signer, payee] = await Promise.all([
          client.getEnsText({ name, key: "agent-endpoint[jar-replay]" }),
          client.getEnsText({ name, key: "jar-replay.signer" }),
          client.getEnsText({ name, key: "jar-replay.hederaPayee" }),
        ]);
        const url = new URL(endpoint);
        if (url.protocol === "https:" && url.origin === endpoint && uniqueOrigins.has(url.origin) &&
            hexAddress.test(signer || "") && signer.toLowerCase() === analystSignerAddress &&
            hederaAccount.test(payee || "") && payee === process.env.ANALYST_HEDERA_PAYEE) {
          validProviders++;
        }
      } catch {}
    }
    record("ENS analyst records", validProviders > 0, `${validProviders}/${names.length} provider(s) have valid endpoint, signer, and payee records`);
  } catch (error) {
    record("Sepolia ENS read", false, `${error.name}; RPC response omitted`);
  }
} else {
  record("Sepolia ENS records", false, "skipped until roster name and allowlist are configured");
}

if (origins.length === 1 && httpsOrigin(origins[0])) {
  try {
    const response = await fetch(new URL("/health", origins[0]), { redirect: "error", signal: AbortSignal.timeout(5000) });
    const body = response.ok ? await response.json() : null;
    const valid = response.ok && body?.service === "Jar Replay analyst" && body?.paid === true &&
      body?.network === "hedera:testnet" && body?.signer?.toLowerCase() === analystSignerAddress;
    record("analyst paid testnet health", valid, valid ? "service is ready" : "health response did not advertise paid Hedera testnet mode");
  } catch (error) {
    record("analyst paid testnet health", false, `${error.name}; response omitted`);
  }
} else {
  record("analyst paid testnet health", false, "skipped until a public HTTPS origin is configured");
}

async function mirrorAccount(label, accountId) {
  if (!hederaAccount.test(accountId || "")) {
    record(`${label} Hedera testnet account`, false, "account ID not configured or invalid; a public key alone is not an account");
    return;
  }
  try {
    const response = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/accounts/${accountId}`, {
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      record(`${label} Hedera testnet account`, false, `Mirror Node HTTP ${response.status}`);
      return;
    }
    const body = await response.json();
    const balance = Number(body?.balance?.balance ?? body?.balance ?? 0);
    record(`${label} Hedera testnet account`, true,
      `account exists; ${Number.isFinite(balance) && balance > 0 ? "funded" : "zero balance"}; account and balance withheld`);
  } catch (error) {
    record(`${label} Hedera testnet account`, false, `${error.name}; Mirror Node response omitted`);
  }
}

await Promise.all([
  mirrorAccount("buyer", process.env.HEDERA_ACCOUNT_ID),
  mirrorAccount("analyst payee", process.env.ANALYST_HEDERA_PAYEE),
]);

console.log(`\nPreflight: ${checks.filter(Boolean).length}/${checks.length} checks passed.`);
console.log("This command is read-only; it does not submit Hedera payments or ENS transactions.");
if (checks.some((ok) => !ok)) process.exitCode = 1;
