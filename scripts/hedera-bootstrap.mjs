import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import {
  AccountBalanceQuery, AccountId, AccountInfoQuery, Client, Hbar, PrivateKey,
  TransferTransaction,
} from "@x402/hedera";

const credentialsPath = ".purchases/paid-research-credentials.json";
const statePath = ".purchases/hedera-bootstrap.json";
const mirrorRoot = "https://testnet.mirrornode.hedera.com/api/v1";
const args = new Set(process.argv.slice(2));
const create = args.has("--create");
const complete = args.has("--complete");
const confirmed = args.has("--confirm-testnet-transfers");
const aliasPattern = /^0x[\da-f]{40}$/i;
const numericAccount = /^0\.0\.\d{1,18}$/;

function hasAccountKey(info) {
  const key = info.key?._toProtobufKey?.();
  if (!key) return false;
  if (key.keyList) return key.keyList.keys.length > 0;
  return Object.values(key).some((value) => value != null && value !== "0x" &&
    (!(value instanceof Uint8Array) || value.length > 0));
}

if (create && complete) throw new Error("Choose either --create or --complete.");
if ((create || complete) && !confirmed) {
  throw new Error("Creating or completing Hedera testnet accounts needs --confirm-testnet-transfers.");
}

const credentials = JSON.parse(await readFile(credentialsPath, "utf8"));
const accounts = ["buyer", "payee"].map((role) => {
  const stored = credentials[role];
  const key = PrivateKey.fromString(stored.hederaPrivateKey);
  const address = `0x${key.publicKey.toEvmAddress()}`.toLowerCase();
  if (!aliasPattern.test(stored.evmAddress || "") || address !== stored.evmAddress.toLowerCase()) {
    throw new Error(`The ${role} ECDSA key does not match its stored alias.`);
  }
  return { role, key, address, alias: `0.0.${address.slice(2)}`, initialTinybars: BigInt(process.env.HEDERA_BOOTSTRAP_INITIAL_TINYBARS || "100000000") };
});

const bootstrapAccount = process.env.HEDERA_BOOTSTRAP_ACCOUNT_ID || "";
const bootstrapSecret = process.env.HEDERA_BOOTSTRAP_PRIVATE_KEY || "";
if (!create && !complete) {
  console.log("Hedera testnet account bootstrap plan (read-only):");
  for (const account of accounts) console.log(`${account.role}: ECDSA alias ${account.alias}; planned initial balance 1 HBAR`);
  console.log("A funded Hedera testnet operator account is required to send HBAR to these aliases.");
  console.log("Each alias auto-creates a hollow account; the key must then sign a first transaction as fee payer to complete it.");
  console.log("The app needs the returned numeric 0.0.* account IDs. No transaction was sent.");
  if (bootstrapAccount && bootstrapSecret) console.log("Bootstrap operator credentials are present; values withheld.");
  else console.log("Bootstrap operator credentials are not configured.");
  process.exit(bootstrapAccount && bootstrapSecret ? 0 : 1);
}

