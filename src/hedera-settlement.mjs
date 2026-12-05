import { setTimeout } from "node:timers/promises";

const testnetMirror = "https://testnet.mirrornode.hedera.com/api/v1/transactions";
export const hederaAccount = /^0\.0\.\d{1,18}$/;
export const hederaTransaction = /^0\.0\.\d{1,18}[@-]\d{1,13}[.-]\d{9}$/;

export function mirrorTransactionId(transaction) {
  if (!hederaTransaction.test(transaction)) throw new Error("A valid Hedera testnet transaction ID was missing.");
  return transaction.replace(/[@.](?=\d{9}$)|@/g, "-");
}

export async function verifyHederaTransfer(transaction, { payer, payee, price }, attempts = 5) {
  const id = mirrorTransactionId(transaction);
  if (![payer, payee].every((value) => hederaAccount.test(value)) || payer === payee || !Number.isSafeInteger(price) || price < 1) {
    throw new Error("The Hedera testnet transfer terms are invalid.");
  }
  for (let attempt = 0; attempt < attempts; attempt++) {
    const response = await fetch(`${testnetMirror}/${id}`, { redirect: "error", signal: AbortSignal.timeout(4000) });
    if (response.ok) {
      const { transactions } = await response.json();
      const payment = transactions.find((tx) => tx.transaction_id === id && tx.result === "SUCCESS" &&
        tx.name === "CRYPTOTRANSFER" && tx.transfers.some((row) => row.account === payee && row.amount === price && !row.is_approval) &&
        tx.transfers.some((row) => row.account === payer && row.amount === -price && !row.is_approval));
      if (payment) return id;
      if (transactions.some((tx) => tx.result === "SUCCESS")) break;
    } else await response.body?.cancel();
    if (attempt + 1 < attempts) await setTimeout(900);
  }
  throw new Error("Payment was reported settled, but the Hedera mirror did not confirm the exact transfer.");
}
