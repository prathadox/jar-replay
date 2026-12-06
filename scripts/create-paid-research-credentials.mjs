import { mkdir, open, chmod } from "node:fs/promises";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { PrivateKey } from "@x402/hedera";

const directory = ".purchases";
const output = `${directory}/paid-research-credentials.json`;

await mkdir(directory, { recursive: true, mode: 0o700 });
await chmod(directory, 0o700);

const analystSigningKey = generatePrivateKey();
const analyst = privateKeyToAccount(analystSigningKey);
const buyer = PrivateKey.generateECDSA();
const payee = PrivateKey.generateECDSA();

const credentials = {
  network: "hedera:testnet",
  analyst: {
    evmAddress: analyst.address,
    signingKey: analystSigningKey,
  },
  buyer: {
    hederaPublicKey: buyer.publicKey.toStringDer(),
    hederaPrivateKey: buyer.toStringDer(),
    evmAddress: `0x${buyer.publicKey.toEvmAddress()}`,
    accountId: null,
  },
  payee: {
    hederaPublicKey: payee.publicKey.toStringDer(),
    hederaPrivateKey: payee.toStringDer(),
    evmAddress: `0x${payee.publicKey.toEvmAddress()}`,
    accountId: null,
  },
};

const file = await open(output, "wx", 0o600).catch((error) => {
  if (error.code === "EEXIST") throw new Error(`${output} already exists; refusing to replace credentials.`);
  throw error;
});
try {
  await file.writeFile(`${JSON.stringify(credentials, null, 2)}\n`);
  await file.sync();
} finally {
  await file.close();
}
await chmod(output, 0o600);

console.log(`Wrote dedicated testnet credentials to ${output} (mode 0600).`);
console.log(`Analyst signer address: ${analyst.address}`);
console.log(`Buyer ECDSA alias: 0.0.${buyer.publicKey.toEvmAddress()}`);
console.log(`Payee ECDSA alias: 0.0.${payee.publicKey.toEvmAddress()}`);
console.log("Each alias becomes a hollow Hedera account when funded; an ECDSA-signed transaction must complete it. No transaction was sent.");