if (complete) {
  await mkdir(".purchases", { recursive: true, mode: 0o700 });
  await chmod(".purchases", 0o700);
  const client = Client.forTestnet();
  try {
    // Resolve both numeric IDs before either account sends a transaction. This
    // avoids needing to retry the first completion if the peer ID was missing.
    for (const account of accounts) {
      const response = await fetch(`${mirrorRoot}/accounts/${encodeURIComponent(account.alias)}`, {
        redirect: "error", signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`The ${account.role} ECDSA alias is not yet a Hedera testnet account.`);
      }
      const mirror = await response.json();
      const accountId = mirror.account || "";
      if (!numericAccount.test(accountId) || mirror.evm_address?.toLowerCase() !== account.address.toLowerCase()) {
        throw new Error(`The ${account.role} alias does not resolve to the expected numeric account and EVM address.`);
      }
      const tinybars = BigInt(mirror.balance?.balance || "0");
      if (tinybars < 10_000_000n) throw new Error(`The ${account.role} account has less than 0.1 HBAR for completion fees.`);
      credentials[account.role].accountId = accountId;
      account.accountId = accountId;
      account.balanceTinybars = tinybars;
      account.mirrorKeyPresent = mirror.key != null;
    }
    for (const account of accounts) {
      const { accountId, balanceTinybars: tinybars } = account;
      if (!account.mirrorKeyPresent) {
        const peer = accounts.find(({ role }) => role !== account.role);
        const peerId = peer.accountId;
        if (!numericAccount.test(peerId || "")) {
          throw new Error(`The other ${peer.role} account ID is not available; refusing to send a completion transfer.`);
        }
        client.setOperator(accountId, account.key);
        const transaction = await new TransferTransaction()
          .addHbarTransfer(accountId, Hbar.fromTinybars("-1"))
          .addHbarTransfer(peerId, Hbar.fromTinybars("1"))
          .freezeWith(client);
        const signed = await transaction.sign(account.key);
        const response = await signed.execute(client);
        const receipt = await response.getReceipt(client);
        if (receipt.status.toString() !== "SUCCESS") throw new Error(`The ${account.role} completion transfer did not succeed.`);
      }
      if (!account.mirrorKeyPresent) {
        let verified = false;
        for (let attempt = 0; attempt < 12; attempt += 1) {
          const response = await fetch(`${mirrorRoot}/accounts/${encodeURIComponent(accountId)}`, {
            redirect: "error", signal: AbortSignal.timeout(5000),
          });
          if (!response.ok) {
            await response.body?.cancel();
            throw new Error(`Could not verify the ${account.role} account after its completion transfer.`);
          }
          const mirror = await response.json();
          if (mirror.key != null && mirror.evm_address?.toLowerCase() === account.address) {
            verified = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        if (!verified) throw new Error(`The ${account.role} account remains hollow after its signed completion transaction; inspect the transaction before retrying.`);
      }
      console.log(`${account.role}: ${accountId} complete; Mirror balance ${tinybars} tinybars.`);
    }
  } finally {
    client.close();
  }
  await writeFile(credentialsPath, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
  await chmod(credentialsPath, 0o600);
  await writeFile(statePath, `${JSON.stringify({ buyer: credentials.buyer.accountId, payee: credentials.payee.accountId, complete: true }, null, 2)}\n`, { mode: 0o600 });
  await chmod(statePath, 0o600);
  console.log("Both ECDSA accounts are complete; private keys were not printed. Each paid its own network fee and sent 1 tinybar to the other account.");
  process.exit(0);
}

if (!numericAccount.test(bootstrapAccount)) throw new Error("Set HEDERA_BOOTSTRAP_ACCOUNT_ID to a numeric Hedera testnet account ID.");
let operatorKey;
try { operatorKey = PrivateKey.fromString(bootstrapSecret); }
catch { throw new Error("HEDERA_BOOTSTRAP_PRIVATE_KEY is not a valid Hedera private key."); }

const client = Client.forTestnet().setOperator(bootstrapAccount, operatorKey);
await mkdir(".purchases", { recursive: true, mode: 0o700 });
await chmod(".purchases", 0o700);
let state = {};
try { state = JSON.parse(await readFile(statePath, "utf8")); }
catch (error) { if (error.code !== "ENOENT") throw error; }
try {
  const initial = accounts[0].initialTinybars;
  if (!initial || accounts.some(({ initialTinybars }) => initialTinybars !== initial)) {
    throw new Error("Use the same positive HEDERA_BOOTSTRAP_INITIAL_TINYBARS for both accounts.");
  }
  const balance = await new AccountBalanceQuery().setAccountId(bootstrapAccount).execute(client);
  const startingTinybars = BigInt(balance.hbars.toTinybars().toString());
  const required = initial * 2n + 500_000_000n;
  if (startingTinybars < required) {
    throw new Error("Bootstrap operator needs the configured initial balances for both aliases plus a 5 HBAR fee reserve before this command can proceed.");
  }

  for (const account of accounts) {
    let accountId = state[account.role]?.accountId || credentials[account.role].accountId || "";
    if (!numericAccount.test(accountId)) {
      const response = await fetch(`${mirrorRoot}/accounts/${encodeURIComponent(account.alias)}`, {
        redirect: "error", signal: AbortSignal.timeout(5000),
      });
      if (response.ok) {
        const mirror = await response.json();
        accountId = mirror.account || "";
      } else {
        await response.body?.cancel();
      }
    }

    if (!numericAccount.test(accountId)) {
      await new TransferTransaction()
        .addHbarTransfer(bootstrapAccount, Hbar.fromTinybars((-initial).toString()))
        .addHbarTransfer(account.address, Hbar.fromTinybars(initial.toString()))
        .execute(client);
      const created = await new AccountInfoQuery()
        .setAccountId(AccountId.fromEvmAddress(0, 0, account.address))
        .execute(client);
      accountId = created.accountId.toString();
      if (!numericAccount.test(accountId)) {
        throw new Error(`The ${account.role} alias transfer succeeded, but its numeric account ID was not returned. Check the testnet account before retrying.`);
      }
      state[account.role] = { accountId };
      await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
      await chmod(statePath, 0o600);
    }

    credentials[account.role].accountId = accountId;
    const info = await new AccountInfoQuery().setAccountId(accountId).execute(client);
    const hasKey = hasAccountKey(info);
    if (!hasKey) {
      client.setOperator(accountId, account.key);
      await new TransferTransaction()
        .addHbarTransfer(accountId, Hbar.fromTinybars("-1"))
        .addHbarTransfer(bootstrapAccount, Hbar.fromTinybars("1"))
        .execute(client);
      const completed = await new AccountInfoQuery().setAccountId(accountId).execute(client);
      if (!hasAccountKey(completed)) {
        throw new Error(`The ${account.role} alias account is still hollow; inspect the transaction before retrying.`);
      }
      client.setOperator(bootstrapAccount, operatorKey);
    }
    state[account.role] = { ...state[account.role], accountId, completed: true };
    await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    await chmod(statePath, 0o600);
    console.log(`${account.role}: numeric testnet account ${accountId}; complete account verified`);
  }

  await writeFile(credentialsPath, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
  await chmod(credentialsPath, 0o600);
  console.log("The local credentials file now contains the numeric buyer and payee IDs. Private keys were not printed.");
  console.log("Buyer balance starts with 1 HBAR; one quote costs 0.001 HBAR at the default price. Facilitator pays the x402 transaction fee.");
} finally {
  client.close();
}
