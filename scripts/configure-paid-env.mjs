import { chmod, readFile, writeFile } from "node:fs/promises";
import { privateKeyToAccount } from "viem/accounts";

const credentialPath = ".purchases/paid-research-credentials.json";
const credentials = JSON.parse(await readFile(credentialPath, "utf8"));
const buyerId = credentials.buyer?.accountId || "";
const payeeId = credentials.payee?.accountId || "";
const roster = process.env.ENS_ROSTER_NAME || "";
const origin = process.env.ANALYST_PUBLIC_ORIGIN || "";
if (!/^0\.0\.\d{1,18}$/.test(buyerId) || !/^0\.0\.\d{1,18}$/.test(payeeId)) {
  throw new Error("Run the Hedera testnet account bootstrap first; numeric buyer and payee IDs are required.");
}
if (!roster || !origin) throw new Error("Configure ENS_ROSTER_NAME in .env.ens and ANALYST_PUBLIC_ORIGIN in .env.analyst first.");
const signer = privateKeyToAccount(credentials.analyst.signingKey).address;

async function existing(path, fallback = "") {
  try { return await readFile(path, "utf8"); }
  catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
}

function replaceKeys(content, values) {
  const lines = content.trimEnd().split(/\r?\n/).filter((line) => line.length > 0);
  for (const [key, value] of Object.entries(values)) {
    const expression = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
    const index = lines.findIndex((line) => expression.test(line));
    if (index === -1) lines.push(`${key}=${value}`);
    else {
      lines[index] = `${key}=${value}`;
      for (let duplicate = lines.length - 1; duplicate > index; duplicate--) {
        if (expression.test(lines[duplicate])) lines.splice(duplicate, 1);
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

const buyerContent = replaceKeys(await existing(".env", await existing(".env.example")), {
  ENS_ROSTER_NAME: roster,
  ANALYST_ORIGINS: origin,
  ANALYST_SIGNER_ADDRESS: signer,
  ANALYST_HEDERA_PAYEE: payeeId,
  HEDERA_ACCOUNT_ID: buyerId,
  HEDERA_PRIVATE_KEY: credentials.buyer.hederaPrivateKey,
});
const analystContent = replaceKeys(await existing(".env.analyst"), {
  ANALYST_HEDERA_PAYEE: payeeId,
});
await writeFile(".env", buyerContent, { mode: 0o600 });
await chmod(".env", 0o600);
await writeFile(".env.analyst", analystContent, { mode: 0o600 });
await chmod(".env.analyst", 0o600);
console.log("Buyer and analyst runtime env files updated with separate private keys; key values withheld.");
console.log(`Buyer testnet account: ${buyerId}; analyst payee account: ${payeeId}; signer: ${signer}.`);
