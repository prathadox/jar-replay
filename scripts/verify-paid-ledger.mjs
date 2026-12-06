import { chmod, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hederaAccount, verifyHederaTransfer } from "../src/hedera-settlement.mjs";
import { verifyReport } from "../src/research.mjs";

const folder = process.env.JAR_REPLAY_LEDGER || ".purchases/direct-smoke";
const files = (await readdir(folder, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
  .map((entry) => entry.name);
if (!files.length) throw new Error(`No paid purchase records found in ${folder}.`);

let checked = 0;
for (const file of files) {
  const path = join(folder, file);
  const order = JSON.parse(await readFile(path, "utf8"));
  if (!["reported-settlement", "report-verified", "settlement-verified", "verified"].includes(order.state)) {
    console.log(`${file}: state ${order.state || "unknown"}; skipped without retrying a payment.`);
    continue;
  }
  const payer = order.payer || process.env.HEDERA_ACCOUNT_ID || "";
  const payee = order.payee || process.env.ANALYST_HEDERA_PAYEE || "";
  if (!hederaAccount.test(payer) || !hederaAccount.test(payee) || !Number.isSafeInteger(order.price) || order.price < 1) {
    throw new Error(`${file}: missing valid buyer, payee, or quote details; no payment was submitted.`);
  }
  const signer = process.env.ANALYST_SIGNER_ADDRESS || "";
  if (order.state === "report-verified" || order.state === "verified") {
    if (!/^0x[\da-f]{40}$/i.test(signer) || !await verifyReport(order.report, signer)) {
      throw new Error(`${file}: persisted report signature did not verify; no payment was submitted.`);
    }
  }
  const transactionId = await verifyHederaTransfer(order.tx, { payer, payee, price: order.price });
  const reportVerified = order.state === "report-verified" || order.state === "verified";
  const state = reportVerified ? "verified" : "settlement-verified";
  const updated = {
    ...order, state, payer, payee, transactionId,
    settlementVerifiedAt: new Date().toISOString(),
  };
  await writeFile(path, JSON.stringify(updated), { mode: 0o600 });
  await chmod(path, 0o600);
  console.log(`${file}: ${state}; Mirror confirms the exact testnet transfer${reportVerified ? " and the stored signed report" : ""}.`);
  checked += 1;
}

if (!checked) throw new Error("No settled transaction records were ready for read-only verification.");
console.log("Read-only ledger verification complete; no Hedera payment was submitted.");
